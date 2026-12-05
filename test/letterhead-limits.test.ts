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
import { deflateSync } from 'node:zlib';
import { PDFDocument, PDFName, StandardFonts, decodePDFRawStream } from '@cantoo/pdf-lib';
import { transformSync } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_KIT, inspectLetterhead, stampPdf } from '../src/core';
import { MAX_TEMPLATE_CONTENT, decodeWithin } from '../src/core/letterhead';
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
const [shape, mb, tail, prefix = ''] = process.argv.slice(2);
const unit = new TextEncoder().encode(shape);
const total = Math.floor((Number(mb) * 1024 * 1024) / unit.length) * unit.length;
const tailBytes = new TextEncoder().encode(tail);
const prefixBytes = new TextEncoder().encode(prefix);
const src = new Uint8Array(prefixBytes.length + total + tailBytes.length);
src.set(prefixBytes, 0);
for (let i = 0; i < total; i += unit.length) src.set(unit, prefixBytes.length + i);
src.set(tailBytes, prefixBytes.length + total);
const { bytes } = cleanTemplateContent(src);
console.log(JSON.stringify({ input: src.length, length: bytes.length, buffer: bytes.buffer.byteLength }));
`,
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (shape: string, prefix = '') => {
    const stdout = execFileSync(process.execPath, [`--max-old-space-size=${HEAP_MB}`, join(dir, 'run.mjs'), shape, String(INPUT_MB), TAIL, prefix], {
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

  it(`finishes in a ${HEAP_MB} MB heap: a word of 6 MB right after an EI (pdf.js refuses a command over 128 bytes)`, () => {
    // The first EI is a candidate end of the image; what follows it is read as a command, and it is
    // cut at 128 bytes. Read to its end it would be a string of 6 million pieces.
    const prefix = 'BI /W 1 /H 1 ID x EI ';
    const result = run('a', prefix);
    expect(result.length).toBe(prefix.length + INPUT_MB * 1024 * 1024 + TAIL.length + 1);
  });

  it('writes the output into one buffer of its own, not into views of the input', () => {
    const src = new TextEncoder().encode('Q BT (x) Tj ET Q 1 0 0 1 0 0 cm');
    const { bytes } = cleanTemplateContent(src);
    expect(bytes.buffer).not.toBe(src.buffer);
    expect(bytes.byteOffset).toBe(0);
    expect(bytes.buffer.byteLength).toBeLessThanOrEqual(src.length + 1);
  });
});

describe('the cleaner reads its input once', () => {
  it('cleans many ASCII85 images that have no ~> in time proportional to the input', () => {
    // Each such image looks for its marker to the end of the content, finds none and goes on with the
    // default search; with nothing remembered, N images cost N times the rest of the content.
    const image = 'q BI /W 1 /H 1 /CS /G /BPC 8 /F /A85 ID abc\nEI Q\n';
    const src = new TextEncoder().encode(image.repeat(Math.floor(1_000_000 / image.length)));
    const started = performance.now();
    const { bytes } = cleanTemplateContent(src);
    const elapsed = performance.now() - started;
    expect(bytes.length).toBe(src.length + 1); // nothing is dropped; the newline ends the content
    // Linear: about 20 ms. Quadratic: more than 10 s. The bound is generous on purpose.
    expect(elapsed).toBeLessThan(3000);
  }, 120_000);
});

describe('the decoded content of a template is capped', () => {
  const draw = '0 0 10 10 re f';
  /** Content of exactly `size` bytes that draws something. */
  const content = (size: number) => ' '.repeat(size - draw.length) + draw;
  const encode = (text: string) => new TextEncoder().encode(text);
  /** What one content stream costs on top of its bytes (CONTENT_STREAM_COST in letterhead.ts). */
  const STREAM_COST = 1024;

  /** A template whose page content is `contents` as it is, with the given filter or filter chain. */
  async function templateWith(filter: string | string[] | null, contents: Uint8Array, extra: { entries?: number } = {}): Promise<Uint8Array> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage(A4);
    page.node.newFontDictionary('Raw', font.ref);
    const ref = doc.context.register(doc.context.stream(contents, filter === null ? {} : { Filter: filter }));
    page.node.set(PDFName.of('Contents'), extra.entries === undefined ? ref : doc.context.obj(Array.from({ length: extra.entries }, () => ref)));
    return doc.save();
  }

  /** The content as run-length data (literal runs only), which decodes to about as many bytes as it has. */
  function runLength(data: Uint8Array): Uint8Array {
    const out = new Uint8Array(data.length + Math.ceil(data.length / 128) + 1);
    let at = 0;
    for (let i = 0; i < data.length; i += 128) {
      const n = Math.min(128, data.length - i);
      out[at++] = n - 1;
      out.set(data.subarray(i, i + n), at);
      at += n;
    }
    out[at++] = 128;
    return out.subarray(0, at);
  }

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

  /** Runs `work` and returns what it returned with the length of the largest typed array that anything copied into. */
  async function largestCopy<T>(work: () => Promise<T>): Promise<{ value: T; largest: number }> {
    // `set` lives on %TypedArray%; a decoder grows its buffer with it (`ensureBuffer`).
    type TypedSet = (this: Uint8Array, ...args: Parameters<Uint8Array['set']>) => void;
    const proto = Object.getPrototypeOf(Uint8Array.prototype) as { set: TypedSet };
    const set = proto.set;
    let largest = 0;
    proto.set = function (this: Uint8Array, ...args: Parameters<Uint8Array['set']>) {
      if (this.length > largest) largest = this.length;
      return set.apply(this, args);
    };
    try {
      return { value: await work(), largest };
    } finally {
      proto.set = set;
    }
  }

  it('is 32 MB, and each content stream costs 1 KB on top of its bytes', async () => {
    expect(MAX_TEMPLATE_CONTENT).toBe(32 * 1024 * 1024);
    const atCap = await makeRawTemplate({ content: () => content(MAX_TEMPLATE_CONTENT - STREAM_COST) });
    expect(await inspectLetterhead(atCap)).toMatchObject({ pageCount: 1, error: null });
    const overCap = await makeRawTemplate({ content: () => content(MAX_TEMPLATE_CONTENT - STREAM_COST + 1) });
    expect((await inspectLetterhead(overCap)).error).toBe('unreadable');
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
    // Two streams of half the cap each are over it.
    const half = content(MAX_TEMPLATE_CONTENT / 2);
    const doc = await PDFDocument.create({ updateMetadata: false });
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage(A4);
    page.node.newFontDictionary('Raw', font.ref);
    const streams = [half, half].map((text) => doc.context.register(doc.context.flateStream(text)));
    page.node.set(PDFName.of('Contents'), doc.context.obj(streams));
    expect((await inspectLetterhead(await doc.save())).error).toBe('unreadable');
  }, 60_000);

  it('stops inflating a single huge deflate block at the cap, before the memory is allocated', async () => {
    // 1.6 MB of file that wants 258 MB in one block: nothing can be stopped between blocks.
    const bytes = await templateWith('FlateDecode', oneBlockBomb(1_000_000));
    const { value, largest } = await largestCopy(() => inspectLetterhead(bytes));
    expect(value.error).toBe('unreadable');
    expect(largest).toBeLessThanOrEqual(MAX_TEMPLATE_CONTENT);
  }, 60_000);

  describe('a chain of filters', () => {
    it('shares one budget: two stages that are each under the cap and together over it are refused', async () => {
      // 20 MB of content as run-length data, deflated: the Flate stage gives 20 MB, the RunLength stage 20 MB.
      const data = encode(content(20 * 1024 * 1024));
      const chain = await templateWith(['FlateDecode', 'RunLengthDecode'], Uint8Array.from(deflateSync(runLength(data))));
      expect((await inspectLetterhead(chain)).error).toBe('unreadable');
      // The same content in one stage is well under the cap.
      const single = await templateWith('FlateDecode', Uint8Array.from(deflateSync(data)));
      expect(await inspectLetterhead(single)).toMatchObject({ error: null });
    }, 60_000);

    it('limits a stage that is not the last: the bomb sits in the inner stage', async () => {
      // Flate is applied first, so ASCIIHex reads from it. Wrapping only the outermost decoder lets the
      // inner one inflate the whole block (268 MB of buffer) before anything is refused.
      const bytes = await templateWith(['FlateDecode', 'ASCIIHexDecode'], oneBlockBomb(1_000_000));
      const { value, largest } = await largestCopy(() => inspectLetterhead(bytes));
      expect(value.error).toBe('unreadable');
      expect(largest).toBeLessThanOrEqual(MAX_TEMPLATE_CONTENT);
    }, 60_000);

    it('reads a chain of 4 filters and refuses one of 5, even when it decodes', async () => {
      const data = encode(draw);
      const nest = (times: number) => {
        let packed: Uint8Array = data;
        for (let i = 0; i < times; i++) packed = Uint8Array.from(deflateSync(packed));
        return packed;
      };
      const four = await templateWith(Array<string>(4).fill('FlateDecode'), nest(4));
      expect(await inspectLetterhead(four)).toMatchObject({ error: null });
      const five = await templateWith(Array<string>(5).fill('FlateDecode'), nest(5));
      expect((await inspectLetterhead(five)).error).toBe('unreadable');
    });

    it('fails closed: a decoder that cannot be limited makes the stream unreadable, not unbounded', async () => {
      const doc = await PDFDocument.create({ updateMetadata: false });
      const raw = doc.context.stream(Uint8Array.from(deflateSync(encode(draw))), { Filter: 'FlateDecode' });
      // The decoders are built with the library's own `ensureBuffer`, on their common base class.
      const base = Object.getPrototypeOf(Object.getPrototypeOf(decodePDFRawStream(raw))) as { ensureBuffer: unknown };
      const original = Object.getOwnPropertyDescriptor(base, 'ensureBuffer')!;
      expect(decodeWithin(raw, 1024)).toHaveLength(draw.length);
      Object.defineProperty(base, 'ensureBuffer', { ...original, value: undefined });
      try {
        expect(() => decodeWithin(raw, 1024)).toThrow('could not be limited');
      } finally {
        Object.defineProperty(base, 'ensureBuffer', original);
      }
      expect(decodeWithin(raw, 1024)).toHaveLength(draw.length);
    });
  });

  describe('many content streams', () => {
    it('refuses a page that lists more than 32768 of them, even when each is one byte', async () => {
      const template = await templateWith(null, encode(' '), { entries: 40_000 });
      expect((await inspectLetterhead(template)).error).toBe('unreadable');
    }, 60_000);

    it('reads a page that lists a few of them', async () => {
      const template = await templateWith(null, encode(draw), { entries: 3 });
      expect(await inspectLetterhead(template)).toMatchObject({ pageCount: 1, error: null });
    });
  });
});
