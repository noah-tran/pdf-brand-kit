// Byte-exact helpers for tests that cut or patch PDF files. They never decode the file to text and
// re-encode it, so every other byte stays exactly as written.

/** The bytes of a Latin-1 string (every character code below 256). */
export function ascii(text: string): Uint8Array {
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}

/** First position of `needle` at or after `from`, or -1. */
export function indexOfBytes(haystack: Uint8Array, needle: string, from = 0): number {
  const n = ascii(needle);
  for (let i = from; i <= haystack.length - n.length; i++) {
    let j = 0;
    while (j < n.length && haystack[i + j] === n[j]) j++;
    if (j === n.length) return i;
  }
  return -1;
}

/** Last position of `needle` that starts at or before `from`, or -1. */
export function lastIndexOfBytes(haystack: Uint8Array, needle: string, from = haystack.length): number {
  const n = ascii(needle);
  for (let i = Math.min(from, haystack.length - n.length); i >= 0; i--) {
    let j = 0;
    while (j < n.length && haystack[i + j] === n[j]) j++;
    if (j === n.length) return i;
  }
  return -1;
}

export function includesBytes(haystack: Uint8Array, needle: string): boolean {
  return indexOfBytes(haystack, needle) >= 0;
}

/** A copy with the first `from` replaced by `to`, which must have the same length (offsets stay valid). */
export function patchBytes(bytes: Uint8Array, from: string, to: string): Uint8Array {
  if (to.length !== from.length) throw new Error('patchBytes needs a replacement of the same length');
  const at = indexOfBytes(bytes, from);
  if (at < 0) throw new Error(`"${from}" not found`);
  const out = bytes.slice();
  out.set(ascii(to), at);
  return out;
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** Start of the line that opens the indirect object containing the first `marker`. */
export function objectStartOf(bytes: Uint8Array, marker: string): number {
  const at = indexOfBytes(bytes, marker);
  if (at < 0) throw new Error(`"${marker}" not found`);
  const header = lastIndexOfBytes(bytes, ' 0 obj', at);
  let start = header;
  while (start > 0 && bytes[start - 1] !== 0x0a) start--;
  return start;
}

/** Start of the indirect object `num 0 obj` (the last definition when there are several). */
export function objectNumberStart(bytes: Uint8Array, num: number): number {
  const at = lastIndexOfBytes(bytes, `\n${num} 0 obj`);
  if (at < 0) throw new Error(`object ${num} not found`);
  return at + 1;
}

/** End (exclusive, after `endobj`) of the object that starts at `start`. */
export function objectEndFrom(bytes: Uint8Array, start: number): number {
  const at = indexOfBytes(bytes, 'endobj', start);
  if (at < 0) throw new Error('endobj not found');
  return at + 'endobj'.length;
}
