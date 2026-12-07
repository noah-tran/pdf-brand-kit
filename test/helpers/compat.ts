// Helpers for the data-compatibility tests (ADR-0009): the committed corpus under test/fixtures/compat/.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { KitSchemaManifest } from '../../src/core';

export const COMPAT_DIR = fileURLToPath(new URL('../fixtures/compat', import.meta.url));

export function readJson<T = Record<string, unknown>>(...parts: string[]): T {
  return JSON.parse(readFileSync(join(COMPAT_DIR, ...parts), 'utf8')) as T;
}

export function readBytes(...parts: string[]): Uint8Array {
  return new Uint8Array(readFileSync(join(COMPAT_DIR, ...parts)));
}

export function readText(...parts: string[]): string {
  return readFileSync(join(COMPAT_DIR, ...parts), 'utf8');
}

/** The release folders of the corpus (`0.1.0`, `0.2.0`, ...), oldest first. */
export function corpusVersions(): string[] {
  const num = (v: string) => v.split('.').map(Number);
  return readdirSync(COMPAT_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && /^\d+\.\d+\.\d+$/.test(d.name))
    .map((d) => d.name)
    .sort((a, b) => {
      const [a0 = 0, a1 = 0, a2 = 0] = num(a);
      const [b0 = 0, b1 = 0, b2 = 0] = num(b);
      return a0 - b0 || a1 - b1 || a2 - b2;
    });
}

/** The committed manifests `schema-<n>.json`, by schema number. */
export function committedManifests(): Map<number, KitSchemaManifest> {
  const out = new Map<number, KitSchemaManifest>();
  for (const name of readdirSync(COMPAT_DIR)) {
    const m = /^schema-(\d+)\.json$/.exec(name);
    if (m && existsSync(join(COMPAT_DIR, name))) out.set(Number(m[1]), readJson<KitSchemaManifest>(name));
  }
  return out;
}

/**
 * What changed between two schema manifests that the change rules forbid (ADR-0009, rule 3): a key removed, its
 * type or default changed, a range narrowed, an enum value or path extension removed, a clearable or overridable
 * key turned off. Adding keys, values, extensions and widening ranges is allowed. The schema key's default is the
 * schema number itself, so it is not compared.
 */
export function manifestRegressions(prev: KitSchemaManifest, next: KitSchemaManifest): string[] {
  const problems: string[] = [];
  for (const [key, p] of Object.entries(prev.keys)) {
    const n = next.keys[key];
    if (!n) {
      problems.push(`${key}: removed`);
      continue;
    }
    if (n.type !== p.type) problems.push(`${key}: type ${p.type} -> ${n.type}`);
    if (key !== 'brand-kit-schema' && n.default !== p.default) {
      problems.push(`${key}: default ${JSON.stringify(p.default)} -> ${JSON.stringify(n.default)}`);
    }
    // A bound that did not exist before is a narrowing, and so is a bound that moved inwards.
    if (p.min === undefined ? n.min !== undefined : n.min === undefined || n.min > p.min) problems.push(`${key}: min narrowed`);
    if (p.max === undefined ? n.max !== undefined : n.max === undefined || n.max < p.max) problems.push(`${key}: max narrowed`);
    for (const v of p.values ?? []) if (!n.values?.includes(v)) problems.push(`${key}: value "${v}" removed`);
    // A path key that took any file name and now needs an extension is a narrowing too.
    if (p.extensions === undefined && n.extensions !== undefined) problems.push(`${key}: extensions added to an open path`);
    for (const e of p.extensions ?? []) if (!n.extensions?.includes(e)) problems.push(`${key}: extension "${e}" removed`);
    if (p.clearable && !n.clearable) problems.push(`${key}: no longer clearable`);
    if (p.overridable && !n.overridable) problems.push(`${key}: no longer overridable`);
  }
  return problems;
}
