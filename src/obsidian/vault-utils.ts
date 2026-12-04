import { moment, normalizePath, TFile, TFolder } from 'obsidian';
import type { App, TAbstractFile } from 'obsidian';

/** Copies a Uint8Array into a standalone ArrayBuffer. */
export function toArrayBuffer(data: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  return copy.buffer;
}

/**
 * Moves a file or folder to the trash the way the user configured it (Obsidian trash, system trash
 * or permanent). Throws when it is still there afterwards: before Obsidian 1.15.1 `trashFile`
 * resolves to nothing on failure, from 1.15.1 it resolves to false.
 */
export async function trashOrThrow(app: App, item: TAbstractFile): Promise<void> {
  const path = item.path;
  const result: unknown = await app.fileManager.trashFile(item);
  const failed = result === false || (typeof result !== 'boolean' && (await app.vault.adapter.exists(path)));
  if (failed) throw new Error(`"${path}" could not be moved to the trash.`);
}

export function joinPath(...parts: string[]): string {
  return normalizePath(parts.filter((p) => p !== '').join('/'));
}

export function parentPath(path: string): string {
  const i = path.lastIndexOf('/');
  return i < 0 ? '' : path.slice(0, i);
}

export function baseNameOf(fileName: string): string {
  const i = fileName.lastIndexOf('.');
  return i > 0 ? fileName.slice(0, i) : fileName;
}

/** Removes characters that are not allowed in file or folder names. */
export function sanitizeName(name: string): string {
  return name
    .replace(/[\\/:*?"<>|#^[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '');
}

/** True if a relative path is safe to resolve inside a kit folder. */
export function isSafeRelativePath(path: string): boolean {
  if (path === '' || path.startsWith('/') || path.startsWith('\\') || /^[a-zA-Z]:/.test(path)) return false;
  return !path.split(/[\\/]/).some((seg) => seg === '..');
}

/** Creates a folder and all missing parents. */
export async function ensureFolder(app: App, path: string): Promise<void> {
  const clean = normalizePath(path);
  if (clean === '' || clean === '/') return;
  let current = '';
  for (const seg of clean.split('/')) {
    current = current === '' ? seg : `${current}/${seg}`;
    const existing = app.vault.getAbstractFileByPath(current);
    if (existing) {
      if (existing instanceof TFile) throw new Error(`"${current}" is a file, not a folder.`);
      continue;
    }
    try {
      await app.vault.createFolder(current);
    } catch (e) {
      // A parallel create can win the race; accept it if the folder now exists.
      if (!(app.vault.getAbstractFileByPath(current) instanceof TFolder)) throw e;
    }
  }
}

export function pathExists(app: App, path: string): boolean {
  return app.vault.getAbstractFileByPath(normalizePath(path)) !== null;
}

/**
 * True if a file or folder exists at the path. Asks the file system adapter as
 * well as the vault index, so case-insensitive collisions (Windows, macOS) and
 * files the index has not picked up yet are found too.
 */
export async function fileExists(app: App, path: string): Promise<boolean> {
  const clean = normalizePath(path);
  return pathExists(app, clean) || (await app.vault.adapter.exists(clean));
}

/** Returns `<folder>/<base><ext>`, or with " 2", " 3"... appended to the base until unused. */
export async function uniquePath(app: App, folder: string, base: string, ext: string): Promise<string> {
  let n = 1;
  for (;;) {
    const name = n === 1 ? `${base}${ext}` : `${base} ${n}${ext}`;
    const path = joinPath(folder, name);
    if (!(await fileExists(app, path))) return path;
    n++;
  }
}

/**
 * True only for a file the vault itself tracks. Since Obsidian 1.14.4 external files (TExternalFile)
 * also extend TFile, but they live outside the vault and must never be written to.
 */
export function isVaultFile(app: App, file: TAbstractFile | null | undefined): file is TFile {
  return file instanceof TFile && app.vault.getAbstractFileByPath(file.path) === file;
}

export function isPdf(app: App, file: TAbstractFile | null | undefined): file is TFile {
  return isVaultFile(app, file) && file.extension.toLowerCase() === 'pdf';
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Formats the current time with a moment.js format string (as used by Obsidian). */
export function formatNow(format: string): string {
  const create = moment as unknown as () => { format(f: string): string };
  return create().format(format);
}
