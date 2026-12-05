// Decrypted literal strings (workaround C of TRD §5.5.4, task 8.14 follow-up). The library's decrypting
// parse stores the plaintext of a literal string of a top-level object in a string that is supposed to
// hold the escaped form, so written back it was read as PDF syntax. `unlockPdf` must return every
// string byte for byte, never let a value add syntax to the file, and leave the strings of object
// streams alone (they are already right).
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFString } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, inspectEncryption, outputProtectionFor, protectPdf, stampPdf, unlockPdf, type EncryptionInfo, type UnlockResult } from '../src/core';
import { ascii, concatBytes, objectStartOf } from './helpers/bytes';
import { ALL_PERMISSIONS, type ProtectedAlgorithm } from './helpers/fixtures';
import {
  OPEN_PASSWORD,
  PLACES,
  STREAM_DATA,
  escapeLiteral,
  makeLiteralPdf,
  readPlaces,
  readShape,
  readStreamData,
  textBytes,
  type Place,
} from './helpers/literal-fixtures';

const ALGORITHMS: ProtectedAlgorithm[] = ['RC4-40', 'RC4-128', 'AES-128', 'AES-256'];
const OBJECT_STREAMS = [false, true];
const BS = String.fromCharCode(0x5c);
const LOAD = { updateMetadata: false } as const;

interface TextCase {
  label: string;
  bytes: Uint8Array;
  /** What a reader shows for the Title; undefined when only "same as the source" can be asserted. */
  shown?: string;
}

const utf16 = (text: string): Uint8Array => PDFHexString.fromText(text).asBytes();

const TEXTS: TextCase[] = [
  { label: 'a smiley with a closing parenthesis', bytes: textBytes('Smile :)'), shown: 'Smile :)' },
  { label: 'a Windows path with backslash escapes', bytes: textBytes(`C:${BS}temp${BS}new`), shown: `C:${BS}temp${BS}new` },
  { label: 'a trailing backslash', bytes: textBytes(`ends with${BS}`), shown: `ends with${BS}` },
  { label: 'balanced parentheses', bytes: textBytes('Report (draft)'), shown: 'Report (draft)' },
  { label: 'an empty string', bytes: new Uint8Array(0), shown: '' },
  { label: 'all 256 byte values', bytes: Uint8Array.from({ length: 256 }, (_, i) => i) },
  { label: 'UTF-16 text (two CJK characters)', bytes: utf16('小山'), shown: '小山' },
  { label: 'UTF-16 text, one character whose low byte is a backslash', bytes: utf16('杜'), shown: '杜' },
  { label: 'UTF-16 text, a character whose low byte is a parenthesis', bytes: utf16('不要'), shown: '不要' },
];

function expectOk(result: UnlockResult): Uint8Array {
  expect(result.ok, `unlock failed: ${JSON.stringify(result)}`).toBe(true);
  if (!result.ok) throw new Error('unreachable');
  return result.bytes;
}

/** What a real reader shows for the strings that pdf.js exposes. */
async function readWithPdfjs(bytes: Uint8Array, password?: string): Promise<string> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const info = (await pdf.getMetadata()).info as Record<string, string | undefined>;
    const page = await pdf.getPage(1);
    const annots = (await page.getAnnotations()) as Array<{ url?: string; unsafeUrl?: string; contentsObj?: { str?: string } }>;
    return JSON.stringify({
      title: info['Title'],
      outline: ((await pdf.getOutline()) ?? []).map((o) => o.title),
      annots: annots.map((a) => [a.url, a.unsafeUrl, a.contentsObj?.str]),
    });
  } finally {
    await pdf.destroy();
  }
}

async function loadPlaces(bytes: Uint8Array): Promise<Record<Place, Uint8Array>> {
  return readPlaces(await PDFDocument.load(bytes, { ...LOAD, throwOnInvalidObject: true }));
}

function expectEveryPlace(places: Record<Place, Uint8Array>, expected: Uint8Array): void {
  for (const place of PLACES) expect(Array.from(places[place]), place).toEqual(Array.from(expected));
}

describe('decrypted literal strings come back byte for byte', () => {
  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of OBJECT_STREAMS) {
      for (const text of TEXTS) {
        it(`${algorithm} ${objectStreams ? 'with' : 'without'} object streams, ${text.label}`, async () => {
          const { bytes: source } = await makeLiteralPdf({ algorithm, objectStreams, text: text.bytes });
          // The source is a correct file: a real reader, with the password, shows the text.
          const reference = await readWithPdfjs(source, OPEN_PASSWORD);
          if (text.shown !== undefined) expect(JSON.parse(reference)).toMatchObject({ title: text.shown, outline: [text.shown] });

          const unlocked = expectOk(await unlockPdf(source, OPEN_PASSWORD));
          expectEveryPlace(await loadPlaces(unlocked), text.bytes);
          expect(readStreamData(await PDFDocument.load(unlocked, LOAD))).toBe(STREAM_DATA);
          expect(await readWithPdfjs(unlocked)).toBe(reference);
        });
      }
    }
  }
});

describe('a decrypted value can never add syntax to the unlocked file', () => {
  const INJECTION = 'en)/PageMode/UseOutlines/Injected(yes';

  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of OBJECT_STREAMS) {
      it(`${algorithm} ${objectStreams ? 'with' : 'without'} object streams: no key is added to any dictionary`, async () => {
        const benign = expectOk(await unlockPdf((await makeLiteralPdf({ algorithm, objectStreams, text: textBytes('x') })).bytes, OPEN_PASSWORD));
        const { bytes: source } = await makeLiteralPdf({ algorithm, objectStreams, text: textBytes(INJECTION) });
        const unlocked = expectOk(await unlockPdf(source, OPEN_PASSWORD));
        const doc = await PDFDocument.load(unlocked, { ...LOAD, throwOnInvalidObject: true });
        expect(readShape(doc)).toEqual(readShape(await PDFDocument.load(benign, LOAD)));
        expect(doc.catalog.has(PDFName.of('PageMode'))).toBe(false);
        expect(doc.catalog.has(PDFName.of('Injected'))).toBe(false);
        expectEveryPlace(readPlaces(doc), textBytes(INJECTION));
      });
    }
  }
});

describe('strings inside object streams are never changed (they are not decrypted one by one)', () => {
  // A literal with escapes inside an encrypted object stream: C:\temp (draft \ , written as one escape each.
  const ESCAPED = `C:${BS}${BS}temp ${BS}(draft ${BS}134`;
  const EXPECTED = `C:${BS}temp (draft ${BS}`;

  for (const algorithm of ALGORITHMS) {
    it(`${algorithm}: the escapes of the Info Title survive exactly`, async () => {
      const doc = await PDFDocument.create(LOAD);
      doc.addPage([595, 842]);
      doc.setTitle('x');
      doc.context.lookup(doc.context.trailerInfo.Info, PDFDict).set(PDFName.of('Title'), PDFString.of(ESCAPED));
      doc.encrypt({ userPassword: OPEN_PASSWORD, ownerPassword: 'o', algorithm, allowWeakCryptography: algorithm.startsWith('RC4') });
      const unlocked = expectOk(await unlockPdf(await doc.save({ useObjectStreams: true }), OPEN_PASSWORD));
      expect((await PDFDocument.load(unlocked, LOAD)).getTitle()).toBe(EXPECTED);
    });
  }
});

describe('an object number defined at top level and in an object stream: the later one wins, and is read right', () => {
  const STREAM_TEXT = textBytes(`C:${BS}temp (draft) ${BS}`);
  const TOP_TEXT = textBytes('Smile :) C:\\new');

  /**
   * The file with its Info dictionary (object number N, packed in the object stream) defined once more
   * at top level, with its own ciphertext: before the object stream, or after it.
   */
  async function build(algorithm: ProtectedAlgorithm, topLevelFirst: boolean): Promise<Uint8Array> {
    const source = await makeLiteralPdf({ algorithm, objectStreams: true, text: STREAM_TEXT });
    const cipher = source.seal(source.infoNumber, TOP_TEXT);
    const top = ascii(`${source.infoNumber} 0 obj
<< /Title (${escapeLiteral(cipher)}) >>
endobj
`);
    // Everything is parsed in file order, so the position decides. Both spots are before the last startxref.
    const at = objectStartOf(source.bytes, topLevelFirst ? '/Type /ObjStm' : '/Type /XRef');
    return concatBytes(source.bytes.slice(0, at), top, source.bytes.slice(at));
  }

  for (const algorithm of ['AES-256', 'RC4-128'] as const) {
    it(`${algorithm}: the top-level object after the stream wins and its literal is converted`, async () => {
      const input = await build(algorithm, false);
      const unlocked = expectOk(await unlockPdf(input, OPEN_PASSWORD));
      const doc = await PDFDocument.load(unlocked, LOAD);
      const title = doc.context.lookup(doc.context.trailerInfo.Info, PDFDict).get(PDFName.of('Title'));
      expect(title instanceof PDFString || title instanceof PDFHexString).toBe(true);
      expect(Array.from((title as PDFString).asBytes())).toEqual(Array.from(TOP_TEXT));
    });

    it(`${algorithm}: the stream member after the top-level object wins and is left alone`, async () => {
      const input = await build(algorithm, true);
      const unlocked = expectOk(await unlockPdf(input, OPEN_PASSWORD));
      const places = await loadPlaces(unlocked);
      expect(Array.from(places['info.Title'])).toEqual(Array.from(STREAM_TEXT));
    });
  }
});

describe('round trip: unlock, stamp, protect', () => {
  const kit = { ...DEFAULT_KIT, 'header-left': 'Stamped header' };
  const stampCtx = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };
  const SAMPLES = TEXTS.filter((t) => ['a smiley with a closing parenthesis', 'a Windows path with backslash escapes', 'all 256 byte values', 'UTF-16 text (two CJK characters)'].includes(t.label));

  for (const algorithm of ALGORITHMS) {
    for (const text of [...SAMPLES, { label: 'an injection attempt', bytes: textBytes('en)/PageMode/UseOutlines/Injected(yes') } as TextCase]) {
      it(`${algorithm}, ${text.label}: the protected copy holds the same bytes and no extra key`, async () => {
        const { bytes: source } = await makeLiteralPdf({ algorithm, objectStreams: algorithm === 'AES-128', text: text.bytes });
        const info = (await inspectEncryption(source)) as EncryptionInfo;
        const unlocked = await unlockPdf(source, OPEN_PASSWORD);
        if (!unlocked.ok || unlocked.passwordKind === 'none') throw new Error('unexpected unlock result');
        const plan = outputProtectionFor(info, OPEN_PASSWORD, unlocked.passwordKind);
        if (!plan.ok) throw new Error(plan.reason);
        const stamped = await stampPdf(unlocked.bytes, kit, {}, stampCtx);
        const out = await protectPdf(stamped.bytes, plan.protection);

        // Read the copy back through the unlock (the library's own password load has the same bug).
        const reopened = expectOk(await unlockPdf(out, OPEN_PASSWORD));
        const doc = await PDFDocument.load(reopened, { ...LOAD, throwOnInvalidObject: true });
        expectEveryPlace(readPlaces(doc), text.bytes);
        // (/Extensions is the one key a writer may add: the stamp or the AES-256 handler declare their extension level.)
        const keys = (d: PDFDocument): string[] => readShape(d).catalog!.filter((k) => k !== '/Extensions');
        expect(keys(doc)).toEqual(keys(await PDFDocument.load(unlocked.bytes, LOAD)));
        expect(doc.catalog.has(PDFName.of('Injected'))).toBe(false);
        // A real reader shows what the source showed (the stamp adds only page content).
        expect(await readWithPdfjs(out, OPEN_PASSWORD)).toBe(await readWithPdfjs(source, OPEN_PASSWORD));
      });
    }
  }
});

describe('an object that shares the number of /Encrypt but not its generation is an ordinary object', () => {
  const INJECTION = 'en)/PageMode/UseOutlines/Injected(yes';

  /** The /Encrypt dictionary is object E; this file also has an object "E 1" (a plain dictionary, or the catalog itself). */
  async function build(algorithm: ProtectedAlgorithm, asCatalog: boolean): Promise<Uint8Array> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    const ctx = doc.context;
    doc.encrypt({ userPassword: OPEN_PASSWORD, ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm, allowWeakCryptography: algorithm.startsWith('RC4') });
    const security = ctx.security;
    if (!security) throw new Error('encrypt() did not set up the security handler');
    const encryptNumber = (ctx.trailerInfo.Encrypt as PDFRef).objectNumber;
    const ref = PDFRef.of(encryptNumber, 1);
    const literal = PDFString.of(escapeLiteral(security.getEncryptFn(encryptNumber, 1)(textBytes(INJECTION))));
    if (asCatalog) {
      ctx.assign(ref, ctx.obj({ Type: 'Catalog', Pages: doc.catalog.get(PDFName.of('Pages')), Lang: literal }));
      ctx.trailerInfo.Root = ref;
    } else {
      ctx.assign(ref, ctx.obj({ Note: literal }));
      doc.catalog.set(PDFName.of('Other'), ref);
    }
    return doc.save({ useObjectStreams: false });
  }

  for (const algorithm of ['RC4-128', 'AES-256'] as const) {
    it(`${algorithm}: a plain object "E 1" keeps its keys and its text`, async () => {
      const unlocked = expectOk(await unlockPdf(await build(algorithm, false), OPEN_PASSWORD));
      const doc = await PDFDocument.load(unlocked, { ...LOAD, throwOnInvalidObject: true });
      const other = doc.context.lookup(doc.catalog.get(PDFName.of('Other')), PDFDict);
      expect(other.keys().map((k) => k.asString())).toEqual(['/Note']);
      expect(Array.from((other.get(PDFName.of('Note')) as PDFHexString).asBytes())).toEqual(Array.from(textBytes(INJECTION)));
      expect(doc.catalog.has(PDFName.of('PageMode'))).toBe(false);
    });

    it(`${algorithm}: a catalog that is "E 1" cannot gain keys`, async () => {
      const unlocked = expectOk(await unlockPdf(await build(algorithm, true), OPEN_PASSWORD));
      const doc = await PDFDocument.load(unlocked, { ...LOAD, throwOnInvalidObject: true });
      expect(doc.catalog.keys().map((k) => k.asString()).sort()).toEqual(['/Lang', '/Pages', '/Type']);
      expect(Array.from((doc.catalog.get(PDFName.of('Lang')) as PDFHexString).asBytes())).toEqual(Array.from(textBytes(INJECTION)));
    });
  }
});
