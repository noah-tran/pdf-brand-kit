// Overlap pre-check: does existing page text sit where the kit will stamp? PURE.
//
// Input is text boxes in visual page coordinates: origin at the bottom-left of
// the page as the reader sees it (after CropBox and /Rotate), x to the right,
// y up, points. The Obsidian layer produces them with pdf.js (see
// `textRunToBox`); this module only does the geometry, the grouping of the
// warnings and the time-budget logic of the page loop.
import { MM, pageFrame } from './layout';
import { HEADER_RULE_DEPTH, fontAscent, formatPageList, planPage, type BandName, type PagePlan } from './page-plan';
import { mapVisualPoint, planShrink, shrinkReserves, type ShrinkMap } from './shrink';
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

function planOverlapPage(kit: Kit, pageNumber: number, pageCount: number, width: number, height: number): PagePlan {
  return planPage({
    kit,
    frame: pageFrame({ x: 0, y: 0, width, height }, 0),
    pageNumber,
    pageCount,
    hasLogo: kit.logo !== '',
    logoHeight: (kit['logo-height-mm'] ?? 8) * MM,
    // The stamp measures a row by the font's ascent; the overlap check uses the same height.
    textHeight: (size) => fontAscent(kit.font, size),
  });
}

/** The visible size used when no page was read; the shrink reserves do not depend on it. */
const REFERENCE_PAGE = { width: 595, height: 842 };

/**
 * The reserves the stamp uses when shrink is on (same function, same page plans). Header and
 * footer depth depend only on whether the page is the first one, so pages 1 and 2 stand for all.
 */
function overlapReserves(kit: Kit, pageCount: number, size: { width: number; height: number }) {
  const last = Math.max(1, Math.min(pageCount, 2));
  const plans: PagePlan[] = [];
  for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
    plans.push(planOverlapPage(kit, pageNumber, pageCount, size.width, size.height));
  }
  return shrinkReserves(kit, plans, HEADER_RULE_DEPTH);
}

/** A box where the shrink puts it: `V(v) = scale·v + (dx, dy)`. */
function mapBox(map: ShrinkMap, box: TextBox): TextBox {
  const origin = mapVisualPoint(map, box.x, box.y);
  return { x: origin.x, y: origin.y, width: box.width * map.scale, height: box.height * map.scale };
}

/**
 * True when the kit draws a header or a footer on at least one of the first pages of a document
 * with `pageCount` pages. When false there is nothing to check, so the dialog skips the check.
 */
export function kitDrawsBands(kit: Kit, pageCount: number): boolean {
  const last = Math.max(1, Math.min(pageCount, 3));
  for (let pageNumber = 1; pageNumber <= last; pageNumber++) {
    const plan = planOverlapPage(kit, pageNumber, pageCount, 595, 842);
    if (plan.header || plan.footer) return true;
  }
  return false;
}

export interface FindOverlapsOptions {
  /**
   * Page count of the whole document when `pages` holds only some of its pages (an incomplete
   * check). Defaults to `pages.length`.
   */
  totalPages?: number;
  /**
   * Whether the stamp shrinks the page content (the dialog's per-stamp toggle). Boxes are then
   * mapped with the shrink map before they are compared with the bands; a page the shrink leaves
   * unchanged (scale below 0.5) is compared as it is. Defaults to the kit's `shrink-content`.
   */
  shrink?: boolean;
}

/**
 * Warns for the header and footer bands the kit would draw where existing text intersects them.
 * Bands the kit does not draw (hidden on page 1, or with no text and no logo) never warn.
 * Band geometry comes from the page plan, the same plan the stamp draws from:
 * the header row hangs `band-top-mm` below the top edge, the footer row stands
 * `band-bottom-mm` above the bottom edge; the row height is the text size (or
 * the logo height when a logo sits there; the text height is the font's ascent, as in the stamp). Horizontally the whole width between
 * the side bands counts.
 * One warning per band (header first), with its pages in `pages` and in the message
 * ("Existing text overlaps the header band on pages 1–3, 9.").
 */
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[], options: FindOverlapsOptions = {}): StampWarning[] {
  const pageCount = options.totalPages ?? pages.length;
  const hit: Record<BandName, number[]> = { header: [], footer: [] };

  // Shrink: one map per page from the same reserves the stamp uses; null leaves a page as it is.
  const shrinkOn = options.shrink ?? kit['shrink-content'];
  const maps: (ShrinkMap | null)[] = shrinkOn
    ? planShrink(
        pages.map((page) => pageFrame({ x: 0, y: 0, width: page.width, height: page.height }, 0)),
        overlapReserves(kit, pageCount, pages[0] ?? REFERENCE_PAGE),
      ).maps
    : [];

  for (const [index, page] of pages.entries()) {
    const plan = planOverlapPage(kit, page.pageNumber, pageCount, page.width, page.height);

    const bands: { name: BandName; bottom: number; top: number }[] = [];
    if (plan.header) {
      bands.push({ name: 'header', bottom: plan.header.rowBottom - PAD, top: plan.header.rowTop });
    }
    if (plan.footer) {
      bands.push({ name: 'footer', bottom: plan.footer.rowBottom - PAD / 2, top: plan.footer.rowTop + PAD });
    }

    const map = maps[index] ?? null;
    const items = map ? page.items.map((item) => mapBox(map, item)) : page.items;
    for (const band of bands) {
      if (items.some((item) => intersects(item, plan.left, plan.right, band.bottom, band.top))) {
        hit[band.name].push(page.pageNumber);
      }
    }
  }

  const warnings: StampWarning[] = [];
  for (const name of ['header', 'footer'] as const) {
    const list = hit[name];
    if (list.length === 0) continue;
    warnings.push({
      code: 'overlap',
      message: `Existing text overlaps the ${name} band on ${formatPageList(list)}.`,
      pages: [...list],
    });
  }
  return warnings;
}

/** The overlap check reads pages for at most this long (D20); the dialog's Stamp waits for it. */
export const OVERLAP_BUDGET_MS = 10_000;

export type ReadStop = 'complete' | 'time' | 'skipped';

export interface BudgetedRead<T> {
  items: T[];
  /** Pages read. */
  checked: number;
  /** Pages in the document. */
  total: number;
  /** Why reading ended: all pages read, the time budget ran out, or the caller asked to stop. */
  stoppedBy: ReadStop;
}

export interface BudgetedReadOptions<T> {
  total: number;
  budgetMs: number;
  /** Clock in milliseconds; injected so tests do not depend on real time. */
  now: () => number;
  /** Reads one page (1-based); may take any time. */
  readPage: (pageNumber: number) => Promise<T>;
  /** Called with (0, total) at the start and after every page read. */
  onProgress?: (checked: number, total: number) => void;
  /** Checked before each page; true ends reading (the user chose Skip check). */
  shouldStop?: () => boolean;
}

/**
 * Reads pages in order until all are read, the budget is spent or `shouldStop` says so.
 * The budget is checked between pages, never inside one, so a page that was started is finished.
 * The first page is always read unless `shouldStop` is already true.
 */
export async function readPagesWithBudget<T>(options: BudgetedReadOptions<T>): Promise<BudgetedRead<T>> {
  const { total, budgetMs, now, readPage, onProgress, shouldStop } = options;
  const start = now();
  const items: T[] = [];
  onProgress?.(0, total);
  let stoppedBy: ReadStop = 'complete';
  for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
    if (shouldStop?.()) {
      stoppedBy = 'skipped';
      break;
    }
    if (pageNumber > 1 && now() - start >= budgetMs) {
      stoppedBy = 'time';
      break;
    }
    items.push(await readPage(pageNumber));
    onProgress?.(items.length, total);
  }
  return { items, checked: items.length, total, stoppedBy };
}

/**
 * Tells the user when the overlap check did not cover every page; null when it did.
 * "Checked 85 of 300 pages (time limit)." or "Overlap check skipped after 12 of 40 pages."
 */
export function incompleteCheckMessage(
  read: Pick<BudgetedRead<unknown>, 'checked' | 'total' | 'stoppedBy'>,
): string | null {
  if (read.stoppedBy === 'complete') return null;
  if (read.stoppedBy === 'time') {
    return `Checked ${read.checked} of ${read.total} pages (time limit). Later pages were not checked.`;
  }
  return read.checked === 0
    ? 'Overlap check skipped.'
    : `Overlap check skipped after ${read.checked} of ${read.total} pages.`;
}
