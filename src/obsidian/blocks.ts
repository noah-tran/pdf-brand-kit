import { Notice, TFile } from 'obsidian';
import type { Editor } from 'obsidian';
import type BrandKitPlugin from './main';
import { pickOne, promptText } from './pickers';
import { ensureFolder, errorMessage, fileExists, joinPath, sanitizeName } from './vault-utils';

type BlockItem = { kind: 'block'; file: TFile; label: string } | { kind: 'new'; label: string };

/** Markdown files in `<kitsRoot>/<kit>/blocks/`. */
export function listBlocks(plugin: BrandKitPlugin): TFile[] {
  const root = plugin.store.root;
  const prefix = root === '' ? '' : `${root}/`;
  return plugin.app.vault
    .getMarkdownFiles()
    .filter((f) => {
      if (!f.path.startsWith(prefix)) return false;
      const rel = f.path.slice(prefix.length).split('/');
      return rel.length >= 3 && rel[1] === 'blocks';
    })
    .sort((a, b) => a.path.localeCompare(b.path));
}

function embedFor(file: TFile): string {
  return `![[${file.path.replace(/\.md$/i, '')}]]`;
}

/** "Insert content block…" (F7): pick a block and embed it at the cursor. */
export async function insertContentBlock(plugin: BrandKitPlugin, editor: Editor): Promise<void> {
  const root = plugin.store.root;
  const prefix = root === '' ? '' : `${root}/`;
  const items: BlockItem[] = listBlocks(plugin).map((file) => {
    const rel = file.path.slice(prefix.length).split('/');
    return { kind: 'block', file, label: `${rel[0] ?? ''} / ${file.basename}` };
  });
  items.push({ kind: 'new', label: 'New block…' });

  const choice = await pickOne(plugin.app, items, (i) => i.label, 'Choose a content block');
  if (!choice) return;
  if (choice.kind === 'block') {
    editor.replaceSelection(embedFor(choice.file));
    return;
  }

  const created = await createBlock(plugin);
  if (created) editor.replaceSelection(embedFor(created));
}

/** Creates an empty block in the default kit (or the first kit). */
async function createBlock(plugin: BrandKitPlugin): Promise<TFile | null> {
  const app = plugin.app;
  const kits = await plugin.store.list();
  if (kits.length === 0) {
    new Notice('Create a brand kit first. Blocks live inside a kit.');
    return null;
  }
  const kit = kits.find((k) => k.id === plugin.settings.defaultKit) ?? kits[0];
  if (!kit) return null;
  const name = await promptText(app, 'New content block', `Block name (saved in '${kit.name}')`, 'Create');
  if (!name) return null;
  const base = sanitizeName(name);
  if (base === '') {
    new Notice('That name is not valid for a file.');
    return null;
  }
  const folder = joinPath(plugin.store.folderPath(kit.id), 'blocks');
  const path = joinPath(folder, `${base}.md`);
  if (await fileExists(app, path)) {
    new Notice(`A block named '${base}' already exists in '${kit.name}'.`);
    return null;
  }
  try {
    await ensureFolder(app, folder);
    const file = await app.vault.create(path, 'Write the reusable content here.\n');
    new Notice(`Block created: ${path}`);
    return file;
  } catch (e) {
    new Notice(`Could not create the block: ${errorMessage(e)}`);
    return null;
  }
}
