// Signed PDFs are saved as an incremental update (task 8.12, D14, TRD §5.5.5): the input bytes stay an
// exact prefix of the output, so the signed revision is intact. The signatures are fake (no certificate).
import { PDFDocument, PDFName } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, detectSignatures, preflight, stampPdf, type Kit, type StampContext } from '../src/core';
import { usesClassicXref } from '../src/core/stamp';
import { concatBytes } from './helpers/bytes';
import { makeEncryptedPdf, makePdf, makeRichPdf, A4 } from './helpers/fixtures';
import { inspect } from './helpers/inspect';
import { extractText } from './helpers/pdfjs';
import { makeLongTextPdf, signPdf } from './helpers/signatures';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);
const hasPrefix = (output: Uint8Array, input: Uint8Array) =>
  output.length > input.length && input.every((byte, i) => output[i] === byte);

const STAMP_KIT = kitWith({
  'header-left': 'Draft header',
  'footer-center': 'Page {page} of {pages}',
  watermark: true,
  'watermark-text': 'SAMPLE MARK',
});

const LAYOUTS = [
  { name: 'classic xref table', useObjectStreams: false },
  { name: 'xref stream', useObjectStreams: true },
] as const;

/** The increment (bytes after the input) as text. */
const increment = (output: Uint8Array, input: Uint8Array) => latin1(output.subarray(input.length));

describe('usesClassicXref', () => {
  it('tells a classic table from an xref stream by what startxref points at', async () => {
    const base = await makePdf([{ size: A4 }]);
    expect(usesClassicXref(await signPdf(base, { useObjectStreams: false }))).toBe(true);
    expect(usesClassicXref(await signPdf(base, { useObjectStreams: true }))).toBe(false);
  });

  it('follows the newest section of a file with an update chain', async () => {
    const base = await makePdf([{ size: A4 }]);
    expect(usesClassicXref(await signPdf(base, { useObjectStreams: false, chain: true }))).toBe(true);
    expect(usesClassicXref(await signPdf(base, { useObjectStreams: true, chain: true }))).toBe(false);
  });

  it('answers classic (the form every reader knows) for bytes without a usable startxref', () => {
    expect(usesClassicXref(new Uint8Array())).toBe(true);
    expect(usesClassicXref(new TextEncoder().encode('startxref\n99999\n%%EOF'))).toBe(true);
    expect(usesClassicXref(new TextEncoder().encode('no trailer at all'))).toBe(true);
    // An offset that points at neither a table nor an object does not decide the form either.
    expect(usesClassicXref(new TextEncoder().encode('garbage garbage\nstartxref\n3\n%%EOF'))).toBe(true);
  });

  for (const junk of [0, 2 * 1024, 100 * 1024, 200 * 1024]) {
    for (const layout of LAYOUTS) {
      it(`finds startxref behind ${junk} bytes of junk after %%EOF (${layout.name})`, async () => {
        const signed = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: layout.useObjectStreams });
        const padded = concatBytes(signed, new Uint8Array(junk).fill(0x20));
        expect(usesClassicXref(padded)).toBe(layout.useObjectStreams === false);
      });
    }
  }

  it('skips a startxref in the junk that points nowhere and uses the last valid one', async () => {
    const junk = new TextEncoder().encode(`\nstartxref\n99999999\n%%EOF\n${' '.repeat(3000)}`);
    const classic = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: false });
    expect(usesClassicXref(concatBytes(classic, junk))).toBe(true);
    const stream = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: true });
    expect(usesClassicXref(concatBytes(stream, junk))).toBe(false);
  });

  it('reads a startxref that straddles a 64 KiB chunk border', async () => {
    // Only the stream layout can catch a missed match: for a classic file the fallback is also true.
    const signed = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: true });
    const at = new TextDecoder('latin1').decode(signed).lastIndexOf('startxref');
    for (const border of [1, 2]) {
      for (const shift of [-12, -9, -4, -1]) {
        // The marker starts `shift` bytes after chunk border `border`, counted from the end.
        const junk = at - signed.length + border * 64 * 1024 - shift;
        expect(usesClassicXref(concatBytes(signed, new Uint8Array(junk).fill(0x20)))).toBe(false);
      }
    }
  });
});

describe('incremental save with junk after %%EOF', () => {
  for (const layout of LAYOUTS) {
    for (const junk of [2 * 1024, 100 * 1024]) {
      it(`keeps the ${layout.name} form with ${junk} bytes of junk`, async () => {
        const signed = await signPdf(await makeRichPdf(), { useObjectStreams: layout.useObjectStreams });
        const input = concatBytes(signed, new Uint8Array(junk).fill(0x0a));
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        expect(hasPrefix(out.bytes, input)).toBe(true);
        expect(usesClassicXref(out.bytes)).toBe(layout.useObjectStreams === false);
        const added = increment(out.bytes, input);
        expect(/^xref$/m.test(added)).toBe(layout.useObjectStreams === false);
        expect(/\/Type\s*\/XRef/.test(added)).toBe(layout.useObjectStreams === true);
      });
    }
  }
});

for (const layout of LAYOUTS) {
  for (const chain of [false, true]) {
    describe(`signed input, ${layout.name}${chain ? ', signature added as an update' : ''}`, () => {
      const make = async () => signPdf(await makeRichPdf(), { useObjectStreams: layout.useObjectStreams, chain });

      it('starts with the exact input bytes and leaves the input array alone', async () => {
        const input = await make();
        const copy = input.slice();
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        expect(input).toEqual(copy);
        expect(hasPrefix(out.bytes, input)).toBe(true);
        expect(out.warnings).toEqual([]);
      });

      it('appends a section in the same xref form as the input', async () => {
        const input = await make();
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        expect(usesClassicXref(out.bytes)).toBe(layout.useObjectStreams === false);
        const added = increment(out.bytes, input);
        expect(added).toContain(`/Prev ${/startxref\s+(\d+)/.exec(latin1(input.subarray(-64)))![1]}`);
        expect(added.trimEnd().endsWith('%%EOF')).toBe(true);
      });

      it('shows the stamp in pdf.js on every page and keeps the page count', async () => {
        const input = await make();
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        const pages = await extractText(out.bytes);
        expect(pages).toHaveLength(3);
        pages.forEach((p, i) => {
          expect(p.text).toContain('Draft header');
          expect(p.text).toContain(`Page ${i + 1} of 3`);
          expect(p.text).toContain('SAMPLE MARK');
          expect(p.text).toContain(`Body text of page ${i + 1}`);
        });
      });

      it('reloads strictly in the library', async () => {
        const out = await stampPdf(await make(), STAMP_KIT, {}, ctx);
        const back = await PDFDocument.load(out.bytes, { updateMetadata: false, throwOnInvalidObject: true });
        expect(back.getPageCount()).toBe(3);
      });

      it('keeps the signature field, its /V and /ByteRange: the increment does not touch the signature', async () => {
        const input = await make();
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        const before = detectSignatures(await PDFDocument.load(input, { updateMetadata: false }));
        const after = detectSignatures(await PDFDocument.load(out.bytes, { updateMetadata: false }));
        expect(before).toEqual({ count: 1, certified: false });
        expect(after).toEqual(before);
        // The signature dictionary is not written again (the catalog is, with its /AcroForm entry as it was),
        // so its bytes and the ranges they cover stay as signed.
        const added = increment(out.bytes, input);
        expect(added).not.toContain('/ByteRange');
        expect(added).not.toContain('/Type /Sig');
        expect(added).not.toContain('/Contents <00');
        expect(added).not.toContain('/Subtype /Widget');
      });

      it('passes the preservation checks (TESTING-GUIDE §2.2)', async () => {
        const input = await make();
        const out = await stampPdf(input, STAMP_KIT, {}, ctx);
        const a = await inspect(input);
        const b = await inspect(out.bytes);
        expect(b.pageCount).toBe(a.pageCount);
        expect(a.outline.map((o) => o.title)).toEqual(['Chapter 1', 'Section 1.1', 'Chapter 2']);
        expect(b.outline).toEqual(a.outline);
        expect(a.internalLinks.length).toBeGreaterThanOrEqual(3);
        expect(b.internalLinks).toEqual(a.internalLinks);
        expect(b.info).toEqual(a.info);
        expect(Object.keys(a.info).sort()).toEqual(
          ['Author', 'CreationDate', 'Creator', 'Keywords', 'ModDate', 'Producer', 'Subject', 'Title'],
        );
        expect(a.xmp).not.toBeNull();
        expect(b.xmp).toEqual(a.xmp);
      });

      it('shows Info through pdf.js too (the new trailer keeps /Info)', async () => {
        const out = await stampPdf(await make(), STAMP_KIT, {}, ctx);
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const pdf = await pdfjs.getDocument({ data: new Uint8Array(out.bytes), verbosity: 0 }).promise;
        const info = (await pdf.getMetadata()).info as Record<string, string>;
        expect(info.Title).toBe('Rich Fixture Title');
        expect(info.Author).toBe('Fixture Author');
        await pdf.destroy();
      });

      it('works with shrink on: the content is wrapped, links move, and the prefix still holds', async () => {
        const input = await make();
        const out = await stampPdf(input, { ...STAMP_KIT, 'shrink-content': true }, {}, ctx);
        expect(hasPrefix(out.bytes, input)).toBe(true);
        const pages = await extractText(out.bytes);
        pages.forEach((p, i) => {
          expect(p.text).toContain('Draft header');
          expect(p.text).toContain(`Body text of page ${i + 1}`);
        });
        // The body text is smaller than the 14 pt it was drawn with.
        const body = pages[0]!.items.find((t) => t.str === 'Body text of page 1')!;
        const unshrunk = (await extractText(input))[0]!.items.find((t) => t.str === 'Body text of page 1')!;
        expect(body.width).toBeLessThan(unshrunk.width);
        const a = await inspect(input);
        const b = await inspect(out.bytes);
        expect(b.internalLinks).toEqual(a.internalLinks);
        expect(b.outline).toEqual(a.outline);
        expect(b.info).toEqual(a.info);
        // Shrink moves annotations, the signature widget included, but never the signature dictionary.
        expect(increment(out.bytes, input)).not.toContain('/ByteRange');
        const strict = await PDFDocument.load(out.bytes, { updateMetadata: false, throwOnInvalidObject: true });
        expect(strict.getPageCount()).toBe(3);
        expect(detectSignatures(strict).count).toBe(1);
      });
    });
  }
}

describe('when the save is incremental', () => {
  it('also for a certified PDF', async () => {
    const input = await signPdf(await makeRichPdf(), { useObjectStreams: false, certify: true });
    const out = await stampPdf(input, STAMP_KIT, {}, ctx);
    expect(hasPrefix(out.bytes, input)).toBe(true);
    const after = detectSignatures(await PDFDocument.load(out.bytes, { updateMetadata: false }));
    expect(after).toEqual({ count: 1, certified: true });
  });

  it('is chosen from the input when options.incremental is not given', async () => {
    const signed = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: false });
    expect(hasPrefix((await stampPdf(signed, STAMP_KIT, {}, ctx)).bytes, signed)).toBe(true);
    expect(hasPrefix((await stampPdf(signed, STAMP_KIT, {}, ctx, {})).bytes, signed)).toBe(true);
  });

  it('is skipped on request: incremental false rewrites the whole file (the hook for a protected input)', async () => {
    const signed = await signPdf(await makePdf([{ size: A4 }]), { useObjectStreams: false });
    const out = await stampPdf(signed, STAMP_KIT, {}, ctx, { incremental: false });
    expect(hasPrefix(out.bytes, signed)).toBe(false);
    const back = await PDFDocument.load(out.bytes, { updateMetadata: false, throwOnInvalidObject: true });
    expect(back.getPageCount()).toBe(1);
  });

  it('is forced by incremental true, even for an unsigned input', async () => {
    const plain = await makePdf([{ size: A4 }, { size: A4 }]);
    const out = await stampPdf(plain, STAMP_KIT, {}, ctx, { incremental: true });
    expect(hasPrefix(out.bytes, plain)).toBe(true);
    expect((await extractText(out.bytes)).every((p) => p.text.includes('Draft header'))).toBe(true);
  });

  it('is not used for an unsigned input: the file is rewritten as before', async () => {
    const plain = await makeRichPdf();
    const out = await stampPdf(plain, STAMP_KIT, {}, ctx);
    expect(hasPrefix(out.bytes, plain)).toBe(false);
    const same = await stampPdf(plain, STAMP_KIT, {}, ctx, { incremental: false });
    expect(same.bytes).toEqual(out.bytes);
  });

  it('keeps an unsigned signature field out of it (an empty field is not a signature)', async () => {
    const plain = await makePdf([{ size: A4 }]);
    const doc = await PDFDocument.load(plain, { updateMetadata: false });
    const c = doc.context;
    doc.catalog.set(PDFName.of('AcroForm'), c.obj({ Fields: [c.register(c.obj({ FT: 'Sig', T: 'Empty' }))] }));
    const input = await doc.save();
    expect((await preflight(input)).signatures.count).toBe(0);
    expect(hasPrefix((await stampPdf(input, STAMP_KIT, {}, ctx)).bytes, input)).toBe(false);
  });

  it('still rejects a protected input and garbage with the readable messages', async () => {
    await expect(stampPdf(await makeEncryptedPdf(), STAMP_KIT, {}, ctx, { incremental: true })).rejects.toThrow(/encrypted/i);
    await expect(
      stampPdf(new TextEncoder().encode('nope'), STAMP_KIT, {}, ctx, { incremental: true }),
    ).rejects.toThrow(/Could not read this PDF/);
  });
});

describe('a signed 200-page file (performance, TRD §5.7)', () => {
  it('is stamped incrementally with every feature on within the 15 s budget', { timeout: 60_000 }, async () => {
    const base = await makeLongTextPdf(200);
    const input = await signPdf(base, { useObjectStreams: false });
    const kit = kitWith({
      'header-left': 'Draft header',
      'header-right': '{title}',
      'footer-center': 'Page {page} of {pages}',
      watermark: true,
      'watermark-text': 'SAMPLE MARK',
      'shrink-content': true,
    });

    // One warm-up that is not timed, as the performance tests do.
    await stampPdf(await signPdf(await makeLongTextPdf(5), { useObjectStreams: false }), kit, {}, ctx);

    const started = performance.now();
    const out = await stampPdf(input, kit, {}, ctx);
    const elapsed = performance.now() - started;
    const rewriteStarted = performance.now();
    await stampPdf(input, kit, {}, ctx, { incremental: false });
    const rewrite = performance.now() - rewriteStarted;
    console.log(
      `[perf] signed 200-page incremental stamp (shrink, watermark, header, footer): ${Math.round(elapsed)} ms ` +
        `(full rewrite of the same file: ${Math.round(rewrite)} ms); ` +
        `input ${input.length} bytes, increment ${out.bytes.length - input.length} bytes`,
    );
    expect(elapsed).toBeLessThan(15_000);

    expect(hasPrefix(out.bytes, input)).toBe(true);
    const strict = await PDFDocument.load(out.bytes, { updateMetadata: false, throwOnInvalidObject: true });
    expect(strict.getPageCount()).toBe(200);
    expect(detectSignatures(strict).count).toBe(1);
    const a = await inspect(input);
    const b = await inspect(out.bytes);
    expect(b.outline).toEqual(a.outline);
    expect(b.internalLinks).toEqual(a.internalLinks);
    expect(b.info).toEqual(a.info);
    const [first] = await extractText(out.bytes);
    expect(first!.text).toContain('Draft header');
  });
});
