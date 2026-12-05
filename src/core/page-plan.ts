// The page plan: for one page, everything that decides where the kit's header, footer and logo
// go. Drawing (stamp.ts) and the overlap check (overlap.ts) both read the plan, so they cannot
// disagree. PURE.
//
// All extents are in visual space (see layout.ts): origin at the bottom-left of the visible page,
// y up, points. Later tasks plug in here: mirroring (odd and even pages) changes `slotKeys`,
// `bandLeftMm`, `bandRightMm` and `logoPosition` inside `planPage`; shrink reads the band
// extents; the watermark and letterhead read `frame`, `isFirst` and `pageNumber`.
import { MM, type PageFrame, type Slot } from './layout';
import { hasPageNumberPlaceholder } from './placeholders';
import type { Kit, LogoPosition } from './types';

export type BandName = 'header' | 'footer';

export const SLOTS: readonly Slot[] = ['left', 'center', 'right'];

type SlotKey = 'header-left' | 'header-center' | 'header-right' | 'footer-left' | 'footer-center' | 'footer-right';

/** One band (header or footer) of one page. Only present when the kit draws something there. */
export interface BandPlan {
  name: BandName;
  /** Kit key whose template goes into each visual slot. */
  slotKeys: Record<Slot, SlotKey>;
  /** Slots whose template is shown on this page (not blank, not hidden by the page-number rules). */
  slotUsed: Record<Slot, boolean>;
  /** Side of the visible page that carries the logo in this band; null for none. */
  logo: 'left' | 'right' | null;
  /** Text size in points. */
  size: number;
  /** Height of the row: the text height, or the logo height when a logo sits in the band. */
  rowHeight: number;
  /** Bottom and top edge of the row. The header row hangs below `band-top-mm`; the footer row stands on `band-bottom-mm`. */
  rowBottom: number;
  rowTop: number;
}

export interface PagePlan {
  /** The PDF's own 1-based page number. */
  pageNumber: number;
  pageCount: number;
  isFirst: boolean;
  isEven: boolean;
  frame: PageFrame;
  /** `/UserUnit` of the page (1 when absent). Sizes are always computed in default units. */
  userUnit: number;
  /** Side band offsets for this page, in mm. */
  bandLeftMm: number;
  bandRightMm: number;
  /** Left and right edge of the text area (between the side bands), points. */
  left: number;
  right: number;
  logoPosition: LogoPosition;
  header: BandPlan | null;
  footer: BandPlan | null;
}

export interface PagePlanInput {
  kit: Kit;
  frame: PageFrame;
  pageNumber: number;
  pageCount: number;
  userUnit?: number;
  /** True when a logo will be drawn (the stamp: the image loaded; the overlap check: the kit names one). */
  hasLogo: boolean;
  /** Logo height in points. */
  logoHeight: number;
  /** Height of a text row of the given size. The stamp passes the font's ascent; the overlap check, the size. */
  textHeight: (size: number) => number;
}

/** "page 3" or "pages 1–3, 9": page numbers (1-based) as a compact list for messages. */
export function formatPageList(pages: readonly number[]): string {
  const sorted = [...new Set(pages)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j]! + 1) j++;
    parts.push(j - i >= 1 ? `${sorted[i]}–${sorted[j]}` : `${sorted[i]}`);
    i = j + 1;
  }
  return `${sorted.length === 1 ? 'page' : 'pages'} ${parts.join(', ')}`;
}

/** True when `template` is drawn on this page: not blank, and not removed by the page-number rules. */
export function templateShown(kit: Kit, template: unknown, isFirst: boolean): template is string {
  if (typeof template !== 'string' || template.trim() === '') return false;
  if (hasPageNumberPlaceholder(template)) {
    if (!kit['page-numbers'] || (isFirst && !kit['first-page-number'])) return false;
  }
  return true;
}

function planBand(
  name: BandName,
  input: PagePlanInput,
  isFirst: boolean,
  logoPosition: LogoPosition,
  frameHeight: number,
): BandPlan | null {
  const { kit } = input;
  const showOnFirst = name === 'header' ? kit['first-page-header'] : kit['first-page-footer'];
  if (isFirst && !showOnFirst) return null;

  const slotKeys: Record<Slot, SlotKey> = {
    left: `${name}-left`,
    center: `${name}-center`,
    right: `${name}-right`,
  };
  const slotUsed: Record<Slot, boolean> = {
    left: templateShown(kit, kit[slotKeys.left], isFirst),
    center: templateShown(kit, kit[slotKeys.center], isFirst),
    right: templateShown(kit, kit[slotKeys.right], isFirst),
  };
  const logo =
    input.hasLogo && logoPosition.startsWith(`${name}-`) ? (logoPosition.endsWith('left') ? 'left' : 'right') : null;
  if (!logo && !SLOTS.some((s) => slotUsed[s])) return null;

  const size = name === 'header' ? kit['header-size'] : kit['footer-size'];
  const rowHeight = Math.max(input.textHeight(size), logo ? input.logoHeight : 0);
  if (name === 'header') {
    const rowTop = frameHeight - kit['band-top-mm'] * MM;
    return { name, slotKeys, slotUsed, logo, size, rowHeight, rowBottom: rowTop - rowHeight, rowTop };
  }
  const rowBottom = kit['band-bottom-mm'] * MM;
  return { name, slotKeys, slotUsed, logo, size, rowHeight, rowBottom, rowTop: rowBottom + rowHeight };
}

/** Builds the plan of one page. */
export function planPage(input: PagePlanInput): PagePlan {
  const { kit, frame, pageNumber, pageCount } = input;
  const isFirst = pageNumber === 1;
  const isEven = pageNumber % 2 === 0;
  // The hook for odd and even pages (task 8.6): swap these four values on even pages.
  const bandLeftMm = kit['band-left-mm'];
  const bandRightMm = kit['band-right-mm'];
  const logoPosition = kit['logo-position'];
  return {
    pageNumber,
    pageCount,
    isFirst,
    isEven,
    frame,
    userUnit: input.userUnit ?? 1,
    bandLeftMm,
    bandRightMm,
    left: bandLeftMm * MM,
    right: frame.width - bandRightMm * MM,
    logoPosition,
    header: planBand('header', input, isFirst, logoPosition, frame.height),
    footer: planBand('footer', input, isFirst, logoPosition, frame.height),
  };
}
