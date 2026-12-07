import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT, MAX_PACKAGE_BYTES, importErrorMessage, inspectLetterhead, isAllowedPackagePath, isPackageSchemaSupported,
  filesFromPackage, filesToPackage, isTextPackagePath, kitFilePaths, kitFilesLeftOut, kitFilesNotPackaged, packKit, parseKit, serializeKit, unpackKit,
  type Kit, type StampContext,
} from '../src/core';
import { base64ToBytes, bytesToBase64 } from '../src/core/kit-package';
import { A4, LETTER, makeEncryptedPdf, makePdf } from './helpers/fixtures';
import { makeTemplate } from './helpers/letterhead-fixtures';
import {
  allFormCount, exportKit, importKit, makeTemplateWithNestedForm, pageFormCount, stampFromKitFiles, tryExportKit, type KitFiles,
} from './helpers/package-roundtrip';
import { extractText } from './helpers/pdfjs';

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
    // A newer formatVersion is a newer plugin's package (ADR-0009), not a broken file; an invalid one is still "Not a brand kit file."
    expect(msg(JSON.stringify({ format: 'brand-kit', formatVersion: 2 }))).toBe('This kit was made with a newer version of the plugin.');
    expect(msg(JSON.stringify({ format: 'brand-kit', formatVersion: 0 }))).toBe('Not a brand kit file.');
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

  it('keeps blocks/ notes as text and every other file, letterhead PDFs included, as base64', () => {
    expect(isTextPackagePath('blocks/signature.md')).toBe(true);
    expect(isTextPackagePath('blocks/notes.TXT')).toBe(true);
    for (const binary of ['assets/letterhead.pdf', 'assets/logo.png', 'blocks/image.png', 'assets/notes.md']) {
      expect(isTextPackagePath(binary), binary).toBe(false);
    }
  });
});

describe('letterhead files in a package (task 9.2)', () => {
  const ctx: StampContext = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
  const kitA: Kit = {
    ...DEFAULT_KIT,
    name: 'Sample Kit',
    'header-left': '{title}',
    letterhead: 'assets/letterhead.pdf',
    'letterhead-first': 'assets/letterhead-first.pdf',
    'letterhead-fit': 'fit',
    'letterhead-layer': 'under',
  };

  /** Vault A: the kit folder of a kit with two letterheads of different sizes, each with a nested form of its own. */
  async function vaultA(): Promise<KitFiles> {
    return new Map([
      ['assets/letterhead.pdf', await makeTemplateWithNestedForm({ label: 'LATER' })],
      ['assets/letterhead-first.pdf', await makeTemplateWithNestedForm({ label: 'FIRST', size: LETTER, rotate: 90 })],
      ['blocks/signature.md', new TextEncoder().encode('Best regards,\nSample')],
    ]);
  }

  /** Mixed sizes and a rotated page, so the fit rule is exercised on every page. */
  const input = () => makePdf([{ size: A4 }, { size: A4 }, { size: LETTER }, { size: A4, rotate: 90 }]);

  it('restores the letterhead PDFs byte for byte, under the paths the kit names', async () => {
    const files = await vaultA();
    const second = importKit(exportKit(kitA, '# Sample Kit', files));
    expect(second.kit).toEqual(kitA);
    for (const path of [kitA.letterhead, kitA['letterhead-first']]) {
      expect(second.files.get(path), path).toEqual(files.get(path));
    }
    expect(kitFilesNotPackaged(second.kit, second.files.keys())).toEqual([]);
    expect(await inspectLetterhead(second.files.get(kitA.letterhead) as Uint8Array)).toEqual(
      await inspectLetterhead(files.get(kitA.letterhead) as Uint8Array),
    );
  });

  it('gives the same stamped output in a second vault: same text positions, one form per template', async () => {
    const files = await vaultA();
    const second = importKit(exportKit(kitA, '# Sample Kit', files));
    const pdf = await input();
    const before = await stampFromKitFiles(pdf, kitA, files, ctx);
    const after = await stampFromKitFiles(pdf, second.kit, second.files, ctx);
    expect(after.warnings).toEqual(before.warnings);

    const pagesBefore = await extractText(before.bytes);
    const pagesAfter = await extractText(after.bytes);
    expect(pagesAfter).toEqual(pagesBefore);
    // The letterhead is really there: the marks of the later-page template are on page 2, those of the first-page one on page 1.
    expect(pagesAfter[1]?.items.some((t) => t.str.startsWith('LH-LATER'))).toBe(true);
    expect(pagesAfter[0]?.items.some((t) => t.str.startsWith('LH-FIRST'))).toBe(true);

    // One Form XObject per template, counted where the pages refer to it. The templates bring forms of their own.
    expect(await pageFormCount(before.bytes)).toBe(2);
    expect(await pageFormCount(after.bytes)).toBe(2);
    expect(await allFormCount(after.bytes)).toBeGreaterThan(2);
    expect(await allFormCount(after.bytes)).toBe(await allFormCount(before.bytes));
  });

  it('carries the other schema 2 letterhead keys through the package', async () => {
    const kit: Kit = { ...kitA, 'first-page-letterhead': false, 'letterhead-fit': 'stretch', 'letterhead-layer': 'over' };
    const second = importKit(exportKit(kit, '', await vaultA()));
    expect(second.kit['first-page-letterhead']).toBe(false);
    expect(second.kit['letterhead-fit']).toBe('stretch');
    expect(second.kit['letterhead-layer']).toBe('over');
    const pdf = await input();
    const before = await stampFromKitFiles(pdf, kit, await vaultA(), ctx);
    const after = await stampFromKitFiles(pdf, second.kit, second.files, ctx);
    expect(await extractText(after.bytes)).toEqual(await extractText(before.bytes));
    // First page: no letterhead at all. Later pages: the one template (the first-page template is not read).
    expect(await pageFormCount(after.bytes)).toBe(1);
  });

  it('exports with the same kitSchema and formatVersion as before', async () => {
    const json = exportKit(kitA, '', await vaultA());
    expect(unpackKit(json).pkg).toMatchObject({ format: 'brand-kit', formatVersion: 1, kitSchema: 2 });
  });

  it('a protected letterhead travels unchanged and is still reported as protected after the import', async () => {
    const protectedTemplate = await makeEncryptedPdf();
    const files: KitFiles = new Map([['assets/letterhead.pdf', protectedTemplate]]);
    const second = importKit(exportKit({ ...kitA, 'letterhead-first': '' }, '', files));
    expect(second.files.get('assets/letterhead.pdf')).toEqual(protectedTemplate);
    expect((await inspectLetterhead(second.files.get('assets/letterhead.pdf') as Uint8Array)).error).toBe('encrypted');
  });

  it('refuses a letterhead whose asset name leaves the kit folder, like any other asset', async () => {
    const template = bytesToBase64(await makeTemplate());
    for (const path of ['assets/../letterhead.pdf', '../assets/letterhead.pdf', 'assets\\..\\letterhead.pdf', '/assets/letterhead.pdf', 'assets//letterhead.pdf']) {
      const json = pkgJson([{ path, base64: template }], { kitSchema: 2 });
      const result = unpackKit(json);
      expect(result.pkg, path).toBeNull();
      expect(importErrorMessage(result.error), path).toMatch(/Unsafe file path/);
    }
  });

  it('writes only the letterheads under assets/ from a package; a PDF anywhere else is skipped', () => {
    expect(isAllowedPackagePath('assets/letterhead.pdf')).toBe(true);
    for (const path of ['letterhead.pdf', 'kit.md', 'other/assets/letterhead.pdf']) expect(isAllowedPackagePath(path), path).toBe(false);
  });

  it('counts a PDF toward the 20 MB limit and rejects a package over it with the size message', () => {
    // A PDF-looking blob of the size of the limit, plus one more byte of text.
    const big = new Uint8Array(MAX_PACKAGE_BYTES);
    big.set(new TextEncoder().encode('%PDF-1.7\n'));
    const json = pkgJson([{ path: 'assets/letterhead.pdf', base64: bytesToBase64(big) }, { path: 'blocks/a.md', text: 'x' }], { kitSchema: 2 });
    const result = unpackKit(json);
    expect(result.pkg).toBeNull();
    expect(importErrorMessage(result.error)).toMatch(/too large/);
    const smaller = unpackKit(pkgJson([{ path: 'assets/letterhead.pdf', base64: bytesToBase64(big.subarray(0, 1024 * 1024)) }], { kitSchema: 2 }));
    expect(smaller.error).toBeNull();
  });

  it('refuses an export exactly when its import would be refused (a 20.5 MiB letterhead is not written)', () => {
    const pdfOfSize = (size: number) => {
      const bytes = new Uint8Array(size);
      bytes.set(new TextEncoder().encode('%PDF-1.7\n'));
      return bytes;
    };
    const kit: Kit = { ...kitA, 'letterhead-first': '' };
    for (const size of [1024 * 1024, MAX_PACKAGE_BYTES, MAX_PACKAGE_BYTES + 1, MAX_PACKAGE_BYTES + 512 * 1024]) {
      const files: KitFiles = new Map([['assets/letterhead.pdf', pdfOfSize(size)]]);
      const built = tryExportKit(kit, '', files);
      // What the importer says about the same package, built without the export check.
      const entries = filesToPackage([...files].map(([path, data]) => ({ path, data })));
      const imported = unpackKit(packKit(serializeKit(kit), '', entries));
      expect(built.json === null, `${size} bytes`).toBe(imported.error !== null);
      if (built.json === null) {
        expect(built.error).toBe('This kit is too large to export (limit 20 MB).');
      } else {
        expect(importKit(built.json).files.get('assets/letterhead.pdf')?.length).toBe(size);
      }
    }
  }, 60_000);

  it('says why an export leaves a referenced file out: outside assets/ or not in the kit folder', async () => {
    const kit: Kit = { ...kitA, letterhead: 'letterhead.pdf', logo: 'logo.png', 'watermark-image': 'assets/mark.png' };
    // assets/letterhead-first.pdf and assets/mark.png are named by the kit but are not in the folder.
    const files: KitFiles = new Map([['letterhead.pdf', await makeTemplate()], ['logo.png', new Uint8Array([1])], ['assets/other.png', new Uint8Array([2])]]);
    const built = tryExportKit(kit, '', files);
    expect(built.leftOut).toEqual({
      outside: ['logo.png', 'letterhead.pdf'],
      missing: ['assets/mark.png', 'assets/letterhead-first.pdf'],
    });
    expect(built.packaged).toEqual(['assets/other.png']);
    expect(kitFilesLeftOut(kitA, ['assets/letterhead.pdf', 'assets/letterhead-first.pdf'])).toEqual({ outside: [], missing: [] });
  });

  it('writes text blocks as text and the rest as base64, and restores both byte for byte', () => {
    const data = [
      { path: 'blocks/note.md', data: new TextEncoder().encode('Best regards,\né') },
      { path: 'assets/letterhead.pdf', data: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 255]) },
      { path: 'kit.md', data: new Uint8Array([1]) },
    ];
    const entries = filesToPackage(data);
    expect(entries.map((e) => e.path)).toEqual(['blocks/note.md', 'assets/letterhead.pdf']);
    expect(entries[0]).toEqual({ path: 'blocks/note.md', text: 'Best regards,\né' });
    expect(entries[1] && 'base64' in entries[1]).toBe(true);
    const back = filesFromPackage([...entries, { path: 'notes.md', text: 'x' }]);
    expect(back.skipped).toBe(1);
    expect(back.files).toEqual([data[0], data[1]]);
  });

  it('names the files a kit refers to that a package does not carry (a letterhead outside assets/ is not exported)', async () => {
    const kit: Kit = { ...kitA, letterhead: 'letterhead.pdf', logo: 'logo.png', 'watermark-image': 'assets/mark.png' };
    expect(kitFilePaths(kit)).toEqual(['logo.png', 'assets/mark.png', 'letterhead.pdf', 'assets/letterhead-first.pdf']);
    const files = new Map([...(await vaultA()), ['letterhead.pdf', await makeTemplate()], ['assets/mark.png', new Uint8Array([1, 2, 3])]]);
    const second = importKit(exportKit(kit, '', files));
    expect([...second.files.keys()]).not.toContain('letterhead.pdf');
    expect(kitFilesNotPackaged(second.kit, second.files.keys())).toEqual(['logo.png', 'letterhead.pdf']);
    expect(kitFilesNotPackaged({ ...DEFAULT_KIT }, [])).toEqual([]);
  });
});
