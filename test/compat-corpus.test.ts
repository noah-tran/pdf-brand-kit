// ADR-0009, enforcement test 2: the release corpus. test/fixtures/compat/<version>/ holds what that release wrote
// (kit frontmatter, a hand-written frontmatter, a package, note properties); it is never edited after the release.
// This version reads every one of them without an error, migrates it to the current schema in memory and gets the
// values that were written.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  KIT_SCHEMA_VERSION,
  applyNoteOverrides,
  filesFromPackage,
  newerKitRefusal,
  parseKit,
  serializeKit,
  unpackKit,
} from '../src/core';
import { corpusVersions, readBytes, readJson, readText } from './helpers/compat';

interface Expected {
  writtenBy: string;
  kitSchema: number;
  kit: Record<string, unknown>;
  extra: Record<string, unknown>;
  body: string;
  files: string[];
  handwritten: { kit: Record<string, unknown>; extra: Record<string, unknown> };
  note: { applied: string[]; ignored: string[]; values: Record<string, unknown> };
}

/** The current kit with the keys this release wrote set to what it wrote; keys it did not know have the defaults. */
const expectedKit = (written: Record<string, unknown>) => ({ ...DEFAULT_KIT, ...written, 'brand-kit-schema': KIT_SCHEMA_VERSION });

describe('release corpus', () => {
  it('holds a folder for 0.1.0, 0.1.1, 0.1.2 and 0.2.0', () => {
    expect(corpusVersions()).toEqual(expect.arrayContaining(['0.1.0', '0.1.1', '0.1.2', '0.2.0']));
  });

  describe.each(corpusVersions())('written by %s', (version) => {
    const expected = readJson<Expected>(version, 'expected.json');

    it('kit.md frontmatter: no error, the written values, and the schema key migrated to the current one', () => {
      const fm = readJson(version, 'kit.json');
      expect(fm['brand-kit-schema']).toBe(expected.kitSchema);
      const before = structuredClone(fm);
      const r = parseKit(fm);
      expect(r.errors).toEqual([]);
      expect(r.readOnly).toBe(false);
      expect(r.kit).toEqual(expectedKit(expected.kit));
      expect(r.extra).toEqual(expected.extra);
      expect(fm).toEqual(before); // read in memory: the input is not touched
    });

    it('kit.md frontmatter: sets every key away from its default, so a lost value cannot hide behind a default', () => {
      for (const [key, value] of Object.entries(expected.kit)) {
        expect(value, `${version} ${key} equals the default`).not.toEqual(DEFAULT_KIT[key as keyof typeof DEFAULT_KIT]);
      }
    });

    it('kit.md frontmatter: writing it again and reading that gives the same kit', () => {
      const r = parseKit(readJson(version, 'kit.json'));
      const again = parseKit(serializeKit(r.kit, r.extra));
      expect(again.errors).toEqual([]);
      expect(again.kit).toEqual(r.kit);
      expect(again.extra).toEqual(r.extra);
    });

    it('hand-written frontmatter without a schema key: read as schema 0, no error, text coerced', () => {
      const fm = readJson(version, 'kit-handwritten.json');
      expect('brand-kit-schema' in fm).toBe(false);
      const r = parseKit(fm);
      expect(r.errors).toEqual([]);
      expect(r.readOnly).toBe(false);
      expect(r.kit).toEqual(expectedKit(expected.handwritten.kit));
      expect(r.extra).toEqual(expected.handwritten.extra);
    });

    it('package: unpacks, is not refused as newer, and its kit, body and files come out as written', () => {
      const { pkg, error } = unpackKit(readText(version, 'package.brandkit.json'));
      expect(error).toBeNull();
      if (!pkg) throw new Error('no package');
      expect(pkg.formatVersion).toBe(1);
      expect(pkg.kitSchema).toBe(expected.kitSchema);
      expect(newerKitRefusal(pkg)).toBeNull();
      const r = parseKit(pkg.kit);
      expect(r.errors).toEqual([]);
      expect(r.kit).toEqual(expectedKit(expected.kit));
      expect(r.extra).toEqual(expected.extra);
      expect(pkg.body).toBe(expected.body);

      const { files, skipped } = filesFromPackage(pkg.files);
      expect(skipped).toBe(0);
      expect(files.map((f) => f.path)).toEqual(expected.files);
      for (const f of files) {
        const original = f.path.startsWith('blocks/')
          ? new TextEncoder().encode(readText(version, f.path))
          : readBytes(version, f.path);
        expect([...f.data], f.path).toEqual([...original]);
      }
    });

    it('note properties: `brand` and the `brand-*` overrides apply as they did, and the unknown ones are listed', () => {
      const note = readJson<Record<string, unknown>>(version, 'note.json');
      const r = parseKit(readJson(version, 'kit.json'));
      const merged = applyNoteOverrides(r.kit, note);
      expect(merged.applied).toEqual(expected.note.applied);
      expect(merged.ignored).toEqual(expected.note.ignored);
      for (const [key, value] of Object.entries(expected.note.values)) {
        expect(merged.kit[key as keyof typeof merged.kit], key).toEqual(value);
      }
      expect(note['brand']).toBe('Sample Kit'); // the kit selector is not an override
      expect(merged.ignored).not.toContain('brand');
    });
  });
});
