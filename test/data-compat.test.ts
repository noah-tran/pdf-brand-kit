// ADR-0009 code changes of 0.2.1 that live in the pure core: the newer-version messages of a package, the kit
// editor notice for a read-only kit, the stamp dialog line for ignored note properties, and a package that
// keeps the schema number of the kit it carries.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  KIT_SCHEMA_VERSION,
  NEWER_KIT_MESSAGE,
  applyNoteOverrides,
  ignoredPropertiesLine,
  importErrorMessage,
  newerKitRefusal,
  packKit,
  parseIssueNotice,
  parseKit,
  serializeKit,
  unpackKit,
} from '../src/core';

const NEWER = KIT_SCHEMA_VERSION + 1;

/** A kit as a newer plugin saved it: its own schema number, an enum value and a range that this version does not know. */
const newerFrontmatter = (): Record<string, unknown> => ({
  ...serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }, { tags: ['brand-kit'], 'x-new-key': { nested: [1, 2] } }),
  'brand-kit-schema': NEWER,
  'letterhead-fit': 'cover',
  'header-size': 300,
  font: 'palatino',
});

const packageText = (over: Record<string, unknown>): string =>
  JSON.stringify({ format: 'brand-kit', formatVersion: 1, kitSchema: KIT_SCHEMA_VERSION, kit: serializeKit(DEFAULT_KIT), body: '', files: [], ...over });

describe('package of a newer plugin version (items 3 and 4)', () => {
  it('a newer formatVersion reads "made with a newer version", not "Not a brand kit file."', () => {
    const { pkg, error } = unpackKit(packageText({ formatVersion: 2 }));
    expect(pkg).toBeNull();
    expect(error).toBe(NEWER_KIT_MESSAGE);
    expect(importErrorMessage(error)).toBe('This kit was made with a newer version of the plugin.');
  });

  it('shows the newer-version message for any whole formatVersion above 1', () => {
    for (const v of [2, 3, 10]) expect(importErrorMessage(unpackKit(packageText({ formatVersion: v })).error)).toBe(NEWER_KIT_MESSAGE);
  });

  it.each([0, -1, 1.5, '2', null, 'one'])('a formatVersion of %j is still "Not a brand kit file."', (v) => {
    const { pkg, error } = unpackKit(packageText({ formatVersion: v }));
    expect(pkg).toBeNull();
    expect(error).toMatch(/Unsupported package format version/);
    expect(importErrorMessage(error)).toBe('Not a brand kit file.');
  });

  it('the other format errors keep their messages', () => {
    expect(importErrorMessage(unpackKit('{').error)).toBe('Not a brand kit file.');
    expect(importErrorMessage(unpackKit(packageText({ format: 'other' })).error)).toBe('Not a brand kit file.');
    expect(importErrorMessage(unpackKit(packageText({ files: [{ path: '../x', text: '' }] })).error)).toMatch(/Unsafe file path/);
  });

  it('refuses a package whose kitSchema is newer', () => {
    const { pkg } = unpackKit(packageText({ kitSchema: NEWER }));
    expect(pkg && newerKitRefusal(pkg)).toBe(NEWER_KIT_MESSAGE);
  });

  it('refuses a package whose kit carries a newer brand-kit-schema, whatever its kitSchema says', () => {
    const { pkg } = unpackKit(packageText({ kit: newerFrontmatter() }));
    expect(pkg?.kitSchema).toBe(KIT_SCHEMA_VERSION);
    expect(pkg && newerKitRefusal(pkg)).toBe(NEWER_KIT_MESSAGE);
  });

  it('refuses a newer schema written as text, which parseKit reads as a number', () => {
    const { pkg } = unpackKit(packageText({ kit: { ...newerFrontmatter(), 'brand-kit-schema': `${NEWER}` } }));
    expect(pkg && newerKitRefusal(pkg)).toBe(NEWER_KIT_MESSAGE);
  });

  it('accepts the current and older schemas', () => {
    for (const n of [0, 1, KIT_SCHEMA_VERSION]) {
      const { pkg } = unpackKit(packageText({ kitSchema: n, kit: { ...serializeKit(DEFAULT_KIT), 'brand-kit-schema': n } }));
      expect(pkg && newerKitRefusal(pkg), `schema ${n}`).toBeNull();
    }
  });
});

describe('packKit keeps the schema number of the frontmatter it packs (item 2)', () => {
  it('a kit of a newer schema is packed as written: its own number, its unknown values and keys untouched', () => {
    const fm = newerFrontmatter();
    const { pkg, error } = unpackKit(packKit(fm, 'body', []));
    expect(error).toBeNull();
    expect(pkg?.kitSchema).toBe(NEWER);
    expect(pkg?.kit).toEqual(fm);
  });

  it('reads the schema as parseKit does: text and missing values', () => {
    expect(unpackKit(packKit({ 'brand-kit-schema': `${NEWER}` }, '', [])).pkg?.kitSchema).toBe(NEWER);
    expect(unpackKit(packKit({}, '', [])).pkg?.kitSchema).toBe(KIT_SCHEMA_VERSION);
    expect(unpackKit(packKit({ 'brand-kit-schema': 'two' }, '', [])).pkg?.kitSchema).toBe(KIT_SCHEMA_VERSION);
    expect(unpackKit(packKit({ 'brand-kit-schema': 1.5 }, '', [])).pkg?.kitSchema).toBe(KIT_SCHEMA_VERSION);
  });
});

describe('kit editor notice for values replaced by defaults (item 5)', () => {
  it('a kit the editor can save keeps the invitation to save the corrected values', () => {
    expect(parseIssueNotice(['font', 'header-size'], false)).toBe(
      'Some values in kit.md were invalid and were replaced by defaults: font, header-size. Save to write the corrected values.',
    );
  });

  it('a read-only kit never invites a save: its values stay in kit.md', () => {
    const text = parseIssueNotice(['font', 'header-size'], true);
    expect(text).toBe(
      'Some values in kit.md are not valid for this version of the plugin: font, header-size. They are kept in kit.md as written; this version cannot save the kit.',
    );
    expect(text).not.toMatch(/Save to write|replaced by defaults/i);
  });

  it('a kit of a newer schema with unknown values produces issues, and the notice for them is the read-only one', () => {
    const r = parseKit(newerFrontmatter());
    expect(r.readOnly).toBe(true);
    expect(r.errors.map((e) => e.key).sort()).toEqual(['font', 'header-size', 'letterhead-fit']);
    const text = parseIssueNotice(r.errors.map((e) => e.key), r.readOnly);
    for (const key of ['font', 'header-size', 'letterhead-fit']) expect(text).toContain(key);
    expect(text).not.toMatch(/Save to write/);
  });
});

describe('stamp dialog line for ignored note properties (item 6)', () => {
  it('names the ignored properties in one sentence-case line', () => {
    expect(ignoredPropertiesLine(['brand-foo', 'brand-bar'])).toBe('Ignored note properties: brand-foo, brand-bar.');
    expect(ignoredPropertiesLine(['brand-foo'])).toBe('Ignored note properties: brand-foo.');
  });

  it('shows nothing when no property was ignored', () => {
    expect(ignoredPropertiesLine([])).toBeNull();
  });

  it('lists an override of a key this version does not know, and one with a value it cannot use', () => {
    const merged = applyNoteOverrides(DEFAULT_KIT, {
      brand: 'Sample Kit',
      'brand-header-left': 'Client A',
      'brand-letterhead-fit': 'stretch', // not overridable here: a newer version may allow it
      'brand-watermark': 'maybe', // not a boolean
    });
    expect(merged.applied).toEqual(['header-left']);
    expect(ignoredPropertiesLine(merged.ignored)).toBe('Ignored note properties: brand-letterhead-fit, brand-watermark.');
  });

  it('does not list the kit selector or properties that do not start with "brand-"', () => {
    const merged = applyNoteOverrides(DEFAULT_KIT, { brand: 'Sample Kit', title: 'Sample note', branding: 'x' });
    expect(ignoredPropertiesLine(merged.ignored)).toBeNull();
  });
});
