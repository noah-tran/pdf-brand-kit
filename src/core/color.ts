// Color helpers. PURE.

const HEX6 = /^#[0-9a-fA-F]{6}$/;
const HEX3 = /^#[0-9a-fA-F]{3}$/;

/** True for "#RRGGBB" and the short form "#RGB". */
export function isHexColor(value: string): boolean {
  return typeof value === 'string' && (HEX6.test(value) || HEX3.test(value));
}

/** Expand "#RGB" to "#RRGGBB" and upper-case nothing else. Returns null when invalid. */
export function normalizeHex(value: string): string | null {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (HEX6.test(v)) return v;
  if (HEX3.test(v)) {
    const [, a, b, c] = v;
    return `#${a}${a}${b}${b}${c}${c}`;
  }
  return null;
}

/** Parse a hex color into 0..1 channels; falls back to black for invalid input. */
export function hexToRgb01(value: string): { r: number; g: number; b: number } {
  const full = normalizeHex(value);
  if (!full) return { r: 0, g: 0, b: 0 };
  const n = parseInt(full.slice(1), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}
