// Canary tests for the pinned @cantoo/pdf-lib (TRD §5.1 items 2 and 3, §5.7).
//
// The 0.2.0 password support depends on behaviour of the library that is not all a bug: three bugs it
// works around (encrypt() leaves strings in the clear, a decrypting load breaks the cross-reference
// stream, a decrypted literal string is not escaped) and one behaviour it relies on (a password load
// also decrypts a signature /Contents). These tests assert each is still there. If a library update
// changes one, its canary fails on purpose: remove or adjust the matching workaround (TRD §5.5.4) and
// flip the canary into a regression test before upgrading the pin.
import { deflateSync } from 'node:zlib';
import { PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFString, decodePDFRawStream } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { A4, PROTECTED_FIXTURE, makeProtectedPdf } from './helpers/fixtures';
import { OPEN_PASSWORD, makeLiteralPdf, textBytes } from './helpers/literal-fixtures';

const LOAD = { updateMetadata: false } as const;
const decoder = new TextDecoder('latin1');
const latin1 = (bytes: Uint8Array) => decoder.decode(bytes);

interface PdfjsView {
  title: string | undefined;
  author: string | undefined;
  pageCount: number;
  firstPageText: string;
  outline: string[];
  linkTargets: unknown[];
  namedDestFound: boolean;
}

/** Read a file the way a real reader does. pdf.js is the independent check on the fixtures. */
async function readWithPdfjs(bytes: Uint8Array, password?: string): Promise<PdfjsView> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const info = (await pdf.getMetadata()).info as Record<string, string | undefined>;
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    const annots = (await page.getAnnotations()) as Array<{ url?: string; dest?: unknown }>;
    const dest = await pdf.getDestination(PROTECTED_FIXTURE.namedDest).catch(() => null);
    return {
      title: info['Title'],
      author: info['Author'],
      pageCount: pdf.numPages,
      firstPageText: text,
      outline: ((await pdf.getOutline()) ?? []).map((o) => o.title),
      linkTargets: annots.map((a) => a.url ?? a.dest),
      namedDestFound: dest !== null,
    };
  } finally {
    await pdf.destroy();
  }
}

function invalidObjectCount(doc: PDFDocument): number {
  return doc.context.enumerateIndirectObjects().filter(([, obj]) => obj instanceof PDFInvalidObject).length;
}

/** The /P permission flags of a protected file. */
async function permissionFlags(bytes: Uint8Array): Promise<number> {
  const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
  const enc = raw.context.lookup(raw.context.trailerInfo.Encrypt, PDFDict);
  return enc.lookup(PDFName.of('P'), PDFNumber).asNumber();
}

/** Permission bit `n` (1-based, ISO 32000-1 Table 22) of /P. */
function bit(flags: number, n: number): boolean {
  return (flags & (1 << (n - 1))) !== 0;
}
/** Bits 3 print, 4 modify, 5 copy, 6 annotate, 9 fill forms, 10 accessibility, 11 assemble, 12 high-quality print. */
const ALL_PERMISSION_BITS = [3, 4, 5, 6, 9, 10, 11, 12];

const ALGORITHMS = ['AES-256', 'AES-128', 'RC4-128'] as const;

describe('protected fixture helper (makeProtectedPdf)', () => {
  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of [false, true]) {
      const label = `${algorithm} ${objectStreams ? 'with' : 'without'} object streams`;
      it(`${label}: a real reader gets the strings back with the user password`, async () => {
        const bytes = await makeProtectedPdf({ algorithm, objectStreams });
        expect(await readWithPdfjs(bytes, 'user-secret')).toEqual({
          title: PROTECTED_FIXTURE.title,
          author: PROTECTED_FIXTURE.author,
          pageCount: PROTECTED_FIXTURE.pageCount,
          firstPageText: PROTECTED_FIXTURE.pageText(1),
          outline: [PROTECTED_FIXTURE.outlineTitle],
          linkTargets: [PROTECTED_FIXTURE.namedDest, PROTECTED_FIXTURE.uri],
          namedDestFound: true,
        });
      });

      it(`${label}: the owner password opens it too, a wrong one does not`, async () => {
        const bytes = await makeProtectedPdf({ algorithm, objectStreams });
        expect((await readWithPdfjs(bytes, 'owner-secret')).title).toBe(PROTECTED_FIXTURE.title);
        await expect(readWithPdfjs(bytes, 'wrong')).rejects.toThrow();
        await expect(readWithPdfjs(bytes)).rejects.toThrow();
      });

      it(`${label}: no string is left in the clear`, async () => {
        const bytes = await makeProtectedPdf({ algorithm, objectStreams });
        const text = decoder.decode(bytes);
        // The Title is a hex string, so also read it back without decrypting.
        const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
        expect(raw.getTitle()).not.toBe(PROTECTED_FIXTURE.title);
        expect(text).not.toContain(PROTECTED_FIXTURE.uri);
        expect(text).toContain('/Encrypt');
        expect(text.includes('/ObjStm')).toBe(objectStreams);
      });
    }
  }

  it('without object streams the library unlocks the file strictly and keeps the Title', async () => {
    const bytes = await makeProtectedPdf({ objectStreams: false });
    const doc = await PDFDocument.load(bytes, { ...LOAD, password: 'user-secret', throwOnInvalidObject: true });
    expect(doc.getTitle()).toBe(PROTECTED_FIXTURE.title);
    expect(doc.getPageCount()).toBe(PROTECTED_FIXTURE.pageCount);
  });

  it('the catalog /Lang, which is never in an object stream, is encrypted by the string pass and round-trips', async () => {
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of [false, true]) {
        const bytes = await makeProtectedPdf({ algorithm, objectStreams });
        // Not decrypted: the value is a hex string whose bytes are not the plain text.
        const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
        const rawLang = raw.catalog.lookupMaybe(PDFName.of('Lang'), PDFHexString);
        expect(rawLang, `${algorithm} objectStreams=${String(objectStreams)}: /Lang is an encrypted hex string`).toBeDefined();
        expect(decoder.decode(rawLang?.asBytes())).not.toBe(PROTECTED_FIXTURE.language);
        // Decrypted by the library.
        const unlocked = await PDFDocument.load(bytes, { ...LOAD, password: 'user-secret' });
        expect(unlocked.catalog.lookup(PDFName.of('Lang'), PDFHexString).decodeText()).toBe(PROTECTED_FIXTURE.language);
      }
    }
  });

  it('a file whose permissions are not set explicitly allows everything', async () => {
    const flags = await permissionFlags(await makeProtectedPdf());
    for (const n of ALL_PERMISSION_BITS) expect(bit(flags, n), `bit ${n} set`).toBe(true);
  });

  it('owner-only file (empty user password) opens without a password and keeps its permissions', async () => {
    const bytes = await makeProtectedPdf({ userPassword: '', permissions: { modifying: false, copying: false } });
    expect((await readWithPdfjs(bytes)).title).toBe(PROTECTED_FIXTURE.title);
    const doc = await PDFDocument.load(bytes, { ...LOAD, password: '' });
    expect(doc.getPageCount()).toBe(PROTECTED_FIXTURE.pageCount);
    const flags = await permissionFlags(bytes);
    expect(bit(flags, 4), 'modify denied').toBe(false);
    expect(bit(flags, 5), 'copy denied').toBe(false);
    for (const n of [3, 6, 9, 10, 11, 12]) expect(bit(flags, n), `bit ${n} set`).toBe(true);
  });

  it('printing denied clears bits 3 and 12 and nothing else', async () => {
    const bytes = await makeProtectedPdf({ permissions: { printing: false } });
    const flags = await permissionFlags(bytes);
    expect(bit(flags, 3), 'bit 3 (print) clear').toBe(false);
    expect(bit(flags, 12), 'bit 12 (high-quality print) clear').toBe(false);
    for (const n of [4, 5, 6, 9, 10, 11]) expect(bit(flags, n), `bit ${n} set`).toBe(true);
    expect((await readWithPdfjs(bytes, 'user-secret')).title).toBe(PROTECTED_FIXTURE.title);
  });

  it('modify denied clears bit 4 and nothing else', async () => {
    const bytes = await makeProtectedPdf({ permissions: { modifying: false } });
    const flags = await permissionFlags(bytes);
    expect(bit(flags, 4), 'bit 4 (modify) clear').toBe(false);
    for (const n of [3, 5, 6, 9, 10, 11, 12]) expect(bit(flags, n), `bit ${n} set`).toBe(true);
    expect((await readWithPdfjs(bytes, 'user-secret')).title).toBe(PROTECTED_FIXTURE.title);
  });
});

describe('library canary 1: encrypt() then save() does not encrypt strings (TRD §5.1 item 3)', () => {
  const TITLE = 'Canary Title In The Clear';

  async function saveWithLibraryEncryption(): Promise<Uint8Array> {
    const doc = await PDFDocument.create(LOAD);
    doc.addPage(A4);
    doc.setTitle(TITLE);
    doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret' });
    return doc.save({ useObjectStreams: false });
  }

  it('leaves the Info Title unencrypted (the bug is present)', async () => {
    const bytes = await saveWithLibraryEncryption();
    // If this fails, the library now encrypts strings: workaround B in protectPdf would encrypt twice.
    // Remove its string pass (TRD §5.5.4) and keep the round-trip tests.
    const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
    expect(raw.getTitle()).toBe(TITLE);
  });

  it('a real reader therefore sees a garbled Title (the bug is observable)', async () => {
    const bytes = await saveWithLibraryEncryption();
    const view = await readWithPdfjs(bytes, 'user-secret');
    expect(view.title).not.toBe(TITLE);
  });
});

describe('library canary 2: unlocking a file with a cross-reference stream loses /Info (TRD §5.1 item 2)', () => {
  it('drops the trailer /Info of a correctly encrypted AES-256 file with object streams (the bug is present)', async () => {
    const bytes = await makeProtectedPdf({ algorithm: 'AES-256', objectStreams: true });

    // The file is fine: it has an /Info entry and a real reader finds the Title.
    const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
    expect(raw.context.trailerInfo.Info).toBeDefined();
    expect((await readWithPdfjs(bytes, 'user-secret')).title).toBe(PROTECTED_FIXTURE.title);

    // If one of these fails, the library fixed the bug: remove workaround A in unlockPdf (TRD §5.5.4).
    const unlocked = await PDFDocument.load(bytes, { ...LOAD, password: 'user-secret' });
    expect(unlocked.context.trailerInfo.Info).toBeUndefined();
    expect(unlocked.getTitle()).toBeUndefined();
    expect(unlocked.getAuthor()).toBeUndefined();
    expect(invalidObjectCount(unlocked)).toBeGreaterThan(0);
    expect(unlocked.getPageCount()).toBe(PROTECTED_FIXTURE.pageCount);
  });

  it('fails strict loading of the same file (the bug is present)', async () => {
    const bytes = await makeProtectedPdf({ algorithm: 'AES-256', objectStreams: true });
    await expect(PDFDocument.load(bytes, { ...LOAD, password: 'user-secret', throwOnInvalidObject: true })).rejects.toThrow();
  });

  it('control: the same document without object streams keeps its Title when unlocked', async () => {
    const bytes = await makeProtectedPdf({ algorithm: 'AES-256', objectStreams: false });
    const unlocked = await PDFDocument.load(bytes, { ...LOAD, password: 'user-secret' });
    expect(unlocked.getTitle()).toBe(PROTECTED_FIXTURE.title);
    expect(invalidObjectCount(unlocked)).toBe(0);
  });
});

describe('library canary 3: a password load decrypts a signature /Contents too (task 8.14, owner decision)', () => {
  const CONTENTS = '5a'.repeat(48);

  it('returns different bytes for a /Contents the file never encrypted, so protectPdf seals it like every other string', async () => {
    const doc = await PDFDocument.create(LOAD);
    doc.addPage(A4);
    const ctx = doc.context;
    const sig = ctx.register(ctx.obj({ Type: 'Sig', Filter: 'Sample.Handler', ByteRange: [0, 100, 200, 300], Contents: PDFHexString.of(CONTENTS) }));
    doc.catalog.set(PDFName.of('MarkerSig'), sig);
    doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret' });
    const bytes = await doc.save({ useObjectStreams: false });

    const contentsOf = (d: PDFDocument): string => {
      const value = d.context.lookup(sig, PDFDict).get(PDFName.of('Contents'));
      if (!(value instanceof PDFHexString)) throw new Error('/Contents is not a hex string');
      return Array.from(value.asBytes(), (b) => b.toString(16).padStart(2, '0')).join('');
    };
    const raw = await PDFDocument.load(bytes, { ...LOAD, ignoreEncryption: true });
    expect(contentsOf(raw)).toBe(CONTENTS);
    // If this fails, the library now leaves a signature /Contents alone on a password load: the
    // "encrypt everything" rule still holds, but re-check the round-trip tests for signed files.
    const unlocked = await PDFDocument.load(bytes, { ...LOAD, password: 'user-secret' });
    expect(contentsOf(unlocked)).not.toBe(CONTENTS);
  });
});

describe('library canary 4: a decrypted literal string keeps its raw bytes where the escaped form belongs (workaround C)', () => {
  const BACKSLASH = String.fromCharCode(0x5c);
  const TEXT = `C:${BACKSLASH}t`; // the three characters C : backslash, then t

  it('asString() of a decrypted literal is the plain text, so asBytes() reads the backslash as an escape (the bug is present)', async () => {
    const { bytes } = await makeLiteralPdf({ algorithm: 'AES-256', objectStreams: false, text: textBytes(TEXT) });
    // The file is fine: a real reader, with the password, shows the text.
    expect((await readWithPdfjs(bytes, OPEN_PASSWORD)).title).toBe(TEXT);

    // If one of these fails, the library now escapes what it decrypts: remove workaround C
    // (`repairDecryptedLiterals` in unlockPdf, TRD §5.5.4) and keep test/encryption-literals.test.ts.
    const doc = await PDFDocument.load(bytes, { ...LOAD, password: OPEN_PASSWORD });
    const title = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict).get(PDFName.of('Title'));
    if (!(title instanceof PDFString)) throw new Error('the decrypted Title is not a literal string');
    expect(title.asString()).toBe(TEXT);
    // The parser reads backslash-t as a TAB: the 't' is gone and a control character took its place.
    expect(Array.from(title.asBytes())).toEqual([0x43, 0x3a, 0x09]);
  });
});

describe('library canary 5: every decoder of a filter chain gets its output buffer through ensureBuffer (the template content cap)', () => {
  // `decodeWithin` in src/core/letterhead.ts limits what a template page may inflate to by replacing
  // `ensureBuffer` on each decoder of a chain. This pins what it relies on: a decoder per filter, each
  // with an `ensureBuffer` that the decoding really calls (an instance property wins over the class's),
  // linked by `.stream` down to a plain stream that has none. If one of these fails, the cap no longer
  // limits that filter: change `decodeWithin` before upgrading the pin (it already refuses a chain
  // that it cannot limit, so a template would be skipped, not unbounded).
  interface Stage {
    ensureBuffer?: unknown;
    stream?: Stage;
    decode(): Uint8Array;
  }
  const bytesOf = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const HELLO = 'Hello';
  // One valid encoding of "Hello" for each filter (the LZW one is the example of the PDF standard).
  const cases: Array<[string, Uint8Array, string]> = [
    ['FlateDecode', Uint8Array.from(deflateSync(Buffer.from(HELLO))), HELLO],
    ['LZWDecode', Uint8Array.from([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]), '-----A---B'],
    ['ASCII85Decode', bytesOf('87cURDZ~>'), HELLO],
    ['ASCIIHexDecode', bytesOf('48656c6c6f>'), HELLO],
    ['RunLengthDecode', Uint8Array.from([4, 0x48, 0x65, 0x6c, 0x6c, 0x6f, 128]), HELLO],
  ];

  const rawStream = async (filter: string | string[], contents: Uint8Array) => {
    const doc = await PDFDocument.create(LOAD);
    const stream = doc.context.stream(contents, { Filter: filter });
    return stream;
  };

  for (const [filter, contents, text] of cases) {
    it(`${filter}: one decoder with an ensureBuffer that the decoding calls, reading from a stream that has none`, async () => {
      const decoder = decodePDFRawStream(await rawStream(filter, contents)) as unknown as Stage;
      expect(typeof decoder.ensureBuffer).toBe('function');
      expect(decoder.stream).toBeDefined();
      expect(typeof decoder.stream!.ensureBuffer).toBe('undefined');
      let calls = 0;
      const grant = (decoder.ensureBuffer as (n: number) => Uint8Array).bind(decoder);
      decoder.ensureBuffer = (n: number) => {
        calls++;
        return grant(n);
      };
      expect(latin1(decoder.decode())).toBe(text);
      expect(calls).toBeGreaterThan(0);
    });
  }

  it('a chain is a linked list of decoders, the last filter outermost, down to a stream without ensureBuffer', async () => {
    const deflated = Uint8Array.from(deflateSync(Buffer.from('87cURDZ~>')));
    const outer = decodePDFRawStream(await rawStream(['FlateDecode', 'ASCII85Decode'], deflated)) as unknown as Stage;
    const names: string[] = [];
    for (let step: Stage | undefined = outer; step !== undefined && typeof step.ensureBuffer === 'function'; step = step.stream) {
      names.push((step as { constructor: { name: string } }).constructor.name);
    }
    expect(names).toEqual(['Ascii85Stream', 'FlateStream']);
    expect(latin1(outer.decode())).toBe(HELLO);
  });
});
