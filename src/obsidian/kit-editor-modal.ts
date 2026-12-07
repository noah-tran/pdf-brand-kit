import { Modal, Notice, Platform, Setting, TFile } from 'obsidian';
import type { ColorComponent, TextComponent } from 'obsidian';
import { assetsToRemove, fillPlaceholders, inspectLetterhead, isHexColor, kitFilePaths, letterheadFieldState, validateKit } from '../core';
import type { FieldError, Kit, KitFont, LetterheadFit, LetterheadInfo, LetterheadLayer, LetterheadSlot, LogoPosition } from '../core';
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
/** Kit keys that name a letterhead PDF inside the kit folder. */
type PdfKey = LetterheadSlot;
/** Where a file is kept in the kit: the path field of a picker. */
type FileKey = ImageKey | PdfKey;
type BoolKey =
  | 'header-rule'
  | 'page-numbers'
  | 'watermark'
  | 'first-page-header'
  | 'first-page-footer'
  | 'first-page-number'
  | 'first-page-watermark'
  | 'first-page-letterhead'
  | 'mirror-even-pages'
  | 'shrink-content'
  | 'cover';
type ColorKey = 'color-primary' | 'color-secondary' | 'watermark-color';

/** Image keys with the name used in their error messages. */
const IMAGE_LABELS: readonly (readonly [ImageKey, string])[] = [
  ['logo', 'logo'],
  ['watermark-image', 'watermark image'],
];

/** The letterhead pickers with the name used in their messages. */
const PDF_LABELS: readonly (readonly [PdfKey, string])[] = [
  ['letterhead', 'letterhead'],
  ['letterhead-first', 'first-page letterhead'],
];

const FIT_LABELS: Record<LetterheadFit, string> = {
  fit: 'Fit',
  stretch: 'Stretch',
};

const LAYER_LABELS: Record<LetterheadLayer, string> = {
  under: 'Under the content',
  over: 'Over the content',
};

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
  /** The kit as it was on disk when the editor opened (never changed by editing). */
  private loadedKit: Kit | null = null;
  /** The kit as saved by this editor; null until a save succeeds. */
  private savedKit: Kit | null = null;
  /** The kit whose write to kit.md is running now; its files must stay whatever the editor does meanwhile. */
  private savingKit: Kit | null = null;
  /** Files this session copied into `assets/` (paths that did not exist before). Removed again when no kept field refers to them. */
  private readonly copiedAssets = new Set<string>();
  /** Paths reserved by a copy that is still being written. Not in `copiedAssets` yet, so no removal pass touches them. */
  private readonly pendingCopies = new Set<string>();
  private closed = false;
  /** A save is running (or has finished and the editor is closing): Save does nothing meanwhile. */
  private saving = false;
  private readOnly = false;
  private parseIssues: FieldError[] = [];
  private readonly fieldErrors = new Map<string, HTMLElement>();
  private readonly fieldWarnings = new Map<string, HTMLElement>();
  private summaryEl!: HTMLElement;
  private saveButton: { setDisabled(disabled: boolean): unknown } | null = null;
  private readonly fileTexts = new Map<FileKey, TextComponent>();
  /** The status line under a letterhead picker: size and page count, "Reading…", or "No letterhead". */
  private readonly fieldInfos = new Map<PdfKey, HTMLElement>();
  /** What `inspectLetterhead` made of the picker's file; 'reading' while it runs. `read` numbers the read that set it. */
  private readonly inspections = new Map<PdfKey, { read: number; info: LetterheadInfo | 'reading' }>();
  private inspectCount = 0;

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
    this.closed = true;
    // Saved or not: a copy that the kit on disk does not refer to is not left behind. A copy still being
    // written is not tracked yet: `copyIntoAssets` removes it itself when its write ends.
    void this.removeUnusedAssets();
  }

  /**
   * The files the kit on disk refers to: the saved kit after a save, else the kit as loaded; while a save
   * runs also the kit being written, because kit.md may already point at its files.
   */
  private persistedPaths(): string[] {
    const persisted = this.savedKit ?? this.loadedKit;
    return [...(persisted ? kitFilePaths(persisted) : []), ...(this.savingKit ? kitFilePaths(this.savingKit) : [])];
  }

  /** Every file that must stay: the kit on disk, and while the editor is open also what its fields refer to now. */
  private keptPaths(): string[] {
    return this.closed || !this.kit ? this.persistedPaths() : [...kitFilePaths(this.kit), ...this.persistedPaths()];
  }

  /**
   * Removes this session's copies that the kept files do not refer to (the rule is `assetsToRemove`); `only`
   * limits the pass to one path. The kept files are read again before each removal, because fields change and
   * copies land while an earlier removal waits. A path leaves `copiedAssets` only when its file was really
   * trashed. A file that was in `assets/` before the editor opened is never in `copiedAssets`, and a copy
   * still being written is in `pendingCopies` only, so neither is removed.
   */
  private async removeUnusedAssets(only?: string): Promise<void> {
    for (const path of assetsToRemove(this.copiedAssets, this.keptPaths())) {
      if (only !== undefined && path !== only) continue;
      if (assetsToRemove([path], this.keptPaths()).length === 0) continue;
      try {
        if (await this.plugin.store.removeAsset(this.kitId, path)) this.copiedAssets.delete(path);
      } catch (e) {
        new Notice(`Could not remove the unused file "${path}": ${errorMessage(e)}`);
      }
    }
  }

  /**
   * Writes a picked file into `assets/` under a free name and sets the field to it. The copy is tracked in
   * `copiedAssets` and the field is set in one synchronous step after the write, so no removal pass sees one
   * without the other. When the editor was closed meanwhile, the copy is removed and the field is left alone.
   */
  private async copyIntoAssets(key: FileKey, fileName: string, bytes: Uint8Array): Promise<void> {
    const rel = await this.freeAssetPath(fileName); // reserved in `pendingCopies`
    if (!this.closed) this.revalidate(); // Save waits for the copy
    try {
      await this.plugin.store.writeAsset(this.kitId, rel, bytes);
    } catch (e) {
      this.pendingCopies.delete(rel);
      // The path was free when it was reserved, so a file there now is most likely the partial copy of this
      // write (another program could have created it; that is not told apart here). No field refers to it,
      // so it is removed like every unused copy.
      if (await fileExists(this.app, joinPath(this.plugin.store.folderPath(this.kitId), rel))) {
        this.copiedAssets.add(rel);
        await this.removeUnusedAssets(rel);
      }
      if (!this.closed) this.revalidate();
      throw e;
    }
    this.pendingCopies.delete(rel);
    this.copiedAssets.add(rel);
    if (this.closed) {
      await this.removeUnusedAssets(rel);
      return;
    }
    this.setFile(key, rel);
  }

  private async load(): Promise<void> {
    try {
      const loaded = await this.plugin.store.load(this.kitId);
      this.loadedKit = loaded.kit;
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
    this.fileTexts.clear();
    this.fieldInfos.clear();
    this.inspections.clear();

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

    this.letterheadSection(el);
    this.coverSection(el);

    this.summaryEl = el.createDiv({ cls: 'pdf-brand-kit-error pdf-brand-kit-summary' });
    new Setting(el)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => {
        this.saveButton = b;
        b.setButtonText('Save').setCta().onClick(() => void this.save());
      });
    for (const [key] of PDF_LABELS) this.inspectFile(key);
    this.revalidate();
  }

  /**
   * Letterhead (F22, schema 2, ADR-0008): a PDF page drawn on every page of the stamped PDF. Two pickers
   * (later pages, and page 1) copy their file into `assets/`, so a kit export carries them.
   */
  private letterheadSection(el: HTMLElement): void {
    this.heading(el, 'Letterhead');
    this.pdfFileField(
      el,
      'letterhead',
      'Letterhead PDF',
      'A PDF page drawn on every page of the PDF (not the cover), stored in the kit\'s assets folder. Only the first page of the file is used. It is also used on page 1 unless a first-page letterhead is set or "Letterhead on the first page" is off.',
      'assets/letterhead.pdf',
    );
    this.pdfFileField(
      el,
      'letterhead-first',
      'First-page letterhead PDF',
      'Optional. A different design for page 1.',
      'assets/letterhead-first.pdf',
    );
    this.toggleField(el, 'first-page-letterhead', 'Letterhead on the first page', 'Off leaves page 1 without a letterhead.');
    this.choiceField(
      el,
      'letterhead-fit',
      'When sizes differ',
      'Fit scales the letterhead to fit the page and centers it, never distorting it. Stretch fills the page.',
      FIT_LABELS,
    );
    this.choiceField(
      el,
      'letterhead-layer',
      'Layer',
      'Over the content is for scans and PDFs with an opaque background, which would hide a letterhead drawn under them.',
      LAYER_LABELS,
    );
    el.createDiv({
      cls: 'pdf-brand-kit-help',
      text: 'To keep body text clear of the letterhead\'s art, turn on Make room and set the space at the top and bottom.',
    });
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

  private choiceField<K extends 'letterhead-fit' | 'letterhead-layer'>(
    parent: HTMLElement,
    key: K,
    name: string,
    desc: string,
    labels: Record<string, string>,
  ): void {
    const setting = new Setting(parent).setName(name).setDesc(desc);
    setting.addDropdown((dd) => {
      for (const [value, label] of Object.entries(labels)) dd.addOption(value, label);
      dd.setValue(this.kit[key]).onChange((v) => {
        this.kit[key] = v as Kit[K];
        this.revalidate();
      });
      dd.setDisabled(this.readOnly);
    });
    this.attach(setting, key);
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
    setting.settingEl.addClass('pdf-brand-kit-file-row');
    setting.addText((t) => {
      this.fileTexts.set(key, t);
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
        .onClick(() => this.setFile(key, '')),
    );
    this.attach(setting, key);
  }

  /** Sets a picker's path (also in its text field) and checks the file again. */
  private setFile(key: FileKey, path: string): void {
    this.kit[key] = path;
    this.fileTexts.get(key)?.setValue(path);
    // Both pickers are read again: they may name the same file, and a file that was just written may be the one an earlier read missed.
    for (const [pdfKey] of PDF_LABELS) this.inspectFile(pdfKey);
    this.revalidate();
  }

  /**
   * A path field for a letterhead PDF, with the pickers of the image fields (vault, disk, clear) and
   * a status line under it: the template's size and page count, or why it cannot be used.
   */
  private pdfFileField(parent: HTMLElement, key: PdfKey, name: string, desc: string, placeholder: string): void {
    const noun = key === 'letterhead' ? 'letterhead' : 'first-page letterhead';
    const setting = new Setting(parent).setName(name).setDesc(desc);
    setting.settingEl.addClass('pdf-brand-kit-file-row');
    setting.addText((t) => {
      this.fileTexts.set(key, t);
      t.setPlaceholder(placeholder)
        .setValue(this.kit[key])
        .onChange((v) => {
          this.kit[key] = v.trim();
          this.inspectFile(key);
          this.revalidate();
        });
      t.inputEl.disabled = this.readOnly;
    });
    setting.addButton((b) =>
      b
        .setButtonText('Choose from vault…')
        .setDisabled(this.readOnly)
        .onClick(() => void this.choosePdfFromVault(key, noun)),
    );
    if (Platform.isDesktopApp) {
      setting.addButton((b) =>
        b
          .setButtonText('Import from disk…')
          .setDisabled(this.readOnly)
          .onClick(() => void this.importPdfFromDisk(key, noun)),
      );
    }
    setting.addButton((b) =>
      b
        .setButtonText('Clear')
        .setDisabled(this.readOnly)
        .onClick(() => this.setFile(key, '')),
    );
    this.fieldInfos.set(key, setting.infoEl.createDiv({ cls: 'pdf-brand-kit-field-info' }));
    this.attach(setting, key);
  }

  /** Whether the picker's file is in the kit folder (not read: a path that is not a PDF is a validation error). */
  private fileFound(path: string): boolean {
    return this.app.vault.getAbstractFileByPath(joinPath(this.plugin.store.folderPath(this.kitId), path)) instanceof TFile;
  }

  /** Reads the picker's file and runs `inspectLetterhead` on it, then refreshes the status line. A newer path wins over a slower read. */
  private inspectFile(key: PdfKey): void {
    const path = this.kit[key];
    if (path === '' || !/\.pdf$/i.test(path) || !this.fileFound(path)) {
      this.inspections.delete(key);
      return;
    }
    // Every call reads the file again (the same path may hold a new file); the newest read wins.
    const read = ++this.inspectCount;
    this.inspections.set(key, { read, info: 'reading' });
    void (async () => {
      let info: LetterheadInfo;
      try {
        info = await inspectLetterhead(await this.plugin.store.readAsset(this.kitId, path));
      } catch {
        info = { pageCount: 0, width: 0, height: 0, error: 'unreadable' };
      }
      if (this.inspections.get(key)?.read !== read) return; // a newer read, or a changed path, replaced this one
      this.inspections.set(key, { read, info });
      this.revalidate();
      if (info.error !== null) this.dropRejectedCopy(key, path);
    })();
  }

  /**
   * A file this session copied in that cannot be used (password-protected, not a PDF, no pages...) is
   * removed at once and its field is cleared, with the reason in a notice. A file that was already in
   * the kit is left alone: its error stays on the field.
   */
  private dropRejectedCopy(key: PdfKey, path: string): void {
    if (this.closed || !this.copiedAssets.has(path) || this.kit[key] !== path) return;
    const state = this.pdfState(key);
    if (state.kind !== 'error') return;
    this.setFile(key, '');
    new Notice(state.text, 10000);
    // Only this file: another copy may be in flight or may belong to a field that is about to refer to it.
    void this.removeUnusedAssets(path);
  }

  private async choosePdfFromVault(key: PdfKey, noun: string): Promise<void> {
    const pdfs = this.app.vault.getFiles().filter((f) => f.extension.toLowerCase() === 'pdf');
    const file = await pickOne(this.app, pdfs, (f) => f.path, 'Choose a PDF file', 'No PDF files in the vault.');
    if (!file) return;
    const folder = this.plugin.store.folderPath(this.kitId);
    try {
      // A kit package carries only assets/ and blocks/: a file already under assets/ is kept in place, any other is copied in.
      if (file.path.startsWith(`${folder}/assets/`)) {
        this.setFile(key, file.path.slice(folder.length + 1));
        return;
      }
      await this.copyIntoAssets(key, file.name, new Uint8Array(await this.app.vault.readBinary(file)));
    } catch (e) {
      new Notice(`Could not copy the ${noun}: ${errorMessage(e)}`);
    }
  }

  private async importPdfFromDisk(key: PdfKey, noun: string): Promise<void> {
    const picked = await pickFileFromDisk('.pdf,application/pdf');
    if (!picked) return;
    if (!/\.pdf$/i.test(picked.name)) {
      new Notice(`The ${noun} must be a PDF file.`);
      return;
    }
    try {
      await this.copyIntoAssets(key, picked.name, picked.bytes);
    } catch (e) {
      new Notice(`Could not import the ${noun}: ${errorMessage(e)}`);
    }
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
        this.setFile(key, file.path.slice(folder.length + 1));
        return;
      }
      await this.copyIntoAssets(key, file.name, new Uint8Array(await this.app.vault.readBinary(file)));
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
      await this.copyIntoAssets(key, picked.name, picked.bytes);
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
      // Reserved in the same step as the check, so two picks that overlap never get the same name.
      if (!(await fileExists(this.app, joinPath(this.plugin.store.folderPath(this.kitId), rel))) && !this.pendingCopies.has(rel)) {
        this.pendingCopies.add(rel);
        return rel;
      }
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
    for (const [key] of PDF_LABELS) {
      if (errors.some((e) => e.key === key)) continue;
      const state = this.pdfState(key);
      if (state.kind === 'error') errors.push({ key, message: state.text });
    }
    return errors;
  }

  /** What the picker shows for its file now: size and page count, "Reading…", "No letterhead" or an error. */
  private pdfState(key: PdfKey): ReturnType<typeof letterheadFieldState> {
    const path = this.kit[key];
    return letterheadFieldState({
      slot: key,
      path,
      firstPageOn: this.kit['first-page-letterhead'],
      laterSet: this.kit.letterhead !== '',
      fileFound: path === '' || this.fileFound(path),
      info: this.inspections.get(key)?.info ?? null,
    });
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
      } else if (key === 'watermark-image' || key === 'letterhead' || key === 'letterhead-first') {
        const path = this.kit[key];
        if (path !== '' && !path.startsWith('assets/') && !path.startsWith('blocks/')) {
          warning = 'This file is outside the assets folder, so a kit export will not include it.';
        }
      }
      el.setText(warning);
    }
    // The status line under each letterhead picker. An error is shown by the field's error line instead.
    for (const [key, el] of this.fieldInfos) {
      const state = this.pdfState(key);
      el.setText(state.kind === 'error' || byKey.has(key) ? '' : state.text);
    }

    const unplaced = errors.filter((e) => !this.fieldErrors.has(e.key));
    this.summaryEl.setText(
      errors.length === 0 ? '' : `Fix ${errors.length} problem${errors.length === 1 ? '' : 's'} to save.` +
        (unplaced.length > 0 ? ` ${unplaced.map((e) => `${e.key}: ${e.message}`).join(' ')}` : ''),
    );
    this.saveButton?.setDisabled(errors.length > 0 || this.readOnly || this.isReadingFiles() || this.saving);
  }

  /** True while a file is being copied in or a letterhead is being read: Save waits, because the file may turn out to be unusable. */
  private isReadingFiles(): boolean {
    return this.pendingCopies.size > 0 || [...this.inspections.values()].some((entry) => entry.info === 'reading');
  }

  private async save(): Promise<void> {
    if (this.errors().length > 0 || this.readOnly || this.isReadingFiles()) return;
    // One save at a time: a second one would have its own snapshot, and `savingKit` holds only one.
    if (this.saving) return;
    this.saving = true;
    this.saveButton?.setDisabled(true);
    // What is written is what counts as saved: a field that changes while the save runs is not part of it.
    const toSave = { ...this.kit };
    // Until the write ends, kit.md may already refer to these files: a close or a rejected re-read must not remove them.
    this.savingKit = toSave;
    try {
      await this.plugin.store.save(this.kitId, toSave);
    } catch (e) {
      this.savingKit = null;
      this.saving = false;
      new Notice(`Could not save the kit: ${errorMessage(e)}`);
      // The editor may have been closed while the write ran: its close pass kept these files, so run it again.
      if (this.closed) void this.removeUnusedAssets();
      else this.revalidate(); // enables Save again
      return;
    }
    // kit.md is written: the kit counts as saved from here on, whatever the steps below do.
    this.savedKit = toSave;
    this.savingKit = null;
    try {
      let followUpFailed = false;
      try {
        await this.plugin.ensureDefaultKit(this.kitId);
      } catch (e) {
        followUpFailed = true;
        new Notice(`Kit '${this.kit.name}' was saved, but setting it up as the default failed: ${errorMessage(e)}`);
      }
      if (!followUpFailed) new Notice(`Kit '${this.kit.name}' saved.`);
      this.onSaved?.();
      // `saving` stays set after a successful close: nothing may save again.
      if (!followUpFailed) this.close();
    } catch (e) {
      new Notice(`Kit '${this.kit.name}' was saved, but a step after saving failed: ${errorMessage(e)}`);
    } finally {
      // Whatever threw after the write: an editor that is still open can save again. A closed one stays guarded.
      if (!this.closed) {
        this.saving = false;
        this.revalidate(); // enables Save again
      }
    }
  }
}
