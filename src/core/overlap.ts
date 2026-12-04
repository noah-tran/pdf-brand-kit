// Overlap pre-check: does existing page text sit where the kit will stamp? PURE.
//
// Input is text boxes in visual page coordinates: origin at the bottom-left of
// the page as the reader sees it (after CropBox and /Rotate), x to the right,
// y up, points. The Obsidian layer produces them with pdf.js (see
// `textRunToBox`); this module only does the geometry.
import { MM } from './layout';
import { hasPageNumberPlaceholder } from './placeholders';
import type { Kit, StampWarning } from './types';

export interface TextBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageTextBoxes {
  /** 1-based page number. */
  pageNumber: number;
  /** Visible page size in points. */
  width: number;
  height: number;
  items: TextBox[];
}

/** Extra points added around a band so near misses are reported too. */
const PAD = 4;
/** Overlaps thinner than this (points) are ignored: glyph boxes touching the band edge. */
const EPS = 0.5;

/**
 * Converts a pdf.js text run to a box in visual page coordinates.
 * `transform` is the run's transform already multiplied by the viewport
 * transform (scale 1, so it includes page rotation and the CropBox offset;
 * y points down, origin top-left). `width` is the run's advance width.
 * The box covers the baseline-to-ascent area of the run, even when the page
 * is rotated and the text runs vertically.
 */
export function textRunToBox(
  transform: ArrayLike<number>,
  width: number,
  pageHeight: number,
): TextBox {
  const a = transform[0] ?? 1;
  const b = transform[1] ?? 0;
  const c = transform[2] ?? 0;
  const d = transform[3] ?? 1;
  const e = transform[4] ?? 0;
  const f = transform[5] ?? 0;
  const dirLen = Math.hypot(a, b) || 1;
  const along = { x: (a / dirLen) * width, y: (b / dirLen) * width };
  const up = { x: c, y: d }; // glyph-space "up" scaled by the font size
  const xs = [e, e + along.x, e + up.x, e + along.x + up.x];
  const ys = [f, f + along.y, f + up.y, f + along.y + up.y].map((y) => pageHeight - y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

function slotUsed(kit: Kit, key: keyof Kit, isFirst: boolean): boolean {
  const template = kit[key];
  if (typeof template !== 'string' || template.trim() === '') return false;
  if (hasPageNumberPlaceholder(template)) {
    if (!kit['page-numbers'] || (isFirst && !kit['first-page-number'])) return false;
  }
  return true;
}

function intersects(item: TextBox, left: number, right: number, bottom: number, top: number): boolean {
  if (![item.x, item.y, item.width, item.height].every(Number.isFinite)) return false;
  const horizontal = Math.min(item.x + item.width, right) - Math.max(item.x, left);
  const vertical = Math.min(item.y + item.height, top) - Math.max(item.y, bottom);
  return horizontal > EPS && vertical > EPS;
}

/**
 * Warns for every page where existing text intersects the header or footer
 * band the kit would draw on that page. Bands the kit does not draw (hidden on
 * page 1, or with no text and no logo) never warn.
 * Band geometry matches stamp.ts: the header row hangs `band-top-mm` below the
 * top edge, the footer row stands `band-bottom-mm` above the bottom edge; the
 * row height is the text size (or the logo height when a logo sits there).
 * Horizontally the whole width between the side bands counts.
 */
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[]): StampWarning[] {
  const warnings: StampWarning[] = [];
  const logoH = (kit['logo-height-mm'] ?? 8) * MM;
  const logoIn = (band: 'header' | 'footer'): boolean =>
    kit.logo !== '' && kit['logo-position'].startsWith(`${band}-`);

  for (const page of pages) {
    const isFirst = page.pageNumber === 1;
    const left = kit['band-left-mm'] * MM;
    const right = page.width - kit['band-right-mm'] * MM;

    const bands: { name: 'header' | 'footer'; bottom: number; top: number }[] = [];

    const headerUsed =
      (!isFirst || kit['first-page-header']) &&
      (slotUsed(kit, 'header-left', isFirst) ||
        slotUsed(kit, 'header-center', isFirst) ||
        slotUsed(kit, 'header-right', isFirst) ||
        logoIn('header'));
    if (headerUsed) {
      const rowH = Math.max(kit['header-size'], logoIn('header') ? logoH : 0);
      const top = page.height - kit['band-top-mm'] * MM;
      bands.push({ name: 'header', bottom: top - rowH - PAD, top });
    }

    const footerUsed =
      (!isFirst || kit['first-page-footer']) &&
      (slotUsed(kit, 'footer-left', isFirst) ||
        slotUsed(kit, 'footer-center', isFirst) ||
        slotUsed(kit, 'footer-right', isFirst) ||
        logoIn('footer'));
    if (footerUsed) {
      const rowH = Math.max(kit['footer-size'], logoIn('footer') ? logoH : 0);
      const bottom = kit['band-bottom-mm'] * MM;
      bands.push({ name: 'footer', bottom: bottom - PAD / 2, top: bottom + rowH + PAD });
    }

    for (const band of bands) {
      if (page.items.some((item) => intersects(item, left, right, band.bottom, band.top))) {
        warnings.push({
          code: 'overlap',
          message: `Existing text overlaps the ${band.name} band, so the stamp may collide with it.`,
          page: page.pageNumber,
        });
      }
    }
  }
  return warnings;
}
