import { Modal, Notice, Platform, Setting, TFile } from 'obsidian';
import type { ColorComponent, TextComponent } from 'obsidian';
import { fillPlaceholders, isHexColor, validateKit } from '../core';
import type { FieldError, Kit, KitFont, LogoPosition } from '../core';
import { pickFileFromDisk } from '../platform/desktop-files';
import type BrandKitPlugin from './main';
import { trackModal, untrackModal } from './modal-registry';
import { pickOne } from './pickers';
import { errorMessage, fileExists, formatNow, joinPath } from './vault-utils';

type TextKey =
  | 'name'
  | 'logo'
  | 'header-left'
  | 'header-center'
  | 'header-right'
  | 'footer-left'
  | 'footer-center'
  | 'footer-right'
  | 'date-format'
  | 'watermark-text'
  | 'cover-title'
  | 'cover-subtitle'
  | 'cover-date';
type NumberKey =
  | 'logo-height-mm'
  | 'header-size'
  | 'footer-size'
  | 'watermark-opacity'
  | 'watermark-angle'
  | 'watermark-size'
  | 'band-top-mm'
  | 'band-bottom-mm'
  | 'band-left-mm'
  | 'band-right-mm'
  | 'watermark-image-width-pct'
  | 'shrink-top-mm'
  | 'shrink-bottom-mm';
/** Kit keys that name an image file inside the kit folder. */
type ImageKey = 'logo' | 'watermark-image';
type BoolKey =
  | 'header-rule'
  | 'page-numbers'
  | 'watermark'
  | 'first-page-header'
  | 'first-page-footer'
  | 'first-page-number'
  | 'first-page-watermark'
  | 'mirror-even-pages'
  | 'shrink-content'
  | 'cover';
type ColorKey = 'color-primary' | 'color-secondary' | 'watermark-color';

/** Image keys with the name used in their error messages. */
const IMAGE_LABELS: readonly (readonly [ImageKey, string])[] = [
  ['logo', 'logo'],
  ['watermark-image', 'watermark image'],
];

const FONT_LABELS: Record<KitFont, string> = {
  helvetica: 'Helvetica (sans-serif)',
  times: 'Times (serif)',
  courier: 'Courier (monospace)',
};

const POSITION_LABELS: Record<LogoPosition, string> = {
  'header-left': 'Header, left',
  'header-right': 'Header, right',
  'footer-left': 'Footer, left',
  'footer-right': 'Footer, right',
  none: 'No logo',
};

/** Text keys that accept placeholders. */
const PLACEHOLDER_KEYS: TextKey[] = [
  'header-left',
  'header-center',
  'header-right',
  'footer-left',
  'footer-center',
  'footer-right',
  'watermark-text',
  'cover-title',
  'cover-subtitle',
  'cover-date',
];

/** Form editor for one kit (F3). Writes `kit.md` through the kit store. */
export class KitEditorModal extends Modal {
  private kit!: Kit;
  private readOnly = false;
  private parseIssues: FieldError[] = [];
  private readonly fieldErrors = new Map<string, HTMLElement>();
  private readonly fieldWarnings = new Map<string, HTMLElement>();
  private summaryEl!: HTMLElement;
  private saveButton: { setDisabled(disabled: boolean): unknown } | null = null;
  private readonly imageTexts = new Map<ImageKey, TextComponent>();

  constructor(
    private readonly plugin: BrandKitPlugin,
    private readonly kitId: string,
    private readonly onSaved?: () => void,
  ) {
    super(plugin.app);
    trackModal(this);
  }

  override onOpen(): void {
    this.modalEl.addClass('pdf-brand-kit-editor-modal');
    this.setTitle('Edit brand kit');
    this.contentEl.setText('Loading…');
    void this.load();
  }

  override onClose(): void {
    untrackModal(this);
    this.contentEl.empty();
  }

  private async load(): Promise<void> {
    try {
      const loaded = await this.plugin.store.load(this.kitId);
      this.kit = { ...loaded.kit };
      this.readOnly = loaded.readOnly;
      this.parseIssues = loaded.errors;
    } catch (e) {
      this.contentEl.setText(`Could not open this kit: ${errorMessage(e)}`);
      return;
    }
    this.build();
  }

  // ---------------------------------------------------------------- build

  private build(): void {
    const el = this.contentEl;
    el.empty();
    this.fieldErrors.clear();
    this.fieldWarnings.clear();
    this.imageTexts.clear();

    if (this.readOnly) {
      el.createDiv({
        text: 'This kit was made with a newer version of the plugin. It is shown read-only here.',
        cls: 'pdf-brand-kit-warning',
      });
    }
    if (this.parseIssues.length > 0) {
      el.createDiv({
        text:
          'Some values in kit.md were invalid and were replaced by defaults: ' +
          `${this.parseIssues.map((i) => i.key).join(', ')}. Save to write the corrected values.`,
        cls: 'pdf-brand-kit-warning',
      });
    }

    this.heading(el, 'Identity');
    this.textField(el, 'name', 'Kit name', 'Shown in lists and dialogs.');

    this.heading(el, 'Logo');
    this.logoFields(el);

    this.heading(el, 'Colors');
    this.colorField(el, 'color-primary', 'Primary color', 'Used for the header text and the rule under the header.');
    this.colorField(el, 'color-secondary', 'Secondary color', 'Used for the footer text. The watermark has its own color.');

    this.heading(el, 'Font');
    this.fontField(el);

    this.heading(el, 'Header');
    this.textField(el, 'header-left', 'Left');
    this.textField(el, 'header-center', 'Center');
    this.textField(el, 'header-right', 'Right');
    this.numberField(el, 'header-size', 'Text size (pt)', '4 to 200.');
    this.toggleField(el, 'header-rule', 'Rule under the header');

    el.createDiv({
      cls: 'pdf-brand-kit-help',
      text:
        'Placeholders for header, footer and watermark text: {title} {date} {file} {page} {pages} {prop:key}. ' +
        '{title} is the note title, else the PDF Title metadata, else the file name; {file} is the PDF file name, {prop:key} reads a property from the matching note.',
    });

    this.heading(el, 'Footer');
    this.textField(el, 'footer-left', 'Left');
    this.textField(el, 'footer-center', 'Center');
    this.textField(el, 'footer-right', 'Right');
    this.numberField(el, 'footer-size', 'Text size (pt)', '4 to 200.');
    this.dateFormatField(el);

    this.heading(el, 'Page numbers');
    this.toggleField(el, 'page-numbers', 'Show page numbers', 'When off, any text slot with {page} or {pages} is removed.');

    this.heading(el, 'Watermark');
    this.toggleField(el, 'watermark', 'Add a watermark');
    this.textField(el, 'watermark-text', 'Text');
    this.numberField(el, 'watermark-opacity', 'Opacity', '0 to 1.', '0.05');
    this.numberField(el, 'watermark-angle', 'Angle (degrees)', '-360 to 360.');
    this.numberField(el, 'watermark-size', 'Text size (pt)', '4 to 200.');
    this.colorField(el, 'watermark-color', 'Color', 'Color of the watermark text.');
    this.imageFileField(
      el,
      'watermark-image',
      'Image',
      'An optional PNG or JPG file, stored in the kit\'s assets folder. When set, it replaces the text watermark. Empty: the text watermark is used. Opacity and angle apply to the image too.',
      'assets/watermark.png',
      'watermark image',
    );
    this.numberField(el, 'watermark-image-width-pct', 'Image width (% of page)', '5 to 100. Percent of the visible page width; the image is centered.');
    this.toggleField(el, 'first-page-watermark', 'Watermark on the first page', 'Off hides the text or image watermark on page 1 only.');

    this.heading(el, 'Bands (mm)');
    el.createDiv({
      cls: 'pdf-brand-kit-help',
      text: 'Distance from the page edge where the header, footer and logo are drawn. 0 to 50.',
    });
    this.numberField(el, 'band-top-mm', 'Top');
    this.numberField(el, 'band-bottom-mm', 'Bottom');
    this.numberField(el, 'band-left-mm', 'Left');
    this.numberField(el, 'band-right-mm', 'Right');

    this.heading(el, 'First page');
    this.toggleField(el, 'first-page-header', 'Show header on page 1');
    this.toggleField(el, 'first-page-footer', 'Show footer on page 1');
    this.toggleField(el, 'first-page-number', 'Show page number on page 1');

    this.heading(el, 'Pages');
    this.toggleField(
      el,
      'mirror-even-pages',
      'Mirror left and right on even pages',
      'On even pages, the left and right text, the logo and the side bands swap sides. Center text does not change.',
    );

    this.heading(el, 'Make room');
    this.toggleField(
      el,
      'shrink-content',
      'Shrink page content',
      'Scales the existing page content down so the header and footer bands stay free. The stamp keeps its size. A note can turn this on or off with the brand-shrink-content property.',
    );
    this.numberField(el, 'shrink-top-mm', 'Space at the top (mm)', '0 = automatic');
    this.numberField(el, 'shrink-bottom-mm', 'Space at the bottom (mm)', '0 = automatic');

    this.coverSection(el);

    this.summaryEl = el.createDiv({ cls: 'pdf-brand-kit-error pdf-brand-kit-summary' });
    new Setting(el)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => {
        this.saveButton = b;
        b.setButtonText('Save').setCta().onClick(() => void this.save());
      });
    this.revalidate();
  }

  /** Cover (F23, schema 2): one added page in front of the PDF. A note can override each field with brand-cover-* properties. */
  private coverSection(el: HTMLElement): void {
    this.heading(el, 'Cover');
    this.toggleField(
      el,
      'cover',
      'Add a cover page',
      'Adds one page in front of the PDF, with the logo, a title, a subtitle and a date. It has no header, footer or page number, and the PDF\'s own page numbers do not count it. A note can turn it on or off with the brand-cover property.',
    );
    this.textField(el, 'cover-title', 'Title', 'Default {title}. A note can set it with brand-cover-title.');
    this.textField(el, 'cover-subtitle', 'Subtitle', 'Optional. A note can set it with brand-cover-subtitle.');
    this.textField(el, 'cover-date', 'Date', 'Default {date}, in the date format above. A note can set it with brand-cover-date.');
    el.createDiv({
      cls: 'pdf-brand-kit-help',
      text: 'Cover text accepts the same placeholders as the header: {title} {date} {file} {prop:key}. {pages} is the PDF\'s page count; {page} is empty on the cover.',
    });
  }

  private heading(parent: HTMLElement, name: string): void {
    new Setting(parent).setName(name).setHeading();
  }

  /** Adds inline error and warning lines under a setting's name. */
  private attach(setting: Setting, key: string): void {
    this.fieldErrors.set(key, setting.infoEl.createDiv({ cls: 'pdf-brand-kit-field-error' }));
    this.fieldWarnings.set(key, setting.infoEl.createDiv({ cls: 'pdf-brand-kit-field-warning' }));
  }

  private textField(parent: HTMLElement, key: TextKey, name: string, desc?: string): void {
    const setting = new Setting(parent).setName(name);
    if (desc) setting.setDesc(desc);
    setting.addText((t) => {
      t.setValue(this.kit[key]).onChange((v) => {
        this.kit[key] = v;
        this.revalidate();
      });
      t.inputEl.disabled = this.readOnly;
    });
    this.attach(setting, key);
  }

  private numberField(parent: HTMLElement, key: NumberKey, name: string, desc?: string, step = '1'): void {
    const setting = new Setting(parent).setName(name);
    if (desc) setting.setDesc(desc);
    setting.addText((t) => {
      t.inputEl.type = 'number';
      t.inputEl.step = step;
      t.setValue(String(this.kit[key])).onChange((v) => {
        const n = v.trim() === '' ? NaN : Number(v);
        this.kit[key] = n;
        this.revalidate();
      });
      t.inputEl.disabled = this.readOnly;
    });
    this.attach(setting, key);
  }

  private toggleField(parent: HTMLElement, key: BoolKey, name: string, desc?: string): void {
    const setting = new Setting(parent).setName(name);
    if (desc) setting.setDesc(desc);
    setting.addToggle((t) => {
      t.setValue(this.kit[key]).onChange((v) => {
        this.kit[key] = v;
        this.revalidate();
      });
      t.setDisabled(this.readOnly);
    });
  }

  private colorField(parent: HTMLElement, key: ColorKey, name: string, desc?: string): void {
    const setting = new Setting(parent).setName(name);
    if (desc) setting.setDesc(desc);
    let picker: ColorComponent | null = null;
    let text: TextComponent | null = null;
    setting.addColorPicker((c) => {
      picker = c;
      c.setValue(isHexColor(this.kit[key]) ? this.kit[key] : '#000000').onChange((v) => {
        this.kit[key] = v;
        text?.setValue(v);
        this.revalidate();
      });
      c.setDisabled(this.readOnly);
    });
    setting.addText((t) => {
      text = t;
      t.setPlaceholder('#RRGGBB')
        .setValue(this.kit[key])
        .onChange((v) => {
          const hex = v.trim();
          this.kit[key] = hex;
          if (isHexColor(hex) && hex.length === 7) picker?.setValue(hex);
          this.revalidate();
        });
      t.inputEl.disabled = this.readOnly;
    });
    this.attach(setting, key);
  }

  private fontField(parent: HTMLElement): void {
    const setting = new Setting(parent)
      .setName('Font')
      .setDesc('Standard PDF fonts are used, so no font files are needed. Text supports Western European characters (Windows-1252: Latin letters with accents, €, curly quotes, dashes).');
    setting.addDropdown((dd) => {
      for (const [value, label] of Object.entries(FONT_LABELS)) dd.addOption(value, label);
      dd.setValue(this.kit.font).onChange((v) => {
        this.kit.font = v as KitFont;
        this.revalidate();
      });
      dd.setDisabled(this.readOnly);
    });
    this.attach(setting, 'font');
  }

  private dateFormatField(parent: HTMLElement): void {
    const setting = new Setting(parent).setName('Date format');
    const refreshDesc = () => {
      const f = this.kit['date-format'].trim() === '' ? 'YYYY-MM-DD' : this.kit['date-format'];
      setting.setDesc(`Moment.js format for {date}. Today looks like: ${formatNow(f)}`);
    };
    refreshDesc();
    setting.addText((t) => {
      t.setValue(this.kit['date-format']).onChange((v) => {
        this.kit['date-format'] = v;
        refreshDesc();
        this.revalidate();
      });
      t.inputEl.disabled = this.readOnly;
    });
    this.attach(setting, 'date-format');
  }

  // ----------------------------------------------------------------- logo

  private logoFields(parent: HTMLElement): void {
    this.imageFileField(
      parent,
      'logo',
      'Logo file',
      'A PNG or JPG file, stored in the kit\'s assets folder.',
      'assets/logo.png',
      'logo',
    );

    new Setting(parent).setName('Logo position').addDropdown((dd) => {
      for (const [value, label] of Object.entries(POSITION_LABELS)) dd.addOption(value, label);
      dd.setValue(this.kit['logo-position']).onChange((v) => {
        this.kit['logo-position'] = v as LogoPosition;
        this.revalidate();
      });
      dd.setDisabled(this.readOnly);
    });
    this.numberField(parent, 'logo-height-mm', 'Logo height (mm)', '1 to 50.');
  }

  /**
   * A path field for an image in the kit folder, with the pickers: choose from the vault (the file
   * is copied into `assets/` unless it is already in the kit folder) and, on desktop, import from
   * disk (also copied into `assets/`). `noun` names the image in messages.
   */
  private imageFileField(parent: HTMLElement, key: ImageKey, name: string, desc: string, placeholder: string, noun: string): void {
    const setting = new Setting(parent).setName(name).setDesc(desc);
    setting.addText((t) => {
      this.imageTexts.set(key, t);
      t.setPlaceholder(placeholder)
        .setValue(this.kit[key])
        .onChange((v) => {
          this.kit[key] = v.trim();
          this.revalidate();
        });
      t.inputEl.disabled = this.readOnly;
    });
    setting.addButton((b) =>
      b
        .setButtonText('Choose from vault…')
        .setDisabled(this.readOnly)
        .onClick(() => void this.chooseImageFromVault(key, noun)),
    );
    if (Platform.isDesktopApp) {
      setting.addButton((b) =>
        b
          .setButtonText('Import from disk…')
          .setDisabled(this.readOnly)
          .onClick(() => void this.importImageFromDisk(key, noun)),
      );
    }
    setting.addButton((b) =>
      b
        .setButtonText('Clear')
        .setDisabled(this.readOnly)
        .onClick(() => this.setImage(key, '')),
    );
    this.attach(setting, key);
  }

  private setImage(key: ImageKey, path: string): void {
    this.kit[key] = path;
    this.imageTexts.get(key)?.setValue(path);
    this.revalidate();
  }

  private async chooseImageFromVault(key: ImageKey, noun: string): Promise<void> {
    const images = this.app.vault
      .getFiles()
      .filter((f) => ['png', 'jpg', 'jpeg'].includes(f.extension.toLowerCase()));
    const file = await pickOne(this.app, images, (f) => f.path, 'Choose a PNG or JPG file', 'No PNG or JPG files in the vault.');
    if (!file) return;
    const folder = this.plugin.store.folderPath(this.kitId);
    try {
      // A kit package carries only assets/ and blocks/, so the watermark image is kept in place
      // only under assets/; a file elsewhere is copied in. The logo keeps its v0.1 rule (anywhere in the kit folder).
      const keepFrom = key === 'watermark-image' ? `${folder}/assets/` : `${folder}/`;
      if (file.path.startsWith(keepFrom)) {
        this.setImage(key, file.path.slice(folder.length + 1));
        return;
      }
      const rel = await this.freeAssetPath(file.name);
      await this.plugin.store.writeAsset(this.kitId, rel, new Uint8Array(await this.app.vault.readBinary(file)));
      this.setImage(key, rel);
    } catch (e) {
      new Notice(`Could not copy the ${noun}: ${errorMessage(e)}`);
    }
  }

  private async importImageFromDisk(key: ImageKey, noun: string): Promise<void> {
    const picked = await pickFileFromDisk('.png,.jpg,.jpeg,image/png,image/jpeg');
    if (!picked) return;
    if (!/\.(png|jpe?g)$/i.test(picked.name)) {
      new Notice(`The ${noun} must be a PNG or JPG file.`);
      return;
    }
    try {
      const rel = await this.freeAssetPath(picked.name);
      await this.plugin.store.writeAsset(this.kitId, rel, picked.bytes);
      this.setImage(key, rel);
    } catch (e) {
      new Notice(`Could not import the ${noun}: ${errorMessage(e)}`);
    }
  }

  /** `assets/<name>`, with " 2", " 3"... added when a different file already uses the name. */
  private async freeAssetPath(fileName: string): Promise<string> {
    const dot = fileName.lastIndexOf('.');
    const base = dot > 0 ? fileName.slice(0, dot) : fileName;
    const ext = dot > 0 ? fileName.slice(dot) : '';
    let n = 1;
    for (;;) {
      const rel = `assets/${n === 1 ? base : `${base} ${n}`}${ext}`;
      if (!(await fileExists(this.app, joinPath(this.plugin.store.folderPath(this.kitId), rel)))) return rel;
      n++;
    }
  }

  // ----------------------------------------------------------- validation

  private errors(): FieldError[] {
    const errors = validateKit(this.kit);
    if (this.kit.name.trim() === '') errors.push({ key: 'name', message: 'Enter a name.' });
    for (const [key, label] of IMAGE_LABELS) {
      if (errors.some((e) => e.key === key)) continue;
      const message = this.imageError(key, label);
      if (message) errors.push({ key, message });
    }
    return errors;
  }

  /** Error text when the image is not an existing PNG or JPG file in the kit folder, else null. Sync. */
  private imageError(key: ImageKey, label: string): string | null {
    const path = this.kit[key];
    if (path === '') return null;
    if (!/\.(png|jpe?g)$/i.test(path)) return `The ${label} must be a PNG or JPG file.`;
    const full = joinPath(this.plugin.store.folderPath(this.kitId), path);
    const found = this.app.vault.getAbstractFileByPath(full) instanceof TFile;
    return found ? null : `${label.charAt(0).toUpperCase()}${label.slice(1)} file not found in the kit folder.`;
  }

  private revalidate(): void {
    const errors = this.errors();
    const byKey = new Map<string, string>();
    for (const e of errors) if (!byKey.has(e.key)) byKey.set(e.key, e.message);
    for (const [key, el] of this.fieldErrors) el.setText(byKey.get(key) ?? '');

    const ctx = { title: '', date: '', file: '', properties: {}, page: 1, pages: 1 };
    for (const [key, el] of this.fieldWarnings) {
      let warning = '';
      if ((PLACEHOLDER_KEYS as string[]).includes(key)) {
        const unknown = fillPlaceholders(this.kit[key as TextKey], ctx).unknown;
        if (unknown.length > 0) warning = `Unknown placeholder: ${unknown.join(' ')}`;
      } else if (key === 'watermark-image') {
        const path = this.kit['watermark-image'];
        if (path !== '' && !path.startsWith('assets/') && !path.startsWith('blocks/')) {
          warning = 'This file is outside the assets folder, so a kit export will not include it.';
        }
      }
      el.setText(warning);
    }

    const unplaced = errors.filter((e) => !this.fieldErrors.has(e.key));
    this.summaryEl.setText(
      errors.length === 0 ? '' : `Fix ${errors.length} problem${errors.length === 1 ? '' : 's'} to save.` +
        (unplaced.length > 0 ? ` ${unplaced.map((e) => `${e.key}: ${e.message}`).join(' ')}` : ''),
    );
    this.saveButton?.setDisabled(errors.length > 0 || this.readOnly);
  }

  private async save(): Promise<void> {
    if (this.errors().length > 0 || this.readOnly) return;
    try {
      await this.plugin.store.save(this.kitId, this.kit);
    } catch (e) {
      new Notice(`Could not save the kit: ${errorMessage(e)}`);
      return;
    }
    await this.plugin.ensureDefaultKit(this.kitId);
    new Notice(`Kit '${this.kit.name}' saved.`);
    this.onSaved?.();
    this.close();
  }
}
