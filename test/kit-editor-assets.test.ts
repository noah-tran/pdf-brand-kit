// The kit editor's cleanup of files it copied into assets/ (a picker copies at once, so Cancel must not leave
// the copy behind). The real KitEditorModal and VaultKitStore run against a stub vault with controlled timing;
// `obsidian` is replaced by a small fake. The live editor is checked by hand.
import { describe, expect, it, vi } from 'vitest';
import type { App, TFile, TFolder } from 'obsidian';
import type { Kit, LetterheadInfo } from '../src/core';
import type BrandKitPlugin from '../src/obsidian/main';

// Every Notice message, in order, so a test can check what the user was told.
const notices = vi.hoisted(() => [] as string[]);

vi.mock('obsidian', () => {
  function fakeEl(): Record<string, unknown> {
    const el: Record<string, unknown> = {
      empty() {},
      setText() {},
      addClass() {},
      createDiv() {
        return fakeEl();
      },
    };
    return el;
  }
  class TAbstractFile {
    constructor(public path: string) {}
    get name(): string {
      return this.path.slice(this.path.lastIndexOf('/') + 1);
    }
  }
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {}
  class Modal {
    contentEl = fakeEl();
    modalEl = fakeEl();
    constructor(public app: unknown) {}
    setTitle(): this {
      return this;
    }
    close(): void {
      (this as unknown as { onClose(): void }).onClose();
    }
  }
  class Notice {
    constructor(message?: unknown) {
      notices.push(String(message));
    }
    hide(): void {}
  }
  return {
    Modal,
    FuzzySuggestModal: class extends Modal {},
    Notice,
    Setting: class {},
    Platform: { isDesktopApp: false, isMobile: false },
    TAbstractFile,
    TFile,
    TFolder,
    normalizePath: (p: string) => p,
    moment: () => ({ format: () => '' }),
    getFrontMatterInfo: () => ({ exists: false, frontmatter: '', contentStart: 0 }),
    parseYaml: () => ({}),
    stringifyYaml: () => '',
  };
});

const { TFile: TFileClass, TFolder: TFolderClass } = await import('obsidian');
const { KitEditorModal } = await import('../src/obsidian/kit-editor-modal');
const { VaultKitStore } = await import('../src/obsidian/vault-kit-store');
const { DEFAULT_KIT } = await import('../src/core');

// The fake classes take no constructor arguments in the real typings, so instances are made from the prototype.
const fileOf = (path: string): TFile => Object.assign(Object.create(TFileClass.prototype) as TFile, { path });
const folderOf = (path: string): TFolder => Object.assign(Object.create(TFolderClass.prototype) as TFolder, { path });

function gate() {
  let open!: () => void;
  const p = new Promise<void>((r) => {
    open = r;
  });
  return { p, open };
}
const flush = () => new Promise<void>((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 5; i++) await flush();
}

const FOLDER = 'Kits/k';
const asset = (name: string) => `${FOLDER}/assets/${name}`;

/** The parts of the editor these tests drive (all private in the class). */
interface Editor {
  kit: Kit;
  loadedKit: Kit;
  summaryEl: { setText(text: string): void };
  saving: boolean;
  saveButton: { setDisabled(disabled: boolean): unknown } | null;
  copiedAssets: Set<string>;
  inspections: Map<string, { read: number; info: LetterheadInfo | 'reading' }>;
  copyIntoAssets(key: 'logo' | 'letterhead', fileName: string, bytes: Uint8Array): Promise<void>;
  dropRejectedCopy(key: 'letterhead', path: string): void;
  removeUnusedAssets(only?: string): Promise<void>;
  save(): Promise<void>;
  close(): void;
}

type Index = Map<string, TFile | TFolder>;

function setup() {
  const index: Index = new Map();
  for (const f of ['Kits', FOLDER, `${FOLDER}/assets`]) index.set(f, folderOf(f));
  const ctl = {
    createGate: null as Promise<void> | null,
    trashGate: null as Promise<void> | null,
    saveGate: null as Promise<void> | null,
    saveFails: false,
    ensureFails: false,
    onSavedFails: false,
    partialWrite: false,
    trashed: [] as string[],
    saved: [] as Kit[],
  };
  const app = {
    vault: {
      getAbstractFileByPath: (p: string) => index.get(p) ?? null,
      createFolder: (p: string) => {
        index.set(p, folderOf(p));
        return Promise.resolve();
      },
      createBinary: async (p: string) => {
        if (ctl.createGate) await ctl.createGate;
        if (index.has(p)) throw new Error('File already exists.');
        const f = fileOf(p);
        if (ctl.partialWrite) {
          index.set(p, f); // the file exists, but the write fails
          throw new Error('disk full');
        }
        index.set(p, f);
        return f;
      },
      adapter: { exists: (p: string) => Promise.resolve(index.has(p)), readBinary: () => Promise.resolve(new ArrayBuffer(8)) },
    },
    fileManager: {
      trashFile: async (f: TFile) => {
        if (ctl.trashGate) await ctl.trashGate;
        index.delete(f.path);
        ctl.trashed.push(f.path);
        return true;
      },
    },
  } as unknown as App;
  const store = new VaultKitStore(app, () => 'Kits');
  // The kit is taken at call time, then the write is awaited: as in the real save.
  store.save = async (_id: string, kit: Kit) => {
    ctl.saved.push({ ...kit });
    if (ctl.saveGate) await ctl.saveGate;
    if (ctl.saveFails) throw new Error('disk full');
  };
  const ensureDefaultKit = () => (ctl.ensureFails ? Promise.reject(new Error('settings locked')) : Promise.resolve());
  const plugin = { app, store, ensureDefaultKit, settings: {} } as unknown as BrandKitPlugin;
  const onSaved = () => {
    if (ctl.onSavedFails) throw new Error('refresh failed');
  };
  const m = new KitEditorModal(plugin, 'k', onSaved) as unknown as Editor;
  notices.length = 0;
  m.loadedKit = { ...DEFAULT_KIT };
  m.kit = { ...DEFAULT_KIT };
  m.summaryEl = { setText() {} };
  return { m, index, ctl };
}

/** What every picker does after the user chose a file. */
const pickLogo = (m: Editor, name: string): Promise<void> => m.copyIntoAssets('logo', name, new Uint8Array(4));

/** A letterhead copy of this session that the inspection rejected (password-protected). */
function rejectedLetterheadCopy(m: Editor, index: Index) {
  index.set(asset('bad.pdf'), fileOf(asset('bad.pdf')));
  m.copiedAssets.add('assets/bad.pdf');
  m.kit.letterhead = 'assets/bad.pdf';
  m.inspections.set('letterhead', { read: 1, info: { pageCount: 0, width: 0, height: 0, error: 'encrypted' } });
}

describe('kit editor: files copied into assets/', () => {
  it('Cancel trashes this session\'s copy and keeps the file that was there before', async () => {
    const { m, index } = setup();
    index.set(asset('logo.png'), fileOf(asset('logo.png')));
    m.loadedKit.logo = 'assets/logo.png';
    m.kit.logo = 'assets/logo.png';
    await pickLogo(m, 'logo.png');
    expect(m.kit.logo).toBe('assets/logo 2.png');
    m.close();
    await settle();
    expect(index.has(asset('logo 2.png'))).toBe(false);
    expect(index.has(asset('logo.png'))).toBe(true);
  });

  it('never removes a file that was in assets/ before the editor opened, even when no field refers to it', async () => {
    const { m, index, ctl } = setup();
    index.set(asset('unused.pdf'), fileOf(asset('unused.pdf')));
    await pickLogo(m, 'new.png');
    m.close();
    await settle();
    expect(ctl.trashed).toEqual([asset('new.png')]);
    expect(index.has(asset('unused.pdf'))).toBe(true);
  });

  it('Save then close keeps the saved copy and trashes the replaced ones', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    await pickLogo(m, 'b.png');
    await pickLogo(m, 'c.png');
    await m.save();
    await settle();
    expect(ctl.saved[0]?.logo).toBe('assets/c.png');
    expect(index.has(asset('c.png'))).toBe(true);
    expect([...ctl.trashed].sort()).toEqual([asset('a.png'), asset('b.png')]);
  });

  it('R1: the editor is closed while a copy is being written: the copy is removed when the write ends', async () => {
    const { m, index, ctl } = setup();
    const g = gate();
    ctl.createGate = g.p;
    const pick = pickLogo(m, 'logo.png');
    await flush(); // the write is in flight
    m.close();
    await flush();
    g.open();
    await pick;
    await settle();
    expect(index.has(asset('logo.png'))).toBe(false);
    expect(m.kit.logo).toBe(''); // the closed editor's field is left alone
  });

  it('closing before the copy starts writing still removes the copy', async () => {
    const { m, index } = setup();
    const pick = pickLogo(m, 'logo.png');
    m.close();
    await pick;
    await settle();
    expect(index.has(asset('logo.png'))).toBe(false);
  });

  it('R2a: a rejected letterhead is dropped while a logo copy is in flight: Cancel still removes the logo copy', async () => {
    const { m, index, ctl } = setup();
    rejectedLetterheadCopy(m, index);
    const g = gate();
    ctl.createGate = g.p;
    const pick = pickLogo(m, 'logo.png');
    await flush();
    m.dropRejectedCopy('letterhead', 'assets/bad.pdf');
    await settle();
    expect(index.has(asset('bad.pdf'))).toBe(false); // the rejected file is removed at once
    expect(m.kit.letterhead).toBe('');
    g.open();
    await pick;
    await settle();
    expect(m.kit.logo).toBe('assets/logo.png');
    m.close(); // Cancel
    await settle();
    expect(index.has(asset('logo.png'))).toBe(false);
  });

  it('R2b: with a slow trash, a copy that a field refers to by then is not trashed', async () => {
    const { m, index, ctl } = setup();
    rejectedLetterheadCopy(m, index);
    const g = gate();
    ctl.createGate = g.p;
    const pick = pickLogo(m, 'logo.png');
    await flush();
    const t = gate();
    ctl.trashGate = t.p;
    m.dropRejectedCopy('letterhead', 'assets/bad.pdf');
    await flush(); // the pass waits on the trash of bad.pdf
    g.open();
    await pick;
    await flush();
    expect(m.kit.logo).toBe('assets/logo.png');
    t.open();
    await settle();
    expect(index.has(asset('logo.png'))).toBe(true);
    expect(ctl.trashed).toEqual([asset('bad.pdf')]);
  });

  it('R3: a field that changes while the save runs is not part of the saved kit, and the saved file stays', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    const s = gate();
    ctl.saveGate = s.p;
    const saving = m.save();
    await flush(); // the kit is taken, the write waits
    const g = gate();
    ctl.createGate = g.p;
    const pick = pickLogo(m, 'b.png');
    await flush();
    g.open();
    await pick;
    await flush(); // the logo field is assets/b.png now
    expect(m.kit.logo).toBe('assets/b.png');
    s.open();
    await saving;
    await settle();
    expect(ctl.saved[0]?.logo).toBe('assets/a.png');
    expect(index.has(asset('a.png'))).toBe(true); // what the saved kit refers to
    expect(index.has(asset('b.png'))).toBe(false); // not saved: removed with the close
  });

  it('Save waits while a copy is being written', async () => {
    const { m, ctl } = setup();
    const g = gate();
    ctl.createGate = g.p;
    const pick = pickLogo(m, 'logo.png');
    await flush();
    await m.save();
    expect(ctl.saved).toEqual([]);
    g.open();
    await pick;
    await m.save();
    expect(ctl.saved[0]?.logo).toBe('assets/logo.png');
  });

  it('a failed trash keeps the copy tracked, so a later pass can try again', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    await pickLogo(m, 'b.png');
    expect(m.copiedAssets.has('assets/a.png')).toBe(true);
    ctl.trashGate = Promise.reject(new Error('busy'));
    ctl.trashGate.catch(() => undefined);
    await m.removeUnusedAssets();
    expect(index.has(asset('a.png'))).toBe(true);
    expect(m.copiedAssets.has('assets/a.png')).toBe(true);
    ctl.trashGate = null;
    await m.removeUnusedAssets();
    expect(index.has(asset('a.png'))).toBe(false);
    expect(m.copiedAssets.has('assets/a.png')).toBe(false);
    expect(index.has(asset('b.png'))).toBe(true); // the field refers to it
  });

  it('R4: the editor is closed while kit.md is being written: the file the written kit refers to stays', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png'); // the loaded kit has no logo
    const s = gate();
    ctl.saveGate = s.p;
    const saving = m.save();
    await flush(); // the snapshot is taken, the write waits
    m.close(); // Esc, backdrop click or plugin unload
    await settle();
    s.open();
    await saving;
    await settle();
    expect(ctl.saved[0]?.logo).toBe('assets/a.png');
    expect(index.has(asset('a.png'))).toBe(true);
    expect(ctl.trashed).toEqual([]);
  });

  it('R4b: the save fails after the editor was closed: the copy is removed then', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    const s = gate();
    ctl.saveGate = s.p;
    ctl.saveFails = true;
    const saving = m.save();
    await flush();
    m.close();
    await settle();
    expect(index.has(asset('a.png'))).toBe(true); // kit.md may still be written: kept for now
    s.open();
    await saving;
    await settle();
    expect(index.has(asset('a.png'))).toBe(false); // nothing refers to it
  });

  it('a failed save with the editor open keeps the copy the fields still refer to', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    ctl.saveFails = true;
    await m.save();
    await settle();
    expect(index.has(asset('a.png'))).toBe(true);
    m.close(); // Cancel afterwards: the kit on disk was not saved
    await settle();
    expect(index.has(asset('a.png'))).toBe(false);
  });

  it('R5: a letterhead of the kit being saved is read again during the write and the read fails: its file stays', async () => {
    const { m, index, ctl } = setup();
    index.set(asset('lh.pdf'), fileOf(asset('lh.pdf')));
    m.copiedAssets.add('assets/lh.pdf');
    m.kit.letterhead = 'assets/lh.pdf';
    m.inspections.set('letterhead', { read: 1, info: { pageCount: 1, width: 595, height: 842, error: null } });
    const s = gate();
    ctl.saveGate = s.p;
    const saving = m.save();
    await flush();
    await pickLogo(m, 'b.png'); // lands during the write; the stub bytes are no PDF, so the letterhead read fails
    await settle();
    expect(m.kit.letterhead).toBe(''); // the editor's own field was cleared by the rejection
    s.open();
    await saving;
    await settle();
    expect(ctl.saved[0]?.letterhead).toBe('assets/lh.pdf');
    expect(index.has(asset('lh.pdf'))).toBe(true);
  });

  it('S1: a second Save while the first still writes does nothing: one write, the saved file stays, the unsaved copy goes', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    const g1 = gate();
    ctl.saveGate = g1.p;
    const save1 = m.save(); // snapshot: logo a, the write is slow
    await flush();
    ctl.saveGate = null;
    await pickLogo(m, 'b.png'); // the editor is still open: another logo
    expect(m.kit.logo).toBe('assets/b.png');
    await m.save(); // the second click
    g1.open();
    await save1;
    await settle();
    expect(ctl.saved.map((k) => k.logo)).toEqual(['assets/a.png']);
    expect(index.has(asset('a.png'))).toBe(true);
    expect(index.has(asset('b.png'))).toBe(false); // not saved: removed with the close
  });

  it('a failed save lets the user save again', async () => {
    const { m, index, ctl } = setup();
    await pickLogo(m, 'a.png');
    ctl.saveFails = true;
    await m.save();
    ctl.saveFails = false;
    await m.save();
    await settle();
    expect(ctl.saved.map((k) => k.logo)).toEqual(['assets/a.png', 'assets/a.png']);
    expect(index.has(asset('a.png'))).toBe(true);
  });

  it('a write that fails after creating the file removes that partial copy and reports the error', async () => {
    const { m, index, ctl } = setup();
    ctl.partialWrite = true;
    await expect(pickLogo(m, 'a.png')).rejects.toThrow('disk full');
    await settle();
    expect(index.has(asset('a.png'))).toBe(false);
    expect(ctl.trashed).toEqual([asset('a.png')]);
    expect(m.kit.logo).toBe('');
  });

  describe('a step after kit.md was written fails (N1)', () => {
    /** The Save button, recording every enabled state it is given. */
    function watchButton(m: Editor): boolean[] {
      const states: boolean[] = [];
      m.saveButton = { setDisabled: (d: boolean) => states.push(d) };
      return states;
    }

    it('ensureDefaultKit fails: the guard is released, Save is enabled again and the user is told', async () => {
      const { m, ctl } = setup();
      const states = watchButton(m);
      ctl.ensureFails = true;
      await m.save(); // must not reject
      expect(m.saving).toBe(false);
      expect(states.at(-1)).toBe(false);
      expect(notices.some((n) => n.includes('was saved') && n.includes('settings locked'))).toBe(true);
      expect(notices).not.toContain(`Kit '${DEFAULT_KIT.name}' saved.`);
    });

    it('a second Save works after the failure', async () => {
      const { m, ctl } = setup();
      ctl.ensureFails = true;
      await m.save();
      ctl.ensureFails = false;
      await m.save();
      expect(ctl.saved).toHaveLength(2);
      expect(notices.at(-1)).toBe(`Kit '${DEFAULT_KIT.name}' saved.`);
    });

    it('the written kit still counts as saved: its file stays when the editor is closed afterwards', async () => {
      const { m, index, ctl } = setup();
      await pickLogo(m, 'a.png');
      ctl.ensureFails = true;
      await m.save();
      await pickLogo(m, 'b.png'); // the editor is still open
      m.close();
      await settle();
      expect(ctl.saved[0]?.logo).toBe('assets/a.png');
      expect(index.has(asset('a.png'))).toBe(true); // the saved kit refers to it
      expect(index.has(asset('b.png'))).toBe(false); // never saved
    });

    it('onSaved throws: the guard is released and the user is told', async () => {
      const { m, ctl } = setup();
      const states = watchButton(m);
      ctl.onSavedFails = true;
      await m.save();
      expect(m.saving).toBe(false);
      expect(states.at(-1)).toBe(false);
      expect(notices.some((n) => n.includes('refresh failed'))).toBe(true);
    });

    it('ensureDefaultKit fails: the list is still refreshed, because kit.md changed', async () => {
      const { m, ctl } = setup();
      ctl.ensureFails = true;
      ctl.onSavedFails = true; // the stub throws when called: its call shows as a notice
      await m.save();
      expect(notices.some((n) => n.includes('refresh failed'))).toBe(true);
    });

    it('a successful save keeps the guard: the editor closes and nothing saves again', async () => {
      const { m, ctl } = setup();
      await m.save();
      await m.save();
      expect(ctl.saved).toHaveLength(1);
      expect(m.saving).toBe(true);
    });
  });
});
