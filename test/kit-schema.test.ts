import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, KIT_SCHEMA_VERSION, OVERRIDABLE_KEYS, parseKit, serializeKit, validateKit, type Kit } from '../src/core';
import { KIT_KEYS, MIGRATIONS, migrateFrontmatter, type Migration } from '../src/core/kit-schema';

describe('DEFAULT_KIT', () => {
  it('has the documented values', () => {
    expect(DEFAULT_KIT).toEqual({
      'brand-kit-schema': 2,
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
      'band-top-mm': 4,
      'band-bottom-mm': 5,
      'band-left-mm': 18,
      'band-right-mm': 18,
      'first-page-header': true,
      'first-page-footer': true,
      'first-page-number': true,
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
    });
  });

  it('is at schema 2 and has exactly 16 keys more than schema 1', () => {
    expect(KIT_SCHEMA_VERSION).toBe(2);
    expect(KIT_KEYS).toHaveLength(32 + 16);
  });

  it('is itself valid', () => {
    expect(validateKit(DEFAULT_KIT)).toEqual([]);
  });
});

describe('parseKit', () => {
  it('fills defaults for an empty or schema-only source without errors', () => {
    for (const fm of [{}, { 'brand-kit-schema': 1 }]) {
      const r = parseKit(fm);
      expect(r.kit).toEqual(DEFAULT_KIT);
      expect(r.errors).toEqual([]);
      expect(r.extra).toEqual({});
      expect(r.readOnly).toBe(false);
    }
  });

  it('does not share state with DEFAULT_KIT', () => {
    const r = parseKit({});
    r.kit.name = 'changed';
    expect(DEFAULT_KIT.name).toBe('New kit');
  });

  it('coerces strings from YAML-ish sources', () => {
    const r = parseKit({
      'header-size': '11',
      'header-rule': 'false',
      'page-numbers': 'TRUE',
      watermark: 'true',
      'watermark-opacity': '0.25',
      'band-top-mm': ' 12 ',
      name: 42,
    });
    expect(r.errors).toEqual([]);
    expect(r.kit['header-size']).toBe(11);
    expect(r.kit['header-rule']).toBe(false);
    expect(r.kit['page-numbers']).toBe(true);
    expect(r.kit.watermark).toBe(true);
    expect(r.kit['watermark-opacity']).toBe(0.25);
    expect(r.kit['band-top-mm']).toBe(12);
    expect(r.kit.name).toBe('42');
  });

  it('treats an emptied text property as empty text, but an emptied number as default', () => {
    const r = parseKit({ 'header-right': null, 'footer-right': '', 'header-size': null, name: null });
    expect(r.kit['header-right']).toBe('');
    expect(r.kit['footer-right']).toBe('');
    expect(r.kit['header-size']).toBe(9);
    expect(r.kit.name).toBe('New kit');
    expect(r.errors).toEqual([]);
  });

  it('reports wrong types and uses the default', () => {
    const r = parseKit({ 'header-size': 'big', 'header-rule': 'maybe', 'footer-left': { a: 1 } });
    expect(r.errors.map((e) => e.key).sort()).toEqual(['footer-left', 'header-rule', 'header-size']);
    expect(r.kit['header-size']).toBe(9);
    expect(r.kit['header-rule']).toBe(true);
    expect(r.kit['footer-left']).toBe('');
  });

  it('validates colors, ranges and enums, falling back to defaults', () => {
    const r = parseKit({
      'color-primary': 'blue',
      'color-secondary': '#12345',
      'watermark-color': '#abc',
      'watermark-opacity': 1.5,
      'header-size': 3,
      'footer-size': 201,
      'band-top-mm': -1,
      'band-left-mm': 51,
      'logo-height-mm': 0,
      font: 'comic-sans',
      'logo-position': 'middle',
      logo: '../secret.png',
    });
    const bad = r.errors.map((e) => e.key).sort();
    expect(bad).toEqual([
      'band-left-mm', 'band-top-mm', 'color-primary', 'color-secondary', 'font', 'footer-size',
      'header-size', 'logo', 'logo-height-mm', 'logo-position', 'watermark-opacity',
    ].sort());
    expect(r.kit['color-primary']).toBe(DEFAULT_KIT['color-primary']);
    expect(r.kit['watermark-color']).toBe('#abc'); // short hex is valid
    expect(r.kit['watermark-opacity']).toBe(DEFAULT_KIT['watermark-opacity']);
    expect(r.kit.font).toBe('helvetica');
    expect(r.kit.logo).toBe('');
    expect(validateKit(r.kit)).toEqual([]);
  });

  it('accepts boundary values and normalizes enum case', () => {
    const r = parseKit({
      'header-size': 4, 'footer-size': 200, 'watermark-size': 200, 'watermark-opacity': 0,
      'band-top-mm': 0, 'band-bottom-mm': 50, font: 'Times', 'logo-position': 'NONE',
    });
    expect(r.errors).toEqual([]);
    expect(r.kit.font).toBe('times');
    expect(r.kit['logo-position']).toBe('none');
  });

  it('accepts safe relative logo paths and rejects unsafe ones', () => {
    expect(parseKit({ logo: 'assets/logo.png' }).errors).toEqual([]);
    for (const bad of ['/etc/x.png', 'C:/x.png', 'a\\b.png', 'a/../b.png', './a.png']) {
      expect(parseKit({ logo: bad }).errors.map((e) => e.key)).toEqual(['logo']);
    }
  });

  it('keeps unknown keys in extra', () => {
    const r = parseKit({ name: 'Client A', tags: ['brand-kit'], 'x-custom': { a: 1 } });
    expect(r.extra).toEqual({ tags: ['brand-kit'], 'x-custom': { a: 1 } });
    expect(r.kit.name).toBe('Client A');
  });

  it('marks a newer schema read-only and keeps its version', () => {
    const r = parseKit({ 'brand-kit-schema': KIT_SCHEMA_VERSION + 1, name: 'Future', 'new-key': 1 });
    expect(r.readOnly).toBe(true);
    expect(r.kit['brand-kit-schema']).toBe(KIT_SCHEMA_VERSION + 1);
    expect(r.kit.name).toBe('Future');
    expect(r.extra).toEqual({ 'new-key': 1 });
  });

  it('reports a non-numeric schema key', () => {
    const r = parseKit({ 'brand-kit-schema': 'one' });
    expect(r.errors.map((e) => e.key)).toEqual(['brand-kit-schema']);
    expect(r.readOnly).toBe(false);
  });

  it('migrates a missing schema key (v0) to the current version', () => {
    const r = parseKit({ name: 'Old kit' });
    expect(r.kit['brand-kit-schema']).toBe(KIT_SCHEMA_VERSION);
    expect(r.readOnly).toBe(false);
  });

  it('accepts a numeric string for the schema key', () => {
    const r = parseKit({ 'brand-kit-schema': '1' });
    expect(r.kit['brand-kit-schema']).toBe(KIT_SCHEMA_VERSION);
    expect(r.errors).toEqual([]);
  });
});

describe('schema 2 keys', () => {
  it('parses a v1 kit with no errors and the v2 defaults', () => {
    const v1: Record<string, unknown> = { ...DEFAULT_KIT, 'brand-kit-schema': 1, name: 'Client A', tags: ['brand-kit'] };
    for (const key of KIT_KEYS.slice(KIT_KEYS.indexOf('first-page-number') + 1)) delete v1[key];
    expect(Object.keys(v1)).not.toContain('cover');
    const r = parseKit(v1);
    expect(r.errors).toEqual([]);
    expect(r.readOnly).toBe(false);
    expect(r.kit).toEqual({ ...DEFAULT_KIT, name: 'Client A' });
    expect(r.kit['brand-kit-schema']).toBe(2);
    expect(r.extra).toEqual({ tags: ['brand-kit'] });
  });

  it('saving a v1 kit writes schema 2 with every key and keeps unknown keys', () => {
    const r = parseKit({ 'brand-kit-schema': 1, name: 'Client A', 'x-custom': { a: 1 }, tags: ['brand-kit'] });
    const out = serializeKit(r.kit, r.extra);
    expect(out['brand-kit-schema']).toBe(2);
    expect(Object.keys(out).slice(0, KIT_KEYS.length)).toEqual(KIT_KEYS);
    expect(out['x-custom']).toEqual({ a: 1 });
    expect(out.tags).toEqual(['brand-kit']);
    expect(parseKit(out).kit).toEqual(r.kit);
  });

  it('registers MIGRATIONS[1] as a step that changes nothing', () => {
    expect(typeof MIGRATIONS[1]).toBe('function');
    const fm = { name: 'X', 'header-left': 'a' };
    expect(MIGRATIONS[1]?.(fm)).toEqual(fm);
    expect(migrateFrontmatter(fm, 1, 2)).toEqual(fm);
    expect(migrateFrontmatter(fm, 0, 2)).toEqual(fm);
  });

  it('opens schema 3 read-only without migrating and keeps its keys', () => {
    const r = parseKit({ 'brand-kit-schema': 3, name: 'Future', cover: true, 'cover-title': 'T', 'future-key': 1 });
    expect(r.readOnly).toBe(true);
    expect(r.kit['brand-kit-schema']).toBe(3);
    expect(r.kit.cover).toBe(true);
    expect(r.kit['cover-title']).toBe('T');
    expect(r.extra).toEqual({ 'future-key': 1 });
  });

  it('accepts valid values of every new key and coerces YAML-ish strings', () => {
    const r = parseKit({
      'shrink-content': 'true',
      'shrink-top-mm': '12.5',
      'shrink-bottom-mm': 100,
      'watermark-image': 'assets/mark.PNG',
      'watermark-image-width-pct': '5',
      'first-page-watermark': false,
      'mirror-even-pages': 'TRUE',
      letterhead: ' assets/letterhead.pdf ',
      'letterhead-first': 'assets/first.pdf',
      'first-page-letterhead': false,
      'letterhead-fit': ' Stretch ',
      'letterhead-layer': 'OVER',
      cover: true,
      'cover-title': 'Report: {title}',
      'cover-subtitle': 'Client A',
      'cover-date': '{date}',
    });
    expect(r.errors).toEqual([]);
    expect(r.kit['shrink-content']).toBe(true);
    expect(r.kit['shrink-top-mm']).toBe(12.5);
    expect(r.kit['shrink-bottom-mm']).toBe(100);
    expect(r.kit['watermark-image']).toBe('assets/mark.PNG');
    expect(r.kit['watermark-image-width-pct']).toBe(5);
    expect(r.kit['mirror-even-pages']).toBe(true);
    expect(r.kit.letterhead).toBe('assets/letterhead.pdf');
    expect(r.kit['letterhead-fit']).toBe('stretch');
    expect(r.kit['letterhead-layer']).toBe('over');
    expect(r.kit['cover-title']).toBe('Report: {title}');
  });

  it('accepts .jpg and .jpeg for the watermark image', () => {
    for (const p of ['assets/a.jpg', 'assets/a.jpeg', 'assets/a.png']) {
      expect(parseKit({ 'watermark-image': p }).errors).toEqual([]);
    }
  });

  it('rejects out-of-range numbers and bad enums, falling back to defaults', () => {
    const r = parseKit({
      'shrink-top-mm': -1,
      'shrink-bottom-mm': 101,
      'watermark-image-width-pct': 4,
      'letterhead-fit': 'zoom',
      'letterhead-layer': 'middle',
      'shrink-content': 'yes',
      cover: 'maybe',
    });
    expect(r.errors.map((e) => e.key).sort()).toEqual([
      'cover', 'letterhead-fit', 'letterhead-layer', 'shrink-bottom-mm', 'shrink-content',
      'shrink-top-mm', 'watermark-image-width-pct',
    ]);
    expect(r.kit).toEqual(DEFAULT_KIT);
    expect(parseKit({ 'watermark-image-width-pct': 101 }).errors.map((e) => e.key)).toEqual(['watermark-image-width-pct']);
    expect(parseKit({ 'watermark-image-width-pct': 100 }).errors).toEqual([]);
  });

  it('requires .pdf for letterhead keys and .png/.jpg/.jpeg for the watermark image', () => {
    for (const [key, bad] of [
      ['letterhead', 'assets/letterhead.png'],
      ['letterhead', 'assets/letterhead'],
      ['letterhead-first', 'assets/first.pdf.txt'],
      ['watermark-image', 'assets/mark.pdf'],
      ['watermark-image', 'assets/mark.gif'],
      ['watermark-image', 'assets/mark.svg'],
    ] as const) {
      const r = parseKit({ [key]: bad });
      expect(r.errors.map((e) => e.key)).toEqual([key]);
      expect(r.kit[key]).toBe('');
    }
  });

  it('requires safe relative paths for the new path keys', () => {
    const cases: [string, string][] = [
      ['letterhead', '/abs/l.pdf'], ['letterhead', 'C:/l.pdf'], ['letterhead', 'a\\l.pdf'],
      ['letterhead-first', 'a/../l.pdf'], ['letterhead-first', './l.pdf'],
      ['watermark-image', '../m.png'], ['watermark-image', 'a//m.png'],
    ];
    for (const [key, bad] of cases) {
      expect(parseKit({ [key]: bad }).errors.map((e) => e.key)).toEqual([key]);
    }
  });

  it('treats an emptied clearable key as empty, including cover texts', () => {
    const r = parseKit({
      'watermark-image': null, letterhead: null, 'letterhead-first': null,
      'cover-title': null, 'cover-subtitle': null, 'cover-date': null,
    });
    expect(r.errors).toEqual([]);
    expect(r.kit['cover-title']).toBe('');
    expect(r.kit['cover-date']).toBe('');
    expect(r.kit.letterhead).toBe('');
    expect(parseKit({ 'cover-title': '' }).kit['cover-title']).toBe('');
  });

  it('treats an emptied non-clearable key as its default', () => {
    const r = parseKit({ 'shrink-top-mm': null, 'letterhead-fit': null, 'first-page-watermark': null, cover: null });
    expect(r.errors).toEqual([]);
    expect(r.kit).toEqual(DEFAULT_KIT);
  });

  it('round-trips a kit that uses every new key', () => {
    const kit: Kit = {
      ...DEFAULT_KIT,
      'shrink-content': true, 'shrink-top-mm': 14, 'shrink-bottom-mm': 9,
      'watermark-image': 'assets/watermark.png', 'watermark-image-width-pct': 70,
      'first-page-watermark': false, 'mirror-even-pages': true,
      letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/letterhead-first.pdf',
      'first-page-letterhead': false, 'letterhead-fit': 'stretch', 'letterhead-layer': 'over',
      cover: true, 'cover-title': 'T', 'cover-subtitle': 'S', 'cover-date': '',
    };
    const r = parseKit(serializeKit(kit));
    expect(r.errors).toEqual([]);
    expect(r.kit).toEqual(kit);
  });

  it('lists the clearable-by-note overridable keys and keeps file paths out of them', () => {
    expect([...OVERRIDABLE_KEYS]).toEqual(expect.arrayContaining([
      'shrink-content', 'first-page-watermark', 'first-page-letterhead',
      'cover', 'cover-title', 'cover-subtitle', 'cover-date',
    ]));
    for (const k of ['letterhead', 'letterhead-first', 'watermark-image', 'shrink-top-mm', 'mirror-even-pages', 'letterhead-fit']) {
      expect((OVERRIDABLE_KEYS as readonly string[]).includes(k)).toBe(false);
    }
  });
});

describe('migrateFrontmatter', () => {
  it('runs steps in order from `from` up to `to`', () => {
    const calls: number[] = [];
    const migrations: Record<number, Migration> = {
      0: (fm) => { calls.push(0); return { ...fm, 'name-v1': fm['title'] }; },
      1: (fm) => { calls.push(1); return { ...fm, 'name-v2': fm['name-v1'] }; },
      2: (fm) => { calls.push(2); return { ...fm, 'name-v3': fm['name-v2'] }; },
    };
    const out = migrateFrontmatter({ title: 'X' }, 0, 3, migrations);
    expect(calls).toEqual([0, 1, 2]);
    expect(out['name-v3']).toBe('X');
    expect(migrateFrontmatter({ title: 'X' }, 2, 3, migrations)['name-v3']).toBeUndefined();
  });

  it('treats a missing step as a no-op and does not mutate the input', () => {
    const input = { a: 1 };
    expect(migrateFrontmatter(input, 0, 5, {})).toEqual({ a: 1 });
    expect(migrateFrontmatter(input, 0, 5, { 0: (fm) => ({ ...fm, b: 2 }) })).toEqual({ a: 1, b: 2 });
    expect(input).toEqual({ a: 1 });
  });

  it('does nothing when already current', () => {
    expect(migrateFrontmatter({ a: 1 }, 1, 1, { 1: () => ({ boom: true }) })).toEqual({ a: 1 });
  });
});

describe('serializeKit', () => {
  it('puts the schema key first, kit keys in declaration order, then extra', () => {
    const kit: Kit = { ...DEFAULT_KIT, name: 'Client A' };
    const out = serializeKit(kit, { tags: ['brand-kit'], zzz: 1 });
    const keys = Object.keys(out);
    expect(keys[0]).toBe('brand-kit-schema');
    expect(keys.slice(0, KIT_KEYS.length)).toEqual(KIT_KEYS);
    expect(keys.slice(KIT_KEYS.length)).toEqual(['tags', 'zzz']);
    expect(out.name).toBe('Client A');
  });

  it('does not let extra override kit keys', () => {
    const out = serializeKit(DEFAULT_KIT, { name: 'sneaky' });
    expect(out.name).toBe('New kit');
  });

  it('round-trips through parseKit', () => {
    const kit: Kit = { ...DEFAULT_KIT, name: 'Round', 'header-size': 12, watermark: true, font: 'courier' };
    const extra = { tags: ['x'] };
    const r = parseKit(serializeKit(kit, extra));
    expect(r.kit).toEqual(kit);
    expect(r.extra).toEqual(extra);
    expect(r.errors).toEqual([]);
  });
});
