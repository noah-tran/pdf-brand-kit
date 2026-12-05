// The letterhead (task 9.1, ADR-0008, TRD §5.5.8): a PDF template drawn under or over every page.
// Positions are read back with pdf.js, the reference viewer: the oracle is where pdf.js shows the
// template's own text, mapped by the fit rule, not the matrix the code computed.
import { PDFDict, PDFDocument, PDFName, decodePDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  inspectEncryption,
  inspectLetterhead,
  outputProtectionFor,
  protectPdf,
  stampPdf,
  unlockPdf,
  type Kit,
  type StampAssets,
  type StampContext,
  type StampWarning,
} from '../src/core';
import { analyze, pageContent, scanContent } from './helpers/content';
import { A4, A4_LANDSCAPE, LETTER, makeEncryptedPdf, makePdf, makeProtectedPdf, type PageSpec } from './helpers/fixtures';
import {
  contentStreams,
  formXObjects,
  makeTemplate,
  makeTemplateWithBadAnnots,
  makeTemplateWithBadResources,
  marks,
  pageObjectCount,
  type TemplateSpec,
} from './helpers/letterhead-fixtures';
import { extractText, type PageText, type TextItem } from './helpers/pdfjs';
import { signPdf } from './helpers/signatures';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, letterhead: 'assets/letterhead.pdf', ...patch });
const near = (actual: number, expected: number, tol = 0.6) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);
const letterheadWarnings = (warnings: StampWarning[]) => warnings.filter((w) => w.code === 'letterhead' || w.code === 'letterhead-size');
/**
 * The letterhead's marks on a page. pdf.js sometimes cuts one string into two items (where it does
 * depends on the matrix), so fragments that continue a known mark are joined; the position is the
 * first fragment's, the width the sum.
 */
const KNOWN_MARKS = ['A', 'LATER', 'FIRST', 'RAW'].flatMap((label) => [marks(label).top, marks(label).bottom, `LH-${label}-PAGE-2`, `LH-${label}-PAGE-3`]);
function lhItems(page: PageText): TextItem[] {
  const out: TextItem[] = [];
  let open = null as TextItem | null;
  for (const item of page.items) {
    const joined: string = open ? open.str + item.str : item.str;
    if (open && KNOWN_MARKS.some((m) => m.startsWith(joined))) {
      open = { ...open, str: joined, width: open.width + item.width };
      out[out.length - 1] = open;
    } else if (item.str.startsWith('LH-') && KNOWN_MARKS.some((m) => m.startsWith(item.str))) {
      open = item;
      out.push(item);
    } else {
      open = null;
    }
  }
  return out;
}
const hasPrefix = (output: Uint8Array, input: Uint8Array) =>
  output.length > input.length && input.every((byte, i) => output[i] === byte);

async function stamp(input: Uint8Array, kit: Kit, assets: StampAssets, options = {}) {
  return stampPdf(input, kit, assets, ctx, options);
}

/** Where pdf.js shows the template's marks, and the template's visible size. */
async function templateMarks(template: Uint8Array) {
  const [page] = await extractText(template);
  return { width: page!.width, height: page!.height, items: lhItems(page!) };
}

/** Maps a mark of the template onto a page of `target`'s size by the fit rule (visual coordinates, y down). */
function mapMark(item: TextItem, from: { width: number; height: number }, to: { width: number; height: number }, fit: 'fit' | 'stretch') {
  const sx = fit === 'stretch' ? to.width / from.width : Math.min(to.width / from.width, to.height / from.height);
  const sy = fit === 'stretch' ? to.height / from.height : sx;
  return { x: sx * item.x + (to.width - sx * from.width) / 2, y: sy * item.y + (to.height - sy * from.height) / 2, scale: sx };
}

describe('inspectLetterhead', () => {
  it('reports the page count and the visible size of page 1', async () => {
    expect(await inspectLetterhead(await makeTemplate())).toEqual({ pageCount: 1, width: A4[0], height: A4[1], error: null });
    const three = await inspectLetterhead(await makeTemplate({ pages: 3, size: LETTER }));
    expect(three).toEqual({ pageCount: 3, width: 612, height: 792, error: null });
  });

  it('reports the size as a viewer shows it: /Rotate swaps it and the CropBox cuts it', async () => {
    const rotated = await inspectLetterhead(await makeTemplate({ rotate: 90 }));
    expect([rotated.width, rotated.height]).toEqual([A4[1], A4[0]]);
    const cropped = await inspectLetterhead(await makeTemplate({ cropBox: [10, 20, 300, 400], rotate: 270 }));
    expect([cropped.width, cropped.height]).toEqual([400, 300]);
  });

  it('reports a password-protected template as encrypted', async () => {
    expect(await inspectLetterhead(await makeEncryptedPdf())).toEqual({ pageCount: 0, width: 0, height: 0, error: 'encrypted' });
  });

  it('reports a template without pages, or a first page without content, as empty', async () => {
    const noPages = await PDFDocument.create({ updateMetadata: false });
    expect(await inspectLetterhead(await noPages.save({ addDefaultPage: false }))).toMatchObject({ pageCount: 0, error: 'empty' });
    expect(await inspectLetterhead(await makeTemplate({ blank: true }))).toEqual({ pageCount: 1, width: A4[0], height: A4[1], error: 'empty' });
    expect(await inspectLetterhead(await makeTemplate({ noContents: true }))).toMatchObject({ pageCount: 1, error: 'empty' });
  });

  it('reports bytes that are not a PDF, or a cut file, as unreadable, and never throws', async () => {
    expect((await inspectLetterhead(new TextEncoder().encode('not a pdf at all'))).error).toBe('unreadable');
    expect((await inspectLetterhead(new Uint8Array())).error).toBe('unreadable');
    const cut = (await makeTemplate()).slice(0, 400);
    expect((await inspectLetterhead(cut)).error).toBe('unreadable');
  });

  it('reports a template with resources that cannot be embedded as unreadable (no crash later, when the stamp is saved)', async () => {
    expect((await inspectLetterhead(await makeTemplateWithBadResources())).error).toBe('unreadable');
  });

  it('accepts a template whose /Annots is damaged (the annotations are not used)', async () => {
    expect((await inspectLetterhead(await makeTemplateWithBadAnnots())).error).toBeNull();
  });
});

describe('placement (pdf.js positions)', () => {
  const templates: Record<string, TemplateSpec> = {
    'A4': {},
    'A4 /Rotate 90 with a CropBox': { rotate: 90, cropBox: [20, 30, 500, 700] },
    'Letter /Rotate 270 with a MediaBox offset': { size: LETTER, rotate: 270, mediaBox: [15, 25, 612, 792] },
  };
  const targets: Record<string, PageSpec> = {
    'A4': { size: A4 },
    'Letter': { size: LETTER },
    'A4 /Rotate 90': { size: A4, rotate: 90 },
    'Letter /Rotate 270': { size: LETTER, rotate: 270 },
    'A4 landscape with a CropBox, /Rotate 270': { size: A4_LANDSCAPE, rotate: 270, cropBox: [30, 20, 700, 500] },
  };

  for (const [templateName, templateSpec] of Object.entries(templates)) {
    for (const [targetName, target] of Object.entries(targets)) {
      for (const fit of ['fit', 'stretch'] as const) {
        it(`${fit}: ${templateName} template on a ${targetName} page`, async () => {
          const template = await makeTemplate(templateSpec);
          const from = await templateMarks(template);
          expect(from.items.length).toBe(2);
          for (const mark of from.items) expect(mark.x + mark.width).toBeLessThan(from.width); // the marks are on the template page
          const input = await makePdf([target]);
          const { bytes } = await stamp(input, kitWith({ 'letterhead-fit': fit }), { letterhead: template });
          const [page] = await extractText(bytes);
          const items = lhItems(page!);
          expect(items.map((t) => t.str).sort()).toEqual(from.items.map((t) => t.str).sort());
          for (const source of from.items) {
            const shown = items.find((t) => t.str === source.str)!;
            const want = mapMark(source, from, page!, fit);
            near(shown.x, want.x);
            near(shown.y, want.y);
            near(shown.angle, 0, 0.5); // upright, whatever the two /Rotate values are
            if (fit === 'fit') near(shown.width, source.width * want.scale);
          }
          // The page's own text is where it was.
          const plain = await stamp(input, DEFAULT_KIT, {});
          const body = (p: PageText) => p.items.filter((t) => t.str.startsWith('Body text'));
          expect(body(page!)).toEqual(body((await extractText(plain.bytes))[0]!));
        });
      }
    }
  }
});

describe('one Form XObject per template', () => {
  it('embeds the template once for any page count', async () => {
    const template = await makeTemplate({ lines: 200 });
    for (const pages of [1, 2, 20]) {
      const { bytes } = await stamp(await makePdf(Array.from({ length: pages }, () => ({ size: A4 }))), kitWith({}), { letterhead: template });
      expect(await formXObjects(bytes), `${pages} pages`).toHaveLength(1);
    }
  });

  it('does not grow with the page count: the template is stored once', async () => {
    const template = await makeTemplate({ lines: 400 });
    const grow = async (pages: number) => {
      const input = await makePdf(Array.from({ length: pages }, () => ({ size: A4 })));
      const { bytes } = await stamp(input, kitWith({}), { letterhead: template });
      const plain = await stamp(input, DEFAULT_KIT, {});
      return bytes.length - plain.bytes.length;
    };
    const small = await grow(2);
    const large = await grow(40);
    expect(small).toBeGreaterThan(template.length / 10); // the template really is in there
    // 38 more pages add only a short stream and a resource entry each, far below another copy.
    expect(large - small).toBeLessThan(template.length / 2);
  });

  it('embeds two templates as two forms, and only the ones a page uses', async () => {
    const later = await makeTemplate({ label: 'LATER' });
    const first = await makeTemplate({ label: 'FIRST' });
    const input = await makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]);
    const both = kitWith({ 'letterhead-first': 'assets/first.pdf' });
    expect(await formXObjects((await stamp(input, both, { letterhead: later, letterheadFirst: first })).bytes)).toHaveLength(2);
    // One page, first-page template: the later template is never drawn, so it is not embedded.
    const single = await makePdf([{ size: A4 }]);
    expect(await formXObjects((await stamp(single, both, { letterhead: later, letterheadFirst: first })).bytes)).toHaveLength(1);
    // First page switched off on a one-page PDF: nothing is drawn, nothing is embedded.
    const off = kitWith({ 'first-page-letterhead': false });
    expect(await formXObjects((await stamp(single, off, { letterhead: later })).bytes)).toHaveLength(0);
  });

  it('does not copy the template page tree through its annotations', async () => {
    const template = await makeTemplate({ pages: 3, link: true });
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const { bytes } = await stamp(input, kitWith({}), { letterhead: template });
    expect(await pageObjectCount(bytes)).toBe(2);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    expect(doc.getPageCount()).toBe(2);
    expect(await formXObjects(bytes)).toHaveLength(1);
  });

  it('uses one resource entry when pages share their resource dictionary', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const first = doc.addPage(A4);
    first.drawText('Body text of page 1', { x: 100, y: 400, size: 14 });
    for (let i = 2; i <= 3; i++) {
      const page = doc.addPage(A4);
      page.node.set(PDFName.of('Resources'), first.node.get(PDFName.of('Resources'))!);
    }
    const { bytes } = await stamp(await doc.save(), kitWith({}), { letterhead: await makeTemplate() });
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    const shared = out.getPages()[0]!.node.Resources()!.lookupMaybe(PDFName.of('XObject'), PDFDict)!;
    expect(shared.keys().map((k) => k.decodeText()).filter((k) => k.startsWith('Letterhead'))).toEqual(['Letterhead']);
    const pages = await extractText(bytes);
    for (const page of pages) expect(lhItems(page)).toHaveLength(2);
  });
});

describe('layers', () => {
  const FULL = { 'header-left': 'HEADER-TEXT', watermark: true, 'watermark-text': 'MARK-TEXT' } as const;

  it('under: a new first content stream, balanced and marked as an artifact', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER }]);
    const { bytes } = await stamp(input, kitWith({}), { letterhead: await makeTemplate() });
    for (let i = 0; i < 2; i++) {
      const streams = await contentStreams(bytes, i, (s) => decodePDFRawStream(s).decode());
      const first = scanContent(streams[0]!);
      expect(first.map((o) => o.op)).toEqual(['BMC', 'q', 'cm', 'Do', 'Q', 'EMC']);
      expect(first[0]!.operands).toEqual(['/Artifact']);
      expect(first[3]!.operands[0]).toBe('/Letterhead');
      const a = analyze(scanContent(await pageContent(bytes, i)));
      expect(a.minQ).toBe(0);
      expect(a.endQ).toBe(0);
      expect(a.minMarked).toBe(0);
      expect(a.endMarked).toBe(0);
      expect(a.nestedInArtifact).toBe(0);
      expect(a.paintedInArtifact).toContain('Do');
      expect(streams.length).toBeGreaterThan(1); // the original content follows in its own streams
    }
  });

  it('under: the letterhead comes before the page content, over: after it and before the stamp', async () => {
    const input = await makePdf([{ size: A4 }]);
    const template = await makeTemplate();
    const order = async (layer: 'under' | 'over') => {
      const { bytes } = await stamp(input, kitWith({ ...FULL, 'letterhead-layer': layer }), { letterhead: template });
      return (await extractText(bytes))[0]!.items.map((t) => (t.str.startsWith('LH-') ? 'LH' : t.str));
    };
    expect((await order('under')).filter((s) => s === 'LH' || s.startsWith('Body'))).toEqual(['LH', 'LH', 'Body text of page 1']);
    const over = await order('over');
    // Page text first, then the letterhead, then the watermark and header that the stamp draws.
    expect(over.indexOf('Body text of page 1')).toBeLessThan(over.indexOf('LH'));
    expect(over.lastIndexOf('LH')).toBeLessThan(over.indexOf('MARK-TEXT'));
    expect(over.lastIndexOf('LH')).toBeLessThan(over.indexOf('HEADER-TEXT'));
  });

  it('over: drawn as one balanced artifact at the top level of the stamp', async () => {
    const { bytes } = await stamp(await makePdf([{ size: A4 }]), kitWith({ ...FULL, 'letterhead-layer': 'over' }), { letterhead: await makeTemplate() });
    const a = analyze(scanContent(await pageContent(bytes, 0)));
    expect([a.minQ, a.endQ, a.minMarked, a.endMarked, a.nestedInArtifact]).toEqual([0, 0, 0, 0, 0]);
    expect(a.qAtArtifact.every((d) => d === 0)).toBe(true);
    expect(a.paintedInArtifact).toContain('Do');
  });

  it('a page that itself leaves a scaled CTM open does not move the letterhead', async () => {
    const input = await makePdf([{ size: A4, leakCtm: true }]);
    const { bytes } = await stamp(input, kitWith({}), { letterhead: await makeTemplate() });
    const from = await templateMarks(await makeTemplate());
    const [page] = await extractText(bytes);
    for (const source of from.items) {
      const shown = lhItems(page!).find((t) => t.str === source.str)!;
      near(shown.x, mapMark(source, from, page!, 'fit').x);
    }
  });

  it('shrink does not scale the letterhead, under or over, while the content shrinks', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }]);
    const template = await makeTemplate();
    for (const layer of ['under', 'over'] as const) {
      const base = kitWith({ 'letterhead-layer': layer, 'header-left': 'HEADER-TEXT', 'footer-left': 'FOOTER-TEXT', 'shrink-content': false });
      const plain = await extractText((await stamp(input, base, { letterhead: template })).bytes);
      const shrunk = await extractText((await stamp(input, { ...base, 'shrink-content': true }, { letterhead: template })).bytes);
      shrunk.forEach((page, p) => {
        for (const item of lhItems(plain[p]!)) {
          const moved = lhItems(page).find((t) => t.str === item.str)!;
          near(moved.x, item.x, 0.01);
          near(moved.y, item.y, 0.01);
          near(moved.width, item.width, 0.01);
        }
        // The body text did move, so the shrink really ran.
        const body = page.items.find((t) => t.str.startsWith('Body'))!;
        const before = plain[p]!.items.find((t) => t.str.startsWith('Body'))!;
        expect(Math.abs(body.y - before.y) + Math.abs(body.x - before.x)).toBeGreaterThan(1);
      });
      const a = analyze(scanContent(await pageContent((await stamp(input, { ...base, 'shrink-content': true }, { letterhead: template })).bytes, 0)));
      expect([a.minQ, a.endQ, a.minMarked, a.endMarked]).toEqual([0, 0, 0, 0]);
    }
  });

  it('under with shrink: the letterhead stream is index 0, in front of the shrink wrapper', async () => {
    const { bytes } = await stamp(await makePdf([{ size: A4 }]), kitWith({ 'shrink-content': true, 'header-left': 'H' }), { letterhead: await makeTemplate() });
    const streams = await contentStreams(bytes, 0, (s) => decodePDFRawStream(s).decode());
    expect(scanContent(streams[0]!).map((o) => o.op)).toEqual(['BMC', 'q', 'cm', 'Do', 'Q', 'EMC']);
    // Followed by the shrink wrapper: q, the shrink matrix and a clip, before the page's own text.
    const rest = scanContent(streams.slice(1).join('\n')).map((o) => o.op);
    expect(rest.slice(0, 2)).toEqual(['q', 'q']);
    expect(rest).toContain('W');
  });

  it('draws on a page that has no content at all', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage(A4);
    const { bytes } = await stamp(await doc.save(), kitWith({}), { letterhead: await makeTemplate() });
    expect(lhItems((await extractText(bytes))[0]!)).toHaveLength(2);
  });
});

describe('first page', () => {
  const later = () => makeTemplate({ label: 'LATER' });
  const first = () => makeTemplate({ label: 'FIRST' });
  const input = () => makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]);
  const marksOf = async (bytes: Uint8Array) => (await extractText(bytes)).map((p) => lhItems(p).map((t) => t.str).sort());
  const L = marks('LATER');
  const F = marks('FIRST');

  it('uses the first-page template on page 1 and the later one after it', async () => {
    const { bytes } = await stamp(await input(), kitWith({ 'letterhead-first': 'assets/first.pdf' }), { letterhead: await later(), letterheadFirst: await first() });
    expect(await marksOf(bytes)).toEqual([[F.bottom, F.top], [L.bottom, L.top], [L.bottom, L.top]].map((p) => [...p].sort()));
  });

  it('uses the later template on page 1 too when there is no first-page template', async () => {
    const { bytes } = await stamp(await input(), kitWith({}), { letterhead: await later() });
    expect(await marksOf(bytes)).toEqual([[L.bottom, L.top], [L.bottom, L.top], [L.bottom, L.top]]);
  });

  it('first-page-letterhead: false removes the letterhead from page 1 only', async () => {
    for (const extra of [{}, { 'letterhead-first': 'assets/first.pdf' }]) {
      const { bytes } = await stamp(await input(), kitWith({ 'first-page-letterhead': false, ...extra }), { letterhead: await later(), letterheadFirst: await first() });
      expect(await marksOf(bytes)).toEqual([[], [L.bottom, L.top], [L.bottom, L.top]]);
    }
  });

  it('a first-page template alone leaves the later pages without a letterhead', async () => {
    const { bytes } = await stamp(await input(), kitWith({ letterhead: '', 'letterhead-first': 'assets/first.pdf' }), { letterheadFirst: await first() });
    expect(await marksOf(bytes)).toEqual([[F.bottom, F.top], [], []]);
  });

  it('a first-page template that cannot be used leaves page 1 bare, with a warning', async () => {
    const { bytes, warnings } = await stamp(await input(), kitWith({ 'letterhead-first': 'assets/first.pdf' }), { letterhead: await later(), letterheadFirst: await makeEncryptedPdf() });
    expect(await marksOf(bytes)).toEqual([[], [L.bottom, L.top], [L.bottom, L.top]]);
    expect(letterheadWarnings(warnings)).toHaveLength(1);
  });

  it('page 1 means the PDF own first page; a template other than page 1 of its file is never used', async () => {
    const { bytes } = await stamp(await input(), kitWith({}), { letterhead: await makeTemplate({ pages: 3, label: 'LATER' }) });
    expect((await marksOf(bytes)).flat().some((s) => s.includes('PAGE-'))).toBe(false);
  });
});

describe('with a cover page', () => {
  const L = marks('LATER');
  const F = marks('FIRST');
  const input = () => makePdf([{ size: A4 }, { size: LETTER }, { size: A4 }]);
  const coverKit = (patch: Partial<Kit> = {}) =>
    kitWith({ cover: true, 'cover-title': 'COVER-TITLE', 'letterhead-first': 'assets/first.pdf', ...patch });
  const marksOf = async (bytes: Uint8Array) => (await extractText(bytes)).map((p) => lhItems(p).map((t) => t.str).sort());

  it('the cover has no letterhead; page 1 of the PDF (output page 2) gets the first-page template', async () => {
    const { bytes, warnings } = await stamp(await input(), coverKit(), { letterhead: await makeTemplate({ label: 'LATER' }), letterheadFirst: await makeTemplate({ label: 'FIRST' }) });
    const pages = await extractText(bytes);
    expect(pages).toHaveLength(4);
    expect(pages[0]!.text).toContain('COVER-TITLE');
    expect(await marksOf(bytes)).toEqual([[], [F.bottom, F.top], [L.bottom, L.top], [L.bottom, L.top]]);
    // Two templates, two forms: the cover adds none.
    expect(await formXObjects(bytes)).toHaveLength(2);
    // The size warning counts the PDF's own pages (page 2 is the Letter page), not output pages.
    const size = warnings.filter((w) => w.code === 'letterhead-size');
    expect(size).toHaveLength(1);
    expect(size[0]!.pages).toEqual([2]);
  });

  it('first-page-letterhead means the PDF own page 1, not the cover', async () => {
    const { bytes } = await stamp(await input(), coverKit({ 'first-page-letterhead': false }), { letterhead: await makeTemplate({ label: 'LATER' }), letterheadFirst: await makeTemplate({ label: 'FIRST' }) });
    expect(await marksOf(bytes)).toEqual([[], [], [L.bottom, L.top], [L.bottom, L.top]]);
  });

  it('with one template for all pages, the cover still has none and every PDF page has it', async () => {
    const { bytes } = await stamp(await input(), kitWith({ cover: true }), { letterhead: await makeTemplate({ label: 'LATER' }) });
    expect(await marksOf(bytes)).toEqual([[], [L.bottom, L.top], [L.bottom, L.top], [L.bottom, L.top]]);
  });
});

describe('letterhead-size warning', () => {
  const sizeWarnings = (w: StampWarning[]) => w.filter((x) => x.code === 'letterhead-size');

  it('warns exactly once for every page whose proportions differ, listing the pages', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER }, { size: A4 }, { size: LETTER }, { size: LETTER }]);
    const { warnings } = await stamp(input, kitWith({}), { letterhead: await makeTemplate() });
    const found = sizeWarnings(warnings);
    expect(found).toHaveLength(1);
    expect(found[0]!.pages).toEqual([2, 4, 5]);
    expect(found[0]!.message).toContain('pages 2, 4–5');
    expect(found[0]!.page).toBeUndefined();
    expect(found[0]!.message).toContain('scaled to fit');
    expect(found[0]!.message).toContain('different proportions from pages 2, 4–5');
  });

  it('words the warning for stretch differently, and counts a rotated page by what it shows', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4, rotate: 90 }]);
    const { warnings } = await stamp(input, kitWith({ 'letterhead-fit': 'stretch' }), { letterhead: await makeTemplate() });
    expect(sizeWarnings(warnings)).toHaveLength(1);
    expect(sizeWarnings(warnings)[0]!.pages).toEqual([2]);
    expect(sizeWarnings(warnings)[0]!.message).toContain('stretched');
  });

  it('does not warn when the aspect ratios agree within 1 %', async () => {
    const template = await makeTemplate({ size: [595.28, 841.89] });
    const close = await makePdf([{ size: [595.28 * 1.004, 841.89] }, { size: A4 }, { size: [2 * 595.28, 2 * 841.89] }]);
    expect(sizeWarnings((await stamp(close, kitWith({}), { letterhead: template })).warnings)).toEqual([]);
    const off = await makePdf([{ size: [595.28 * 1.03, 841.89] }]);
    expect(sizeWarnings((await stamp(off, kitWith({}), { letterhead: template })).warnings)).toHaveLength(1);
  });

  it('does not warn for a page that has no letterhead', async () => {
    const input = await makePdf([{ size: LETTER }, { size: A4 }]);
    const { warnings } = await stamp(input, kitWith({ 'first-page-letterhead': false }), { letterhead: await makeTemplate() });
    expect(sizeWarnings(warnings)).toEqual([]);
  });
});

describe('a template that cannot be used is skipped, never a crash', () => {
  const input = () => makePdf([{ size: A4 }, { size: A4 }]);
  const cases: Array<[string, () => Promise<Uint8Array>, RegExp]> = [
    ['password-protected', makeEncryptedPdf, /it is password-protected/],
    ['empty (no drawing)', () => makeTemplate({ blank: true }), /its first page is empty/],
    ['empty (no /Contents)', () => makeTemplate({ noContents: true }), /first page is empty/],
    ['without pages', async () => (await PDFDocument.create({ updateMetadata: false })).save({ addDefaultPage: false }), /it has no pages/],
    ['not a PDF', async () => new TextEncoder().encode('plain text, not a PDF'), /could not be read/],
    ['with resources the library cannot embed', makeTemplateWithBadResources, /could not be read/],
    ['cut off', async () => (await makeTemplate()).slice(0, 300), /could not be read/],
    ['zero bytes', async () => new Uint8Array(), /could not be read/],
  ];

  for (const [name, make, reason] of cases) {
    it(`${name}: the page stays as stamped without a letterhead, with one warning naming the reason and the file`, async () => {
      const kit = kitWith({ 'header-left': 'HEADER-TEXT' });
      const withBad = await stamp(await input(), kit, { letterhead: await make() });
      const without = await stamp(await input(), kit, {});
      expect(withBad.bytes).toEqual(without.bytes);
      const found = letterheadWarnings(withBad.warnings);
      expect(found).toHaveLength(1);
      expect(found[0]!.code).toBe('letterhead');
      expect(found[0]!.message).toMatch(reason);
      expect(found[0]!.message).toContain('assets/letterhead.pdf');
    });
  }

  it('a missing file (no bytes) is skipped silently: the caller noted it', async () => {
    const { warnings } = await stamp(await input(), kitWith({}), {});
    expect(letterheadWarnings(warnings)).toEqual([]);
  });

  it('one good and one bad template: the good one is still drawn', async () => {
    const { bytes, warnings } = await stamp(await input(), kitWith({ 'letterhead-first': 'assets/first.pdf' }), {
      letterhead: await makeTemplate({ label: 'LATER' }),
      letterheadFirst: await makeEncryptedPdf(),
    });
    expect((await extractText(bytes))[1]!.items.some((t) => t.str === marks('LATER').top)).toBe(true);
    expect(letterheadWarnings(warnings)[0]!.message).toBe(
      'The first-page letterhead was skipped because it is password-protected: assets/first.pdf',
    );
  });

  it('a template with a damaged /Annots is used', async () => {
    const { bytes, warnings } = await stamp(await input(), kitWith({}), { letterhead: await makeTemplateWithBadAnnots() });
    expect(letterheadWarnings(warnings).filter((w) => w.code === 'letterhead')).toEqual([]);
    expect(lhItems((await extractText(bytes))[0]!)).toHaveLength(2);
  });
});

describe('the same file for letterhead and letterhead-first', () => {
  const input = () => makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]);
  const both = (patch: Partial<Kit> = {}) => kitWith({ 'letterhead-first': 'assets/letterhead.pdf', ...patch });

  it('is embedded once and drawn on every page', async () => {
    const { bytes } = await stamp(await input(), both(), { letterhead: await makeTemplate(), letterheadFirst: await makeTemplate() });
    expect(await formXObjects(bytes)).toHaveLength(1);
    for (const page of await extractText(bytes)) expect(lhItems(page)).toHaveLength(2);
  });

  it('says what is wrong with it once, as the letterhead', async () => {
    const { warnings } = await stamp(await input(), both(), { letterhead: await makeEncryptedPdf(), letterheadFirst: await makeEncryptedPdf() });
    expect(letterheadWarnings(warnings).map((w) => w.message)).toEqual([
      'The letterhead was skipped because it is password-protected: assets/letterhead.pdf',
    ]);
  });

  it('still embeds it once when only the first-page key is read (the later key has no bytes)', async () => {
    const { bytes } = await stamp(await input(), both(), { letterheadFirst: await makeTemplate() });
    expect(await formXObjects(bytes)).toHaveLength(1);
  });
});

describe('no letterhead set: nothing changes', () => {
  it('stamps byte for byte as before when the kit has no letterhead, whatever the assets', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }]);
    const kit = { ...DEFAULT_KIT, 'header-left': 'H {page}', watermark: true, 'shrink-content': true };
    const bare = await stamp(input, kit, {});
    const withAssets = await stamp(input, kit, { letterhead: await makeTemplate(), letterheadFirst: await makeTemplate() });
    expect(withAssets.bytes).toEqual(bare.bytes);
    expect(withAssets.warnings).toEqual(bare.warnings);
  });
});

describe('signed and protected outputs with a letterhead', () => {
  it('a signed PDF is saved incrementally: the signed bytes stay a prefix and the letterhead is drawn', async () => {
    const template = await makeTemplate();
    const signed = await signPdf(await makePdf([{ size: A4 }, { size: A4 }]), { useObjectStreams: false });
    const { bytes } = await stamp(signed, kitWith({ 'header-left': 'HEADER-TEXT' }), { letterhead: template });
    expect(hasPrefix(bytes, signed)).toBe(true);
    await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    expect(await formXObjects(bytes)).toHaveLength(1);
    const pages = await extractText(bytes);
    for (const page of pages) expect(lhItems(page)).toHaveLength(2);
    expect(pages[0]!.items.some((t) => t.str === 'HEADER-TEXT')).toBe(true);
    // The increment holds the new form once, not once per page.
    const added = new TextDecoder('latin1').decode(bytes.subarray(signed.length));
    expect(added.match(/\/Subtype\s*\/Form/g) ?? []).toHaveLength(1);
  });

  it('a protected PDF is unlocked, stamped with the letterhead and protected again', async () => {
    const template = await makeTemplate();
    const original = await makeProtectedPdf();
    const info = (await inspectEncryption(original))!;
    const unlocked = await unlockPdf(original, 'user-secret');
    if (!unlocked.ok || unlocked.passwordKind === 'none') throw new Error('unlock failed');
    const stamped = await stamp(unlocked.bytes, kitWith({}), { letterhead: template }, { incremental: false });
    const plan = outputProtectionFor(info, 'user-secret', unlocked.passwordKind);
    if (!plan.ok) throw new Error('no plan');
    const out = await protectPdf(stamped.bytes, plan.protection);
    expect((await inspectEncryption(out))?.needsPassword).toBe(true);
    const reopened = await unlockPdf(out, 'user-secret');
    if (!reopened.ok) throw new Error('reopen failed');
    expect(await formXObjects(reopened.bytes)).toHaveLength(1);
    const pages = await extractText(reopened.bytes);
    expect(pages).toHaveLength(2);
    for (const page of pages) {
      expect(lhItems(page)).toHaveLength(2);
      expect(page.items.some((t) => t.str.startsWith('Protected body text'))).toBe(true);
    }
  });
});
