import { normalizePath, Notice, Plugin, Platform, TFolder } from 'obsidian';
import type { TFile } from 'obsidian';
import type { Editor } from 'obsidian';
import type { KitSummary } from '../ports/kit-store';
import { pickFileFromDisk } from '../platform/desktop-files';
import { insertContentBlock } from './blocks';
import { exportKitFlow, importKitFlow, importRhinoFlow } from './kit-sharing';
import { KitEditorModal } from './kit-editor-modal';
import { closeTrackedModals } from './modal-registry';
import { STAMPING_PAUSED_MESSAGE, stampingPaused } from './mobile';
import { NewPdfWatcher } from './new-pdf-watcher';
import { pickOne, promptText } from './pickers';
import { DEFAULT_SETTINGS } from './settings';
import type { BrandKitSettings } from './settings';
import { BrandKitSettingTab } from './settings-tab';
import { StampModal } from './stamp-modal';
import { VaultKitStore } from './vault-kit-store';
import { errorMessage, isPdf } from './vault-utils';

export default class BrandKitPlugin extends Plugin {
  override settings: BrandKitSettings = { ...DEFAULT_SETTINGS };
  store!: VaultKitStore;
  watcher!: NewPdfWatcher;

  override async onload(): Promise<void> {
    await this.loadSettings();
    this.store = new VaultKitStore(this.app, () => this.settings.kitsRoot);
    this.watcher = new NewPdfWatcher(this);
    this.watcher.start();

    this.addSettingTab(new BrandKitSettingTab(this.app, this));
    this.registerCommands();

    this.registerEvent(
      this.app.workspace.on('file-menu', (menu, file) => {
        if (!isPdf(this.app, file)) return;
        menu.addItem((item) =>
          item
            .setTitle('Stamp with brand kit…')
            .setIcon('stamp')
            .onClick(() => this.stampPdfFile(file)),
        );
      }),
    );
  }

  override onunload(): void {
    // Dialogs are not closed by Obsidian when a plugin is disabled.
    closeTrackedModals();
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<BrandKitSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
    const root = typeof this.settings.kitsRoot === 'string' ? this.settings.kitsRoot.trim() : '';
    this.settings.kitsRoot = root === '' ? DEFAULT_SETTINGS.kitsRoot : normalizePath(root);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  /**
   * Sync replaced data.json (TRD §6.7, every platform). The new values are used at once, and the next save writes
   * them, not the ones this device held before. A file that cannot be read leaves the current settings as they are.
   */
  override async onExternalSettingsChange(): Promise<void> {
    try {
      await this.loadSettings();
    } catch {
      // The settings in memory stay; the next change by the user saves them.
    }
  }

  // ---------------------------------------------------------------- commands

  private registerCommands(): void {
    const hasKits = () => this.store.listIdsSync().length > 0;

    this.addCommand({
      id: 'stamp-current-pdf',
      name: 'Stamp current PDF with brand kit…',
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!isPdf(this.app, file)) return false;
        if (!checking) this.stampPdfFile(file);
        return true;
      },
    });

    this.addCommand({
      id: 'stamp-pdf',
      name: 'Stamp a PDF…',
      callback: () => void this.stampPickedPdf(),
    });

    this.addCommand({
      id: 'stamp-pdf-from-disk',
      name: 'Stamp a PDF from disk…',
      checkCallback: (checking) => {
        if (!Platform.isDesktopApp) return false;
        if (!checking) void this.stampPdfFromDisk();
        return true;
      },
    });

    this.addCommand({
      id: 'stamp-latest-pdf',
      name: 'Stamp the latest PDF export…',
      checkCallback: (checking) => {
        const file = this.watcher.lastPdf;
        if (!file) return false;
        if (!checking) this.stampPdfFile(file);
        return true;
      },
    });

    this.addCommand({
      id: 'create-kit',
      name: 'Create brand kit',
      callback: () => void this.createKitFlow(),
    });

    this.addCommand({
      id: 'edit-kit',
      name: 'Edit brand kit…',
      checkCallback: (checking) => {
        if (!hasKits()) return false;
        if (!checking) void this.pickKit('Choose a kit to edit').then((kit) => kit && this.openKitEditor(kit.id));
        return true;
      },
    });

    this.addCommand({
      id: 'set-default-kit',
      name: 'Set default brand kit…',
      checkCallback: (checking) => {
        if (!hasKits()) return false;
        if (!checking) void this.setDefaultKitFlow();
        return true;
      },
    });

    this.addCommand({
      id: 'export-kit',
      name: 'Export brand kit to file…',
      checkCallback: (checking) => {
        if (!hasKits()) return false;
        if (!checking) void exportKitFlow(this);
        return true;
      },
    });

    this.addCommand({
      id: 'import-kit',
      name: 'Import brand kit from file…',
      callback: () => void importKitFlow(this),
    });

    this.addCommand({
      id: 'import-rhino-theme',
      name: 'Import Rhino PDF Export theme…',
      callback: () => void importRhinoFlow(this),
    });

    this.addCommand({
      id: 'insert-content-block',
      name: 'Insert content block…',
      editorCallback: (editor: Editor) => void insertContentBlock(this, editor),
    });
  }

  // ------------------------------------------------------------------- flows

  /** Every vault stamp entry goes through here. A version that pauses phones and tablets (F32, TRD §6.9) shows its notice and reads nothing. */
  stampPdfFile(file: TFile): void {
    if (stampingPaused()) {
      new Notice(STAMPING_PAUSED_MESSAGE);
      return;
    }
    new StampModal(this, { kind: 'vault', file }).open();
  }

  private async stampPickedPdf(): Promise<void> {
    if (stampingPaused()) {
      new Notice(STAMPING_PAUSED_MESSAGE); // before the picker: there is nothing to pick for
      return;
    }
    const pdfs = this.app.vault.getFiles().filter((f) => isPdf(this.app, f));
    const file = await pickOne(this.app, pdfs, (f) => f.path, 'Choose a PDF to stamp', 'No PDF files in the vault.');
    if (file) this.stampPdfFile(file);
  }

  private async stampPdfFromDisk(): Promise<void> {
    const picked = await pickFileFromDisk('.pdf,application/pdf');
    if (!picked) return;
    const folders = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder);
    const folder = await pickOne(
      this.app,
      folders,
      (f) => (f.isRoot() ? '/ (vault root)' : f.path),
      'Choose the vault folder for the stamped PDF',
    );
    if (!folder) return;
    new StampModal(this, {
      kind: 'disk',
      name: picked.name,
      bytes: picked.bytes,
      folder: folder.isRoot() ? '' : folder.path,
    }).open();
  }

  /** Asks for a name, creates the kit folder and opens the editor. */
  async createKitFlow(onChange?: () => void): Promise<void> {
    const name = await promptText(this.app, 'Create brand kit', 'Kit name', 'Create');
    if (!name) return;
    try {
      const id = await this.store.create(name);
      await this.ensureDefaultKit(id);
      onChange?.();
      this.openKitEditor(id, onChange);
    } catch (e) {
      new Notice(`Could not create the kit: ${errorMessage(e)}`);
    }
  }

  openKitEditor(id: string, onSaved?: () => void): void {
    new KitEditorModal(this, id, onSaved).open();
  }

  pickKit(placeholder: string): Promise<KitSummary | null> {
    return this.store
      .list()
      .then((kits) =>
        pickOne(
          this.app,
          kits,
          (k) => (k.id === this.settings.defaultKit ? `${k.name} (default)` : k.name),
          placeholder,
          'No kits',
        ),
      );
  }

  private async setDefaultKitFlow(): Promise<void> {
    const kit = await this.pickKit('Choose the default kit');
    if (!kit) return;
    this.settings.defaultKit = kit.id;
    await this.saveSettings();
    new Notice(`'${kit.name}' is now the default kit.`);
  }

  /** Makes a kit the default when there is no valid default and it is the only kit. */
  async ensureDefaultKit(id: string): Promise<void> {
    const ids = this.store.listIdsSync();
    if (!ids.includes(this.settings.defaultKit) && ids.length === 1 && ids[0] === id) {
      this.settings.defaultKit = id;
      await this.saveSettings();
    }
  }
}
