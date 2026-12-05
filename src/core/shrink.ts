// Content shrink (F14, ADR-0007, TRD §5.5.2): scale the existing page content down so the header and
// footer bands stay free. The stamp itself is drawn afterwards at full size. PURE.
//
// Two spaces (see layout.ts): the VISUAL space (origin bottom-left of the visible page, y up) and
// the page's USER space. The model is one uniform scale per page in visual space,
//   V(v) = s·v + (dx, dy),  s = (H − T − B) / H,  dx = (1 − s)·W / 2,  dy = B,
// and the user-space matrix U = [s 0 0 s e f] that does the same to the page content, with
//   (e, f) = toUser(dx, dy) − s·toUser(0, 0).
// U has no rotation part, even on a rotated page, so x and y transform independently.
import {
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFNumber,
  clip,
  concatTransformationMatrix,
  endPath,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { MM, toUser, type PageFrame } from './layout';
import { formatPageList, type PagePlan } from './page-plan';
import type { Kit, StampWarning } from './types';

/** Free space kept between the shrunk content and the automatic band reserves, in points. */
const CLEARANCE = 2 * MM;
/** Below this scale a page is left unchanged (with a warning). */
export const MIN_SHRINK_SCALE = 0.5;
/** Below this scale the shrink works, with an informational warning. */
export const COMFORTABLE_SHRINK_SCALE = 0.8;

/** Space reserved above and below the content, in points. */
export interface ShrinkReserves {
  top: number;
  bottom: number;
}

/**
 * The reserves of one stamp, the same for every page, so pages of one size share one scale.
 *
 * A reserve is `shrink-top-mm` / `shrink-bottom-mm` as given when greater than 0. At 0 it is
 * automatic: the depth the header (footer) row really needs on the page where it is deepest
 * (band offset + row height, plus the header rule and 2 mm of clearance), or 0 when the kit draws
 * nothing in that band on any page.
 *
 * @param plans one page plan per page of the document
 * @param headerRuleDepth points the header rule adds below the header row (gap + thickness)
 */
export function shrinkReserves(kit: Kit, plans: readonly PagePlan[], headerRuleDepth: number): ShrinkReserves {
  let top = 0;
  let bottom = 0;
  for (const plan of plans) {
    if (plan.header) {
      const rule = kit['header-rule'] ? headerRuleDepth : 0;
      top = Math.max(top, plan.frame.height - plan.header.rowBottom + rule + CLEARANCE);
    }
    if (plan.footer) bottom = Math.max(bottom, plan.footer.rowTop + CLEARANCE);
  }
  return {
    top: kit['shrink-top-mm'] > 0 ? kit['shrink-top-mm'] * MM : top,
    bottom: kit['shrink-bottom-mm'] > 0 ? kit['shrink-bottom-mm'] * MM : bottom,
  };
}

/** The shrink of one page: the visual map V and the user-space matrix U. */
export interface ShrinkMap {
  /** The scale `s`. */
  scale: number;
  /** `V(v) = scale·v + (dx, dy)` in visual space. */
  dx: number;
  dy: number;
  /** `U = [scale 0 0 scale e f]` in user space. */
  e: number;
  f: number;
}

/** The map of a page of this frame. `scale` can be 0 or negative when the reserves are too big. */
export function shrinkMap(frame: PageFrame, reserves: ShrinkReserves): ShrinkMap {
  const scale = (frame.height - reserves.top - reserves.bottom) / frame.height;
  const dx = ((1 - scale) * frame.width) / 2;
  const dy = reserves.bottom;
  const origin = toUser(frame, 0, 0);
  const target = toUser(frame, dx, dy);
  return { scale, dx, dy, e: target.x - scale * origin.x, f: target.y - scale * origin.y };
}

/** Where a visual point lands after the shrink. */
export function mapVisualPoint(map: ShrinkMap, vx: number, vy: number): { x: number; y: number } {
  return { x: map.scale * vx + map.dx, y: map.scale * vy + map.dy };
}

/** What to do with a page of the given scale. */
export type ShrinkVerdict = 'skip' | 'low' | 'ok';

export function shrinkVerdict(scale: number): ShrinkVerdict {
  if (!(scale >= MIN_SHRINK_SCALE)) return 'skip'; // also catches NaN
  return scale < COMFORTABLE_SHRINK_SCALE ? 'low' : 'ok';
}

export interface ShrinkPlan {
  /** Per page (same order as the document): the map to apply, or null to leave the page alone. */
  maps: (ShrinkMap | null)[];
  warnings: StampWarning[];
}

/**
 * Decides, for every page, whether it shrinks. A page is left alone when the reserves are 0 (the
 * scale would be 1) or the scale would fall below 0.5; the latter and scales below 0.8 are reported.
 */
export function planShrink(frames: readonly PageFrame[], reserves: ShrinkReserves): ShrinkPlan {
  const skipped: number[] = [];
  const low: number[] = [];
  let skippedMin = Infinity;
  let lowMin = Infinity;
  const maps = frames.map((frame, index): ShrinkMap | null => {
    const map = shrinkMap(frame, reserves);
    if (map.scale === 1) return null;
    const verdict = shrinkVerdict(map.scale);
    if (verdict === 'skip') {
      skipped.push(index + 1);
      skippedMin = Math.min(skippedMin, map.scale);
      return null;
    }
    if (verdict === 'low') {
      low.push(index + 1);
      lowMin = Math.min(lowMin, map.scale);
    }
    return map;
  });

  const percent = (scale: number) => `${Math.max(0, Math.floor(scale * 100 + 1e-9))} %`;
  const warnings: StampWarning[] = [];
  if (skipped.length > 0) {
    warnings.push({
      code: 'shrink',
      message:
        `The content of ${formatPageList(skipped)} was not shrunk: it would have to be scaled to ` +
        `${percent(skippedMin)}, below the limit of ${percent(MIN_SHRINK_SCALE)}. ` +
        'Reduce the shrink space or the header and footer size.',
    });
  }
  if (low.length > 0) {
    warnings.push({
      code: 'shrink',
      message:
        `The content of ${formatPageList(low)} was scaled down to ${percent(lowMin)}, ` +
        `below ${percent(COMFORTABLE_SHRINK_SCALE)}. Small text may be hard to read.`,
    });
  }
  return { maps, warnings };
}

/** Keeps shared objects from being transformed twice. One per document. */
export interface ShrinkState {
  annotations: Set<PDFDict>;
  arrays: Set<PDFArray>;
}

export function createShrinkState(): ShrinkState {
  return { annotations: new Set(), arrays: new Set() };
}

/** Annotation keys that hold coordinates: flat x,y pairs, or (InkList, Path) arrays of such. */
const PAIR_KEYS = ['Rect', 'QuadPoints', 'L', 'Vertices', 'CL'] as const;
const NESTED_PAIR_KEYS = ['InkList', 'Path'] as const;

/** The numbers of an array, or null when any entry is not a number. */
function numbersOf(array: PDFArray): number[] | null {
  const values: number[] = [];
  for (let i = 0; i < array.size(); i++) {
    const item = array.lookup(i);
    if (!(item instanceof PDFNumber)) return null;
    values.push(item.asNumber());
  }
  return values;
}

function writeNumbers(array: PDFArray, values: readonly number[]): void {
  values.forEach((value, i) => array.set(i, PDFNumber.of(value)));
}

/** Applies `change` to the numbers of an array once, leaving arrays with non-numbers alone. */
function updateNumbers(array: PDFArray | undefined, state: ShrinkState, change: (values: number[]) => void): void {
  if (!array || state.arrays.has(array)) return;
  state.arrays.add(array);
  const values = numbersOf(array);
  if (!values) return;
  change(values);
  writeNumbers(array, values);
}

/** `U` on the x,y pairs of an array. A trailing odd number stays as it is. */
function transformPairs(values: number[], map: ShrinkMap): void {
  for (let i = 0; i + 1 < values.length; i += 2) {
    values[i] = map.scale * values[i]! + map.e;
    values[i + 1] = map.scale * values[i + 1]! + map.f;
  }
}

/** The value as an array, or undefined when it is missing or not an array (a malformed file). Never throws. */
function asArray(value: PDFObject | undefined): PDFArray | undefined {
  return value instanceof PDFArray ? value : undefined;
}

function transformAnnotation(annotation: PDFDict, map: ShrinkMap, state: ShrinkState): void {
  for (const key of PAIR_KEYS) {
    updateNumbers(asArray(annotation.lookup(PDFName.of(key))), state, (values) => transformPairs(values, map));
  }
  for (const key of NESTED_PAIR_KEYS) {
    const outer = asArray(annotation.lookup(PDFName.of(key)));
    if (!outer) continue;
    for (let i = 0; i < outer.size(); i++) {
      updateNumbers(asArray(outer.lookup(i)), state, (values) => transformPairs(values, map));
    }
  }
  // Rectangle differences are distances, so they scale but do not move.
  updateNumbers(asArray(annotation.lookup(PDFName.of('RD'))), state, (values) => {
    for (let i = 0; i < values.length; i++) values[i] = map.scale * values[i]!;
  });
}

function shrinkAnnotations(page: PDFPage, map: ShrinkMap, state: ShrinkState): void {
  const annots = page.node.Annots();
  if (!annots) return;
  for (let i = 0; i < annots.size(); i++) {
    const annotation: PDFObject | undefined = annots.lookup(i);
    // One annotation can sit in the /Annots of two pages; it moves once.
    if (!(annotation instanceof PDFDict) || state.annotations.has(annotation)) continue;
    state.annotations.add(annotation);
    transformAnnotation(annotation, map, state);
  }
}

/**
 * Wraps the page content in the shrink transform and moves its annotations. Call it before the
 * stamp is drawn: the stamp goes after the wrap and keeps its size.
 *
 * `normalize()` wraps the existing content in one `q … Q` pair. Inside it, a start stream goes in
 * first (`q`, `U cm`, the old visible box as a clip) and an end stream (`Q`) goes last, so one
 * unbalanced `q` of the original content is absorbed and the stamp sees the identity matrix.
 */
export function applyShrink(doc: PDFDocument, page: PDFPage, frame: PageFrame, map: ShrinkMap, state: ShrinkState): void {
  const context = doc.context;
  page.node.normalize();
  const contents = page.node.Contents();
  if (contents instanceof PDFArray && contents.size() >= 2) {
    const { x, y, width, height } = frame.box;
    const start = context.register(
      PDFContentStream.of(context.obj({}), [
        pushGraphicsState(),
        concatTransformationMatrix(map.scale, 0, 0, map.scale, map.e, map.f),
        rectangle(x, y, width, height),
        clip(),
        endPath(),
      ]),
    );
    const end = context.register(PDFContentStream.of(context.obj({}), [popGraphicsState()]));
    contents.insert(1, start);
    contents.insert(contents.size() - 1, end);
  }
  shrinkAnnotations(page, map, state);
}
