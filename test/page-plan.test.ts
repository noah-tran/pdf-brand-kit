import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, type Kit } from '../src/core';
import { MM, pageFrame } from '../src/core/layout';
import { formatPageList, planPage, templateShown, type PagePlanInput } from '../src/core/page-plan';

/** A kit with empty header and footer slots, so each test adds exactly the slots it needs. */
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, 'header-right': '', 'footer-right': '', ...patch });
const W = 595.28;
const H = 841.89;

function plan(kit: Kit, pageNumber: number, patch: Partial<PagePlanInput> = {}) {
  return planPage({
    kit,
    frame: pageFrame({ x: 0, y: 0, width: W, height: H }, 0),
    pageNumber,
    pageCount: 10,
    hasLogo: false,
    logoHeight: 8 * MM,
    textHeight: (size) => size,
    ...patch,
  });
}

describe('planPage: page facts', () => {
  it('numbers the page with the PDF numbering and tells first and even pages', () => {
    const p1 = plan(DEFAULT_KIT, 1);
    const p2 = plan(DEFAULT_KIT, 2);
    const p3 = plan(DEFAULT_KIT, 3);
    expect([p1.pageNumber, p1.isFirst, p1.isEven]).toEqual([1, true, false]);
    expect([p2.pageNumber, p2.isFirst, p2.isEven]).toEqual([2, false, true]);
    expect([p3.pageNumber, p3.isFirst, p3.isEven]).toEqual([3, false, false]);
    expect(p3.pageCount).toBe(10);
  });

  it('keeps the frame and the user unit', () => {
    const frame = pageFrame({ x: 10, y: 20, width: 300, height: 400 }, 90);
    const p = plan(DEFAULT_KIT, 1, { frame, userUnit: 2 });
    expect(p.frame).toBe(frame);
    expect(p.userUnit).toBe(2);
    expect(plan(DEFAULT_KIT, 1).userUnit).toBe(1);
  });

  it('puts the text area between the side bands, with no mirroring by default', () => {
    const kit = kitWith({ 'header-left': 'H', 'band-left-mm': 20, 'band-right-mm': 12 });
    for (const n of [1, 2, 3]) {
      const p = plan(kit, n);
      expect([p.bandLeftMm, p.bandRightMm]).toEqual([20, 12]);
      expect(p.left).toBeCloseTo(20 * MM, 9);
      expect(p.right).toBeCloseTo(W - 12 * MM, 9);
      expect(p.logoPosition).toBe(kit['logo-position']);
      expect(p.header?.slotKeys).toEqual({ left: 'header-left', center: 'header-center', right: 'header-right' });
    }
  });
});

describe('planPage: bands', () => {
  const kit = kitWith({ 'header-left': 'H', 'footer-left': 'F', 'band-top-mm': 10, 'band-bottom-mm': 9 });

  it('hangs the header row below band-top-mm and stands the footer row on band-bottom-mm', () => {
    const p = plan(kit, 2);
    expect(p.header!.rowTop).toBeCloseTo(H - 10 * MM, 9);
    expect(p.header!.rowBottom).toBeCloseTo(H - 10 * MM - kit['header-size'], 9);
    expect(p.header!.rowHeight).toBe(kit['header-size']);
    expect(p.footer!.rowBottom).toBeCloseTo(9 * MM, 9);
    expect(p.footer!.rowTop).toBeCloseTo(9 * MM + kit['footer-size'], 9);
  });

  it('measures the row with the text height the caller supplies', () => {
    const p = plan(kit, 2, { textHeight: (size) => size * 0.718 });
    expect(p.header!.rowHeight).toBeCloseTo(kit['header-size'] * 0.718, 9);
  });

  it('uses the page height, so a landscape or cropped page gets its own bands', () => {
    const frame = pageFrame({ x: 0, y: 0, width: H, height: W }, 0);
    expect(plan(kit, 2, { frame }).header!.rowTop).toBeCloseTo(W - 10 * MM, 9);
  });

  it('has no band when the kit draws nothing there', () => {
    const p = plan(kitWith({ 'header-left': 'H' }), 2);
    expect(p.header).not.toBeNull();
    expect(p.footer).toBeNull();
    expect(plan(kitWith({}), 2).header).toBeNull(); // no template, no logo
  });

  it('hides the bands on page 1 per the first-page flags', () => {
    const k = kitWith({ ...kit, 'first-page-header': false });
    expect(plan(k, 1).header).toBeNull();
    expect(plan(k, 1).footer).not.toBeNull();
    expect(plan(k, 2).header).not.toBeNull();
    const k2 = kitWith({ ...kit, 'first-page-footer': false });
    expect(plan(k2, 1).footer).toBeNull();
    expect(plan(k2, 1).header).not.toBeNull();
  });

  it('marks which slots are used', () => {
    const p = plan(kitWith({ 'header-center': 'C', 'header-right': '   ' }), 2);
    expect(p.header!.slotUsed).toEqual({ left: false, center: true, right: false });
  });

  it('removes slots with {page} or {pages} when page numbers are off, and on page 1 when asked', () => {
    const k = kitWith({ 'footer-left': 'Page {page}', 'footer-right': 'Report' });
    expect(plan(k, 2).footer!.slotUsed).toEqual({ left: true, center: false, right: true });
    expect(plan(kitWith({ ...k, 'page-numbers': false }), 2).footer!.slotUsed).toEqual({ left: false, center: false, right: true });
    expect(plan(kitWith({ ...k, 'first-page-number': false }), 1).footer!.slotUsed.left).toBe(false);
    expect(plan(kitWith({ ...k, 'first-page-number': false }), 2).footer!.slotUsed.left).toBe(true);
    expect(plan(kitWith({ 'footer-left': 'Page {page}', 'page-numbers': false }), 2).footer).toBeNull();
  });
});

describe('planPage: logo', () => {
  const kit = kitWith({ 'logo-position': 'header-right', 'logo-height-mm': 12 });

  it('puts the logo in its band and grows the row to the logo height', () => {
    const p = plan(kit, 2, { hasLogo: true, logoHeight: 12 * MM });
    expect(p.header!.logo).toBe('right');
    expect(p.header!.rowHeight).toBeCloseTo(12 * MM, 9);
    expect(p.footer).toBeNull();
  });

  it.each([
    ['header-left', 'header', 'left'],
    ['header-right', 'header', 'right'],
    ['footer-left', 'footer', 'left'],
    ['footer-right', 'footer', 'right'],
  ] as const)('%s', (position, band, side) => {
    const p = plan(kitWith({ 'logo-position': position }), 2, { hasLogo: true });
    expect(p[band]?.logo).toBe(side);
    expect(p[band === 'header' ? 'footer' : 'header']).toBeNull();
  });

  it('draws no logo without one, or at position none', () => {
    expect(plan(kit, 2, { hasLogo: false }).header).toBeNull();
    expect(plan(kitWith({ 'logo-position': 'none' }), 2, { hasLogo: true }).header).toBeNull();
  });

  it('follows the first-page flags for a logo-only band', () => {
    const k = kitWith({ 'logo-position': 'footer-left', 'first-page-footer': false });
    expect(plan(k, 1, { hasLogo: true }).footer).toBeNull();
    expect(plan(k, 2, { hasLogo: true }).footer?.logo).toBe('left');
  });
});

describe('templateShown', () => {
  it('is false for blank or non-string templates', () => {
    expect(templateShown(DEFAULT_KIT, '', false)).toBe(false);
    expect(templateShown(DEFAULT_KIT, '  ', false)).toBe(false);
    expect(templateShown(DEFAULT_KIT, undefined, false)).toBe(false);
    expect(templateShown(DEFAULT_KIT, 'x', false)).toBe(true);
  });
});

describe('formatPageList', () => {
  it('compresses runs and lists singles', () => {
    expect(formatPageList([3])).toBe('page 3');
    expect(formatPageList([1, 2, 3, 9])).toBe('pages 1–3, 9');
    expect(formatPageList([5, 3, 4, 3, 10, 12, 13])).toBe('pages 3–5, 10, 12–13');
    expect(formatPageList([2, 4])).toBe('pages 2, 4');
  });
});
