// A small content stream scanner for tests: the decoded content of a page as a list of operators
// with their operands. It never interprets the content, it only reads the operator order, which is
// all that the q/Q and marked-content balance checks need.
import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream, type PDFObject } from '@cantoo/pdf-lib';

export interface Op {
  op: string;
  /** The operand tokens since the previous operator, as written (names keep their slash). */
  operands: string[];
}

const WHITE = new Set([' ', '\t', '\n', '\r', '\f', '\0']);
const DELIMITER = new Set(['(', ')', '<', '>', '[', ']', '{', '}', '/', '%']);

/** Reads a content stream (Latin-1 text) into operators. Inline image data is skipped. */
export function scanContent(text: string): Op[] {
  const ops: Op[] = [];
  let operands: string[] = [];
  let i = 0;
  const regular = (c: string | undefined) => c !== undefined && !WHITE.has(c) && !DELIMITER.has(c);
  while (i < text.length) {
    const c = text[i]!;
    if (WHITE.has(c)) {
      i++;
    } else if (c === '%') {
      while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i++;
    } else if (c === '(') {
      let depth = 0;
      const start = i;
      do {
        if (text[i] === '\\') i++;
        else if (text[i] === '(') depth++;
        else if (text[i] === ')') depth--;
        i++;
      } while (depth > 0 && i < text.length);
      operands.push(text.slice(start, i));
    } else if (c === '<' && text[i + 1] === '<') {
      operands.push('<<');
      i += 2;
    } else if (c === '>' && text[i + 1] === '>') {
      operands.push('>>');
      i += 2;
    } else if (c === '<') {
      const end = text.indexOf('>', i);
      operands.push(text.slice(i, end + 1));
      i = end + 1;
    } else if (c === '[' || c === ']') {
      operands.push(c);
      i++;
    } else if (c === '/') {
      const start = i++;
      while (regular(text[i])) i++;
      operands.push(text.slice(start, i));
    } else if (regular(c)) {
      const start = i;
      while (regular(text[i])) i++;
      const token = text.slice(start, i);
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(token) || token === 'true' || token === 'false' || token === 'null') {
        operands.push(token);
      } else {
        ops.push({ op: token, operands });
        operands = [];
        if (token === 'BI') {
          const id = text.indexOf('ID', i);
          const end = id < 0 ? -1 : text.slice(id + 3).search(/\sEI(\s|$)/);
          i = end < 0 ? text.length : id + 3 + end + 3;
          ops.push({ op: 'EI', operands: [] });
        }
      }
    } else {
      i++; // a stray delimiter
    }
  }
  return ops;
}

/** The decoded content of one page: all its content streams, joined by a newline. */
export async function pageContent(bytes: Uint8Array, pageIndex: number): Promise<string> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents: PDFObject | undefined = doc.getPages()[pageIndex]!.node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, k) => contents.lookup(k)) : [contents];
  return streams
    .map((s) => {
      if (!(s instanceof PDFRawStream)) throw new Error('page content is not a stream');
      return new TextDecoder('latin1').decode(decodePDFRawStream(s).decode());
    })
    .join('\n');
}

const PAINTING = new Set(['Tj', 'TJ', "'", '"', 'Do', 'S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'sh', 'BI']);

export interface Analysis {
  /** Lowest q depth reached; below 0 means a Q without a q. */
  minQ: number;
  /** q depth at the end of the page; 0 means balanced. */
  endQ: number;
  /** Lowest marked-content depth reached; below 0 means an EMC without a BMC or BDC. */
  minMarked: number;
  /** Marked-content depth at the end of the page; 0 means balanced. */
  endMarked: number;
  /** q depth at each `/Artifact BMC`; the stamp draws outside the shrink transform at depth 0. */
  qAtArtifact: number[];
  /** Marked-content sequences opened inside an artifact sequence; the stamp opens none. */
  nestedInArtifact: number;
  /** Painting operators inside an artifact sequence, by operator. */
  paintedInArtifact: string[];
  /** Painting operators outside every artifact sequence, by operator. */
  paintedOutside: string[];
  /** Marked-content operators outside artifact sequences, as written; the original structure. */
  structure: string[];
}

export function analyze(ops: Op[]): Analysis {
  const result: Analysis = {
    minQ: 0, endQ: 0, minMarked: 0, endMarked: 0, qAtArtifact: [], nestedInArtifact: 0,
    paintedInArtifact: [], paintedOutside: [], structure: [],
  };
  let q = 0;
  /** The open marked-content sequences, true for an artifact. */
  const open: boolean[] = [];
  let artifactDepth = 0; // how many open sequences are artifacts
  for (const { op, operands } of ops) {
    if (op === 'q') q++;
    else if (op === 'Q') q--;
    else if (op === 'BMC' || op === 'BDC') {
      const artifact = operands[0] === '/Artifact';
      if (artifact && artifactDepth === 0) result.qAtArtifact.push(q);
      if (artifactDepth > 0) result.nestedInArtifact++;
      if (artifactDepth === 0 && !artifact) result.structure.push([...operands, op].join(" "));
      open.push(artifact);
      if (artifact) artifactDepth++;
    } else if (op === 'EMC') {
      const artifact = open.pop();
      if (artifact === undefined) {
        result.minMarked = Math.min(result.minMarked, -1);
      } else if (artifact) {
        artifactDepth--;
      }
      if (artifact !== true) result.structure.push('EMC');
    } else if (PAINTING.has(op)) {
      (artifactDepth > 0 ? result.paintedInArtifact : result.paintedOutside).push(op);
    }
    result.minQ = Math.min(result.minQ, q);
  }
  result.endQ = q;
  result.endMarked = open.length;
  return result;
}
