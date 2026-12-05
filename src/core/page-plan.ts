// The page plan: for one page, everything that decides where the kit's header, footer and logo
// go. Drawing (stamp.ts) and the overlap check (overlap.ts) both read the plan, so they cannot
// disagree. PURE.
//
// All extents are in visual space (see layout.ts): origin at the bottom-left of the visible page,
// y up, points. Mirroring (odd and even pages) happens inside `planPage`: on even pages it
// swaps `slotKeys`, `bandLeftMm`, `bandRightMm` and `logoPosition`. Shrink reads the band
// extents; the watermark and letterhead read `frame`, `isFirst` and `pageNumber`.
import { MM, type PageFrame, type Slot } from './layout';
import { hasPageNumberPlaceholder } from './placeholders';
import type { Kit, KitFont, LogoPosition } from './types';

export type BandName = 'header' | 'footer';

/** Points between the header row and its rule. Drawing, shrink and the overlap check share it. */
export const RULE_GAP = 4;
/** Thickness of the header rule, in points. */
export const RULE_THICKNESS = 0.6;
/** Points the header rule adds below the header row (gap + thickness). */
export const HEADER_RULE_DEPTH = RULE_GAP + RULE_THICKNESS;

/** Ascender of the standard PDF fonts in 1/1000 em (their AFM metrics). */
const FONT_ASCENT: Record<KitFont, number> = { helvetica: 718, times: 683, courier: 629 };

/**
 * Height of a text row of `size` points in the kit's font without its descender: the value the
 * stamp gets from the embedded font (`heightAtSize(size, { descender: false })`). The overlap
 * check uses it so its bands match the drawn rows.
 */
export function fontAscent(font: KitFont, size: number): number {
  return ((FONT_ASCENT[font] ?? FONT_ASCENT.helvetica) / 1000) * size;
}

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
  mirrored: boolean,
): BandPlan | null {
  const { kit } = input;
  const showOnFirst = name === 'header' ? kit['first-page-header'] : kit['first-page-footer'];
  if (isFirst && !showOnFirst) return null;

  // Mirrored (even page): the visual left slot shows the kit's right template and the reverse.
  const slotKeys: Record<Slot, SlotKey> = {
    left: mirrored ? `${name}-right` : `${name}-left`,
    center: `${name}-center`,
    right: mirrored ? `${name}-left` : `${name}-right`,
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

/** The logo position seen from the other side of the page: left and right swap, the band stays. */
function mirrorLogoPosition(position: LogoPosition): LogoPosition {
  switch (position) {
    case 'header-left':
      return 'header-right';
    case 'header-right':
      return 'header-left';
    case 'footer-left':
      return 'footer-right';
    case 'footer-right':
      return 'footer-left';
    default:
      return position;
  }
}

/** Builds the plan of one page. */
export function planPage(input: PagePlanInput): PagePlan {
  const { kit, frame, pageNumber, pageCount } = input;
  const isFirst = pageNumber === 1;
  const isEven = pageNumber % 2 === 0;
  // Odd and even pages (D18): with `mirror-even-pages`, even pages (by the PDF's own page number)
  // swap the side bands, the logo side and, in planBand, the left and right slots. Odd pages and
  // center slots never change.
  const mirrored = kit['mirror-even-pages'] && isEven;
  const bandLeftMm = mirrored ? kit['band-right-mm'] : kit['band-left-mm'];
  const bandRightMm = mirrored ? kit['band-left-mm'] : kit['band-right-mm'];
  const logoPosition = mirrored ? mirrorLogoPosition(kit['logo-position']) : kit['logo-position'];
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
    header: planBand('header', input, isFirst, logoPosition, frame.height, mirrored),
    footer: planBand('footer', input, isFirst, logoPosition, frame.height, mirrored),
  };
}
