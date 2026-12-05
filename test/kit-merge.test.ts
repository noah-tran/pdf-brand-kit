import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, OVERRIDABLE_KEYS, applyNoteOverrides } from '../src/core';

describe('applyNoteOverrides', () => {
  it('applies whitelisted brand-* properties', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, {
      'brand-header-left': 'Confidential',
      'brand-footer-center': '{date}',
      'brand-watermark': true,
      'brand-watermark-text': 'DRAFT 2',
      'brand-page-numbers': false,
      'brand-first-page-header': 'false',
    });
    expect(r.kit['header-left']).toBe('Confidential');
    expect(r.kit['footer-center']).toBe('{date}');
    expect(r.kit.watermark).toBe(true);
    expect(r.kit['watermark-text']).toBe('DRAFT 2');
    expect(r.kit['page-numbers']).toBe(false);
    expect(r.kit['first-page-header']).toBe(false);
    expect([...r.applied].sort()).toEqual([
      'first-page-header', 'footer-center', 'header-left', 'page-numbers', 'watermark', 'watermark-text',
    ]);
    expect(r.ignored).toEqual([]);
  });

  it('ignores non-whitelisted keys and lists them', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, {
      'brand-color-primary': '#000000',
      'brand-font': 'courier',
      'brand-band-top-mm': 40,
      'brand-nonsense': 1,
    });
    expect(r.kit).toEqual(DEFAULT_KIT);
    expect(r.applied).toEqual([]);
    expect([...r.ignored].sort()).toEqual(['brand-band-top-mm', 'brand-color-primary', 'brand-font', 'brand-nonsense']);
  });

  it('does not treat the plain `brand` property or other properties as overrides', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, { brand: 'Client A', title: 'x', brandish: 1 });
    expect(r.applied).toEqual([]);
    expect(r.ignored).toEqual([]);
  });

  it('ignores a boolean override with a bad value', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, { 'brand-watermark': 'maybe' });
    expect(r.kit.watermark).toBe(false);
    expect(r.ignored).toEqual(['brand-watermark']);
  });

  it('lets an empty text property clear a slot, and joins lists', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, { 'brand-header-right': null, 'brand-footer-left': ['a', 'b'] });
    expect(r.kit['header-right']).toBe('');
    expect(r.kit['footer-left']).toBe('a, b');
  });

  it('does not mutate the input kit', () => {
    const kit = { ...DEFAULT_KIT };
    applyNoteOverrides(kit, { 'brand-header-left': 'x' });
    expect(kit['header-left']).toBe('');
  });

  it('covers every whitelisted key', () => {
    const props: Record<string, unknown> = {};
    for (const k of OVERRIDABLE_KEYS) props[`brand-${k}`] = typeof DEFAULT_KIT[k] === 'boolean' ? !DEFAULT_KIT[k] : 'v';
    const r = applyNoteOverrides(DEFAULT_KIT, props);
    expect([...r.applied].sort()).toEqual([...OVERRIDABLE_KEYS].sort());
    expect(r.ignored).toEqual([]);
  });
});

describe('applyNoteOverrides: the cover keys (F23)', () => {
  it('brand-cover: true adds a cover; false removes the one the kit has', () => {
    expect(applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': true }).kit.cover).toBe(true);
    const kit = { ...DEFAULT_KIT, cover: true };
    const off = applyNoteOverrides(kit, { 'brand-cover': false });
    expect(off.kit.cover).toBe(false);
    expect(off.applied).toEqual(['cover']);
  });

  it('accepts the text forms of a boolean, as the other flags do', () => {
    expect(applyNoteOverrides(DEFAULT_KIT, { 'brand-cover': 'true' }).kit.cover).toBe(true);
    expect(applyNoteOverrides({ ...DEFAULT_KIT, cover: true }, { 'brand-cover': ' False ' }).kit.cover).toBe(false);
  });

  it('overrides the title, subtitle and date for this note only', () => {
    const kit = { ...DEFAULT_KIT, cover: true };
    const r = applyNoteOverrides(kit, {
      'brand-cover-title': 'Annual Report',
      'brand-cover-subtitle': 'Sample Kit, {prop:team}',
      'brand-cover-date': '{date}',
    });
    expect(r.kit['cover-title']).toBe('Annual Report');
    expect(r.kit['cover-subtitle']).toBe('Sample Kit, {prop:team}');
    expect(r.kit['cover-date']).toBe('{date}');
    expect(r.kit.cover).toBe(true);
    expect([...r.applied].sort()).toEqual(['cover-date', 'cover-subtitle', 'cover-title']);
    expect(r.ignored).toEqual([]);
    expect(kit['cover-title']).toBe('{title}'); // the input kit is not changed
  });

  it('lets an empty text property clear the subtitle and the date', () => {
    const kit = { ...DEFAULT_KIT, 'cover-subtitle': 'Sample', 'cover-date': '{date}' };
    const r = applyNoteOverrides(kit, { 'brand-cover-subtitle': null, 'brand-cover-date': '' });
    expect(r.kit['cover-subtitle']).toBe('');
    expect(r.kit['cover-date']).toBe('');
  });

  it('ignores a wrong type, and lists the property', () => {
    const kit = { ...DEFAULT_KIT, cover: true };
    const r = applyNoteOverrides(kit, {
      'brand-cover': 'maybe',
      'brand-cover-title': { nested: 'x' },
    });
    expect(r.kit.cover).toBe(true);
    expect(r.kit['cover-title']).toBe('{title}');
    expect(r.applied).toEqual([]);
    expect([...r.ignored].sort()).toEqual(['brand-cover', 'brand-cover-title']);
  });

  it('ignores a cover key that is not whitelisted', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, { 'brand-cover-logo': 'x.png', 'brand-cover-title': 'T' });
    expect(r.ignored).toEqual(['brand-cover-logo']);
    expect(r.applied).toEqual(['cover-title']);
  });
});
