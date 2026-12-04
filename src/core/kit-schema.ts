// Kit schema: defaults, coercion, validation, migrations, serialization. PURE.
import { isHexColor } from './color';
import {
  KIT_SCHEMA_VERSION,
  type FieldError,
  type Kit,
  type KitFont,
  type KitLoadResult,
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
};

export const FONTS: readonly KitFont[] = ['helvetica', 'times', 'courier'];
export const LOGO_POSITIONS: readonly LogoPosition[] = [
  'header-left', 'header-right', 'footer-left', 'footer-right', 'none',
];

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
};

const COLOR_KEYS: (keyof Kit)[] = ['color-primary', 'color-secondary', 'watermark-color'];

/** Text keys where an emptied property means "no text" rather than "use the default". */
const CLEARABLE_KEYS: (keyof Kit)[] = [
  'logo', 'header-left', 'header-center', 'header-right',
  'footer-left', 'footer-center', 'footer-right', 'watermark-text',
];

/** Kit keys in declaration order (schema key first). */
export const KIT_KEYS = Object.keys(DEFAULT_KIT) as (keyof Kit)[];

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
      if (key === 'font' || key === 'logo-position') value = value.trim().toLowerCase();
      else if (COLOR_KEYS.includes(key) || key === 'date-format' || key === 'logo') value = value.trim();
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
