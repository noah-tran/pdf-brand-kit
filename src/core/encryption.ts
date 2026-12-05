// Password-protected PDFs: inspect the encryption and unlock a file (TRD §5.5.4, F17). PURE: bytes
// in, bytes out; no Obsidian, Node or DOM APIs.
//
// Security rules for this module (TRD §5.8):
// - The password is only ever handed to the library's `load`. It is never stored, logged, put in a
//   result, or put in an error message: every library error is reduced to a fixed reason code and
//   its message is dropped.
// - Unlocked bytes are returned to the caller and kept nowhere else.
// - Every path that cannot be shown to be correct fails closed (`unsupported` or `damaged`).
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFInvalidObject, PDFName, PDFNumber, PDFRef, PDFStream, type PDFObject } from '@cantoo/pdf-lib';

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

export type UnlockResult =
  | { ok: true; bytes: Uint8Array } // unlocked, unencrypted PDF; kept in memory only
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

/** True when `bytes` holds an object header (`12 0 obj`) at or after `from`. */
function hasObjectHeaderFrom(bytes: Uint8Array, from: number): boolean {
  const word = ' obj';
  for (let i = Math.max(from, 1); i <= bytes.length - word.length; i++) {
    const digit = bytes[i - 1]!;
    if (digit < 0x30 || digit > 0x39) continue;
    let j = 0;
    while (j < word.length && bytes[i + j] === word.charCodeAt(j)) j++;
    if (j === word.length) return true;
  }
  return false;
}

/**
 * True when objects follow the last `startxref`, whole or cut off: the file was cut after its last
 * trailer (a linearized first-page trailer or an earlier revision's trailer is followed by objects
 * whose own trailer is gone). The library then silently drops the cut objects. Plain junk after
 * the end of the file does not count.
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
  // /Info: only the reference is taken from the raw pass; its dictionary is the decrypted one.
  if (trailer.Info === undefined && rawTrailer.Info instanceof PDFRef && doc.context.lookup(rawTrailer.Info) instanceof PDFDict) {
    trailer.Info = rawTrailer.Info;
  }
  // /ID strings are never encrypted, and in a cross-reference stream the array is direct.
  if (trailer.ID === undefined && rawTrailer.ID instanceof PDFArray) trailer.ID = rawTrailer.ID;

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
    return { ok: true, bytes: input };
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
  return { ok: true, bytes };
}

/**
 * Unlock a protected PDF with its user or owner password (`''` for a file with an empty user
 * password). The result is an unencrypted PDF that keeps Title, Author, bookmarks, links, named
 * destinations and /ID. A file that is not encrypted comes back unchanged. Never throws; the
 * result names only a reason, never the password or a library message.
 *
 * Permissions are not checked here: the caller decides from `inspectEncryption` (TRD §5.5.4,
 * policy D12). The library does not say whether the user or the owner password matched.
 */
export async function unlockPdf(input: Uint8Array, password: string): Promise<UnlockResult> {
  try {
    return await unlock(input, password);
  } catch {
    return { ok: false, reason: 'damaged' };
  }
}
