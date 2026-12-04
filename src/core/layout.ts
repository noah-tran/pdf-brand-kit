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

/** Normalize any angle to 0/90/180/270 (PDF allows only multiples of 90). */
export function normalizeRotation(angle: number): Rotation {
  const a = Number.isFinite(angle) ? angle : 0;
  const snapped = ((Math.round(a / 90) * 90) % 360 + 360) % 360;
  return snapped as Rotation;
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
