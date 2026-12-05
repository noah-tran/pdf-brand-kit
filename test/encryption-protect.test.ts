// Encryption core: protect (TRD §5.5.4, TESTING-GUIDE §3.2, task 8.14).
import { inspect } from 'node:util';
import { createDecipheriv } from 'node:crypto';
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, PDFNumber, PDFStream, PDFString, PDFWriter, type PDFRef } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_KIT,
  MODIFY_DENIED_MESSAGE,
  PDFA_PROTECT_MESSAGE,
  ProtectPdfError,
  featurePermissions,
  inspectEncryption,
  mayDropProtection,
  outputProtectionFor,
  protectPdf,
  stampPdf,
  unlockPdf,
  unsupportedEncryptionInfo,
  type EncryptionInfo,
  type OutputProtection,
  type PasswordKind,
  type PdfPermissions,
  type UnlockResult,
} from '../src/core';
import { concatBytes, includesBytes, patchBytes } from './helpers/bytes';
import { BODY, XMP_TITLE, makeEncryptMetadataFalsePdf } from './helpers/encryption-fixtures';
import { PROTECTED_FIXTURE, encryptStrings, makeCustomHandlerPdf, makeProtectedPdf,makeTitledPdf, type ProtectedAlgorithm, type ProtectedPdfOptions } from './helpers/fixtures';
import {
  MARKERS,
  SIG_CONTENTS_HEX,
  UNTYPED_SIG_CONTENTS_HEX,
  allStrings,
  holdsText,
  makeRichPlainPdf,
} from './helpers/protect-fixtures';

const ALGORITHMS: ProtectedAlgorithm[] = ['AES-256', 'AES-128', 'RC4-128', 'RC4-40'];
const OBJECT_STREAMS = [false, true];

const ALLOWED: PdfPermissions = { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true };
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** A password that cannot appear in a fixture by accident. */
const SECRET = 'Sentinel-Pw-9K4z!';

function protection(userPassword: string, permissions: Partial<PdfPermissions> = {}): OutputProtection {
  return { userPassword, permissions: { ...ALLOWED, ...permissions } };
}

/** The kind of password an unlock of an encrypted source reported. */
function kindOf(unlocked: Extract<UnlockResult, { ok: true }>): PasswordKind {
  if (unlocked.passwordKind === 'none') throw new Error('expected an encrypted source');
  return unlocked.passwordKind;
}

// ---------------------------------------------------------------------------------------------
// Hooks into the library, for the forced-failure and owner-password tests.
// ---------------------------------------------------------------------------------------------

type EncryptOptions = Parameters<PDFDocument['encrypt']>[0];
type LoadOptions = NonNullable<Parameters<typeof PDFDocument.load>[1]>;
type LoadFn = (bytes: Uint8Array, options?: LoadOptions) => Promise<PDFDocument>;
interface EncryptHost {
  encrypt(this: PDFDocument, options: EncryptOptions): void;
}
interface CipherHost {
  getEncryptFn: (objectNumber: number, generationNumber: number) => (bytes: Uint8Array) => Uint8Array;
}

/** The library's cipher factory of a document that was just given `encrypt()`. */
function cipherOf(doc: PDFDocument): CipherHost {
  return doc.context.security as unknown as CipherHost;
}

/**
 * Replace `PDFDocument.encrypt` until the mocks are restored. `wrap` gets the document, the options
 * `protectPdf` asked for, and the real method (bound to the document).
 */
function hookEncrypt(wrap: (doc: PDFDocument, options: EncryptOptions, real: (options: EncryptOptions) => void) => void): void {
  const host = PDFDocument.prototype as unknown as EncryptHost;
  const original = Reflect.get<EncryptHost, 'encrypt'>(host, 'encrypt');
  vi.spyOn(host, 'encrypt').mockImplementation(function (this: PDFDocument, options: EncryptOptions) {
    wrap(this, options, (o) => original.call(this, o));
  });
}

// ---------------------------------------------------------------------------------------------
// The independent reader: pdf.js.
// ---------------------------------------------------------------------------------------------

interface View {
  title: string | undefined;
  author: string | undefined;
  pageCount: number;
  firstPageText: string;
  outline: string[];
  outlineChild: string[];
  linkTargets: unknown[];
  fieldValue: string | undefined;
  noteContents: string | undefined;
  namedDestFound: boolean;
  xmpTitle: string | undefined;
  /** PermissionFlag bits the file allows, sorted; null when pdf.js reports none. */
  permissions: number[] | null;
}

async function readWithPdfjs(bytes: Uint8Array, password?: string, namedDest: string = PROTECTED_FIXTURE.namedDest): Promise<View> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: false, verbosity: 0 }).promise;
  try {
    const meta = await pdf.getMetadata();
    const info = meta.info as Record<string, string | undefined>;
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join(' ');
    const annots = (await page.getAnnotations()) as Array<{ url?: string; dest?: unknown; fieldValue?: string; contentsObj?: { str?: string } }>;
    const outline = ((await pdf.getOutline()) ?? []) as Array<{ title: string; items: Array<{ title: string }> }>;
    const dest = await pdf.getDestination(namedDest).catch(() => null);
    const permissions = await pdf.getPermissions();
    return {
      title: info['Title'],
      author: info['Author'],
      pageCount: pdf.numPages,
      firstPageText: text,
      outline: outline.map((o) => o.title),
      outlineChild: outline.flatMap((o) => o.items.map((c) => c.title)),
      linkTargets: annots.filter((a) => a.url !== undefined || a.dest !== undefined).map((a) => a.url ?? a.dest),
      fieldValue: annots.find((a) => a.fieldValue !== undefined)?.fieldValue,
      noteContents: annots.find((a) => a.contentsObj?.str === MARKERS.textAnnotContents)?.contentsObj?.str,
      namedDestFound: dest !== null,
      xmpTitle: (meta.metadata?.get('dc:title') as string | null | undefined) ?? undefined,
      permissions: permissions ? [...permissions].sort((a, b) => a - b) : null,
    };
  } finally {
    await pdf.destroy();
  }
}

/** The reason pdf.js refuses to open `bytes` with `password`, or null when it opens. */
async function pdfjsRefusal(bytes: Uint8Array, password?: string): Promise<string | null> {
  try {
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), password, useSystemFonts: false, verbosity: 0 }).promise;
    await pdf.getMetadata();
    await pdf.destroy();
    return null;
  } catch (e) {
    return e instanceof Error ? e.name : 'unknown';
  }
}

/** PermissionFlag bits (pdf.js) a `PdfPermissions` allows. */
function flagsOf(p: PdfPermissions): number[] {
  const F = pdfjs.PermissionFlag;
  const out: number[] = [];
  if (p.print !== 'none') out.push(F.PRINT);
  if (p.print === 'high') out.push(F.PRINT_HIGH_QUALITY);
  if (p.modify) out.push(F.MODIFY_CONTENTS);
  if (p.copy) out.push(F.COPY);
  if (p.annotate) out.push(F.MODIFY_ANNOTATIONS);
  if (p.fillForms) out.push(F.FILL_INTERACTIVE_FORMS);
  if (p.accessibility) out.push(F.COPY_FOR_ACCESSIBILITY);
  if (p.assemble) out.push(F.ASSEMBLE);
  return out.sort((a, b) => a - b);
}

const RICH_VIEW = {
  title: MARKERS.title,
  author: MARKERS.author,
  pageCount: 2,
  outline: [MARKERS.outline],
  outlineChild: [MARKERS.outlineChild],
  linkTargets: [MARKERS.destName, MARKERS.uri],
  fieldValue: MARKERS.fieldValue,
  noteContents: MARKERS.textAnnotContents,
  namedDestFound: true,
  xmpTitle: MARKERS.xmp,
};

/** The sealed, signature-free strings of a document (hex), for before and after comparisons. */
async function stringSet(bytes: Uint8Array, password?: string): Promise<Set<string>> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true, ...(password === undefined ? {} : { password }) });
  return new Set(allStrings(doc).map((s) => hex(s.bytes)));
}

// ---------------------------------------------------------------------------------------------
// protectPdf: the output.
// ---------------------------------------------------------------------------------------------

describe('fixture guard', () => {
  it('the rich plain fixture really holds every marker, in the clear (the scans below are not vacuous)', async () => {
    const plain = await makeRichPlainPdf({ objectStreams: false });
    for (const [key, text] of Object.entries(MARKERS)) expect(holdsText(plain, text), key).toBe(true);
    expect(includesBytes(plain, SIG_CONTENTS_HEX)).toBe(true);
    expect(holdsText(new Uint8Array([1, 2, 3]), MARKERS.title)).toBe(false);
  });
});

describe('protectPdf: opens only with the password and shows everything', () => {
  for (const objectStreams of OBJECT_STREAMS) {
    it(`pdf.js and the library read a protected copy of a rich PDF (input ${objectStreams ? 'with' : 'without'} object streams)`, async () => {
      const plain = await makeRichPlainPdf({ objectStreams });
      const out = await protectPdf(plain, protection('open-sesame'));

      const view = await readWithPdfjs(out, 'open-sesame', MARKERS.destName);
      expect(view).toMatchObject(RICH_VIEW);
      expect(view.firstPageText).toContain('Rich body text of page 1');

      expect(await pdfjsRefusal(out)).toBe('PasswordException');
      expect(await pdfjsRefusal(out, 'open-sesame-wrong')).toBe('PasswordException');
      expect(await pdfjsRefusal(out, '')).toBe('PasswordException');

      const strict = { updateMetadata: false, throwOnInvalidObject: true } as const;
      const doc = await PDFDocument.load(out, { ...strict, password: 'open-sesame' });
      expect(doc.getTitle()).toBe(MARKERS.title);
      expect(doc.getPageCount()).toBe(2);
      await expect(PDFDocument.load(out, strict)).rejects.toThrow();
      await expect(PDFDocument.load(out, { ...strict, password: 'wrong' })).rejects.toThrow();
    });
  }

  it('an empty user password opens with no password at all, and the file is still encrypted', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection(''));
    expect(await readWithPdfjs(out, undefined, MARKERS.destName)).toMatchObject(RICH_VIEW);
    expect(await inspectEncryption(out)).toMatchObject({ supported: true, needsPassword: false });
    expect(holdsText(out, MARKERS.title)).toBe(false);
    await PDFDocument.load(out, { updateMetadata: false, throwOnInvalidObject: true, password: '' });
  });

  it('a password with non-ASCII characters opens in pdf.js', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection('pässwörd-ÄÖÜ-€'));
    expect((await readWithPdfjs(out, 'pässwörd-ÄÖÜ-€', MARKERS.destName)).title).toBe(MARKERS.title);
    expect(await pdfjsRefusal(out, 'passwoerd')).toBe('PasswordException');
  });

  it('keeps every string exactly (parentheses, backslash, empty, non-ASCII, bare string objects, orphans)', async () => {
    const plain = await makeRichPlainPdf({ objectStreams: false });
    const out = await protectPdf(plain, protection('pw'));
    const before = await stringSet(plain);
    const after = await stringSet(out, 'pw');
    for (const text of [`${MARKERS.literalOddBytes} \\ (x)`, MARKERS.indirectSubject, MARKERS.orphan, '']) {
      expect(after.has(hex(new TextEncoder().encode(text))), JSON.stringify(text)).toBe(true);
    }
    expect(after.has(hex(PDFHexString.fromText(MARKERS.nonAscii).asBytes()))).toBe(true); // UTF-16BE with a byte order mark
    // Everything the plain file held is still there once decrypted (the output adds only /Encrypt
    // entries), signature /Contents included: it is sealed like every other string.
    for (const s of before) expect(after.has(s), s).toBe(true);
    expect(after.has(SIG_CONTENTS_HEX)).toBe(true);
    expect(after.has(UNTYPED_SIG_CONTENTS_HEX)).toBe(true);
  });

  it('does not change the input bytes, and two calls on the same input both work', async () => {
    const plain = await makeRichPlainPdf();
    const copy = plain.slice();
    const a = await protectPdf(plain, protection('pw'));
    const b = await protectPdf(plain, protection('pw'));
    expect(plain).toEqual(copy);
    expect(a).not.toEqual(b);
    expect((await readWithPdfjs(b, 'pw', MARKERS.destName)).title).toBe(MARKERS.title);
  });
});

describe('protectPdf: no plaintext in the output', () => {
  const SEALED = Object.entries(MARKERS);

  for (const objectStreams of OBJECT_STREAMS) {
    it(`no marker in any encoding anywhere in the bytes (input ${objectStreams ? 'with' : 'without'} object streams)`, async () => {
      const out = await protectPdf(await makeRichPlainPdf({ objectStreams }), protection('pw'));
      for (const [key, text] of SEALED) expect(holdsText(out, text), `${key} is readable in the output`).toBe(false);
      expect(includesBytes(out, '/ObjStm')).toBe(false);
      expect(includesBytes(out, '/XRef')).toBe(false);
    });

    it(`every string of every object, read raw, is AES output (input ${objectStreams ? 'with' : 'without'} object streams)`, async () => {
      const out = await protectPdf(await makeRichPlainPdf({ objectStreams }), protection('pw'));
      const raw = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: true });
      const encryptRef = raw.context.trailerInfo.Encrypt as PDFRef;
      for (const s of allStrings(raw)) {
        if (s.ref === `${encryptRef.objectNumber} 0`) continue; // /O /U /OE /UE /Perms
        expect(s.bytes.length, `string in object ${s.ref}`).toBeGreaterThanOrEqual(32);
        expect(s.bytes.length % 16, `string in object ${s.ref}`).toBe(0);
      }
    });
  }

  it('the /Contents of signature dictionaries (typed and untyped) is sealed like every other string, and a reload with the password returns the exact bytes', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection('pw'));
    expect(holdsText(out, SIG_CONTENTS_HEX)).toBe(false);
    expect(holdsText(out, UNTYPED_SIG_CONTENTS_HEX)).toBe(false);
    for (const text of [MARKERS.sigReason, MARKERS.sigName, MARKERS.untypedSigReason]) expect(holdsText(out, text), text).toBe(false);
    const doc = await PDFDocument.load(out, { updateMetadata: false, throwOnInvalidObject: true, password: 'pw' });
    const strings = allStrings(doc);
    const reasons = strings.map((s) => new TextDecoder('latin1').decode(s.bytes));
    expect(reasons).toContain(MARKERS.sigReason);
    expect(reasons).toContain(MARKERS.untypedSigReason);
    const hexes = strings.map((s) => hex(s.bytes));
    expect(hexes).toContain(SIG_CONTENTS_HEX);
    expect(hexes).toContain(UNTYPED_SIG_CONTENTS_HEX);
  });

  it('a protected output is always a full rewrite, even for an input saved as an incremental update', async () => {
    const plain = await makeRichPlainPdf({ objectStreams: false });
    const doc = await PDFDocument.load(plain, { updateMetadata: false, forIncrementalUpdate: true });
    doc.setSubject('Changed after signing');
    const incremental = await doc.save({ useObjectStreams: false });
    expect(incremental.length).toBeGreaterThan(plain.length);
    expect(incremental.subarray(0, plain.length)).toEqual(plain); // a real incremental update
    const out = await protectPdf(incremental, protection('pw'));
    expect(out.subarray(0, plain.length)).not.toEqual(plain);
    expect(includesBytes(out, 'Changed after signing')).toBe(false);
    expect(out.length).toBeLessThan(incremental.length * 2);
    // One cross-reference section: not an update chain.
    expect(new TextDecoder('latin1').decode(out).split('startxref')).toHaveLength(2);
  });
});

describe('protectPdf: permissions', () => {
  const CASES: Array<[string, Partial<PdfPermissions>]> = [
    ['all allowed', {}],
    ['print none', { print: 'none' }],
    ['print low', { print: 'low' }],
    ['modify denied', { modify: false }],
    ['copy denied', { copy: false }],
    ['annotate denied', { annotate: false }],
    ['fill forms denied', { fillForms: false }],
    ['accessibility denied', { accessibility: false }],
    ['assemble denied', { assemble: false }],
    ['everything denied', { print: 'none', modify: false, copy: false, annotate: false, fillForms: false, accessibility: false, assemble: false }],
  ];

  for (const [label, patch] of CASES) {
    it(`${label}: inspect, pdf.js and the raw /P all agree`, async () => {
      const wanted = { ...ALLOWED, ...patch };
      for (const user of ['pw', '']) {
        const out = await protectPdf(await makeRichPlainPdf(), protection(user, patch));
        const info = await inspectEncryption(out);
        expect(info?.permissions, `inspect (user "${user}")`).toEqual(wanted);
        expect(info?.supported).toBe(true);
        expect(info?.restricted).toBe(label !== 'all allowed');
        expect((await readWithPdfjs(out, user === '' ? undefined : user, MARKERS.destName)).permissions).toEqual(flagsOf(wanted));
        const raw = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true });
        const dict = raw.context.lookup(raw.context.trailerInfo.Encrypt, PDFDict);
        const p = (dict.lookup(PDFName.of('P')) as PDFNumber).asNumber();
        expect([dict.lookup(PDFName.of('V')), dict.lookup(PDFName.of('R'))].map(String)).toEqual(['5', '6']);
        // Bits 7, 8 and 13 to 32 are reserved and set (ISO 32000-2 Table 22).
        expect(p & 0xc0).toBe(0xc0);
        expect(p >>> 12).toBe(0xfffff);
      }
    });
  }
});

describe('protectPdf: the owner password', () => {
  let captured: string[] = [];

  beforeEach(() => {
    captured = [];
    hookEncrypt((_doc, options, real) => {
      captured.push(options.ownerPassword ?? '');
      real(options);
    });
  });
  afterEach(() => vi.restoreAllMocks());

  it('is 32 random bytes, different on every call, and never the user password', async () => {
    const plain = await makeRichPlainPdf();
    const outs: Uint8Array[] = [];
    for (let i = 0; i < 5; i++) outs.push(await protectPdf(plain, protection('pw')));
    expect(captured).toHaveLength(5);
    for (const owner of captured) {
      expect(owner).toMatch(/^[0-9a-f]{64}$/);
      expect(owner).not.toBe('pw');
    }
    expect(new Set(captured).size).toBe(5);
    expect(captured.some((o) => /^0+$/.test(o))).toBe(false);
  });

  it('comes from crypto.getRandomValues (32 bytes), and Math.random is never used', async () => {
    const mathRandom = vi.spyOn(Math, 'random');
    const drawn: string[] = [];
    const real = crypto.getRandomValues.bind(crypto) as (array: Uint8Array) => Uint8Array;
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(((array: Uint8Array) => {
      const filled = real(array);
      if (array.byteLength === 32) drawn.push(hex(filled));
      return filled;
    }) as never);
    await protectPdf(await makeRichPlainPdf(), protection('pw'));
    expect(drawn).toContain(captured[0]);
    expect(mathRandom).not.toHaveBeenCalled();
  });

  it('opens its own output, and each output only with its own owner password', async () => {
    const plain = await makeRichPlainPdf();
    const a = await protectPdf(plain, protection('pw'));
    const b = await protectPdf(plain, protection('pw'));
    const [ownerA, ownerB] = captured as [string, string];
    expect(await pdfjsRefusal(a, ownerA)).toBeNull();
    expect(await pdfjsRefusal(b, ownerB)).toBeNull();
    expect(await pdfjsRefusal(a, ownerB)).toBe('PasswordException');
    expect(await pdfjsRefusal(b, ownerA)).toBe('PasswordException');
  });

  it('is never in the output, in any encoding, nor in its metadata', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection('pw'));
    const [owner] = captured as [string];
    expect(holdsText(out, owner)).toBe(false);
    const raw = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true });
    for (const s of allStrings(raw)) expect(hex(s.bytes)).not.toContain(hex(new TextEncoder().encode(owner)));
    expect(holdsText(out, 'pw-owner')).toBe(false);
  });

  it('an owner-only output (empty user password) still has a random, non-empty owner password', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection(''));
    const [owner] = captured as [string];
    expect(owner).toHaveLength(64);
    expect(await pdfjsRefusal(out)).toBeNull();
    expect(await pdfjsRefusal(out, owner)).toBeNull();
  });

  it('is not in an error, forced or not', async () => {
    vi.restoreAllMocks();
    hookEncrypt((_doc, options, real) => {
      captured.push(options.ownerPassword ?? '');
      real({ ...options, algorithm: 'AES-128' });
    });
    const error = await protectPdf(await makeRichPlainPdf(), protection('pw')).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtectPdfError);
    expect(inspect(error, { depth: 8 })).not.toContain(captured[0] as string);
  });

  it('without a secure random source nothing is written and nothing weaker is used', async () => {
    vi.stubGlobal('crypto', undefined);
    try {
      await expect(protectPdf(await makeRichPlainPdf(), protection('pw'))).rejects.toMatchObject({ reason: 'unavailable' });
      expect(captured).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('protectPdf: the self-check throws and nothing is returned', () => {
  afterEach(() => vi.restoreAllMocks());

  /** Run `encrypt` through `change` so the library writes something other than what was asked for. */
  function sabotage(change: (options: EncryptOptions) => EncryptOptions): void {
    hookEncrypt((_doc, options, real) => real(change(options)));
  }

  /** After `encrypt()` every cipher (ours for strings, the writer's for streams) is the identity. */
  function useIdentityCipher(): void {
    hookEncrypt((doc, options, real) => {
      real(options);
      cipherOf(doc).getEncryptFn = () => (bytes) => bytes;
    });
  }

  async function expectRefused(): Promise<unknown> {
    const result = await protectPdf(await makeRichPlainPdf(), protection('pw', { copy: false })).then(
      (bytes) => ({ bytes }),
      (e: unknown) => ({ error: e }),
    );
    expect(result).not.toHaveProperty('bytes');
    const error = (result as { error: unknown }).error;
    expect(error).toBeInstanceOf(ProtectPdfError);
    expect(error).toMatchObject({ reason: 'failed', name: 'ProtectPdfError' });
    return error;
  }

  it('a library that does not encrypt at all (identity cipher)', async () => {
    useIdentityCipher();
    await expectRefused();
  });

  it('a library that encrypts everything twice (the canary scenario)', async () => {
    hookEncrypt((doc, options, real) => {
      real(options);
      const security = cipherOf(doc);
      const once = security.getEncryptFn.bind(security);
      security.getEncryptFn = (o, g) => {
        const fn = once(o, g);
        return (bytes) => fn(fn(bytes));
      };
    });
    await expectRefused();
  });

  it('plaintext strings in the bytes are found even when a reader would "decrypt" them to the same text', async () => {
    // The password reload is faked to return the plain document (as a reader that skips a string's
    // decryption would), and every cipher is the identity: only the scan of the raw bytes can notice.
    const realLoad: LoadFn = PDFDocument.load.bind(PDFDocument);
    let plainBytes: Uint8Array | undefined;
    vi.spyOn(PDFDocument, 'load').mockImplementation(async (bytes, options) => {
      const input = bytes as Uint8Array;
      plainBytes ??= input;
      return options?.password === undefined ? realLoad(input, options) : realLoad(plainBytes, { ...options, password: undefined });
    });
    useIdentityCipher();
    await expectRefused();
  });

  it('a writer that leaves the streams unencrypted (the stream sizes no longer match after the reload)', async () => {
    // Only the writer's own `encrypt` (the one that seals stream data) is turned off; our string pass runs as usual.
    vi.spyOn(PDFWriter.prototype as unknown as { encrypt(): void }, 'encrypt').mockImplementation(() => undefined);
    await expectRefused();
  });

  it('strings that are the wrong size for AES output are found even when the reload still reads them', async () => {
    // Every string gets one extra byte after its last block, outside the writer (the streams are untouched).
    // The reload ignores the stray byte, so only the scan for whole blocks can notice.
    let inWriter = false;
    const writerEncrypt = PDFWriter.prototype as unknown as { encrypt(this: unknown, ...args: unknown[]): void };
    const realWriterEncrypt = Reflect.get<typeof writerEncrypt, 'encrypt'>(writerEncrypt, 'encrypt');
    vi.spyOn(writerEncrypt, 'encrypt').mockImplementation(function (this: unknown, ...args: unknown[]) {
      inWriter = true;
      try {
        realWriterEncrypt.apply(this, args);
      } finally {
        inWriter = false;
      }
    });
    hookEncrypt((doc, options, real) => {
      real(options);
      const security = cipherOf(doc);
      const once = security.getEncryptFn.bind(security);
      security.getEncryptFn = (o, g) => {
        const fn = once(o, g);
        return (bytes) => (inWriter ? fn(bytes) : concatBytes(fn(bytes), new Uint8Array([0x5a])));
      };
    });
    await expectRefused();
  });

  it('a library that writes a weaker cipher than AES-256', async () => {
    sabotage((options) => ({ ...options, algorithm: 'AES-128' }));
    await expectRefused();
  });

  it('a library that writes other permissions than asked for', async () => {
    sabotage((options) => ({ ...options, permissions: { ...options.permissions, copying: true } }));
    await expectRefused();
  });

  it('a library that writes another open password than asked for', async () => {
    sabotage((options) => ({ ...options, userPassword: 'another-password' }));
    await expectRefused();
  });
});

describe('protectPdf: refuses an input it cannot protect completely', () => {
  const REASON = 'input';

  async function expectInputRefused(bytes: Uint8Array): Promise<void> {
    const error = await protectPdf(bytes, protection(SECRET)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtectPdfError);
    expect(error).toMatchObject({ reason: REASON });
    expect((error as Error).cause).toBeUndefined();
    expect(inspect(error, { depth: 8 })).not.toContain(SECRET);
  }

  it('an already protected file', async () => {
    await expectInputRefused(await makeProtectedPdf());
    await expectInputRefused(await protectPdf(await makeRichPlainPdf(), protection('pw')));
  });

  it('garbage and an empty file', async () => {
    await expectInputRefused(new Uint8Array(0));
    await expectInputRefused(new TextEncoder().encode('not a pdf'));
  });

  it('a file with an invalid object (strings that cannot be reached)', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.context.register(PDFInvalidObject.of(new TextEncoder().encode('<< /Broken (secret) [ ) >>')));
    await expectInputRefused(await doc.save({ useObjectStreams: false }));
  });

  it('a stream with its own /Crypt filter (readers would not decrypt it)', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.context.register(doc.context.stream(new Uint8Array([1, 2, 3]), { Filter: 'Crypt' }));
    await expectInputRefused(await doc.save({ useObjectStreams: false }));
    const arrayDoc = await PDFDocument.create({ updateMetadata: false });
    arrayDoc.addPage([595, 842]);
    arrayDoc.context.register(arrayDoc.context.stream(new Uint8Array([1, 2, 3]), { Filter: ['FlateDecode', 'Crypt'] }));
    await expectInputRefused(await arrayDoc.save({ useObjectStreams: false }));
  });

  it('a file that lost the /Encrypt entry of its trailer (it may be an encrypted file)', async () => {
    await expectInputRefused(patchBytes(await makeProtectedPdf({ objectStreams: false }), '/Encrypt', '/Encrypu'));
  });

  it('a file with objects after its last trailer (cut off: the library would silently drop them)', async () => {
    const plain = await makeRichPlainPdf({ objectStreams: false });
    // The input itself is fine and protects; the same file with a stray object after its last startxref does not.
    await protectPdf(plain, protection('pw'));
    const tail = new TextEncoder().encode('\n99 0 obj\n<< /Cut (object) >>\nendobj\n');
    const cut = new Uint8Array(plain.length + tail.length);
    cut.set(plain);
    cut.set(tail, plain.length);
    await expectInputRefused(cut);
  });

  it('a non-Standard security handler file', async () => {
    await expectInputRefused(await makeCustomHandlerPdf());
  });

  it('a loaded document that still carries /Encrypt, or an invalid object, is refused too (fail closed)', async () => {
    const realLoad: LoadFn = PDFDocument.load.bind(PDFDocument);
    const plain = await makeRichPlainPdf();
    for (const damage of ['encrypt', 'invalid'] as const) {
      vi.spyOn(PDFDocument, 'load').mockImplementationOnce(async (bytes, options) => {
        const doc = await realLoad(bytes as Uint8Array, options);
        if (damage === 'encrypt') doc.context.trailerInfo.Encrypt = doc.context.nextRef();
        else doc.context.register(PDFInvalidObject.of(new TextEncoder().encode('<< /Broken >>')));
        return doc;
      });
      await expectInputRefused(plain);
      vi.restoreAllMocks();
    }
  });

  it('refuses to write anything when the input is refused (nothing is returned)', async () => {
    await expect(protectPdf(new Uint8Array(0), protection('pw'))).rejects.toBeInstanceOf(ProtectPdfError);
  });
});

// ---------------------------------------------------------------------------------------------
// Trailer, containers and other shapes of input (security review of 8.14).
// ---------------------------------------------------------------------------------------------

describe('protectPdf: strings held only in the trailer', () => {
  afterEach(() => vi.restoreAllMocks());

  const DIRECT_TITLE = 'Direct Info Title Q9';
  const DIRECT_AUTHOR = 'Direct Info Author Q9';

  /** A PDF whose trailer /Info is a direct dictionary (inside the cross-reference stream when `objectStreams`). */
  async function directInfoPdf(objectStreams: boolean): Promise<Uint8Array> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.context.trailerInfo.Info = doc.context.obj({ Title: PDFString.of(DIRECT_TITLE), Author: PDFHexString.fromText(DIRECT_AUTHOR) });
    return doc.save({ useObjectStreams: objectStreams });
  }

  for (const objectStreams of OBJECT_STREAMS) {
    it(`a direct /Info is sealed too (${objectStreams ? 'xref stream' : 'classic xref table'})`, async () => {
      const plain = await directInfoPdf(objectStreams);
      const check = await PDFDocument.load(plain, { updateMetadata: false, throwOnInvalidObject: true });
      expect(check.getTitle(), 'fixture: the input really has the direct /Info').toBe(DIRECT_TITLE);
      expect(check.context.trailerInfo.Info instanceof PDFDict).toBe(true);

      const out = await protectPdf(plain, protection('pw'));
      expect(holdsText(out, DIRECT_TITLE)).toBe(false);
      expect(holdsText(out, DIRECT_AUTHOR)).toBe(false);
      const view = await readWithPdfjs(out, 'pw');
      expect(view.title).toBe(DIRECT_TITLE);
      expect(view.author).toBe(DIRECT_AUTHOR);
      expect(await pdfjsRefusal(out)).toBe('PasswordException');
      const raw = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true });
      expect(raw.context.trailerInfo.Info).toBeDefined();
      expect(raw.context.trailerInfo.Info instanceof PDFDict).toBe(false); // now a reference
    });
  }

  it('a direct /Root cannot be sealed and is refused', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.catalog.set(PDFName.of('Lang'), PDFString.of('Direct Root Lang Q9'));
    const catalog = doc.catalog;
    doc.context.delete(doc.context.trailerInfo.Root as PDFRef);
    doc.context.trailerInfo.Root = catalog;
    const plain = await doc.save({ useObjectStreams: false });
    await expect(protectPdf(plain, protection('pw'))).rejects.toMatchObject({ name: 'ProtectPdfError', reason: 'input' });
  });

  it('a trailer /Info that is neither a reference nor a dictionary is refused', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.context.trailerInfo.Info = PDFString.of('Info As A String Q9');
    const plain = await doc.save({ useObjectStreams: false });
    const error = await protectPdf(plain, protection('pw')).catch((e: unknown) => e);
    expect(error).toMatchObject({ name: 'ProtectPdfError', reason: 'input' });
  });

  it('a library that leaves a direct trailer /Info behind is caught by the read-back', async () => {
    hookEncrypt((doc, options, real) => {
      real(options);
      doc.context.trailerInfo.Info = doc.context.obj({ Title: PDFString.of(DIRECT_TITLE) });
    });
    await expect(protectPdf(await makeRichPlainPdf(), protection('pw'))).rejects.toMatchObject({ reason: 'failed' });
  });

  it('a library that leaves a direct trailer /Root behind is caught by the read-back', async () => {
    hookEncrypt((doc, options, real) => {
      real(options);
      doc.context.trailerInfo.Root = doc.catalog;
    });
    await expect(protectPdf(await makeRichPlainPdf(), protection('pw'))).rejects.toMatchObject({ reason: 'failed' });
  });
});

describe('protectPdf: stale cross-reference streams', () => {
  it('an xref-stream PDF with an incremental update that adds 15 objects protects, and the output has no /XRef', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.setTitle('Xref Probe Title');
    const first = await doc.save({ useObjectStreams: true });
    const update = await PDFDocument.load(first, { updateMetadata: false, forIncrementalUpdate: true });
    for (let i = 0; i < 15; i++) update.context.register(update.context.obj({ N: i, S: PDFString.of(`filler ${i}`) }));
    const second = await update.save({ useObjectStreams: true });
    expect(new TextDecoder('latin1').decode(second).split('/Type /XRef').length - 1, 'fixture: two cross-reference streams').toBeGreaterThanOrEqual(2);

    const out = await protectPdf(second, protection('pw'));
    expect(includesBytes(out, '/XRef')).toBe(false);
    expect(includesBytes(out, '/ObjStm')).toBe(false);
    expect((await readWithPdfjs(out, 'pw')).title).toBe('Xref Probe Title');
    expect(holdsText(out, 'filler 3')).toBe(false);
  });
});

describe('protectPdf: library errors on a document the strict load accepts', () => {
  it('a catalog whose /Pages is a number is refused as an input, with a fixed message', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.catalog.set(PDFName.of('Pages'), PDFNumber.of(5));
    const plain = await doc.save({ useObjectStreams: false, addDefaultPage: false });
    const error = await protectPdf(plain, protection(SECRET)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtectPdfError);
    expect(error).toMatchObject({ reason: 'input' });
    expect((error as Error).cause).toBeUndefined();
    expect(inspect(error, { depth: 8 })).not.toContain(SECRET);
  });
});

describe('protectPdf: a file that claims PDF/A', () => {
  const PDFA_XMP =
    '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"><pdfaid:part>2</pdfaid:part><pdfaid:conformance>B</pdfaid:conformance></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

  it('is refused as an input with its own message (PDF/A forbids encryption), not as a failed check', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.catalog.set(PDFName.of('Metadata'), doc.context.register(doc.context.stream(PDFA_XMP, { Type: 'Metadata', Subtype: 'XML' })));
    for (const objectStreams of OBJECT_STREAMS) {
      const error = await protectPdf(await doc.save({ useObjectStreams: objectStreams }), protection('pw')).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ProtectPdfError);
      expect(error).toMatchObject({ reason: 'input', message: PDFA_PROTECT_MESSAGE });
    }
    expect(PDFA_PROTECT_MESSAGE).toMatch(/PDF\/A/);
  });

  it('XMP without a PDF/A claim is protected normally', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection('pw'));
    expect((await readWithPdfjs(out, 'pw', MARKERS.destName)).xmpTitle).toBe(MARKERS.xmp);
  });
});

describe('protectPdf: the /Encrypt dictionary', () => {
  afterEach(() => vi.restoreAllMocks());

  it('/Perms decrypts (AES-256-ECB with the file key) to P, ffffffff, "T" and "adb"', async () => {
    let key: Uint8Array | undefined;
    hookEncrypt((doc, options, real) => {
      real(options);
      key = (doc.context.security as unknown as { encryptionKey: Uint8Array }).encryptionKey;
    });
    const permissions = { ...ALLOWED, copy: false, print: 'low' } as const;
    const out = await protectPdf(await makeRichPlainPdf(), protection('pw', permissions));
    const raw = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true });
    const encrypt = raw.context.lookup(raw.context.trailerInfo.Encrypt, PDFDict);
    const entry = (k: string): Uint8Array => (encrypt.get(PDFName.of(k)) as PDFHexString).asBytes();
    expect([entry('O').length, entry('U').length, entry('OE').length, entry('UE').length, entry('Perms').length]).toEqual([48, 48, 32, 32, 16]);
    const decipher = createDecipheriv('aes-256-ecb', Buffer.from(key as Uint8Array), null);
    decipher.setAutoPadding(false);
    const perms = Buffer.concat([decipher.update(Buffer.from(entry('Perms'))), decipher.final()]);
    expect(perms.readInt32LE(0)).toBe((encrypt.get(PDFName.of('P')) as PDFNumber).asNumber());
    expect(perms.subarray(4, 8).toString('hex')).toBe('ffffffff');
    expect(String.fromCharCode(perms[8] as number)).toBe('T');
    expect(perms.subarray(9, 12).toString('latin1')).toBe('adb');
  });

  /** After the real `encrypt()`, change one thing in the /Encrypt dictionary: the read-back must notice. */
  const TAMPER: Array<[string, (encrypt: PDFDict) => void]> = [
    ['/EncryptMetadata false', (d) => d.set(PDFName.of('EncryptMetadata'), PDFBool.False)],
    ['/StmF /Identity', (d) => d.set(PDFName.of('StmF'), PDFName.of('Identity'))],
    ['/StrF /Identity', (d) => d.set(PDFName.of('StrF'), PDFName.of('Identity'))],
    ['/EFF /Identity', (d) => d.set(PDFName.of('EFF'), PDFName.of('Identity'))],
    ['/Length 128', (d) => d.set(PDFName.of('Length'), PDFNumber.of(128))],
    ['/CFM /AESV2', (d) => ((d.lookup(PDFName.of('CF'), PDFDict).lookup(PDFName.of('StdCF'), PDFDict)).set(PDFName.of('CFM'), PDFName.of('AESV2')))],
    ['no /CF', (d) => d.delete(PDFName.of('CF'))],
  ];
  for (const [label, tamper] of TAMPER) {
    it(`a handler with ${label} is refused`, async () => {
      hookEncrypt((doc, options, real) => {
        real(options);
        tamper(doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict));
      });
      await expect(protectPdf(await makeRichPlainPdf(), protection('pw'))).rejects.toMatchObject({ reason: 'failed' });
    });
  }
});

// ---------------------------------------------------------------------------------------------
// The policy (D12, D13).
// ---------------------------------------------------------------------------------------------

describe('outputProtectionFor and mayDropProtection (D12, D13)', () => {
  const open: EncryptionInfo = { supported: true, needsPassword: true, permissions: ALLOWED, restricted: false };

  it('keeps the typed password and every permission of the source', () => {
    const permissions: PdfPermissions = { print: 'low', modify: true, copy: false, annotate: true, fillForms: false, accessibility: true, assemble: false };
    const plan = outputProtectionFor({ ...open, permissions, restricted: true }, 'typed', 'user');
    expect(plan).toEqual({ ok: true, protection: { userPassword: 'typed', permissions } });
    if (plan.ok) expect(plan.protection.permissions).not.toBe(permissions); // a copy: the source info is never edited
  });

  it('refuses when the owner forbids changes', () => {
    expect(outputProtectionFor({ ...open, permissions: { ...ALLOWED, modify: false }, restricted: true }, 'typed', 'user')).toEqual({ ok: false, reason: 'modify-denied' });
    expect(outputProtectionFor({ ...open, permissions: { ...ALLOWED, modify: false }, restricted: true }, 'typed', 'owner', 'new')).toEqual({ ok: false, reason: 'modify-denied' });
    expect(MODIFY_DENIED_MESSAGE).toBe('The owner of this PDF does not allow changes, so it cannot be stamped.');
  });

  it('refuses an empty password for a source that needs one (the copy would open without it)', () => {
    expect(outputProtectionFor(open, '', 'user')).toEqual({ ok: false, reason: 'needs-password' });
    expect(outputProtectionFor({ ...open, needsPassword: false }, '', 'user')).toMatchObject({ ok: true });
  });

  it('refuses a handler this plugin cannot read', () => {
    expect(outputProtectionFor(unsupportedEncryptionInfo(), 'typed', 'user')).toEqual({ ok: false, reason: 'unsupported' });
    expect(outputProtectionFor(unsupportedEncryptionInfo(), 'typed', 'owner', 'new')).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('an owner-only source opens without a password, whatever was typed and whichever kind it was', () => {
    const ownerOnly = { ...open, needsPassword: false };
    expect(outputProtectionFor(ownerOnly, 'whatever', 'user')).toMatchObject({ ok: true, protection: { userPassword: '' } });
    expect(outputProtectionFor(ownerOnly, 'whatever', 'owner')).toMatchObject({ ok: true, protection: { userPassword: '' } });
    expect(outputProtectionFor(ownerOnly, 'whatever', 'owner', 'new-open')).toMatchObject({ ok: true, protection: { userPassword: '' } });
  });

  it('an owner password typed for a source with a user password needs a new open password', () => {
    expect(outputProtectionFor(open, 'owner-typed', 'owner')).toEqual({ ok: false, reason: 'needs-open-password' });
    expect(outputProtectionFor(open, 'owner-typed', 'owner', '')).toEqual({ ok: false, reason: 'needs-open-password' });
    expect(outputProtectionFor(open, 'owner-typed', 'owner', undefined)).toEqual({ ok: false, reason: 'needs-open-password' });
  });

  it('uses the new open password when one is given, never the owner password, and keeps every permission', () => {
    const permissions: PdfPermissions = { print: 'low', modify: true, copy: false, annotate: true, fillForms: false, accessibility: true, assemble: false };
    const plan = outputProtectionFor({ ...open, permissions, restricted: true }, 'owner-typed', 'owner', 'fresh-open');
    expect(plan).toEqual({ ok: true, protection: { userPassword: 'fresh-open', permissions } });
  });

  it('refuses a new open password that is the owner password that was typed (D28)', () => {
    expect(outputProtectionFor(open, 'owner-typed', 'owner', 'owner-typed')).toEqual({ ok: false, reason: 'open-password-is-owner' });
    // Only an exact match: a different password is accepted, and an owner-only source ignores the new password.
    expect(outputProtectionFor(open, 'owner-typed', 'owner', 'owner-typed2')).toMatchObject({ ok: true, protection: { userPassword: 'owner-typed2' } });
    expect(outputProtectionFor(open, 'owner-typed', 'owner', 'Owner-Typed')).toMatchObject({ ok: true });
    expect(outputProtectionFor({ ...open, needsPassword: false }, 'owner-typed', 'owner', 'owner-typed')).toMatchObject({ ok: true, protection: { userPassword: '' } });
    // The modify check still comes first.
    expect(outputProtectionFor({ ...open, permissions: { ...ALLOWED, modify: false }, restricted: true }, 'owner-typed', 'owner', 'owner-typed')).toEqual({ ok: false, reason: 'modify-denied' });
  });

  it('refuses a new open password that the source reads as the owner password (D28)', async () => {
    // A handler reads only the start of a password: 32 bytes (revisions 2 to 4) or 127 (revisions 5 and 6).
    // Anything added after that opens the source as its owner too, so it must not be handed to the copy's readers.
    const families: Array<[string, ProtectedAlgorithm, number]> = [
      ['revision 2 (RC4-40)', 'RC4-40', 32],
      ['revision 3 (RC4-128)', 'RC4-128', 32],
      ['revision 4 (AES-128)', 'AES-128', 32],
      ['revision 6 (AES-256)', 'AES-256', 127],
    ];
    const owner = 'Owner-secret-phrase-'.repeat(8); // 160 characters, longer than any handler reads
    for (const [family, algorithm, significant] of families) {
      const input = await makeProtectedPdf({ algorithm, userPassword: 'user-secret', ownerPassword: owner });
      const info = (await inspectEncryption(input)) as EncryptionInfo;
      const same = `${owner.slice(0, significant)}-copy`;
      // The source itself opens with it, as its owner: this is why the plan refuses it.
      expect(await unlockPdf(input, same), family).toMatchObject({ ok: true, passwordKind: 'owner' });
      expect(outputProtectionFor(info, owner, 'owner', same), family).toEqual({ ok: false, reason: 'open-password-is-owner' });
      // A difference inside the first 32 characters: the source refuses it, and the plan accepts it.
      const different = `${owner.slice(0, 20)}#${owner.slice(21, significant)}-copy`;
      expect(await unlockPdf(input, different), family).toEqual({ ok: false, reason: 'wrong-password' });
      expect(outputProtectionFor(info, owner, 'owner', different), family).toMatchObject({ ok: true, protection: { userPassword: different } });
    }
  });

  it('refuses a pair that revision 6 reads as the same bytes only through a lone surrogate (D28)', async () => {
    // Revision 6 reads UTF-8, but a password with a lone surrogate falls back to the low byte of each code unit:
    // "é" is C3 A9 as UTF-8, and "Ã" followed by a lone surrogate DCA9 is C3 A9 as low bytes. The padded Latin-1 reading tells them apart.
    const accented = 'Owner-é';
    const surrogate = 'Owner-Ã\uDCA9';
    for (const [owner, other] of [[accented, surrogate], [surrogate, accented]] as const) {
      const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: 'user-secret', ownerPassword: owner });
      const info = (await inspectEncryption(input)) as EncryptionInfo;
      expect(await unlockPdf(input, other), JSON.stringify(owner)).toMatchObject({ ok: true, passwordKind: 'owner' });
      expect(outputProtectionFor(info, owner, 'owner', other), JSON.stringify(owner)).toEqual({ ok: false, reason: 'open-password-is-owner' });
    }
    // Control: a different last character is a different password to every handler.
    const info = (await inspectEncryption(await makeProtectedPdf({ algorithm: 'AES-256', ownerPassword: accented }))) as EncryptionInfo;
    expect(outputProtectionFor(info, accented, 'owner', 'Owner-è')).toMatchObject({ ok: true });
  });

  it('is stricter than the handler of revisions 5 and 6: a difference after the 32nd character is refused too', async () => {
    // EncryptionInfo does not carry the revision, so the plan applies the 32-byte reading everywhere.
    // This only asks the user for another password; it never lets the owner password through.
    const owner = 'Owner-secret-phrase-'.repeat(8);
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: 'user-secret', ownerPassword: owner });
    const info = (await inspectEncryption(input)) as EncryptionInfo;
    const later = `${owner.slice(0, 100)}#${owner.slice(101)}`; // the 101st character differs: another password to revision 6
    expect(await unlockPdf(input, later)).toEqual({ ok: false, reason: 'wrong-password' });
    expect(outputProtectionFor(info, owner, 'owner', later)).toEqual({ ok: false, reason: 'open-password-is-owner' });
  });

  it('refuses a new open password that is the owner password followed by the handler padding (D28)', async () => {
    // Revisions 2 to 4 pad a short password with a fixed string: "abc" and "abc" plus that string are the same password.
    const padding = String.fromCharCode(0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64);
    const input = await makeProtectedPdf({ algorithm: 'RC4-128', userPassword: 'user-secret', ownerPassword: 'abc' });
    const info = (await inspectEncryption(input)) as EncryptionInfo;
    expect(await unlockPdf(input, `abc${padding}`)).toMatchObject({ ok: true, passwordKind: 'owner' });
    expect(outputProtectionFor(info, 'abc', 'owner', `abc${padding}`)).toEqual({ ok: false, reason: 'open-password-is-owner' });
    expect(outputProtectionFor(info, 'abc', 'owner', `abc${padding.slice(0, -1)}`)).toMatchObject({ ok: true });
  });

  it('a user password typed keeps that password; a new open password is not needed and not used', () => {
    expect(outputProtectionFor(open, 'user-typed', 'user')).toMatchObject({ ok: true, protection: { userPassword: 'user-typed' } });
    expect(outputProtectionFor(open, 'user-typed', 'user', 'ignored')).toMatchObject({ ok: true, protection: { userPassword: 'user-typed' } });
  });

  it('an empty typed password still asks for one before anything else, even with a new open password', () => {
    expect(outputProtectionFor(open, '', 'owner', 'fresh-open')).toEqual({ ok: false, reason: 'needs-password' });
  });

  it('protection may be dropped only when the source supports it and denies nothing', () => {
    expect(mayDropProtection(open)).toBe(true);
    expect(mayDropProtection({ ...open, restricted: true, permissions: { ...ALLOWED, copy: false } })).toBe(false);
    expect(mayDropProtection(unsupportedEncryptionInfo())).toBe(false);
  });
});

describe('featurePermissions (D29: each feature needs more than modify)', () => {
  const source = (permissions: Partial<PdfPermissions>): EncryptionInfo => ({ supported: true, needsPassword: true, permissions: { ...ALLOWED, ...permissions }, restricted: true });

  it('a file that is not encrypted allows everything', () => {
    expect(featurePermissions(null)).toEqual({ stamp: true, shrink: true, cover: true });
  });

  it('a source with every permission allows everything', () => {
    expect(featurePermissions(source({}))).toEqual({ stamp: true, shrink: true, cover: true });
  });

  for (const modify of [true, false]) {
    for (const annotate of [true, false]) {
      for (const assemble of [true, false]) {
        it(`modify ${modify}, annotate ${annotate}, assemble ${assemble}`, () => {
          expect(featurePermissions(source({ modify, annotate, assemble }))).toEqual({
            stamp: modify,
            shrink: modify && annotate,
            cover: modify && assemble,
          });
        });
      }
    }
  }

  it('the other permissions do not matter', () => {
    expect(featurePermissions(source({ print: 'none', copy: false, fillForms: false, accessibility: false }))).toEqual({ stamp: true, shrink: true, cover: true });
  });

  it('a handler this plugin cannot read allows nothing, even when its /P allows everything', () => {
    const nothing = { stamp: false, shrink: false, cover: false };
    expect(featurePermissions(unsupportedEncryptionInfo())).toEqual(nothing);
    expect(featurePermissions({ ...source({}), supported: false })).toEqual(nothing);
  });

  it('does not change what it is given', () => {
    const info = source({ annotate: false });
    const copy = structuredClone(info);
    featurePermissions(info);
    expect(info).toEqual(copy);
  });

  it('stamp is exactly what outputProtectionFor needs (modify-denied is the stamp being denied)', () => {
    for (const modify of [true, false]) {
      const info = source({ modify });
      expect(outputProtectionFor(info, 'pw', 'user').ok).toBe(featurePermissions(info).stamp);
    }
  });

  describe('read from real files', () => {
    const cases: Array<[string, ProtectedAlgorithm, ProtectedPdfOptions['permissions'], { stamp: boolean; shrink: boolean; cover: boolean }]> = [
      ['AES-256, nothing denied', 'AES-256', undefined, { stamp: true, shrink: true, cover: true }],
      ['AES-256, modifying denied', 'AES-256', { modifying: false }, { stamp: false, shrink: false, cover: false }],
      ['AES-256, annotating denied', 'AES-256', { annotating: false }, { stamp: true, shrink: false, cover: true }],
      ['AES-256, document assembly denied', 'AES-256', { documentAssembly: false }, { stamp: true, shrink: true, cover: false }],
      ['AES-128, annotating and assembly denied', 'AES-128', { annotating: false, documentAssembly: false }, { stamp: true, shrink: false, cover: false }],
      ['RC4-128, copying and printing denied (not relevant)', 'RC4-128', { copying: false, printing: false }, { stamp: true, shrink: true, cover: true }],
      // Revision 2 has no assemble bit of its own: assembling follows modifying.
      ['RC4-40, annotating denied', 'RC4-40', { annotating: false }, { stamp: true, shrink: false, cover: true }],
      ['RC4-40, modifying denied', 'RC4-40', { modifying: false }, { stamp: false, shrink: false, cover: false }],
    ];
    for (const [label, algorithm, permissions, expected] of cases) {
      it(label, async () => {
        const info = await inspectEncryption(await makeProtectedPdf({ algorithm, permissions }));
        expect(featurePermissions(info)).toEqual(expected);
      });
    }

    it('a plain PDF: inspectEncryption says null and everything is allowed', async () => {
      expect(featurePermissions(await inspectEncryption(await makeTitledPdf('Plain')))).toEqual({ stamp: true, shrink: true, cover: true });
    });
  });
});

// ---------------------------------------------------------------------------------------------
// Round trip: unlock, stamp, protect, on every encrypted fixture (task 8.14).
// ---------------------------------------------------------------------------------------------

describe('round trip unlock → stamp → protect', () => {
  const kit = { ...DEFAULT_KIT, 'header-left': 'Stamped header' };
  const stampCtx = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };

  const VARIANTS: Array<[string, ProtectedPdfOptions['permissions'], string]> = [
    ['user password, nothing restricted', undefined, 'user-secret'],
    ['user password, printing low and copying denied', { printing: 'lowResolution', copying: false }, 'user-secret'],
    ['owner-only file, annotating and form filling denied', { annotating: false, fillingForms: false }, ''],
  ];

  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of OBJECT_STREAMS) {
      for (const [variant, permissions, password] of VARIANTS) {
        it(`${algorithm} ${objectStreams ? 'with' : 'without'} object streams, ${variant}`, async () => {
          const input = await makeProtectedPdf({ algorithm, objectStreams, userPassword: password, permissions });
          const info = await inspectEncryption(input);
          expect(info).not.toBeNull();
          const unlocked = await unlockPdf(input, password);
          expect(unlocked.ok).toBe(true);
          if (!unlocked.ok) return;
          expect(unlocked.passwordKind).toBe('user'); // the owner-only variant typed the empty password: that is its user password
          const plan = outputProtectionFor(info as EncryptionInfo, password, kindOf(unlocked));
          expect(plan.ok).toBe(true);
          if (!plan.ok) return;
          const stamped = await stampPdf(unlocked.bytes, kit, {}, stampCtx);
          const out = await protectPdf(stamped.bytes, plan.protection);

          // pdf.js: the user password (none when empty), the strings, the stamp, the permissions.
          const view = await readWithPdfjs(out, password === '' ? undefined : password);
          expect(view).toMatchObject({
            title: PROTECTED_FIXTURE.title,
            author: PROTECTED_FIXTURE.author,
            pageCount: PROTECTED_FIXTURE.pageCount,
            outline: [PROTECTED_FIXTURE.outlineTitle],
            linkTargets: [PROTECTED_FIXTURE.namedDest, PROTECTED_FIXTURE.uri],
            namedDestFound: true,
          });
          expect(view.firstPageText).toContain('Stamped header');
          expect(view.firstPageText).toContain(PROTECTED_FIXTURE.pageText(1));
          expect(view.permissions).toEqual(flagsOf((info as EncryptionInfo).permissions));
          if (password !== '') expect(await pdfjsRefusal(out)).toBe('PasswordException');

          // The library: strict reload with the password; the output reads like the source did.
          await PDFDocument.load(out, { updateMetadata: false, throwOnInvalidObject: true, password });
          const after = await inspectEncryption(out);
          expect(after).toEqual({ ...(info as EncryptionInfo), supported: true });
          for (const text of [PROTECTED_FIXTURE.title, PROTECTED_FIXTURE.author, PROTECTED_FIXTURE.outlineTitle, PROTECTED_FIXTURE.uri, PROTECTED_FIXTURE.namedDest]) {
            expect(holdsText(out, text), text).toBe(false);
          }
          // A second round: the protected copy can be unlocked again with the same password.
          const again = await unlockPdf(out, password);
          expect(again.ok).toBe(true);
        });
      }
    }
  }

  for (const objectStreams of OBJECT_STREAMS) {
    for (const algorithm of ['AES-256', 'RC4-128'] as const) {
      it(`${algorithm} source with /EncryptMetadata false and an XMP stream (${objectStreams ? 'with' : 'without'} object streams): the XMP is sealed in the output`, async () => {
        const input = await makeEncryptMetadataFalsePdf(objectStreams, algorithm);
        const info = (await inspectEncryption(input)) as EncryptionInfo;
        const unlocked = await unlockPdf(input, 'u');
        expect(unlocked.ok).toBe(true);
        if (!unlocked.ok) return;
        const stamped = await stampPdf(unlocked.bytes, kit, {}, stampCtx);
        const plan = outputProtectionFor(info, 'u', kindOf(unlocked));
        if (!plan.ok) throw new Error('unexpected refusal');
        const out = await protectPdf(stamped.bytes, plan.protection);
        const view = await readWithPdfjs(out, 'u');
        expect(view.xmpTitle).toBe(XMP_TITLE);
        expect(view.title).toBe('Plain Title');
        expect(view.firstPageText).toContain(BODY);
        expect(holdsText(out, XMP_TITLE)).toBe(false);
        expect(holdsText(out, 'Plain Title')).toBe(false);
        expect(holdsText(out, BODY)).toBe(false);
      });
    }
  }

  it('a user who opened the source with its owner password still gets the source permissions, not more', async () => {
    const input = await makeProtectedPdf({ permissions: { copying: false } });
    const info = (await inspectEncryption(input)) as EncryptionInfo;
    const unlocked = await unlockPdf(input, 'owner-secret');
    expect(unlocked.ok).toBe(true);
    if (!unlocked.ok) return;
    expect(unlocked.passwordKind).toBe('owner');
    const plan = outputProtectionFor(info, 'owner-secret', kindOf(unlocked), 'fresh-open');
    if (!plan.ok) throw new Error('unexpected refusal');
    expect(plan.protection.userPassword).toBe('fresh-open');
    const out = await protectPdf(unlocked.bytes, plan.protection);
    expect((await inspectEncryption(out))?.permissions.copy).toBe(false);
    expect((await readWithPdfjs(out, 'fresh-open')).title).toBe(PROTECTED_FIXTURE.title);
    expect(await pdfjsRefusal(out, 'owner-secret')).toBe('PasswordException');
  });

  it('a PDF that is not protected can be given a new password too (it is just a plain PDF)', async () => {
    const out = await protectPdf(await makeTitledPdf('Plain Title'), protection('pw'));
    expect((await readWithPdfjs(out, 'pw')).title).toBe('Plain Title');
  });
});

// ---------------------------------------------------------------------------------------------
// A tampered source cannot make the output carry plaintext (owner decision: no exemption).
// ---------------------------------------------------------------------------------------------

describe('round trip: a source tampered to look like a signature', () => {
  const kit = { ...DEFAULT_KIT, 'header-left': 'Stamped header' };
  const stampCtx = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };
  const ALL = { printing: 'highResolution', modifying: true, copying: true, annotating: true, fillingForms: true, contentAccessibility: true, documentAssembly: true } as const;
  const NOTE = 'Confidential Review Note Z9';
  const SOURCE_TITLE = 'Source Title Secret Q2';

  /** unlock → stamp → protect, the way the service will run it. */
  async function flow(input: Uint8Array, password: string): Promise<Uint8Array> {
    const info = (await inspectEncryption(input)) as EncryptionInfo;
    const unlocked = await unlockPdf(input, password);
    if (!unlocked.ok) throw new Error('unexpected unlock failure');
    const plan = outputProtectionFor(info, password, kindOf(unlocked));
    if (!plan.ok) throw new Error('unexpected refusal');
    const stamped = await stampPdf(unlocked.bytes, kit, {}, stampCtx);
    return protectPdf(stamped.bytes, plan.protection);
  }

  /** A protected source with a Title and a Text annotation, strings sealed per object like real producers do. */
  async function protectedWithNote(algorithm: 'AES-256' | 'RC4-128'): Promise<{ bytes: Uint8Array; noteRef: PDFRef }> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.setTitle(SOURCE_TITLE);
    const ctx = doc.context;
    const noteRef = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [72, 500, 92, 520], Contents: PDFHexString.fromText(NOTE) }));
    doc.getPage(0).node.addAnnot(noteRef);
    doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret', permissions: ALL, algorithm, allowWeakCryptography: algorithm === 'RC4-128' });
    const security = ctx.security;
    if (!security) throw new Error('encrypt() did not set up the security handler');
    const encryptRef = ctx.trailerInfo.Encrypt;
    for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
      if (ref === encryptRef) continue;
      const fn = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
      if (obj instanceof PDFStream) encryptStrings(obj.dict, fn);
      else if (obj instanceof PDFDict || obj instanceof PDFArray) encryptStrings(obj, fn);
    }
    return { bytes: await doc.save({ useObjectStreams: false }), noteRef };
  }

  async function rawUpdate(source: Uint8Array, change: (raw: PDFDocument) => void): Promise<Uint8Array> {
    // The attacker never has the password: a raw view and an incremental update.
    const raw = await PDFDocument.load(source, { ignoreEncryption: true, forIncrementalUpdate: true, updateMetadata: false });
    change(raw);
    return raw.save({ useObjectStreams: false });
  }

  it('a copy of the encrypted Title planted in a dictionary with /ByteRange and /Contents leaves nothing readable, and the ciphertext is not carried over', async () => {
    const source = await makeProtectedPdf({ algorithm: 'AES-256', objectStreams: false });
    expect(holdsText(source, PROTECTED_FIXTURE.title)).toBe(false);
    let cipherHex = '';
    const tampered = await rawUpdate(source, (raw) => {
      const info = raw.context.lookup(raw.context.trailerInfo.Info, PDFDict);
      const cipher = info.get(PDFName.of('Title'));
      if (!(cipher instanceof PDFHexString)) throw new Error('fixture: the Title is not a hex string');
      cipherHex = hex(cipher.asBytes());
      raw.context.register(raw.context.obj({ ByteRange: [0, 0, 0, 0], Contents: PDFHexString.of(cipherHex) }));
    });
    expect(cipherHex).not.toBe('');

    const out = await flow(tampered, 'user-secret');
    expect(holdsText(out, PROTECTED_FIXTURE.title)).toBe(false);
    const rawOut = await PDFDocument.load(out, { updateMetadata: false, ignoreEncryption: true });
    expect(allStrings(rawOut).some((s) => hex(s.bytes) === cipherHex)).toBe(false);
    // Nothing but the right password reads the title.
    expect(await pdfjsRefusal(out)).toBe('PasswordException');
    expect((await readWithPdfjs(out, 'user-secret')).title).toBe(PROTECTED_FIXTURE.title);
  });

  for (const algorithm of ['RC4-128', 'AES-256'] as const) {
    it(`${algorithm}: /ByteRange [] added to a Text annotation does not leave its comment readable`, async () => {
      const { bytes: source, noteRef } = await protectedWithNote(algorithm);
      expect(holdsText(source, NOTE)).toBe(false);
      const tampered = await rawUpdate(source, (raw) => raw.context.lookup(noteRef, PDFDict).set(PDFName.of('ByteRange'), raw.context.obj([])));
      const out = await flow(tampered, 'user-secret');
      expect(holdsText(out, NOTE)).toBe(false);
      expect(holdsText(out, SOURCE_TITLE)).toBe(false);
      const doc = await PDFDocument.load(out, { updateMetadata: false, throwOnInvalidObject: true, password: 'user-secret' });
      expect(allStrings(doc).some((s) => hex(s.bytes) === hex(PDFHexString.fromText(NOTE).asBytes()))).toBe(true);
    });
  }
});

// ---------------------------------------------------------------------------------------------
// Privacy.
// ---------------------------------------------------------------------------------------------

describe('protectPdf: the password never leaks', () => {
  const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
  let calls: unknown[][] = [];

  beforeEach(() => {
    calls = [];
    for (const method of CONSOLE_METHODS) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void calls.push(args));
  });
  afterEach(() => vi.restoreAllMocks());

  const FORMS = [SECRET, Array.from(SECRET, (c) => `${c}\0`).join(''), hex(new TextEncoder().encode(SECRET))];

  it('the output, the thrown errors and the console never hold the user password; nothing is printed', async () => {
    const out = await protectPdf(await makeRichPlainPdf(), protection(SECRET));
    for (const form of FORMS) expect(includesBytes(out, form), 'password inside the output').toBe(false);
    expect(holdsText(out, SECRET)).toBe(false);

    const errors: unknown[] = [];
    for (const input of [out, new Uint8Array(0), await makeCustomHandlerPdf()]) errors.push(await protectPdf(input, protection(SECRET)).catch((e: unknown) => e));
    vi.stubGlobal('crypto', undefined);
    errors.push(await protectPdf(await makeRichPlainPdf(), protection(SECRET)).catch((e: unknown) => e));
    vi.unstubAllGlobals();
    for (const e of errors) {
      expect(e).toBeInstanceOf(ProtectPdfError);
      expect(inspect(e, { depth: 8 })).not.toContain(SECRET);
      expect((e as Error).message).toMatch(/^(This PDF cannot|No secure random|The protected copy)/);
    }
    for (const args of calls) for (const a of args) expect(inspect(a, { depth: 8 })).not.toContain(SECRET);
    expect(calls).toEqual([]);
  });

  it('a forced self-check failure leaks nothing either', async () => {
    hookEncrypt((_doc, options, real) => real({ ...options, algorithm: 'AES-128' }));
    const error = await protectPdf(await makeRichPlainPdf(), protection(SECRET)).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProtectPdfError);
    expect(inspect(error, { depth: 8 })).not.toContain(SECRET);
    expect(calls).toEqual([]);
  });
});

describe('PDFHexString sanity for the scans', () => {
  it('fromText writes UTF-16BE, which the scan covers', () => {
    expect(holdsText(new TextEncoder().encode(`<${PDFHexString.fromText('Abc').asString()}>`), 'Abc')).toBe(true);
  });
});
