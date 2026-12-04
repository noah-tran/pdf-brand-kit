// Per-note overrides (F13): `brand-<key>` properties over the kit. PURE.
import { propertyToString } from './placeholders';
import { OVERRIDABLE_KEYS, type Kit } from './types';
import { DEFAULT_KIT } from './kit-schema';

function coerceBool(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
  }
  return undefined;
}

/**
 * Apply `brand-<key>` properties for the whitelisted keys (OVERRIDABLE_KEYS).
 * - `applied`: kit keys that were overridden, e.g. "header-left".
 * - `ignored`: property names (as written) that start with "brand-" but were not
 *   applied: not whitelisted, or the value had the wrong type. The plain `brand`
 *   property (kit selector) is not an override and is never listed.
 * An empty text property clears that text slot; an empty boolean is ignored.
 * The input kit is not mutated.
 */
export function applyNoteOverrides(
  kit: Kit,
  properties: Record<string, unknown>,
): { kit: Kit; applied: string[]; ignored: string[] } {
  const merged: Record<string, unknown> = { ...kit };
  const applied: string[] = [];
  const ignored: string[] = [];
  const whitelist = OVERRIDABLE_KEYS as readonly string[];

  for (const [prop, value] of Object.entries(properties ?? {})) {
    if (!prop.startsWith('brand-')) continue;
    const key = prop.slice('brand-'.length);
    if (!whitelist.includes(key)) {
      ignored.push(prop);
      continue;
    }
    const kitKey = key as keyof Kit;
    if (typeof DEFAULT_KIT[kitKey] === 'boolean') {
      const b = coerceBool(value);
      if (b === undefined) {
        ignored.push(prop);
        continue;
      }
      merged[kitKey] = b;
    } else {
      if (value !== null && value !== undefined && typeof value === 'object' && !Array.isArray(value)) {
        ignored.push(prop);
        continue;
      }
      merged[kitKey] = propertyToString(value);
    }
    applied.push(kitKey);
  }
  return { kit: merged as unknown as Kit, applied, ignored };
}
