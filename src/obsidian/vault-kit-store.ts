import { getFrontMatterInfo, parseYaml, stringifyYaml, TFile, TFolder } from 'obsidian';
import type { App } from 'obsidian';
import { DEFAULT_KIT, NEWER_KIT_MESSAGE, parseKit, serializeKit } from '../core';
import type { Kit } from '../core';
import type { KitStore, KitSummary, LoadedKit } from '../ports/kit-store';
import {
  ensureFolder,
  errorMessage,
  isSafeRelativePath,
  joinPath,
  pathExists,
  sanitizeName,
  toArrayBuffer,
  trashOrThrow,
} from './vault-utils';

export const KIT_NOTE = 'kit.md';

const DEFAULT_BODY =
  'Brand notes for people: tone of voice, when to use this kit, who owns the logo.\n\n' +
  'Put reusable text snippets in the `blocks` folder and embed them in notes with `![[...]]`.\n' +
  'Logos and other files live in the `assets` folder.\n';

export interface KitFileData {
  /** Path relative to the kit folder. */
  path: string;
  data: Uint8Array;
}

/** KitStore over the vault: every kit is a subfolder of the root holding a `kit.md`. */
export class VaultKitStore implements KitStore {
  constructor(
    private readonly app: App,
    private readonly getRoot: () => string,
  ) {}

  get root(): string {
    return this.getRoot();
  }

  folderPath(id: string): string {
    return joinPath(this.root, id);
  }

  notePath(id: string): string {
    return joinPath(this.root, id, KIT_NOTE);
  }

  /** The kit's `kit.md` (matched case-insensitively, as some file systems are), or null. */
  kitFile(id: string): TFile | null {
    const folder = this.app.vault.getAbstractFileByPath(this.folderPath(id));
    if (!(folder instanceof TFolder)) return null;
    for (const child of folder.children) {
      if (child instanceof TFile && child.name.toLowerCase() === KIT_NOTE) return child;
    }
    return null;
  }

  /** Whether the kits root folder exists. */
  rootExists(): boolean {
    return this.app.vault.getAbstractFileByPath(this.root) instanceof TFolder;
  }

  /** Synchronous kit ids, from the vault tree (for command availability). */
  listIdsSync(): string[] {
    const root = this.app.vault.getAbstractFileByPath(this.root);
    if (!(root instanceof TFolder)) return [];
    const ids: string[] = [];
    for (const child of root.children) {
      if (child instanceof TFolder && this.kitFile(child.name)) ids.push(child.name);
    }
    return ids.sort((a, b) => a.localeCompare(b));
  }

  async list(): Promise<KitSummary[]> {
    const summaries: KitSummary[] = [];
    for (const id of this.listIdsSync()) {
      const file = this.kitFile(id);
      if (!file) continue;
      try {
        const raw = await this.app.vault.cachedRead(file);
        const { fm } = splitNote(raw);
        const result = parseKit(fm);
        const name = result.kit.name.trim() !== '' ? result.kit.name : id;
        const summary: KitSummary = { id, name, path: file.path };
        const first = result.errors[0];
        if (first) summary.error = `${first.key}: ${first.message}`;
        summaries.push(summary);
      } catch (e) {
        summaries.push({ id, name: id, path: file.path, error: errorMessage(e) });
      }
    }
    return summaries;
  }

  async load(id: string): Promise<LoadedKit> {
    const file = this.kitFile(id);
    if (!file) throw new Error(`Kit "${id}" was not found.`);
    const raw = await this.app.vault.read(file);
    const { fm, body } = splitNote(raw);
    const result = parseKit(fm);
    return { kit: result.kit, body, extra: result.extra, frontmatter: fm, errors: result.errors, readOnly: result.readOnly };
  }

  async save(id: string, kit: Kit, body?: string): Promise<void> {
    const file = this.kitFile(id);
    if (!file) throw new Error(`Kit "${id}" was not found.`);
    const out = serializeKit(kit);
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      // The editor disables Save for a kit of a newer schema; this keeps any other caller from writing
      // defaults over the values this version cannot read. The throw leaves the file as it is.
      if (parseKit(fm).readOnly) throw new Error(NEWER_KIT_MESSAGE);
      for (const key of Object.keys(out)) fm[key] = out[key];
    });
    if (body !== undefined) {
      await this.app.vault.process(file, (data) => {
        const info = getFrontMatterInfo(data);
        return data.slice(0, info.contentStart) + body;
      });
    }
  }

  async readAsset(id: string, path: string): Promise<Uint8Array> {
    if (!isSafeRelativePath(path)) throw new Error(`Unsafe asset path: ${path}`);
    const full = joinPath(this.folderPath(id), path);
    return new Uint8Array(await this.app.vault.adapter.readBinary(full));
  }

  async writeAsset(id: string, path: string, data: Uint8Array): Promise<void> {
    if (!isSafeRelativePath(path)) throw new Error(`Unsafe asset path: ${path}`);
    await this.writeFile(this.folderPath(id), path, data);
  }

  /**
   * Moves one file under `assets/` to the trash. True when it was trashed, false when there was no such file
   * (not an error). Never touches anything outside `assets/`.
   */
  async removeAsset(id: string, path: string): Promise<boolean> {
    if (!isSafeRelativePath(path) || !path.startsWith('assets/')) throw new Error(`Unsafe asset path: ${path}`);
    const file = this.app.vault.getAbstractFileByPath(joinPath(this.folderPath(id), path));
    if (!(file instanceof TFile)) return false;
    await trashOrThrow(this.app, file);
    return true;
  }

  /** Moves the kit folder to the trash. Throws when it could not be removed. */
  async remove(id: string): Promise<void> {
    const folder = this.app.vault.getAbstractFileByPath(this.folderPath(id));
    if (!(folder instanceof TFolder)) return;
    try {
      await trashOrThrow(this.app, folder);
    } catch {
      throw new Error(`The kit folder "${id}" could not be moved to the trash.`);
    }
  }

  /** Renames a kit folder (links are updated according to the user's settings). */
  async renameKit(fromId: string, toId: string): Promise<void> {
    const folder = this.app.vault.getAbstractFileByPath(this.folderPath(fromId));
    if (!(folder instanceof TFolder)) throw new Error(`Kit folder "${fromId}" was not found.`);
    await this.app.fileManager.renameFile(folder, this.folderPath(toId));
  }

  /** A folder-safe id for a kit name that is not taken yet ("Name", "Name 2", ...). */
  uniqueId(name: string): string {
    const base = sanitizeName(name) || 'Brand kit';
    let candidate = base;
    let n = 2;
    while (pathExists(this.app, this.folderPath(candidate))) {
      candidate = `${base} ${n}`;
      n++;
    }
    return candidate;
  }

  /**
   * Id of the existing kit with this name (case-insensitive), or null. A kit matches when its
   * display name (the `name` in `kit.md`) equals the name, else when its folder name does; the
   * two differ after a kit is renamed in the editor. A folder only counts as a kit when it
   * contains `kit.md`.
   */
  async existingKitId(name: string): Promise<string | null> {
    const display = name.trim().toLowerCase();
    const folder = sanitizeName(name).toLowerCase();
    if (display === '' && folder === '') return null;
    const kits = await this.list();
    const hit =
      kits.find((k) => k.name.toLowerCase() === display) ?? kits.find((k) => k.id.toLowerCase() === folder);
    return hit?.id ?? null;
  }

  /** True if a kit for this name already exists (see `existingKitId`). */
  async hasKitNamed(name: string): Promise<boolean> {
    return (await this.existingKitId(name)) !== null;
  }

  /** Creates a kit with defaults, an `assets` and a `blocks` folder. Returns the kit id. */
  async create(name: string): Promise<string> {
    const id = sanitizeName(name);
    if (id === '') throw new Error('Enter a name for the kit.');
    if (pathExists(this.app, this.folderPath(id))) throw new Error(`"${id}" already exists in the kits folder.`);
    const fm = serializeKit({ ...DEFAULT_KIT, name: name.trim() }, { tags: ['brand-kit'] });
    await this.install(id, fm, `# ${name.trim()}\n\n${DEFAULT_BODY}`, []);
    return id;
  }

  /**
   * Creates the kit folder with `assets/`, `blocks/`, the given files and, last, `kit.md`
   * (so a half-written folder is never listed as a kit). Throws if the folder already exists.
   * If anything fails, the partly written folder is moved to the trash again.
   */
  async install(
    id: string,
    frontmatter: Record<string, unknown>,
    body: string,
    files: KitFileData[],
  ): Promise<void> {
    const folder = this.folderPath(id);
    if (pathExists(this.app, folder)) throw new Error(`"${id}" already exists in the kits folder.`);
    try {
      await ensureFolder(this.app, folder);
      await ensureFolder(this.app, joinPath(folder, 'assets'));
      await ensureFolder(this.app, joinPath(folder, 'blocks'));
      for (const file of files) {
        if (!isSafeRelativePath(file.path) || file.path.toLowerCase() === KIT_NOTE) continue;
        await this.writeFile(folder, file.path, file.data);
      }
      await this.app.vault.create(joinPath(folder, KIT_NOTE), `---\n${stringifyYaml(frontmatter)}---\n\n${body}`);
    } catch (e) {
      const partial = this.app.vault.getAbstractFileByPath(folder);
      if (partial instanceof TFolder) await this.app.fileManager.trashFile(partial).catch(() => false);
      throw e;
    }
  }

  /** All files in a kit folder except `kit.md`. */
  listFiles(id: string): TFile[] {
    const prefix = `${this.folderPath(id)}/`;
    const note = this.kitFile(id);
    return this.app.vault
      .getFiles()
      .filter((f) => f.path.startsWith(prefix) && f !== note)
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /** Path of a kit file relative to its kit folder. */
  relativePath(id: string, file: TFile): string {
    return file.path.slice(this.folderPath(id).length + 1);
  }

  /** Copies a kit to a new folder named "<name> copy". Returns the new id. */
  async duplicate(id: string): Promise<string> {
    const loaded = await this.load(id);
    const newId = this.uniqueId(`${id} copy`);
    const files: KitFileData[] = [];
    for (const f of this.listFiles(id)) {
      files.push({
        path: this.relativePath(id, f),
        data: new Uint8Array(await this.app.vault.readBinary(f)),
      });
    }
    // A kit of a newer schema is copied as written: its parsed form has defaults in place of the values
    // this version does not know, and it would be written under the newer schema number. Only `name` changes.
    const fm = loaded.readOnly
      ? { ...loaded.frontmatter, name: newId }
      : serializeKit({ ...loaded.kit, name: newId }, loaded.extra);
    await this.install(newId, fm, loaded.body, files);
    return newId;
  }

  private async writeFile(folder: string, relPath: string, data: Uint8Array): Promise<void> {
    const full = joinPath(folder, relPath);
    const slash = full.lastIndexOf('/');
    if (slash > 0) await ensureFolder(this.app, full.slice(0, slash));
    const existing = this.app.vault.getAbstractFileByPath(full);
    if (existing instanceof TFile) {
      await this.app.vault.modifyBinary(existing, toArrayBuffer(data));
    } else {
      await this.app.vault.createBinary(full, toArrayBuffer(data));
    }
  }
}

/** Splits a note into parsed frontmatter and body. Invalid YAML throws. */
export function splitNote(raw: string): { fm: Record<string, unknown>; body: string } {
  const info = getFrontMatterInfo(raw);
  if (!info.exists) return { fm: {}, body: raw };
  const parsed: unknown = info.frontmatter.trim() === '' ? {} : parseYaml(info.frontmatter);
  const fm =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  return { fm, body: raw.slice(info.contentStart) };
}
