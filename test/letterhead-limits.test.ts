// A crafted letterhead template must not be able to abort the process (IMPLEMENTATION-PLAN 9.1: a
// bad template is "skipped with a note, never a crash"). Two kinds of input did: a small file whose
// content inflates to a huge stream, and content whose shape made the cleaner keep one object per
// operand or per kept range. The cleaner now keeps a few numbers of state and one output buffer,
// and the decoded content of a template is capped.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, PDFName, StandardFonts } from '@cantoo/pdf-lib';
import { transformSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KIT, inspectLetterhead, stampPdf } from '../src/core';
import { MAX_TEMPLATE_CONTENT } from '../src/core/letterhead';
import { cleanTemplateContent } from '../src/core/template-content';
import { A4, makePdf } from './helpers/fixtures';
import { formXObjects } from './helpers/letterhead-fixtures';
import { makeRawTemplate } from './helpers/marked-content';

const ctx = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const stampWith = async (template: Uint8Array) =>
  stampPdf(await makePdf([{ size: [595.28, 841.89] }]), { ...DEFAULT_KIT, letterhead: 'assets/letterhead.pdf' }, { letterhead: template }, ctx);

const TAIL = ' BT /F1 12 Tf (x) Tj ET';

describe('the cleaner keeps no list that grows with its input', () => {
  // Each shape ran the process out of memory at a few tens of MB. A child process with a small heap
  // is the check that does not depend on timing or on how much memory the machine has: the old
  // cleaner dies in it, the new one finishes. (Typed arrays live outside the heap, so the input
  // and the output do not count against the limit.)
  const HEAP_MB = 40;
  const INPUT_MB = 6;
  let dir = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'brand-kit-clean-'));
    const source = fileURLToPath(new URL('../src/core/template-content.ts', import.meta.url));
    const compiled = transformSync(readFileSync(source, 'utf8'), { loader: 'ts', format: 'esm' }).code;
    writeFileSync(join(dir, 'clean.mjs'), compiled);
    writeFileSync(
      join(dir, 'run.mjs'),
      `import { cleanTemplateContent } from './clean.mjs';
const [shape, mb, tail] = process.argv.slice(2);
const unit = new TextEncoder().encode(shape);
const total = Math.floor((Number(mb) * 1024 * 1024) / unit.length) * unit.length;
const tailBytes = new TextEncoder().encode(tail);
const src = new Uint8Array(total + tailBytes.length);
for (let i = 0; i < total; i += unit.length) src.set(unit, i);
src.set(tailBytes, total);
const { bytes } = cleanTemplateContent(src);
console.log(JSON.stringify({ input: src.length, length: bytes.length, buffer: bytes.buffer.byteLength }));
`,
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (shape: string) => {
    const stdout = execFileSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, join(dir, 'run.mjs'), shape, String(INPUT_MB), TAIL], {
      encoding: 'utf8',
      timeout: 120_000,
    });
    return JSON.parse(stdout) as { input: number; length: number; buffer: number };
  };

  // [shape, what is left of one repetition of it]
  const shapes: Record<string, [string, number]> = {
    'a stray Q after another (every one leaves a kept range behind)': ['Q ', 1],
    'names, one operand after another (nothing ends them)': ['/a ', 3],
    'numbers, one operand after another': ['0 ', 2],
    'marked-content openers (every one is dropped)': ['BMC ', 1],
    'one token that never ends': ['a', 1],
  };
  for (const [name, [shape, left]] of Object.entries(shapes)) {
    it(`finishes in a ${HEAP_MB} MB heap: ${name}`, () => {
      const result = run(shape);
      const repetitions = Math.floor((INPUT_MB * 1024 * 1024) / shape.length);
      expect(result.length).toBe(repetitions * left + TAIL.length + 1); // the tail and the newline that ends the content
      // One buffer, as long as the input: the kept ranges are not views of the input.
      expect(result.buffer).toBeLessThanOrEqual(result.input + 1); // + the newline of the tail, when everything is kept
    });
  }

  it('writes the output into one buffer of its own, not into views of the input', () => {
    const src = new TextEncoder().encode('Q BT (x) Tj ET Q 1 0 0 1 0 0 cm');
    const { bytes } = cleanTemplateContent(src);
    expect(bytes.buffer).not.toBe(src.buffer);
    expect(bytes.byteOffset).toBe(0);
    expect(bytes.buffer.byteLength).toBeLessThanOrEqual(src.length + 1);
  });
});

describe('the decoded content of a template is capped', () => {
  const draw = '0 0 10 10 re f';
  /** Content of exactly `size` bytes that draws something. */
  const content = (size: number) => ' '.repeat(size - draw.length) + draw;

  it('is 32 MB, counting the newline that joins the streams of a page', () => {
    expect(MAX_TEMPLATE_CONTENT).toBe(32 * 1024 * 1024);
  });

  it('accepts a template right under the cap', async () => {
    const template = await makeRawTemplate({ content: () => content(MAX_TEMPLATE_CONTENT - 1) });
    expect(await inspectLetterhead(template)).toMatchObject({ pageCount: 1, error: null });
  }, 60_000);

  it('skips a template over the cap as unreadable, in inspect and in the stamp', async () => {
    const template = await makeRawTemplate({ content: () => content(MAX_TEMPLATE_CONTENT) });
    expect((await inspectLetterhead(template)).error).toBe('unreadable');
    const { warnings, bytes } = await stampWith(template);
    const notes = warnings.filter((w) => w.code === 'letterhead').map((w) => w.message);
    expect(notes).toEqual(['The letterhead was skipped because it could not be read as a PDF: assets/letterhead.pdf']);
    expect(await formXObjects(bytes)).toHaveLength(0);
  }, 60_000);

  it('counts every content stream of the page, not each one alone', async () => {
    // Two streams of half the cap each, and the newline between them, are over it.
    const half = content(MAX_TEMPLATE_CONTENT / 2);
    const doc = await PDFDocument.create({ updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage(A4);
    page.node.newFontDictionary('Raw', font.ref);
    const streams = [half, half].map((text) => doc.context.register(doc.context.flateStream(text)));
    page.node.set(PDFName.of('Contents'), doc.context.obj(streams));
    expect((await inspectLetterhead(await doc.save())).error).toBe('unreadable');
  }, 60_000);

  /** A zlib stream that is one fixed-Huffman block: a space, then `matches` copies of 258 bytes (distance 1). */
  function oneBlockBomb(matches: number): Uint8Array {
    const out: number[] = [0x78, 0x9c];
    let acc = 0;
    let used = 0;
    const bit = (value: number) => {
      acc |= value << used;
      if (++used === 8) {
        out.push(acc);
        acc = 0;
        used = 0;
      }
    };
    const code = (value: number, length: number) => {
      for (let i = length - 1; i >= 0; i--) bit((value >> i) & 1); // Huffman codes are written from the top bit
    };
    bit(1); // the last block
    bit(1); // type 01: fixed codes
    bit(0);
    code(0x30 + 0x20, 8); // the literal " "
    for (let i = 0; i < matches; i++) {
      code(0xc5, 8); // length 258
      code(0, 5); // distance 1
    }
    code(0, 7); // end of block
    if (used > 0) out.push(acc);
    out.push(0, 0, 0, 0); // checksum (the library does not read it)
    return Uint8Array.from(out);
  }

  it('stops inflating a single huge deflate block at the cap, before the memory is allocated', async () => {
    // 1.6 MB of file that wants 258 MB in one block: nothing can be stopped between blocks.
    const doc = await PDFDocument.create({ updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage(A4);
    page.node.newFontDictionary('Raw', font.ref);
    page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.stream(oneBlockBomb(1_000_000), { Filter: 'FlateDecode' })));
    const bytes = await doc.save();

    // The largest typed array that anything copied into (`ensureBuffer` grows its buffer with `set`).
    type TypedSet = (this: Uint8Array, ...args: Parameters<Uint8Array['set']>) => void;
    const proto = Object.getPrototypeOf(Uint8Array.prototype) as { set: TypedSet }; // `set` lives on %TypedArray%
    const set = proto.set;
    let largest = 0;
    proto.set = function (this: Uint8Array, ...args: Parameters<Uint8Array['set']>) {
      if (this.length > largest) largest = this.length;
      return set.apply(this, args);
    };
    let info;
    try {
      info = await inspectLetterhead(bytes);
    } finally {
      proto.set = set;
    }
    expect(info.error).toBe('unreadable');
    expect(largest).toBeLessThanOrEqual(MAX_TEMPLATE_CONTENT);
  }, 60_000);
});
