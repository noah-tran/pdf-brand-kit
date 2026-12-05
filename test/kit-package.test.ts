import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT, MAX_PACKAGE_BYTES, importErrorMessage, isAllowedPackagePath, isPackageSchemaSupported,
  packKit, parseKit, serializeKit, unpackKit,
} from '../src/core';
import { base64ToBytes, bytesToBase64 } from '../src/core/kit-package';

const kit = serializeKit({ ...DEFAULT_KIT, name: 'Client A' }, { tags: ['brand-kit'] });

function pkgJson(files: unknown[], overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ format: 'brand-kit', formatVersion: 1, kitSchema: 1, kit, body: '# Client A', files, ...overrides });
}

describe('base64 helpers', () => {
  it('round-trips arbitrary bytes of every length remainder', () => {
    for (let len = 0; len < 20; len++) {
      const bytes = new Uint8Array(len).map((_, i) => (i * 37 + 11) & 255);
      const b64 = bytesToBase64(bytes);
      expect(base64ToBytes(b64)).toEqual(bytes);
    }
  });

  it('matches the standard encoding', () => {
    expect(bytesToBase64(new TextEncoder().encode('Man'))).toBe('TWFu');
    expect(bytesToBase64(new TextEncoder().encode('Ma'))).toBe('TWE=');
    expect(bytesToBase64(new TextEncoder().encode('M'))).toBe('TQ==');
    expect(bytesToBase64(new Uint8Array([0xfb, 0xff]))).toBe('+/8=');
  });

  it('rejects malformed base64', () => {
    expect(base64ToBytes('abc')).toBeNull();
    expect(base64ToBytes('ab!d')).toBeNull();
    expect(base64ToBytes('=abc')).toBeNull();
  });
});

describe('packKit / unpackKit', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 5]);

  it('round-trips a kit with binary and text files', () => {
    const json = packKit(kit, '# Client A\n\nNotes', [
      { path: 'assets/logo.png', base64: bytesToBase64(png) },
      { path: 'blocks/signature.md', text: 'Best regards,\nSample' },
    ]);
    const { pkg, error } = unpackKit(json);
    expect(error).toBeNull();
    expect(pkg?.format).toBe('brand-kit');
    expect(pkg?.formatVersion).toBe(1);
    expect(pkg?.kitSchema).toBe(2);
    expect(pkg?.kit).toEqual(kit);
    expect(pkg?.body).toBe('# Client A\n\nNotes');
    expect(pkg?.files).toHaveLength(2);
    const logo = pkg?.files[0];
    expect(logo && 'base64' in logo ? base64ToBytes(logo.base64) : null).toEqual(png);
    expect(pkg?.files[1]).toEqual({ path: 'blocks/signature.md', text: 'Best regards,\nSample' });
  });

  it('takes kitSchema from the kit', () => {
    const json = packKit({ ...kit, 'brand-kit-schema': 3 }, '', []);
    expect(unpackKit(json).pkg?.kitSchema).toBe(3);
  });

  it('packs a v2 kit with kitSchema 2 and formatVersion 1, carrying letterhead and image assets', () => {
    const v2 = serializeKit({
      ...DEFAULT_KIT, name: 'Client A', letterhead: 'assets/letterhead.pdf', 'watermark-image': 'assets/mark.png',
    });
    const json = packKit(v2, '', [
      { path: 'assets/letterhead.pdf', base64: bytesToBase64(png) },
      { path: 'assets/mark.png', base64: bytesToBase64(png) },
    ]);
    const { pkg, error } = unpackKit(json);
    expect(error).toBeNull();
    expect(pkg?.formatVersion).toBe(1);
    expect(pkg?.kitSchema).toBe(2);
    expect(pkg?.files.map((f) => f.path)).toEqual(['assets/letterhead.pdf', 'assets/mark.png']);
  });

  it('accepts an empty package', () => {
    expect(unpackKit(packKit(kit, '', [])).error).toBeNull();
  });
});

describe('package schema support', () => {
  it('imports packages with kitSchema 1 and 2 and refuses a newer one', () => {
    for (const kitSchema of [0, 1, 2]) {
      const { pkg, error } = unpackKit(pkgJson([], { kitSchema }));
      expect(error).toBeNull();
      expect(pkg && isPackageSchemaSupported(pkg.kitSchema)).toBe(true);
    }
    const future = unpackKit(pkgJson([], { kitSchema: 3 }));
    expect(future.error).toBeNull();
    expect(future.pkg && isPackageSchemaSupported(future.pkg.kitSchema)).toBe(false);
  });

  it('a kitSchema 1 package parses to a v2 kit with the v2 defaults', () => {
    const v1Kit: Record<string, unknown> = { 'brand-kit-schema': 1, name: 'Client A', 'header-right': 'Hello', tags: ['brand-kit'] };
    const { pkg } = unpackKit(pkgJson([], { kitSchema: 1, kit: v1Kit }));
    const parsed = parseKit(pkg?.kit ?? {});
    expect(parsed.errors).toEqual([]);
    expect(parsed.kit).toEqual({ ...DEFAULT_KIT, name: 'Client A', 'header-right': 'Hello' });
    expect(serializeKit(parsed.kit, parsed.extra)['brand-kit-schema']).toBe(2);
  });
});

describe('unpackKit rejections', () => {
  const reject = (json: string, pattern: RegExp) => {
    const r = unpackKit(json);
    expect(r.pkg).toBeNull();
    expect(r.error).toMatch(pattern);
  };

  it('rejects invalid JSON and wrong shapes without throwing', () => {
    reject('not json', /not valid JSON/);
    reject('[]', /JSON object/);
    reject('null', /JSON object/);
    reject(unpackKitBad({ format: 'other' }), /format/);
    reject(unpackKitBad({ formatVersion: 2 }), /version/);
    reject(unpackKitBad({ kitSchema: 'x' }), /kitSchema/);
    reject(unpackKitBad({ kit: [] }), /"kit"/);
    reject(unpackKitBad({ body: 5 }), /"body"/);
    reject(unpackKitBad({ files: {} }), /"files"/);
    reject(pkgJson([42]), /file entry/);
    reject(pkgJson([{ path: 'a.txt' }]), /exactly one/);
    reject(pkgJson([{ path: 'a.txt', text: 'x', base64: 'eA==' }]), /exactly one/);
    expect(() => unpackKit(undefined as unknown as string)).not.toThrow();
  });

  function unpackKitBad(overrides: Record<string, unknown>): string {
    return pkgJson([], overrides);
  }

  it('rejects unsafe paths', () => {
    const bad = [
      '../evil.txt', 'a/../../evil.txt', 'a/..', '/abs/path.txt', 'C:/Windows/x.txt', 'c:x.txt',
      'a\\b.txt', '..\\evil.txt', 'a//b.txt', './a.txt', 'a/./b.txt', '', 'a/', 'a\u0000b',
    ];
    for (const path of bad) reject(pkgJson([{ path, text: 'x' }]), /path/i);
    reject(pkgJson([{ path: 5, text: 'x' }]), /path/i);
  });

  it('accepts ordinary nested paths', () => {
    expect(unpackKit(pkgJson([{ path: 'assets/fonts/a.b.txt', text: 'x' }])).error).toBeNull();
    expect(unpackKit(pkgJson([{ path: '..hidden/file.txt', text: 'x' }])).error).toBeNull();
  });

  it('rejects duplicate paths and bad base64', () => {
    reject(pkgJson([{ path: 'a.txt', text: 'x' }, { path: 'a.txt', text: 'y' }]), /Duplicate/);
    reject(pkgJson([{ path: 'a.bin', base64: 'not base64!' }]), /base64/);
    reject(pkgJson([{ path: 'a.bin', base64: 'abc' }]), /base64/);
  });

  it('rejects packages whose decoded size exceeds the limit', () => {
    const chunk = bytesToBase64(new Uint8Array(MAX_PACKAGE_BYTES / 2 + 3));
    reject(pkgJson([{ path: 'a.bin', base64: chunk }, { path: 'b.bin', base64: chunk }]), /too large/);
  }, 30_000); // Builds two large base64 strings; slow on a busy machine.

  it('accepts a package just under the limit', () => {
    const b64 = bytesToBase64(new Uint8Array(1024 * 1024));
    expect(unpackKit(pkgJson([{ path: 'a.bin', base64: b64 }])).error).toBeNull();
  });

  it('counts text files and the body toward the limit (UTF-8 bytes)', () => {
    const text = '\u00e9'.repeat(MAX_PACKAGE_BYTES / 2 + 1); // 2 bytes each
    reject(pkgJson([{ path: 'a.md', text }]), /too large/);
    reject(pkgJson([], { body: text }), /too large/);
  });

  it('rejects absurdly large JSON text up front', () => {
    reject('x'.repeat(MAX_PACKAGE_BYTES * 2), /too large/);
  });
});

describe('import helpers', () => {
  it('reports format errors as "Not a brand kit file." and keeps size, path and data errors specific', () => {
    const msg = (json: string) => importErrorMessage(unpackKit(json).error);
    expect(msg('not json')).toBe('Not a brand kit file.');
    expect(msg('[]')).toBe('Not a brand kit file.');
    expect(msg(JSON.stringify({ format: 'other' }))).toBe('Not a brand kit file.');
    expect(msg(JSON.stringify({ format: 'brand-kit', formatVersion: 2 }))).toBe('Not a brand kit file.');
    expect(msg('x'.repeat(MAX_PACKAGE_BYTES * 2))).toMatch(/too large/);
    expect(importErrorMessage('Unsafe file path "../x": \'..\' segment in path.')).toMatch(/Unsafe file path/);
    expect(importErrorMessage('Duplicate file path "a".')).toMatch(/Duplicate/);
    expect(importErrorMessage('File "a" has invalid base64 data.')).toMatch(/base64/);
    expect(importErrorMessage(null)).toBe('Not a brand kit file.');
  });

  it('only allows files under assets/ and blocks/', () => {
    for (const ok of ['assets/logo.png', 'blocks/signature.md', 'assets/a/b.png']) expect(isAllowedPackagePath(ok)).toBe(true);
    for (const no of ['kit.md', 'notes.md', 'assetsx/a.png', 'other/assets/a.png', 'Assets/a.png', '.obsidian/app.json']) {
      expect(isAllowedPackagePath(no), no).toBe(false);
    }
  });
});
