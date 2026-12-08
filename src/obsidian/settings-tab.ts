import { debounce, normalizePath, Notice, Platform, PluginSettingTab, Setting, TFile } from 'obsidian';
import type { App, SettingDefinition, SettingDefinitionItem } from 'obsidian';
import type BrandKitPlugin from './main';
import { exportKitFlow, importKitFlow, importRhinoFlow } from './kit-sharing';
import { confirm } from './pickers';
import { DEFAULT_SETTINGS } from './settings';
import { ensureFolder, errorMessage } from './vault-utils';

/** The row of "Offer to stamp new PDFs" on a phone or tablet (APP-FLOW §2.7, D38). */
const OFFER_ROW_MOBILE_DESC =
  'When a PDF is created in the vault, show a notice that offers to stamp it. Computer only: on phones and tablets it has no effect and cannot be changed here.';

/** The row of "Allow overwriting the original" on a phone or tablet (APP-FLOW §2.7, D41). */
const OVERWRITE_ROW_MOBILE_DESC =
  'Adds an "Overwrite original" switch to the stamp dialog. Computer only: on phones and tablets the stamp always writes a new file, so this setting has no effect and cannot be changed here.';

/** Where the kits section draws its rows: hosted inside the declarative list. */
interface KitRows {
  /** Removes everything drawn so far. */
  reset(): void;
  /** Returns an empty setting row placed after the previous one. */
  next(): Setting;
}

export class BrandKitSettingTab extends PluginSettingTab {
  /** Set while the kits section is on screen. */
  private hostedRows: KitRows | null = null;
  private renderToken = 0;
  private readonly refreshKits = debounce(() => void this.renderKits(), 400, true);

  constructor(
    app: App,
    private readonly plugin: BrandKitPlugin,
  ) {
    super(app, plugin);
  }

  /**
   * Declarative settings (Obsidian 1.13 and later), searchable in Settings. Obsidian renders the tab
   * from these definitions and does not call display(), so the tab does not implement it.
   */
  override getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        name: 'Kits root folder',
        desc: 'Vault folder that holds one subfolder per brand kit.',
        control: { type: 'text', key: 'kitsRoot', placeholder: DEFAULT_SETTINGS.kitsRoot },
      },
      {
        name: 'Brand kits',
        aliases: ['Default kit', 'Kits root folder not found', 'Create folder', 'Edit kit', 'Duplicate kit', 'Export kit', 'Delete kit'],
        render: (setting) => this.renderKitsSection(setting),
      },
      {
        name: 'New kit',
        aliases: ['Create kit', 'Import kit', 'Import Rhino theme'],
        render: (setting) => {
          this.addNewKitButtons(setting.setName('New kit'), () => void this.renderKits());
        },
      },
      {
        type: 'group',
        heading: 'Behavior',
        items: [
          {
            name: 'Output name suffix',
            desc: 'Added to the file name of a stamped PDF, for example "report (branded).pdf".',
            control: { type: 'text', key: 'outputSuffix', placeholder: DEFAULT_SETTINGS.outputSuffix },
          },
          // The two computer-only rows. On a phone or tablet they show the synced value, disabled, with a note: the
          // declarative `control` has no disabled state, so there they are `render` rows (TRD §6.7).
          Platform.isMobileApp
            ? this.disabledToggleRow('Offer to stamp new PDFs', OFFER_ROW_MOBILE_DESC, 'offerToStampNewPdfs')
            : {
                name: 'Offer to stamp new PDFs',
                desc: 'When a PDF is created in the vault, show a notice that offers to stamp it.',
                control: { type: 'toggle', key: 'offerToStampNewPdfs' },
              },
          Platform.isMobileApp
            ? this.disabledToggleRow('Allow overwriting the original', OVERWRITE_ROW_MOBILE_DESC, 'allowOverwrite')
            : {
                name: 'Allow overwriting the original',
                desc: 'Adds an "Overwrite original" switch to the stamp dialog. The original PDF is replaced and cannot be restored by this plugin.',
                control: { type: 'toggle', key: 'allowOverwrite' },
              },
        ],
      },
    ];
  }

  /** A row that shows the synced value of a computer-only switch as a disabled toggle (a phone or tablet). It writes nothing. */
  private disabledToggleRow(name: string, desc: string, key: 'offerToStampNewPdfs' | 'allowOverwrite'): SettingDefinition {
    return {
      name,
      desc,
      render: (setting) => {
        setting
          .setName(name)
          .setDesc(desc)
          .addToggle((t) => t.setValue(this.plugin.settings[key] === true).setDisabled(true));
      },
    };
  }

  /** Values are read from `plugin.settings` (the default); writes go through here to refresh the kits list when the root folder changes. */
  override async setControlValue(key: string, value: unknown): Promise<void> {
    const settings = this.plugin.settings;
    switch (key) {
      case 'kitsRoot': {
        const typed = typeof value === 'string' ? value.trim() : '';
        settings.kitsRoot = typed === '' ? DEFAULT_SETTINGS.kitsRoot : normalizePath(typed);
        await this.plugin.saveSettings();
        this.refreshKits();
        break;
      }
      case 'outputSuffix':
        settings.outputSuffix = typeof value === 'string' ? value : DEFAULT_SETTINGS.outputSuffix;
        await this.plugin.saveSettings();
        break;
      case 'offerToStampNewPdfs':
        if (Platform.isMobileApp) break; // D38: no effect and not changed on a phone or tablet; the synced value stays
        settings.offerToStampNewPdfs = value === true;
        await this.plugin.saveSettings();
        break;
      case 'allowOverwrite':
        if (Platform.isMobileApp) break; // D41: as above
        settings.allowOverwrite = value === true;
        await this.plugin.saveSettings();
        break;
      default:
        break;
    }
  }

  private addNewKitButtons(setting: Setting, refresh: () => void): Setting {
    return setting
      .addButton((b) => b.setButtonText('Create kit').onClick(() => void this.plugin.createKitFlow(refresh)))
      .addButton((b) => b.setButtonText('Import kit…').onClick(() => void importKitFlow(this.plugin).then(refresh)))
      .addButton((b) => b.setButtonText('Import Rhino theme…').onClick(() => void importRhinoFlow(this.plugin).then(refresh)));
  }

  /** Draws the kits section inside the declarative list: the given row is the first row, the rest follow it. */
  private renderKitsSection(host: Setting): () => void {
    let extras: Setting[] = [];
    let last: HTMLElement = host.settingEl;
    let hostUsed = false;
    const removeExtras = (): void => {
      for (const extra of extras) extra.settingEl.remove();
      extras = [];
      last = host.settingEl;
      hostUsed = false;
    };
    const rows: KitRows = {
      reset: () => {
        removeExtras();
        host.clear();
        host.setName('');
        host.setDesc('');
        host.settingEl.addClass('pdf-brand-kit-hidden');
      },
      next: () => {
        if (!hostUsed) {
          hostUsed = true;
          host.settingEl.removeClass('pdf-brand-kit-hidden');
          return host;
        }
        const row = new Setting(host.settingEl.parentElement ?? this.containerEl);
        last.after(row.settingEl);
        last = row.settingEl;
        extras.push(row);
        return row;
      },
    };
    this.hostedRows = rows;
    rows.reset();
    void this.renderKits();
    return () => {
      if (this.hostedRows === rows) this.hostedRows = null;
      removeExtras();
    };
  }

  private async renderKits(): Promise<void> {
    const token = ++this.renderToken;
    const store = this.plugin.store;
    const kits = await store.list();
    if (token !== this.renderToken) return;
    const rows = this.hostedRows;
    if (!rows) return;
    rows.reset();

    if (!store.rootExists()) {
      rows
        .next()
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
      rows
        .next()
        .setName('No brand kits yet.')
        .addButton((b) =>
          b
            .setButtonText('Create your first kit')
            .setCta()
            .onClick(() => void this.plugin.createKitFlow(() => void this.renderKits())),
        );
      return;
    }

    rows
      .next()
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

    rows.next().setName('Brand kits').setHeading();
    for (const kit of kits) {
      const row = rows.next().setName(kit.name);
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
