// Cleans the content of a letterhead template before it becomes a Form XObject (ADR-0008, TRD §5.5.11).
// PURE: bytes in, bytes out; no Obsidian, Node or DOM APIs.
//
// The template's marked content must not reach the stamped page:
//  - A tagged template (most office exports are) has `/P <</MCID 0>> BDC … EMC` sequences. Inside a
//    form they take the page's marked-content ids, so they clash with the page's own and the page's
//    structure tree resolves to the letterhead. They also sit inside our `/Artifact`, where tagged
//    content is not allowed (PDF/UA 7.1). Every BMC/BDC and its EMC goes, except optional content
//    (`/OC … BDC`), which is a layer switch, not structure.
//  - An unclosed BDC/BMC would swallow our own EMC, leaving our `/Artifact` open over the page's
//    text. An EMC without an opener would close our `/Artifact` early. Both are repaired.
//  - `q`/`Q` are balanced the same way: a stray `Q` in a form pops the state the stamp pushed around
//    it, and an open `q` leaks a transform into the page content.
// Strings, hex strings, dictionaries, arrays, comments and inline image data are skipped, so an
// "EMC" inside any of them is never taken for an operator.

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
// ( ) < > [ ] { } / %
const DELIMITERS = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const OPERAND_WORDS = new Set(['true', 'false', 'null']);

const isRegular = (byte: number | undefined): boolean => byte !== undefined && !WHITE.has(byte) && !DELIMITERS.has(byte);
const latin1 = (bytes: Uint8Array, from: number, to: number): string => {
  let text = '';
  for (let i = from; i < to; i++) text += String.fromCharCode(bytes[i]!);
  return text;
};

/** The index just after a literal string that starts at `start` (`(`), with nested parentheses and escapes. */
function skipString(src: Uint8Array, start: number): number {
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const c = src[i]!;
    if (c === 0x5c) i++; // a backslash escapes the next byte
    else if (c === 0x28) depth++;
    else if (c === 0x29 && --depth === 0) return i + 1;
    i++;
  }
  return src.length;
}

/**
 * The index just after the `EI` that ends inline image data starting at `from` (just after `ID`).
 * An `EI` counts when whitespace stands before and after it and the bytes that follow look like
 * content (printable ASCII), the check pdf.js makes too: image bytes can contain " EI ".
 */
function skipInlineImage(src: Uint8Array, from: number): number {
  let start = from;
  if (WHITE.has(src[start] ?? -1)) start++; // the single whitespace byte after ID
  for (let k = start; k + 1 < src.length; k++) {
    if (src[k] !== 0x45 || src[k + 1] !== 0x49) continue;
    if (k > start && !WHITE.has(src[k - 1]!)) continue;
    const after = src[k + 2];
    if (after !== undefined && !WHITE.has(after)) continue;
    let looksLikeContent = true;
    for (let j = k + 2; j < Math.min(src.length, k + 12); j++) {
      const b = src[j]!;
      if (!WHITE.has(b) && (b < 0x20 || b > 0x7e)) looksLikeContent = false;
    }
    if (looksLikeContent) return k + 2;
  }
  return src.length;
}

/** Template page content without structure marks, with balanced `q`/`Q` and marked content. */
export function sanitizeTemplateContent(src: Uint8Array): Uint8Array {
  const out: Uint8Array[] = [];
  let copyFrom = 0;
  /** Removes [from, to) from the output. */
  const drop = (from: number, to: number) => {
    if (from > copyFrom) out.push(src.subarray(copyFrom, from));
    copyFrom = to;
  };

  let operandStart = -1; // where the operands of the next operator begin
  let firstOperand = ''; // the first operand, as written (`/OC` for an optional-content BDC)
  let nesting = 0; // inside an array or a dictionary, a bare word is a value, not an operator
  const marked: boolean[] = []; // open marked-content sequences: true when kept (optional content)
  let open = 0; // open `q`

  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (WHITE.has(c)) {
      i++;
      continue;
    }
    if (c === 0x25) {
      while (i < src.length && src[i] !== 10 && src[i] !== 13) i++; // a comment
      continue;
    }
    const start = i;
    let word: string | null = null;
    let operand = true;
    if (c === 0x28) {
      i = skipString(src, i);
    } else if (c === 0x3c && src[i + 1] === 0x3c) {
      i += 2;
      nesting++;
    } else if (c === 0x3e && src[i + 1] === 0x3e) {
      i += 2;
      nesting = Math.max(0, nesting - 1);
    } else if (c === 0x3c) {
      const end = src.indexOf(0x3e, i);
      i = end < 0 ? src.length : end + 1;
    } else if (c === 0x5b) {
      i++;
      nesting++;
    } else if (c === 0x5d) {
      i++;
      nesting = Math.max(0, nesting - 1);
    } else if (c === 0x2f) {
      i++;
      while (isRegular(src[i])) i++;
    } else if (DELIMITERS.has(c)) {
      i++; // a stray ) > { }
    } else {
      while (isRegular(src[i])) i++;
      const text = latin1(src, start, i);
      if (nesting === 0 && !NUMBER.test(text) && !OPERAND_WORDS.has(text)) {
        word = text;
        operand = false;
      }
    }

    if (operand) {
      if (operandStart < 0) {
        operandStart = start;
        firstOperand = c === 0x2f ? latin1(src, start, i) : '';
      }
      continue;
    }

    const begin = operandStart < 0 ? start : operandStart;
    if (word === 'q') {
      open++;
    } else if (word === 'Q') {
      if (open > 0) open--;
      else drop(begin, i); // a Q that has no q
    } else if (word === 'BMC') {
      marked.push(false);
      drop(begin, i);
    } else if (word === 'BDC') {
      const keep = firstOperand === '/OC';
      marked.push(keep);
      if (!keep) drop(begin, i);
    } else if (word === 'EMC') {
      if (marked.pop() !== true) drop(begin, i); // closes a dropped sequence, or none at all
    } else if (word === 'ID') {
      i = skipInlineImage(src, i);
    }
    operandStart = -1;
    firstOperand = '';
  }

  if (src.length > copyFrom) out.push(src.subarray(copyFrom));
  // What the template left open: close it, so nothing spills into the stamp around the form.
  const tail = '\nEMC'.repeat(marked.filter(Boolean).length) + '\nQ'.repeat(open) + '\n';
  out.push(new TextEncoder().encode(tail));

  const merged = new Uint8Array(out.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of out) {
    merged.set(part, at);
    at += part.length;
  }
  return merged;
}
