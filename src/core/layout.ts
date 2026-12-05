// Page geometry: map the page as the reader sees it (visual space) onto the
// page's user space, honoring the CropBox origin and /Rotate. PURE.
//
// Visual space: origin at the bottom-left corner of the visible (cropped,
// rotated) page, x to the right, y up, units in points. Bands are laid out in
// visual space, so "top" and "bottom" are always what the reader sees.

export const MM = 72 / 25.4;

export type Rotation = 0 | 90 | 180 | 270;

export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PageFrame {
  /** Visible page size in points (width and height swap for 90/270). */
  width: number;
  height: number;
  rotation: Rotation;
  box: PageBox;
}

/**
 * Normalize a `/Rotate` value to 0/90/180/270. As in pdf.js, a value that is not a multiple of 90
 * (for example 45) counts as 0, so the stamp lands where the viewer shows the page.
 */
export function normalizeRotation(angle: number): Rotation {
  const a = Number.isFinite(angle) ? angle : 0;
  if (a % 90 !== 0) return 0;
  return (((a % 360) + 360) % 360) as Rotation;
}

/** Size used when a page has no usable MediaBox (the pdf.js fallback: US Letter). */
const FALLBACK_MEDIA_BOX: PageBox = { x: 0, y: 0, width: 612, height: 792 };

const isUsableBox = (b: PageBox): boolean =>
  [b.x, b.y, b.width, b.height].every(Number.isFinite) && b.width > 0 && b.height > 0;

/**
 * The area a viewer shows: CropBox ∩ MediaBox. The MediaBox when the CropBox is missing, unusable
 * or does not overlap it (the pdf.js rule); US Letter when the MediaBox itself is unusable.
 * Boxes are `{ x, y, width, height }` with a non-negative size, as pdf-lib returns them.
 */
export function effectiveBox(mediaBox: PageBox, cropBox?: PageBox | null): PageBox {
  const media = isUsableBox(mediaBox) ? mediaBox : FALLBACK_MEDIA_BOX;
  if (!cropBox || !isUsableBox(cropBox)) return media;
  const x0 = Math.max(media.x, cropBox.x);
  const y0 = Math.max(media.y, cropBox.y);
  const x1 = Math.min(media.x + media.width, cropBox.x + cropBox.width);
  const y1 = Math.min(media.y + media.height, cropBox.y + cropBox.height);
  if (x1 - x0 > 0 && y1 - y0 > 0) return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  return media;
}

export function pageFrame(box: PageBox, rotationAngle: number): PageFrame {
  const rotation = normalizeRotation(rotationAngle);
  const swap = rotation === 90 || rotation === 270;
  return {
    width: swap ? box.height : box.width,
    height: swap ? box.width : box.height,
    rotation,
    box,
  };
}

/** Visual point -> user-space point (what drawText/drawImage expect). */
export function toUser(frame: PageFrame, vx: number, vy: number): { x: number; y: number } {
  const { x, y, width: w, height: h } = frame.box;
  switch (frame.rotation) {
    case 90: return { x: x + w - vy, y: y + vx };
    case 180: return { x: x + w - vx, y: y + h - vy };
    case 270: return { x: x + vy, y: y + h - vx };
    default: return { x: x + vx, y: y + vy };
  }
}

/** Visual text/image direction (degrees, counter-clockwise) -> user-space angle. */
export function toUserAngle(frame: PageFrame, visualAngle: number): number {
  return visualAngle + frame.rotation;
}

/** Rotate a vector counter-clockwise by `degrees`. */
export function rotateVector(dx: number, dy: number, degrees: number): { x: number; y: number } {
  const r = (degrees * Math.PI) / 180;
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) };
}

export type Slot = 'left' | 'center' | 'right';

/** Left x of a text run of width `w` in a slot, inside the side bands. */
export function slotX(frame: PageFrame, slot: Slot, w: number, bandLeftMm: number, bandRightMm: number): number {
  const left = bandLeftMm * MM;
  const right = frame.width - bandRightMm * MM;
  if (slot === 'left') return left;
  if (slot === 'right') return right - w;
  return (frame.width - w) / 2;
}
