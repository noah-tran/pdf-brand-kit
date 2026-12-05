// Encryption core: inspect and unlock (TRD §5.5.4, TESTING-GUIDE §3.2, task 8.13).
import { PDFArray, PDFDocument, PDFHexString, PDFName, PDFString } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  inspectEncryption,
  preflight,
  stampPdf,
  unlockPdf,
  unsupportedEncryptionInfo,
  DEFAULT_KIT,
  type EncryptionInfo,
  type UnlockResult,
} from '../src/core';
import { extractText } from './helpers/pdfjs';
import {
  PROTECTED_FIXTURE,
  makeCustomHandlerPdf,
  makeEncryptedPdf,
  makeProtectedPdf,
  makeTitledPdf,
  type ProtectedAlgorithm,
  type ProtectedPdfOptions,
} from './helpers/fixtures';

const ALGORITHMS: ProtectedAlgorithm[] = ['AES-256', 'AES-128', 'RC4-128', 'RC4-40'];
const OBJECT_STREAMS = [false, true];
const decoder = new TextDecoder('latin1');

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
    const text = decoder.decode(bytes);
    expect(text).toContain('/AESV2');
    const patched = Uint8Array.from(text.replace('/AESV2', '/AESV9'), (c) => c.charCodeAt(0));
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
          expect(decoder.decode(bytes)).not.toContain('/Encrypt');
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
  function corrupt(bytes: Uint8Array, from: string, to: string): Uint8Array {
    expect(to.length).toBe(from.length);
    const text = decoder.decode(bytes);
    const at = text.indexOf(from);
    expect(at, `"${from}" present`).toBeGreaterThan(-1);
    return Uint8Array.from(text.slice(0, at) + to + text.slice(at + from.length), (c) => c.charCodeAt(0));
  }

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
      expect(decoder.decode(input)).toContain('/XRef');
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
    expect(decoder.decode(input)).toContain('/XRef');
    expectUnlocked(await unlockPdf(input, 'user-secret'));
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

  function expectClean(...results: unknown[]): void {
    const everything = JSON.stringify([calls.map((args) => args.map((a) => (a instanceof Error ? `${a.name}: ${a.message}` : String(a)))), results]);
    expect(everything).not.toContain(SECRET);
  }

  it('success, wrong password, needs-password, unsupported and damaged results and the console never hold it', async () => {
    const results: unknown[] = [];
    for (const algorithm of ALGORITHMS) {
      for (const objectStreams of OBJECT_STREAMS) {
        const input = await makeProtectedPdf({ algorithm, objectStreams, userPassword: SECRET, ownerPassword: `${SECRET}-owner` });
        const ok = await unlockPdf(input, SECRET);
        expectUnlocked(ok);
        results.push({ ...ok, bytes: undefined }); // the bytes are the file, not a message
        results.push(await unlockPdf(input, `${SECRET}-wrong`));
        results.push(await unlockPdf(input, ''));
        results.push(await inspectEncryption(input));
        const owner = await unlockPdf(input, `${SECRET}-owner`);
        expectUnlocked(owner);
      }
    }
    results.push(await unlockPdf(await makeCustomHandlerPdf(), SECRET));
    results.push(await unlockPdf(new TextEncoder().encode('not a pdf'), SECRET));
    const broken = decoder.decode(await makeProtectedPdf({ userPassword: SECRET })).replace('/Rect [', '/Rect )');
    results.push(await unlockPdf(Uint8Array.from(broken, (c) => c.charCodeAt(0)), SECRET));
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
