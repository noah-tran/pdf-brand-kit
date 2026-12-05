// Password-protected PDFs: inspect the encryption, unlock a file and protect an output (TRD §5.5.4,
// F17). PURE: bytes in, bytes out; no Obsidian, Node or DOM APIs (only the platform's
// `crypto.getRandomValues` and `crypto.subtle`, and `TextEncoder` and `TextDecoder`).
//
// Security rules for this module (TRD §5.8):
// - The password is only ever handed to the library's `load`. It is never stored, logged, put in a
//   result, or put in an error message: every library error is reduced to a fixed reason code and
//   its message is dropped.
// - Unlocked bytes are returned to the caller and kept nowhere else.
// - Every path that cannot be shown to be correct fails closed (`unsupported` or `damaged`).
// - Protecting never writes a weaker file than asked for: the output is read back before it is
//   returned, and any difference throws (`protectPdf`).
import {
  PDFArray,
  PDFBool,
  PDFContext,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFNumber,
  PDFObjectParser,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  parsePDFAConformanceFromXmp,
  type PDFObject,
} from '@cantoo/pdf-lib';

/** What the owner allows (ISO 32000-1 Table 22). */
export interface PdfPermissions {
  /** `low` is degraded printing: bit 3 set, bit 12 clear. */
  print: 'none' | 'low' | 'high';
  modify: boolean;
  copy: boolean;
  annotate: boolean;
  fillForms: boolean;
  accessibility: boolean;
  assemble: boolean;
}

export interface EncryptionInfo {
  /** Standard security handler with /V 1, 2, 4 or 5 and crypt filters the library can undo. */
  supported: boolean;
  /** false when the user password is empty (owner restrictions only). */
  needsPassword: boolean;
  permissions: PdfPermissions;
  /** At least one permission is denied. */
  restricted: boolean;
}

export type UnlockFailure = 'needs-password' | 'wrong-password' | 'unsupported' | 'damaged';

/** Which password opened the file: its user (open) password or its owner password. */
export type PasswordKind = 'user' | 'owner';

export type UnlockResult =
  | {
      ok: true;
      /** Unlocked, unencrypted PDF; kept in memory only. */
      bytes: Uint8Array;
      /**
       * Which password was typed: `user` when it matches /U (an empty password for an owner-only file
       * included), `owner` when only /O. `none` for a file that is not encrypted. When the check cannot
       * tell, it says `owner`, the answer that asks for more (never fewer) questions downstream.
       */
      passwordKind: PasswordKind | 'none';
    }
  | { ok: false; reason: UnlockFailure };

/**
 * Lenient loads: the unlock path decides itself which invalid objects it tolerates.
 * `throwOnInvalidObject` is left false on purpose: the broken cross-reference stream of an
 * encrypted file (TRD §5.1 item 2) would make a strict load fail. `warnOnInvalidObjects` is off,
 * but the library can still warn to the console with content taken from the file (for example an
 * oversized number); it never has the password.
 */
const RAW_LOAD = { updateMetadata: false, ignoreEncryption: true, warnOnInvalidObjects: false } as const;
const STRICT_LOAD = { updateMetadata: false, throwOnInvalidObject: true, warnOnInvalidObjects: false } as const;

const SAVE_OPTIONS = { useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false } as const;

/** Crypt filter methods the library implements (`buildCipherConstructor`). */
const KNOWN_CRYPT_METHODS = new Set(['/None', '/V2', '/AESV2', '/AESV3']);
const SUPPORTED_VERSIONS = new Set([1, 2, 4, 5]);

const DENIED: PdfPermissions = {
  print: 'none',
  modify: false,
  copy: false,
  annotate: false,
  fillForms: false,
  accessibility: false,
  assemble: false,
};

/** Nothing is known and nothing is allowed: the answer for a handler this plugin cannot read. */
export function unsupportedEncryptionInfo(): EncryptionInfo {
  return { supported: false, needsPassword: true, permissions: { ...DENIED }, restricted: true };
}

function name(key: string): PDFName {
  return PDFName.of(key);
}

/** Map a library error to a reason. Only the fixed library messages are compared; nothing is kept. */
function failureReason(e: unknown): UnlockFailure {
  const message = e instanceof Error ? e.message : '';
  if (message === 'NEEDS PASSWORD') return 'needs-password';
  if (message === 'Password incorrect') return 'wrong-password';
  if (message === 'unknown encryption method' || message === 'unsupported encryption algorithm') return 'unsupported';
  return 'damaged';
}

type Loaded = { doc: PDFDocument } | { reason: UnlockFailure };

async function loadWithPassword(input: Uint8Array, password: string): Promise<Loaded> {
  try {
    return { doc: await PDFDocument.load(input, { updateMetadata: false, warnOnInvalidObjects: false, password }) };
  } catch (e) {
    return { reason: failureReason(e) };
  }
}

/** The raw, undecrypted view of a file: trailer entries and object types. null when unreadable. */
async function loadRaw(input: Uint8Array): Promise<PDFDocument | null> {
  try {
    return await PDFDocument.load(input, RAW_LOAD);
  } catch {
    return null;
  }
}

/** A crypt filter whose method the library implements (`/Identity` means no encryption at all). */
function isCryptFilterSupported(filterName: PDFObject, filters: PDFObject | undefined): boolean {
  if (!(filterName instanceof PDFName)) return false;
  if (filterName === name('Identity')) return true;
  const filter = filters instanceof PDFDict ? filters.lookup(filterName) : undefined;
  if (!(filter instanceof PDFDict)) return false;
  const method = filter.lookup(name('CFM'));
  return method instanceof PDFName && KNOWN_CRYPT_METHODS.has(method.asString());
}

/**
 * Standard security handler, a version and revision the library implements, and crypt filters it
 * understands. The library decrypts strings, streams and embedded files all with the string
 * filter (/StrF), so a file that names a different filter for streams (/StmF) or embedded files
 * (/EFF) would come out wrongly decrypted, with no error. Those files are refused.
 */
function isSupportedHandler(dict: PDFDict): boolean {
  if (dict.lookup(name('Filter')) !== name('Standard')) return false;
  const version = dict.lookup(name('V'));
  const revision = dict.lookup(name('R'));
  if (!(version instanceof PDFNumber) || !SUPPORTED_VERSIONS.has(version.asNumber())) return false;
  if (!(revision instanceof PDFNumber)) return false;
  const v = version.asNumber();
  const r = revision.asNumber();
  if (v < 5 ? r < 2 || r > 4 : r !== 5 && r !== 6) return false;
  if (v < 4) return true;
  const identity = name('Identity');
  const strF = dict.lookup(name('StrF')) ?? identity;
  const stmF = dict.lookup(name('StmF')) ?? identity;
  const eff = dict.lookup(name('EFF')) ?? stmF;
  if (strF !== stmF || eff !== strF) return false;
  return isCryptFilterSupported(strF, dict.lookup(name('CF')));
}

/**
 * A stream with its own /Crypt filter: the library does not apply per-stream crypt filters. Call it
 * on the raw pass and on the decrypted document: an indirect /Filter can live in an encrypted object
 * stream, where only the decrypted document can read it.
 */
function hasCryptFilterStream(doc: PDFDocument): boolean {
  const crypt = name('Crypt');
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream)) continue;
    const filter = obj.dict.lookup(name('Filter'));
    if (filter === crypt) return true;
    if (filter instanceof PDFArray && filter.asArray().some((f) => doc.context.lookup(f) === crypt)) return true;
  }
  return false;
}

/** Permission bits of /P (ISO 32000-1 Table 22, bit 1 is the least significant). */
function readPermissions(dict: PDFDict): PdfPermissions {
  const flags = dict.lookup(name('P'));
  const revision = dict.lookup(name('R'));
  if (!(flags instanceof PDFNumber) || !(revision instanceof PDFNumber)) return { ...DENIED };
  const p = flags.asNumber();
  const bit = (n: number): boolean => (p & (1 << (n - 1))) !== 0;
  if (revision.asNumber() < 3) {
    // Revision 2 has no bits 9 to 12: form filling goes with bit 6, accessibility with copying (5),
    // assembling with modifying (4), and printing is all or nothing.
    return {
      print: bit(3) ? 'high' : 'none',
      modify: bit(4),
      copy: bit(5),
      annotate: bit(6),
      fillForms: bit(6),
      accessibility: bit(5),
      assemble: bit(4),
    };
  }
  return {
    print: bit(3) ? (bit(12) ? 'high' : 'low') : 'none',
    modify: bit(4),
    copy: bit(5),
    annotate: bit(6),
    fillForms: bit(9),
    accessibility: bit(10),
    assemble: bit(11),
  };
}

function isRestricted(p: PdfPermissions): boolean {
  return p.print !== 'high' || !p.modify || !p.copy || !p.annotate || !p.fillForms || !p.accessibility || !p.assemble;
}

/**
 * Read the encryption of a PDF: whether this plugin can open it, whether it needs a password, and
 * what the owner allows. null when the file is not encrypted (or cannot be parsed at all; the
 * strict load of `preflight` reports that). Never throws and never needs a password.
 */
export async function inspectEncryption(input: Uint8Array): Promise<EncryptionInfo | null> {
  const raw = await loadRaw(input);
  if (!raw) return null;
  const entry = raw.context.lookup(raw.context.trailerInfo.Encrypt);
  if (entry === undefined) return hasOrphanEncryptionDict(raw) ? unsupportedEncryptionInfo() : null;
  if (!(entry instanceof PDFDict)) return unsupportedEncryptionInfo();

  const permissions = readPermissions(entry);
  const info = (supported: boolean, needsPassword: boolean): EncryptionInfo => ({
    supported,
    needsPassword,
    permissions,
    restricted: isRestricted(permissions),
  });
  if (!isSupportedHandler(entry) || hasCryptFilterStream(raw)) return info(false, true);

  // Only a load that succeeds proves the empty password is accepted: when the probe fails for any
  // other reason, claiming "no password needed" would be a guess, so the answer is "needs one".
  const probe = await loadWithPassword(input, '');
  if ('doc' in probe) return hasCryptFilterStream(probe.doc) ? info(false, true) : info(true, false);
  if (probe.reason === 'unsupported') return info(false, true);
  return info(true, true);
}

/**
 * An encryption dictionary (Standard handler keys) that the trailer does not point to: the file is
 * encrypted but lost its trailer, so every reader that trusts the trailer sees scrambled data.
 */
function hasOrphanEncryptionDict(doc: PDFDocument): boolean {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.has(name('Filter')) && obj.has(name('O')) && obj.has(name('U')) && obj.has(name('P'))) return true;
  }
  return false;
}

/** Position of the last ASCII `word` in `bytes`, or -1. Searches backwards and copies nothing. */
function lastIndexOfAscii(bytes: Uint8Array, word: string): number {
  for (let i = bytes.length - word.length; i >= 0; i--) {
    let j = 0;
    while (j < word.length && bytes[i + j] === word.charCodeAt(j)) j++;
    if (j === word.length) return i;
  }
  return -1;
}

/** PDF white space (ISO 32000-1 §7.2.3): NUL, tab, LF, FF, CR and space. */
function isPdfWhitespace(byte: number): boolean {
  return byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20;
}

/** White space or a delimiter character ( ) < > [ ] { } / %: what may follow a keyword. */
function endsKeyword(byte: number): boolean {
  return isPdfWhitespace(byte) || '()<>[]{}/%'.includes(String.fromCharCode(byte));
}

function isDigit(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x39;
}

/**
 * True when `bytes` holds an object header at or after `from`: a number, a generation number and
 * `obj`, each separated by one or more white-space characters of any kind (`12 0 obj`,
 * `12
0
obj`, `12	0  obj`), and `obj` followed by white space, a delimiter or the end of the file.
 * Text like "found 2 objects" is not a header.
 */
function hasObjectHeaderFrom(bytes: Uint8Array, from: number): boolean {
  const start = Math.max(from, 0);
  for (let i = start + 4; i + 3 <= bytes.length; i++) {
    if (bytes[i] !== 0x6f || bytes[i + 1] !== 0x62 || bytes[i + 2] !== 0x6a) continue; // "obj"
    if (i + 3 < bytes.length && !endsKeyword(bytes[i + 3]!)) continue;
    // Walk back over the generation number and the object number, each with its white space.
    let at = i;
    let ok = true;
    for (const matches of [isPdfWhitespace, isDigit, isPdfWhitespace, isDigit]) {
      const end = at;
      while (at > start && matches(bytes[at - 1]!)) at--;
      if (at === end) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

/**
 * True when objects follow the last `startxref`, whole or cut off: the file was cut after its last
 * trailer (a linearized first-page trailer or an earlier revision's trailer is followed by objects
 * whose own trailer is gone). The library then silently drops the cut objects. Plain junk after
 * the end of the file does not count; junk that holds something shaped like an object header
 * (`12 0 obj`) does, because a cut object cannot be told from it.
 */
export function isCutAfterLastTrailer(input: Uint8Array): boolean {
  const trailer = lastIndexOfAscii(input, 'startxref');
  return trailer < lastIndexOfAscii(input, 'endobj') || hasObjectHeaderFrom(input, trailer + 1);
}

/**
 * True for a file that a strict load accepted although it lost its encryption: it still carries an
 * encryption dictionary that nothing points to, or it was cut after its last trailer. Without the
 * trailer the library cannot tell the file is encrypted and treats scrambled streams as plain, so
 * such a file must never be stamped.
 */
export function lostEncryption(doc: PDFDocument, input: Uint8Array): boolean {
  return hasOrphanEncryptionDict(doc) || isCutAfterLastTrailer(input);
}

function isXRefStream(obj: PDFObject | undefined): boolean {
  return obj instanceof PDFStream && obj.dict.lookup(name('Type')) === name('XRef');
}

/**
 * Workaround A for the library's cross-reference stream bug (TRD §5.1 item 2, §5.5.4). The
 * decrypting parse also "decrypts" the cross-reference stream, which the standard never
 * encrypts. That leaves an invalid object and drops the trailer's /Info and /ID. The raw pass has
 * them right, so restore both and drop the broken stream. Any other invalid object is damage.
 * Returns false when the file must be refused.
 */
function applyXRefWorkaround(doc: PDFDocument, raw: PDFDocument, encryptMetadata: boolean): boolean {
  const trailer = doc.context.trailerInfo;
  const rawTrailer = raw.context.trailerInfo;
  if (!encryptMetadata) restoreMetadata(doc, raw);
  // The dictionary of a cross-reference stream is never encrypted, but the decrypting parse decrypts
  // its strings: /ID and a direct /Info would come out as decrypted plaintext, which is written raw
  // and can add trailer keys. So both always come from the raw pass, where they are as the file has them.
  // /Info: a reference is the same in both passes (its dictionary is the decrypted one); a direct
  // dictionary is the raw one.
  if (!(trailer.Info instanceof PDFRef)) {
    const info = rawTrailer.Info;
    trailer.Info = info instanceof PDFRef ? (doc.context.lookup(info) instanceof PDFDict ? info : undefined) : info instanceof PDFDict ? info : undefined;
  }
  // /ID strings are never encrypted, and in a cross-reference stream the array is direct.
  trailer.ID = rawTrailer.ID instanceof PDFArray ? rawTrailer.ID : undefined;

  const broken: PDFRef[] = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFInvalidObject)) continue;
    if (!isXRefStream(raw.context.lookup(ref))) return false;
    broken.push(ref);
  }
  for (const ref of broken) doc.context.delete(ref);

  // Without the trailer's /Root the decrypting parse picks a catalog by scanning, the one with the
  // highest object number. That must be the catalog the trailer names, and the only one when a
  // cross-reference stream was lost, or an appended decoy catalog would replace the real document.
  if (!(rawTrailer.Root instanceof PDFRef) || String(trailer.Root) !== String(rawTrailer.Root)) return false;
  if (broken.length > 0 && countCatalogs(doc) !== 1) return false;
  return true;
}

function countCatalogs(doc: PDFDocument): number {
  let count = 0;
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFDict && obj.lookup(name('Type')) === name('Catalog')) count++;
  }
  return count;
}

/**
 * With /EncryptMetadata false the document's XMP stream is stored in the clear, but the library
 * decrypts it anyway and ruins it. The raw pass has the right bytes: put that object back.
 */
function restoreMetadata(doc: PDFDocument, raw: PDFDocument): void {
  const ref = doc.catalog.get(name('Metadata'));
  if (!(ref instanceof PDFRef)) return;
  const original = raw.context.lookup(ref);
  if (original instanceof PDFStream) doc.context.assign(ref, original);
}

/** The output is plain: no /Encrypt in the trailer and no orphaned encryption dictionary. */
function removeEncryption(doc: PDFDocument, raw: PDFDocument): void {
  for (const entry of [doc.context.trailerInfo.Encrypt, raw.context.trailerInfo.Encrypt]) {
    if (entry instanceof PDFRef) doc.context.delete(entry);
  }
  delete doc.context.trailerInfo.Encrypt;
}

// ---------------------------------------------------------------------------------------------
// Which password was typed (the library loads with either and does not say which one matched).
//
// The user password check of the library (`CipherTransformFactory`), repeated here so that it can be
// told apart from the owner password: revisions 2 to 4 with MD5 and RC4 (Algorithms 2, 4 and 5 of
// ISO 32000-1, pure JS below), revisions 5 and 6 with SHA-2 and AES through Web Crypto (Algorithms
// 2.B and 11 of ISO 32000-2). The password is only turned into bytes and hashed; it is never stored,
// logged or put in an error, and every failure is reduced to a fixed answer.
// ---------------------------------------------------------------------------------------------

/** ISO 32000-1 Algorithm 2 step (a): the padding string. */
const PASSWORD_PADDING = new Uint8Array([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c,
  0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const MD5_SHIFTS = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
const MD5_CONSTANTS = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

/** RFC 1321. */
function md5(data: Uint8Array): Uint8Array {
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  const bits = data.length * 8;
  view.setUint32(padded.length - 8, bits >>> 0, true);
  view.setUint32(padded.length - 4, Math.floor(bits / 2 ** 32), true);
  let a0 = 0x67452301;
  let b0 = 0xefcdab89 | 0;
  let c0 = 0x98badcfe | 0;
  let d0 = 0x10325476;
  for (let offset = 0; offset < padded.length; offset += 64) {
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const sum = (a + f + MD5_CONSTANTS[i]! + view.getUint32(offset + g * 4, true)) | 0;
      const shift = MD5_SHIFTS[(i >> 4) * 4 + (i % 4)]!;
      a = d;
      d = c;
      c = b;
      b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  [a0, b0, c0, d0].forEach((word, i) => outView.setUint32(i * 4, word >>> 0, true));
  return out;
}

/** RC4 (the same function encrypts and decrypts). */
function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + s[i]! + key[i % key.length]!) & 0xff;
    [s[i], s[j]] = [s[j]!, s[i]!];
  }
  const out = new Uint8Array(data.length);
  for (let n = 0, a = 0, b = 0; n < data.length; n++) {
    a = (a + 1) & 0xff;
    b = (b + s[a]!) & 0xff;
    [s[a], s[b]] = [s[b]!, s[a]!];
    out[n] = data[n]! ^ s[(s[a]! + s[b]!) & 0xff]!;
  }
  return out;
}

/** One byte per UTF-16 code unit, low byte only: what the library does for revisions 2 to 5. */
function latin1Bytes(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) out[i] = text.charCodeAt(i);
  return out;
}

/** UTF-8 (ISO 32000-2 §7.6.4.3.3), or raw code units for a string with a lone surrogate, as the library does for revision 6. */
function utf8Bytes(text: string): Uint8Array {
  try {
    void encodeURIComponent(text);
  } catch {
    return latin1Bytes(text);
  }
  return new TextEncoder().encode(text);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function padPassword(password: Uint8Array): Uint8Array {
  const out = new Uint8Array(32);
  const n = Math.min(32, password.length);
  out.set(password.subarray(0, n));
  out.set(PASSWORD_PADDING.subarray(0, 32 - n), n);
  return out;
}

interface StandardParams {
  revision: number;
  /** The file key length in bytes. */
  keyBytes: number;
  /** /O and /U, the first 32 bytes. */
  owner: Uint8Array;
  user: Uint8Array;
  flags: number;
  fileId: Uint8Array;
  encryptMetadata: boolean;
}

/** Algorithms 2 and 4/5: does `password` (as bytes, any length) open the file as its user password? Revisions 2 to 4. */
function matchesUserR234(password: Uint8Array, p: StandardParams): boolean {
  const flags = new Uint8Array([p.flags & 0xff, (p.flags >> 8) & 0xff, (p.flags >> 16) & 0xff, (p.flags >>> 24) & 0xff]);
  const noMetadata = p.revision >= 4 && !p.encryptMetadata ? new Uint8Array([0xff, 0xff, 0xff, 0xff]) : new Uint8Array(0);
  let hash = md5(concatBytes(padPassword(password), p.owner, flags, p.fileId, noMetadata));
  if (p.revision >= 3) for (let i = 0; i < 50; i++) hash = md5(hash.subarray(0, p.keyBytes));
  const key = hash.subarray(0, p.keyBytes);
  let expected: Uint8Array;
  if (p.revision >= 3) {
    expected = rc4(key, md5(concatBytes(PASSWORD_PADDING, p.fileId)));
    const derived = new Uint8Array(key.length);
    for (let i = 1; i <= 19; i++) {
      for (let k = 0; k < key.length; k++) derived[k] = key[k]! ^ i;
      expected = rc4(derived, expected);
    }
  } else {
    expected = rc4(key, PASSWORD_PADDING);
  }
  return p.user.length >= expected.length && sameBytes(p.user.subarray(0, expected.length), expected);
}

async function digest(subtle: SubtleCrypto, algorithm: 'SHA-256' | 'SHA-384' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> {
  // `new Uint8Array(x)` copies into a plain ArrayBuffer, which is what Web Crypto's types ask for.
  return new Uint8Array(await subtle.digest(algorithm, new Uint8Array(data)));
}

/** AES-128-CBC without padding: the cipher text of the first `data.length` bytes (Web Crypto always pads, the last block is dropped). */
async function aesCbcNoPadding(subtle: SubtleCrypto, key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await subtle.importKey('raw', new Uint8Array(key), 'AES-CBC', false, ['encrypt']);
  const out = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(iv) }, cryptoKey, new Uint8Array(data)));
  return out.subarray(0, data.length);
}

/** ISO 32000-2 Algorithm 2.B (revision 6), as the library computes it. */
async function hashRevision6(subtle: SubtleCrypto, password: Uint8Array, input: Uint8Array, userBytes: Uint8Array): Promise<Uint8Array> {
  let k = (await digest(subtle, 'SHA-256', input)).subarray(0, 32);
  let lastByte = 0;
  for (let round = 0; round < 64 || lastByte > round - 32; round++) {
    const unit = concatBytes(password, k, userBytes);
    const repeated = new Uint8Array(unit.length * 64);
    for (let i = 0; i < 64; i++) repeated.set(unit, i * unit.length);
    const e = await aesCbcNoPadding(subtle, k.subarray(0, 16), k.subarray(16, 32), repeated);
    // The first 16 bytes as a big-endian number modulo 3 equal their sum modulo 3 (256 = 1 mod 3).
    const remainder = e.subarray(0, 16).reduce((sum, byte) => sum + byte, 0) % 3;
    k = await digest(subtle, remainder === 0 ? 'SHA-256' : remainder === 1 ? 'SHA-384' : 'SHA-512', e);
    lastByte = e[e.length - 1]!;
  }
  return k.subarray(0, 32);
}

/** Revisions 5 and 6 (V 5), ISO 32000-2 Algorithm 11: does `password` (as bytes) match /U? */
async function matchesUserRevision56(subtle: SubtleCrypto, revision: number, password: Uint8Array, userEntry: Uint8Array): Promise<boolean> {
  const pw = password.subarray(0, 127);
  const input = concatBytes(pw, userEntry.subarray(32, 40));
  const hash = revision === 6 ? await hashRevision6(subtle, pw, input, new Uint8Array(0)) : await digest(subtle, 'SHA-256', input);
  return sameBytes(hash, userEntry.subarray(0, 32));
}

function entryBytes(dict: PDFDict, key: string): Uint8Array | undefined {
  const value = dict.lookup(name(key));
  return isStringObject(value) ? value.asBytes() : undefined;
}

function entryNumber(dict: PDFDict, key: string): number | undefined {
  const value = dict.lookup(name(key));
  return value instanceof PDFNumber ? value.asNumber() : undefined;
}

/** The file key length in bits, the way the library derives it; undefined when it cannot be derived. */
function keyLengthBits(dict: PDFDict, version: number): number | undefined {
  let length = entryNumber(dict, 'Length');
  if (!length) {
    if (version <= 3) return 40;
    const filters = dict.lookup(name('CF'));
    const stream = dict.lookup(name('StmF'));
    if (!(filters instanceof PDFDict) || !(stream instanceof PDFName)) return undefined;
    const handler = filters.lookup(stream);
    length = (handler instanceof PDFDict ? entryNumber(handler, 'Length') : undefined) || 128;
    if (length < 40) length <<= 3;
  }
  return Number.isInteger(length) && length >= 40 && length % 8 === 0 ? length : undefined;
}

/** Does `password` match the file's /U, the user (open) password? Mirrors the library's first check. */
async function matchesUserPassword(entry: PDFDict, raw: PDFDocument, password: string): Promise<boolean> {
  const version = entryNumber(entry, 'V');
  const revision = entryNumber(entry, 'R');
  const owner = entryBytes(entry, 'O');
  const user = entryBytes(entry, 'U');
  if (version === undefined || revision === undefined || !owner || !user) return false;

  if (version === 5) {
    const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
    if (!subtle) return false;
    return matchesUserRevision56(subtle, revision, revision === 6 ? utf8Bytes(password) : latin1Bytes(password), user);
  }

  const bits = keyLengthBits(entry, version);
  const ids = raw.context.lookup(raw.context.trailerInfo.ID);
  const id = ids instanceof PDFArray ? ids.lookup(0) : undefined;
  const flags = entryNumber(entry, 'P');
  if (bits === undefined || !isStringObject(id) || flags === undefined) return false;
  return matchesUserR234(latin1Bytes(password), {
    revision,
    keyBytes: bits >> 3,
    owner: owner.subarray(0, 32),
    user: user.subarray(0, 32),
    flags,
    fileId: id.asBytes(),
    encryptMetadata: version >= 4 && entry.lookup(name('EncryptMetadata')) !== PDFBool.False,
  });
}

/**
 * AES-CBC without padding, the decrypting direction. Web Crypto only decrypts with PKCS#7 padding, so
 * a block that decrypts to a full block of padding is appended (it is the encryption of that padding
 * block with the last cipher block as the IV) and drops out again. `data` is whole blocks.
 */
async function aesCbcDecryptNoPadding(subtle: SubtleCrypto, key: Uint8Array, iv: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const cryptoKey = await subtle.importKey('raw', new Uint8Array(key), 'AES-CBC', false, ['encrypt', 'decrypt']);
  const padding = new Uint8Array(16).fill(16);
  const closing = new Uint8Array(await subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(data.subarray(data.length - 16)) }, cryptoKey, padding)).subarray(0, 16);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-CBC', iv: new Uint8Array(iv) }, cryptoKey, new Uint8Array(concatBytes(data, closing))));
}

/**
 * The 32-byte file key of a revision 6 file (ISO 32000-2 Algorithm 2.A): the typed password has to
 * be the user password (it matches /U, the file key is /UE decrypted) or the owner password (it
 * matches /O, the file key is /OE decrypted). undefined when it is neither, or the entries are odd.
 */
async function fileKeyRevision6(subtle: SubtleCrypto, entry: PDFDict, password: Uint8Array): Promise<Uint8Array | undefined> {
  const user = entryBytes(entry, 'U');
  const owner = entryBytes(entry, 'O');
  const userKey = entryBytes(entry, 'UE');
  const ownerKey = entryBytes(entry, 'OE');
  if (!user || !owner || !userKey || !ownerKey || user.length < 48 || owner.length < 48 || userKey.length < 32 || ownerKey.length < 32) return undefined;
  const pw = password.subarray(0, 127);
  const none = new Uint8Array(0);
  const zeros = new Uint8Array(16);
  if (sameBytes(await hashRevision6(subtle, pw, concatBytes(pw, user.subarray(32, 40)), none), user.subarray(0, 32))) {
    const intermediate = await hashRevision6(subtle, pw, concatBytes(pw, user.subarray(40, 48)), none);
    return aesCbcDecryptNoPadding(subtle, intermediate, zeros, userKey.subarray(0, 32));
  }
  const user48 = user.subarray(0, 48);
  if (sameBytes(await hashRevision6(subtle, pw, concatBytes(pw, owner.subarray(32, 40), user48), user48), owner.subarray(0, 32))) {
    const intermediate = await hashRevision6(subtle, pw, concatBytes(pw, owner.subarray(40, 48), user48), user48);
    return aesCbcDecryptNoPadding(subtle, intermediate, zeros, ownerKey.subarray(0, 32));
  }
  return undefined;
}

/**
 * Revision 6 authenticates the permissions: /Perms is the permission flags, the marker "adb" and the
 * metadata flag in one AES block under the file key (ISO 32000-2 Algorithm 13). The library never
 * looks at it, so an edited /P (granting modify, say) would be believed. The block must decrypt
 * to the same flags as /P (a little-endian 32-bit integer in its first four bytes) and carry the
 * marker. Files of other revisions have no /Perms ('ok'). A revision 6 file whose /Perms is missing
 * or not 16 bytes, whose password matches neither /U nor /O, or whose block disagrees with /P is
 * 'damaged'. The check does not degrade the way `classifyPassword` does: the library derives revision 6
 * keys without Web Crypto, so a file can unlock where this check cannot run (no Web Crypto, or a call
 * throws), and believing /P then would be the very hole it closes. That case is 'unsupported', never 'ok'.
 * The length checks come before any Web Crypto call, so bad /Perms content is 'damaged' in every environment.
 */
async function checkPermissions(entry: PDFDict, password: string): Promise<'ok' | 'damaged' | 'unsupported'> {
  if (entryNumber(entry, 'V') !== 5 || entryNumber(entry, 'R') !== 6) return 'ok';
  const flags = entryNumber(entry, 'P');
  const perms = entryBytes(entry, 'Perms');
  if (flags === undefined || !perms || perms.length !== 16) return 'damaged';
  const subtle = typeof crypto === 'undefined' ? undefined : crypto.subtle;
  if (!subtle) return 'unsupported';
  try {
    const key = await fileKeyRevision6(subtle, entry, utf8Bytes(password));
    if (!key || key.length !== 32) return 'damaged';
    const block = await aesCbcDecryptNoPadding(subtle, key, new Uint8Array(16), perms);
    const stored = new DataView(block.buffer, block.byteOffset, 16).getInt32(0, true);
    return stored === (flags | 0) && block[9] === 0x61 && block[10] === 0x64 && block[11] === 0x62 ? 'ok' : 'damaged'; // "adb"
  } catch {
    return 'unsupported';
  }
}

/**
 * Which password the library just accepted. `user` only when the password is shown to match /U;
 * anything else it accepted can only be the owner password, so /O is not recomputed (it could not
 * change the answer). When the check cannot run (no Web Crypto for revisions 5 and 6, an odd
 * /Encrypt dictionary) or a bug in this mirror of the library makes it miss, the answer is the
 * cautious `owner`: the caller then asks for a new open password instead of reusing the typed one.
 * Never throws; no error text is kept.
 */
async function classifyPassword(entry: PDFDict, raw: PDFDocument, password: string): Promise<PasswordKind> {
  try {
    return (await matchesUserPassword(entry, raw, password)) ? 'user' : 'owner';
  } catch {
    return 'owner';
  }
}

/** "12 0": the key of an indirect object. */
function refKey(ref: PDFRef): string {
  return `${ref.objectNumber} ${ref.generationNumber}`;
}

function isContainerStream(obj: PDFObject | undefined): boolean {
  if (!(obj instanceof PDFStream)) return false;
  const type = obj.dict.lookup(name('Type'));
  return type === name('ObjStm') || type === name('XRef');
}

/**
 * The objects held in the object streams of `doc`, parsed again on their own and written as text,
 * by "num gen". Only the keys in `wanted` are parsed. The decrypting parse reads these members with
 * no decryption of their own (the stream was decrypted as a whole), so they are already right.
 */
function objectStreamMembers(doc: PDFDocument, wanted: Set<string>): Map<string, string[]> {
  const members = new Map<string, string[]>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || obj.dict.lookup(name('Type')) !== name('ObjStm')) continue;
    const first = obj.dict.lookup(name('First'));
    const count = obj.dict.lookup(name('N'));
    if (!(first instanceof PDFNumber) || !(count instanceof PDFNumber)) continue;
    const data = decodePDFRawStream(obj).decode();
    const header = new TextDecoder('latin1').decode(data.subarray(0, first.asNumber())).match(/\d+/g) ?? [];
    const scratch = PDFContext.create();
    for (let i = 0; i + 1 < header.length && i / 2 < count.asNumber(); i += 2) {
      const key = `${Number(header[i])} 0`;
      if (!wanted.has(key)) continue;
      const parsed = PDFObjectParser.forBytes(data.subarray(first.asNumber() + Number(header[i + 1])), scratch).parseObject();
      members.set(key, [...(members.get(key) ?? []), parsed.toString()]);
    }
  }
  return members;
}

/**
 * Workaround C for the library's literal string bug (TRD §5.5.4). The decrypting parse
 * keeps a decrypted literal string of a top-level object as raw bytes inside a string that is
 * supposed to hold the escaped form (`PDFString.of(arrayAsString(decrypted))`). Written back, the
 * bytes are read as PDF syntax: a parenthesis breaks the file, a backslash eats the next
 * character, UTF-16 text comes out garbled, and a crafted value can add keys to a dictionary. Every
 * such string becomes a hex string of its bytes, which has no syntax to misread.
 *
 * Strings of objects that came out of an object stream are left alone: nothing decrypts those one
 * by one, so they are right. An object number can exist at top level and in a stream (an update
 * that replaced it); the later one wins in the parse, so the object is compared with the stream's
 * own copy to tell which one it is.
 */
function repairDecryptedLiterals(doc: PDFDocument, raw: PDFDocument): void {
  const encryptRef = raw.context.trailerInfo.Encrypt;
  // Object numbers the raw pass reads at top level: the only ones the library decrypts one by one.
  const topLevel = new Set<string>();
  for (const [ref, obj] of raw.context.enumerateIndirectObjects()) if (!isContainerStream(obj)) topLevel.add(refKey(ref));

  const pending: Array<[PDFRef, PDFObject]> = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (encryptRef instanceof PDFRef && refKey(ref) === refKey(encryptRef)) continue;
    if (isContainerStream(obj) || !topLevel.has(refKey(ref))) continue;
    pending.push([ref, obj]);
  }
  const members = objectStreamMembers(doc, new Set(pending.map(([ref]) => refKey(ref))));

  const hex = (value: StringObject): PDFObject | void => {
    if (value instanceof PDFString) return PDFHexString.of(toHex(latin1Bytes(value.asString())));
  };
  for (const [ref, obj] of pending) {
    if (!(obj instanceof PDFStream) && members.get(refKey(ref))?.includes(obj.toString())) continue;
    if (obj instanceof PDFString) {
      doc.context.assign(ref, PDFHexString.of(toHex(latin1Bytes(obj.asString()))));
      continue;
    }
    const root = containerOf(obj);
    if (root) mapStrings(root, hex);
  }
}

async function unlock(input: Uint8Array, password: string): Promise<UnlockResult> {
  const raw = await loadRaw(input);
  if (!raw) return { ok: false, reason: 'damaged' };
  const entry = raw.context.lookup(raw.context.trailerInfo.Encrypt);
  if (entry === undefined) {
    // Nothing to unlock, if the trailer is right. A truncated or damaged encrypted file can lose its
    // trailer and look like this too: it must pass the strict load that stamping will use, and it
    // must not still carry an encryption dictionary that nothing points to.
    const plain = await PDFDocument.load(input, STRICT_LOAD);
    if (lostEncryption(plain, input)) return { ok: false, reason: 'damaged' };
    return { ok: true, bytes: input, passwordKind: 'none' };
  }
  if (!(entry instanceof PDFDict) || !isSupportedHandler(entry) || hasCryptFilterStream(raw)) {
    return { ok: false, reason: 'unsupported' };
  }
  // The lenient decrypting load silently drops objects that were cut off, and an earlier trailer
  // (linearized first page, previous revision) can still name /Encrypt: refuse such a file.
  if (isCutAfterLastTrailer(input)) return { ok: false, reason: 'damaged' };

  const loaded = await loadWithPassword(input, password);
  if ('reason' in loaded) return { ok: false, reason: loaded.reason };
  const doc = loaded.doc;
  if (hasCryptFilterStream(doc)) return { ok: false, reason: 'unsupported' };
  repairDecryptedLiterals(doc, raw);
  // An edited /P on a revision 6 file would otherwise be believed: the library does not check /Perms.
  const permissions = await checkPermissions(entry, password);
  if (permissions !== 'ok') return { ok: false, reason: permissions };
  const passwordKind = await classifyPassword(entry, raw, password);

  // /EncryptMetadata only exists from V 4; below that the library's decryption of the XMP is right.
  const version = entry.lookup(name('V'));
  const encryptMetadata = !(version instanceof PDFNumber && version.asNumber() >= 4 && entry.lookup(name('EncryptMetadata')) === PDFBool.False);
  if (!applyXRefWorkaround(doc, raw, encryptMetadata)) return { ok: false, reason: 'damaged' };
  const pageCount = doc.getPageCount();
  removeEncryption(doc, raw);
  const bytes = await doc.save(SAVE_OPTIONS);

  // Self-check: what leaves this function reloads strictly, with no password, and has every page.
  const check = await PDFDocument.load(bytes, STRICT_LOAD);
  if (check.context.lookup(check.context.trailerInfo.Encrypt) !== undefined || check.getPageCount() !== pageCount) {
    return { ok: false, reason: 'damaged' };
  }
  return { ok: true, bytes, passwordKind };
}

/**
 * Unlock a protected PDF with its user or owner password (`''` for a file with an empty user
 * password). The result is an unencrypted PDF that keeps Title, Author, bookmarks, links, named
 * destinations and /ID. A file that is not encrypted comes back unchanged. Never throws; the
 * result names only a reason, never the password or a library message.
 *
 * What the permissions allow is not decided here: the caller decides from `inspectEncryption` (TRD §5.5.4,
 * policy D12). The one check made is that of a revision 6 file, whose /Perms must agree with /P; a
 * file where it does not is 'damaged', and one where it cannot run (no Web Crypto) is 'unsupported'.
 * `passwordKind` says which password was typed (user or owner), found by checking it
 * against /U only (what the library accepted and /U does not match is the owner password); the
 * library does not report that.
 */
export async function unlockPdf(input: Uint8Array, password: string): Promise<UnlockResult> {
  try {
    return await unlock(input, password);
  } catch {
    return { ok: false, reason: 'damaged' };
  }
}

// ---------------------------------------------------------------------------------------------
// Protecting an output (workaround B for the library's string bug, TRD §5.1 item 3, §5.5.4).
//
// `encrypt()` followed by `save()` encrypts streams only, never strings, so a file written that way
// shows garbage in the Title, the outline and the links, and (worse for this module) would leave
// metadata readable in a file that claims to be protected. `protectPdf` encrypts every string
// itself with the library's public `getEncryptFn` and saves without object streams, so that every
// object is a top-level object whose strings and stream data are both encrypted with its own key.
// ---------------------------------------------------------------------------------------------

/** What the protected output asks for: the open password and the permissions to write into /P. */
export interface OutputProtection {
  /** The password that opens the copy. `''` makes an owner-only file (no password to open). */
  userPassword: string;
  permissions: PdfPermissions;
}

/**
 * Why `protectPdf` refused or failed. `input`: not a plain PDF this module can protect completely;
 * `unavailable`: no secure random source for the owner password; `failed`: the library failed or
 * the read-back of the output found a difference. In every case no bytes are returned.
 */
export type ProtectFailure = 'input' | 'unavailable' | 'failed';

const PROTECT_MESSAGES: Record<ProtectFailure, string> = {
  input: 'This PDF cannot be password-protected completely, so no protected copy was written.',
  unavailable: 'No secure random source is available, so no protected copy was written.',
  failed: 'The protected copy could not be verified, so it was not written.',
};

/** `input` with its own wording: a PDF/A file cannot be encrypted (PDF/A forbids it). */
export const PDFA_PROTECT_MESSAGE = 'This PDF claims PDF/A conformance, which forbids encryption, so no protected copy was written.';

/** Thrown by `protectPdf`. Only a fixed message and a reason code: never the password, never a library message. */
export class ProtectPdfError extends Error {
  readonly reason: ProtectFailure;
  constructor(reason: ProtectFailure, message: string = PROTECT_MESSAGES[reason]) {
    super(message);
    this.name = 'ProtectPdfError';
    this.reason = reason;
  }
}

/** D12: the owner of the original forbids changes, so the PDF is never stamped. */
export const MODIFY_DENIED_MESSAGE = 'The owner of this PDF does not allow changes, so it cannot be stamped.';

/** Which features the source's owner allows (D29): each needs more than the stamp's own permission. */
export interface FeaturePermissions {
  /** Draw the stamp: the page content changes, so it needs modify (bit 4). */
  stamp: boolean;
  /** Shrink the page to make room for the bands: it also moves annotations, so it needs annotate (bit 6) too. */
  shrink: boolean;
  /** The cover feature: it needs assemble (bit 11) on top of modify (owner decision). */
  cover: boolean;
}

/**
 * What each feature may do to `source`, from its permission flags. `null` (a file that is not
 * encrypted) allows everything; a handler this plugin cannot read allows nothing, whatever /P says.
 * The stamp needs modify; shrinking also needs annotate, and covering also needs assemble (D29).
 */
export function featurePermissions(source: EncryptionInfo | null): FeaturePermissions {
  if (source === null) return { stamp: true, shrink: true, cover: true };
  if (!source.supported) return { stamp: false, shrink: false, cover: false };
  const { modify, annotate, assemble } = source.permissions;
  return { stamp: modify, shrink: modify && annotate, cover: modify && assemble };
}

/**
 * Two passwords that a source's handler cannot tell apart (D28). A handler reads only the start of a
 * password: revisions 2 to 4 the first 32 bytes (low byte of each code unit, padded), revision 5 the
 * first 127 such bytes, revision 6 the first 127 UTF-8 bytes (or, when the password holds a lone
 * surrogate, the same low bytes as the earlier revisions). So the owner password with anything added
 * after its 32nd character opens the source as its owner too. `EncryptionInfo` does not carry the
 * revision, so both readings are tried. Two passwords that agree in the first 127 low bytes always
 * agree in the padded first 32, so the first test covers revisions 2 to 5 (and refuses a few
 * passwords the handler of revision 5 would still tell apart, which only asks the user for another
 * one). The second covers revision 6: a lone surrogate makes one password read as low bytes and
 * the other as UTF-8, so two different strings can be the same bytes ("Owner-é" is C3 A9 only
 * as UTF-8, "Owner-Ã\uDCA9" is C3 A9 as low bytes).
 */
function readsAsSamePassword(a: string, b: string): boolean {
  return (
    sameBytes(padPassword(latin1Bytes(a)), padPassword(latin1Bytes(b))) ||
    sameBytes(utf8Bytes(a).subarray(0, 127), utf8Bytes(b).subarray(0, 127))
  );
}

export type ProtectionPlan =
  | { ok: true; protection: OutputProtection }
  | { ok: false; reason: 'unsupported' | 'modify-denied' | 'needs-password' | 'needs-open-password' | 'open-password-is-owner' };

/**
 * The protection policy of TRD §5.5.4 (D12, D13) for a source file: refuse when changes are forbidden,
 * otherwise AES-256 with the source's own permissions and an open password. A source that needs a
 * password never gets an empty one: the copy would open without the password the original asks for.
 * The plugin never removes or relaxes a restriction.
 *
 * The open password of the copy is:
 * - `''` for an owner-only source (it asks for none; `newOpenPassword` is not used);
 * - the typed password, when it was the source's user password (`passwordKind` `user`);
 * - `newOpenPassword`, when the typed password was the owner password: that password is the key to
 *   the source's full owner rights, and the open password of a copy is shared with whoever reads
 *   it, so the user must choose a new one.
 *   Without one the plan is `needs-open-password` (the caller asks, then calls again). An empty
 *   `newOpenPassword` counts as not given. A new open password that equals the typed owner password,
 *   or that the source's handler reads as the same, is refused (`open-password-is-owner`, D28): it would
 *   hand that key to every reader of the copy.
 */
export function outputProtectionFor(
  source: EncryptionInfo,
  typedPassword: string,
  passwordKind: PasswordKind,
  newOpenPassword?: string,
): ProtectionPlan {
  if (!source.supported) return { ok: false, reason: 'unsupported' };
  if (!featurePermissions(source).stamp) return { ok: false, reason: 'modify-denied' };
  if (source.needsPassword && typedPassword === '') return { ok: false, reason: 'needs-password' };
  let userPassword = '';
  if (source.needsPassword) {
    if (passwordKind === 'owner') {
      if (!newOpenPassword) return { ok: false, reason: 'needs-open-password' };
      if (readsAsSamePassword(newOpenPassword, typedPassword)) return { ok: false, reason: 'open-password-is-owner' };
      userPassword = newOpenPassword;
    } else {
      userPassword = typedPassword;
    }
  }
  return { ok: true, protection: { userPassword, permissions: { ...source.permissions } } };
}

/** D12: protection may be turned off only when the source denies nothing. */
export function mayDropProtection(source: EncryptionInfo): boolean {
  return source.supported && !source.restricted;
}

type StringObject = PDFString | PDFHexString;
type Container = PDFDict | PDFArray;
type EncryptFn = (bytes: Uint8Array) => Uint8Array;
interface Security {
  getEncryptFn(objectNumber: number, generationNumber: number): EncryptFn;
}

function isStringObject(value: PDFObject | undefined): value is StringObject {
  return value instanceof PDFString || value instanceof PDFHexString;
}

/** The dictionary or array that holds an indirect object's direct values (a stream's own dictionary included). */
function containerOf(obj: PDFObject): Container | null {
  if (obj instanceof PDFStream) return obj.dict;
  if (obj instanceof PDFDict || obj instanceof PDFArray) return obj;
  return null;
}

/**
 * Visit every string held directly in `root`, through nested direct dictionaries and arrays (no
 * recursion, so a deeply nested file cannot exhaust the stack). Strings behind a reference belong to
 * their own indirect object. `visit` may return a replacement. No string is exempt: a signature's
 * /Contents is sealed like every other (owner decision: the standard leaves it in the clear, but a
 * dictionary that merely looks like a signature must not be able to carry plaintext or move a
 * ciphertext out of the file, and a full rewrite voids the signature anyway).
 */
function mapStrings(root: Container, visit: (value: StringObject) => PDFObject | void): void {
  const pending: Container[] = [root];
  for (let node = pending.pop(); node; node = pending.pop()) {
    if (node instanceof PDFDict) {
      for (const [key, value] of node.entries()) {
        if (isStringObject(value)) {
          const next = visit(value);
          if (next) node.set(key, next);
        } else if (value instanceof PDFDict || value instanceof PDFArray) {
          pending.push(value);
        }
      }
    } else {
      for (let i = 0; i < node.size(); i++) {
        const value = node.get(i);
        if (isStringObject(value)) {
          const next = visit(value);
          if (next) node.set(i, next);
        } else if (value instanceof PDFDict || value instanceof PDFArray) {
          pending.push(value);
        }
      }
    }
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Encrypt every string of every indirect object (except the new /Encrypt dictionary) with that
 * object's own key: strings inside stream dictionaries, arrays and nested dictionaries, and
 * objects that are a bare string. The save below uses no object streams, so no string is left to
 * be encrypted as part of one.
 */
function encryptAllStrings(doc: PDFDocument, security: Security): void {
  const ctx = doc.context;
  const encryptRef = ctx.trailerInfo.Encrypt;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (encryptRef instanceof PDFRef && ref.objectNumber === encryptRef.objectNumber) continue;
    const encrypt = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    const seal = (value: StringObject): PDFHexString => PDFHexString.of(toHex(encrypt(value.asBytes())));
    if (isStringObject(obj)) {
      ctx.assign(ref, seal(obj));
      continue;
    }
    const root = containerOf(obj);
    if (root) mapStrings(root, seal);
  }
}

function hasInvalidObject(doc: PDFDocument): boolean {
  for (const [, obj] of doc.context.enumerateIndirectObjects()) if (obj instanceof PDFInvalidObject) return true;
  return false;
}

/** A 32-bit FNV-1a of the bytes, mixed with their length. For the read-back only, not a security hash. */
function fnv1a(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193);
  return (h ^ bytes.length) >>> 0;
}

/**
 * Per indirect object: how many strings, an order-independent hash of them, and the length of the
 * stream data. Taken from the plain document before encryption and from the decrypted output after
 * it: they must agree, or a string was encrypted twice, with the wrong key, or not at all.
 */
function fingerprint(doc: PDFDocument): Map<string, string> {
  const prints = new Map<string, string>();
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    let count = 0;
    let sum = 0;
    const add = (value: StringObject): void => {
      count++;
      sum = (sum + fnv1a(value.asBytes())) >>> 0;
    };
    if (isStringObject(obj)) add(obj);
    else {
      const root = containerOf(obj);
      if (root) mapStrings(root, add);
    }
    const streamBytes = obj instanceof PDFStream ? obj.getContents().length : 0;
    prints.set(`${ref.objectNumber} ${ref.generationNumber}`, `${count}:${sum}:${streamBytes}`);
  }
  return prints;
}

/** Every string of the raw (undecrypted) output looks like AES output: a 16-byte IV plus whole blocks. */
function allStringsLookEncrypted(raw: PDFDocument, encryptObjectNumber: number): boolean {
  let ok = true;
  const check = (value: StringObject): void => {
    const length = value.asBytes().length;
    if (length < 32 || length % 16 !== 0) ok = false;
  };
  for (const [ref, obj] of raw.context.enumerateIndirectObjects()) {
    if (ref.objectNumber === encryptObjectNumber) continue;
    if (isStringObject(obj)) check(obj);
    else {
      const root = containerOf(obj);
      if (root) mapStrings(root, check);
    }
  }
  return ok;
}

function samePermissions(a: PdfPermissions, b: PdfPermissions): boolean {
  return (
    a.print === b.print &&
    a.modify === b.modify &&
    a.copy === b.copy &&
    a.annotate === b.annotate &&
    a.fillForms === b.fillForms &&
    a.accessibility === b.accessibility &&
    a.assemble === b.assemble
  );
}

/**
 * The /Encrypt dictionary is exactly the AES-256 handler of ISO 32000-2 (V 5, R 6, 256-bit key, one
 * AESV3 crypt filter used for streams, strings and embedded files, metadata encrypted).
 */
function isAes256Handler(encrypt: PDFDict): boolean {
  const stdCF = name('StdCF');
  const version = encrypt.lookup(name('V'));
  const revision = encrypt.lookup(name('R'));
  const length = encrypt.lookup(name('Length'));
  if (encrypt.lookup(name('Filter')) !== name('Standard')) return false;
  if (!(version instanceof PDFNumber) || version.asNumber() !== 5) return false;
  if (!(revision instanceof PDFNumber) || revision.asNumber() !== 6) return false;
  if (!(length instanceof PDFNumber) || length.asNumber() !== 256) return false;
  const filters = encrypt.lookup(name('CF'));
  const filter = filters instanceof PDFDict ? filters.lookup(stdCF) : undefined;
  if (!(filter instanceof PDFDict) || filter.lookup(name('CFM')) !== name('AESV3')) return false;
  if (encrypt.lookup(name('StmF')) !== stdCF || encrypt.lookup(name('StrF')) !== stdCF) return false;
  const embedded = encrypt.lookup(name('EFF'));
  if (embedded !== undefined && embedded !== stdCF) return false;
  const metadata = encrypt.lookup(name('EncryptMetadata'));
  return metadata === undefined || metadata === PDFBool.True;
}

/**
 * Read the output back before it is returned: it reloads strictly with the user password, has the
 * same pages and the same strings and stream sizes in every object, holds no string that is not
 * encrypted, no string sits outside an indirect object (the trailer holds only references), and its
 * /Encrypt dictionary is the AES-256 handler with exactly the permissions asked for. Any exception counts as a failed check.
 */
async function isProtectedCorrectly(
  bytes: Uint8Array,
  protection: OutputProtection,
  pageCount: number,
  before: Map<string, string>,
): Promise<boolean> {
  try {
    const reread = await PDFDocument.load(bytes, { ...STRICT_LOAD, password: protection.userPassword });
    if (reread.getPageCount() !== pageCount) return false;
    const after = fingerprint(reread);
    for (const [key, value] of before) if (after.get(key) !== value) return false;

    const raw = await PDFDocument.load(bytes, { ...RAW_LOAD, throwOnInvalidObject: true });
    const encryptRef = raw.context.trailerInfo.Encrypt;
    const encrypt = raw.context.lookup(encryptRef);
    if (!(encryptRef instanceof PDFRef) || !(encrypt instanceof PDFDict) || !(raw.context.trailerInfo.ID instanceof PDFArray)) return false;
    // Every string must sit in an indirect object (sealed above): the trailer may only hold references and /ID.
    if (!(raw.context.trailerInfo.Root instanceof PDFRef)) return false;
    if (raw.context.trailerInfo.Info !== undefined && !(raw.context.trailerInfo.Info instanceof PDFRef)) return false;
    if (!isAes256Handler(encrypt)) return false;
    if (!samePermissions(readPermissions(encrypt), protection.permissions)) return false;
    return allStringsLookEncrypted(raw, encryptRef.objectNumber);
  } catch {
    return false;
  }
}

/** 32 random bytes as hex. Never falls back to anything weaker than the platform's secure source. */
function randomOwnerPassword(): string {
  const webCrypto: Crypto | undefined = typeof crypto === 'undefined' ? undefined : crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') throw new ProtectPdfError('unavailable');
  return toHex(webCrypto.getRandomValues(new Uint8Array(32)));
}

function libraryPermissions(p: PdfPermissions) {
  return {
    printing: p.print === 'high' ? ('highResolution' as const) : p.print === 'low' ? ('lowResolution' as const) : false,
    modifying: p.modify,
    copying: p.copy,
    annotating: p.annotate,
    fillingForms: p.fillForms,
    contentAccessibility: p.accessibility,
    documentAssembly: p.assemble,
  };
}

/** True when the catalog's XMP declares PDF/A (the library's own test, which `encrypt()` refuses on). */
function claimsPdfA(doc: PDFDocument): boolean {
  try {
    const metadata = doc.catalog.lookup(name('Metadata'));
    if (!(metadata instanceof PDFRawStream)) return false;
    return parsePDFAConformanceFromXmp(new TextDecoder('utf-8').decode(decodePDFRawStream(metadata).decode())) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Make the document safe to seal with a full rewrite. The input's own cross-reference stream and
 * object stream containers are dropped: a rewrite without object streams never writes them, and a
 * stale one (an incremental update keeps the older cross-reference streams) breaks the writer. Every
 * string must live in an indirect object, because only those have an object number to encrypt with:
 * a direct trailer /Info is made indirect, and a direct /Root cannot be handled and is refused.
 */
function prepareForSealing(doc: PDFDocument): void {
  const ctx = doc.context;
  const containers: PDFRef[] = [];
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFStream)) continue;
    const type = obj.dict.lookup(name('Type'));
    if (type === name('XRef') || type === name('ObjStm')) containers.push(ref);
  }
  for (const ref of containers) ctx.delete(ref);

  const { Root, Info } = ctx.trailerInfo;
  if (!(Root instanceof PDFRef)) throw new ProtectPdfError('input');
  if (Info !== undefined && !(Info instanceof PDFRef)) {
    if (!(Info instanceof PDFDict)) throw new ProtectPdfError('input');
    ctx.trailerInfo.Info = ctx.register(Info);
  }
}

/** Save options of the output: no object streams (TRD §5.5.4 step 4) and no rewriting of the strings we just sealed. */
const PROTECT_SAVE = { useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false } as const;

/**
 * Password-protect a plain (stamped) PDF: AES-256 with the given open password and permissions and a
 * random owner password that exists only inside this call. The output is always a full rewrite,
 * never an incremental update. It is read back and checked before it is returned.
 *
 * Throws `ProtectPdfError` (a fixed message and a reason, never the password or a library message)
 * when the input is not a plain PDF that can be protected completely, or when the check fails, so a
 * weaker or broken file is never written. The permissions are written as given: choosing them per
 * the policy is `outputProtectionFor`.
 */
export async function protectPdf(plain: Uint8Array, protection: OutputProtection): Promise<Uint8Array> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(plain, STRICT_LOAD);
  } catch {
    throw new ProtectPdfError('input');
  }
  // Refuse what cannot be sealed completely: a file that is still encrypted or lost its encryption,
  // a stream with its own /Crypt filter (readers would skip our encryption of it) and an object
  // whose strings cannot be reached.
  if (
    doc.context.trailerInfo.Encrypt !== undefined ||
    lostEncryption(doc, plain) ||
    hasCryptFilterStream(doc) ||
    hasInvalidObject(doc)
  ) {
    throw new ProtectPdfError('input');
  }
  // The library refuses to encrypt a file that claims PDF/A: say so instead of "could not be verified".
  if (claimsPdfA(doc)) throw new ProtectPdfError('input', PDFA_PROTECT_MESSAGE);
  prepareForSealing(doc);
  let pageCount: number;
  let before: Map<string, string>;
  try {
    pageCount = doc.getPageCount();
    before = fingerprint(doc);
  } catch {
    // A strict load accepts a catalog the library cannot walk (for example /Pages that is a number).
    throw new ProtectPdfError('input');
  }
  const ownerPassword = randomOwnerPassword();

  let bytes: Uint8Array;
  try {
    doc.encrypt({
      userPassword: protection.userPassword,
      ownerPassword,
      permissions: libraryPermissions(protection.permissions),
      algorithm: 'AES-256',
    });
    const security = doc.context.security;
    if (!security) throw new ProtectPdfError('failed');
    encryptAllStrings(doc, security);
    bytes = await doc.save(PROTECT_SAVE);
  } catch {
    throw new ProtectPdfError('failed');
  }
  if (!(await isProtectedCorrectly(bytes, protection, pageCount, before))) throw new ProtectPdfError('failed');
  return bytes;
}
