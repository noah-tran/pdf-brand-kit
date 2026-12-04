import { describe, expect, it } from 'vitest';
import { isHexColor } from '../src/core';
import { hexToRgb01, normalizeHex } from '../src/core/color';

describe('color', () => {
  it('accepts #RRGGBB and #RGB, rejects the rest', () => {
    for (const ok of ['#000000', '#1F3A93', '#abcdef', '#fff', '#A0b']) expect(isHexColor(ok)).toBe(true);
    for (const bad of ['', '1F3A93', '#12345', '#1234567', '#GGGGGG', 'red', '#12 456']) expect(isHexColor(bad)).toBe(false);
    expect(isHexColor(undefined as unknown as string)).toBe(false);
  });

  it('expands short hex', () => {
    expect(normalizeHex('#abc')).toBe('#aabbcc');
    expect(normalizeHex('nope')).toBeNull();
  });

  it('converts to 0..1 channels', () => {
    expect(hexToRgb01('#FF0000')).toEqual({ r: 1, g: 0, b: 0 });
    expect(hexToRgb01('bad')).toEqual({ r: 0, g: 0, b: 0 });
  });
});
