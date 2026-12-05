// Odd and even pages (F19, D18, TRD §5.5.7): with `mirror-even-pages`, even pages (by the PDF's own
// page number) swap the left and right slots, the logo side and the side bands. Odd pages and
// center slots never change. The page plan carries the mirrored values, so the stamp and the
// overlap check agree.
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, findBandOverlaps, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { MM, pageFrame } from '../src/core/layout';
import { planPage, type PagePlanInput } from '../src/core/page-plan';
import type { PageTextBoxes } from '../src/core/overlap';
import { A4, LETTER, makeGeometryPdf, type GeometryPageSpec } from './helpers/fixtures';
import { extractText, type PageText } from './helpers/pdfjs';
import { makePng } from './helpers/png';
import { extractImageBoxes } from './helpers/snapshot';

const W = 595.28;
const H = 841.89;
const ctx: StampContext = { title: 'Mirror Title', date: '2026-12-04', file: 'fixture', properties: {} };
const NO_ASSETS: StampAssets = {};

const kit: Kit = {
  ...DEFAULT_KIT,
  'header-left': 'HL',
  'header-center': 'HC',
  'header-right': 'HR',
  'footer-left': 'FL',
  'footer-center': 'FC',
  'footer-right': 'FR',
  'band-left-mm': 30,
  'band-right-mm': 10,
  'mirror-even-pages': true,
};

const near = (actual: number, expected: number, tol = 1) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

function plan(k: Kit, pageNumber: number, patch: Partial<PagePlanInput> = {}) {
  return planPage({
    kit: k,
    frame: pageFrame({ x: 0, y: 0, width: W, height: H }, 0),
    pageNumber,
    pageCount: 10,
    hasLogo: false,
    logoHeight: 8 * MM,
    textHeight: (size) => size,
    ...patch,
  });
}

function find(page: PageText, str: string) {
  const item = page.items.find((t) => t.str === str);
  expect(item, `"${str}" on page (found: ${page.items.map((t) => t.str).join(' | ')})`).toBeDefined();
  return item!;
}

describe('planPage: mirroring', () => {
  it('leaves odd pages unchanged', () => {
    for (const n of [1, 3, 5]) {
      const p = plan(kit, n);
      expect([p.bandLeftMm, p.bandRightMm]).toEqual([30, 10]);
      expect(p.header!.slotKeys).toEqual({ left: 'header-left', center: 'header-center', right: 'header-right' });
      expect(p.footer!.slotKeys).toEqual({ left: 'footer-left', center: 'footer-center', right: 'footer-right' });
    }
  });

  it('swaps side bands and left and right slots on even pages; center stays', () => {
    for (const n of [2, 4, 10]) {
      const p = plan(kit, n);
      expect([p.bandLeftMm, p.bandRightMm]).toEqual([10, 30]);
      expect(p.left).toBeCloseTo(10 * MM, 9);
      expect(p.right).toBeCloseTo(W - 30 * MM, 9);
      expect(p.header!.slotKeys).toEqual({ left: 'header-right', center: 'header-center', right: 'header-left' });
      expect(p.footer!.slotKeys).toEqual({ left: 'footer-right', center: 'footer-center', right: 'footer-left' });
    }
  });

  it('does nothing with the toggle off', () => {
    const off: Kit = { ...kit, 'mirror-even-pages': false };
    const p = plan(off, 2);
    expect([p.bandLeftMm, p.bandRightMm]).toEqual([30, 10]);
    expect(p.header!.slotKeys.left).toBe('header-left');
    expect(p.header!.slotKeys.right).toBe('header-right');
  });

  it('computes slotUsed from the mirrored template', () => {
    const k: Kit = { ...kit, 'header-left': 'H', 'header-right': '', 'header-center': '' };
    expect(plan(k, 1).header!.slotUsed).toEqual({ left: true, center: false, right: false });
    expect(plan(k, 2).header!.slotUsed).toEqual({ left: false, center: false, right: true });
  });

  it('swaps the logo side on even pages and keeps the band', () => {
    const cases = [
      ['header-left', 'header', 'left', 'right'],
      ['header-right', 'header', 'right', 'left'],
      ['footer-left', 'footer', 'left', 'right'],
      ['footer-right', 'footer', 'right', 'left'],
    ] as const;
    for (const [position, band, odd, even] of cases) {
      const k: Kit = { ...kit, 'logo-position': position };
      expect(plan(k, 1, { hasLogo: true })[band]?.logo).toBe(odd);
      expect(plan(k, 2, { hasLogo: true })[band]?.logo).toBe(even);
      expect(plan(k, 2, { hasLogo: true }).logoPosition).toBe(`${band}-${even}`);
    }
  });

  it('keeps the position "none" on even pages', () => {
    const k: Kit = { ...kit, 'logo-position': 'none' };
    expect(plan(k, 2, { hasLogo: true }).logoPosition).toBe('none');
  });

  it('counts parity by the PDF page number, not by the number of stamped pages', () => {
    // The first-page flags and page-number rules still apply to the PDF's own page 1.
    const k: Kit = { ...kit, 'first-page-header': false };
    expect(plan(k, 1).header).toBeNull();
    expect(plan(k, 2).header!.slotKeys.left).toBe('header-right');
    expect(plan(k, 3).header!.slotKeys.left).toBe('header-left');
  });
});

describe('stampPdf: mirroring', () => {
  const specs: GeometryPageSpec[] = [{ size: A4 }, { size: A4 }, { size: A4 }, { size: LETTER }];

  async function stamped(k: Kit, assets: StampAssets = NO_ASSETS) {
    return stampPdf(await makeGeometryPdf(specs), k, assets, ctx);
  }

  it('draws odd pages as before and mirrors even pages', async () => {
    const out = await stamped(kit);
    const pages = await extractText(out.bytes);
    for (const [i, page] of pages.entries()) {
      const even = (i + 1) % 2 === 0;
      const vw = page.width;
      const [leftBand, rightBand] = even ? [10, 30] : [30, 10];
      const leftKey = even ? ['HR', 'FR'] : ['HL', 'FL'];
      const rightKey = even ? ['HL', 'FL'] : ['HR', 'FR'];
      for (const s of leftKey) near(find(page, s).x, leftBand * MM);
      for (const s of rightKey) {
        const it = find(page, s);
        near(it.x + it.width, vw - rightBand * MM);
      }
      const hc = find(page, 'HC');
      near(hc.x + hc.width / 2, vw / 2);
      const fc = find(page, 'FC');
      near(fc.x + fc.width / 2, vw / 2);
    }
  });

  it('mirrors the logo side and the side bands on even pages', async () => {
    const k: Kit = { ...kit, 'header-left': '', 'header-center': '', 'header-right': '', 'logo-position': 'header-left' };
    const out = await stamped(k, { logo: makePng(40, 20), logoType: 'png' });
    const images = await extractImageBoxes(out.bytes);
    // Page 1 (odd): the logo stands at the left band. Page 2 (even): at the right band.
    near(images[0]![0]!.x, 30 * MM);
    const even = images[1]![0]!;
    near(even.x + even.width, W - 30 * MM);
    near(images[2]![0]!.x, 30 * MM);
    const last = images[3]![0]!;
    near(last.x + last.width, LETTER[0] - 30 * MM);
  });

  it('puts the logo and text of the same band on the same side', async () => {
    const k: Kit = { ...kit, 'header-center': '', 'logo-position': 'header-left' };
    const pages = await extractText((await stamped(k, { logo: makePng(40, 20), logoType: 'png' })).bytes);
    const logoW = (40 * 8 * MM) / 20;
    // Even page: the logo is on the right, so the text that sits there ("HL", mirrored) is left of it.
    const hl = find(pages[1]!, 'HL');
    near(hl.x + hl.width, pages[1]!.width - 30 * MM - logoW - 4, 2);
    // The right-hand slot on odd pages is HR and stays clear of the logo on the left.
    const hr = find(pages[0]!, 'HR');
    near(hr.x + hr.width, pages[0]!.width - 10 * MM);
  });

  it('keeps every page on the left when the toggle is off', async () => {
    const pages = await extractText((await stamped({ ...kit, 'mirror-even-pages': false })).bytes);
    for (const page of pages) near(find(page, 'HL').x, 30 * MM);
  });

  it('gives the same bytes with the toggle on or off when every page is odd (one page)', async () => {
    const input = await makeGeometryPdf([{ size: A4 }]);
    const on = await stampPdf(input, kit, NO_ASSETS, ctx);
    const off = await stampPdf(input, { ...kit, 'mirror-even-pages': false }, NO_ASSETS, ctx);
    expect(Buffer.from(on.bytes).equals(Buffer.from(off.bytes))).toBe(true);
  });
});

describe('findBandOverlaps: mirroring', () => {
  const k: Kit = {
    ...DEFAULT_KIT,
    'header-left': 'H',
    'header-center': '',
    'header-right': '',
    'footer-left': '',
    'footer-center': '',
    'footer-right': '',
    'band-left-mm': 40,
    'band-right-mm': 5,
    'band-top-mm': 10,
    'mirror-even-pages': true,
  };
  // A text run in the narrow left strip (x 20 to 40 pt), at the header row.
  const stripText = (pageNumber: number): PageTextBoxes => ({
    pageNumber,
    width: W,
    height: H,
    items: [{ x: 20, y: H - 10 * MM - 9, width: 20, height: 9 }],
  });

  it('uses the left band on odd pages and the mirrored band on even pages', () => {
    const warnings = findBandOverlaps(k, [stripText(1), stripText(2), stripText(3), stripText(4)]);
    // Odd pages: the text area starts at 40 mm (113 pt), the strip is outside the band.
    // Even pages: the text area starts at 5 mm (14 pt), so the strip is inside.
    expect(warnings.flatMap((w) => w.pages ?? [])).toEqual([2, 4]);
  });

  it('flags the right-hand strip on odd pages only', () => {
    const rightStrip = (pageNumber: number): PageTextBoxes => ({
      pageNumber,
      width: W,
      height: H,
      items: [{ x: W - 40 * MM + 10, y: H - 10 * MM - 9, width: 20, height: 9 }],
    });
    const warnings = findBandOverlaps(k, [rightStrip(1), rightStrip(2), rightStrip(3)]);
    expect(warnings.flatMap((w) => w.pages ?? [])).toEqual([1, 3]);
  });

  it('is unchanged with the toggle off', () => {
    const off: Kit = { ...k, 'mirror-even-pages': false };
    expect(findBandOverlaps(off, [stripText(1), stripText(2)])).toEqual([]);
  });
});
