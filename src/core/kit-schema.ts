// Kit schema: defaults, coercion, validation, migrations, serialization. PURE.
import { isHexColor } from './color';
import {
  KIT_SCHEMA_VERSION,
  OVERRIDABLE_KEYS,
  type FieldError,
  type Kit,
  type KitFont,
  type KitLoadResult,
  type LetterheadFit,
  type LetterheadLayer,
  type LogoPosition,
} from './types';

export const DEFAULT_KIT: Kit = {
  'brand-kit-schema': KIT_SCHEMA_VERSION,
  name: 'New kit',
  logo: '',
  'logo-position': 'header-left',
  'logo-height-mm': 8,
  'color-primary': '#1F3A93',
  'color-secondary': '#555555',
  font: 'helvetica',
  'header-left': '',
  'header-center': '',
  'header-right': '{title}',
  'header-size': 9,
  'header-rule': true,
  'footer-left': '',
  'footer-center': '',
  'footer-right': 'Page {page} of {pages}',
  'footer-size': 8,
  'page-numbers': true,
  'date-format': 'YYYY-MM-DD',
  watermark: false,
  'watermark-text': 'DRAFT',
  'watermark-opacity': 0.1,
  'watermark-angle': 45,
  'watermark-size': 72,
  'watermark-color': '#999999',
  // 4 / 5 mm: a kit without a logo clears Obsidian's built-in export with Default margins
  // (text starts ~10 mm from the top and ends ~12 mm from the bottom).
  'band-top-mm': 4,
  'band-bottom-mm': 5,
  'band-left-mm': 18,
  'band-right-mm': 18,
  'first-page-header': true,
  'first-page-footer': true,
  'first-page-number': true,
  // Schema 2: every default reproduces the 0.1 behavior.
  'shrink-content': false,
  'shrink-top-mm': 0,
  'shrink-bottom-mm': 0,
  'watermark-image': '',
  'watermark-image-width-pct': 50,
  'first-page-watermark': true,
  'mirror-even-pages': false,
  letterhead: '',
  'letterhead-first': '',
  'first-page-letterhead': true,
  'letterhead-fit': 'fit',
  'letterhead-layer': 'under',
  cover: false,
  'cover-title': '{title}',
  'cover-subtitle': '',
  'cover-date': '{date}',
};

export const FONTS: readonly KitFont[] = ['helvetica', 'times', 'courier'];
export const LOGO_POSITIONS: readonly LogoPosition[] = [
  'header-left', 'header-right', 'footer-left', 'footer-right', 'none',
];
export const LETTERHEAD_FITS: readonly LetterheadFit[] = ['fit', 'stretch'];
export const LETTERHEAD_LAYERS: readonly LetterheadLayer[] = ['under', 'over'];

/** Numeric limits [min, max] per key. */
const RANGES: Partial<Record<keyof Kit, [number, number]>> = {
  'logo-height-mm': [1, 50],
  'header-size': [4, 200],
  'footer-size': [4, 200],
  'watermark-size': [4, 200],
  'watermark-opacity': [0, 1],
  'watermark-angle': [-360, 360],
  'band-top-mm': [0, 50],
  'band-bottom-mm': [0, 50],
  'band-left-mm': [0, 50],
  'band-right-mm': [0, 50],
  'shrink-top-mm': [0, 100],
  'shrink-bottom-mm': [0, 100],
  'watermark-image-width-pct': [5, 100],
};

/** Path keys with the file extensions they accept (compared case-insensitively). */
const PATH_EXTENSIONS: Partial<Record<keyof Kit, readonly string[]>> = {
  'watermark-image': ['.png', '.jpg', '.jpeg'],
  letterhead: ['.pdf'],
  'letterhead-first': ['.pdf'],
};

/** Allowed values of every enum key (the key order is the order of `ENUM_KEYS`). */
const ENUM_VALUES: Partial<Record<keyof Kit, readonly string[]>> = {
  font: FONTS,
  'logo-position': LOGO_POSITIONS,
  'letterhead-fit': LETTERHEAD_FITS,
  'letterhead-layer': LETTERHEAD_LAYERS,
};

/** Enum keys: trimmed and lower-cased before validation. */
const ENUM_KEYS: (keyof Kit)[] = Object.keys(ENUM_VALUES) as (keyof Kit)[];

const COLOR_KEYS: (keyof Kit)[] = ['color-primary', 'color-secondary', 'watermark-color'];

/** Text keys where an emptied property means "no text" rather than "use the default". */
const CLEARABLE_KEYS: (keyof Kit)[] = [
  'logo', 'header-left', 'header-center', 'header-right',
  'footer-left', 'footer-center', 'footer-right', 'watermark-text',
  'watermark-image', 'letterhead', 'letterhead-first',
  'cover-title', 'cover-subtitle', 'cover-date',
];

/** Kit keys in declaration order (schema key first). */
export const KIT_KEYS = Object.keys(DEFAULT_KIT) as (keyof Kit)[];

/** What a kit key holds, as far as `parseKit` is concerned. */
export type KitKeyType = 'integer' | 'number' | 'boolean' | 'text' | 'color' | 'path' | 'enum';

/** One key of the schema manifest: everything `parseKit` accepts or rejects for it. */
export interface KitKeyManifest {
  type: KitKeyType;
  default: string | number | boolean;
  /** Numeric range, inclusive (number keys other than the schema key). */
  min?: number;
  max?: number;
  /** Allowed values of an enum key. */
  values?: string[];
  /** File extensions a path key accepts (lower case); a path key without them takes any file name. */
  extensions?: string[];
  /** An emptied property means "no text" or "no file" instead of the default. */
  clearable: boolean;
  /** A note can override the key with a `brand-<key>` property. */
  overridable: boolean;
}

/** The data behind the schema manifest test (ADR-0009): one entry per kit key, in declaration order. */
export interface KitSchemaManifest {
  schema: number;
  keys: Record<string, KitKeyManifest>;
}

/**
 * The frontmatter contract of this plugin version, built from the tables `parseKit` uses. The committed
 * `test/fixtures/compat/schema-<n>.json` must equal it: a key, type, default, range, enum value, path
 * extension, clearable or overridable change without a `KIT_SCHEMA_VERSION` bump fails the test.
 */
export function kitSchemaManifest(): KitSchemaManifest {
  const keys: Record<string, KitKeyManifest> = {};
  for (const key of KIT_KEYS) {
    const def = DEFAULT_KIT[key];
    const enumValues = ENUM_VALUES[key];
    const extensions = PATH_EXTENSIONS[key];
    const range = RANGES[key];
    let type: KitKeyType;
    if (key === 'brand-kit-schema') type = 'integer';
    else if (typeof def === 'number') type = 'number';
    else if (typeof def === 'boolean') type = 'boolean';
    else if (enumValues) type = 'enum';
    else if (COLOR_KEYS.includes(key)) type = 'color';
    else if (key === 'logo' || extensions) type = 'path';
    else type = 'text';
    const entry: KitKeyManifest = {
      type,
      default: def,
      clearable: CLEARABLE_KEYS.includes(key),
      overridable: (OVERRIDABLE_KEYS as readonly string[]).includes(key),
    };
    if (range) {
      entry.min = range[0];
      entry.max = range[1];
    }
    // `parseKit` reads any whole number from 0 up as the schema; above its own it opens the kit read-only.
    if (key === 'brand-kit-schema') entry.min = 0;
    if (enumValues) entry.values = [...enumValues];
    if (extensions) entry.extensions = [...extensions];
    keys[key] = entry;
  }
  return { schema: KIT_SCHEMA_VERSION, keys };
}

/** True for a path that stays inside the kit folder ('' is allowed). */
export function isSafeRelativePath(path: string): boolean {
  if (path === '') return true;
  if (path.includes('\\') || path.startsWith('/') || /^[a-zA-Z]:/.test(path)) return false;
  // eslint-disable-next-line no-control-regex -- control characters are exactly what this check rejects
  if (/[\u0000-\u001f]/.test(path)) return false;
  return path.split('/').every((seg) => seg !== '..' && seg !== '.' && seg !== '');
}

/** Validate a fully typed kit; returns one error per bad field. */
export function validateKit(kit: Kit): FieldError[] {
  const errors: FieldError[] = [];
  for (const key of COLOR_KEYS) {
    const v = kit[key];
    if (typeof v !== 'string' || !isHexColor(v)) {
      errors.push({ key, message: 'Must be a hex color like #1F3A93.' });
    }
  }
  for (const [key, [min, max]] of Object.entries(RANGES) as [keyof Kit, [number, number]][]) {
    const v = kit[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
      errors.push({ key, message: `Must be a number from ${min} to ${max}.` });
    }
  }
  if (!FONTS.includes(kit.font)) {
    errors.push({ key: 'font', message: `Must be one of: ${FONTS.join(', ')}.` });
  }
  if (!LOGO_POSITIONS.includes(kit['logo-position'])) {
    errors.push({ key: 'logo-position', message: `Must be one of: ${LOGO_POSITIONS.join(', ')}.` });
  }
  if (typeof kit.logo !== 'string' || !isSafeRelativePath(kit.logo)) {
    errors.push({ key: 'logo', message: 'Must be a path inside the kit folder (no "..", no absolute paths).' });
  }
  for (const [key, exts] of Object.entries(PATH_EXTENSIONS) as [keyof Kit, readonly string[]][]) {
    const v = kit[key];
    if (typeof v !== 'string' || !isSafeRelativePath(v)) {
      errors.push({ key, message: 'Must be a path inside the kit folder (no "..", no absolute paths).' });
    } else if (v !== '' && !exts.some((ext) => v.toLowerCase().endsWith(ext))) {
      errors.push({ key, message: `Must end in ${exts.join(', ')}.` });
    }
  }
  if (!LETTERHEAD_FITS.includes(kit['letterhead-fit'])) {
    errors.push({ key: 'letterhead-fit', message: `Must be one of: ${LETTERHEAD_FITS.join(', ')}.` });
  }
  if (!LETTERHEAD_LAYERS.includes(kit['letterhead-layer'])) {
    errors.push({ key: 'letterhead-layer', message: `Must be one of: ${LETTERHEAD_LAYERS.join(', ')}.` });
  }
  return errors;
}

// ---------------------------------------------------------------------------
// Coercion (YAML often yields "true" / "8" strings, or nothing at all)

type Coerced<T> = { ok: true; value: T } | { ok: false };

function coerceNumber(raw: unknown): Coerced<number> {
  if (typeof raw === 'number' && Number.isFinite(raw)) return { ok: true, value: raw };
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw.trim());
    if (Number.isFinite(n)) return { ok: true, value: n };
  }
  return { ok: false };
}

function coerceBoolean(raw: unknown): Coerced<boolean> {
  if (typeof raw === 'boolean') return { ok: true, value: raw };
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'true') return { ok: true, value: true };
    if (s === 'false') return { ok: true, value: false };
  }
  return { ok: false };
}

function coerceString(raw: unknown): Coerced<string> {
  if (typeof raw === 'string') return { ok: true, value: raw };
  if (typeof raw === 'number' || typeof raw === 'boolean') return { ok: true, value: String(raw) };
  if (Array.isArray(raw) && raw.every((v) => typeof v === 'string' || typeof v === 'number')) {
    return { ok: true, value: raw.join(', ') };
  }
  return { ok: false };
}

// ---------------------------------------------------------------------------
// Migrations: MIGRATIONS[n] upgrades frontmatter from schema n to n + 1.

export type Migration = (frontmatter: Record<string, unknown>) => Record<string, unknown>;

export const MIGRATIONS: Record<number, Migration> = {
  // v0 (no schema key, e.g. a hand-written kit) -> v1: same layout; the schema key is added on load.
  0: (fm) => ({ ...fm }),
  // v1 -> v2: changes no key and adds none. The defaults of the schema 2 keys reproduce 0.1 behavior
  // (for example first-page-watermark: true keeps the watermark on page 1). Registered so the runner,
  // its tests and the schema number stay explicit; the first save writes every key.
  1: (fm) => ({ ...fm }),
};

/** Run migrations in order from `from` up to `to`. A missing step is a no-op. */
export function migrateFrontmatter(
  frontmatter: Record<string, unknown>,
  from: number,
  to: number = KIT_SCHEMA_VERSION,
  migrations: Record<number, Migration> = MIGRATIONS,
): Record<string, unknown> {
  let fm = { ...frontmatter };
  for (let v = from; v < to; v++) {
    const step = migrations[v];
    if (step) fm = step(fm);
  }
  return fm;
}

// ---------------------------------------------------------------------------

/**
 * Turn frontmatter into a typed kit.
 * - Missing keys take defaults silently. Wrongly typed or out-of-range values
 *   take the default and add a FieldError, so the returned kit is always safe to stamp.
 * - Unknown keys are returned in `extra` so they survive a save.
 * - A schema older than current (or missing) is migrated in memory; a newer one sets readOnly.
 */
export function parseKit(frontmatter: Record<string, unknown>): KitLoadResult {
  const errors: FieldError[] = [];
  const source = frontmatter && typeof frontmatter === 'object' ? frontmatter : {};

  let sourceVersion = 0;
  const rawSchema = source['brand-kit-schema'];
  if (rawSchema !== undefined && rawSchema !== null) {
    const n = coerceNumber(rawSchema);
    if (n.ok && Number.isInteger(n.value) && n.value >= 0) {
      sourceVersion = n.value;
    } else {
      errors.push({ key: 'brand-kit-schema', message: 'Must be a whole number.' });
      sourceVersion = KIT_SCHEMA_VERSION;
    }
  }
  const readOnly = sourceVersion > KIT_SCHEMA_VERSION;
  const fm = readOnly ? { ...source } : migrateFrontmatter(source, sourceVersion);

  const kit: Record<string, unknown> = { ...DEFAULT_KIT };
  for (const key of KIT_KEYS) {
    if (key === 'brand-kit-schema' || !(key in fm)) continue;
    const raw = fm[key];
    const def = DEFAULT_KIT[key];
    if (raw === null || raw === undefined) {
      if (CLEARABLE_KEYS.includes(key)) kit[key] = '';
      continue;
    }
    let result: Coerced<unknown>;
    if (typeof def === 'number') result = coerceNumber(raw);
    else if (typeof def === 'boolean') result = coerceBoolean(raw);
    else result = coerceString(raw);
    if (!result.ok) {
      errors.push({ key, message: `Expected a ${typeof def}; using the default.` });
      continue;
    }
    let value = result.value;
    if (typeof value === 'string') {
      if (ENUM_KEYS.includes(key)) value = value.trim().toLowerCase();
      else if (COLOR_KEYS.includes(key) || key === 'date-format' || key === 'logo' || key in PATH_EXTENSIONS) {
        value = value.trim();
      }
    }
    kit[key] = value;
  }
  kit['brand-kit-schema'] = readOnly ? sourceVersion : KIT_SCHEMA_VERSION;
  if (typeof kit.name === 'string' && kit.name.trim() === '') kit.name = DEFAULT_KIT.name;
  if (typeof kit['date-format'] === 'string' && kit['date-format'].trim() === '') {
    kit['date-format'] = DEFAULT_KIT['date-format'];
  }

  for (const err of validateKit(kit as unknown as Kit)) {
    errors.push(err);
    kit[err.key] = DEFAULT_KIT[err.key as keyof Kit];
  }

  const extra: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fm)) {
    if (!(KIT_KEYS as string[]).includes(k)) extra[k] = v;
  }
  return { kit: kit as unknown as Kit, extra, errors, readOnly };
}

/** Frontmatter object: schema key first, kit keys in declaration order, then extra. */
export function serializeKit(kit: Kit, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of KIT_KEYS) out[key] = kit[key];
  for (const [k, v] of Object.entries(extra)) {
    if (!(k in out)) out[k] = v;
  }
  return out;
}
