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
//
// Where inline image data ends follows pdf.js. An image whose filter is `/A85` or `/ASCII85Decode`
// ends at its `~>` marker (`findASCII85DecodeInlineStreamEnd`). Any other image ends where
// `findDefaultInlineStreamEnd` ends it: at an `EI` followed by a whitespace byte (none is needed
// before it), when the 15 bytes after it are text (one NUL byte passes, a run of them does not)
// and the first token after it is not an unknown command (a glued command is split as the pdf.js
// lexer splits it, so `EI Qq` ends the image); with no such `EI`, at the last `EI` followed by
// whitespace. Not ported: pdf.js's check of the argument count of that command, and its rules for
// DCT and ASCIIHex images (they use the default finder here).
//
// Limits: forms nested inside the template are not cleaned. The input is read once, in time
// proportional to its size, with a few numbers of state: nothing grows with the number of operands
// or kept ranges, and the output is written into one buffer. The one list is the depths of the
// open optional-content sequences (`/OC … BDC`): it grows with them, because each one is closed at
// the end, and at 11 bytes or more per sequence it is smaller than the input. The caller caps the
// size of the input.

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
// ( ) < > [ ] { } / %
const DELIMITERS = new Set([0x28, 0x29, 0x3c, 0x3e, 0x5b, 0x5d, 0x7b, 0x7d, 0x2f, 0x25]);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;
const OPERAND_WORDS = new Set(['true', 'false', 'null']);

/** The content stream operators pdf.js knows (its `EvaluatorPreprocessor.OPS`). */
const KNOWN_OPERATORS = new Set(
  (
    'b B b* B* BDC BI BMC BT BX c cm CS cs d d0 d1 Do DP EI EMC ET EX f F f* G g gs h i ID j J K k l m M MP n q Q ' +
    "re RG rg ri s S SC sc SCN scn sh T* Tc Td TD Tf Tj TJ TL Tm Tr Ts Tw Tz v w W W* y ' \""
  ).split(' '),
);

/** Operators that draw nothing by themselves: a template made only of these is empty. */
const NOT_CONTENT = new Set(['q', 'Q', 'BMC', 'BDC', 'EMC']);

const SPACE = 0x20;
const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const TILDE = 0x7e;
const GT = 0x3e;
/** How many bytes after an `EI` are checked to be text (pdf.js: 15). */
const EI_WINDOW = 15;
/** The longest token that is read as text; pdf.js refuses a command longer than 128. Longer ones are cut. */
const MAX_TOKEN = 128;

const isRegular = (byte: number | undefined): boolean => byte !== undefined && !WHITE.has(byte) && !DELIMITERS.has(byte);
/** The bytes [from, to) as latin-1 text, at most `MAX_TOKEN + 1` of them: a huge token is never turned into a huge string. */
const latin1 = (bytes: Uint8Array, from: number, to: number): string => {
  let text = '';
  for (let i = from; i < Math.min(to, from + MAX_TOKEN + 1); i++) text += String.fromCharCode(bytes[i]!);
  return text;
};

/** A name as written (`/O#43`) with its `#xx` escapes decoded (`/OC`). */
const decodeName = (raw: string): string => raw.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));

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
 * True when the token that follows is a command pdf.js does not know. A name, string, number or
 * delimiter is not a command; neither is the end of the data. A word is split the way the pdf.js
 * lexer splits it: it is cut as soon as it is a known command and the next byte would make it an
 * unknown one (`Qq` is `Q`); a word longer than 128 bytes is an error there, so it is unknown here.
 */
function nextIsUnknownCommand(src: Uint8Array, from: number): boolean {
  let i = from;
  while (i < src.length && WHITE.has(src[i]!)) i++;
  if (i >= src.length || !isRegular(src[i])) return false;
  const first = src[i]!;
  if ((first >= 0x30 && first <= 0x39) || first === 0x2b || first === 0x2d || first === 0x2e) return false; // a number
  let word = String.fromCharCode(first);
  let known = KNOWN_OPERATORS.has(word);
  for (let j = i + 1; j < src.length && isRegular(src[j]); j++) {
    const longer = word + String.fromCharCode(src[j]!);
    if (known && !KNOWN_OPERATORS.has(longer)) break;
    if (word.length === MAX_TOKEN) return true;
    word = longer;
    known = KNOWN_OPERATORS.has(word);
  }
  return !OPERAND_WORDS.has(word) && !known;
}

/** The index just after the next `EI` at or after `from`, or the end of the data. */
function afterNextEI(src: Uint8Array, from: number): number {
  for (let k = from; k + 1 < src.length; k++) {
    if (src[k] === 0x45 && src[k + 1] === 0x49) return k + 2;
  }
  return src.length;
}

/**
 * The end of ASCII85 inline image data starting at `from`, as pdf.js finds it: the `~>` marker
 * (whitespace may stand between the two), or a `~` followed by whitespace and `EI`. Returns the
 * index just after the `EI` that follows, or -1 when there is no marker (the default finder then
 * reads the data, as in pdf.js).
 *
 * A scan that finds no marker has looked at every byte up to the end, and a scan from a later
 * position would look at fewer of them, so it finds none either: `noMarkerFrom` keeps the smallest
 * position that was scanned in vain, and later images answer at once. Without it, many images with
 * a filter and no marker cost the whole rest of the content each.
 */
function skipAscii85Image(src: Uint8Array, from: number, noMarkerFrom: { at: number }): number {
  if (from >= noMarkerFrom.at) return -1;
  for (let k = from; k < src.length; k++) {
    if (src[k] !== TILDE) continue;
    let j = k + 1;
    while (j < src.length && (src[j] === SPACE || src[j] === TAB || src[j] === CR || src[j] === LF)) j++;
    if (src[j] === GT) return afterNextEI(src, j + 1);
    if (j > k + 1 && src[j] === 0x45 && src[j + 1] === 0x49) return j + 2;
    k = j - 1;
  }
  noMarkerFrom.at = from;
  return -1;
}

/**
 * The index just after the `EI` that ends inline image data starting at `from` (just after `ID`),
 * found as pdf.js's `findDefaultInlineStreamEnd` finds it (see the top of this file).
 */
function skipInlineImage(src: Uint8Array, from: number, ascii85: boolean, noMarkerFrom: { at: number }): number {
  if (ascii85) {
    const end = skipAscii85Image(src, from, noMarkerFrom);
    if (end >= 0) return end;
  }
  let state = 0;
  let fallback = -1;
  for (let k = from; k < src.length; k++) {
    const ch = src[k]!;
    if (state === 0) {
      state = ch === 0x45 ? 1 : 0;
    } else if (state === 1) {
      state = ch === 0x49 ? 2 : 0;
    } else if (ch === SPACE || ch === LF || ch === CR) {
      fallback = k;
      let text = true;
      for (let i = k + 1; i < Math.min(src.length, k + 1 + EI_WINDOW); i++) {
        const b = src[i]!;
        if (b === 0 && src[i + 1] !== 0) continue; // a single NUL is let through
        if (b !== LF && b !== CR && (b < SPACE || b > 0x7f)) {
          text = false;
          break;
        }
      }
      if (text && !nextIsUnknownCommand(src, k + 1)) return k;
      state = 0;
    } else {
      state = 0;
    }
  }
  return fallback >= 0 ? fallback : src.length;
}

export interface CleanedContent {
  bytes: Uint8Array;
  /** Operators that can draw or change something, other than q, Q and marked content; 0 for an empty template. */
  operators: number;
}

const FILTER_KEYS = new Set(['/F', '/Filter']);
const ASCII85_NAMES = new Set(['/A85', '/ASCII85Decode']);

/** Template page content without structure marks, with balanced `q`/`Q` and marked content. */
export function cleanTemplateContent(src: Uint8Array): CleanedContent {
  // Nothing is added before the tail, so the kept ranges fit in a buffer as long as the input.
  let out = new Uint8Array(src.length);
  let length = 0;
  let copyFrom = 0;
  /** Removes [from, to) from the output. */
  const drop = (from: number, to: number) => {
    if (from > copyFrom) {
      out.set(src.subarray(copyFrom, from), length);
      length += from - copyFrom;
    }
    copyFrom = to;
  };

  let operandStart = -1; // where the operands of the next operator begin
  // The last two operands at the top level (a dictionary or array counts as one): BDC reads the one
  // before the last, which is its tag. Nothing else about the operands is needed.
  let beforeLast = '';
  let last = '';
  let nesting = 0; // inside an array or a dictionary, a bare word is a value, not an operator
  let depth = 0; // open marked-content sequences
  const kept: number[] = []; // the depths of the open sequences that are kept (optional content)
  let open = 0; // open `q`
  let inImage = false; // between BI and ID
  let wantFilter = false; // inside the dictionary of an inline image, the next name is the filter
  let ascii85 = false; // the filter of that image is ASCII85
  const noMarkerFrom = { at: Infinity }; // see skipAscii85Image
  let operators = 0;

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
    /** What this token adds to the operands, when it is not nested. */
    let unit: string | null = null;
    if (c === 0x28) {
      i = skipString(src, i);
      unit = '(';
    } else if (c === 0x3c && src[i + 1] === 0x3c) {
      i += 2;
      nesting++;
    } else if (c === 0x3e && src[i + 1] === 0x3e) {
      i += 2;
      nesting = Math.max(0, nesting - 1);
      if (nesting === 0) unit = '<<';
    } else if (c === 0x3c) {
      const end = src.indexOf(0x3e, i);
      i = end < 0 ? src.length : end + 1;
      unit = '<';
    } else if (c === 0x5b) {
      i++;
      nesting++;
    } else if (c === 0x5d) {
      i++;
      nesting = Math.max(0, nesting - 1);
      if (nesting === 0) unit = '[';
    } else if (c === 0x2f) {
      i++;
      while (isRegular(src[i])) i++;
      const name = decodeName(latin1(src, start, i));
      unit = name;
      if (inImage) {
        // The filter of an inline image: the name after /F or /Filter, or the first one in an array.
        if (wantFilter) {
          ascii85 = ASCII85_NAMES.has(name);
          wantFilter = false;
        } else if (FILTER_KEYS.has(name)) {
          wantFilter = true;
        }
      }
    } else if (DELIMITERS.has(c)) {
      i++; // a stray ) > { }
    } else {
      while (isRegular(src[i])) i++;
      const text = latin1(src, start, i);
      if (nesting === 0 && !NUMBER.test(text) && !OPERAND_WORDS.has(text)) word = text;
      else unit = text;
    }

    if (word === null) {
      if (operandStart < 0) operandStart = start;
      if (unit !== null && nesting === 0) {
        beforeLast = last;
        last = unit;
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
      depth++;
      drop(begin, i);
    } else if (word === 'BDC') {
      // The tag is the operand before the property list, whatever else stands in front of it.
      depth++;
      if (beforeLast === '/OC') kept.push(depth);
      else drop(begin, i);
    } else if (word === 'EMC') {
      if (depth > 0 && kept.length > 0 && kept[kept.length - 1] === depth) kept.pop();
      else drop(begin, i); // closes a dropped sequence, or none at all
      if (depth > 0) depth--;
    }
    if (KNOWN_OPERATORS.has(word) && !NOT_CONTENT.has(word)) operators++;
    if (word === 'ID' && inImage) i = skipInlineImage(src, i, ascii85, noMarkerFrom);
    inImage = word === 'BI';
    if (inImage) {
      wantFilter = false;
      ascii85 = false;
    }
    operandStart = -1;
    beforeLast = '';
    last = '';
  }

  if (src.length > copyFrom) {
    out.set(src.subarray(copyFrom), length);
    length += src.length - copyFrom;
  }
  // What the template left open: close it, so nothing spills into the stamp around the form.
  const tail = kept.length * 4 + open * 2 + 1;
  if (length + tail > out.length) {
    const grown = new Uint8Array(length + tail);
    grown.set(out.subarray(0, length));
    out = grown;
  }
  for (let n = 0; n < kept.length; n++) {
    out[length++] = LF;
    out[length++] = 0x45; // EMC
    out[length++] = 0x4d;
    out[length++] = 0x43;
  }
  for (let n = 0; n < open; n++) {
    out[length++] = LF;
    out[length++] = 0x51; // Q
  }
  out[length++] = LF;
  return { bytes: out.subarray(0, length), operators };
}

/** The cleaned content alone. */
export function sanitizeTemplateContent(src: Uint8Array): Uint8Array {
  return cleanTemplateContent(src).bytes;
}
