// The stamp mark (ADR-0010): the first operators of the stamp stream of every page the stamp
// processes, and of every cover, are `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC` and `EMC`.
// The bytes are the same in every file; they hold nothing of the kit, the file or the note.
import { PDFArray, PDFDocument, PDFName, PDFRawStream, PDFRef, decodePDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  protectPdf,
  stampMarkOperands,
  stampPdf,
  unlockPdf,
  type Kit,
  type PdfPermissions,
  type StampAssets,
  type StampContext,
} from '../src/core';
import { sanitizeTemplateContent } from '../src/core/template-content';
import { A4, A5, LETTER, makePdf, type PageSpec } from './helpers/fixtures';
import { analyze, pageContent, scanContent } from './helpers/content';
import { inspect } from './helpers/inspect';
import { contentStreams, formXObjects, makeTemplate } from './helpers/letterhead-fixtures';
import { extractMarkedContent } from './helpers/marked-content';
import { extractText } from './helpers/pdfjs';
import { makePng } from './helpers/png';
import { signPdf } from './helpers/signatures';

const ctx: StampContext = { title: 'Client A report', date: '2026-12-07', file: 'Client A report', properties: { owner: 'Client A' } };
const kitWith = (patch: Partial<Kit> = {}): Kit => ({ ...DEFAULT_KIT, ...patch });

/** The exact bytes of the mark on a page of the input, and on a cover. */
const PAGE_MARK = '/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC\nEMC\n';
const COVER_MARK = '/Artifact << /PDBK_Stamp << /V 1 /Role /Cover >> >> BDC\nEMC\n';

const FULL = kitWith({
  'header-left': 'HL',
  'header-center': 'HC',
  'header-right': 'HR',
  'footer-left': 'FL',
  'footer-right': 'Page {page} of {pages}',
  'logo-position': 'header-left',
  watermark: true,
  'watermark-text': 'DRAFT',
});
const ASSETS: StampAssets = { logo: makePng(40, 20), logoType: 'png' };
/** Nothing is drawn on any page: every slot is empty. */
const NOTHING = kitWith({ 'header-right': '', 'footer-right': '', 'page-numbers': false });
const COVER = { cover: true, 'cover-title': '{title}', 'cover-subtitle': 'Prepared for Client A', 'cover-date': '{date}' } as const;

const decode = (s: PDFRawStream) => decodePDFRawStream(s).decode();
/** The decoded content streams of a page, in order; the last one is the stamp stream. */
const streams = (bytes: Uint8Array, page: number) => contentStreams(bytes, page, decode);
const countOf = (text: string, needle: string) => text.split(needle).length - 1;
const pageCount = async (bytes: Uint8Array) => (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
/** Every mark on a page, as written, in content order. */
const marksOf = async (bytes: Uint8Array, page: number) =>
  (await streams(bytes, page)).flatMap((s) => s.match(/\/Artifact << \/PDBK_Stamp << [^>]*>> >> BDC/g) ?? []);

/** The indirect references of a page's /Contents entries, in order ("ref" text such as "12 0 R"; "direct" for an inline entry). */
async function contentRefs(bytes: Uint8Array, page: number): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents = doc.getPages()[page]!.node.Contents();
  if (!(contents instanceof PDFArray)) throw new Error('page content is not an array');
  return Array.from({ length: contents.size() }, (_, k) => {
    const entry = contents.get(k);
    return entry instanceof PDFRef ? entry.toString() : 'direct';
  });
}

/** One mark, exactly, at the very start of the last content stream of every page; none anywhere else. */
async function expectMarked(bytes: Uint8Array, label: string, first: 'Cover' | 'Page' = 'Page') {
  const count = await pageCount(bytes);
  for (let i = 0; i < count; i++) {
    const parts = await streams(bytes, i);
    const want = i === 0 && first === 'Cover' ? COVER_MARK : PAGE_MARK;
    const here = `${label} page ${i + 1}`;
    expect(parts.at(-1)!.startsWith(want), `${here}: the stamp stream starts with the mark`).toBe(true);
    expect(countOf(parts.join('\n'), 'PDBK_Stamp'), `${here}: exactly one mark`).toBe(1);
  }
}

const PERMISSIONS: PdfPermissions = { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true };

describe('the stamp mark', () => {
  it('has the constant bytes of the ADR', () => {
    expect(stampMarkOperands('Page')).toEqual(['/Artifact', '<< /PDBK_Stamp << /V 1 /Role /Page >> >>']);
    expect(stampMarkOperands('Cover')).toEqual(['/Artifact', '<< /PDBK_Stamp << /V 1 /Role /Cover >> >>']);
  });

  it('is the first operator pair of the last content stream of every page, at q depth 0, exactly once', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER }, { size: A5 }, { size: A4, rotate: 90 }]);
    const { bytes } = await stampPdf(input, FULL, ASSETS, ctx);
    await expectMarked(bytes, 'full kit');
    for (let i = 0; i < 4; i++) {
      const a = analyze(scanContent(await pageContent(bytes, i)));
      expect(a.qAtArtifact[0], `page ${i + 1}: the mark is at q depth 0`).toBe(0);
      expect(await marksOf(bytes, i)).toEqual(['/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC']);
    }
  });

  it('is written on a page where the kit draws nothing, and the stamp stream holds nothing else', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const { bytes } = await stampPdf(input, NOTHING, {}, ctx);
    await expectMarked(bytes, 'nothing drawn');
    for (let i = 0; i < 2; i++) expect((await streams(bytes, i)).at(-1)).toBe(PAGE_MARK);
  });

  it('is written on the first page when the kit leaves every band off it, and on pages with a band', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]);
    const kit = kitWith({
      ...NOTHING,
      'header-left': 'Later pages only',
      'first-page-header': false,
      'first-page-footer': false,
      'first-page-number': false,
    });
    const { bytes } = await stampPdf(input, kit, {}, ctx);
    await expectMarked(bytes, 'first page bare');
    expect((await streams(bytes, 0)).at(-1)).toBe(PAGE_MARK); // nothing drawn on page 1
    expect((await streams(bytes, 1)).at(-1)!.length).toBeGreaterThan(PAGE_MARK.length);
  });

  it('marks the cover with /Role /Cover, first in its only content stream, and every other page with /Role /Page', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    for (const [name, kit] of [['full kit', kitWith({ ...FULL, ...COVER })], ['nothing drawn', kitWith({ ...NOTHING, ...COVER })]] as const) {
      const { bytes } = await stampPdf(input, kit, ASSETS, ctx);
      expect(await pageCount(bytes), name).toBe(3);
      await expectMarked(bytes, name, 'Cover');
      const cover = await streams(bytes, 0);
      expect(cover, `${name}: the cover has one content stream`).toHaveLength(1);
      expect(cover[0]!.startsWith(COVER_MARK)).toBe(true);
      expect(await marksOf(bytes, 1)).toEqual(['/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC']);
    }
  });

  it('puts the cover mark before the cover watermark', async () => {
    const input = await makePdf([{ size: A4 }]);
    const { bytes } = await stampPdf(input, kitWith({ ...COVER, watermark: true, 'watermark-text': 'DRAFT' }), {}, ctx);
    const ops = scanContent((await streams(bytes, 0))[0]!);
    expect(ops.slice(0, 3).map((o) => o.op)).toEqual(['BDC', 'EMC', 'BMC']);
  });
});

describe('the stamp mark survives', () => {
  it('shrink: at q depth 0, first in the stamp stream, outside the shrink wrapper', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }, { size: A5, cropBox: [10, 10, 300, 400] }]);
    for (const kit of [kitWith({ ...FULL, 'shrink-content': true }), kitWith({ ...NOTHING, 'shrink-content': true, 'shrink-top-mm': 20 })]) {
      const { bytes } = await stampPdf(input, kit, ASSETS, ctx);
      await expectMarked(bytes, 'shrink');
      const sharedQ = new Set<string>();
      const shrinkQ = new Set<string>();
      for (let i = 0; i < 3; i++) {
        const parts = await streams(bytes, i);
        // The library's closing Q is the entry before the stamp stream; the shrink's own end stream is before that.
        expect(parts.at(-2)!.trim(), `page ${i + 1}: the entry before the stamp stream`).toBe('Q');
        expect(parts.at(-3)!.trim(), `page ${i + 1}: the shrink's own end stream`).toBe('Q');
        const refs = await contentRefs(bytes, i);
        sharedQ.add(refs.at(-2)!);
        // The shrink registered its Q stream for this page alone: it is not the library's shared one.
        expect(refs.at(-3), `page ${i + 1}: the shrink's Q is its own object`).not.toBe(refs.at(-2));
        shrinkQ.add(refs.at(-3)!);
        const a = analyze(scanContent(parts.join('\n')));
        expect([a.minQ, a.endQ, a.minMarked, a.endMarked]).toEqual([0, 0, 0, 0]);
        expect(a.qAtArtifact[0]).toBe(0);
      }
      // The library's own Q is one shared indirect object on every page; each page's shrink Q is a different one.
      expect(sharedQ.size, 'the entry before the stamp stream is the same object on every page').toBe(1);
      expect(shrinkQ.size, 'each page has its own shrink end stream').toBe(3);
    }
  });

  it('shrink, when the original leaves a q open: the mark sits at the same depth as the drawings', async () => {
    const input = await makePdf([{ size: A4, leakCtm: true }]);
    const { bytes } = await stampPdf(input, kitWith({ ...FULL, 'shrink-content': true }), ASSETS, ctx);
    await expectMarked(bytes, 'leak');
    const a = analyze(scanContent(await pageContent(bytes, 0)));
    expect(new Set(a.qAtArtifact).size).toBe(1);
  });

  for (const layer of ['under', 'over'] as const) {
    it(`a letterhead ${layer} the content, with and without shrink`, async () => {
      const input = await makePdf([{ size: A4 }, { size: A4 }]);
      const letterhead = await makeTemplate({ label: 'MARK' });
      for (const shrink of [false, true]) {
        const kit = kitWith({ ...FULL, letterhead: 'assets/letterhead.pdf', 'letterhead-layer': layer, 'shrink-content': shrink, ...COVER });
        const { bytes } = await stampPdf(input, kit, { ...ASSETS, letterhead }, ctx);
        await expectMarked(bytes, `${layer} shrink=${shrink}`, 'Cover');
        // The letterhead is drawn: under it is a stream of its own at index 0, over it follows the mark.
        expect((await extractText(bytes))[1]!.text).toContain('LH-MARK-TOP');
        const parts = await streams(bytes, 1);
        if (layer === 'under') expect(parts[0]).toContain('/Artifact BMC');
        else expect(scanContent(parts.at(-1)!).slice(0, 4).map((o) => o.op)).toEqual(['BDC', 'EMC', 'BMC', 'q']);
      }
    });
  }

  it('a letterhead with a kit that draws nothing else', async () => {
    const input = await makePdf([{ size: A4 }]);
    const letterhead = await makeTemplate({ label: 'MARK' });
    for (const layer of ['under', 'over'] as const) {
      const { bytes } = await stampPdf(input, kitWith({ ...NOTHING, letterhead: 'assets/letterhead.pdf', 'letterhead-layer': layer }), { letterhead }, ctx);
      await expectMarked(bytes, layer);
    }
  });

  for (const useObjectStreams of [false, true]) {
    it(`a signed input (${useObjectStreams ? 'xref stream' : 'classic xref'}): the mark is in the update, the signed bytes are an exact prefix`, async () => {
      const input = await signPdf(await makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]), { useObjectStreams });
      for (const kit of [kitWith({ ...FULL, ...COVER }), NOTHING]) {
        const { bytes } = await stampPdf(input, kit, ASSETS, ctx);
        expect(bytes.length).toBeGreaterThan(input.length);
        expect(input.every((byte, i) => bytes[i] === byte), 'the signed revision is an exact prefix').toBe(true);
        await expectMarked(bytes, 'signed', kit.cover ? 'Cover' : 'Page');
      }
    });
  }

  it('a protected output, after unlocking it with its password', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const { bytes } = await stampPdf(input, kitWith({ ...FULL, ...COVER }), ASSETS, ctx);
    const protectedBytes = await protectPdf(bytes, { userPassword: 'Sample-Password-1', permissions: PERMISSIONS });
    // Content streams are Flate-compressed in every output, so the raw bytes prove nothing. Without the password the last
    // content stream of every page is ciphertext: it does not inflate, or it does not inflate to the mark.
    const lastStreamTexts = async (file: Uint8Array) => {
      const doc = await PDFDocument.load(file, { ignoreEncryption: true, updateMetadata: false });
      return doc.getPages().map((page) => {
        const contents = page.node.Contents();
        const last = contents instanceof PDFArray ? contents.lookup(contents.size() - 1) : contents;
        expect(last instanceof PDFRawStream).toBe(true);
        try {
          return new TextDecoder('latin1').decode(decode(last as PDFRawStream));
        } catch {
          return ''; // the stream is encrypted: it does not inflate
        }
      });
    };
    // Control: the same reading finds the mark on every page of the unprotected output.
    const open = await lastStreamTexts(bytes);
    expect(open).toHaveLength(3);
    for (const text of open) expect(text).toContain('PDBK_Stamp');
    for (const text of await lastStreamTexts(protectedBytes)) expect(text).not.toContain('PDBK_Stamp');
    const unlocked = await unlockPdf(protectedBytes, 'Sample-Password-1');
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) return;
    await expectMarked(unlocked.bytes, 'protected', 'Cover');
  });

  it('pages copied into a new document', async () => {
    const input = await makePdf([{ size: A4 }, { size: A5 }]);
    const { bytes } = await stampPdf(input, kitWith({ ...FULL, ...COVER }), ASSETS, ctx);
    const source = await PDFDocument.load(bytes, { updateMetadata: false });
    const target = await PDFDocument.create({ updateMetadata: false });
    for (const page of await target.copyPages(source, [2, 0, 1])) target.addPage(page);
    const copy = await target.save();
    // Page order of the copy: input page 2, the cover, input page 1.
    expect(await marksOf(copy, 0)).toEqual(['/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC']);
    expect(await marksOf(copy, 1)).toEqual(['/Artifact << /PDBK_Stamp << /V 1 /Role /Cover >> >> BDC']);
    expect(await marksOf(copy, 2)).toEqual(['/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC']);
  });

  it('stamping twice: one more mark per page, and each cover has its own', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const kit = kitWith({ ...FULL, ...COVER });
    const once = (await stampPdf(input, kit, ASSETS, ctx)).bytes;
    const twice = (await stampPdf(once, kit, ASSETS, ctx)).bytes;
    expect(await pageCount(twice)).toBe(4); // new cover, old cover, 2 pages
    // The new cover has exactly one mark, a cover mark, first in its stream.
    expect((await streams(twice, 0))[0]!.startsWith(COVER_MARK)).toBe(true);
    expect(await marksOf(twice, 0)).toHaveLength(1);
    // The old cover is a page of the second stamp's input: its own cover mark, then the new page mark.
    expect(await marksOf(twice, 1)).toEqual([
      '/Artifact << /PDBK_Stamp << /V 1 /Role /Cover >> >> BDC',
      '/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC',
    ]);
    for (const i of [2, 3]) {
      expect(await marksOf(twice, i), `page ${i + 1}`).toEqual([
        '/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC',
        '/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC',
      ]);
      // The newest mark opens the last stream.
      expect((await streams(twice, i)).at(-1)!.startsWith(PAGE_MARK)).toBe(true);
    }
  });
});

describe('the stamp mark holds nothing of the user', () => {
  it('is byte for byte the same with two different kits, files and notes', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const sample = kitWith({ ...FULL, name: 'Sample Kit', 'header-center': '{title} {file}', ...COVER, 'cover-title': 'Client A report' });
    const other = kitWith({ 'footer-center': 'Elsewhere', watermark: true, 'watermark-text': 'OTHER', name: 'Other', font: 'courier' });
    const otherCtx: StampContext = { title: 'Another title', date: '2030-01-02', file: 'other-file', properties: { note: 'N' } };
    const a = (await stampPdf(input, sample, ASSETS, ctx)).bytes;
    const b = (await stampPdf(input, other, {}, otherCtx)).bytes;
    // The first operators of each stamp stream, up to the end of the mark, are the same everywhere.
    const head = async (bytes: Uint8Array, page: number) => (await streams(bytes, page)).at(-1)!.slice(0, PAGE_MARK.length);
    expect(await head(a, 1)).toBe(PAGE_MARK);
    expect(await head(b, 0)).toBe(PAGE_MARK);
    expect(await head(a, 2)).toBe(await head(b, 1));
    // No value of the kit or the file is in a mark: what stands between BDC and EMC is the constant.
    for (const [bytes, page] of [[a, 0], [a, 1], [b, 0]] as const) {
      for (const mark of await marksOf(bytes, page)) {
        for (const value of ['Sample Kit', 'Client A', 'report', 'Another', 'other-file', '2026', '2030', '0.2']) expect(mark).not.toContain(value);
      }
    }
  });

  it('leaves Info and XMP as they were', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.setTitle('Client A report');
    doc.setAuthor('Client A');
    doc.addPage(A4);
    doc.addPage(A4);
    const input = await doc.save();
    const before = await inspect(input);
    expect(Object.keys(before.info).length).toBeGreaterThan(0);
    const { bytes } = await stampPdf(input, kitWith({ ...FULL, ...COVER }), ASSETS, ctx);
    const after = await inspect(bytes);
    expect(after.info).toEqual(before.info);
    expect(after.xmp).toEqual(before.xmp);
    // Nothing of the mark outside the page content: not in the catalog, Info or a page dictionary.
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(out.catalog.toString()).not.toContain('PDBK');
    for (const page of out.getPages()) {
      expect(page.node.toString()).not.toContain('PDBK');
      expect(page.node.has(PDFName.of('PieceInfo'))).toBe(false);
    }
  });
});

describe('the stamp mark and the readers', () => {
  it('does not change what pdf.js reads: text and positions of a page with nothing drawn', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }] as PageSpec[]);
    const before = await extractText(input);
    const { bytes } = await stampPdf(input, NOTHING, {}, ctx);
    const after = await extractText(bytes);
    expect(after.map((p) => p.items)).toEqual(before.map((p) => p.items));
    expect(after.map((p) => p.text)).toEqual(before.map((p) => p.text));
  });

  it('is an empty marked-content sequence for pdf.js, with no structure id', async () => {
    const { bytes } = await stampPdf(await makePdf([{ size: A4 }]), NOTHING, {}, ctx);
    const { events, structTree } = await extractMarkedContent(bytes);
    const marked = events.filter((e) => e.type === 'beginProps' || e.type === 'begin' || e.type === 'end');
    expect(marked.map((e) => e.type)).toEqual(['beginProps', 'end']);
    expect(marked[0]!.id == null).toBe(true);
    expect(structTree).toBeNull();
  });

  it('is removed from a stamped PDF that is used as a letterhead template', async () => {
    const stampedTemplate = (await stampPdf(await makePdf([{ size: A4 }]), FULL, ASSETS, ctx)).bytes;
    expect(await marksOf(stampedTemplate, 0)).toHaveLength(1);
    const { bytes } = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }]), kitWith({ letterhead: 'assets/letterhead.pdf' }), { letterhead: stampedTemplate }, ctx);
    const forms = await formXObjects(bytes);
    expect(forms).toHaveLength(1);
    const form = new TextDecoder('latin1').decode(decode(forms[0]!));
    expect(form).not.toContain('PDBK');
    expect(scanContent(form).some((o) => o.op === 'BDC' || o.op === 'BMC' || o.op === 'EMC')).toBe(false);
    // The pages carry their own marks only.
    await expectMarked(bytes, 'letterhead from a stamped file');
  });

  it('is removed from template content when it is not the first thing in it, too', () => {
    const text = (s: string) => new TextDecoder('latin1').decode(sanitizeTemplateContent(new TextEncoder().encode(s)));
    const out = text('q 1 0 0 rg 0 0 10 10 re f Q\n/Artifact << /PDBK_Stamp << /V 1 /Role /Cover >> >> BDC\nEMC\n/Artifact << /PDBK_Stamp << /V 2 /Extra (x) >> >> BDC 0 0 5 5 re f EMC');
    expect(out).not.toMatch(/PDBK|BDC|EMC/);
    expect(scanContent(out).filter((o) => o.op === 're')).toHaveLength(2);
  });
});
