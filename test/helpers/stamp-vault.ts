// An in-memory vault with just what the kit store, the stamp service and the stamp dialog use, for tests that
// open the real `StampModal` or call the real `prepareStamp` / `quickStamp` with the fake `obsidian` of
// `obsidian-dom.ts`. A test file must `vi.mock('obsidian', ...)` before it imports this helper.
import * as obsidian from 'obsidian';
import type { App, TFile } from 'obsidian';
import { vi } from 'vitest';
import { DEFAULT_KIT, serializeKit } from '../../src/core';
import type { Kit } from '../../src/core';
import type BrandKitPlugin from '../../src/obsidian/main';
import { VaultKitStore } from '../../src/obsidian/vault-kit-store';
import { A4, makePdf } from './fixtures';

const enc = new TextEncoder();
const dec = new TextDecoder();

/** An in-memory vault with just what the kit store, the stamp service and the stamp dialog use. */
export function makeVault() {
  const files = new Map<string, TFile>();
  const data = new Map<string, Uint8Array>();
  const folders = new Map<string, { path: string; children: unknown[] }>();
  const writes: string[] = [];
  /** Paths that `vault.readBinary` was asked for (a PDF that is refused before it is read never shows up here). */
  const reads: string[] = [];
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
      readBinary: (f: TFile) => {
        reads.push(f.path);
        return Promise.resolve(toBuffer(bytesOf(f)));
      },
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
  /** `Docs/sample.pdf`: two A4 pages, or the bytes given. */
  const addPdf = async (bytes?: Uint8Array): Promise<TFile> =>
    put('Docs/sample.pdf', bytes ?? (await makePdf([{ size: A4 }, { size: A4 }])));
  return { app, store, plugin, stampPdfFile, openKitEditor, files, data, put, writes, reads, unreadable, addKit, addPdf };
}
export type Vault = ReturnType<typeof makeVault>;

/**
 * The same PDF made `size` bytes long: a comment line after `%%EOF`, which a reader skips and which moves no
 * offset. For a test that needs a PDF over a size limit without a real one.
 */
export function padPdf(pdf: Uint8Array, size: number): Uint8Array {
  if (pdf.length >= size) return pdf;
  const out = new Uint8Array(size);
  out.set(pdf);
  out.fill(0x20, pdf.length); // spaces
  out[pdf.length] = 0x0a;
  out[pdf.length + 1] = 0x25; // a comment: "%" up to the end of the line
  out[size - 1] = 0x0a;
  return out;
}
