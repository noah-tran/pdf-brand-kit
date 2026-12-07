import { arrayBufferToBase64, base64ToArrayBuffer, Modal, normalizePath, Notice, Platform, Setting, TFile } from 'obsidian';
import {
  DEFAULT_KIT,
  KIT_SCHEMA_VERSION,
  buildKitPackage,
  filesFromPackage,
  importErrorMessage,
  isAllowedPackagePath,
  kitFilesNotPackaged,
  newerKitRefusal,
  parseKit,
  serializeKit,
  unpackKit,
} from '../core';
import type { KitFileBytes } from '../core';
import { importRhinoThemes } from '../importers/rhino-theme';
import { pickFileFromDisk } from '../platform/desktop-files';
import type { KitSummary } from '../ports/kit-store';
import type BrandKitPlugin from './main';
import { trackModal, untrackModal } from './modal-registry';
import { askChoice, pickOne } from './pickers';
import type { KitFileData } from './vault-kit-store';
import { errorMessage, pathExists, sanitizeName, toArrayBuffer, trashOrThrow, uniquePath } from './vault-utils';

const PACKAGE_EXT = '.brandkit.json';

// ------------------------------------------------------------------ sources

interface JsonSource {
  label: string;
  /** Vault-relative path (read with the adapter, so hidden files work). */
  path?: string;
  disk?: boolean;
}

/** Candidate JSON files in the vault: indexed files plus the root folder and extra folders (hidden ones included). */
async function vaultJsonCandidates(
  plugin: BrandKitPlugin,
  match: (path: string) => boolean,
  extraDirs: string[],
): Promise<string[]> {
  const app = plugin.app;
  const found = new Set<string>();
  for (const f of app.vault.getFiles()) if (match(f.path)) found.add(f.path);
  for (const dir of ['', ...extraDirs]) {
    try {
      const listing = await app.vault.adapter.list(dir);
      for (const p of listing.files) if (match(p)) found.add(p);
    } catch {
      // Folder does not exist or is not readable: skip it.
    }
  }
  return [...found].sort((a, b) => a.localeCompare(b));
}

/** Lets the user pick a JSON file from the vault or (desktop) from disk. Returns its text. */
async function pickJsonText(
  plugin: BrandKitPlugin,
  opts: { placeholder: string; match: (path: string) => boolean; extraDirs?: string[]; extraPaths?: string[] },
): Promise<{ name: string; text: string } | null> {
  const app = plugin.app;
  const paths = await vaultJsonCandidates(plugin, opts.match, opts.extraDirs ?? []);
  for (const p of opts.extraPaths ?? []) {
    if (!paths.includes(p) && (await app.vault.adapter.exists(p))) paths.unshift(p);
  }
  const items: JsonSource[] = paths.map((p) => ({ label: p, path: p }));
  if (Platform.isDesktopApp) items.push({ label: 'Choose a file from disk…', disk: true });
  if (items.length === 0) {
    new Notice('No matching file found in the vault.');
    return null;
  }
  const choice = await pickOne(app, items, (i) => i.label, opts.placeholder);
  if (!choice) return null;
  try {
    if (choice.disk) {
      const file = await pickFileFromDisk('.json,application/json');
      if (!file) return null;
      return { name: file.name, text: new TextDecoder('utf-8').decode(file.bytes) };
    }
    const path = choice.path as string;
    return { name: path, text: await app.vault.adapter.read(path) };
  } catch (e) {
    new Notice(`Could not read the file: ${errorMessage(e)}`);
    return null;
  }
}

// ------------------------------------------------------------------- export

/** Export a kit to `<kit>.brandkit.json` in the vault root (F8). */
export async function exportKitFlow(plugin: BrandKitPlugin, kitId?: string): Promise<void> {
  const app = plugin.app;
  let kit: KitSummary | null | undefined;
  const kits = await plugin.store.list();
  if (kitId) kit = kits.find((k) => k.id === kitId);
  else kit = await pickOne(app, kits, (k) => k.name, 'Choose a kit to export', 'No kits');
  if (!kit) return;

  try {
    const loaded = await plugin.store.load(kit.id);
    const entries: KitFileBytes[] = [];
    for (const f of plugin.store.listFiles(kit.id)) {
      const rel = plugin.store.relativePath(kit.id, f);
      if (isAllowedPackagePath(rel)) entries.push({ path: rel, data: new Uint8Array(await app.vault.readBinary(f)) });
    }
    // A kit of a newer schema is packed as written (its own schema number included): its parsed form has
    // defaults in place of the values this version does not know. A newer plugin can import it again.
    const frontmatter = loaded.readOnly ? loaded.frontmatter : serializeKit(loaded.kit, loaded.extra);
    // The package is checked as the importer checks it, so nothing is written that cannot be imported again.
    const built = buildKitPackage(
      loaded.kit,
      frontmatter,
      loaded.body,
      entries,
      (data) => arrayBufferToBase64(toArrayBuffer(data)),
    );
    if (built.json === null) {
      new Notice(built.error ?? 'Could not export the kit.');
      return;
    }
    const base = sanitizeName(loaded.kit.name) || kit.id;
    const path = await uniquePath(app, '', base, PACKAGE_EXT);
    await app.vault.create(path, built.json);
    const count = built.packaged.length;
    let message = `Exported '${loaded.kit.name}' → ${path} (${count} file${count === 1 ? '' : 's'}).`;
    const { outside, missing } = built.leftOut;
    // A logo, watermark image or letterhead outside assets/ is left out, so the imported kit would not find it.
    if (outside.length > 0) {
      message += ` Not included, because ${outside.length === 1 ? 'it is' : 'they are'} not in the assets folder: ${outside.join(', ')}.`;
    }
    if (missing.length > 0) message += ` Not found in the kit folder, so not included: ${missing.join(', ')}.`;
    new Notice(message, outside.length + missing.length > 0 ? 10000 : undefined);
  } catch (e) {
    new Notice(`Could not export the kit: ${errorMessage(e)}`);
  }
}

// ------------------------------------------------------------------- import

/**
 * Installs a kit into a temporary folder first, then trashes the existing kit and renames the
 * temporary folder into its place, so a failed import never loses the old kit.
 */
async function replaceKit(
  plugin: BrandKitPlugin,
  oldId: string,
  newId: string,
  fm: Record<string, unknown>,
  body: string,
  files: KitFileData[],
): Promise<void> {
  const store = plugin.store;
  const tempId = store.uniqueId(`${newId} import`);
  await store.install(tempId, fm, body, files);
  try {
    await store.remove(oldId);
  } catch (e) {
    const temp = plugin.app.vault.getAbstractFileByPath(store.folderPath(tempId));
    if (temp) {
      try {
        await trashOrThrow(plugin.app, temp);
      } catch (cleanupError) {
        throw new Error(
          `${errorMessage(e)} The temporary import folder "${store.folderPath(tempId)}" could not be removed (${errorMessage(cleanupError)}); delete it manually.`,
          { cause: cleanupError },
        );
      }
    }
    throw e;
  }
  try {
    await store.renameKit(tempId, newId);
  } catch (e) {
    throw new Error(
      `The old kit was moved to the trash, but the imported kit could not be renamed and is in the folder "${tempId}". ${errorMessage(e)}`,
      { cause: e },
    );
  }
}

/** Import a `.brandkit.json` from the vault or disk (F8). */
export async function importKitFlow(plugin: BrandKitPlugin): Promise<void> {
  const app = plugin.app;
  const source = await pickJsonText(plugin, {
    placeholder: 'Choose a .brandkit.json file',
    match: (p) => p.toLowerCase().endsWith(PACKAGE_EXT),
  });
  if (!source) return;

  const progress = new Notice('Importing…', 0);
  try {
    const { pkg, error } = unpackKit(source.text);
    if (!pkg || error) {
      new Notice(importErrorMessage(error));
      return;
    }
    // A kit of a newer schema is refused whole: reading it here would write defaults over its newer values.
    const refusal = newerKitRefusal(pkg);
    if (refusal !== null) {
      new Notice(refusal);
      return;
    }
    const parsed = parseKit(pkg.kit);
    let name = parsed.kit.name.trim() === '' ? DEFAULT_KIT.name : parsed.kit.name.trim();
    let id = sanitizeName(name);
    if (id === '') {
      id = 'Imported kit';
      name = id;
    }

    let replaceId: string | null = null;
    const existing = await plugin.store.existingKitId(name);
    if (existing !== null) {
      const choice = await askChoice<'replace' | 'both' | 'cancel'>(
        app,
        'Kit already exists',
        `A kit named '${name}' already exists in your vault. Replace it with the incoming kit, or keep both?`,
        [
          { label: 'Cancel', value: 'cancel' },
          { label: 'Keep both', value: 'both' },
          { label: 'Replace', value: 'replace', warning: true },
        ],
        'cancel',
      );
      if (choice === 'cancel') return;
      if (choice === 'replace') {
        replaceId = existing;
      } else {
        let n = 2;
        while (
          (await plugin.store.hasKitNamed(`${name} (${n})`)) ||
          pathExists(app, plugin.store.folderPath(sanitizeName(`${name} (${n})`)))
        ) {
          n++;
        }
        name = `${name} (${n})`;
        id = sanitizeName(name);
      }
    }

    const { files, skipped }: { files: KitFileData[]; skipped: number } = filesFromPackage(
      pkg.files,
      (base64) => new Uint8Array(base64ToArrayBuffer(base64)),
    );
    const fm = serializeKit({ ...parsed.kit, name }, parsed.extra);
    // A replaced kit keeps its folder (and so its id), so a default kit or a `brand` reference to it stays valid.
    if (replaceId !== null) await replaceKit(plugin, replaceId, replaceId, fm, pkg.body, files);
    else await plugin.store.install(id, fm, pkg.body, files);
    await plugin.ensureDefaultKit(replaceId ?? id);

    const names = files.map((f) => f.path);
    const listed = names.slice(0, 5).join(', ') + (names.length > 5 ? `, …and ${names.length - 5} more` : '');
    let message =
      `Imported kit '${name}'` +
      (names.length > 0 ? ` with ${names.length} file${names.length === 1 ? '' : 's'}: ${listed}.` : '.');
    if (skipped > 0) {
      message += ` Skipped ${skipped} file${skipped === 1 ? '' : 's'} outside the assets and blocks folders.`;
    }
    // A kit that names a file the package does not carry would stamp without it (a note says so at stamp time).
    const missing = kitFilesNotPackaged(parsed.kit, names);
    if (missing.length > 0) message += ` The package does not contain: ${missing.join(', ')}.`;
    new Notice(message, 10000);
  } catch (e) {
    new Notice(`Could not import the kit: ${errorMessage(e)}`);
  } finally {
    progress.hide();
  }
}

// -------------------------------------------------------------------- Rhino

class ThemeSelectModal extends Modal {
  private readonly selected: boolean[];
  private done = false;

  constructor(
    plugin: BrandKitPlugin,
    private readonly names: string[],
    private readonly onDone: (indexes: number[] | null) => void,
  ) {
    super(plugin.app);
    trackModal(this);
    this.selected = names.map(() => true);
  }

  override onOpen(): void {
    this.setTitle('Choose themes to import');
    this.names.forEach((name, i) => {
      new Setting(this.contentEl).setName(name).addToggle((t) =>
        t.setValue(true).onChange((v) => {
          this.selected[i] = v;
        }),
      );
    });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) =>
        b
          .setButtonText('Import')
          .setCta()
          .onClick(() => {
            this.done = true;
            this.close();
            this.onDone(this.selected.flatMap((on, i) => (on ? [i] : [])));
          }),
      );
  }

  override onClose(): void {
    untrackModal(this);
    this.contentEl.empty();
    if (!this.done) this.onDone(null);
  }
}

/**
 * Finds the logo a Rhino theme points to (a vault-relative path, possibly with a leading slash).
 * Returns the file to copy into the kit's assets folder, or a note for the import summary.
 */
async function resolveRhinoLogo(
  plugin: BrandKitPlugin,
  logoSource: string | undefined,
): Promise<{ files: KitFileData[]; note: string | null }> {
  if (logoSource === undefined) return { files: [], note: null };
  const app = plugin.app;
  const file = app.vault.getAbstractFileByPath(normalizePath(logoSource.replace(/^\/+/, '')));
  if (!(file instanceof TFile)) return { files: [], note: 'logoPath (not found)' };
  if (!['png', 'jpg', 'jpeg'].includes(file.extension.toLowerCase())) {
    return { files: [], note: 'logoPath (not found as a PNG or JPG file)' };
  }
  const data = new Uint8Array(await app.vault.readBinary(file));
  return { files: [{ path: `assets/${file.name}`, data }], note: null };
}

/** Import themes from a Rhino PDF Export theme file as kits (F9). Reads the file format only. */
export async function importRhinoFlow(plugin: BrandKitPlugin): Promise<void> {
  const app = plugin.app;
  const rhinoPath = `${app.vault.configDir}/rhino-pdf-themes.json`;
  const source = await pickJsonText(plugin, {
    placeholder: 'Choose a theme file',
    match: (p) => p.toLowerCase().endsWith('.json') && !p.toLowerCase().endsWith(PACKAGE_EXT),
    extraPaths: [rhinoPath],
  });
  if (!source) return;

  let json: unknown;
  try {
    json = JSON.parse(source.text);
  } catch {
    new Notice('This file is not valid JSON.');
    return;
  }
  const result = importRhinoThemes(json);
  if (result.error) {
    new Notice(result.error);
    return;
  }
  if (result.kits.length === 0) {
    new Notice('No themes found in this file.');
    return;
  }

  let indexes = result.kits.map((_, i) => i);
  if (result.kits.length > 1) {
    const chosen = await new Promise<number[] | null>((resolve) => {
      new ThemeSelectModal(plugin, result.kits.map((k) => k.name), resolve).open();
    });
    if (!chosen || chosen.length === 0) return;
    indexes = chosen;
  }

  const imported: string[] = [];
  const unmapped = new Set<string>();
  try {
    for (const i of indexes) {
      const theme = result.kits[i];
      if (!theme) continue;
      const logo = await resolveRhinoLogo(plugin, theme.logoSource);
      if (logo.note) unmapped.add(logo.note);
      const parsed = parseKit({
        ...theme.kit,
        name: theme.name,
        logo: logo.files[0]?.path ?? '',
        'brand-kit-schema': KIT_SCHEMA_VERSION,
      });
      const id = plugin.store.uniqueId(theme.name);
      const name = id;
      const fm = serializeKit({ ...parsed.kit, name }, { tags: ['brand-kit'] });
      await plugin.store.install(id, fm, `# ${name}\n\nImported from a Rhino PDF Export theme.\n`, logo.files);
      await plugin.ensureDefaultKit(id);
      imported.push(name);
      for (const u of theme.unmapped) unmapped.add(u);
    }
  } catch (e) {
    new Notice(`Could not import the themes: ${errorMessage(e)}`);
    return;
  }
  let message = `Imported ${imported.length} kit${imported.length === 1 ? '' : 's'}: ${imported.join(', ')}.`;
  if (unmapped.size > 0) message += ` Not imported: ${[...unmapped].join(', ')}.`;
  new Notice(message, 15000);
}
