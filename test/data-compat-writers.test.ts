// ADR-0009, enforcement test 4: "writers never default". Save, create, duplicate, export and import of a kit that
// this version cannot fully read must not write defaults over the values it could not parse. The real
// VaultKitStore, exportKitFlow, importKitFlow and prepareStamp run against an in-memory vault; `obsidian` is a
// small fake. The live dialogs are checked by hand (TESTING-GUIDE).
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { DEFAULT_KIT, KIT_SCHEMA_VERSION, NEWER_KIT_MESSAGE, parseKit, serializeKit, unpackKit } from '../src/core';
import type BrandKitPlugin from '../src/obsidian/main';
import { readBytes, readJson, readText } from './helpers/compat';

const notices = vi.hoisted(() => [] as string[]);

vi.mock('obsidian', () => {
  class TAbstractFile {
    path = '';
  }
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {}
  class Modal {}
  class Notice {
    constructor(message?: unknown) {
      notices.push(String(message));
    }
    hide(): void {}
  }
  const info = (raw: string) => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
    return m ? { exists: true, frontmatter: m[1] ?? '', contentStart: m[0].length } : { exists: false, frontmatter: '', contentStart: 0 };
  };
  return {
    Modal,
    Notice,
    Setting: class {},
    FuzzySuggestModal: class {},
    Platform: { isDesktopApp: false, isMobile: false },
    TAbstractFile,
    TFile,
    TFolder,
    normalizePath: (p: string) => p,
    moment: () => ({ format: () => '2026-01-01' }),
    // The frontmatter of these test notes is JSON, which is YAML.
    getFrontMatterInfo: info,
    parseYaml: (s: string) => JSON.parse(s) as unknown,
    stringifyYaml: (o: unknown) => `${JSON.stringify(o)}\n`,
    arrayBufferToBase64: (b: ArrayBuffer) => Buffer.from(b).toString('base64'),
    base64ToArrayBuffer: (s: string) => {
      const buf = Buffer.from(s, 'base64');
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    loadPdfJs: () => Promise.reject(new Error('not available')),
  };
});

// The pickers open modals; a test chooses the first item, and every confirmation says yes.
vi.mock('../src/obsidian/pickers', () => ({
  pickOne: (_app: unknown, items: unknown[]) => Promise.resolve(items[0] ?? null),
  askChoice: (_app: unknown, _t: string, _m: string, _o: unknown, _d: unknown) => Promise.resolve('cancel'),
  confirm: () => Promise.resolve(true),
}));

const obsidian = await import('obsidian');
const { VaultKitStore } = await import('../src/obsidian/vault-kit-store');
const { exportKitFlow, importKitFlow } = await import('../src/obsidian/kit-sharing');
const { prepareStamp } = await import('../src/obsidian/stamp-service');

const enc = new TextEncoder();
const dec = new TextDecoder();
const NEWER = KIT_SCHEMA_VERSION + 1;

/** An in-memory vault with just what the kit store, the export and the import use. */
function makeVault() {
  const files = new Map<string, TFile>();
  const data = new Map<string, Uint8Array>();
  const folders = new Map<string, { path: string; children: unknown[] }>();
  const parentOf = (p: string) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
  const addFolder = (path: string): void => {
    if (path === '' || folders.has(path)) return;
    const folder = Object.assign(Object.create(obsidian.TFolder.prototype) as object, {
      path,
      name: path.slice(path.lastIndexOf('/') + 1),
      children: [] as unknown[],
    });
    folders.set(path, folder);
    addFolder(parentOf(path));
    folders.get(parentOf(path))?.children.push(folder);
  };
  const put = (path: string, bytes: Uint8Array): TFile => {
    let f = files.get(path);
    if (!f) {
      const name = path.slice(path.lastIndexOf('/') + 1);
      f = Object.assign(Object.create(obsidian.TFile.prototype) as TFile, {
        path,
        name,
        basename: name.replace(/\.[^.]+$/, ''),
        extension: name.slice(name.lastIndexOf('.') + 1),
      });
      files.set(path, f);
      addFolder(parentOf(path));
      folders.get(parentOf(path))?.children.push(f);
    }
    data.set(path, bytes);
    return f;
  };
  const toBuffer = (b: Uint8Array): ArrayBuffer => b.slice().buffer;
  const bytesOf = (f: TFile): Uint8Array => data.get(f.path) ?? new Uint8Array();
  const app = {
    vault: {
      getAbstractFileByPath: (p: string) => files.get(p) ?? folders.get(p) ?? null,
      getFiles: () => [...files.values()],
      read: (f: TFile) => Promise.resolve(dec.decode(bytesOf(f))),
      cachedRead: (f: TFile) => Promise.resolve(dec.decode(bytesOf(f))),
      readBinary: (f: TFile) => Promise.resolve(toBuffer(bytesOf(f))),
      create: (p: string, text: string) => {
        if (files.has(p)) return Promise.reject(new Error('File already exists.'));
        return Promise.resolve(put(p, enc.encode(text)));
      },
      createBinary: (p: string, b: ArrayBuffer) => Promise.resolve(put(p, new Uint8Array(b))),
      createFolder: (p: string) => {
        addFolder(p);
        return Promise.resolve();
      },
      adapter: {
        exists: (p: string) => Promise.resolve(files.has(p) || folders.has(p)),
        list: () => Promise.resolve({ files: [] as string[], folders: [] as string[] }),
        read: (p: string) => Promise.resolve(dec.decode(data.get(p) ?? new Uint8Array())),
      },
    },
    fileManager: {
      processFrontMatter: async (f: TFile, fn: (fm: Record<string, unknown>) => void) => {
        const raw = dec.decode(bytesOf(f));
        const info = obsidian.getFrontMatterInfo(raw);
        const fm = JSON.parse(info.frontmatter) as Record<string, unknown>;
        fn(fm); // a throw leaves the file as it is
        await Promise.resolve();
        data.set(f.path, enc.encode(`---\n${JSON.stringify(fm)}\n---\n${raw.slice(info.contentStart)}`));
      },
      trashFile: () => Promise.resolve(true),
    },
  } as unknown as App;

  const store = new VaultKitStore(app, () => 'Kits');
  const ensureDefaultKit = vi.fn((_id: string) => Promise.resolve());
  const plugin = { app, store, ensureDefaultKit, settings: {} } as unknown as BrandKitPlugin;

  /** Adds `Kits/<id>/kit.md` with this frontmatter, and the extra files (paths relative to the kit folder). */
  const addKit = (id: string, fm: Record<string, unknown>, body = '# Sample Kit\n', extra: Record<string, Uint8Array> = {}) => {
    addFolder(`Kits/${id}/assets`);
    addFolder(`Kits/${id}/blocks`);
    for (const [rel, bytes] of Object.entries(extra)) put(`Kits/${id}/${rel}`, bytes);
    put(`Kits/${id}/kit.md`, enc.encode(`---\n${JSON.stringify(fm)}\n---\n\n${body}`));
  };
  const rawKit = (id: string) => dec.decode(data.get(`Kits/${id}/kit.md`) ?? new Uint8Array());
  const frontmatterOf = (path: string) => JSON.parse(obsidian.getFrontMatterInfo(dec.decode(data.get(path))).frontmatter) as Record<string, unknown>;
  return { app, store, plugin, ensureDefaultKit, files, data, put, addKit, rawKit, frontmatterOf };
}

/** A kit as a newer plugin saved it: its own schema number, plus values and keys this version does not know. */
const newerFrontmatter = (): Record<string, unknown> => ({
  ...serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit', logo: 'assets/logo.png', 'header-size': 11 }, { tags: ['brand-kit'], 'x-new-key': { nested: [1, 2] } }),
  'brand-kit-schema': NEWER,
  'letterhead-fit': 'cover', // an enum value of a newer version
  'header-size': 300, // a range widened by a newer version
  font: 'palatino',
});
const LOGO = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);

beforeEach(() => {
  notices.length = 0;
});

describe('read-only kit (newer schema): Duplicate copies it as written', () => {
  it('keeps every value, unknown key and the schema number; only name changes', async () => {
    const v = makeVault();
    const written = newerFrontmatter();
    v.addKit('Sample Kit', written, '# Sample Kit\n\nBody text.\n', { 'assets/logo.png': LOGO });
    const before = v.rawKit('Sample Kit');

    const id = await v.store.duplicate('Sample Kit');

    expect(id).toBe('Sample Kit copy');
    const copy = v.frontmatterOf(`Kits/${id}/kit.md`);
    expect(copy).toEqual({ ...written, name: 'Sample Kit copy' });
    expect(copy['brand-kit-schema']).toBe(NEWER);
    expect(copy['letterhead-fit']).toBe('cover');
    expect(copy['header-size']).toBe(300);
    expect(copy['font']).toBe('palatino');
    expect(copy['x-new-key']).toEqual({ nested: [1, 2] });
    expect(v.data.get(`Kits/${id}/assets/logo.png`)).toEqual(LOGO);
    expect(v.rawKit('Sample Kit')).toBe(before); // the original is untouched
  });

  it('the copy is exactly as readable as the original: it parses to the same kit and the same issues', async () => {
    const v = makeVault();
    v.addKit('Sample Kit', newerFrontmatter());
    const id = await v.store.duplicate('Sample Kit');
    const original = await v.store.load('Sample Kit');
    const copy = await v.store.load(id);
    expect(copy.readOnly).toBe(true);
    expect({ ...copy.kit, name: original.kit.name }).toEqual(original.kit);
    expect(copy.errors).toEqual(original.errors);
    expect(copy.extra).toEqual(original.extra);
  });

  it('a kit of this schema is still duplicated through the parsed kit, with the new name', async () => {
    const v = makeVault();
    const fm = serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit', 'header-size': 12, font: 'times' }, { tags: ['brand-kit'] });
    v.addKit('Sample Kit', fm);
    const id = await v.store.duplicate('Sample Kit');
    expect(v.frontmatterOf(`Kits/${id}/kit.md`)).toEqual({ ...fm, name: 'Sample Kit copy' });
  });
});

describe('read-only kit (newer schema): Save writes nothing', () => {
  it('refuses, and kit.md stays byte for byte as it was', async () => {
    const v = makeVault();
    v.addKit('Sample Kit', newerFrontmatter());
    const before = v.rawKit('Sample Kit');
    const loaded = await v.store.load('Sample Kit');
    await expect(v.store.save('Sample Kit', { ...loaded.kit, name: 'Renamed' })).rejects.toThrow(NEWER_KIT_MESSAGE);
    expect(v.rawKit('Sample Kit')).toBe(before);
  });

  it('a kit of this schema still saves its values and keeps its unknown keys', async () => {
    const v = makeVault();
    v.addKit('Sample Kit', serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }, { tags: ['brand-kit'], 'x-note': 'kept' }));
    const loaded = await v.store.load('Sample Kit');
    await v.store.save('Sample Kit', { ...loaded.kit, 'header-size': 14 });
    const fm = v.frontmatterOf('Kits/Sample Kit/kit.md');
    expect(fm['header-size']).toBe(14);
    expect(fm['x-note']).toBe('kept');
    expect(fm['tags']).toEqual(['brand-kit']);
  });
});

describe('create writes the defaults and nothing else', () => {
  it('a new kit is the default kit with its name, with no value that could not be parsed', async () => {
    const v = makeVault();
    const id = await v.store.create('Sample Kit');
    const fm = v.frontmatterOf(`Kits/${id}/kit.md`);
    expect(fm).toEqual(serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }, { tags: ['brand-kit'] }));
    const r = parseKit(fm);
    expect(r.errors).toEqual([]);
    expect(r.kit['brand-kit-schema']).toBe(KIT_SCHEMA_VERSION);
  });
});

describe('read-only kit (newer schema): Export packs it as written', () => {
  it('the package carries the frontmatter unchanged, with the kit\'s own newer schema', async () => {
    const v = makeVault();
    const written = newerFrontmatter();
    v.addKit('Sample Kit', written, '# Sample Kit\n', { 'assets/logo.png': LOGO });

    await exportKitFlow(v.plugin, 'Sample Kit');

    const out = v.files.get('Sample Kit.brandkit.json');
    expect(out, `notices: ${notices.join(' | ')}`).toBeDefined();
    const { pkg, error } = unpackKit(dec.decode(v.data.get('Sample Kit.brandkit.json')));
    expect(error).toBeNull();
    expect(pkg?.kitSchema).toBe(NEWER);
    expect(pkg?.kit).toEqual(written);
    expect(pkg?.kit['letterhead-fit']).toBe('cover');
    expect(pkg?.kit['header-size']).toBe(300);
    expect(pkg?.files.map((f) => f.path)).toEqual(['assets/logo.png']);
    expect(notices.some((n) => n.startsWith("Exported 'Sample Kit'"))).toBe(true);
  });

  it('a kit of this schema is exported as before: its own schema number and its parsed values', async () => {
    const v = makeVault();
    const fm = serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit', font: 'courier' }, { tags: ['brand-kit'] });
    v.addKit('Sample Kit', fm);
    await exportKitFlow(v.plugin, 'Sample Kit');
    const { pkg } = unpackKit(dec.decode(v.data.get('Sample Kit.brandkit.json')));
    expect(pkg?.kitSchema).toBe(KIT_SCHEMA_VERSION);
    expect(pkg?.kit).toEqual(fm);
  });
});

describe('Import refuses a kit of a newer version and writes nothing', () => {
  /** A vault holding `in.brandkit.json`; runs the import; returns what the vault holds afterwards. */
  async function runImport(text: string) {
    const v = makeVault();
    v.put('in.brandkit.json', enc.encode(text));
    const before = [...v.files.keys()].sort();
    await importKitFlow(v.plugin);
    const after = [...v.files.keys()].sort();
    return { v, before, after };
  }
  const pkgText = (over: Record<string, unknown>): string =>
    JSON.stringify({ format: 'brand-kit', formatVersion: 1, kitSchema: KIT_SCHEMA_VERSION, kit: serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }), body: '', files: [], ...over });

  it.each([
    ['a newer kitSchema', { kitSchema: NEWER }],
    ['a kit with a newer brand-kit-schema (kitSchema is the current one)', { kit: newerFrontmatter() }],
    ['a kit with a newer brand-kit-schema and a package kitSchema that matches it', { kitSchema: NEWER, kit: newerFrontmatter() }],
    ['a newer formatVersion', { formatVersion: 2 }],
  ])('%s: the newer-version message, no kit installed, no default kit change', async (_name, over) => {
    const { v, before, after } = await runImport(pkgText(over));
    expect(notices.filter((n) => n !== 'Importing…')).toEqual(['This kit was made with a newer version of the plugin.']);
    expect(after).toEqual(before);
    expect(v.ensureDefaultKit).not.toHaveBeenCalled();
  });

  it('a package that is not a kit package is still "Not a brand kit file."', async () => {
    const { after, before } = await runImport(pkgText({ format: 'other' }));
    expect(notices.filter((n) => n !== 'Importing…')).toEqual(['Not a brand kit file.']);
    expect(after).toEqual(before);
  });

  it('control: the package 0.2.0 exported imports, with its values and asset bytes', async () => {
    const { v } = await runImport(readText('0.2.0', 'package.brandkit.json'));
    expect(notices.some((n) => n.startsWith("Imported kit 'Sample Kit'"))).toBe(true);
    const expected = readJson<{ kit: Record<string, unknown> }>('0.2.0', 'expected.json');
    const installed = parseKit(v.frontmatterOf('Kits/Sample Kit/kit.md'));
    expect(installed.errors).toEqual([]);
    expect(installed.kit).toEqual({ ...DEFAULT_KIT, ...expected.kit, 'brand-kit-schema': KIT_SCHEMA_VERSION });
    expect(v.data.get('Kits/Sample Kit/assets/logo.png')).toEqual(readBytes('0.2.0', 'assets/logo.png'));
    expect(v.ensureDefaultKit).toHaveBeenCalledWith('Sample Kit');
  });
});

describe('stamp dialog: prepareStamp hands on the ignored note properties', () => {
  it('lists the brand-* properties that were not applied, next to the ones that were', async () => {
    const v = makeVault();
    v.addKit('Sample Kit', serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }));
    const info = {
      note: null,
      title: 'Sample note',
      properties: { brand: 'Sample Kit', 'brand-header-left': 'Client A', 'brand-foo': 'x', 'brand-bar': 'y' },
    };
    const prepared = await prepareStamp(v.plugin, 'Sample Kit', info, 'doc', null);
    expect(prepared.applied).toEqual(['header-left']);
    expect(prepared.ignored).toEqual(['brand-foo', 'brand-bar']);
  });

  it('has nothing to list when every property was used', async () => {
    const v = makeVault();
    v.addKit('Sample Kit', serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit' }));
    const info = { note: null, title: null, properties: { brand: 'Sample Kit', 'brand-header-left': 'Client A' } };
    expect((await prepareStamp(v.plugin, 'Sample Kit', info, 'doc', null)).ignored).toEqual([]);
  });
});

describe('the dialogs use the shared texts', () => {
  const source = (file: string) => readFileSync(new URL(`../src/obsidian/${file}`, import.meta.url), 'utf8');

  it('the kit editor builds its parse-issue notice with parseIssueNotice, never with a save invitation of its own', () => {
    const editor = source('kit-editor-modal.ts');
    expect(editor).toContain('parseIssueNotice(');
    expect(editor).not.toContain('Save to write');
  });

  it('the stamp dialog shows the ignored-properties line with setText, in a muted line', () => {
    const modal = source('stamp-modal.ts');
    expect(modal).toContain('ignoredPropertiesLine(prepared.ignored)');
    expect(modal).toMatch(/ignoredEl\.setText\(/);
    expect(modal).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
  });
});
