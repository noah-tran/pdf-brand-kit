import { debounce, normalizePath, Notice, PluginSettingTab, Setting, TFile } from 'obsidian';
import type { App } from 'obsidian';
import type BrandKitPlugin from './main';
import { exportKitFlow, importKitFlow, importRhinoFlow } from './kit-sharing';
import { confirm } from './pickers';
import { DEFAULT_SETTINGS } from './settings';
import { ensureFolder, errorMessage } from './vault-utils';

export class BrandKitSettingTab extends PluginSettingTab {
  private kitsEl!: HTMLElement;
  private renderToken = 0;
  private readonly refreshKits = debounce(() => void this.renderKits(), 400, true);

  constructor(
    app: App,
    private readonly plugin: BrandKitPlugin,
  ) {
    super(app, plugin);
  }

  override display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl)
      .setName('Kits root folder')
      .setDesc('Vault folder that holds one subfolder per brand kit.')
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.kitsRoot)
          .setValue(this.plugin.settings.kitsRoot)
          .onChange(async (value) => {
            const cleaned = value.trim() === '' ? DEFAULT_SETTINGS.kitsRoot : normalizePath(value.trim());
            this.plugin.settings.kitsRoot = cleaned;
            await this.plugin.saveSettings();
            this.refreshKits();
          }),
      );

    this.kitsEl = containerEl.createDiv();
    void this.renderKits();

    new Setting(containerEl)
      .setName('New kit')
      .addButton((b) => b.setButtonText('Create kit').onClick(() => void this.plugin.createKitFlow(() => this.display())))
      .addButton((b) => b.setButtonText('Import kit…').onClick(() => void importKitFlow(this.plugin).then(() => this.display())))
      .addButton((b) =>
        b.setButtonText('Import Rhino theme…').onClick(() => void importRhinoFlow(this.plugin).then(() => this.display())),
      );

    new Setting(containerEl).setName('Behavior').setHeading();

    new Setting(containerEl)
      .setName('Output name suffix')
      .setDesc('Added to the file name of a stamped PDF, for example "report (branded).pdf".')
      .addText((t) =>
        t
          .setPlaceholder(DEFAULT_SETTINGS.outputSuffix)
          .setValue(this.plugin.settings.outputSuffix)
          .onChange(async (value) => {
            this.plugin.settings.outputSuffix = value;
            await this.plugin.saveSettings();
          }),
      );

    new Setting(containerEl)
      .setName('Offer to stamp new PDFs')
      .setDesc('When a PDF is created in the vault, show a notice that offers to stamp it.')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.offerToStampNewPdfs).onChange(async (value) => {
          this.plugin.settings.offerToStampNewPdfs = value;
          await this.plugin.saveSettings();
        }),
      );

    new Setting(containerEl)
      .setName('Allow overwriting the original')
      .setDesc('Adds an "Overwrite original" switch to the stamp dialog. The original PDF is replaced and cannot be restored by this plugin.')
      .addToggle((t) =>
        t.setValue(this.plugin.settings.allowOverwrite).onChange(async (value) => {
          this.plugin.settings.allowOverwrite = value;
          await this.plugin.saveSettings();
        }),
      );
  }

  private async renderKits(): Promise<void> {
    const token = ++this.renderToken;
    const store = this.plugin.store;
    const kits = await store.list();
    if (token !== this.renderToken) return;
    const el = this.kitsEl;
    el.empty();

    if (!store.rootExists()) {
      new Setting(el)
        .setName('Kits root folder not found')
        .setDesc(`Folder not found: ${store.root}. Create it?`)
        .addButton((b) =>
          b.setButtonText('Create folder').onClick(async () => {
            try {
              await ensureFolder(this.app, store.root);
              await this.renderKits();
            } catch (e) {
              new Notice(`Could not create the folder: ${errorMessage(e)}`);
            }
          }),
        );
      return;
    }

    if (kits.length === 0) {
      new Setting(el)
        .setName('No brand kits yet.')
        .addButton((b) =>
          b
            .setButtonText('Create your first kit')
            .setCta()
            .onClick(() => void this.plugin.createKitFlow(() => this.display())),
        );
      return;
    }

    new Setting(el)
      .setName('Default kit')
      .setDesc('Used when a PDF has no note with a "brand" property.')
      .addDropdown((dd) => {
        dd.addOption('', 'None');
        for (const k of kits) dd.addOption(k.id, k.name);
        dd.setValue(kits.some((k) => k.id === this.plugin.settings.defaultKit) ? this.plugin.settings.defaultKit : '');
        dd.onChange(async (value) => {
          this.plugin.settings.defaultKit = value;
          await this.plugin.saveSettings();
        });
      });

    new Setting(el).setName('Brand kits').setHeading();
    for (const kit of kits) {
      const row = new Setting(el).setName(kit.name);
      if (kit.error) {
        row.setDesc(`This kit has a problem: ${kit.error}`);
        row.descEl.addClass('pdf-brand-kit-error');
        row.addButton((b) =>
          b.setButtonText('Open file').onClick(() => {
            const file = this.app.vault.getAbstractFileByPath(kit.path);
            if (file instanceof TFile) void this.app.workspace.getLeaf('tab').openFile(file);
          }),
        );
      } else if (kit.id !== kit.name) {
        row.setDesc(`Folder: ${kit.id}`);
      }
      row.addExtraButton((b) =>
        b
          .setIcon('pencil')
          .setTooltip('Edit')
          .onClick(() => this.plugin.openKitEditor(kit.id, () => void this.renderKits())),
      );
      row.addExtraButton((b) =>
        b
          .setIcon('copy')
          .setTooltip('Duplicate')
          .onClick(async () => {
            try {
              const newId = await store.duplicate(kit.id);
              new Notice(`Kit duplicated as '${newId}'.`);
              await this.renderKits();
            } catch (e) {
              new Notice(`Could not duplicate the kit: ${errorMessage(e)}`);
            }
          }),
      );
      row.addExtraButton((b) =>
        b
          .setIcon('download')
          .setTooltip('Export')
          .onClick(() => void exportKitFlow(this.plugin, kit.id)),
      );
      row.addExtraButton((b) =>
        b
          .setIcon('trash')
          .setTooltip('Delete')
          .onClick(async () => {
            const ok = await confirm(
              this.app,
              'Delete brand kit',
              `Move the kit '${kit.name}' and its folder to the trash?`,
              'Delete',
              true,
            );
            if (!ok) return;
            try {
              await store.remove(kit.id);
              if (this.plugin.settings.defaultKit === kit.id) {
                this.plugin.settings.defaultKit = '';
                await this.plugin.saveSettings();
              }
              await this.renderKits();
            } catch (e) {
              new Notice(`Could not delete the kit: ${errorMessage(e)}`);
            }
          }),
      );
    }
  }
}
