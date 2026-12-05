// Encryption core: inspect and unlock (TRD §5.5.4, TESTING-GUIDE §3.2, task 8.13).
import { readFileSync } from 'node:fs';
import { inspect } from 'node:util';
import { fileURLToPath } from 'node:url';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  inspectEncryption,
  preflight,
  stampPdf,
  unlockPdf,
  unsupportedEncryptionInfo,
  DEFAULT_KIT,
  UNREADABLE_PDF_MESSAGE,
  type EncryptionInfo,
  type UnlockResult,
} from '../src/core';
import { isCutAfterLastTrailer } from '../src/core/encryption';
import {
  BODY,
  DECOY_TEXT,
  XMP_TITLE,
  makeDecoyCatalogPdf,
  makeEncryptMetadataFalsePdf,
  makeIndirectCryptFilterPdf,
  makeSplitEmbeddedFilePdf,
  makeSplitFilterPdf,
} from './helpers/encryption-fixtures';
import { ascii, concatBytes, includesBytes, indexOfBytes, lastIndexOfBytes, objectEndFrom, objectNumberStart, objectStartOf, patchBytes } from './helpers/bytes';
import { extractText } from './helpers/pdfjs';
import {
  PROTECTED_FIXTURE,
  makeCustomHandlerPdf,
  makeEncryptedPdf,
  makeProtectedPdf,
  makeRichPdf,
  makeTitledPdf,
  type ProtectedAlgorithm,
  type ProtectedPdfOptions,
} from './helpers/fixtures';

const ALGORITHMS: ProtectedAlgorithm[] = ['AES-256', 'AES-128', 'RC4-128', 'RC4-40'];
const OBJECT_STREAMS = [false, true];

/** A password that cannot appear in a fixture by accident. */
const SECRET = 'Sentinel-Pw-7Q2x!';

function label(algorithm: ProtectedAlgorithm, objectStreams: boolean): string {
  return `${algorithm} ${objectStreams ? 'with' : 'without'} object streams`;
}

function expectUnlocked(result: UnlockResult): Uint8Array {
  expect(result.ok, `unlock failed: ${JSON.stringify(result)}`).toBe(true);
  if (!result.ok) throw new Error('unreachable');
  return result.bytes;
}

function expectFailure(result: UnlockResult, reason: string): void {
  expect(result).toEqual({ ok: false, reason });
}

/** The two /ID strings of a file, as hex, read without any decryption. */
async function fileId(bytes: Uint8Array): Promise<string[]> {
  const raw = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true });
  const id = raw.context.lookup(raw.context.trailerInfo.ID, PDFArray);
  return id.asArray().map((s) => {
    if (!(s instanceof PDFHexString || s instanceof PDFString)) throw new Error('unexpected /ID entry');
    return Array.from(s.asBytes(), (b) => b.toString(16).padStart(2, '0')).join('');
  });
}

interface PdfjsView {
  title: string | undefined;
  author: string | undefined;
  pageCount: number;
  firstPageText: string;
  outline: string[];
  linkTargets: unknown[];
  namedDestFound: boolean;
}

/** The independent check: a real reader, with no password (the unlocked file must not need one). */
async function readWithPdfjs(bytes: Uint8Array): Promise<PdfjsView> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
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

const EXPECTED_VIEW: PdfjsView = {
  title: PROTECTED_FIXTURE.title,
  author: PROTECTED_FIXTURE.author,
  pageCount: PROTECTED_FIXTURE.pageCount,
  firstPageText: PROTECTED_FIXTURE.pageText(1),
  outline: [PROTECTED_FIXTURE.outlineTitle],
  linkTargets: [PROTECTED_FIXTURE.namedDest, PROTECTED_FIXTURE.uri],
  namedDestFound: true,
};

const ALL_ALLOWED = {
  print: 'high',
  modify: true,
  copy: true,
  annotate: true,
  fillForms: true,
  accessibility: true,
  assemble: true,
} as const;

describe('inspectEncryption', () => {
  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of OBJECT_STREAMS) {
      it(`${label(algorithm, objectStreams)}: supported, needs a password, nothing restricted`, async () => {
        const info = await inspectEncryption(await makeProtectedPdf({ algorithm, objectStreams }));
        expect(info).toEqual({ supported: true, needsPassword: true, permissions: ALL_ALLOWED, restricted: false });
      });
    }
  }

  it('returns null for a file that is not encrypted, and for garbage', async () => {
    expect(await inspectEncryption(await makeTitledPdf('Plain'))).toBeNull();
    expect(await inspectEncryption(new Uint8Array(0))).toBeNull();
    expect(await inspectEncryption(new TextEncoder().encode('not a pdf at all'))).toBeNull();
  });

  it('owner-only file (empty user password): supported, no password needed', async () => {
    for (const algorithm of ALGORITHMS) {
      const info = await inspectEncryption(await makeProtectedPdf({ algorithm, userPassword: '' }));
      expect(info, algorithm).toMatchObject({ supported: true, needsPassword: false, restricted: false });
    }
  });

  it('owner-only file with restrictions: no password needed, restricted', async () => {
    const bytes = await makeProtectedPdf({ userPassword: '', permissions: { modifying: false, copying: false } });
    expect(await inspectEncryption(bytes)).toEqual({
      supported: true,
      needsPassword: false,
      permissions: { ...ALL_ALLOWED, modify: false, copy: false },
      restricted: true,
    });
  });

  it('reads each permission bit on its own', async () => {
    const cases: Array<[ProtectedPdfOptions['permissions'], Partial<EncryptionInfo['permissions']>]> = [
      [{ modifying: false }, { modify: false }],
      [{ copying: false }, { copy: false }],
      [{ annotating: false }, { annotate: false }],
      [{ fillingForms: false }, { fillForms: false }],
      [{ contentAccessibility: false }, { accessibility: false }],
      [{ documentAssembly: false }, { assemble: false }],
      [{ printing: false }, { print: 'none' }],
      [{ printing: 'lowResolution' }, { print: 'low' }],
    ];
    for (const [permissions, expected] of cases) {
      for (const algorithm of ['AES-256', 'AES-128', 'RC4-128'] as const) {
        const info = await inspectEncryption(await makeProtectedPdf({ algorithm, permissions }));
        expect(info?.permissions, `${algorithm} ${JSON.stringify(permissions)}`).toEqual({ ...ALL_ALLOWED, ...expected });
        expect(info?.restricted).toBe(true);
      }
    }
  });

  it('revision 2 (RC4-40) has no bits 9 to 12: form filling, accessibility and assembly follow bits 6, 5 and 4', async () => {
    expect((await inspectEncryption(await makeProtectedPdf({ algorithm: 'RC4-40' })))?.permissions).toEqual(ALL_ALLOWED);
    const info = await inspectEncryption(await makeProtectedPdf({ algorithm: 'RC4-40', permissions: { modifying: false, copying: false } }));
    expect(info?.permissions).toEqual({ ...ALL_ALLOWED, modify: false, copy: false, accessibility: false, assemble: false });
  });

  it('the default library encryption (everything denied) is restricted', async () => {
    const info = await inspectEncryption(await makeEncryptedPdf());
    expect(info).toMatchObject({ supported: true, needsPassword: true, restricted: true });
    expect(info?.permissions.modify).toBe(false);
  });

  it('reports a non-Standard security handler as unsupported', async () => {
    const info = await inspectEncryption(await makeCustomHandlerPdf());
    expect(info).toMatchObject({ supported: false, restricted: true });
    expect(info?.permissions).toEqual(unsupportedEncryptionInfo().permissions);
  });

  it('reports an unknown crypt filter method as unsupported', async () => {
    const bytes = await makeProtectedPdf({ algorithm: 'AES-128' });
    // Rewrite /AESV2 to a method no reader knows, keeping every offset (same length).
    const patched = patchBytes(bytes, '/AESV2', '/AESV9');
    expect(await inspectEncryption(patched)).toMatchObject({ supported: false });
    expectFailure(await unlockPdf(patched, 'user-secret'), 'unsupported');
  });

  it('does not modify its input', async () => {
    const bytes = await makeProtectedPdf({ objectStreams: true });
    const copy = bytes.slice();
    await inspectEncryption(bytes);
    expect(bytes).toEqual(copy);
  });
});

describe('unlockPdf: success', () => {
  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of OBJECT_STREAMS) {
      for (const [who, password] of [['user', 'user-secret'], ['owner', 'owner-secret']] as const) {
        it(`${label(algorithm, objectStreams)}, ${who} password: unlocked file keeps its metadata, outline, links and /ID`, async () => {
          const input = await makeProtectedPdf({ algorithm, objectStreams });
          const bytes = expectUnlocked(await unlockPdf(input, password));

          // Strict reload with no password: what stampPdf will do next.
          const strict = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
          expect(strict.getTitle()).toBe(PROTECTED_FIXTURE.title);
          expect(strict.getAuthor()).toBe(PROTECTED_FIXTURE.author);
          expect(strict.getPageCount()).toBe(PROTECTED_FIXTURE.pageCount);

          // The independent reader, with no password: Title, bookmark titles, link URIs, named destination.
          expect(await readWithPdfjs(bytes)).toEqual(EXPECTED_VIEW);

          // The file is plain: no /Encrypt, and the same /ID as the original.
          expect(includesBytes(bytes, '/Encrypt')).toBe(false);
          expect(await inspectEncryption(bytes)).toBeNull();
          expect(await fileId(bytes)).toEqual(await fileId(input));
        });
      }
    }
  }

  it('an owner-only file unlocks with the empty password and keeps its restrictions out of the output', async () => {
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of OBJECT_STREAMS) {
        const input = await makeProtectedPdf({ algorithm, objectStreams, userPassword: '', permissions: { modifying: false } });
        const bytes = expectUnlocked(await unlockPdf(input, ''));
        expect(await readWithPdfjs(bytes), label(algorithm, objectStreams)).toEqual(EXPECTED_VIEW);
        expect(await fileId(bytes)).toEqual(await fileId(input));
      }
    }
  });

  it('the owner password also opens an owner-only file', async () => {
    const input = await makeProtectedPdf({ userPassword: '' });
    expect(await readWithPdfjs(expectUnlocked(await unlockPdf(input, 'owner-secret')))).toEqual(EXPECTED_VIEW);
  });

  it('the unlocked file is stamped like any other PDF', async () => {
    const input = await makeProtectedPdf({ objectStreams: true });
    const bytes = expectUnlocked(await unlockPdf(input, 'user-secret'));
    const kit = { ...DEFAULT_KIT, 'header-left': 'Stamped header' };
    const result = await stampPdf(bytes, kit, {}, { title: 'T', date: '2026-12-05', file: 'f', properties: {} });
    expect((await extractText(result.bytes))[0]?.text).toContain('Stamped header');
  });

  it('a file that is not encrypted comes back unchanged', async () => {
    const plain = await makeTitledPdf('Plain');
    expect(expectUnlocked(await unlockPdf(plain, ''))).toEqual(plain);
  });

  it('does not modify its input', async () => {
    const input = await makeProtectedPdf({ objectStreams: true });
    const copy = input.slice();
    await unlockPdf(input, 'user-secret');
    expect(input).toEqual(copy);
  });

  it('a 100-page protected file unlocks quickly', async () => {
    // Real exporters write many pages; the work must not grow faster than the page count.
    const doc = await PDFDocument.create({ updateMetadata: false });
    for (let i = 0; i < 100; i++) doc.addPage([595, 842]).drawText(`page ${i}`);
    doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: { modifying: true } });
    const input = await doc.save({ useObjectStreams: true });
    const started = performance.now();
    const bytes = expectUnlocked(await unlockPdf(input, 'u'));
    const elapsed = performance.now() - started;
    console.info(`unlock of a 100-page protected PDF: ${elapsed.toFixed(0)} ms`);
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(100);
    expect(elapsed).toBeLessThan(10_000);
  });
});

describe('unlockPdf: failures', () => {
  it('a wrong password is wrong-password, for every algorithm', async () => {
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of OBJECT_STREAMS) {
        const input = await makeProtectedPdf({ algorithm, objectStreams });
        expectFailure(await unlockPdf(input, 'not-the-password'), 'wrong-password');
        expectFailure(await unlockPdf(input, 'user-secre'), 'wrong-password');
        expectFailure(await unlockPdf(input, 'User-Secret'), 'wrong-password');
      }
    }
  });

  it('a wrong password with non-ASCII characters is wrong-password too', async () => {
    for (const algorithm of ALGORITHMS) {
      const input = await makeProtectedPdf({ algorithm });
      expectFailure(await unlockPdf(input, 'pässwörd ✓ 密码'), 'wrong-password');
    }
  });

  it('the empty password on a file with an open password is needs-password', async () => {
    for (const algorithm of ALGORITHMS) {
      expectFailure(await unlockPdf(await makeProtectedPdf({ algorithm }), ''), 'needs-password');
    }
  });

  it('a non-Standard security handler is unsupported, never a crash', async () => {
    const bytes = await makeCustomHandlerPdf();
    expectFailure(await unlockPdf(bytes, ''), 'unsupported');
    expectFailure(await unlockPdf(bytes, 'anything'), 'unsupported');
  });

  it('garbage and empty input are damaged', async () => {
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode('not a pdf at all'), new Uint8Array([1, 2, 3])]) {
      expectFailure(await unlockPdf(bytes, 'x'), 'damaged');
    }
  });

  it('a truncated protected file is damaged, never passed through as "not encrypted"', async () => {
    // The cut loses the trailer (and with it /Encrypt); the library then "recovers" a file whose
    // streams are still scrambled. Both layouts, cut anywhere from early to just before the end.
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of OBJECT_STREAMS) {
        const whole = await makeProtectedPdf({ algorithm, objectStreams });
        for (const fraction of [0.3, 0.5, 0.7, 0.8, 0.9, 0.97]) {
          const cut = whole.slice(0, Math.floor(whole.length * fraction));
          expect(await unlockPdf(cut, 'user-secret'), `${label(algorithm, objectStreams)} cut at ${fraction}`).toEqual({ ok: false, reason: 'damaged' });
        }
      }
    }
  });

  /** Replace the first `from` with `to` (same length, so every xref offset stays valid). */
  const corrupt = patchBytes;

  it('an invalid object that is not the cross-reference stream is damaged (classic xref)', async () => {
    for (const algorithm of ALGORITHMS) {
      const input = corrupt(await makeProtectedPdf({ algorithm }), '/Rect [', '/Rect )');
      expectFailure(await unlockPdf(input, 'user-secret'), 'damaged');
    }
  });

  it('an invalid object next to a cross-reference stream is still damaged (the xref stream is no blanket pass)', async () => {
    for (const algorithm of ALGORITHMS) {
      // The file really has an invalid xref stream after decryption (the library bug), plus one more invalid object.
      const input = await makeProtectedPdf({ algorithm, objectStreams: true, invalidObject: true });
      expect(includesBytes(input, '/XRef')).toBe(true);
      expectFailure(await unlockPdf(input, 'user-secret'), 'damaged');
      expectFailure(await unlockPdf(input, 'owner-secret'), 'damaged');
    }
  });

  it('an invalid object in a file with a classic cross-reference table is damaged', async () => {
    for (const algorithm of ALGORITHMS) {
      expectFailure(await unlockPdf(await makeProtectedPdf({ algorithm, invalidObject: true }), 'user-secret'), 'damaged');
    }
  });

  it('a protected file whose trailer was damaged is damaged, not passed through as "not encrypted"', async () => {
    for (const objectStreams of OBJECT_STREAMS) {
      // Any damage makes the library lose the trailer's /Encrypt; the strict check must still refuse the file.
      const input = corrupt(await makeProtectedPdf({ objectStreams }), objectStreams ? '/MediaBox [ 0' : '/Rect [ 72', objectStreams ? '/MediaBox [ )' : '/Rect ) 72');
      expectFailure(await unlockPdf(input, 'user-secret'), 'damaged');
    }
  });

  it('with only the cross-reference stream broken, the file unlocks (control for the three tests above)', async () => {
    const input = await makeProtectedPdf({ objectStreams: true });
    expect(includesBytes(input, '/XRef')).toBe(true);
    expectUnlocked(await unlockPdf(input, 'user-secret'));
  });
});

/** Title, first-page text and XMP title as a real reader sees them (with a password when given). */
async function readBasic(bytes: Uint8Array, password?: string): Promise<{ title: unknown; text: string; xmpTitle: unknown }> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const meta = await pdf.getMetadata();
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    return { title: (meta.info as Record<string, unknown>)['Title'], text, xmpTitle: meta.metadata?.get('dc:title') ?? null };
  } finally {
    await pdf.destroy();
  }
}

describe('files the library would mishandle without an error (security review)', () => {
  it('a decoy catalog with a higher object number cannot replace the real document', async () => {
    const input = await makeDecoyCatalogPdf();
    // Fixture check: a real reader, with the password, shows the real pages and never the decoy.
    const source = await readBasic(input, 'u');
    expect(source.text).toContain('Real page 1');
    expect(source.text).not.toContain(DECOY_TEXT);
    expect(await inspectEncryption(input)).toMatchObject({ supported: true, needsPassword: true });
    expectFailure(await unlockPdf(input, 'u'), 'damaged');
    expectFailure(await unlockPdf(input, 'o'), 'damaged');
  });

  for (const algorithm of ['AES-128', 'AES-256'] as const) {
    for (const kind of ['strf-identity', 'stmf-identity'] as const) {
      it(`${algorithm} ${kind}: streams and strings use different filters, so the file is unsupported`, async () => {
        const input = await makeSplitFilterPdf(kind, algorithm);
        // Fixture check: the file is correct, a real reader shows the body text with the password.
        expect((await readBasic(input, 'u')).text).toContain(BODY);
        expect(await inspectEncryption(input)).toMatchObject({ supported: false });
        expectFailure(await unlockPdf(input, 'u'), 'unsupported');
        expectFailure(await unlockPdf(input, 'wrong'), 'unsupported');
      });
    }
  }

  it('an embedded-file filter that differs from the stream filter is unsupported', async () => {
    const input = await makeSplitEmbeddedFilePdf();
    expect(await inspectEncryption(input)).toMatchObject({ supported: false });
    expectFailure(await unlockPdf(input, 'u'), 'unsupported');
  });

  it('a stream with its own /Crypt filter makes the file unsupported', async () => {
    for (const cryptFilterStream of ['single', 'array'] as const) {
      for (const objectStreams of OBJECT_STREAMS) {
        const input = await makeProtectedPdf({ cryptFilterStream, objectStreams });
        expect(await inspectEncryption(input), `${cryptFilterStream} ${String(objectStreams)}`).toMatchObject({ supported: false });
        expectFailure(await unlockPdf(input, 'user-secret'), 'unsupported');
      }
    }
  });

  it('an indirect /Filter /Crypt stored in an encrypted object stream makes the file unsupported', async () => {
    for (const variant of ['name', 'array', 'in-array'] as const) {
      const input = await makeIndirectCryptFilterPdf(variant);
      // The raw pass cannot read the object stream; only the decrypted document shows the filter
      // (so inspect, which has no password, cannot see it; unlock refuses it).
      expectFailure(await unlockPdf(input, 'u'), 'unsupported');
      expectFailure(await unlockPdf(input, 'o'), 'unsupported');
      // A wrong password is still reported as such: the filter is only readable after the key is right.
      expectFailure(await unlockPdf(input, 'wrong'), 'wrong-password');
    }
  });

  it('an indirect /Crypt filter in an owner-only file: inspect opens it with the empty password, sees the filter and reports it unsupported', async () => {
    for (const variant of ['name', 'array', 'in-array'] as const) {
      const input = await makeIndirectCryptFilterPdf(variant, '');
      // Fixture check: with the empty open password the file opens (the probe load succeeds), so the
      // answer comes from looking into the decrypted document, not from a failed load.
      expect(await PDFDocument.load(input, { updateMetadata: false, password: '' })).toBeDefined();
      expect(await inspectEncryption(input), variant).toMatchObject({ supported: false, needsPassword: true });
      expectFailure(await unlockPdf(input, ''), 'unsupported');
    }
  });

  /** An AES-256 or RC4 file whose /R is changed (inspect and unlock read the dictionary, not the keys). */
  async function withRevision(algorithm: ProtectedAlgorithm, revision: number | null): Promise<Uint8Array> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.encrypt({ userPassword: 'u', ownerPassword: 'o', algorithm, allowWeakCryptography: algorithm.startsWith('RC4') });
    const dict = doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
    if (revision === null) dict.delete(PDFName.of('R'));
    else dict.set(PDFName.of('R'), PDFNumber.of(revision));
    return doc.save({ useObjectStreams: false });
  }

  it('accepts only the revisions that belong to the version', async () => {
    const cases: Array<[ProtectedAlgorithm, number | null, boolean]> = [
      ['AES-256', 6, true],
      ['AES-256', 5, true],
      ['AES-256', 7, false],
      ['AES-256', 4, false],
      ['AES-256', null, false],
      ['AES-128', 4, true],
      ['AES-128', 6, false],
      ['AES-128', 1, false],
      ['RC4-128', 3, true],
      ['RC4-128', 6, false],
      ['RC4-40', 2, true],
      ['RC4-40', 5, false],
    ];
    for (const [algorithm, revision, supported] of cases) {
      const input = await withRevision(algorithm, revision);
      const where = `${algorithm} /R ${String(revision)}`;
      expect((await inspectEncryption(input))?.supported, where).toBe(supported);
      if (!supported) expectFailure(await unlockPdf(input, 'u'), 'unsupported');
    }
  });

  it('a file whose empty-password probe fails with damage still reports that it needs a password', async () => {
    // No /ID: the library cannot even derive the key, so "no password needed" would be a guess.
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.encrypt({ userPassword: '', ownerPassword: 'o' });
    delete doc.context.trailerInfo.ID;
    const input = await doc.save({ useObjectStreams: false });
    expect(await inspectEncryption(input)).toMatchObject({ supported: true, needsPassword: true });
    expectFailure(await unlockPdf(input, ''), 'damaged');
  });

  for (const objectStreams of OBJECT_STREAMS) {
    it(`/EncryptMetadata false ${objectStreams ? 'with' : 'without'} object streams: the XMP stream survives unlocking`, async () => {
      const input = await makeEncryptMetadataFalsePdf(objectStreams);
      // Fixture check: a real reader with the password sees the XMP title.
      expect(await readBasic(input, 'u')).toEqual({ title: 'Plain Title', text: BODY, xmpTitle: XMP_TITLE });
      expect(await inspectEncryption(input)).toMatchObject({ supported: true, needsPassword: true });
      const bytes = expectUnlocked(await unlockPdf(input, 'u'));
      expect(await readBasic(bytes)).toEqual({ title: 'Plain Title', text: BODY, xmpTitle: XMP_TITLE });
      await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
    });
  }

  it('/EncryptMetadata false means nothing for /V 2: the XMP is decrypted, not replaced', async () => {
    for (const objectStreams of OBJECT_STREAMS) {
      const input = await makeEncryptMetadataFalsePdf(objectStreams, 'RC4-128');
      // (pdf.js applies the entry to every version, so it cannot be the reference for the source file.)
      expect(includesBytes(input, 'Xmp Title Fixture'), 'the XMP is encrypted in the file').toBe(false);
      const bytes = expectUnlocked(await unlockPdf(input, 'u'));
      expect(await readBasic(bytes), `objectStreams=${String(objectStreams)}`).toEqual({ title: 'Plain Title', text: BODY, xmpTitle: XMP_TITLE });
    }
  });

  it('a file without /EncryptMetadata false is left as the library decrypts it', async () => {
    const bytes = expectUnlocked(await unlockPdf(await makeProtectedPdf({ objectStreams: true }), 'user-secret'));
    expect(await readWithPdfjs(bytes)).toEqual(EXPECTED_VIEW);
  });
});

describe('a protected file cut after an earlier trailer is damaged (linearized layout, incremental update)', () => {
  /** The pieces of a classic-xref file: everything before the xref table, the trailer dictionary, the tail. */
  function split(whole: Uint8Array): { head: Uint8Array; trailer: Uint8Array; tail: Uint8Array; xrefAt: number } {
    const xrefAt = lastIndexOfBytes(whole, '\nxref') + 1;
    const trailerAt = indexOfBytes(whole, 'trailer', xrefAt);
    const startAt = indexOfBytes(whole, 'startxref', trailerAt);
    return { head: whole.slice(0, xrefAt), trailer: whole.slice(trailerAt, startAt), tail: whole.slice(xrefAt), xrefAt };
  }
  const END = 'startxref\n0\n%%EOF\n';

  /** A linearized-like layout: the encryption dictionary, then a first trailer naming it, then the other objects. */
  async function linearized(): Promise<{ prefix: Uint8Array; body: Uint8Array; tail: Uint8Array }> {
    const whole = await makeProtectedPdf({ objectStreams: false });
    const { head, trailer, tail } = split(whole);
    const headerEnd = indexOfBytes(whole, '\n1 0 obj') + 1;
    const encNum = Number(/\/Encrypt (\d+) 0 R/.exec(new TextDecoder('latin1').decode(trailer))?.[1]);
    const leadStart = objectNumberStart(whole, encNum);
    const leadEnd = objectEndFrom(whole, leadStart);
    const prefix = concatBytes(whole.slice(0, headerEnd), whole.slice(leadStart, leadEnd), ascii('\nxref\n0 1\n0000000000 65535 f \n'), trailer, ascii(END));
    const body = concatBytes(head.slice(headerEnd, leadStart), head.slice(leadEnd));
    return { prefix, body, tail };
  }

  it('control: the complete linearized-like file unlocks', async () => {
    const { prefix, body, tail } = await linearized();
    expect(await readWithPdfjs(expectUnlocked(await unlockPdf(concatBytes(prefix, body, tail), 'user-secret')))).toEqual(EXPECTED_VIEW);
  });

  it('the linearized-like file cut at an object boundary or in the middle of an object is damaged', async () => {
    const { prefix, body } = await linearized();
    // Cuts after the 2nd, 4th and 6th object of the body, and in the middle of the 5th and 7th.
    const ends: number[] = [];
    for (let at = indexOfBytes(body, 'endobj'); at >= 0; at = indexOfBytes(body, 'endobj', at + 1)) ends.push(at + 'endobj'.length);
    expect(ends.length).toBeGreaterThan(7);
    const cuts = [ends[1]!, ends[3]!, ends[5]!, Math.floor((ends[3]! + ends[4]!) / 2), Math.floor((ends[5]! + ends[6]!) / 2)];
    for (const cut of cuts) {
      expectFailure(await unlockPdf(concatBytes(prefix, body.slice(0, cut)), 'user-secret'), 'damaged');
    }
  });

  const UPDATE_OBJECT = '\n100 0 obj\n<< /Note 1 >>\nendobj\n';

  it('classic xref: a complete update unlocks, a truncated one is damaged', async () => {
    const whole = await makeProtectedPdf({ objectStreams: false });
    const { trailer } = split(whole);
    const update = concatBytes(ascii(UPDATE_OBJECT), ascii('xref\n100 1\n0000000000 00000 n \n'), trailer, ascii(END));
    expectUnlocked(await unlockPdf(concatBytes(whole, update), 'user-secret'));
    // One complete object, then the update is cut: before its trailer, and in the middle of a second object.
    expectFailure(await unlockPdf(concatBytes(whole, ascii(UPDATE_OBJECT)), 'user-secret'), 'damaged');
    expectFailure(await unlockPdf(concatBytes(whole, ascii(UPDATE_OBJECT), ascii('101 0 obj\n<< /Note 2 /Half')), 'user-secret'), 'damaged');
    // The update is cut inside its only object: nothing finished after the old trailer, but the cut is still visible.
    expectFailure(await unlockPdf(concatBytes(whole, ascii('\n100 0 obj\n<< /Note 1 /Ha')), 'user-secret'), 'damaged');
  });

  it('xref stream: a complete update unlocks, a truncated one is damaged', async () => {
    const whole = await makeProtectedPdf({ objectStreams: true });
    const xrefStart = objectStartOf(whole, '/Type /XRef');
    const xrefObject = whole.slice(xrefStart, objectEndFrom(whole, xrefStart));
    // The update's cross-reference stream is a copy of the original: same trailer entries, same key.
    const update = concatBytes(ascii(UPDATE_OBJECT), xrefObject, ascii('\n' + END));
    expectUnlocked(await unlockPdf(concatBytes(whole, update), 'user-secret'));
    expectFailure(await unlockPdf(concatBytes(whole, ascii(UPDATE_OBJECT)), 'user-secret'), 'damaged');
    expectFailure(await unlockPdf(concatBytes(whole, ascii(UPDATE_OBJECT), ascii('101 0 obj\n<< /Note 2 /Half')), 'user-secret'), 'damaged');
    expectFailure(await unlockPdf(concatBytes(whole, ascii('\n100 0 obj\n<< /Note 1 /Ha')), 'user-secret'), 'damaged');
  });

  it('junk after the end of a complete protected file is still fine', async () => {
    for (const objectStreams of OBJECT_STREAMS) {
      const whole = await makeProtectedPdf({ objectStreams });
      for (const tail of [new Uint8Array(4096), new Uint8Array(5000).fill(120), ascii('\r\n%%EOF\r\n')]) {
        expectUnlocked(await unlockPdf(concatBytes(whole, tail), 'user-secret'));
      }
    }
  });

  // An object header is "<number> <generation> obj" with any white space (NUL, tab, LF, FF, CR, space), one or more.
  const BODY_CUT = '<< /Note 1 /Ha';
  const CUTS: Array<[string, string]> = [
    ['one space', `100 0 obj\n${BODY_CUT}`],
    ['line feeds', `100\n0\nobj\n${BODY_CUT}`],
    ['tabs', `100\t0\tobj\n${BODY_CUT}`],
    ['double spaces', `100  0  obj\n${BODY_CUT}`],
    ['carriage returns and line feeds', `100\r\n0\r\nobj\r\n${BODY_CUT}`],
    ['NUL and form feed', `100\u00000\fobj\u0000${BODY_CUT}`],
    ['mixed white space', `100 \t\n0\r\n \fobj\n${BODY_CUT}`],
    ['a delimiter right after obj', `100 0 obj${BODY_CUT}`],
    ['the end of the file right after obj', '100 0 obj'],
    ['the end of the file right after obj and a newline', '100\n0\nobj\n'],
  ];

  it('a cut inside the only object of an update is damaged whatever white space the header uses', async () => {
    for (const objectStreams of OBJECT_STREAMS) {
      const whole = await makeProtectedPdf({ objectStreams });
      for (const [layout, cutText] of CUTS) {
        const cut = concatBytes(whole, ascii(`\n${cutText}`));
        const where = `${objectStreams ? 'xref stream' : 'classic xref'}, ${layout}`;
        expect(isCutAfterLastTrailer(cut), where).toBe(true);
        expectFailure(await unlockPdf(cut, 'user-secret'), 'damaged');
      }
    }
  });

  it('junk that only mentions objects after the end of a complete protected file is not a cut', async () => {
    const tails = [
      'found 2 objects',
      '\nfound 2 objects in 1 0 objects\n',
      '\n12 0 object\n',
      '\n12 0 objx\n',
      '\n12 0 ob',
      '\n12 0\n',
      '\n12 obj 0\n',
      '\n12 a 0 obj\n',
      'obj',
      '\n 0 obj\n',
    ];
    for (const objectStreams of OBJECT_STREAMS) {
      // RC4-128 keeps the unlock cheap. The scan is checked for every tail; the unlock runs once per layout, on the
      // tail that used to be refused. (The tails are not joined: side by side they could form a real header.)
      const whole = await makeProtectedPdf({ algorithm: 'RC4-128', objectStreams });
      expect(isCutAfterLastTrailer(whole)).toBe(false);
      for (const tail of tails) {
        expect(isCutAfterLastTrailer(concatBytes(whole, ascii(tail))), JSON.stringify(tail)).toBe(false);
      }
      expectUnlocked(await unlockPdf(concatBytes(whole, ascii(tails[1]!)), 'user-secret'));
    }
  });
});

describe('a protected file cut before its trailer is never treated as a plain PDF', () => {
  const kit = { ...DEFAULT_KIT, 'header-left': 'Stamped header' };
  const stampCtx = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };

  const cuts: Array<[string, (bytes: Uint8Array) => Uint8Array, boolean]> = [
    ['at the xref table (encryption dictionary kept)', (b) => b.slice(0, lastIndexOfBytes(b, '\nxref') + 1), false],
    ['before the encryption dictionary', (b) => b.slice(0, objectStartOf(b, '/Filter /Standard')), false],
    ['before the cross-reference stream', (b) => b.slice(0, objectStartOf(b, '/Type /XRef')), true],
  ];

  for (const [where, cut, objectStreams] of cuts) {
    for (const algorithm of ALGORITHMS) {
      it(`${algorithm} cut ${where}: preflight, stampPdf and unlockPdf refuse it`, async () => {
        const input = cut(await makeProtectedPdf({ algorithm, objectStreams }));
        const pre = await preflight(input);
        expect(pre).toMatchObject({ encrypted: false, encryption: null, pageCount: 0 });
        // Cut after the object streams: the strict load itself already fails on their scrambled bytes.
        if (objectStreams) expect(pre.error).toEqual(expect.any(String));
        else expect(pre.error).toBe(UNREADABLE_PDF_MESSAGE);
        await expect(stampPdf(input, kit, {}, stampCtx)).rejects.toThrow(UNREADABLE_PDF_MESSAGE);
        expectFailure(await unlockPdf(input, 'user-secret'), 'damaged');
      });
    }
  }

  it('the whole files still work (control)', async () => {
    for (const objectStreams of OBJECT_STREAMS) {
      const whole = await makeProtectedPdf({ objectStreams });
      expect(await preflight(whole)).toMatchObject({ encrypted: true, error: null });
      expectUnlocked(await unlockPdf(whole, 'user-secret'));
    }
  });

  it('a plain PDF with trailing junk after its end still passes', async () => {
    for (const base of [await makeTitledPdf('Plain'), await makeRichPdf()]) {
      for (const tail of [new Uint8Array(4096), new Uint8Array(5000).fill(120), new TextEncoder().encode('\r\n%%EOF\r\n\0\0')]) {
        const bytes = new Uint8Array(base.length + tail.length);
        bytes.set(base);
        bytes.set(tail, base.length);
        expect((await preflight(bytes)).error).toBeNull();
        await stampPdf(bytes, kit, {}, stampCtx);
        expectUnlocked(await unlockPdf(bytes, ''));
      }
    }
  });

  it('a plain PDF cut right after an object is refused too (it lost its trailer)', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    const whole = await doc.save({ useObjectStreams: false });
    const cut = whole.slice(0, lastIndexOfBytes(whole, '\nxref') + 1);
    expect(cut.length).toBeGreaterThan(100);
    expect((await preflight(cut)).error).toBe(UNREADABLE_PDF_MESSAGE);
    await expect(stampPdf(cut, kit, {}, stampCtx)).rejects.toThrow(UNREADABLE_PDF_MESSAGE);
  });

  it('every committed fixture still passes preflight', async () => {
    for (const name of ['chromium-outline.pdf', 'builtin-export.pdf']) {
      const bytes = new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
      expect((await preflight(bytes)).error, name).toBeNull();
    }
  });
});

describe('preflight and encryption', () => {
  it('reports the encryption of a protected file', async () => {
    const r = await preflight(await makeProtectedPdf({ objectStreams: true, permissions: { modifying: false } }));
    expect(r.encrypted).toBe(true);
    expect(r.error).toBeNull();
    expect(r.title).toBeNull();
    expect(r.encryption).toMatchObject({ supported: true, needsPassword: true, restricted: true });
    expect(r.encryption?.permissions.modify).toBe(false);
  });

  it('an owner-only file is encrypted but needs no password', async () => {
    const r = await preflight(await makeProtectedPdf({ userPassword: '' }));
    expect(r.encrypted).toBe(true);
    expect(r.encryption).toMatchObject({ supported: true, needsPassword: false });
  });

  it('a non-Standard security handler is encrypted and unsupported', async () => {
    const r = await preflight(await makeCustomHandlerPdf());
    expect(r).toMatchObject({ encrypted: true, error: null });
    expect(r.encryption).toMatchObject({ supported: false });
  });

  it('a file that is not encrypted has no encryption info', async () => {
    expect((await preflight(await makeTitledPdf('Plain'))).encryption).toBeNull();
    expect((await preflight(new Uint8Array([1, 2, 3]))).encryption).toBeNull();
  });

  it('keeps the title of the unlocked file', async () => {
    const unlocked = expectUnlocked(await unlockPdf(await makeProtectedPdf({ objectStreams: true }), 'user-secret'));
    expect(await preflight(unlocked)).toMatchObject({ encrypted: false, encryption: null, title: PROTECTED_FIXTURE.title, pageCount: 2 });
  });
});

describe('the password never leaks', () => {
  const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
  let calls: unknown[][] = [];

  beforeEach(() => {
    calls = [];
    for (const method of CONSOLE_METHODS) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void calls.push(args));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Raw bytes of the password in the encodings a file could hold it in. */
  const SECRET_FORMS = [SECRET, Array.from(SECRET, (c) => `${c}\0`).join(''), Array.from(new TextEncoder().encode(SECRET), (b) => b.toString(16).padStart(2, '0')).join('')];

  function expectClean(...results: unknown[]): void {
    // Unlocked bytes are scanned as a file (the password must not be in it); everything else as text.
    const texts = results.map((r) => {
      if (r !== null && typeof r === 'object' && 'bytes' in r && r.bytes instanceof Uint8Array) {
        for (const form of SECRET_FORMS) expect(includesBytes(r.bytes, form), 'password inside the unlocked bytes').toBe(false);
        return inspect({ ...r, bytes: `<${r.bytes.length} bytes>` }, { depth: 6 });
      }
      return inspect(r, { depth: 6 });
    });
    // Console arguments with node's own formatting: errors keep message, stack and cause, objects keep their fields.
    const printed = calls.map((args) => args.map((a) => inspect(a, { depth: 6 })));
    for (const text of [...texts, ...printed.flat()]) expect(text).not.toContain(SECRET);
  }

  it('success, wrong password, needs-password, unsupported and damaged results and the console never hold it', async () => {
    const results: unknown[] = [];
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of OBJECT_STREAMS) {
        const input = await makeProtectedPdf({ algorithm, objectStreams, userPassword: SECRET, ownerPassword: `${SECRET}-owner` });
        const ok = await unlockPdf(input, SECRET);
        expectUnlocked(ok);
        results.push(ok); // with its bytes: the unlocked file must not hold the password either
        results.push(await unlockPdf(input, `${SECRET}-wrong`));
        results.push(await unlockPdf(input, ''));
        results.push(await inspectEncryption(input));
        const owner = await unlockPdf(input, `${SECRET}-owner`);
        expectUnlocked(owner);
        results.push(owner);
      }
    }
    results.push(await unlockPdf(await makeCustomHandlerPdf(), SECRET));
    results.push(await unlockPdf(new TextEncoder().encode('not a pdf'), SECRET));
    results.push(await unlockPdf(patchBytes(await makeProtectedPdf({ userPassword: SECRET }), '/Rect [', '/Rect )'), SECRET));
    results.push(await preflight(await makeProtectedPdf({ userPassword: SECRET })));
    expectClean(...results);
    expect(results).toContainEqual({ ok: false, reason: 'wrong-password' });
    expect(results).toContainEqual({ ok: false, reason: 'needs-password' });
    expect(results).toContainEqual({ ok: false, reason: 'unsupported' });
    expect(results).toContainEqual({ ok: false, reason: 'damaged' });
  });

  it('inspect, unlock and preflight print nothing at all', async () => {
    const input = await makeProtectedPdf({ objectStreams: true });
    await inspectEncryption(input);
    await unlockPdf(input, 'user-secret');
    await unlockPdf(input, 'wrong');
    await preflight(input);
    expect(calls).toEqual([]);
  });

  it('unlockPdf never throws, whatever it is given', async () => {
    const odd = [new Uint8Array(0), new Uint8Array(1_000).fill(37), new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<< /Encrypt 1 0 R >>\nendobj\ntrailer\n<< /Encrypt 1 0 R >>')];
    for (const bytes of odd) {
      const result = await unlockPdf(bytes, SECRET);
      expect(result.ok).toBe(false);
    }
    expectClean();
  });

  it('PDFName helper sanity: the Encrypt dictionary is what the inspection reads', async () => {
    // Guards the test fixtures: the unsupported-handler file really carries a /Filter that is not /Standard.
    const raw = await PDFDocument.load(await makeCustomHandlerPdf(), { updateMetadata: false, ignoreEncryption: true });
    const encrypt = raw.context.lookup(raw.context.trailerInfo.Encrypt);
    expect(String(encrypt)).toContain('SomeCustomHandler');
    expect(PDFName.of('Standard')).not.toBe(PDFName.of('SomeCustomHandler'));
  });
});
