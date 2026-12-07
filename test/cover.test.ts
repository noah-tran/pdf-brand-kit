// The cover page (task 9.3, TRD §5.5.9, PRD D17): layout, numbering, watermark, page labels, links,
// signed (incremental) and protected output. Positions are read back with pdf.js.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  StandardFonts,
} from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  detectSignatures,
  featurePermissions,
  inspectEncryption,
  outputProtectionFor,
  protectPdf,
  restrictKit,
  stampPdf,
  unlockPdf,
  type Kit,
  type StampAssets,
  type StampContext,
  type StampWarning,
} from '../src/core';
import {
  COVER_DATE_LIFT,
  COVER_LOGO_GAP,
  COVER_LOGO_HEIGHT,
  COVER_SUBTITLE_GAP,
  COVER_TITLE_MAX_LINES,
  COVER_TITLE_MIN_SIZE,
  COVER_TITLE_SIZE,
  createCoverPage,
  layoutCoverTitle,
} from '../src/core/cover';
import { MM } from '../src/core/layout';
import { pageContent, scanContent } from './helpers/content';
import { A4, LETTER, makeGeometryPdf, makePdf, makeProtectedPdf, PROTECTED_FIXTURE } from './helpers/fixtures';
import { imageCounts, inspect } from './helpers/inspect';
import { extractText, type PageText } from './helpers/pdfjs';
import { makePng } from './helpers/png';
import { buildPerfDoc } from './helpers/perf-fixtures';
import { signPdf } from './helpers/signatures';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const COVER_KIT = kitWith({
  cover: true,
  'cover-title': '{title}',
  'cover-subtitle': 'Prepared for Client A',
  'cover-date': '{date}',
  'header-right': '',
  'footer-right': '',
});
const pagesOf = (n: number, size: [number, number] = A4) => makePdf(Array.from({ length: n }, () => ({ size })));
const hasPrefix = (output: Uint8Array, input: Uint8Array) =>
  output.length > input.length && input.every((byte, i) => output[i] === byte);
const strict = (bytes: Uint8Array) => PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
const itemOf = (page: PageText, text: string) => {
  const item = page.items.find((i) => i.str.includes(text));
  if (!item) throw new Error(`"${text}" not found; the page has: ${page.text}`);
  return item;
};
const noteOf = (warnings: StampWarning[], code: StampWarning['code']) => warnings.filter((w) => w.code === code);

async function pageLabels(bytes: Uint8Array): Promise<string[] | null> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  const labels = await pdf.getPageLabels();
  await pdf.destroy();
  return labels;
}

/** The catalog's `/PageLabels /Nums` as plain numbers and label dictionaries, for exact checks. */
function readNums(doc: PDFDocument): Array<{ key: number; label: Record<string, string> }> {
  const root = doc.catalog.lookup(PDFName.of('PageLabels'), PDFDict);
  const nums = root.lookup(PDFName.of('Nums'), PDFArray);
  const out: Array<{ key: number; label: Record<string, string> }> = [];
  for (let i = 0; i < nums.size(); i += 2) {
    const label = nums.lookup(i + 1, PDFDict);
    const fields: Record<string, string> = {};
    for (const [k, v] of label.entries()) {
      const value = doc.context.lookup(v);
      fields[k.decodeText()] = value instanceof PDFString ? value.decodeText() : String(value);
    }
    out.push({ key: (nums.lookup(i) as PDFNumber).asNumber(), label: fields });
  }
  return out;
}

/** Matrix product of the `cm` operators before the first `Do`: where and how big the image is drawn. */
function imagePlacement(content: string): { x: number; y: number; width: number; height: number } {
  const ops = scanContent(content);
  let m = [1, 0, 0, 1, 0, 0];
  for (const { op, operands } of ops) {
    if (op === 'Do') break;
    if (op !== 'cm') continue;
    const [a, b, c, d, e, f] = operands.map(Number) as [number, number, number, number, number, number];
    // new CTM = operand matrix x current matrix
    m = [
      a * m[0]! + b * m[2]!,
      a * m[1]! + b * m[3]!,
      c * m[0]! + d * m[2]!,
      c * m[1]! + d * m[3]!,
      e * m[0]! + f * m[2]! + m[4]!,
      e * m[1]! + f * m[3]! + m[5]!,
    ];
  }
  return { x: m[4]!, y: m[5]!, width: m[0]!, height: m[3]! };
}

describe('layout (TRD §5.5.9)', () => {
  it('puts the cover first with the title, subtitle and date centered, top to bottom', async () => {
    const { bytes, warnings } = await stampPdf(await pagesOf(2), COVER_KIT, {}, ctx);
    expect(warnings).toEqual([]);
    const pages = await extractText(bytes);
    expect(pages).toHaveLength(3);
    const [cover, second] = pages as [PageText, PageText];
    expect(second.text).toContain('Body text of page 1');
    expect(cover.text).not.toContain('Body text');

    const title = itemOf(cover, 'Sample Title');
    const subtitle = itemOf(cover, 'Prepared for Client A');
    const date = itemOf(cover, '2026-12-05');
    // pdf.js reports advance widths without the kerning pdf-lib applies, so allow a couple of points.
    for (const item of [title, subtitle, date]) expect(Math.abs(item.x + item.width / 2 - cover.width / 2)).toBeLessThan(2);
    // pdf.js y grows downward: the title is above the subtitle, the date is lowest.
    expect(title.y).toBeLessThan(subtitle.y);
    expect(subtitle.y).toBeLessThan(date.y);
    // Without a logo the title starts 35 % from the top (its top edge; the baseline is one ascent lower).
    expect(title.y).toBeCloseTo(0.35 * cover.height + 0.718 * COVER_TITLE_SIZE, 0);
    // The subtitle's top is 8 mm below the title's last line (28 pt text, 1.2 line spacing, 14 pt ascent 0.718).
    expect(subtitle.y - title.y).toBeCloseTo(COVER_TITLE_SIZE * 0.482 + COVER_SUBTITLE_GAP + 0.718 * 14, 1);
    // The date stands above the bottom band.
    expect(date.y).toBeCloseTo(cover.height - (DEFAULT_KIT['band-bottom-mm'] * MM + COVER_DATE_LIFT), 0);
  });

  it('draws the logo 25 mm high with its top edge at 20 % of the page, and starts the title 15 mm below it', async () => {
    const assets: StampAssets = { logo: makePng(100, 40), logoType: 'png' };
    const input = await pagesOf(1);
    const { bytes } = await stampPdf(input, COVER_KIT, assets, ctx);
    const placement = imagePlacement(await pageContent(bytes, 0));
    const h = A4[1];
    expect(placement.height).toBeCloseTo(COVER_LOGO_HEIGHT, 1);
    expect(placement.width).toBeCloseTo((COVER_LOGO_HEIGHT * 100) / 40, 1);
    expect(placement.y + placement.height).toBeCloseTo(h * 0.8, 1);
    expect(placement.x + placement.width / 2).toBeCloseTo(A4[0] / 2, 1);

    const [cover] = await extractText(bytes);
    const title = itemOf(cover!, 'Sample Title');
    expect(title.y).toBeCloseTo(h * 0.2 + COVER_LOGO_HEIGHT + COVER_LOGO_GAP + 0.718 * COVER_TITLE_SIZE, 0);
  });

  it('embeds the logo once when header and cover both show it', async () => {
    const assets: StampAssets = { logo: makePng(100, 40), logoType: 'png' };
    const kit = kitWith({ ...COVER_KIT, 'logo-position': 'header-left', logo: 'assets/logo.png' });
    const { bytes } = await stampPdf(await pagesOf(2), kit, assets, ctx);
    const doc = await strict(bytes);
    let images = 0;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj && 'dict' in obj && (obj as { dict: PDFDict }).dict.get(PDFName.of('Subtype'))?.toString() === '/Image') images++;
    }
    expect(images).toBe(1);
    expect(await imageCounts(bytes)).toEqual([1, 1, 1]);
  });

  it('draws no logo when the kit has none, or its logo position is none', async () => {
    const assets: StampAssets = { logo: makePng(100, 40), logoType: 'png' };
    const none = await stampPdf(await pagesOf(1), kitWith({ ...COVER_KIT, 'logo-position': 'none', logo: 'assets/logo.png' }), assets, ctx);
    expect(await imageCounts(none.bytes)).toEqual([0, 0]);
    const missing = await stampPdf(await pagesOf(1), COVER_KIT, {}, ctx);
    expect(await imageCounts(missing.bytes)).toEqual([0, 0]);
  });

  it('shrinks a logo that is wider than the text area, keeping its aspect ratio', async () => {
    const assets: StampAssets = { logo: makePng(2000, 100), logoType: 'png' };
    const { bytes } = await stampPdf(await pagesOf(1), COVER_KIT, assets, ctx);
    const placement = imagePlacement(await pageContent(bytes, 0));
    const textWidth = A4[0] - 2 * 18 * MM;
    expect(placement.width).toBeLessThanOrEqual(textWidth + 0.01);
    expect(placement.width / placement.height).toBeCloseTo(20, 1);
    expect(placement.x + placement.width / 2).toBeCloseTo(A4[0] / 2, 1);
  });

  it('takes the size of the first page: Letter, a cropped page and a rotated page', async () => {
    for (const [specs, width, height] of [
      [[{ size: LETTER }, { size: A4 }], 612, 792],
      [[{ size: A4, cropBox: [10, 20, 300, 400] as [number, number, number, number] }], 300, 400],
      [[{ size: A4, rotate: 90 }], A4[1], A4[0]],
    ] as const) {
      const { bytes } = await stampPdf(await makeGeometryPdf([...specs]), COVER_KIT, {}, ctx);
      const doc = await strict(bytes);
      const cover = doc.getPage(0);
      expect(cover.getSize().width).toBeCloseTo(width, 1);
      expect(cover.getSize().height).toBeCloseTo(height, 1);
      expect(cover.getRotation().angle).toBe(0);
      expect(cover.getCropBox()).toMatchObject({ x: 0, y: 0 });
      const [text] = await extractText(bytes);
      expect([text!.width, text!.height]).toEqual([cover.getSize().width, cover.getSize().height]);
    }
  });

  it('gives the cover no rotation even when /Rotate is inherited from the page tree', async () => {
    const input = await makeGeometryPdf([{ size: A4 }, { size: A4 }], { inheritedRotate: 90 });
    const { bytes } = await stampPdf(input, COVER_KIT, {}, ctx);
    const doc = await strict(bytes);
    expect(doc.getPage(0).getRotation().angle).toBe(0);
    expect(doc.getPage(1).getRotation().angle).toBe(90);
    const [cover, body] = await extractText(bytes);
    // Page 1 shows landscape (90 degrees); the cover has that visible size, upright.
    expect([cover!.width, cover!.height]).toEqual([body!.width, body!.height]);
    const title = itemOf(cover!, 'Sample Title');
    expect(title.angle).toBeCloseTo(0, 1);
  });
});

describe('title layout', () => {
  async function bold() {
    const doc = await PDFDocument.create();
    return doc.embedFont(StandardFonts.HelveticaBold);
  }

  it('keeps a short title on one line at 28 pt', async () => {
    expect(layoutCoverTitle('Sample Title', await bold(), 400)).toEqual({ lines: ['Sample Title'], size: COVER_TITLE_SIZE });
  });

  it('wraps a longer title at 28 pt, up to 4 lines', async () => {
    const layout = layoutCoverTitle('Quarterly review of the sample programme for Client A in the third quarter', await bold(), 400);
    expect(layout.size).toBe(COVER_TITLE_SIZE);
    expect(layout.lines.length).toBeGreaterThan(1);
    expect(layout.lines.length).toBeLessThanOrEqual(COVER_TITLE_MAX_LINES);
    expect(layout.lines.join(' ')).toBe('Quarterly review of the sample programme for Client A in the third quarter');
  });

  it('shrinks in 2 pt steps when 4 lines are not enough, then cuts with an ellipsis at 16 pt', async () => {
    const font = await bold();
    const text = Array.from({ length: 14 }, (_, i) => `Section${i}`).join(' ');
    const shrunk = layoutCoverTitle(text, font, 300);
    expect(shrunk.size).toBeLessThan(COVER_TITLE_SIZE);
    expect(shrunk.size).toBeGreaterThanOrEqual(COVER_TITLE_MIN_SIZE);
    expect((COVER_TITLE_SIZE - shrunk.size) % 2).toBe(0);
    expect(shrunk.lines.length).toBeLessThanOrEqual(COVER_TITLE_MAX_LINES);
    expect(shrunk.lines.join(' ')).toBe(text);

    const long = Array.from({ length: 80 }, (_, i) => `Section${i}`).join(' ');
    const cut = layoutCoverTitle(long, font, 300);
    expect(cut.size).toBe(COVER_TITLE_MIN_SIZE);
    expect(cut.lines).toHaveLength(COVER_TITLE_MAX_LINES);
    expect(cut.lines[3]!.endsWith('…')).toBe(true);
    for (const line of cut.lines) expect(font.widthOfTextAtSize(line, cut.size)).toBeLessThanOrEqual(300);
  });

  it('breaks a single word that is wider than a line', async () => {
    const font = await bold();
    const layout = layoutCoverTitle('A'.repeat(60), font, 200);
    expect(layout.lines.length).toBeGreaterThan(1);
    for (const line of layout.lines) expect(font.widthOfTextAtSize(line, layout.size)).toBeLessThanOrEqual(200);
    expect(layout.lines.join('')).toBe('A'.repeat(60));
  });

  it('draws a long title and subtitle inside the side bands, with an ellipsis for a long subtitle', async () => {
    const kit = kitWith({
      ...COVER_KIT,
      'band-left-mm': 30,
      'band-right-mm': 30,
      'cover-title': Array.from({ length: 80 }, (_, i) => `Section${i}`).join(' '),
      'cover-subtitle': Array.from({ length: 60 }, (_, i) => `detail${i}`).join(' '),
    });
    const { bytes } = await stampPdf(await pagesOf(1), kit, {}, ctx);
    const [cover] = await extractText(bytes);
    const left = 30 * MM;
    const right = A4[0] - 30 * MM;
    for (const item of cover!.items) {
      if (item.str.includes('2026')) continue;
      expect(item.x).toBeGreaterThanOrEqual(left - 0.5);
      expect(item.x + item.width).toBeLessThanOrEqual(right + 0.5);
    }
    expect(cover!.text).toContain('…');
    // 4 title lines, 2 subtitle lines, 1 date.
    expect(cover!.items).toHaveLength(7);
  });
});

describe('placeholders and warnings on the cover', () => {
  it('fills {title}, {date}, {file} and {pages}; {page} is empty', async () => {
    const kit = kitWith({
      ...COVER_KIT,
      'cover-title': '{title}',
      'cover-subtitle': '{file}, {pages} pages{page}',
      'cover-date': 'Issued {date}',
    });
    const { bytes, warnings } = await stampPdf(await pagesOf(3), kit, {}, ctx);
    expect(warnings).toEqual([]);
    const [cover] = await extractText(bytes);
    expect(cover!.text).toContain('Sample Title');
    expect(cover!.items.map((i) => i.str)).toContain('sample, 3 pages'); // {page} left nothing behind
    expect(cover!.text).toContain('Issued 2026-12-05');
  });

  it('reports an unknown placeholder and unsupported characters, naming the field and no page', async () => {
    const kit = kitWith({
      ...COVER_KIT,
      'cover-title': '{tilte} 日本',
      'cover-subtitle': '',
      'cover-date': '',
    });
    const { bytes, warnings } = await stampPdf(await pagesOf(1), kit, {}, ctx);
    const unknown = noteOf(warnings, 'unknown-placeholder');
    expect(unknown).toHaveLength(1);
    expect(unknown[0]!.message).toContain('{tilte}');
    expect(unknown[0]!.message).toContain('cover-title');
    expect(unknown[0]!.page).toBeUndefined();
    const chars = noteOf(warnings, 'unsupported-characters');
    expect(chars).toHaveLength(1);
    expect(chars[0]!.message).toContain('cover-title');
    const [cover] = await extractText(bytes);
    expect(cover!.text).toContain('{tilte} ??');
  });

  it('draws nothing for empty fields', async () => {
    const kit = kitWith({ ...COVER_KIT, 'cover-title': '', 'cover-subtitle': '', 'cover-date': '  ' });
    const { bytes } = await stampPdf(await pagesOf(1), kit, {}, ctx);
    const [cover] = await extractText(bytes);
    expect(cover!.items).toEqual([]);
  });

  it('does not repeat a warning the pages already gave (a watermark text with an unknown placeholder)', async () => {
    const kit = kitWith({ ...COVER_KIT, watermark: true, 'watermark-text': '{nope}' });
    const { warnings } = await stampPdf(await pagesOf(2), kit, {}, ctx);
    expect(noteOf(warnings, 'unknown-placeholder')).toHaveLength(1);
  });
});

describe('numbering, bands and parity exclude the cover', () => {
  const BANDS = kitWith({
    ...COVER_KIT,
    'header-left': 'HEADLEFT',
    'header-right': 'HEADRIGHT',
    'footer-left': 'FOOTLEFT',
    'footer-center': 'Page {page} of {pages}',
    'footer-right': '',
  });

  it('gives the cover no header, footer or page number and numbers the PDF from 1', async () => {
    const { bytes } = await stampPdf(await pagesOf(3), BANDS, {}, ctx);
    const pages = await extractText(bytes);
    expect(pages).toHaveLength(4);
    for (const word of ['HEADLEFT', 'HEADRIGHT', 'FOOTLEFT', 'Page ']) expect(pages[0]!.text).not.toContain(word);
    expect(pages[1]!.text).toContain('Page 1 of 3');
    expect(pages[2]!.text).toContain('Page 2 of 3');
    expect(pages[3]!.text).toContain('Page 3 of 3');
    expect(pages[1]!.text).toContain('HEADLEFT');
  });

  it('keeps the first-page options on the PDF\'s own first page', async () => {
    const kit = kitWith({ ...BANDS, 'first-page-header': false, 'first-page-footer': false });
    const { bytes } = await stampPdf(await pagesOf(2), kit, {}, ctx);
    const pages = await extractText(bytes);
    expect(pages[1]!.text).not.toContain('HEADLEFT'); // the PDF's page 1
    expect(pages[1]!.text).not.toContain('Page 1');
    expect(pages[2]!.text).toContain('HEADLEFT'); // the PDF's page 2
  });

  it('counts odd and even pages by the PDF\'s own numbers (mirroring skips the cover)', async () => {
    const kit = kitWith({ ...BANDS, 'mirror-even-pages': true, 'footer-center': '' });
    const { bytes } = await stampPdf(await pagesOf(3), kit, {}, ctx);
    const pages = await extractText(bytes);
    const xOf = (i: number) => itemOf(pages[i]!, 'FOOTLEFT').x;
    // output page 2 = PDF page 1 (odd): left slot at the left; output page 3 = PDF page 2 (even): at the right.
    expect(xOf(1)).toBeLessThan(pages[1]!.width / 2);
    expect(xOf(2)).toBeGreaterThan(pages[2]!.width / 2);
    expect(xOf(3)).toBeLessThan(pages[3]!.width / 2);
    expect(pages[0]!.text).not.toContain('FOOTLEFT');
  });

  it('plans the same pages with and without the cover, apart from the added page', async () => {
    const input = await pagesOf(3);
    const without = await extractText((await stampPdf(input, kitWith({ ...BANDS, cover: false }), {}, ctx)).bytes);
    const withCover = await extractText((await stampPdf(input, BANDS, {}, ctx)).bytes);
    expect(withCover.slice(1).map((p) => p.items)).toEqual(without.map((p) => p.items));
  });
});

describe('watermark on the cover', () => {
  const WM = kitWith({ ...COVER_KIT, watermark: true, 'watermark-text': 'SAMPLE MARK' });

  it('draws the text watermark on the cover and on every page', async () => {
    const { bytes } = await stampPdf(await pagesOf(2), WM, {}, ctx);
    const pages = await extractText(bytes);
    for (const page of pages) expect(page.text).toContain('SAMPLE MARK');
  });

  it('keeps first-page-watermark for the PDF\'s own page 1 and still marks the cover', async () => {
    const { bytes } = await stampPdf(await pagesOf(2), kitWith({ ...WM, 'first-page-watermark': false }), {}, ctx);
    const pages = await extractText(bytes);
    expect(pages[0]!.text).toContain('SAMPLE MARK'); // the cover
    expect(pages[1]!.text).not.toContain('SAMPLE MARK'); // the PDF's page 1
    expect(pages[2]!.text).toContain('SAMPLE MARK');
  });

  it('draws no watermark on the cover when the watermark is off', async () => {
    const { bytes } = await stampPdf(await pagesOf(1), kitWith({ ...WM, watermark: false }), {}, ctx);
    const [cover, page] = await extractText(bytes);
    expect(cover!.text).not.toContain('SAMPLE MARK');
    expect(page!.text).not.toContain('SAMPLE MARK');
  });

  it('draws the image watermark on the cover, embedding it once', async () => {
    const kit = kitWith({ ...WM, 'watermark-image': 'assets/watermark.png' });
    const assets: StampAssets = { watermarkImage: makePng(200, 100), watermarkImageType: 'png' };
    const { bytes } = await stampPdf(await pagesOf(2), kit, assets, ctx);
    expect(await imageCounts(bytes)).toEqual([1, 1, 1]);
    const doc = await strict(bytes);
    const images = [...doc.context.enumerateIndirectObjects()].filter(
      ([, obj]) => obj && 'dict' in obj && (obj as { dict: PDFDict }).dict.get(PDFName.of('Subtype'))?.toString() === '/Image',
    );
    expect(images.length).toBeLessThanOrEqual(2); // the image (and at most its soft mask)
    const placement = imagePlacement(await pageContent(bytes, 0));
    expect(Math.hypot(placement.width, placement.height)).toBeGreaterThan(0);
  });

  it('puts the watermark under the cover text (it is drawn first, as an artifact)', async () => {
    const { bytes } = await stampPdf(await pagesOf(1), WM, {}, ctx);
    const ops = scanContent(await pageContent(bytes, 0));
    // The stamp mark (ADR-0010) comes first: an empty artifact, a BDC and its EMC.
    expect(ops.slice(0, 2).map((o) => o.op)).toEqual(['BDC', 'EMC']);
    const artifactEnd = ops.findIndex((o, i) => i > 1 && o.op === 'EMC');
    expect(ops[0]!.op === 'BMC' || ops.slice(0, artifactEnd).some((o) => o.op === 'BMC' && o.operands[0] === '/Artifact')).toBe(true);
    expect(ops.slice(0, artifactEnd).some((o) => o.op === 'Tj')).toBe(true); // the watermark text
    expect(ops.slice(artifactEnd + 1).filter((o) => o.op === 'Tj')).toHaveLength(3); // title, subtitle, date
  });
});

describe('page labels', () => {
  /** A copy of `input` with the given catalog `/PageLabels` (built by `make`). */
  async function withLabels(input: Uint8Array, make: (doc: PDFDocument) => unknown): Promise<Uint8Array> {
    const doc = await PDFDocument.load(input, { updateMetadata: false });
    doc.catalog.set(PDFName.of('PageLabels'), make(doc) as never);
    return doc.save({ useObjectStreams: false });
  }

  it('adds Cover and decimal labels when the PDF has none, and a viewer shows "Cover, 1, 2"', async () => {
    const { bytes, warnings } = await stampPdf(await pagesOf(3), COVER_KIT, {}, ctx);
    expect(noteOf(warnings, 'page-labels')).toEqual([]);
    const doc = await strict(bytes);
    expect(readNums(doc)).toEqual([
      { key: 0, label: { P: 'Cover' } },
      { key: 1, label: { S: '/D', St: '1' } },
    ]);
    expect(await pageLabels(bytes)).toEqual(['Cover', '1', '2', '3']);
  });

  it('adds no labels without a cover', async () => {
    const { bytes } = await stampPdf(await pagesOf(2), kitWith({ ...COVER_KIT, cover: false }), {}, ctx);
    expect((await strict(bytes)).catalog.get(PDFName.of('PageLabels'))).toBeUndefined();
    expect(await pageLabels(bytes)).toBeNull();
  });

  it('shifts every key of a flat /Nums list by one and puts the cover label first', async () => {
    const input = await withLabels(await pagesOf(5), (doc) =>
      doc.context.obj({
        Nums: [
          0, doc.context.obj({ S: PDFName.of('r') }),
          2, doc.context.obj({ S: PDFName.of('D'), St: 1 }),
          4, doc.context.obj({ P: PDFString.of('A-'), S: PDFName.of('D'), St: 7 }),
        ],
      }),
    );
    expect(await pageLabels(input)).toEqual(['i', 'ii', '1', '2', 'A-7']);
    const { bytes, warnings } = await stampPdf(input, COVER_KIT, {}, ctx);
    expect(noteOf(warnings, 'page-labels')).toEqual([]);
    expect(readNums(await strict(bytes)).map((e) => e.key)).toEqual([0, 1, 3, 5]);
    expect(await pageLabels(bytes)).toEqual(['Cover', 'i', 'ii', '1', '2', 'A-7']);
  });

  it('keeps the default numbering for the pages before the first label of a list that starts later', async () => {
    const input = await withLabels(await pagesOf(4), (doc) =>
      doc.context.obj({ Nums: [2, doc.context.obj({ S: PDFName.of('r') })] }),
    );
    const { bytes } = await stampPdf(input, COVER_KIT, {}, ctx);
    expect(await pageLabels(bytes)).toEqual(['Cover', '1', '2', 'i', 'ii']);
  });

  it('keeps an indirect /PageLabels indirect', async () => {
    const input = await withLabels(await pagesOf(2), (doc) =>
      doc.context.register(doc.context.obj({ Nums: [0, doc.context.obj({ S: PDFName.of('R') })] })),
    );
    const before = (await PDFDocument.load(input)).catalog.get(PDFName.of('PageLabels'));
    expect(before).toBeInstanceOf(PDFRef);
    const { bytes } = await stampPdf(input, COVER_KIT, {}, ctx);
    const doc = await strict(bytes);
    expect(doc.catalog.get(PDFName.of('PageLabels'))).toEqual(before);
    expect(await pageLabels(bytes)).toEqual(['Cover', 'I', 'II']);
  });

  it('leaves a tree with /Kids as it is, with one page-labels warning, and still adds the cover', async () => {
    const input = await withLabels(await pagesOf(3), (doc) => {
      const leaf = doc.context.register(
        doc.context.obj({ Limits: [0, 2], Nums: [0, doc.context.obj({ S: PDFName.of('D'), St: 1 })] }),
      );
      return doc.context.obj({ Kids: [leaf] });
    });
    const { bytes, warnings } = await stampPdf(input, COVER_KIT, {}, ctx);
    const labelWarnings = noteOf(warnings, 'page-labels');
    expect(labelWarnings).toHaveLength(1);
    expect(labelWarnings[0]!.page).toBeUndefined();
    const doc = await strict(bytes);
    expect(doc.getPageCount()).toBe(4);
    const root = doc.catalog.lookup(PDFName.of('PageLabels'), PDFDict);
    expect(root.has(PDFName.of('Nums'))).toBe(false);
    const kids = root.lookup(PDFName.of('Kids'), PDFArray);
    const leaf = kids.lookup(0, PDFDict);
    expect(readLeafKeys(leaf)).toEqual([0]);
    const [cover] = await extractText(bytes);
    expect(cover!.text).toContain('Sample Title');
  });

  it('warns once and leaves a list it cannot read', async () => {
    const input = await withLabels(await pagesOf(2), (doc) => doc.context.obj({ Nums: [0] }));
    const { bytes, warnings } = await stampPdf(input, COVER_KIT, {}, ctx);
    expect(noteOf(warnings, 'page-labels')).toHaveLength(1);
    expect((await strict(bytes)).getPageCount()).toBe(3);
  });

  function readLeafKeys(leaf: PDFDict): number[] {
    const nums = leaf.lookup(PDFName.of('Nums'), PDFArray);
    return Array.from({ length: nums.size() / 2 }, (_, i) => (nums.lookup(2 * i) as PDFNumber).asNumber());
  }
});

describe('bookmarks, links and named destinations still resolve', () => {
  /**
   * Five pages with an outline, links (explicit and GoTo), a named destination in the old `/Dests`
   * dictionary, one in the `/Names /Dests` tree, links that use both, and an /OpenAction.
   */
  async function makeLinkedPdf(): Promise<Uint8Array> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const pages = Array.from({ length: 5 }, (_, i) => {
      const p = doc.addPage(A4);
      p.drawText(`Body text of page ${i + 1}`, { x: 100, y: 400, size: 14, font });
      return p;
    });
    const ctxt = doc.context;
    const dest = (i: number) => [pages[i]!.ref, PDFName.of('XYZ'), 72, 700, 0];
    const outlines = ctxt.nextRef();
    const items = [0, 2, 4].map((p, i) => ({ ref: ctxt.nextRef(), page: p, i }));
    items.forEach(({ ref, page, i }) => {
      const entries: Record<string, unknown> = {
        Title: PDFHexString.fromText(`Section ${i + 1}`),
        Parent: outlines,
        Dest: dest(page),
      };
      if (i > 0) entries.Prev = items[i - 1]!.ref;
      if (i < items.length - 1) entries.Next = items[i + 1]!.ref;
      ctxt.assign(ref, ctxt.obj(entries as never));
    });
    ctxt.assign(outlines, ctxt.obj({ Type: 'Outlines', First: items[0]!.ref, Last: items[2]!.ref, Count: 3 }));
    doc.catalog.set(PDFName.of('Outlines'), outlines);
    const link = (rect: number[], extra: Record<string, unknown>) =>
      ctxt.register(ctxt.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...extra }));
    pages[0]!.node.addAnnot(link([100, 700, 200, 720], { Dest: dest(3) }));
    pages[0]!.node.addAnnot(link([100, 650, 200, 670], { A: ctxt.obj({ S: 'GoTo', D: dest(1) }) }));
    pages[0]!.node.addAnnot(link([100, 600, 200, 620], { Dest: PDFString.of('tree-dest') }));
    pages[0]!.node.addAnnot(link([100, 550, 200, 570], { Dest: PDFName.of('legacy-dest') }));
    pages[4]!.node.addAnnot(link([50, 500, 150, 520], { Dest: dest(0) }));
    doc.catalog.set(PDFName.of('Dests'), ctxt.obj({ 'legacy-dest': dest(2) }));
    doc.catalog.set(
      PDFName.of('Names'),
      ctxt.obj({ Dests: ctxt.obj({ Names: [PDFString.of('tree-dest'), dest(4)] }) }),
    );
    doc.catalog.set(PDFName.of('OpenAction'), ctxt.obj(dest(1)));
    return doc.save({ useObjectStreams: false });
  }

  const refs = async (bytes: Uint8Array) => (await PDFDocument.load(bytes, { updateMetadata: false })).getPages().map((p) => p.ref.toString());

  for (const [name, patch] of [
    ['a plain stamp', {}],
    ['shrink on', { 'shrink-content': true, 'header-right': 'Header', 'footer-right': 'Footer' }],
  ] as const) {
    it(`keeps every target on the same page object (${name})`, async () => {
      const input = await makeLinkedPdf();
      const before = await inspect(input);
      expect(before.outline.map((o) => o.pageIndex)).toEqual([0, 2, 4]);
      const { bytes } = await stampPdf(input, kitWith({ ...COVER_KIT, ...patch }), {}, ctx);
      const after = await inspect(bytes);
      expect(after.pageCount).toBe(before.pageCount + 1);
      // Same page objects, the cover in front.
      expect((await refs(bytes)).slice(1)).toEqual(await refs(input));
      expect(after.outline.map((o) => o.pageIndex)).toEqual(before.outline.map((o) => o.pageIndex! + 1));
      expect(after.internalLinks).toEqual(
        before.internalLinks.map((l) => ({ pageIndex: l.pageIndex + 1, targetPage: l.targetPage === null ? null : l.targetPage + 1 })),
      );
      expect(after.internalLinks.every((l) => l.targetPage !== null)).toBe(true);
      // The /OpenAction still points at the second page of the PDF (the old page 2).
      const doc = await strict(bytes);
      const open = doc.catalog.lookup(PDFName.of('OpenAction'), PDFArray);
      expect(open.get(0)).toEqual(doc.getPage(2).ref);
    });
  }
});

describe('signed PDFs (incremental update)', () => {
  for (const [layout, useObjectStreams] of [
    ['classic xref table', false],
    ['xref stream', true],
  ] as const) {
    it(`keeps the signed bytes as an exact prefix and adds the cover (${layout})`, async () => {
      const signed = await signPdf(await pagesOf(3), { useObjectStreams });
      const { bytes, warnings } = await stampPdf(signed, COVER_KIT, {}, ctx);
      expect(warnings).toEqual([]);
      expect(hasPrefix(bytes, signed)).toBe(true);
      const doc = await strict(bytes);
      expect(doc.getPageCount()).toBe(4);
      expect(detectSignatures(doc).count).toBe(1);
      const pages = await extractText(bytes);
      expect(pages[0]!.text).toContain('Sample Title');
      expect(pages[1]!.text).toContain('Body text of page 1');
      expect(await pageLabels(bytes)).toEqual(['Cover', '1', '2', '3']);
    });
  }

  // PDFContext.assign on an existing ref is not tracked by the incremental snapshot, so an indirect
  // /PageLabels has to be changed through its own dictionary (docs/LESSONS.md).
  for (const [layout, useObjectStreams] of [
    ['classic xref table', false],
    ['xref stream', true],
  ] as const) {
    it(`shifts an indirect flat /PageLabels list in the increment (${layout})`, async () => {
      const base = await PDFDocument.load(await pagesOf(3), { updateMetadata: false });
      const labels = base.context.register(
        base.context.obj({ Nums: [0, base.context.obj({ S: PDFName.of('R') })] }),
      );
      base.catalog.set(PDFName.of('PageLabels'), labels);
      const signed = await signPdf(await base.save({ useObjectStreams: false }), { useObjectStreams });
      expect(await pageLabels(signed)).toEqual(['I', 'II', 'III']);
      const { bytes, warnings } = await stampPdf(signed, COVER_KIT, {}, ctx);
      expect(warnings).toEqual([]);
      expect(hasPrefix(bytes, signed)).toBe(true);
      expect(await pageLabels(bytes)).toEqual(['Cover', 'I', 'II', 'III']);
      // Still one indirect object behind the same ref.
      expect((await strict(bytes)).catalog.get(PDFName.of('PageLabels'))).toEqual(labels);
    });
  }

  it('keeps links and bookmarks on the same pages and shifts a flat label list', async () => {
    const base = await buildPerfDoc(6);
    base.catalog.set(
      PDFName.of('PageLabels'),
      base.context.obj({ Nums: [0, base.context.obj({ S: PDFName.of('D'), St: 1 })] }),
    );
    const signed = await signPdf(await base.save({ useObjectStreams: false }), { useObjectStreams: false });
    const before = await inspect(signed);
    const { bytes } = await stampPdf(signed, COVER_KIT, {}, ctx);
    expect(hasPrefix(bytes, signed)).toBe(true);
    const after = await inspect(bytes);
    expect(after.outline.map((o) => o.pageIndex)).toEqual(before.outline.map((o) => o.pageIndex! + 1));
    expect(after.internalLinks).toEqual(
      before.internalLinks.map((l) => ({ pageIndex: l.pageIndex + 1, targetPage: l.targetPage! + 1 })),
    );
    expect(await pageLabels(bytes)).toEqual(['Cover', '1', '2', '3', '4', '5', '6']);
  });
});

describe('protected PDFs', () => {
  it('stamps the unlocked copy with a cover and protects the result with the source password', async () => {
    const input = await makeProtectedPdf();
    const info = await inspectEncryption(input);
    if (!info) throw new Error('the fixture is not encrypted');
    const unlocked = await unlockPdf(input, 'user-secret');
    if (!unlocked.ok || unlocked.passwordKind === 'none') throw new Error('unlock failed');
    const stamped = await stampPdf(unlocked.bytes, COVER_KIT, {}, ctx, { incremental: false });
    expect(stamped.warnings).toEqual([]);
    const plan = outputProtectionFor(info, 'user-secret', unlocked.passwordKind);
    if (!plan.ok) throw new Error(`no protection plan: ${plan.reason}`);
    const protectedBytes = await protectPdf(stamped.bytes, plan.protection);

    expect((await inspectEncryption(protectedBytes))?.needsPassword).toBe(true);
    const reopened = await unlockPdf(protectedBytes, 'user-secret');
    expect(reopened.ok && reopened.passwordKind).toBe('user');
    if (!reopened.ok) return;
    const doc = await strict(reopened.bytes);
    expect(doc.getPageCount()).toBe(PROTECTED_FIXTURE.pageCount + 1);
    const pages = await extractText(reopened.bytes);
    expect(pages[0]!.text).toContain('Sample Title');
    expect(pages[1]!.text).toContain(PROTECTED_FIXTURE.pageText(1));
    expect(await pageLabels(reopened.bytes)).toEqual(['Cover', '1', '2']);
    // The cover's strings (the label and the text) are sealed like every other string.
    expect(new TextDecoder('latin1').decode(protectedBytes)).not.toContain('Prepared for Client A');
  });

  it('leaves the cover out when the owner forbids inserting pages (D29: restrictKit)', async () => {
    const input = await makeProtectedPdf({ permissions: { documentAssembly: false } });
    const info = await inspectEncryption(input);
    if (!info) throw new Error('the fixture is not encrypted');
    const perms = featurePermissions(info);
    expect(perms).toEqual({ stamp: true, shrink: true, cover: false });
    const unlocked = await unlockPdf(input, 'user-secret');
    if (!unlocked.ok) throw new Error('unlock failed');
    const restricted = restrictKit(COVER_KIT, perms);
    expect(restricted.cover).toBe(false);
    const { bytes } = await stampPdf(unlocked.bytes, restricted, {}, ctx, { incremental: false });
    expect((await strict(bytes)).getPageCount()).toBe(PROTECTED_FIXTURE.pageCount);
    expect((await strict(bytes)).catalog.get(PDFName.of('PageLabels'))).toBeUndefined();
  });
});

describe('createCoverPage on its own (the later dossier release)', () => {
  const size = { width: A4[0], height: A4[1] };

  it('tells a JPG logo from its bytes, whatever logoType says', async () => {
    const jpg = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/logo.jpg', import.meta.url))));
    const doc = await PDFDocument.load(await pagesOf(1), { updateMetadata: false });
    await createCoverPage(doc, COVER_KIT, { logo: jpg, logoType: 'png' }, ctx, { size, index: 0 });
    expect(await imageCounts(await doc.save())).toEqual([1, 0]);
  });

  it('passes the warning for an unreadable watermark image to the caller', async () => {
    const doc = await PDFDocument.load(await pagesOf(1), { updateMetadata: false });
    const kit = kitWith({ ...COVER_KIT, watermark: true, 'watermark-image': 'assets/watermark.png' });
    const warned: StampWarning[] = [];
    await createCoverPage(
      doc,
      kit,
      { watermarkImage: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]), watermarkImageType: 'png' },
      ctx,
      { size, index: 0, warn: (_key, w) => warned.push(w) },
    );
    expect(warned.map((w) => w.code)).toEqual(['watermark-image']);
    expect(doc.getPageCount()).toBe(2);
  });
});

describe('without a cover', () => {
  it('changes nothing: the same pages, no labels, no cover text', async () => {
    const input = await pagesOf(2);
    const { bytes } = await stampPdf(input, kitWith({ ...COVER_KIT, cover: false }), {}, ctx);
    const doc = await strict(bytes);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.catalog.get(PDFName.of('PageLabels'))).toBeUndefined();
    const pages = await extractText(bytes);
    expect(pages.map((p) => p.text).join(' ')).not.toContain('Prepared for Client A');
  });
});
