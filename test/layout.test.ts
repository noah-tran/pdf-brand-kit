import { describe, expect, it } from 'vitest';
import { effectiveBox, normalizeRotation, pageFrame, toUser, type PageBox } from '../src/core/layout';

const box = (x: number, y: number, width: number, height: number): PageBox => ({ x, y, width, height });

describe('normalizeRotation', () => {
  it('keeps 0, 90, 180 and 270', () => {
    for (const a of [0, 90, 180, 270]) expect(normalizeRotation(a)).toBe(a);
  });

  it('wraps multiples of 90 into range, as pdf.js does', () => {
    expect(normalizeRotation(360)).toBe(0);
    expect(normalizeRotation(450)).toBe(90);
    expect(normalizeRotation(-90)).toBe(270);
    expect(normalizeRotation(-180)).toBe(180);
    expect(normalizeRotation(-360)).toBe(0);
  });

  it('counts a value that is not a multiple of 90 as 0', () => {
    for (const a of [45, 135, 89.9, 90.5, -45, 1]) expect(normalizeRotation(a)).toBe(0);
  });

  it('counts a value that is not a number as 0', () => {
    for (const a of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(normalizeRotation(a)).toBe(0);
  });
});

describe('effectiveBox', () => {
  const media = box(0, 0, 600, 800);

  it('is the MediaBox when there is no CropBox', () => {
    expect(effectiveBox(media)).toEqual(media);
    expect(effectiveBox(media, null)).toEqual(media);
    expect(effectiveBox(media, undefined)).toEqual(media);
  });

  it('is the CropBox when it lies inside the MediaBox', () => {
    expect(effectiveBox(media, box(50, 70, 400, 500))).toEqual(box(50, 70, 400, 500));
  });

  it('is the MediaBox when the CropBox is larger', () => {
    expect(effectiveBox(media, box(-100, -100, 900, 1000))).toEqual(media);
  });

  it('is the overlap of the two when they overlap partly', () => {
    expect(effectiveBox(media, box(100, 100, 800, 900))).toEqual(box(100, 100, 500, 700));
    expect(effectiveBox(media, box(-50, 200, 300, 300))).toEqual(box(0, 200, 250, 300));
  });

  it('respects a MediaBox that does not start at the origin', () => {
    expect(effectiveBox(box(30, 40, 500, 700), box(0, 0, 400, 400))).toEqual(box(30, 40, 370, 360));
  });

  it('is the MediaBox when the boxes do not overlap, or only touch', () => {
    expect(effectiveBox(media, box(1000, 1000, 100, 100))).toEqual(media);
    expect(effectiveBox(media, box(600, 0, 100, 100))).toEqual(media);
  });

  it('is the MediaBox when the CropBox is empty or unreadable', () => {
    expect(effectiveBox(media, box(10, 10, 0, 100))).toEqual(media);
    expect(effectiveBox(media, box(10, 10, 100, -5))).toEqual(media);
    expect(effectiveBox(media, box(Number.NaN, 0, 100, 100))).toEqual(media);
  });

  it('falls back to US Letter when the MediaBox is unusable, as pdf.js does', () => {
    expect(effectiveBox(box(0, 0, 0, 0))).toEqual(box(0, 0, 612, 792));
    expect(effectiveBox(box(0, 0, Number.NaN, 10))).toEqual(box(0, 0, 612, 792));
    expect(effectiveBox(box(0, 0, 0, 0), box(0, 0, 100, 100))).toEqual(box(0, 0, 100, 100)); // the CropBox still applies to Letter
  });
});

describe('pageFrame with the effective box', () => {
  it('maps visual points through the intersected box origin and the rotation', () => {
    const effective = effectiveBox(box(0, 0, 600, 800), box(100, 100, 800, 900)); // 100,100 500x700
    const f0 = pageFrame(effective, 0);
    expect(toUser(f0, 0, 0)).toEqual({ x: 100, y: 100 });
    const f90 = pageFrame(effective, 90);
    expect(f90.width).toBe(700);
    expect(f90.height).toBe(500);
    expect(toUser(f90, 0, 0)).toEqual({ x: 600, y: 100 }); // bottom-left of the view = right edge, bottom
  });

  it('does not rotate by a /Rotate that is not a multiple of 90', () => {
    const f = pageFrame(box(0, 0, 600, 800), 45);
    expect(f.rotation).toBe(0);
    expect(f.width).toBe(600);
  });
});
