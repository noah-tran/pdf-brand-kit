// Single-file kit package (F8): pure (de)serialization. PURE.
import { parseKit } from './kit-schema';
import { NEWER_KIT_MESSAGE } from './kit-notices';
import { KIT_SCHEMA_VERSION, type Kit, type KitPackage, type KitPackageFile } from './types';

export const MAX_PACKAGE_BYTES = 20 * 1024 * 1024;

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

/** Encode bytes as base64 without Buffer (works in any WebView). */
export function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] as number;
    const b = i + 1 < bytes.length ? (bytes[i + 1] as number) : 0;
    const c = i + 2 < bytes.length ? (bytes[i + 2] as number) : 0;
    out += B64_CHARS[a >> 2];
    out += B64_CHARS[((a & 3) << 4) | (b >> 4)];
    out += i + 1 < bytes.length ? B64_CHARS[((b & 15) << 2) | (c >> 6)] : '=';
    out += i + 2 < bytes.length ? B64_CHARS[c & 63] : '=';
  }
  return out;
}

/** Decode base64 to bytes; returns null for invalid input. */
export function base64ToBytes(base64: string): Uint8Array | null {
  const len = decodedBase64Length(base64);
  if (len === null) return null;
  const out = new Uint8Array(len);
  let o = 0;
  for (let i = 0; i < base64.length; i += 4) {
    const n0 = B64_CHARS.indexOf(base64[i] as string);
    const n1 = B64_CHARS.indexOf(base64[i + 1] as string);
    const c2 = base64[i + 2];
    const c3 = base64[i + 3];
    const n2 = c2 === '=' ? 0 : B64_CHARS.indexOf(c2 as string);
    const n3 = c3 === '=' ? 0 : B64_CHARS.indexOf(c3 as string);
    out[o++] = (n0 << 2) | (n1 >> 4);
    if (c2 !== '=') out[o++] = ((n1 & 15) << 4) | (n2 >> 2);
    if (c3 !== '=') out[o++] = ((n2 & 3) << 6) | n3;
  }
  return out;
}

/** Decoded size of a base64 string without decoding it; null when malformed. */
function decodedBase64Length(base64: string): number | null {
  if (base64.length % 4 !== 0 || !B64_RE.test(base64)) return null;
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return (base64.length / 4) * 3 - pad;
}

function utf8Length(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
    else n += 3;
  }
  return n;
}

/** Why a package path is unsafe, or null when it is fine. */
export function packagePathProblem(path: unknown): string | null {
  if (typeof path !== 'string' || path === '') return 'empty path';
  if (path.includes('\\')) return 'backslash in path';
  if (path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return 'absolute path';
  // eslint-disable-next-line no-control-regex -- control characters are exactly what this check rejects
  if (/[\u0000-\u001f]/.test(path)) return 'control character in path';
  for (const seg of path.split('/')) {
    if (seg === '..') return "'..' segment in path";
    if (seg === '' || seg === '.') return 'empty or "." segment in path';
  }
  return null;
}

/** True when this plugin can import a package of that `kitSchema` (older schemas are migrated on load). */
export function isPackageSchemaSupported(kitSchema: number): boolean {
  return kitSchema <= KIT_SCHEMA_VERSION;
}

/** The schema number `parseKit` reads from a frontmatter object: a whole number from 0 up (also as text), else the current one. */
function frontmatterSchema(kit: Record<string, unknown>): number {
  const raw = kit['brand-kit-schema'];
  const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw.trim()) : raw;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? n : KIT_SCHEMA_VERSION;
}

/**
 * Serialize a kit (frontmatter object), its body and asset files to JSON text. `kitSchema` is the
 * schema the frontmatter itself carries, so a kit of a newer version that is packed as written keeps
 * its own (newer) number and the importer can refuse it.
 */
export function packKit(kit: Record<string, unknown>, body: string, files: KitPackageFile[]): string {
  const pkg: KitPackage = {
    format: 'brand-kit',
    formatVersion: 1,
    kitSchema: frontmatterSchema(kit),
    kit,
    body,
    files,
  };
  return JSON.stringify(pkg, null, 2);
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Parse and validate a package. Never throws; returns an error message instead. */
export function unpackKit(json: string): { pkg: KitPackage | null; error: string | null } {
  const fail = (error: string) => ({ pkg: null, error });
  if (typeof json !== 'string') return fail('Not a kit package: expected JSON text.');
  // Base64 inflates by 4/3; anything far beyond the cap cannot be valid.
  if (json.length > Math.ceil((MAX_PACKAGE_BYTES * 4) / 3) + 1024 * 1024) {
    return fail('Kit package is too large (limit 20 MB).');
  }
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return fail('Not a kit package: the file is not valid JSON.');
  }
  if (!isRecord(data)) return fail('Not a kit package: expected a JSON object.');
  if (data.format !== 'brand-kit') return fail('Not a kit package: "format" must be "brand-kit".');
  if (data.formatVersion !== 1) {
    const v = data.formatVersion;
    // A newer plugin wrote it: say so, instead of calling it a broken file.
    if (typeof v === 'number' && Number.isInteger(v) && v > 1) return fail(NEWER_KIT_MESSAGE);
    return fail(`Unsupported package format version: ${String(v)}.`);
  }
  if (typeof data.kitSchema !== 'number' || !Number.isInteger(data.kitSchema) || data.kitSchema < 0) {
    return fail('Invalid package: "kitSchema" must be a whole number.');
  }
  if (!isRecord(data.kit)) return fail('Invalid package: "kit" must be an object.');
  if (typeof data.body !== 'string') return fail('Invalid package: "body" must be a string.');
  if (!Array.isArray(data.files)) return fail('Invalid package: "files" must be a list.');

  let total = utf8Length(data.body);
  const seen = new Set<string>();
  const files: KitPackageFile[] = [];
  for (const entry of data.files as unknown[]) {
    if (!isRecord(entry)) return fail('Invalid package: every file entry must be an object.');
    const problem = packagePathProblem(entry.path);
    if (problem) return fail(`Unsafe file path "${String(entry.path)}": ${problem}.`);
    const path = entry.path as string;
    if (seen.has(path)) return fail(`Duplicate file path "${path}".`);
    seen.add(path);
    if (typeof entry.base64 === 'string' && entry.text === undefined) {
      const size = decodedBase64Length(entry.base64);
      if (size === null) return fail(`File "${path}" has invalid base64 data.`);
      total += size;
      files.push({ path, base64: entry.base64 });
    } else if (typeof entry.text === 'string' && entry.base64 === undefined) {
      total += utf8Length(entry.text);
      files.push({ path, text: entry.text });
    } else {
      return fail(`File "${path}" needs exactly one of "base64" or "text".`);
    }
    if (total > MAX_PACKAGE_BYTES) return fail('Kit package is too large (limit 20 MB).');
  }
  if (total > MAX_PACKAGE_BYTES) return fail('Kit package is too large (limit 20 MB).');

  return {
    pkg: {
      format: 'brand-kit',
      formatVersion: 1,
      kitSchema: data.kitSchema,
      kit: data.kit,
      body: data.body,
      files,
    },
    error: null,
  };
}

/** Package errors about size, paths or file contents keep their specific message. */
const SPECIFIC_PACKAGE_ERROR = /too large|unsafe file path|duplicate file path|invalid base64/i;

/**
 * Message to show for a failed `unpackKit`: a package of a newer plugin version says so; every other
 * format error reads "Not a brand kit file."; size, path and data errors keep their specific message.
 */
export function importErrorMessage(error: string | null): string {
  if (error === NEWER_KIT_MESSAGE) return error;
  return error !== null && SPECIFIC_PACKAGE_ERROR.test(error) ? error : 'Not a brand kit file.';
}

/**
 * Why an import must write nothing because a newer plugin version made the package, or null when this
 * version can read it: the package's `kitSchema`, or the `brand-kit-schema` of the kit inside it (which
 * `parseKit` opens read-only), is newer than this plugin's. Importing it would write defaults over the
 * values this version does not know.
 */
export function newerKitRefusal(pkg: Pick<KitPackage, 'kitSchema' | 'kit'>): string | null {
  return !isPackageSchemaSupported(pkg.kitSchema) || parseKit(pkg.kit).readOnly ? NEWER_KIT_MESSAGE : null;
}

/** Only files under `assets/` and `blocks/` may be written from a package. */
export function isAllowedPackagePath(path: string): boolean {
  return path.startsWith('assets/') || path.startsWith('blocks/');
}

/** True for a file that is stored as text in a package (note blocks); everything else travels as base64. */
export function isTextPackagePath(path: string): boolean {
  return path.startsWith('blocks/') && /\.(md|txt)$/i.test(path);
}

type KitFileRefs = Pick<Kit, 'logo' | 'watermark-image' | 'letterhead' | 'letterhead-first'>;

/** The files a kit refers to (logo, watermark image, letterheads), as paths relative to the kit folder. */
export function kitFilePaths(kit: KitFileRefs): string[] {
  const paths = [kit.logo, kit['watermark-image'], kit.letterhead, kit['letterhead-first']].filter((p) => p !== '');
  return [...new Set(paths)];
}

/**
 * The files the kit refers to that are not among `packaged` (paths relative to the kit folder).
 * On export `packaged` is what goes into the package: a file outside `assets/` is left out, so the
 * imported kit would not find it. On import it is the package's own file list.
 */
export function kitFilesNotPackaged(kit: KitFileRefs, packaged: Iterable<string>): string[] {
  const have = new Set(packaged);
  return kitFilePaths(kit).filter((p) => !have.has(p));
}

/** Files a kit refers to that an export leaves out, with the reason. */
export interface LeftOutFiles {
  /** Not under `assets/` or `blocks/`: an export never carries them. */
  outside: string[];
  /** Under `assets/` or `blocks/`, but not in the kit folder. */
  missing: string[];
}

/** Splits the referenced files that are not among `packaged` by why they are not: wrong place, or not there. */
export function kitFilesLeftOut(kit: KitFileRefs, packaged: Iterable<string>): LeftOutFiles {
  const notPackaged = kitFilesNotPackaged(kit, packaged);
  return {
    outside: notPackaged.filter((p) => !isAllowedPackagePath(p)),
    missing: notPackaged.filter((p) => isAllowedPackagePath(p)),
  };
}

/** A file of a kit folder: its path relative to the kit folder and its bytes. */
export interface KitFileBytes {
  path: string;
  data: Uint8Array;
}

/**
 * The files of a kit folder as package entries: only what `isAllowedPackagePath` allows. Note blocks
 * (`isTextPackagePath`) are stored as text, every other file, letterhead PDFs included, as base64.
 * `encode` is the base64 encoder (the Obsidian layer passes the native one).
 */
export function filesToPackage(files: KitFileBytes[], encode: (data: Uint8Array) => string = bytesToBase64): KitPackageFile[] {
  return files
    .filter((f) => isAllowedPackagePath(f.path))
    .map((f) =>
      isTextPackagePath(f.path)
        ? { path: f.path, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(f.data) }
        : { path: f.path, base64: encode(f.data) },
    );
}

/** The files of a package that may be written into a kit folder, and how many were skipped. `decode` is the base64 decoder. */
export function filesFromPackage(
  files: KitPackageFile[],
  decode: (base64: string) => Uint8Array = (b64) => {
    const bytes = base64ToBytes(b64);
    if (bytes === null) throw new Error('Invalid base64 data.');
    return bytes;
  },
): { files: KitFileBytes[]; skipped: number } {
  const allowed = files.filter((f) => isAllowedPackagePath(f.path));
  return {
    skipped: files.length - allowed.length,
    files: allowed.map((f) => ({
      path: f.path,
      data: 'base64' in f ? decode(f.base64) : new TextEncoder().encode(f.text),
    })),
  };
}

const EXPORT_TOO_LARGE = 'This kit is too large to export (limit 20 MB).';

/**
 * The export of a kit: the package text, or why it cannot be exported. The package is checked with
 * `unpackKit`, the importer's own check, so an export is refused exactly when its import would be:
 * nothing is written that cannot be imported again.
 */
export function buildKitPackage(
  kit: KitFileRefs,
  frontmatter: Record<string, unknown>,
  body: string,
  files: KitFileBytes[],
  encode?: (data: Uint8Array) => string,
): { json: string | null; error: string | null; packaged: string[]; leftOut: LeftOutFiles } {
  const entries = filesToPackage(files, encode);
  const packaged = entries.map((f) => f.path);
  const leftOut = kitFilesLeftOut(kit, packaged);
  const json = packKit(frontmatter, body, entries);
  const { error } = unpackKit(json);
  if (error !== null) {
    return { json: null, error: /too large/i.test(error) ? EXPORT_TOO_LARGE : `This kit cannot be exported: ${error}`, packaged, leftOut };
  }
  return { json, error: null, packaged, leftOut };
}
