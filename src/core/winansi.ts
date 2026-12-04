// Text conversion for the standard PDF fonts, which use WinAnsi encoding
// (Windows-1252). PURE.
//
// The supported set below was cross-checked against the encoder in
// @cantoo/pdf-lib (see test/winansi.test.ts): that encoder silently turns
// anything it cannot encode into '?', so we detect unsupported characters
// ourselves and report them.

/** WinAnsi code points above U+00FF (the Windows-1252 0x80-0x9F block). */
const EXTRA = new Set<number>([
  0x20ac, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152,
  0x017d, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a,
  0x0153, 0x017e, 0x0178,
]);

/** True when the standard fonts can draw this code point. */
export function isWinAnsi(codePoint: number): boolean {
  return (
    (codePoint >= 0x20 && codePoint <= 0x7e) ||
    (codePoint >= 0xa0 && codePoint <= 0xff) ||
    EXTRA.has(codePoint)
  );
}

/** Look-alike replacements for common characters that WinAnsi lacks. */
const LOOKALIKE: Record<number, string> = {
  0x2010: '-', // hyphen
  0x2011: '-', // non-breaking hyphen
  0x2012: '-', // figure dash
  0x2015: '-', // horizontal bar
  0x2212: '-', // minus sign
  0x2032: "'", // prime
  0x2033: '"', // double prime
  0x201b: "'", // single high-reversed-9 quote
  0x201f: '"', // double high-reversed-9 quote
  0x2044: '/', // fraction slash
  0x2190: '<-',
  0x2192: '->',
  0x2194: '<->',
  0x21d2: '=>',
  0x2264: '<=',
  0x2265: '>=',
  0x2260: '!=',
  0x2248: '~',
  0x2713: 'v',
};

/** Characters dropped silently (soft hyphen, zero width, byte order mark). */
const DROP = new Set<number>([0x00ad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff, 0x200e, 0x200f]);

function isSpaceLike(cp: number): boolean {
  return (
    cp === 0x09 || cp === 0x0a || cp === 0x0b || cp === 0x0c || cp === 0x0d || cp === 0x85 ||
    (cp >= 0x2000 && cp <= 0x200a) || cp === 0x2028 || cp === 0x2029 || cp === 0x202f ||
    cp === 0x205f || cp === 0x3000 || cp === 0x1680
  );
}

/**
 * Convert text so every character is drawable with a standard font.
 * - NFC-normalizes first, so "u" + combining diaeresis becomes one WinAnsi letter.
 * - Whitespace controls and exotic spaces become a plain space.
 * - Zero-width characters are dropped; a few look-alikes (en dash variants,
 *   minus sign, arrows) are mapped to ASCII.
 * - Everything else outside WinAnsi becomes '?' and is listed (once each) in `replaced`.
 */
export function toWinAnsi(text: string): { text: string; replaced: string[] } {
  const replaced: string[] = [];
  let out = '';
  for (const ch of (text ?? '').normalize('NFC')) {
    const cp = ch.codePointAt(0) as number;
    if (DROP.has(cp)) {
      // dropped
    } else if (isWinAnsi(cp)) {
      out += ch;
    } else if (isSpaceLike(cp)) {
      out += ' ';
    } else if (LOOKALIKE[cp] !== undefined) {
      out += LOOKALIKE[cp];
    } else {
      out += '?';
      if (!replaced.includes(ch)) replaced.push(ch);
    }
  }
  return { text: out, replaced };
}
