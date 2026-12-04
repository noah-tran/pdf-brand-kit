import { describe, expect, it } from 'vitest';
import { importRhinoThemes } from '../src/importers/rhino-theme';

const full = {
  id: 'abc',
  name: 'Client Theme',
  builtin: false,
  primaryColor: '#2F5BEA',
  accentColor: '#5b6475',
  logoPath: 'Attachments/logo.png',
  showHeaderLogo: true,
  headerLogoHeight: '12mm',
  headerText: '{title} | {fm.client} | {author} | {filename} | {time}',
  footerText: 'Confidential {date}',
  showPagination: true,
  paginationFormat: '{page} / {pages}',
  watermarkText: 'DRAFT',
  watermarkColor: '#999999',
  watermarkOpacity: 0.15,
  watermarkFontSize: 80,
  watermarkRotation: 30,
  margins: { top: 20, right: 15, bottom: 20, left: 15 },
  showCover: true,
  showToc: true,
  tocTitle: 'Contents',
  bodyFont: 'Inter',
  pageSize: 'A4',
  orientation: 'portrait',
  showLegal: false,
};

describe('importRhinoThemes', () => {
  it('maps the documented fields', () => {
    const { kits, error } = importRhinoThemes(full);
    expect(error).toBeNull();
    expect(kits).toHaveLength(1);
    const k = kits[0]!;
    expect(k.name).toBe('Client Theme');
    expect(k.logoSource).toBe('Attachments/logo.png');
    expect(k.kit).not.toHaveProperty('logo');
    expect(k.kit).toMatchObject({
      name: 'Client Theme',
      'color-primary': '#2F5BEA',
      'color-secondary': '#5b6475',
      'logo-position': 'header-left',
      'logo-height-mm': 12,
      'first-page-header': false,
      'header-left': '{title} | {prop:client} | {prop:author} | {file} |',
      'footer-left': 'Confidential {date}',
      'footer-right': '{page} / {pages}',
      'page-numbers': true,
      watermark: true,
      'watermark-text': 'DRAFT',
      'watermark-color': '#999999',
      'watermark-opacity': 0.15,
      'watermark-size': 80,
      'watermark-angle': 30,
    });
  });

  it('lists unmapped fields and notes, and skips id and builtin', () => {
    const k = importRhinoThemes(full).kits[0]!;
    const un = k.unmapped.join('\n');
    for (const field of ['showCover', 'showToc', 'tocTitle', 'bodyFont', 'pageSize', 'orientation', 'showLegal']) {
      expect(k.unmapped).toContain(field);
    }
    expect(un).toMatch(/margins/);
    expect(un).toMatch(/\{time\}/);
    expect(un).not.toMatch(/logoPath/); // reported by the caller once the file is resolved
    expect(un).not.toMatch(/\bid\b/);
    expect(un).not.toMatch(/builtin/);
    expect(k.unmapped).not.toContain('primaryColor');
  });

  it('accepts an array, a single theme and an object with a themes array', () => {
    const a = importRhinoThemes([{ name: 'A' }, { name: 'B' }]);
    expect(a.kits.map((k) => k.name)).toEqual(['A', 'B']);
    expect(importRhinoThemes({ name: 'Solo', primaryColor: '#000' }).kits[0]?.kit['color-primary']).toBe('#000000');
    const wrapped = importRhinoThemes({ version: 2, themes: [{ name: 'W' }] });
    expect(wrapped.kits.map((k) => k.name)).toEqual(['W']);
  });

  it('reports errors for unusable input without throwing', () => {
    for (const bad of [null, undefined, 42, 'text', {}, { foo: 1 }, [], [1, 'x'], { themes: [] }]) {
      const r = importRhinoThemes(bad);
      expect(r.kits).toEqual([]);
      expect(r.error).toEqual(expect.any(String));
    }
  });

  it('names unnamed themes', () => {
    expect(importRhinoThemes([{ primaryColor: '#111111' }, { name: '  ' }]).kits.map((k) => k.name)).toEqual([
      'Imported theme 1',
      'Imported theme 2',
    ]);
  });

  it('converts header logo heights in other units', () => {
    const h = (v: unknown) => importRhinoThemes({ name: 'x', headerLogoHeight: v }).kits[0]!;
    expect(h('1.5cm').kit['logo-height-mm']).toBe(15);
    expect(h('0.5in').kit['logo-height-mm']).toBe(12.7);
    expect(h('48px').kit['logo-height-mm']).toBe(12.7);
    expect(h(10).kit['logo-height-mm']).toBe(10);
    expect(h('tall').kit['logo-height-mm']).toBeUndefined();
    expect(h('tall').unmapped.join()).toMatch(/headerLogoHeight/);
    expect(h('200mm').kit['logo-height-mm']).toBeUndefined();
  });

  it('hides the header on page 1 when a header is mapped (Rhino shows it from page 2)', () => {
    const withHeader = importRhinoThemes({ name: 'x', headerText: '{title}' }).kits[0]!;
    expect(withHeader.kit['first-page-header']).toBe(false);
    expect(importRhinoThemes({ name: 'x', headerText: '' }).kits[0]!.kit['first-page-header']).toBeUndefined();
    expect(importRhinoThemes({ name: 'x', footerText: 'Only footer' }).kits[0]!.kit['first-page-header']).toBeUndefined();
  });

  it('maps the header text alone, without the default header-right', () => {
    const k = importRhinoThemes({ name: 'x', headerText: '{title}' }).kits[0]!.kit;
    expect(k['header-left']).toBe('{title}');
    expect(k['header-center']).toBe('');
    expect(k['header-right']).toBe('');
    // No header text in the theme: the kit keeps its defaults for the header.
    const none = importRhinoThemes({ name: 'x', footerText: 'Only footer' }).kits[0]!.kit;
    expect(none).not.toHaveProperty('header-right');
  });

  it('returns the raw logo path separately, trimmed, and none when absent or blank', () => {
    expect(importRhinoThemes({ name: 'x', logoPath: '  /Brand/logo.jpg ' }).kits[0]!.logoSource).toBe('/Brand/logo.jpg');
    expect(importRhinoThemes({ name: 'x', logoPath: ' ' }).kits[0]!).not.toHaveProperty('logoSource');
    expect(importRhinoThemes({ name: 'x' }).kits[0]!).not.toHaveProperty('logoSource');
  });

  it('turns the header logo off, and pagination off', () => {
    const k = importRhinoThemes({ name: 'x', showHeaderLogo: false, showPagination: false, paginationFormat: '{page}' }).kits[0]!;
    expect(k.kit['logo-position']).toBe('none');
    expect(k.kit['page-numbers']).toBe(false);
    expect(k.kit['footer-right']).toBe('');
  });

  it('turns the watermark off for empty text and ignores unusable values', () => {
    const off = importRhinoThemes({ name: 'x', watermarkText: '' }).kits[0]!;
    expect(off.kit.watermark).toBe(false);
    const bad = importRhinoThemes({ name: 'x', primaryColor: 'blue', watermarkOpacity: 5, watermarkFontSize: 'huge' }).kits[0]!;
    expect(bad.kit['color-primary']).toBeUndefined();
    expect(bad.kit['watermark-opacity']).toBeUndefined();
    expect(bad.kit['watermark-size']).toBeUndefined();
    expect(bad.unmapped.join('\n')).toMatch(/primaryColor/);
    expect(bad.unmapped.join('\n')).toMatch(/watermarkOpacity/);
  });

  it('does not touch fields it has no value for', () => {
    const k = importRhinoThemes({ name: 'Bare' }).kits[0]!;
    expect(k.kit).toEqual({ name: 'Bare' });
    expect(k.unmapped).toEqual([]);
  });
});
