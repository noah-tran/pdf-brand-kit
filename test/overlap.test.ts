import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, findBandOverlaps, textRunToBox, type Kit, type PageTextBoxes } from '../src/core';
import { MM } from '../src/core/layout';
import { fontAscent } from '../src/core/page-plan';
import { A4, makeEdgeTextPdf, makePdf } from './helpers/fixtures';
import { pageBands } from './helpers/overlap';
import { extractTextBoxes } from './helpers/pdfjs';

const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const [W, H] = A4;

const page = (pageNumber: number, items: PageTextBoxes['items']): PageTextBoxes => ({ pageNumber, width: W, height: H, items });
/** A text box 100 pt wide whose bottom edge is `y` (visual coordinates, origin bottom-left). */
const box = (y: number, x = 100, height = 10) => ({ x, y, width: 100, height });

describe('findBandOverlaps (synthetic boxes)', () => {
  const kit = kitWith({ 'band-top-mm': 10, 'band-bottom-mm': 9 });
  const headerTop = H - 10 * MM; // top edge of the header row
  const footerBottom = 9 * MM; // baseline of the footer row

  it('reports nothing for body text far from both bands', () => {
    expect(findBandOverlaps(kit, [page(1, [box(400), box(700)])])).toEqual([]);
  });

  it('warns when text intersects the header band, with the page number', () => {
    const w = findBandOverlaps(kit, [page(2, [box(headerTop - 12)])]);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ code: 'overlap', pages: [2] });
    expect(w[0]!.message).toMatch(/header/);
  });

  it('warns when text intersects the footer band', () => {
    const w = findBandOverlaps(kit, [page(3, [box(footerBottom + 2)])]);
    expect(w).toHaveLength(1);
    expect(w[0]).toMatchObject({ code: 'overlap', pages: [3] });
    expect(w[0]!.message).toMatch(/footer/);
  });

  it('warns once per band per page, for both bands on the same page', () => {
    const w = findBandOverlaps(kit, [page(1, [box(headerTop - 12), box(footerBottom), box(headerTop - 11)])]);
    expect(w.map((x) => x.message.match(/header|footer/)?.[0])).toEqual(['header', 'footer']);
  });

  it('ignores text inside the side margins and above the band', () => {
    const left = kit['band-left-mm'] * MM;
    expect(findBandOverlaps(kit, [page(2, [{ x: 0, y: headerTop - 12, width: left - 2, height: 10 }])])).toEqual([]);
    expect(findBandOverlaps(kit, [page(2, [box(headerTop + 1)])])).toEqual([]);
  });

  describe('band edge tolerance', () => {
    // The header band ends at the row bottom (the font ascent at header-size below the band top) minus 4 pt padding.
    // A box of height 10 whose top sits exactly on that edge only touches the band.
    const touching = headerTop - fontAscent('helvetica', kit['header-size']) - 4 - 10;

    it('ignores boxes that only touch the band edge', () => {
      expect(findBandOverlaps(kit, [page(2, [box(touching)])])).toEqual([]);
    });

    it('ignores an overlap of 0.4 pt (glyph boxes grazing the band)', () => {
      expect(findBandOverlaps(kit, [page(2, [box(touching + 0.4)])])).toEqual([]);
    });

    it('warns for an overlap of 0.6 pt', () => {
      expect(pageBands(findBandOverlaps(kit, [page(2, [box(touching + 0.6)])]))).toEqual(['2:header']);
    });
  });

  it('does not warn for bands hidden on page 1', () => {
    const k = { ...kit, 'first-page-header': false, 'first-page-footer': false };
    const items = [box(headerTop - 12), box(footerBottom)];
    expect(findBandOverlaps(k, [page(1, items)])).toEqual([]);
    expect(findBandOverlaps(k, [page(2, items)])).toHaveLength(2);
  });

  it('does not warn for a band whose slots are all empty', () => {
    const k = kitWith({ 'header-left': '', 'header-center': '', 'header-right': '  ', logo: '' });
    expect(findBandOverlaps(k, [page(2, [box(headerTop - 12)])])).toEqual([]);
  });

  it('treats a page-number-only footer as empty when page numbers are off, or hidden on page 1', () => {
    const items = [box(DEFAULT_KIT['band-bottom-mm'] * MM)]; // the default kit's footer row
    const base = { 'footer-left': '', 'footer-center': '', 'footer-right': 'Page {page} of {pages}' } as const;
    expect(findBandOverlaps(kitWith({ ...base, 'page-numbers': false }), [page(2, items)])).toEqual([]);
    const noFirst = kitWith({ ...base, 'first-page-number': false });
    expect(findBandOverlaps(noFirst, [page(1, items)])).toEqual([]);
    expect(findBandOverlaps(noFirst, [page(2, items)])).toHaveLength(1);
  });

  it('counts a logo as band content and grows the band to the logo height', () => {
    const k = kitWith({ 'header-right': '', logo: 'assets/logo.png', 'logo-position': 'header-left', 'logo-height-mm': 12 });
    expect(findBandOverlaps(k, [page(2, [box(headerTop - 30)])])).toHaveLength(1); // inside the 34 pt logo row
    expect(findBandOverlaps(kitWith({ 'header-right': '', logo: '' }), [page(2, [box(headerTop - 30)])])).toEqual([]);
  });

  it('moves with the band offsets', () => {
    const tiny = kitWith({ 'band-top-mm': 1 });
    expect(findBandOverlaps(tiny, [page(2, [box(H - 14)])])).toHaveLength(1);
    expect(findBandOverlaps(kit, [page(2, [box(H - 14)])])).toEqual([]);
  });

  it('skips non-finite boxes', () => {
    expect(findBandOverlaps(kit, [page(2, [{ x: NaN, y: headerTop - 12, width: 10, height: 10 }])])).toEqual([]);
  });
});

describe('textRunToBox', () => {
  it('converts an upright run (viewport transform, y down) to bottom-left coordinates', () => {
    // 12 pt text, baseline 30 pt from the top of an 800 pt page, starting at x=50, 100 pt wide
    const b = textRunToBox([12, 0, 0, -12, 50, 30], 100, 800);
    expect(b.x).toBeCloseTo(50);
    expect(b.width).toBeCloseTo(100);
    expect(b.y).toBeCloseTo(770); // baseline, measured from the bottom edge
    expect(b.height).toBeCloseTo(12);
  });
});

describe('overlap check on real PDFs (pdf.js text boxes)', () => {
  it('finds no overlap for the chromium fixture with the default kit', async () => {
    const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/chromium-outline.pdf', import.meta.url))));
    const pages = await extractTextBoxes(bytes, 3);
    expect(pages).toHaveLength(3);
    expect(pages[0]!.items.length).toBeGreaterThan(0);
    expect(findBandOverlaps(DEFAULT_KIT, pages)).toEqual([]);
  });

  it('finds overlap when text hugs the top and bottom edges and the bands are tiny', async () => {
    const pages = await extractTextBoxes(await makeEdgeTextPdf(), 3);
    expect(pages).toHaveLength(2);
    const warnings = findBandOverlaps(kitWith({ 'band-top-mm': 1, 'band-bottom-mm': 2 }), pages);
    expect(pageBands(warnings)).toEqual([
      '1:header', '1:footer', '2:header', '2:footer',
    ]);
    expect(warnings.every((w) => w.code === 'overlap')).toBe(true);
  });

  it('finds no overlap for the same edge-text fixture with 10 / 9 mm bands (text sits outside them)', async () => {
    const pages = await extractTextBoxes(await makeEdgeTextPdf(), 1);
    expect(findBandOverlaps(kitWith({ 'band-top-mm': 10, 'band-bottom-mm': 9 }), pages)).toEqual([]);
  });

  it('maps boxes correctly on rotated pages', async () => {
    const pdf = await makePdf([{ size: A4, rotate: 90 }]);
    const [p] = await extractTextBoxes(pdf, 1);
    expect(p!.width).toBeCloseTo(A4[1], 0);
    expect(p!.height).toBeCloseTo(A4[0], 0);
    const item = p!.items[0]!;
    // the text runs vertically on a page rotated by 90 degrees
    expect(item.height).toBeGreaterThan(80);
    expect(item.width).toBeLessThan(20);
    expect(item.x).toBeGreaterThanOrEqual(0);
    expect(item.x + item.width).toBeLessThanOrEqual(p!.width);
    expect(item.y).toBeGreaterThanOrEqual(0);
    expect(item.y + item.height).toBeLessThanOrEqual(p!.height + 1);
  });
});

describe('overlap check on a real built-in Obsidian export (Letter, Default margins)', () => {
  const load = async () => {
    const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/builtin-export.pdf', import.meta.url))));
    return extractTextBoxes(bytes, 3);
  };
  /** The kit from the stamp dialog in the live smoke test: title header, footer text and page numbers. */
  const sample = (patch: Partial<Kit>): Kit =>
    kitWith({
      logo: '',
      'header-left': '',
      'header-center': '',
      'header-right': '{title}',
      'header-size': 9,
      'footer-left': 'Confidential',
      'footer-center': '',
      'footer-right': 'Page {page} of {pages}',
      'footer-size': 8,
      ...patch,
    });
  const which = pageBands;
  const topMm = (p: PageTextBoxes) => (p.height - Math.max(...p.items.map((i) => i.y + i.height))) / MM;
  const bottomMm = (p: PageTextBoxes) => Math.min(...p.items.map((i) => i.y)) / MM;

  it('has real text on 3 pages and no empty or zero-width items', async () => {
    const pages = await load();
    expect(pages.map((p) => p.pageNumber)).toEqual([1, 2, 3]);
    for (const p of pages) {
      expect(p.items.length).toBeGreaterThan(10);
      expect(p.items.every((i) => i.width > 0 && i.height > 0)).toBe(true);
    }
  });

  it('measures the export margins the live test saw (text from ~10 mm top, to ~12 mm bottom)', async () => {
    const [p1, p2, p3] = await load();
    expect(topMm(p2!)).toBeCloseTo(10.05, 1);
    expect(topMm(p3!)).toBeCloseTo(10.05, 1);
    // page 1 starts with the title, well below the top edge: only its footer side is tight
    expect(topMm(p1!)).toBeGreaterThan(20);
    expect(bottomMm(p1!)).toBeCloseTo(12.44, 1);
    expect(bottomMm(p2!)).toBeGreaterThan(15);
  });

  it('tight bands (10 / 10 mm) collide: page 1 footer, page 2 and 3 header', async () => {
    // The footer row is measured by the font's ascent (as drawn); at 9 mm its top reaches only about 0.006 pt into the text, below the 0.5 pt tolerance, so it is not flagged.
    const warnings = findBandOverlaps(sample({ 'band-top-mm': 10, 'band-bottom-mm': 10 }), await load());
    expect(which(warnings)).toEqual(['1:footer', '2:header', '3:header']);
  });

  it('bands that clear the content give no warning, and the result follows the band offsets', async () => {
    const pages = await load();
    for (const [top, bottom] of [[4, 5], [3, 4]] as const) {
      expect(findBandOverlaps(sample({ 'band-top-mm': top, 'band-bottom-mm': bottom }), pages)).toEqual([]);
    }
    // same input, same kit except the bands: the answer must change
    const tight = which(findBandOverlaps(sample({ 'band-top-mm': 10, 'band-bottom-mm': 10 }), pages));
    const clear = which(findBandOverlaps(sample({ 'band-top-mm': 4, 'band-bottom-mm': 5 }), pages));
    expect(tight).not.toEqual(clear);
  });

  it('the default kit (no logo) fits with a safety gap', async () => {
    const pages = await load();
    expect(findBandOverlaps(DEFAULT_KIT, pages)).toEqual([]);
    // Gap between the header rule / band padding and the topmost content on pages 2 and 3
    const headerBandBottomMm = DEFAULT_KIT['band-top-mm'] + (DEFAULT_KIT['header-size'] + 4) / MM;
    for (const p of [pages[1]!, pages[2]!]) expect(topMm(p) - headerBandBottomMm).toBeGreaterThan(1);
    // Gap between the footer band top (row + padding) and the lowest content on page 1
    const footerBandTopMm = DEFAULT_KIT['band-bottom-mm'] + (DEFAULT_KIT['footer-size'] + 4) / MM;
    expect(bottomMm(pages[0]!) - footerBandTopMm).toBeGreaterThan(2);
  });

  it('a logo in the default bands still collides (documented trade-off)', async () => {
    const k = sample({ 'header-right': '', logo: 'assets/logo.png', 'logo-position': 'header-left', 'logo-height-mm': 8 });
    expect(which(findBandOverlaps(k, await load()))).toEqual(['2:header', '3:header']);
  });
});
