// Overlap pre-check: does existing page text sit where the kit will stamp? PURE.
//
// Input is text boxes in visual page coordinates: origin at the bottom-left of
// the page as the reader sees it (after CropBox and /Rotate), x to the right,
// y up, points. The Obsidian layer produces them with pdf.js (see
// `textRunToBox`); this module only does the geometry.
import { MM, pageFrame } from './layout';
import { planPage, type BandName } from './page-plan';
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
 * Band geometry comes from the page plan, the same plan the stamp draws from:
 * the header row hangs `band-top-mm` below the top edge, the footer row stands
 * `band-bottom-mm` above the bottom edge; the row height is the text size (or
 * the logo height when a logo sits there). Horizontally the whole width between
 * the side bands counts.
 */
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[]): StampWarning[] {
  const warnings: StampWarning[] = [];
  const logoHeight = (kit['logo-height-mm'] ?? 8) * MM;

  for (const page of pages) {
    const plan = planPage({
      kit,
      frame: pageFrame({ x: 0, y: 0, width: page.width, height: page.height }, 0),
      pageNumber: page.pageNumber,
      pageCount: pages.length,
      hasLogo: kit.logo !== '',
      logoHeight,
      textHeight: (size) => size,
    });

    const bands: { name: BandName; bottom: number; top: number }[] = [];
    if (plan.header) {
      bands.push({ name: 'header', bottom: plan.header.rowBottom - PAD, top: plan.header.rowTop });
    }
    if (plan.footer) {
      bands.push({ name: 'footer', bottom: plan.footer.rowBottom - PAD / 2, top: plan.footer.rowTop + PAD });
    }

    for (const band of bands) {
      if (page.items.some((item) => intersects(item, plan.left, plan.right, band.bottom, band.top))) {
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
