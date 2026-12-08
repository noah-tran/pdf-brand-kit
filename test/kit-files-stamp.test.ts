// Missing or unusable kit files, the Obsidian side (task 12.13, TRD §6.10, APP-FLOW Flow 13, D40): `prepareStamp`
// (step 1), `stampChecked` (step 2), the quick stamp, and the real stamp dialog driven through a fake DOM.
// The real VaultKitStore, prepareStamp, quickStamp and StampModal run against an in-memory vault; `obsidian`,
// the preview and the pickers are fakes. The live dialog is checked by hand (TESTING-GUIDE W3, M17).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { DEFAULT_KIT, kitFilesMessage, serializeKit } from '../src/core';
import type { Kit, KitFileKey } from '../src/core';
import type BrandKitPlugin from '../src/obsidian/main';
import { A4, makeEncryptedPdf, makePdf } from './helpers/fixtures';
import { makeTemplate } from './helpers/letterhead-fixtures';
import { noticeTexts } from './helpers/obsidian-dom';
import type { FakeEl, ObsidianState } from './helpers/obsidian-dom';
import { makePng } from './helpers/png';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: true, isMobile: false, isMobileApp: false },
    notices: [],
    buttons: [],
  }),
);
const probes = vi.hoisted(() => ({ previewShown: 0, scans: 0, previewMax: 10 * 1024 * 1024 }));

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/obsidian/pickers', () => ({ confirm: () => Promise.resolve(true) }));
vi.mock('../src/obsidian/pdf-preview', () => ({
  get PREVIEW_MAX_BYTES() {
    return probes.previewMax;
  },
  extractTextBoxes: () => {
    probes.scans++;
    return Promise.resolve(null);
  },
}));
vi.mock('../src/obsidian/stamp-preview', () => ({
  StampPreview: class {
    reset(): void {}
    show(): Promise<void> {
      probes.previewShown++;
      return Promise.resolve();
    }
    dispose(): void {}
    showInputPage(): void {}
  },
}));

const obsidian = await import('obsidian');
const { VaultKitStore } = await import('../src/obsidian/vault-kit-store');
const { StampModal } = await import('../src/obsidian/stamp-modal');
const { checkStamped, prepareStamp, quickStamp, stampChecked } = await import('../src/obsidian/stamp-service');

const enc = new TextEncoder();
const dec = new TextDecoder();
const HEAD = 'Some files this kit uses are missing or cannot be used, so nothing can be stamped yet:';
const TAIL = 'If the vault is still syncing, wait and press Retry. Otherwise, press Edit kit… to fix the kit.';
const LOGO_KIT: Partial<Kit> = { logo: 'assets/logo.png', 'logo-position': 'header-left' };
const noInfo = { note: null, title: null, properties: {} };

/** An in-memory vault with just what the kit store, the stamp service and the stamp dialog use. */
function makeVault() {
  const files = new Map<string, TFile>();
  const data = new Map<string, Uint8Array>();
  const folders = new Map<string, { path: string; children: unknown[] }>();
  const writes: string[] = [];
  /** Paths whose read fails although the file is there. */
  const unreadable = new Set<string>();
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
        stat: { size: bytes.length },
        parent: null,
      });
      files.set(path, f);
      addFolder(parentOf(path));
      folders.get(parentOf(path))?.children.push(f);
      (f as unknown as { parent: unknown }).parent = folders.get(parentOf(path)) ?? null;
    }
    (f as unknown as { stat: { size: number } }).stat.size = bytes.length;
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
      createBinary: (p: string, b: ArrayBuffer) => {
        writes.push(p);
        return Promise.resolve(put(p, new Uint8Array(b)));
      },
      adapter: {
        exists: (p: string) => Promise.resolve(files.has(p) || folders.has(p)),
        readBinary: (p: string) => {
          const bytes = data.get(p);
          if (!bytes || unreadable.has(p)) return Promise.reject(new Error('read failed'));
          return Promise.resolve(toBuffer(bytes));
        },
      },
    },
    metadataCache: { getFileCache: () => null },
    workspace: { getLeaf: () => ({ openFile: () => Promise.resolve() }) },
    fileManager: { trashFile: () => Promise.resolve(true) },
  } as unknown as App;

  const store = new VaultKitStore(app, () => 'Kits');
  const stampPdfFile = vi.fn();
  const openKitEditor = vi.fn();
  const plugin = {
    app,
    store,
    settings: { kitsRoot: 'Kits', defaultKit: 'Sample Kit', outputSuffix: ' (branded)', allowOverwrite: false, tipDismissed: true },
    watcher: { markOwn: vi.fn(), unmarkOwn: vi.fn() },
    stampPdfFile,
    openKitEditor,
    createKitFlow: vi.fn(),
    saveSettings: vi.fn(() => Promise.resolve()),
  } as unknown as BrandKitPlugin;

  /** Adds `Kits/Sample Kit/kit.md` with the default kit and this patch, and the files (paths relative to the kit folder). */
  const addKit = (patch: Partial<Kit> = {}, extra: Record<string, Uint8Array> = {}): void => {
    addFolder('Kits/Sample Kit/assets');
    addFolder('Kits/Sample Kit/blocks');
    for (const [rel, bytes] of Object.entries(extra)) put(`Kits/Sample Kit/${rel}`, bytes);
    const fm = serializeKit({ ...DEFAULT_KIT, name: 'Sample Kit', ...patch }, { tags: ['brand-kit'] });
    put('Kits/Sample Kit/kit.md', enc.encode(`---\n${JSON.stringify(fm)}\n---\n\n# Sample Kit\n`));
  };
  const addPdf = async (): Promise<TFile> => put('Docs/sample.pdf', await makePdf([{ size: A4 }, { size: A4 }]));
  return { app, store, plugin, stampPdfFile, openKitEditor, files, data, put, writes, unreadable, addKit, addPdf };
}
type Vault = ReturnType<typeof makeVault>;

/** `prepareStamp` for a kit whose values are patched after they were read, as a kit.md that parseKit would not pass. */
async function prepared(v: Vault, patch: Partial<Kit> = {}) {
  if (Object.keys(patch).length > 0) {
    const load = v.store.load.bind(v.store);
    vi.spyOn(v.store, 'load').mockImplementation(async (id: string) => {
      const loaded = await load(id);
      return { ...loaded, kit: { ...loaded.kit, ...patch } };
    });
  }
  return prepareStamp(v.plugin, 'Sample Kit', noInfo, 'sample', null);
}

const GOOD_LOGO = makePng(40, 20);
const BAD_PNG = makePng(40, 20).slice(0, 30); // the PNG signature and a cut-off header
const WM_KIT: Partial<Kit> = { watermark: true, 'watermark-image': 'assets/watermark.png' };

beforeEach(() => {
  state.notices.length = 0;
  state.buttons.length = 0;
  state.platform.isDesktopApp = true;
  state.platform.isMobile = false;
  state.platform.isMobileApp = false;
  probes.previewShown = 0;
  probes.scans = 0;
  probes.previewMax = 10 * 1024 * 1024;
});

// ------------------------------------------------------------------------------------------ step 1

describe('prepareStamp, step 1: every kit file the stamp would use is checked', () => {
  const ALL: Partial<Kit> = {
    ...LOGO_KIT,
    ...WM_KIT,
    letterhead: 'assets/letterhead.pdf',
    'letterhead-first': 'assets/first.pdf',
    'first-page-letterhead': true,
  };

  const goodFiles = async (): Promise<Record<string, Uint8Array>> => ({
    'assets/logo.png': GOOD_LOGO,
    'assets/watermark.png': makePng(80, 40),
    'assets/letterhead.pdf': await makeTemplate({ label: 'LATER' }),
    'assets/first.pdf': await makeTemplate({ label: 'FIRST' }),
  });

  it('finds nothing when the four files are there, and reads them', async () => {
    const v = makeVault();
    v.addKit(ALL, await goodFiles());
    const p = await prepared(v);
    expect(p.kitFileProblems).toEqual([]);
    expect(p.kitFileNotes).toEqual([]);
    expect(p.notes).toEqual([]);
    expect(p.assets.logo?.length).toBeGreaterThan(0);
    expect(p.assets.logoType).toBe('png');
    expect(p.assets.watermarkImage?.length).toBeGreaterThan(0);
    expect(p.assets.letterhead?.length).toBeGreaterThan(0);
    expect(p.assets.letterheadFirst?.length).toBeGreaterThan(0);
  });

  const NOTE_MISSING: Record<KitFileKey, string> = {
    logo: 'Logo file not found, so it was skipped: assets/logo.png',
    'watermark-image': 'Watermark image file not found, so no watermark was drawn: assets/watermark.png',
    letterhead: 'Letterhead file not found, so it was skipped: assets/letterhead.pdf',
    'letterhead-first': 'First-page letterhead file not found, so it was skipped: assets/first.pdf',
  };
  const PATH: Record<KitFileKey, string> = {
    logo: 'assets/logo.png',
    'watermark-image': 'assets/watermark.png',
    letterhead: 'assets/letterhead.pdf',
    'letterhead-first': 'assets/first.pdf',
  };
  const KEYS = Object.keys(PATH) as KitFileKey[];

  it.each(KEYS)('missing: %s is not in the vault on this device', async (key) => {
    const v = makeVault();
    const files = await goodFiles();
    delete files[PATH[key]];
    v.addKit(ALL, files);
    const p = await prepared(v);
    expect(p.kitFileProblems).toEqual([{ key, path: PATH[key], reason: 'missing' }]);
    // 0.2.1 said this in a note, and "Stamp without them" still does.
    expect(p.notes).toEqual([NOTE_MISSING[key]]);
    expect(p.kitFileNotes).toEqual([NOTE_MISSING[key]]);
  });

  it.each(KEYS)('unreadable: %s is there but cannot be read', async (key) => {
    const v = makeVault();
    v.addKit(ALL, await goodFiles());
    v.unreadable.add(`Kits/Sample Kit/${PATH[key]}`);
    const p = await prepared(v);
    expect(p.kitFileProblems).toEqual([{ key, path: PATH[key], reason: 'unreadable' }]);
    expect(p.notes).toEqual([NOTE_MISSING[key]]); // 0.2.1 had one note for both
  });

  it.each(KEYS)('empty: %s has 0 bytes (for example a file that sync created but did not fill)', async (key) => {
    const v = makeVault();
    const files = await goodFiles();
    files[PATH[key]] = new Uint8Array(0);
    v.addKit(ALL, files);
    const p = await prepared(v);
    expect(p.kitFileProblems).toEqual([{ key, path: PATH[key], reason: 'empty' }]);
    // 0.2.1 read an empty file and the stamp skipped it without a word: no note, and the same assets.
    expect(p.notes).toEqual([]);
    expect(p.kitFileNotes).toEqual([]);
    const bytes = { logo: p.assets.logo, 'watermark-image': p.assets.watermarkImage, letterhead: p.assets.letterhead, 'letterhead-first': p.assets.letterheadFirst }[key];
    expect(bytes?.length).toBe(0);
  });

  const WRONG: Record<KitFileKey, [Partial<Kit>, string]> = {
    logo: [{ logo: 'assets/logo.gif' }, 'The logo is not a PNG or JPG file, so it was skipped: assets/logo.gif'],
    'watermark-image': [
      { 'watermark-image': 'assets/watermark.pdf' },
      'The watermark image is not a PNG or JPG file, so no watermark was drawn: assets/watermark.pdf',
    ],
    letterhead: [{ letterhead: 'assets/letterhead.png' }, 'Letterhead is not a PDF file, so it was skipped: assets/letterhead.png'],
    'letterhead-first': [
      { 'letterhead-first': 'assets/first.png' },
      'First-page letterhead is not a PDF file, so it was skipped: assets/first.png',
    ],
  };

  it.each(KEYS)('wrong-type: the name of %s is not of the type it needs', async (key) => {
    const v = makeVault();
    v.addKit(ALL, await goodFiles());
    const [patch, note] = WRONG[key];
    const p = await prepared(v, patch);
    const path = Object.values(patch)[0] as string;
    expect(p.kitFileProblems).toEqual([{ key, path, reason: 'wrong-type' }]);
    expect(p.notes).toEqual([note]);
  });

  it('a name is checked without regard to its case: .PNG, .JPEG and .PDF are fine', async () => {
    const v = makeVault();
    v.addKit({ logo: 'assets/LOGO.PNG', 'logo-position': 'header-left', ...WM_KIT, 'watermark-image': 'assets/mark.JPEG', letterhead: 'assets/LH.PDF' }, {
      'assets/LOGO.PNG': GOOD_LOGO,
      'assets/mark.JPEG': makePng(8, 8),
      'assets/LH.PDF': await makeTemplate(),
    });
    expect((await prepared(v)).kitFileProblems).toEqual([]);
  });

  it('finds every problem at once, in kit order, with the notes of 0.2.1', async () => {
    const v = makeVault();
    v.addKit(ALL, {});
    const p = await prepared(v);
    expect(p.kitFileProblems.map((x) => x.key)).toEqual(['logo', 'watermark-image', 'letterhead', 'letterhead-first']);
    expect(p.notes).toEqual(KEYS.map((k) => NOTE_MISSING[k]));
    expect(kitFilesMessage(p.kitFileProblems)).toEqual([
      HEAD,
      'Logo: assets/logo.png (not in the vault on this device)',
      'Watermark image: assets/watermark.png (not in the vault on this device)',
      'Letterhead: assets/letterhead.pdf (not in the vault on this device)',
      'First-page letterhead: assets/first.pdf (not in the vault on this device)',
      TAIL,
    ]);
  });

  it('keeps the kit field notes out of kitFileNotes', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, {});
    const p = await prepared(v);
    expect(p.notes).toEqual(['Logo file not found, so it was skipped: assets/logo.png']);
    expect(p.kitFileNotes).toEqual(p.notes);
  });

  describe('files the stamp would not use are not looked for', () => {
    it('the logo when logo-position is none, and a logo that the kit does not name', async () => {
      const v = makeVault();
      v.addKit({ logo: 'assets/logo.png', 'logo-position': 'none' }, {});
      expect((await prepared(v)).kitFileProblems).toEqual([]);
      const w = makeVault();
      w.addKit({}, {});
      expect((await prepared(w)).kitFileProblems).toEqual([]);
    });

    it('the watermark image when the watermark is off', async () => {
      const v = makeVault();
      v.addKit({ watermark: false, 'watermark-image': 'assets/watermark.png' }, {});
      expect((await prepared(v)).kitFileProblems).toEqual([]);
    });

    it('the first-page letterhead when first-page-letterhead is off', async () => {
      const v = makeVault();
      v.addKit({ letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/first.pdf', 'first-page-letterhead': false }, {
        'assets/letterhead.pdf': await makeTemplate(),
      });
      expect((await prepared(v)).kitFileProblems).toEqual([]);
    });

    it('a file named by both letterhead keys is one problem, as the letterhead', async () => {
      const v = makeVault();
      v.addKit({ letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/letterhead.pdf' }, {});
      const p = await prepared(v);
      expect(p.kitFileProblems).toEqual([{ key: 'letterhead', path: 'assets/letterhead.pdf', reason: 'missing' }]);
      expect(p.notes).toHaveLength(1);
    });
  });

  it('a path that leaves the kit folder is unreadable and is never looked up', async () => {
    const v = makeVault();
    v.put('outside.png', GOOD_LOGO); // there, but outside the kit folder
    v.addKit(LOGO_KIT, {});
    const exists = vi.spyOn(v.app.vault.adapter, 'exists');
    const p = await prepared(v, { logo: '../../outside.png' });
    expect(p.kitFileProblems).toEqual([{ key: 'logo', path: '../../outside.png', reason: 'unreadable' }]);
    expect(exists).not.toHaveBeenCalled();
  });

  it('applies the note overrides first: a note that turns the watermark off drops its image from the check', async () => {
    const v = makeVault();
    v.addKit(WM_KIT, {});
    expect((await prepareStamp(v.plugin, 'Sample Kit', noInfo, 'sample', null)).kitFileProblems).toHaveLength(1);
    const info = { note: null, title: null, properties: { 'brand-watermark': false } };
    expect((await prepareStamp(v.plugin, 'Sample Kit', info, 'sample', null)).kitFileProblems).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------ step 2

describe('stampChecked, step 2: files the stamp cannot use', () => {
  const kitFor = async (v: Vault, patch: Partial<Kit>, extra: Record<string, Uint8Array>) => {
    v.addKit(patch, extra);
    return prepared(v);
  };
  const input = () => makePdf([{ size: A4 }, { size: A4 }]);

  it('not-decodable: a logo that cannot be embedded stops the stamp; nothing is thrown', async () => {
    const v = makeVault();
    const p = await kitFor(v, LOGO_KIT, { 'assets/logo.png': BAD_PNG });
    expect(p.kitFileProblems).toEqual([]); // step 1 cannot know
    const out = await stampChecked(await input(), p, null, false);
    expect(out.result).toBeNull();
    expect(out.problems).toEqual([{ key: 'logo', path: 'assets/logo.png', reason: 'not-decodable' }]);
  });

  it('not-decodable: a watermark image the stamp could not use', async () => {
    const v = makeVault();
    const p = await kitFor(v, WM_KIT, { 'assets/watermark.png': BAD_PNG });
    const out = await stampChecked(await input(), p, null, false);
    expect(out.result).toBeNull();
    expect(out.problems).toEqual([{ key: 'watermark-image', path: 'assets/watermark.png', reason: 'not-decodable' }]);
  });

  it.each<[string, Partial<Kit>, string, KitFileKey, string]>([
    ['letterhead', { letterhead: 'assets/letterhead.pdf' }, 'assets/letterhead.pdf', 'letterhead', 'it is password-protected'],
    [
      'first-page letterhead',
      { letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/first.pdf' },
      'assets/first.pdf',
      'letterhead-first',
      'it is password-protected',
    ],
  ])('not-decodable: the %s, with the reason text', async (_name, patch, path, key, reason) => {
    const v = makeVault();
    const files: Record<string, Uint8Array> = { 'assets/letterhead.pdf': await makeTemplate(), [path]: await makeEncryptedPdf() };
    const p = await kitFor(v, patch, files);
    const out = await stampChecked(await input(), p, null, false);
    expect(out.result).toBeNull();
    expect(out.problems).toEqual([{ key, path, reason: 'not-decodable', detail: reason }]);
  });

  it('a template with an empty first page says so', async () => {
    const v = makeVault();
    const p = await kitFor(v, { letterhead: 'assets/letterhead.pdf' }, { 'assets/letterhead.pdf': await makeTemplate({ blank: true }) });
    const out = await stampChecked(await input(), p, null, false);
    expect(out.problems).toEqual([
      { key: 'letterhead', path: 'assets/letterhead.pdf', reason: 'not-decodable', detail: 'its first page is empty' },
    ]);
  });

  it('a kit whose files are all usable gives the result, with no problem', async () => {
    const v = makeVault();
    const p = await kitFor(v, { ...LOGO_KIT, ...WM_KIT }, { 'assets/logo.png': GOOD_LOGO, 'assets/watermark.png': makePng(80, 40) });
    const out = await stampChecked(await input(), p, null, false);
    expect(out.problems).toEqual([]);
    expect(out.result?.bytes.length).toBeGreaterThan(0);
    expect(out.prepared).toBe(p);
  });

  it('step 1 problems stop it before any stamp work: bytes that are not a PDF are never opened', async () => {
    const v = makeVault();
    const p = await kitFor(v, LOGO_KIT, {}); // the logo is missing
    const out = await stampChecked(new Uint8Array([1, 2, 3]), p, null, false);
    expect(out.result).toBeNull();
    expect(out.problems).toEqual([{ key: 'logo', path: 'assets/logo.png', reason: 'missing' }]);
  });

  it('any other error is thrown as before', async () => {
    const v = makeVault();
    const p = await kitFor(v, {}, {});
    await expect(stampChecked(new Uint8Array([1, 2, 3]), p, null, false)).rejects.toThrow();
  });

  describe('Stamp without them (accept): the 0.2.1 output and notes', () => {
    it('step 1 problems are let through: the stamp has no logo and the notes are those of 0.2.1', async () => {
      const v = makeVault();
      const p = await kitFor(v, LOGO_KIT, {});
      const out = await stampChecked(await input(), p, null, true);
      expect(out.problems).toEqual([]);
      expect(out.result?.bytes.length).toBeGreaterThan(0);
      expect(out.prepared.notes).toEqual(['Logo file not found, so it was skipped: assets/logo.png']);
    });

    it('a logo that cannot be embedded is left out, with a note, where 0.2.1 had no way past it', async () => {
      const v = makeVault();
      const p = await kitFor(v, LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const out = await stampChecked(await input(), p, null, true);
      expect(out.problems).toEqual([]);
      expect(out.result?.bytes.length).toBeGreaterThan(0);
      expect(out.prepared.assets.logo).toBeUndefined();
      expect(out.prepared.notes).toEqual(['The logo could not be read as a PNG or JPG file, so it was skipped: assets/logo.png']);
      expect(p.assets.logo).toBeDefined(); // the prepared stamp that was passed in is not changed
    });

    it('a watermark image and a template that the stamp skipped come back as its own warnings', async () => {
      const v = makeVault();
      const p = await kitFor(v, { ...WM_KIT, letterhead: 'assets/letterhead.pdf' }, {
        'assets/watermark.png': BAD_PNG,
        'assets/letterhead.pdf': await makeEncryptedPdf(),
      });
      const out = await stampChecked(await input(), p, null, true);
      expect(out.problems).toEqual([]);
      expect(out.result?.warnings.map((w) => w.code).sort()).toEqual(['letterhead', 'watermark-image']);
      expect(out.result?.warnings.map((w) => w.message)).toContain(
        'The letterhead was skipped because it is password-protected: assets/letterhead.pdf',
      );
    });
  });

  it('checkStamped sorts a result that was made ahead: the same rules, without stamping again', async () => {
    const v = makeVault();
    const p = await kitFor(v, WM_KIT, { 'assets/watermark.png': BAD_PNG });
    const { runStamp } = await import('../src/obsidian/stamp-service');
    const result = await runStamp(await input(), p);
    expect(checkStamped(result, p, false).result).toBeNull();
    expect(checkStamped(result, p, false).problems).toHaveLength(1);
    expect(checkStamped(result, p, true).result).toBe(result);
  });
});

// ------------------------------------------------------------------------------------------ quick stamp

describe('the quick stamp (computer only) writes nothing and opens the dialog', () => {
  it('control: usable files are stamped and written', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': GOOD_LOGO });
    const pdf = await v.addPdf();
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    expect(v.writes).toEqual(['Docs/sample (branded).pdf']);
    expect(v.stampPdfFile).not.toHaveBeenCalled();
  });

  it.each<[string, Partial<Kit>, Record<string, Uint8Array>]>([
    ['a missing logo (step 1)', LOGO_KIT, {}],
    ['an empty logo (step 1)', LOGO_KIT, { 'assets/logo.png': new Uint8Array(0) }],
    ['a logo that cannot be embedded (step 2)', LOGO_KIT, { 'assets/logo.png': BAD_PNG }],
    ['a watermark image that cannot be read (step 2)', WM_KIT, { 'assets/watermark.png': BAD_PNG }],
  ])('%s', async (_name, patch, files) => {
    const v = makeVault();
    v.addKit(patch, files);
    const pdf = await v.addPdf();
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    expect(v.writes).toEqual([]);
    expect(v.stampPdfFile).toHaveBeenCalledTimes(1);
    expect(v.stampPdfFile).toHaveBeenCalledWith(pdf);
    expect(noticeTexts(state).some((t) => t.startsWith('Stamped') || t.includes('(branded)'))).toBe(false);
  });

  it('a template that the stamp cannot use (step 2)', async () => {
    const v = makeVault();
    v.addKit({ letterhead: 'assets/letterhead.pdf' }, { 'assets/letterhead.pdf': await makeEncryptedPdf() });
    const pdf = await v.addPdf();
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    expect(v.writes).toEqual([]);
    expect(v.stampPdfFile).toHaveBeenCalledWith(pdf);
  });
});

// ------------------------------------------------------------------------------------------ the dialog

function find(root: FakeEl, cls: string): FakeEl {
  const el = root.all().find((e) => e.hasClass(cls));
  if (!el) throw new Error(`no element with class ${cls}`);
  return el;
}

describe('the stamp dialog', () => {
  async function open(v: Vault) {
    const pdf = await v.addPdf();
    const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
    modal.open();
    const content = (modal as unknown as { contentEl: FakeEl }).contentEl;
    const warnings = () => find(content, 'pdf-brand-kit-warnings');
    const lines = () => warnings().allText();
    const stampButton = () => {
      const b = [...state.buttons].reverse().find((x) => x.text === 'Stamp' || x.text === 'Stamp anyway');
      if (!b) throw new Error('no Stamp button');
      return b;
    };
    const press = (text: string) => {
      const b = warnings().all().find((e) => e.tag === 'button' && e.text === text);
      if (!b) throw new Error(`no ${text} button`);
      b.click();
    };
    const hasButton = (text: string) => warnings().all().some((e) => e.tag === 'button' && e.text === text);
    return { modal, pdf, lines, stampButton, press, hasButton };
  }
  const message = (...files: string[]) => [HEAD, ...files, TAIL];
  const BUTTONS_DESKTOP = ['Retry', 'Edit kit…', 'Stamp without them'];

  describe('step 1: a missing or unusable kit file', () => {
    it('shows the message, stops everything and keeps Stamp off', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines()).toEqual([...message('Logo: assets/logo.png (not in the vault on this device)'), ...BUTTONS_DESKTOP]);
      expect(d.stampButton().disabled).toBe(true);
      expect(probes.scans).toBe(0); // no overlap check
      expect(probes.previewShown).toBe(0); // no pre-stamp and no preview
      expect(v.writes).toEqual([]);
      // The message has the place of the note that 0.2.1 showed for this file.
      expect(d.lines().some((t) => t.startsWith('Logo file not found'))).toBe(false);
    });

    it('the message is an error in the Warnings area', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      const box = find((d.modal as unknown as { contentEl: FakeEl }).contentEl, 'pdf-brand-kit-warnings').children[0] as FakeEl;
      expect(box.attrs['role']).toBe('alert');
      expect(box.children.slice(0, 3).every((c) => c.hasClass('pdf-brand-kit-error'))).toBe(true);
    });

    it('Stamp does nothing, even when its handler is called while the button is off', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.stampButton().clickAnyway();
      await new Promise((r) => setTimeout(r, 20));
      expect(v.writes).toEqual([]);
      expect(d.stampButton().disabled).toBe(true);
      expect(noticeTexts(state).some((t) => t.includes('Could not'))).toBe(false);
    });

    it('lists every file, in kit order, whatever the reason', async () => {
      const v = makeVault();
      v.addKit(
        { ...LOGO_KIT, ...WM_KIT, letterhead: 'assets/letterhead.pdf', 'letterhead-first': 'assets/first.pdf' },
        { 'assets/watermark.png': new Uint8Array(0), 'assets/letterhead.pdf': await makeTemplate() },
      );
      v.unreadable.add('Kits/Sample Kit/assets/letterhead.pdf');
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines().slice(0, 6)).toEqual(
        message(
          'Logo: assets/logo.png (not in the vault on this device)',
          'Watermark image: assets/watermark.png (the file is empty)',
          'Letterhead: assets/letterhead.pdf (it could not be read)',
          'First-page letterhead: assets/first.pdf (not in the vault on this device)',
        ),
      );
    });

    it('Edit kit… closes the dialog and opens the kit editor', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.press('Edit kit…');
      expect(v.openKitEditor).toHaveBeenCalledWith('Sample Kit');
      expect((d.modal as unknown as { closed: boolean }).closed).toBe(true);
    });

    it('Retry reads the files again and goes on when they are usable', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      v.put('Kits/Sample Kit/assets/logo.png', GOOD_LOGO); // sync delivered the file
      d.press('Retry');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(d.lines()).not.toContain(HEAD);
      expect(d.hasButton('Retry')).toBe(false);
      expect(probes.previewShown).toBe(1);
      expect(v.writes).toEqual([]);
    });

    it('Retry shows the message again when the files are still not usable', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.press('Retry');
      await vi.waitFor(() => expect(d.lines().filter((t) => t === HEAD)).toHaveLength(1));
      await new Promise((r) => setTimeout(r, 20));
      expect(d.lines().filter((t) => t === HEAD)).toHaveLength(1);
      expect(d.stampButton().disabled).toBe(true);
    });

    it('Retry reads kit.md again too: a kit that no longer names the file is usable', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      v.addKit({}, {}); // kit.md now has no logo
      d.press('Retry');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(d.lines()).not.toContain(HEAD);
    });

    it('Stamp without them (a computer): stamps without the files, lists the notes of 0.2.1 and writes the file', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.press('Stamp without them');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(d.lines()).toEqual(['Logo file not found, so it was skipped: assets/logo.png']);
      d.stampButton().click();
      await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
      await vi.waitFor(() => expect(noticeTexts(state)).toContain('Logo file not found, so it was skipped: assets/logo.png'));
    });

    it('on a phone or tablet there is no Stamp without them, and the other two buttons stay', async () => {
      state.platform.isMobile = true;
      state.platform.isMobileApp = true;
      const v = makeVault();
      v.addKit(LOGO_KIT, {});
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines()).toEqual([...message('Logo: assets/logo.png (not in the vault on this device)'), 'Retry', 'Edit kit…']);
      expect(d.hasButton('Stamp without them')).toBe(false);
      expect(d.stampButton().disabled).toBe(true);
    });
  });

  describe('step 2: a file the stamp cannot use, found by the stamp ahead of the write', () => {
    it('a logo that cannot be embedded: the message, Stamp off, no preview, nothing written', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines()).toEqual([
        ...message('Logo: assets/logo.png (it could not be read as a PNG or JPG file)'),
        ...BUTTONS_DESKTOP,
      ]);
      expect(d.stampButton().disabled).toBe(true);
      expect(probes.previewShown).toBe(0);
      expect(v.writes).toEqual([]);
    });

    it('a template that is password-protected: the message names the reason', async () => {
      const v = makeVault();
      v.addKit({ letterhead: 'assets/letterhead.pdf' }, { 'assets/letterhead.pdf': await makeEncryptedPdf() });
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines().slice(0, 3)).toEqual(message('Letterhead: assets/letterhead.pdf (it is password-protected)').slice(0, 3));
      expect(d.stampButton().disabled).toBe(true);
      expect(v.writes).toEqual([]);
    });

    it('a watermark image that cannot be decoded', async () => {
      const v = makeVault();
      v.addKit(WM_KIT, { 'assets/watermark.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines()[1]).toBe('Watermark image: assets/watermark.png (it could not be read as a PNG or JPG file)');
      expect(d.stampButton().disabled).toBe(true);
    });

    it('Stamp without them leaves the logo out, shows the note and writes the file', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.press('Stamp without them');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(d.lines()).toEqual(['The logo could not be read as a PNG or JPG file, so it was skipped: assets/logo.png']);
      d.stampButton().click();
      await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
    });

    it('Retry stamps again and goes on when the file was replaced', async () => {
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      v.put('Kits/Sample Kit/assets/logo.png', GOOD_LOGO);
      d.press('Retry');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(d.lines()).not.toContain(HEAD);
    });
  });

  describe('above the preview limit the stamp is not made ahead, so the problem shows when Stamp is pressed', () => {
    it('Stamp writes nothing, shows the message and goes off', async () => {
      probes.previewMax = 1; // every PDF is "above 10 MB"
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false)); // nothing is known yet
      expect(d.lines()).toEqual([]);
      d.stampButton().click();
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.lines().slice(0, 3)).toEqual(message('Logo: assets/logo.png (it could not be read as a PNG or JPG file)').slice(0, 3));
      expect(d.stampButton().disabled).toBe(true);
      expect(v.writes).toEqual([]);
      expect(noticeTexts(state).some((t) => t.includes('Stamped') || t.includes('Could not'))).toBe(false);
    });

    it('Stamp without them, then Stamp, writes the file without the logo', async () => {
      probes.previewMax = 1;
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      d.stampButton().click();
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      d.press('Stamp without them');
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      expect(v.writes).toEqual([]);
      d.stampButton().click();
      await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
      await vi.waitFor(() =>
        expect(noticeTexts(state)).toContain('The logo could not be read as a PNG or JPG file, so it was skipped: assets/logo.png'),
      );
    });

    it('on a phone or tablet the message has no Stamp without them', async () => {
      probes.previewMax = 1;
      state.platform.isMobile = true;
      state.platform.isMobileApp = true;
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
      const d = await open(v);
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      d.stampButton().click();
      await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
      expect(d.hasButton('Stamp without them')).toBe(false);
      expect(d.hasButton('Retry')).toBe(true);
      expect(v.writes).toEqual([]);
    });

    it('control: usable files are stamped and written', async () => {
      probes.previewMax = 1;
      const v = makeVault();
      v.addKit(LOGO_KIT, { 'assets/logo.png': GOOD_LOGO });
      const d = await open(v);
      await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
      d.stampButton().click();
      await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
    });
  });

  it('control: a kit whose files are usable stamps ahead, shows the preview and writes on Stamp', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': GOOD_LOGO });
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.lines()).toEqual([]);
    expect(probes.previewShown).toBe(1);
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
  });
});
