// ADR-0009, enforcement test 1: the schema manifest. A change of a key, type, default, range, enum value, path
// extension, clearable or overridable flag fails here unless `KIT_SCHEMA_VERSION` is bumped (which asks for a new
// committed manifest) and every manifest still extends the one before it.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  KIT_SCHEMA_VERSION,
  OVERRIDABLE_KEYS,
  kitSchemaManifest,
  parseKit,
  serializeKit,
} from '../src/core';
import type { KitKeyManifest, KitSchemaManifest } from '../src/core';
import { MIGRATIONS } from '../src/core/kit-schema';
import { committedManifests, manifestRegressions, readJson } from './helpers/compat';

const entries = (m: KitSchemaManifest) => Object.entries(m.keys);

describe('schema manifest', () => {
  it('equals the committed manifest of the current schema (a kit change needs a schema bump)', () => {
    const committed = readJson<KitSchemaManifest>(`schema-${KIT_SCHEMA_VERSION}.json`);
    expect(kitSchemaManifest()).toEqual(committed);
  });

  it('has a committed manifest for every schema from 1 to the current one, and each extends the one before', () => {
    const all = committedManifests();
    for (let n = 1; n <= KIT_SCHEMA_VERSION; n++) {
      const m = all.get(n);
      expect(m, `schema-${n}.json is missing`).toBeDefined();
      expect(m?.schema).toBe(n);
    }
    for (let n = 2; n <= KIT_SCHEMA_VERSION; n++) {
      const prev = all.get(n - 1) as KitSchemaManifest;
      const next = all.get(n) as KitSchemaManifest;
      expect(manifestRegressions(prev, next), `schema ${n} narrows or removes something of schema ${n - 1}`).toEqual([]);
    }
  });

  it('registers a migration step for every schema below the current one', () => {
    for (let n = 0; n < KIT_SCHEMA_VERSION; n++) expect(MIGRATIONS[n], `MIGRATIONS[${n}]`).toBeTypeOf('function');
  });

  it('lists exactly the keys of DEFAULT_KIT, in order, with their defaults', () => {
    const m = kitSchemaManifest();
    expect(Object.keys(m.keys)).toEqual(Object.keys(DEFAULT_KIT));
    for (const [key, e] of entries(m)) expect(e.default, key).toBe(DEFAULT_KIT[key as keyof typeof DEFAULT_KIT]);
  });

  it('flags as overridable exactly the keys of OVERRIDABLE_KEYS', () => {
    const flagged = entries(kitSchemaManifest()).filter(([, e]) => e.overridable).map(([k]) => k);
    expect(flagged.sort()).toEqual([...OVERRIDABLE_KEYS].sort());
  });

  it('a newly created kit writes every manifest key with its default', () => {
    const written = serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' });
    for (const [key, e] of entries(kitSchemaManifest())) {
      expect(written[key], key).toBe(key === 'name' ? 'Sample Kit' : e.default);
    }
  });
});

describe('schema manifest: the parser does what the manifest says', () => {
  /** parseKit of the key set to `value` on an otherwise empty frontmatter. */
  const parse = (key: string, value: unknown) => {
    const r = parseKit({ [key]: value });
    return { value: r.kit[key as keyof typeof r.kit], errors: r.errors.map((e) => e.key) };
  };

  const byType = (type: KitKeyManifest['type']) => entries(kitSchemaManifest()).filter(([, e]) => e.type === type);

  it('number keys accept both ends of the range and refuse a value just outside it', () => {
    const numbers = byType('number');
    expect(numbers.length).toBeGreaterThan(0);
    for (const [key, e] of numbers) {
      expect(e.min, `${key} has a range`).toBeTypeOf('number');
      expect(e.max, `${key} has a range`).toBeTypeOf('number');
      const min = e.min as number;
      const max = e.max as number;
      expect(parse(key, min), `${key} min`).toEqual({ value: min, errors: [] });
      expect(parse(key, max), `${key} max`).toEqual({ value: max, errors: [] });
      expect(parse(key, `${max}`), `${key} as text`).toEqual({ value: max, errors: [] });
      const step = key === 'watermark-opacity' ? 0.01 : 1;
      expect(parse(key, min - step), `${key} below`).toEqual({ value: e.default, errors: [key] });
      expect(parse(key, max + step), `${key} above`).toEqual({ value: e.default, errors: [key] });
    }
  });

  it('enum keys accept every listed value (also upper-case and padded) and refuse any other', () => {
    const enums = byType('enum');
    expect(enums.map(([k]) => k).sort()).toEqual(['font', 'letterhead-fit', 'letterhead-layer', 'logo-position']);
    for (const [key, e] of enums) {
      expect(e.values?.length, key).toBeGreaterThan(1);
      for (const v of e.values ?? []) {
        expect(parse(key, v), `${key}=${v}`).toEqual({ value: v, errors: [] });
        expect(parse(key, `  ${v.toUpperCase()} `), `${key}=${v} upper`).toEqual({ value: v, errors: [] });
      }
      expect(parse(key, 'sample-new-value'), key).toEqual({ value: e.default, errors: [key] });
    }
  });

  it('path keys with extensions accept each one (in either case) and refuse another; clearable ones can be emptied', () => {
    for (const [key, e] of byType('path')) {
      for (const ext of e.extensions ?? []) {
        expect(parse(key, `assets/file${ext}`), `${key}${ext}`).toEqual({ value: `assets/file${ext}`, errors: [] });
        expect(parse(key, `assets/FILE${ext.toUpperCase()}`).errors, `${key}${ext} upper`).toEqual([]);
      }
      if (e.extensions) expect(parse(key, 'assets/file.sample').errors, key).toEqual([key]);
      expect(parse(key, '../outside.png').errors, `${key} unsafe`).toEqual([key]);
      if (e.clearable) expect(parse(key, ''), `${key} cleared`).toEqual({ value: '', errors: [] });
    }
  });

  it('color keys take #RGB and #RRGGBB in either case and refuse anything else', () => {
    for (const [key] of byType('color')) {
      expect(parse(key, '#abc'), key).toEqual({ value: '#abc', errors: [] });
      expect(parse(key, '#AABBCC'), key).toEqual({ value: '#AABBCC', errors: [] });
      expect(parse(key, 'red').errors, key).toEqual([key]);
    }
  });

  it('boolean keys take true and false (also as text) and refuse anything else', () => {
    for (const [key] of byType('boolean')) {
      expect(parse(key, true), key).toEqual({ value: true, errors: [] });
      expect(parse(key, 'False'), key).toEqual({ value: false, errors: [] });
      expect(parse(key, 'maybe').errors, key).toEqual([key]);
    }
  });

  it('text keys that are clearable take an emptied property as "no text"; the others take the default', () => {
    for (const [key, e] of byType('text')) {
      const emptied = parse(key, null);
      expect(emptied.errors, key).toEqual([]);
      expect(emptied.value, key).toBe(e.clearable ? '' : e.default);
    }
  });

  it('a missing key takes its default without an error', () => {
    const r = parseKit({});
    expect(r.errors).toEqual([]);
    for (const [key, e] of entries(kitSchemaManifest())) expect(r.kit[key as keyof typeof r.kit], key).toBe(e.default);
  });
});

describe('manifestRegressions (the rule that each schema extends the one before)', () => {
  const base: KitSchemaManifest = {
    schema: 1,
    keys: {
      'brand-kit-schema': { type: 'integer', default: 1, min: 0, clearable: false, overridable: false },
      size: { type: 'number', default: 8, min: 4, max: 200, clearable: false, overridable: false },
      font: { type: 'enum', default: 'a', values: ['a', 'b'], clearable: false, overridable: false },
      file: { type: 'path', default: '', extensions: ['.png'], clearable: true, overridable: false },
      title: { type: 'text', default: '', clearable: true, overridable: true },
    },
  };
  const next = (edit: (keys: Record<string, KitKeyManifest>) => void): KitSchemaManifest => {
    const keys = structuredClone(base.keys);
    edit(keys);
    return { schema: 2, keys };
  };

  it('allows new keys, a new schema default, wider ranges, new enum values and extensions, and a newly overridable key', () => {
    const wider = next((k) => {
      (k['brand-kit-schema'] as KitKeyManifest).default = 2;
      Object.assign(k.size as KitKeyManifest, { min: 1, max: 300 });
      (k.font as KitKeyManifest).values = ['a', 'b', 'c'];
      (k.file as KitKeyManifest).extensions = ['.png', '.jpg'];
      k.extra = { type: 'boolean', default: false, clearable: false, overridable: true };
    });
    expect(manifestRegressions(base, wider)).toEqual([]);
  });

  it.each([
    ['a removed key', (k: Record<string, KitKeyManifest>) => { delete k.size; }, 'size: removed'],
    ['a changed type', (k: Record<string, KitKeyManifest>) => { (k.size as KitKeyManifest).type = 'text'; }, 'size: type number -> text'],
    ['a changed default', (k: Record<string, KitKeyManifest>) => { (k.size as KitKeyManifest).default = 9; }, 'size: default 8 -> 9'],
    ['a raised minimum', (k: Record<string, KitKeyManifest>) => { (k.size as KitKeyManifest).min = 5; }, 'size: min narrowed'],
    ['a lowered maximum', (k: Record<string, KitKeyManifest>) => { (k.size as KitKeyManifest).max = 100; }, 'size: max narrowed'],
    ['a removed enum value', (k: Record<string, KitKeyManifest>) => { (k.font as KitKeyManifest).values = ['a']; }, 'font: value "b" removed'],
    ['a removed extension', (k: Record<string, KitKeyManifest>) => { (k.file as KitKeyManifest).extensions = ['.jpg']; }, 'file: extension ".png" removed'],
    ['a key no longer clearable', (k: Record<string, KitKeyManifest>) => { (k.title as KitKeyManifest).clearable = false; }, 'title: no longer clearable'],
    ['a key no longer overridable', (k: Record<string, KitKeyManifest>) => { (k.title as KitKeyManifest).overridable = false; }, 'title: no longer overridable'],
  ])('reports %s', (_name, edit, expected) => {
    expect(manifestRegressions(base, next(edit))).toContain(expected);
  });
});
