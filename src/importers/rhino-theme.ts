// Import themes written by the Rhino PDF Export plugin (F9). PURE.
//
// Only the documented data format is read (field names from the plugin's
// README and type list, see docs/research/brand-kit-findings.md Q6). No code
// from that plugin (GPL-3.0) is used.
import { normalizeHex } from '../core/color';
import type { Kit } from '../core/types';

export interface ImportedTheme {
  name: string;
  kit: Partial<Kit>;
  /**
   * Raw `logoPath` from the theme (a vault-relative path in the source vault). Not part of
   * `kit`: the caller resolves it against the vault and copies the file into the kit folder.
   */
  logoSource?: string;
  /** Source fields that were not mapped, plus notes about mapped ones that need attention. */
  unmapped: string[];
}

type Obj = Record<string, unknown>;

const SKIPPED = new Set(['id', 'builtin', 'name']);

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Fields that identify an object as a theme when it is passed on its own. */
const THEME_HINTS = [
  'primaryColor', 'accentColor', 'logoPath', 'headerText', 'footerText', 'showPagination',
  'watermarkText', 'name', 'id',
];

/** Convert Rhino placeholders to ours. Notes go to `notes`. */
function convertPlaceholders(text: string, field: string, notes: string[]): string {
  let out = text
    .replace(/\{fm\.([^{}]+)\}/g, (_m, key: string) => `{prop:${key.trim()}}`)
    .replace(/\{filename\}/g, '{file}')
    .replace(/\{author\}/g, '{prop:author}');
  if (/\{time\}/.test(out)) {
    out = out.replace(/\{time\}/g, '');
    notes.push(`{time} placeholder in ${field} (removed; no equivalent)`);
  }
  return out.replace(/[ \t]{2,}/g, ' ').trim();
}

/** "12mm", "1.2cm", "40px", "30pt", "0.5in" or a bare number (mm) -> millimetres. */
function lengthToMm(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value !== 'string') return null;
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|in|pt|px)?\s*$/i.exec(value);
  if (!m) return null;
  const n = Number(m[1]);
  switch ((m[2] ?? 'mm').toLowerCase()) {
    case 'cm': return n * 10;
    case 'in': return n * 25.4;
    case 'pt': return (n * 25.4) / 72;
    case 'px': return (n * 25.4) / 96;
    default: return n;
  }
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*(?:px|pt|deg)?\s*$/i.exec(value);
    if (m) return Number(m[1]);
  }
  return null;
}

function toBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function importOne(theme: Obj, index: number): ImportedTheme {
  const kit: Partial<Kit> = {};
  const unmapped: string[] = [];
  const handled = new Set<string>();
  const take = (key: string): unknown => {
    handled.add(key);
    return theme[key];
  };
  const has = (v: unknown) => v !== undefined && v !== null;

  const rawName = theme.name;
  const name = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : `Imported theme ${index + 1}`;
  kit.name = name;

  // Colors
  for (const [src, dest] of [['primaryColor', 'color-primary'], ['accentColor', 'color-secondary']] as const) {
    const v = take(src);
    if (!has(v)) continue;
    const hex = typeof v === 'string' ? normalizeHex(v) : null;
    if (hex) kit[dest] = hex;
    else unmapped.push(`${src} (not a #RRGGBB color)`);
  }

  // Logo: returned raw; the Obsidian layer resolves it in the vault and copies the file.
  let logoSource: string | undefined;
  const logoPath = take('logoPath');
  if (typeof logoPath === 'string' && logoPath.trim()) logoSource = logoPath.trim();
  const showLogo = toBool(take('showHeaderLogo'));
  if (showLogo === false) kit['logo-position'] = 'none';
  else if (showLogo === true) kit['logo-position'] = 'header-left';
  const logoHeight = take('headerLogoHeight');
  if (has(logoHeight)) {
    const mm = lengthToMm(logoHeight);
    if (mm !== null && mm >= 1 && mm <= 50) kit['logo-height-mm'] = round1(mm);
    else unmapped.push('headerLogoHeight (could not be converted to 1-50 mm)');
  }

  // Header / footer text
  const headerText = take('headerText');
  if (typeof headerText === 'string') {
    const converted = convertPlaceholders(headerText, 'headerText', unmapped);
    kit['header-left'] = converted;
    // A theme has one header text; do not add the default kit's "{title}" on the right as well.
    kit['header-center'] = '';
    kit['header-right'] = '';
    // Rhino shows its header from page 2 on.
    if (converted !== '') kit['first-page-header'] = false;
  }
  const footerText = take('footerText');
  if (typeof footerText === 'string') {
    kit['footer-left'] = convertPlaceholders(footerText, 'footerText', unmapped);
  }

  // Pagination
  const showPagination = toBool(take('showPagination'));
  const paginationFormat = take('paginationFormat');
  if (showPagination === false) {
    kit['page-numbers'] = false;
    kit['footer-right'] = '';
  } else {
    if (showPagination === true) kit['page-numbers'] = true;
    if (typeof paginationFormat === 'string' && paginationFormat.trim()) {
      kit['footer-right'] = convertPlaceholders(paginationFormat, 'paginationFormat', unmapped);
      kit['page-numbers'] = true;
    }
  }

  // Watermark
  const wmText = take('watermarkText');
  if (typeof wmText === 'string' && wmText.trim()) {
    kit.watermark = true;
    kit['watermark-text'] = convertPlaceholders(wmText, 'watermarkText', unmapped);
  } else if (typeof wmText === 'string') {
    kit.watermark = false;
  }
  const wmColor = take('watermarkColor');
  if (has(wmColor)) {
    const hex = typeof wmColor === 'string' ? normalizeHex(wmColor) : null;
    if (hex) kit['watermark-color'] = hex;
    else unmapped.push('watermarkColor (not a #RRGGBB color)');
  }
  const wmOpacity = take('watermarkOpacity');
  if (has(wmOpacity)) {
    const n = toNumber(wmOpacity);
    if (n !== null && n >= 0 && n <= 1) kit['watermark-opacity'] = n;
    else unmapped.push('watermarkOpacity (expected 0 to 1)');
  }
  const wmSize = take('watermarkFontSize');
  if (has(wmSize)) {
    const n = toNumber(wmSize);
    if (n !== null && n >= 4 && n <= 200) kit['watermark-size'] = n;
    else unmapped.push('watermarkFontSize (expected 4 to 200)');
  }
  const wmRotation = take('watermarkRotation');
  if (has(wmRotation)) {
    const n = toNumber(wmRotation);
    if (n !== null && n >= -360 && n <= 360) kit['watermark-angle'] = n;
    else unmapped.push('watermarkRotation (expected -360 to 360)');
  }

  // Margins are page margins, not header/footer bands.
  if (has(take('margins'))) unmapped.push('margins (page margins, not header and footer bands)');

  for (const key of Object.keys(theme)) {
    if (handled.has(key) || SKIPPED.has(key)) continue;
    unmapped.push(key);
  }
  return logoSource === undefined ? { name, kit, unmapped } : { name, kit, logoSource, unmapped };
}

/**
 * Convert Rhino theme JSON into kit values.
 * Accepts an array of themes, a single theme, or an object with a `themes` array.
 */
export function importRhinoThemes(json: unknown): { kits: ImportedTheme[]; error: string | null } {
  let list: unknown[];
  if (Array.isArray(json)) list = json;
  else if (isObj(json) && Array.isArray(json.themes)) list = json.themes;
  else if (isObj(json) && THEME_HINTS.some((k) => k in json)) list = [json];
  else return { kits: [], error: 'Not a Rhino theme file: expected a theme, a list of themes, or an object with a "themes" list.' };

  const themes = list.filter(isObj);
  if (themes.length === 0) return { kits: [], error: 'No themes found in the file.' };
  return { kits: themes.map((t, i) => importOne(t, i)), error: null };
}
