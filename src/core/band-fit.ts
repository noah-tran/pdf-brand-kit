// Band fit: do the items of a header or footer row (the three text slots and the logo) fit next
// to each other and inside the page? PURE. The stamp measures the boxes it draws and reports
// here; nothing is moved or shortened, the result is only a warning (`band-fit`).
import { formatPageList, type BandName } from './page-plan';
import type { StampWarning } from './types';

/** A drawn item in visual page coordinates (origin bottom-left, y up, points). */
export interface BandItemBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Overlaps and overhangs of this size (points) or less are ignored: rounding, not a collision. */
const EPS = 0.5;

/**
 * True when two items of the row intersect by more than 0.5 pt in both directions, or an item
 * runs more than 0.5 pt past an edge of the visible page (`width` x `height`, origin 0,0).
 */
export function bandItemsCollide(items: readonly BandItemBox[], width: number, height: number): boolean {
  for (const item of items) {
    if (
      item.x < -EPS ||
      item.y < -EPS ||
      item.x + item.width > width + EPS ||
      item.y + item.height > height + EPS
    ) {
      return true;
    }
  }
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i]!;
      const b = items[j]!;
      const horizontal = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const vertical = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (horizontal > EPS && vertical > EPS) return true;
    }
  }
  return false;
}

/** One `band-fit` warning per band that has pages (header first), with the pages in `pages`. */
export function bandFitWarnings(hit: Record<BandName, readonly number[]>): StampWarning[] {
  const warnings: StampWarning[] = [];
  for (const name of ['header', 'footer'] as const) {
    const list = hit[name];
    if (list.length === 0) continue;
    const label = name === 'header' ? 'Header' : 'Footer';
    warnings.push({
      code: 'band-fit',
      message: `${label} items overlap or run past the page edge on ${formatPageList(list)}. Shorten the text or use a smaller font size.`,
      pages: [...new Set(list)].sort((a, b) => a - b),
    });
  }
  return warnings;
}
