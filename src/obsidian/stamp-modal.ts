import { debounce, Modal, Notice, Setting, TFile } from 'obsidian';
import type { ButtonComponent, ToggleComponent } from 'obsidian';
import { SIGNED_OVERWRITE_NOTE, preflight, splitPageListMessage } from '../core';
import type { PreflightResult, StampResult, StampWarning } from '../core';
import type { KitSummary } from '../ports/kit-store';
import type BrandKitPlugin from './main';
import { trackModal, untrackModal } from './modal-registry';
import { brandProperty, getNoteInfo, matchKit, pickInitialKit } from './note-context';
import type { NoteInfo } from './note-context';
import { PREVIEW_MAX_BYTES } from './pdf-preview';
import type { TextBoxScan } from './pdf-preview';
import { StampPreview } from './stamp-preview';
import {
  OutputError,
  PROGRESS_NOTICE_BYTES,
  announceResult,
  confirmLargeOnMobile,
  defaultOutputName,
  isSignedPdf,
  needsOverlapCheck,
  overlapWarnings,
  overwriteOutput,
  prepareStamp,
  preflightMessage,
  readPdf,
  readTextBoxes,
  runStamp,
  signedWarningText,
  scanNote,
  withShrink,
  writeNewOutput,
} from './stamp-service';
import type { PreparedStamp } from './stamp-service';
import { baseNameOf, errorMessage, isVaultFile, sanitizeName, uniquePath } from './vault-utils';

export type StampSource =
  | { kind: 'vault'; file: TFile }
  | { kind: 'disk'; name: string; bytes: Uint8Array; folder: string };

const TIP =
  "Tip: the default kit fits Obsidian's built-in export with Default margins. If you add a logo or use Minimal or None margins, increase the export margins or expect an overlap warning. If your export plugin prints its own header and footer, turn them off.";

/** Stamp dialog (F5, F6, F10, F13, F24): kit picker, output options, multi-page preview with a pager. */
export class StampModal extends Modal {
  private kits: KitSummary[] = [];
  private kitId: string | null = null;
  private bytes: Uint8Array | null = null;
  private pre: PreflightResult | null = null;
  private info: NoteInfo = { note: null, properties: {}, title: null };
  private pdfBase: string;
  private prepared: PreparedStamp | null = null;
  private stamped: StampResult | null = null;
  private gen = 0;
  private closed = false;
  private busy = false;
  private ready = false;
  private missingBrand: string | null = null;
  private outputName = '';
  private overwrite = false;
  private hasOverlap = false;
  /** Text boxes of the input's pages: undefined = not read yet, null = could not be read. */
  private scan: TextBoxScan | null | undefined = undefined;
  /** The running or finished overlap scan; one per dialog, shared by every refresh. */
  private scanPromise: Promise<void> | null = null;
  /** The user chose Skip check. */
  private skipScan = false;
  /** The state of the shrink toggle once the user touched it; null follows the kit and note value. */
  private shrinkChoice: boolean | null = null;
  private shrinkToggle: ToggleComponent | null = null;
  /** True while refresh() sets the toggle: Obsidian's setValue fires onChange, which must not count as a user choice. */
  private syncingShrink = false;

  private sourceEl!: HTMLElement;
  private messageEl!: HTMLElement;
  private statusEl!: HTMLElement;
  private warningsEl!: HTMLElement;
  private preview!: StampPreview;
  private stampButton: ButtonComponent | null = null;
  private readonly scheduleRefresh = debounce(() => void this.refresh(), 250, true);

  constructor(
    private readonly plugin: BrandKitPlugin,
    private readonly source: StampSource,
  ) {
    super(plugin.app);
    trackModal(this);
    this.pdfBase = source.kind === 'vault' ? source.file.basename : baseNameOf(source.name);
  }

  override onOpen(): void {
    this.setTitle('Stamp with brand kit');
    this.contentEl.addClass('pdf-brand-kit-stamp');
    this.contentEl.createEl('p', {
      text: this.source.kind === 'vault' ? this.source.file.path : this.source.name,
      cls: 'pdf-brand-kit-muted',
    });
    this.messageEl = this.contentEl.createDiv();
    this.messageEl.setText('Checking the PDF…');
    void this.init();
  }

  override onClose(): void {
    this.scheduleRefresh.cancel();
    untrackModal(this);
    this.closed = true;
    this.gen++;
    this.preview?.dispose();
    this.contentEl.empty();
  }

  private async init(): Promise<void> {
    if (this.source.kind === 'vault' && !(await confirmLargeOnMobile(this.plugin, this.source.file.stat.size))) {
      this.close();
      return;
    }
    if (this.closed) return;
    if (this.source.kind === 'vault' && !isVaultFile(this.app, this.source.file)) {
      this.messageEl.setText('This PDF is outside the vault, so it cannot be stamped here.');
      this.messageEl.addClass('pdf-brand-kit-error');
      this.addButtons(false);
      return;
    }
    try {
      this.kits = await this.plugin.store.list();
      this.bytes = this.source.kind === 'vault' ? await readPdf(this.app, this.source.file) : this.source.bytes;
      this.pre = await preflight(this.bytes);
      this.info = this.source.kind === 'vault' ? getNoteInfo(this.app, this.source.file) : this.info;
    } catch (e) {
      if (this.closed) return;
      this.messageEl.setText(`Could not read this PDF. ${errorMessage(e)}`);
      this.messageEl.addClass('pdf-brand-kit-error');
      return;
    }
    if (this.closed) return;

    const problem = preflightMessage(this.pre);
    if (problem) {
      this.messageEl.setText(problem);
      this.messageEl.addClass('pdf-brand-kit-error');
      this.addButtons(false);
      return;
    }
    this.messageEl.empty();

    if (this.kits.length === 0) {
      this.messageEl.setText('No brand kits yet. Create a kit first, then stamp this PDF.');
      new Setting(this.contentEl).addButton((b) =>
        b
          .setButtonText('Create kit')
          .setCta()
          .onClick(() => {
            this.close();
            void this.plugin.createKitFlow();
          }),
      );
      this.addButtons(false);
      return;
    }

    const pick = pickInitialKit(this.kits, this.info.properties, this.plugin.settings.defaultKit);
    this.kitId = pick.id;
    this.missingBrand = pick.missingBrand;
    this.outputName = await this.defaultName();
    this.buildForm();
    this.addButtons(true);
    this.ready = true;
    void this.refresh();
  }

  /** `<base><suffix>.pdf`, with " 2", " 3"... appended when the name is taken. */
  private async defaultName(): Promise<string> {
    const folder = this.source.kind === 'vault' ? (this.source.file.parent?.path ?? '') : this.source.folder;
    const wanted = defaultOutputName(this.plugin, this.pdfBase);
    const path = await uniquePath(this.app, folder, wanted.replace(/\.pdf$/i, ''), '.pdf');
    return path.slice(path.lastIndexOf('/') + 1);
  }

  private buildForm(): void {
    const el = this.contentEl;
    new Setting(el).setName('Brand kit').addDropdown((dd) => {
      for (const k of this.kits) {
        dd.addOption(k.id, k.id === this.plugin.settings.defaultKit ? `${k.name} (default)` : k.name);
      }
      if (this.kitId) dd.setValue(this.kitId);
      dd.onChange((value) => {
        this.kitId = value;
        this.missingBrand = null;
        this.shrinkChoice = null; // a new kit brings its own default
        this.gen++; // a refresh still running for the old kit must not touch the form
        this.scheduleRefresh();
        this.setStampEnabled(false);
      });
    });
    this.sourceEl = el.createDiv({ cls: 'pdf-brand-kit-muted pdf-brand-kit-source' });

    new Setting(el).setName('Output name').addText((t) => {
      t.setValue(this.outputName).onChange((v) => {
        this.outputName = v;
      });
    });

    // Per stamp: the default is the kit value with the note override; it does not change the kit.
    new Setting(el).setName('Shrink content to make room').addToggle((t) => {
      this.shrinkToggle = t;
      t.onChange((v) => {
        if (this.syncingShrink) return;
        this.shrinkChoice = v;
        this.gen++; // a refresh still running for the old value must not enable Stamp
        this.scheduleRefresh();
        this.setStampEnabled(false);
      });
    });

    if (this.plugin.settings.allowOverwrite && this.source.kind === 'vault' && isVaultFile(this.app, this.source.file)) {
      if (this.isSigned()) {
        // A signed PDF is never overwritten, so the signed original is kept (D13).
        new Setting(el)
          .setName('Overwrite original')
          .setDesc(SIGNED_OVERWRITE_NOTE)
          .addToggle((t) => t.setValue(false).setDisabled(true));
      } else {
        const setting = new Setting(el)
          .setName('Overwrite original')
          .setDesc('Replaces the original PDF with the stamped one. This cannot be undone.')
          .addToggle((t) =>
            t.setValue(false).onChange((v) => {
              this.overwrite = v;
              setting.settingEl.toggleClass('pdf-brand-kit-danger', v);
            }),
          );
      }
    }

    this.statusEl = el.createDiv({ cls: 'pdf-brand-kit-check-status pdf-brand-kit-muted' });
    this.warningsEl = el.createDiv({ cls: 'pdf-brand-kit-warnings' });
    this.preview = new StampPreview(el);
    if (!this.plugin.settings.tipDismissed) {
      el.createEl('p', { text: TIP, cls: 'pdf-brand-kit-muted' });
    }
  }

  private addButtons(canStamp: boolean): void {
    const row = new Setting(this.contentEl);
    row.addButton((b) => b.setButtonText(canStamp ? 'Cancel' : 'Close').onClick(() => this.close()));
    if (canStamp) {
      row.addButton((b) => {
        this.stampButton = b;
        b.setButtonText(this.isSigned() ? 'Stamp anyway' : 'Stamp')
          .setCta()
          .setDisabled(true)
          .onClick(() => void this.doStamp());
      });
    }
  }

  private isSigned(): boolean {
    return this.pre !== null && isSignedPdf(this.pre);
  }

  private setStampEnabled(enabled: boolean): void {
    this.stampButton?.setDisabled(!enabled);
    this.stampButton?.setButtonText(this.hasOverlap || this.isSigned() ? 'Stamp anyway' : 'Stamp');
  }

  private describeSource(): string {
    const kit = this.kits.find((k) => k.id === this.kitId);
    if (!kit || !this.prepared) return '';
    const n = this.prepared.applied.length;
    const brand = brandProperty(this.info.properties);
    const fromNote = brand !== null && matchKit(this.kits, brand)?.id === kit.id;
    const overrides = n === 1 ? '1 override' : `${n} overrides`;
    if (fromNote) {
      return `Using '${kit.name}' from note properties${n > 0 ? ` (${overrides})` : ''}`;
    }
    const lead = this.missingBrand
      ? `Kit '${this.missingBrand}' from note properties was not found. Using '${kit.name}'`
      : `Using '${kit.name}'`;
    return n > 0 ? `${lead} (${overrides} from note properties)` : lead;
  }

  private async refresh(): Promise<void> {
    if (!this.ready || this.closed || !this.bytes || !this.kitId) return;
    const gen = ++this.gen;
    const stale = () => gen !== this.gen || this.closed;
    this.stamped = null;
    this.prepared = null;
    this.hasOverlap = false;
    this.setStampEnabled(false);
    this.warningsEl.empty();
    const signedText = this.pre ? signedWarningText(this.pre) : null;
    if (signedText) this.addWarning(signedText, false);
    // The stamped result changes with this refresh: the open preview document goes away now.
    this.preview.reset('Rendering preview…');

    let prepared: PreparedStamp;
    try {
      prepared = await prepareStamp(this.plugin, this.kitId, this.info, this.pdfBase, this.pre?.title ?? null);
    } catch (e) {
      if (stale()) return;
      this.preview.reset();
      this.addWarning(`Could not load this kit: ${errorMessage(e)}`, true);
      return;
    }
    if (stale()) return;
    // The toggle starts at the kit value (with the note override) and keeps the user's choice after that.
    const shrink = this.shrinkChoice ?? prepared.kit['shrink-content'];
    this.syncingShrink = true;
    try {
      this.shrinkToggle?.setValue(shrink);
    } finally {
      this.syncingShrink = false;
    }
    prepared = withShrink(prepared, shrink);
    this.prepared = prepared;
    this.sourceEl.setText(this.describeSource());
    for (const note of prepared.notes) this.addWarning(note, false);

    if (prepared.errors.length > 0) {
      this.preview.reset();
      for (const err of prepared.errors) this.addWarning(`${err.key}: ${err.message}`, true);
      const row = this.warningsEl.createDiv();
      const id = this.kitId;
      row.createEl('button', { text: 'Edit kit…' }).addEventListener('click', () => {
        this.close();
        this.plugin.openKitEditor(id);
      });
      return;
    }
    if (prepared.readOnly) {
      this.addWarning('This kit was made with a newer version of the plugin. Results may differ.', false);
    }

    // Overlap check on the INPUT, so it also works when the preview is skipped. The kit is loaded
    // fresh from kit.md on every refresh (prepareStamp); only the input's text boxes are cached.
    // The scan runs next to the stamp and the preview; Stamp stays disabled until it ends.
    const scanReady = this.ensureScan(prepared);

    if (this.bytes.length > PREVIEW_MAX_BYTES) {
      this.preview.reset('Preview skipped: this PDF is larger than 10 MB.');
      await scanReady;
      if (stale()) return;
      this.showOverlap(prepared);
      this.setStampEnabled(true);
      return;
    }

    let result: StampResult;
    try {
      result = await runStamp(this.bytes, prepared);
    } catch (e) {
      if (stale()) return;
      this.preview.reset();
      this.addWarning(`Could not stamp this PDF: ${errorMessage(e)}`, true);
      return;
    }
    if (stale()) return;
    this.stamped = result;
    for (const w of result.warnings) {
      this.addWarning(w.page !== undefined ? `Page ${w.page}: ${w.message}` : w.message, false);
    }

    // Opens the stamped bytes once; any page is drawn on request. Never rejects and never blocks Stamp.
    // 0 cover pages for now: task 9.4 passes `prepared.kit.cover ? 1 : 0` once the cover (9.3) lands.
    const previewDone = this.preview.show(result.bytes, 0, stale);
    await scanReady;
    if (stale()) return;
    this.showOverlap(prepared);
    this.setStampEnabled(true);
    await previewDone;
  }

  /**
   * Starts the overlap scan once per dialog, when the kit draws a band. Resolves when the scan is
   * finished (or was not needed). Never rejects: a scan that fails leaves `scan` null and skips the check.
   */
  private ensureScan(prepared: PreparedStamp): Promise<void> {
    // A kit that draws no band has nothing to check: no progress line, no message.
    const needed = this.needsCheck(prepared);
    this.statusEl.toggleClass('pdf-brand-kit-hidden', !needed);
    if (this.scan !== undefined || !this.bytes || !needed) return Promise.resolve();
    this.scanPromise ??= this.runScan(this.bytes);
    return this.scanPromise;
  }

  private needsCheck(prepared: PreparedStamp): boolean {
    return needsOverlapCheck(prepared, this.pre?.pageCount ?? 0);
  }

  private async runScan(bytes: Uint8Array): Promise<void> {
    this.skipScan = false;
    const status = this.statusEl;
    status.empty();
    const text = status.createSpan({ text: 'Checking pages for overlap…' });
    status.appendText(' ');
    const skip = status.createEl('button', { text: 'Skip check', cls: 'pdf-brand-kit-link-button' });
    skip.addEventListener('click', () => {
      this.skipScan = true;
      skip.disabled = true;
    });
    const scan = await readTextBoxes(bytes, {
      onProgress: (checked, total) => text.setText(`Checking pages for overlap… ${checked} of ${total}`),
      isStale: () => this.closed,
      shouldStop: () => this.skipScan || this.closed,
    });
    this.scan = scan;
    if (!this.closed) status.empty();
  }

  /** Lists the overlaps (one line per band, with its pages) and whether the check covered every page. */
  private showOverlap(prepared: PreparedStamp): void {
    if (!this.needsCheck(prepared)) {
      this.hasOverlap = false;
      return;
    }
    const scan = this.scan ?? null;
    const overlaps = overlapWarnings(prepared, scan);
    this.hasOverlap = overlaps.length > 0;
    for (const w of overlaps) {
      if (w.page !== undefined) this.addWarning(`Page ${w.page}: ${w.message}`, false);
      else this.addOverlapWarning(w);
    }
    const note = scanNote(scan);
    if (note) this.addWarning(note, false);
  }

  /** A grouped overlap warning; its page numbers are buttons that show that page in the preview. */
  private addOverlapWarning(w: StampWarning): void {
    // Without a stamped result there is no preview (a PDF over 10 MB), so the numbers stay plain text.
    const split = this.stamped && w.pages ? splitPageListMessage(w.message, w.pages) : null;
    if (!split) {
      this.addWarning(w.message, false);
      return;
    }
    const line = this.warningsEl.createDiv({ cls: 'pdf-brand-kit-warning' });
    line.appendText(split.prefix);
    for (const part of split.parts) {
      if (part.page === undefined) {
        line.appendText(part.text);
        continue;
      }
      const page = part.page;
      const link = line.createEl('button', {
        text: part.text,
        cls: 'pdf-brand-kit-page-link',
        attr: { type: 'button', 'aria-label': `Show page ${page} in the preview` },
      });
      link.addEventListener('click', () => this.preview.showInputPage(page));
    }
    line.appendText(split.suffix);
  }

  private addWarning(text: string, isError: boolean): void {
    this.warningsEl.createDiv({
      text,
      cls: isError ? 'pdf-brand-kit-error' : 'pdf-brand-kit-warning',
    });
  }

  private async doStamp(): Promise<void> {
    if (this.busy || !this.bytes || !this.prepared) return;
    this.busy = true;
    this.setStampEnabled(false);
    const bytes = this.bytes;
    const prepared = this.prepared;
    const progress = bytes.length > PROGRESS_NOTICE_BYTES ? new Notice('Stamping…', 0) : null;

    let out: TFile | null = null;
    let warnings: string[] = [];
    let stage: 'stamp' | 'write' = 'stamp';
    try {
      const result = this.stamped ?? (await runStamp(bytes, prepared));
      stage = 'write';
      if (this.overwrite && !this.isSigned() && this.source.kind === 'vault') {
        out = await overwriteOutput(this.plugin, this.source.file, result.bytes);
      } else {
        const folder = this.source.kind === 'vault' ? (this.source.file.parent?.path ?? '') : this.source.folder;
        const typed = sanitizeName(this.outputName.replace(/\.pdf$/i, ''));
        const base = typed === '' ? `${this.pdfBase}${this.plugin.settings.outputSuffix}`.trim() : typed;
        const path = await uniquePath(this.app, folder, base, '.pdf');
        out = await writeNewOutput(this.plugin, path, result.bytes);
      }
      warnings = [...prepared.notes, ...result.warnings.map((w) => w.message)];
    } catch (e) {
      // OutputError messages already say what happened to the original. Other failures happen
      // before anything is written over it, so "not changed" is true for them.
      const text =
        e instanceof OutputError
          ? e.message
          : `${stage === 'stamp' ? 'Could not stamp this PDF' : 'Could not write the stamped PDF'}: ${errorMessage(e)}. The original was not changed.`;
      new Notice(text, 10000);
      this.busy = false;
      this.setStampEnabled(true);
    } finally {
      progress?.hide();
    }
    if (!out) return;

    // The file is written: nothing below may report a failed stamp.
    if (!this.plugin.settings.tipDismissed) {
      try {
        this.plugin.settings.tipDismissed = true;
        await this.plugin.saveSettings();
      } catch {
        // The tip may show once more; not worth failing for.
      }
    }
    this.close();
    announceResult(this.plugin, out, warnings);
  }
}
