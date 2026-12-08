import { debounce, Modal, Notice, Platform, Setting, TFile } from 'obsidian';
import type { ButtonComponent, ToggleComponent } from 'obsidian';
import {
  NEW_OPEN_PASSWORD_PROMPT,
  PASSWORD_PROMPT,
  PDFJS_UNAVAILABLE_NOTE,
  ProtectPdfError,
  SIGNED_OVERWRITE_NOTE,
  SubmitGuard,
  checkPasswordInput,
  checksSkippedNote,
  coverState,
  featureState,
  ignoredPropertiesLine,
  copyProtection,
  keepsProtection,
  kitFilesMessage,
  mobileRunsChecks,
  overwriteRule,
  preflight,
  protectionRow,
  splitPageListMessage,
  stageAfterNewPassword,
  stageAfterUnlock,
  startStage,
  unlockPdf,
} from '../core';
import type { CopyProtection, KitFileProblem, PasswordStage, PreflightResult, StampResult, StampWarning } from '../core';
import type { KitSummary } from '../ports/kit-store';
import type BrandKitPlugin from './main';
import { trackModal, untrackModal } from './modal-registry';
import { brandProperty, getNoteInfo, matchKit, pickInitialKit } from './note-context';
import type { NoteInfo } from './note-context';
import { PREVIEW_MAX_BYTES, pdfJsAvailable } from './pdf-preview';
import type { TextBoxScan } from './pdf-preview';
import { StampPreview } from './stamp-preview';
import {
  MOBILE_PROGRESS_NOTICE,
  OutputError,
  PROGRESS_NOTICE_BYTES,
  announceResult,
  checkStamped,
  defaultOutputName,
  isSignedPdf,
  mobileLimitRefusal,
  mobileSizeRefusal,
  needsOverlapCheck,
  overlapWarnings,
  overwriteOutput,
  prepareStamp,
  preflightMessage,
  preflightUnlocked,
  protectStamped,
  readPdf,
  readTextBoxes,
  signedWarningText,
  scanNote,
  stampChecked,
  withShrink,
  writeNewOutput,
} from './stamp-service';
import type { CheckedStamp, PreparedStamp, ProtectedSource } from './stamp-service';
import { baseNameOf, errorMessage, isVaultFile, sanitizeName, uniquePath } from './vault-utils';

export type StampSource =
  | { kind: 'vault'; file: TFile }
  | { kind: 'disk'; name: string; bytes: Uint8Array; folder: string };

const TIP =
  "Tip: the default kit fits Obsidian's built-in export with Default margins. If you add a logo or use Minimal or None margins, increase the export margins or expect an overlap warning. If your export plugin prints its own header and footer, turn them off.";

/** One masked-field step of Flow 7: the password, or the new open password of D28. */
interface SecretStep {
  kind: 'password' | 'new-password';
  input: HTMLInputElement;
  messageEl: HTMLElement;
  button: ButtonComponent;
}

/** Stamp dialog (F5, F6, F10, F13, F24): kit picker, output options, multi-page preview with a pager. */
export class StampModal extends Modal {
  private kits: KitSummary[] = [];
  private kitId: string | null = null;
  /** The bytes every step works on: the PDF, or the unlocked copy of a protected one. */
  private bytes: Uint8Array | null = null;
  /** A protected PDF as read, until it is unlocked. Dropped with the password when the dialog closes. */
  private original: Uint8Array | null = null;
  private pre: PreflightResult | null = null;
  /** Set once a protected PDF is unlocked (Flow 7). Holds the typed password; memory only. */
  private protectedSource: ProtectedSource | null = null;
  /** The Protection row's toggle (on by default); `keepsProtection` applies the lock. */
  private keepProtection = true;
  /** One submit of a step at a time: a second click or Enter while `unlockPdf` runs does nothing. */
  private readonly stepGuard = new SubmitGuard();
  /** `finishUnlock` runs once: it builds the form, so a second run would build it twice. */
  private readonly finishGuard = new SubmitGuard();
  /** The password or new-open-password step that is on screen. */
  private step: SecretStep | null = null;
  /** The owner allows shrinking (D29); without it the toggle is off, disabled and noted. */
  private shrinkAllowed = true;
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
  /** Counts the overlap checks that were stopped from outside (the app went to the background, or a stamp problem): a check that began before the last stop must not set `scan`. */
  private scanEpoch = 0;
  /** The check that was stopped last, so a new one starts only once its pdf.js document is gone (one at a time, TRD §6.2). */
  private scanStopped: Promise<void> | null = null;
  /** A phone or tablet only (TRD §6.11): the app is in the background, so the optional work is stopped and `refresh()` waits. */
  private hidden = false;
  /** The document whose `visibilitychange` the dialog listens to; null on a computer, where no listener is added. */
  private visibilityDoc: Document | null = null;
  /** The state of the shrink toggle once the user touched it; null follows the kit and note value. */
  private shrinkChoice: boolean | null = null;
  private shrinkToggle: ToggleComponent | null = null;
  /** True while refresh() sets the toggle: Obsidian's setValue fires onChange, which must not count as a user choice. */
  private syncingShrink = false;
  /** The user pressed "Stamp without them" (a computer only, TRD §6.10): the kit files that are missing or unusable are let through for this kit. */
  private acceptKitFiles = false;

  private stepEl!: HTMLElement;
  private sourceEl!: HTMLElement;
  private ignoredEl!: HTMLElement;
  private coverEl!: HTMLElement;
  private nameFullEl!: HTMLElement;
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
    this.stepEl = this.contentEl.createDiv();
    // TRD §6.11: only on a phone or tablet, and only while this dialog is open (not a plugin-level listener).
    if (Platform.isMobileApp) {
      this.visibilityDoc = this.contentEl.doc;
      this.visibilityDoc.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    void this.init();
  }

  override onClose(): void {
    this.visibilityDoc?.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.visibilityDoc = null;
    this.scheduleRefresh.cancel();
    untrackModal(this);
    this.closed = true;
    this.gen++;
    this.preview?.dispose();
    this.dropSecrets();
    this.contentEl.empty();
  }

  private readonly onVisibilityChange = (): void => {
    if (this.closed || !this.visibilityDoc) return;
    if (this.visibilityDoc.visibilityState === 'hidden') this.pauseOptionalWork();
    else this.resumeOptionalWork();
  };

  /**
   * The app went to the background (an app switch or a screen lock), TRD §6.11. The optional work lets go of its
   * memory: the overlap check stops and its result is dropped, the pre-stamp result goes, and the preview document
   * is destroyed with its canvas. Kept: the PDF bytes (the unlocked ones for a protected PDF), the password, the
   * kit choice, the output name, the toggles and the user's page in the pager. A stamp in progress is left alone:
   * stopping during the write is worse than finishing it.
   */
  private pauseOptionalWork(): void {
    if (this.busy || this.hidden) return;
    this.hidden = true;
    this.gen++; // a refresh in flight stops at its next stale check
    this.stopScan(true);
    this.stamped = null;
    this.prepared = null;
    this.hasOverlap = false;
    this.setStampEnabled(false);
    this.preview?.reset();
  }

  /** Back in the foreground: what was stopped runs again, as after a change of kit (while the kit files message shows, this is Retry). */
  private resumeOptionalWork(): void {
    if (!this.hidden) return;
    this.hidden = false;
    if (!this.busy) void this.refresh(); // does nothing during the password step (`ready` is false)
  }

  /** Closing the dialog forgets the password, any new open password and the unlocked bytes (Flow 7, step 9). */
  private dropSecrets(): void {
    if (this.step) this.step.input.value = '';
    this.step = null;
    this.protectedSource = null;
    this.original = null;
    this.bytes = null;
    this.stamped = null;
    this.prepared = null;
    this.scan = undefined;
    this.scanPromise = null;
    this.scanStopped = null;
    // The Title of a protected PDF came out of the unlocked bytes. Only the title goes: an in-flight
    // stamp still reads the signature state through `isSigned()`.
    if (this.pre) this.pre = { ...this.pre, title: null };
  }

  private async init(): Promise<void> {
    // TRD §6.3, a phone or tablet: a PDF over the size limit is refused before it is read, with only Close.
    const tooLarge = this.source.kind === 'vault' ? mobileSizeRefusal(this.source.file.stat.size) : null;
    if (tooLarge) {
      this.showBlocked(tooLarge);
      return;
    }
    if (this.source.kind === 'vault' && !isVaultFile(this.app, this.source.file)) {
      this.messageEl.setText('This PDF is outside the vault, so it cannot be stamped here.');
      this.messageEl.addClass('pdf-brand-kit-error');
      this.addButtons(false);
      return;
    }
    let raw: Uint8Array;
    try {
      this.kits = await this.plugin.store.list();
      raw = this.source.kind === 'vault' ? await readPdf(this.app, this.source.file) : this.source.bytes;
      this.pre = await preflight(raw);
      this.info = this.source.kind === 'vault' ? getNoteInfo(this.app, this.source.file) : this.info;
    } catch (e) {
      if (this.closed) return;
      this.messageEl.setText(`Could not read this PDF. ${errorMessage(e)}`);
      this.messageEl.addClass('pdf-brand-kit-error');
      return;
    }
    if (this.closed) return;

    const problem = preflightMessage(this.pre) ?? mobileLimitRefusal(raw.length, this.pre.pageCount);
    if (problem) {
      // A phone or tablet refuses a PDF with too many pages here, before the password step (TRD §6.3).
      this.showBlocked(problem);
      return;
    }
    this.messageEl.empty();

    // Without a kit there is nothing to stamp with, so a protected PDF never collects a password first.
    if (this.kits.length === 0) {
      this.showNoKits();
      return;
    }

    // A protected PDF shows only its password step until it is unlocked (Flow 7).
    const start = startStage(this.pre);
    if (start.stage === 'plain') {
      this.bytes = raw;
      await this.showForm();
      return;
    }
    this.original = raw;
    if (start.stage === 'auto-unlock') await this.unlock('');
    else await this.applyStage(start);
  }

  private showNoKits(): void {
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
  }

  /** A message with only Close; nothing is written. */
  private showBlocked(message: string): void {
    this.stepGuard.leave();
    this.clearStep();
    this.original = null;
    this.bytes = null;
    this.protectedSource = null;
    this.messageEl.setText(message);
    this.messageEl.addClass('pdf-brand-kit-error');
    this.addButtons(false);
  }

  private clearStep(): void {
    this.step = null;
    this.stepEl.empty();
  }

  /** Puts the dialog into the step that `stage` names (see core/password-flow). */
  private async applyStage(stage: PasswordStage | { stage: 'password'; error: null }): Promise<void> {
    if (this.closed) return;
    switch (stage.stage) {
      case 'blocked':
        this.showBlocked(stage.message);
        return;
      case 'password':
      case 'new-password':
        this.showSecretStep(stage.stage, stage.error);
        return;
      case 'ready':
        // The step stays busy (no second Unlock or Continue) until finishUnlock replaces it with the form.
        this.setStepBusy(true);
        await this.finishUnlock();
        return;
    }
  }

  /** Builds the masked-field step once; a retry only changes its message and selects the text again. */
  private showSecretStep(kind: 'password' | 'new-password', error: string | null): void {
    this.stepGuard.leave(); // the user can act again
    if (this.step?.kind === kind) {
      this.setStepBusy(false);
      this.setStepMessage(error, 'error');
      this.step.input.focus();
      this.step.input.select();
      return;
    }
    this.clearStep();
    const el = this.stepEl;
    el.createEl('p', { text: kind === 'password' ? PASSWORD_PROMPT : NEW_OPEN_PASSWORD_PROMPT });
    let input!: HTMLInputElement;
    new Setting(el).setName(kind === 'password' ? 'Password' : 'New open password').addText((t) => {
      input = t.inputEl;
      input.type = 'password';
      input.autocomplete = 'off';
      input.spellcheck = false;
      // The keyboard's action key reads Go; Enter already presses Unlock or Continue (TRD §6.5).
      input.setAttribute('enterkeyhint', 'go');
    });
    const messageEl = el.createDiv({ attr: { role: 'alert' } });
    let button!: ButtonComponent;
    const submit = () => {
      if (input.disabled) return; // busy: a step is already running
      if (kind === 'password') void this.submitPassword(input.value);
      else void this.submitNewPassword(input.value);
    };
    new Setting(el)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => {
        button = b;
        b.setButtonText(kind === 'password' ? 'Unlock' : 'Continue').setCta().onClick(submit);
      });
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      submit();
    });
    this.step = { kind, input, messageEl, button };
    this.setStepMessage(error, 'error');
    input.focus();
  }

  private setStepMessage(text: string | null, tone: 'error' | 'busy'): void {
    const el = this.step?.messageEl;
    if (!el) return;
    el.empty();
    el.toggleClass('pdf-brand-kit-error', tone === 'error');
    el.toggleClass('pdf-brand-kit-muted', tone === 'busy');
    if (text) el.setText(text);
  }

  private setStepBusy(busy: boolean): void {
    if (!this.step) return;
    this.step.input.disabled = busy;
    this.step.button.setDisabled(busy);
  }

  private async submitPassword(typed: string): Promise<void> {
    const empty = checkPasswordInput(typed);
    if (empty) {
      this.setStepMessage(empty, 'error');
      return;
    }
    await this.unlock(typed);
  }

  /** Flow 7, step 3: "Unlocking…", then the step that `unlockPdf`'s answer calls for. */
  private async unlock(typed: string): Promise<void> {
    const original = this.original;
    const info = this.pre?.encryption;
    if (!original || !info || !this.stepGuard.enter()) return;
    this.setStepBusy(true);
    // The password step shows it inline; an owner-only file has no step, so the dialog's message line does.
    if (this.step) this.setStepMessage('Unlocking…', 'busy');
    else this.messageEl.setText('Unlocking…');
    const result = await unlockPdf(original, typed);
    if (this.closed) return;
    this.messageEl.empty();
    const next = stageAfterUnlock(info, result);
    if (result.ok) {
      // Kept for the stamp and the write; `passwordKind` 'none' cannot happen for a protected file.
      this.bytes = result.bytes;
      this.protectedSource = {
        info,
        password: typed,
        passwordKind: result.passwordKind === 'owner' ? 'owner' : 'user',
        newOpenPassword: null,
      };
    }
    await this.applyStage(next);
  }

  /** Flow 7, step 5 (D28): the plan is `outputProtectionFor`'s; the owner password is refused as the new one. */
  private async submitNewPassword(value: string): Promise<void> {
    const source = this.protectedSource;
    if (!source || !this.stepGuard.enter()) return;
    this.setStepBusy(true);
    const next = stageAfterNewPassword(source.info, source.password, source.passwordKind, value);
    if (next.stage === 'ready') source.newOpenPassword = value;
    await this.applyStage(next);
  }

  /** The PDF is unlocked: read the unlocked bytes again (signatures, page count, Title) and show the normal dialog. */
  private async finishUnlock(): Promise<void> {
    const source = this.protectedSource;
    const unlocked = this.bytes;
    if (!source || !unlocked || !this.finishGuard.enter()) return; // one run: it builds the form
    this.original = null; // the retries are over
    const pre = await preflightUnlocked(unlocked, source.info);
    if (this.closed) return;
    this.pre = pre;
    // A protected PDF may not give its page count before it is unlocked: the page limit is checked again here.
    const refusal = pre.error ?? mobileLimitRefusal(0, pre.pageCount);
    if (refusal !== null) {
      this.showBlocked(refusal);
      return;
    }
    this.clearStep();
    await this.showForm();
  }

  /** The normal dialog (Flow 2, step 3), once the bytes can be read. */
  private async showForm(): Promise<void> {
    if (this.closed) return;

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

  /** The typed name without `.pdf`, as the file is written (before any " 2" for a taken name); an empty one falls back to the default. */
  private outputBaseName(): string {
    const typed = sanitizeName(this.outputName.replace(/\.pdf$/i, ''));
    return typed === '' ? `${this.pdfBase}${this.plugin.settings.outputSuffix}`.trim() : typed;
  }

  /** The complete file name for the line under the Output name field. */
  private resultingFileName(): string {
    return `${this.outputBaseName()}.pdf`;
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
        this.acceptKitFiles = false; // the files of another kit are not accepted by the answer for this one
        this.shrinkChoice = null; // a new kit brings its own default
        this.gen++; // a refresh still running for the old kit must not touch the form
        this.coverEl.addClass('pdf-brand-kit-hidden'); // the old kit's cover line must not stay during the debounce
        this.scheduleRefresh();
        this.setStampEnabled(false);
      });
    });
    this.sourceEl = el.createDiv({ cls: 'pdf-brand-kit-muted pdf-brand-kit-source' });
    // One muted line under the source line: the `brand-*` note properties this version does not use.
    this.ignoredEl = el.createDiv({ cls: 'pdf-brand-kit-muted pdf-brand-kit-hidden' });

    const nameRow = new Setting(el).setName('Output name');
    nameRow.settingEl.addClass('pdf-brand-kit-wide-text-row');
    nameRow.addText((t) => {
      t.setValue(this.outputName).onChange((v) => {
        this.outputName = v;
        this.nameFullEl.setText(this.resultingFileName());
      });
    });
    // The field is one line, so a long name scrolls inside it: this line shows the whole file name, wrapped.
    this.nameFullEl = el.createDiv({ cls: 'pdf-brand-kit-muted pdf-brand-kit-name-full' });
    this.nameFullEl.setText(this.resultingFileName());

    // Per stamp: the default is the kit value with the note override; it does not change the kit.
    // D29: without the owner's annotate permission it is off, disabled and says why.
    const features = featureState(this.protectedSource?.info ?? null, { cover: false });
    this.shrinkAllowed = features.shrinkAllowed;
    const shrinkSetting = new Setting(el).setName('Shrink content to make room');
    if (features.shrinkNote) shrinkSetting.setDesc(features.shrinkNote);
    shrinkSetting.addToggle((t) => {
      this.shrinkToggle = t;
      if (!features.shrinkAllowed) t.setDisabled(true);
      t.onChange((v) => {
        if (this.syncingShrink) return;
        this.shrinkChoice = v;
        this.gen++; // a refresh still running for the old value must not enable Stamp
        this.scheduleRefresh();
        this.setStampEnabled(false);
      });
    });

    // "Adds a cover page": filled in by refresh() from the resolved kit (kit file, note overrides, D29).
    this.coverEl = el.createDiv({ cls: 'pdf-brand-kit-muted pdf-brand-kit-hidden' });

    // A phone or tablet has no Overwrite original row, whatever the synced setting says (D41, TRD §6.6).
    if (!Platform.isMobileApp && this.plugin.settings.allowOverwrite && this.source.kind === 'vault' && isVaultFile(this.app, this.source.file)) {
      const rule = overwriteRule({ protectedSource: this.protectedSource !== null, signed: this.isSigned() }, SIGNED_OVERWRITE_NOTE);
      if (rule.disabled) {
        // A protected or signed PDF is never overwritten, so its original is kept (D13).
        new Setting(el)
          .setName('Overwrite original')
          .setDesc(rule.note ?? '')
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

    // Protection row (Flow 7, step 6): on by default; it cannot be turned off when the source restricts anything (D12).
    const source = this.protectedSource;
    if (source) {
      const row = protectionRow(source.info, source.newOpenPassword !== null);
      new Setting(el)
        .setName('Keep password protection')
        .setDesc(row.note ? `${row.text} ${row.note}` : row.text)
        .addToggle((t) => {
          t.setValue(true).onChange((v) => {
            this.keepProtection = keepsProtection(source.info, v);
          });
          if (row.locked) t.setDisabled(true);
        });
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
    // While the app is in the background (a phone or tablet), nothing optional runs; `resumeOptionalWork` calls this again.
    if (!this.ready || this.closed || this.hidden || !this.bytes || !this.kitId) return;
    const bytes = this.bytes;
    const gen = ++this.gen;
    const stale = () => gen !== this.gen || this.closed;
    this.stamped = null;
    this.prepared = null;
    this.hasOverlap = false;
    this.setStampEnabled(false);
    this.warningsEl.empty();
    this.coverEl.addClass('pdf-brand-kit-hidden'); // shown again once the resolved kit is known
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
      this.coverEl.addClass('pdf-brand-kit-hidden'); // no resolved kit, so no cover claim
      this.addWarning(`Could not load this kit: ${errorMessage(e)}`, true);
      return;
    }
    if (stale()) return;
    // The toggle starts at the kit value (with the note override) and keeps the user's choice after that.
    // D29: when the owner forbids it, shrink is off whatever the kit, the note or the user says.
    const shrink = this.shrinkAllowed ? (this.shrinkChoice ?? prepared.kit['shrink-content']) : false;
    this.syncingShrink = true;
    try {
      this.shrinkToggle?.setValue(shrink);
    } finally {
      this.syncingShrink = false;
    }
    prepared = withShrink(prepared, shrink);
    // Cover (D29): `coverState` switches the kit's cover off for a source whose owner forbids inserting
    // pages (the same `restrictKit` the stamp service applies), says so in a note, and claims "Adds a
    // cover page" only for a cover that is really stamped. It is read from the kit after the note overrides.
    const source = this.protectedSource;
    const cover = coverState(source?.info ?? null, prepared.kit, this.pre?.pageCount ?? 0);
    if (source) prepared = { ...prepared, kit: cover.kit };
    const coverPages = cover.coverPages;
    this.coverEl.setText(cover.line ?? '');
    this.coverEl.toggleClass('pdf-brand-kit-hidden', cover.line === null);
    this.prepared = prepared;
    this.sourceEl.setText(this.describeSource());
    const ignoredLine = ignoredPropertiesLine(prepared.ignored);
    this.ignoredEl.setText(ignoredLine ?? '');
    this.ignoredEl.toggleClass('pdf-brand-kit-hidden', ignoredLine === null);
    // While a kit file problem stops the stamp (D40), its message says what the notes of those files would say.
    const stopped = !this.acceptKitFiles && prepared.kitFileProblems.length > 0;
    for (const note of prepared.notes) {
      if (!stopped || !prepared.kitFileNotes.includes(note)) this.addWarning(note, false);
    }
    if (cover.note) this.addWarning(cover.note, false);

    if (prepared.errors.length > 0) {
      this.preview.reset();
      this.statusEl.addClass('pdf-brand-kit-hidden');
      for (const err of prepared.errors) this.addWarning(`${err.key}: ${err.message}`, true);
      if (stopped) {
        // A kit with errors and a kit file problem at once says both. The kit files message has the Edit kit… button,
        // so the row below is not added twice; "Stamp without them" is not offered while the kit itself is invalid.
        this.showKitFilesMessage(prepared.kitFileProblems, false);
        return;
      }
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
    // TRD §6.10, step 1: a kit file that is missing or unusable stops everything: no overlap check, no
    // pre-stamp, no preview, and Stamp stays off until Retry finds the files usable.
    if (stopped) {
      this.preview.reset();
      this.statusEl.addClass('pdf-brand-kit-hidden');
      this.showKitFilesMessage(prepared.kitFileProblems);
      return;
    }

    // A phone or tablet (TRD §6.3): above the check limit there is no overlap check, no pre-stamp and no
    // preview, only a note, and Stamp is on at once (the stamp itself still checks the kit files when Stamp is pressed).
    const mobile = Platform.isMobileApp;
    if (mobile && !mobileRunsChecks(bytes.length)) {
      this.statusEl.addClass('pdf-brand-kit-hidden');
      this.preview.reset();
      this.addWarning(checksSkippedNote(), false);
      this.setStampEnabled(true);
      return;
    }
    // Without pdf.js ({P4}: the platform flag, or a load that failed this session) there is no overlap check and
    // no preview: a note says so, the pre-stamp still runs for the fit warnings, and nothing waits for pdf.js.
    let pdfJs = true;
    if (mobile) {
      pdfJs = await pdfJsAvailable();
      if (stale()) return;
      if (!pdfJs) {
        this.statusEl.addClass('pdf-brand-kit-hidden');
        this.preview.reset();
        this.addWarning(PDFJS_UNAVAILABLE_NOTE, false);
      }
    }

    // Overlap check on the INPUT, so it also works when the preview is skipped. The kit is loaded
    // fresh from kit.md on every refresh (prepareStamp); only the input's text boxes are cached.
    // On a computer the scan runs next to the stamp and the preview; Stamp stays disabled until it ends.
    // On a phone or tablet it ends first: only one pdf.js document exists at a time (TRD §6.2, §6.3).
    const scanReady = pdfJs ? this.ensureScan(prepared) : Promise.resolve();
    if (mobile) {
      await scanReady;
      if (stale()) return;
    }

    if (!mobile && bytes.length > PREVIEW_MAX_BYTES) {
      this.preview.reset('Preview skipped: this PDF is larger than 10 MB.');
      await scanReady;
      if (stale()) return;
      this.showOverlap(prepared);
      this.setStampEnabled(true);
      return;
    }

    let checkedStamp: CheckedStamp;
    try {
      // The preview reads this unprotected stamp of the unlocked bytes: pdf.js never gets a password.
      checkedStamp = await stampChecked(bytes, prepared, source, this.acceptKitFiles);
    } catch (e) {
      if (stale()) return;
      this.preview.reset();
      this.addWarning(`Could not stamp this PDF: ${errorMessage(e)}`, true);
      return;
    }
    if (stale()) return;
    // TRD §6.10, step 2: the stamp found a kit file it cannot use. The result is dropped; nothing is written.
    // On a computer the overlap check may still be running beside the stamp: it stops, and its progress line and
    // Skip check go, because nothing can be stamped until Retry finds the files usable.
    const result = checkedStamp.result;
    if (!result) {
      this.preview.reset();
      this.stopScan(false);
      this.showKitFilesMessage(checkedStamp.problems);
      return;
    }
    // "Stamp without them" and a logo that cannot be embedded: the stamp left the logo out and added a note.
    for (const note of checkedStamp.prepared.notes.slice(prepared.notes.length)) this.addWarning(note, false);
    prepared = checkedStamp.prepared;
    this.prepared = prepared;
    this.stamped = result;
    for (const w of result.warnings) {
      if (w.code === 'band-fit') this.addOverlapWarning(w); // grouped: clickable page numbers
      else this.addWarning(w.page !== undefined ? `Page ${w.page}: ${w.message}` : w.message, false);
    }

    // Opens the stamped bytes once; any page is drawn on request. Never rejects and never blocks Stamp.
    // The cover pushes every page of the PDF back by one; warning page numbers stay the PDF's own and
    // the pager adds the offset. It comes from the kit after `restrictKit`, so it matches the stamped bytes.
    const previewDone = pdfJs ? this.preview.show(result.bytes, coverPages, stale) : Promise.resolve();
    await scanReady;
    if (stale()) return;
    if (pdfJs) this.showOverlap(prepared);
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
    if (!this.scanPromise) {
      const bytes = this.bytes;
      const epoch = this.scanEpoch;
      const previous = this.scanStopped; // a check that was stopped has to be gone first: one pdf.js document at a time
      this.scanStopped = null;
      this.scanPromise = (async () => {
        await previous;
        await this.runScan(bytes, epoch);
      })();
    }
    return this.scanPromise;
  }

  /**
   * Stops the overlap check from outside and hides its progress line. A running check is stopped and dropped (a
   * new one starts in full, after this one has let go of pdf.js). A finished one is dropped only with
   * `dropFinished` (the background, TRD §6.11); a kit file problem keeps it, so Retry does not read the pages twice.
   */
  private stopScan(dropFinished: boolean): void {
    const running = this.scan === undefined && this.scanPromise !== null;
    if (!running && !dropFinished) return;
    this.scanEpoch++;
    if (running) this.scanStopped = this.scanPromise;
    this.scan = undefined;
    this.scanPromise = null;
    this.statusEl?.empty();
    this.statusEl?.addClass('pdf-brand-kit-hidden');
  }

  private needsCheck(prepared: PreparedStamp): boolean {
    return needsOverlapCheck(prepared, this.pre?.pageCount ?? 0);
  }

  private async runScan(bytes: Uint8Array, epoch: number): Promise<void> {
    // Stopped from outside, by the background or a kit file problem, before it began (the check it waited for was the last one).
    const dead = () => this.closed || epoch !== this.scanEpoch;
    if (dead()) return;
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
      isStale: dead,
      shouldStop: () => this.skipScan || this.hidden || dead(),
    });
    // The dialog closed (it dropped the unlocked content; keep nothing derived from it), or the check was stopped
    // from outside: its partial result is dropped.
    if (dead()) return;
    this.scan = scan;
    status.empty();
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

  /**
   * The kit files message of APP-FLOW §2.7 (Flow 13) in the Warnings area, as an error, with Retry and Edit kit…,
   * and "Stamp without them" on a computer only (D40). Stamp stays off: Retry reads `kit.md` and the files again.
   */
  private showKitFilesMessage(problems: readonly KitFileProblem[], canAccept = true): void {
    this.setStampEnabled(false);
    const box = this.warningsEl.createDiv({ attr: { role: 'alert' } });
    for (const line of kitFilesMessage(problems)) box.createDiv({ text: line, cls: 'pdf-brand-kit-error' });
    const row = box.createDiv();
    row.createEl('button', { text: 'Retry' }).addEventListener('click', () => void this.refresh());
    const id = this.kitId;
    row.createEl('button', { text: 'Edit kit…' }).addEventListener('click', () => {
      this.close();
      if (id) this.plugin.openKitEditor(id);
    });
    if (canAccept && !Platform.isMobileApp) {
      row.createEl('button', { text: 'Stamp without them' }).addEventListener('click', () => {
        this.acceptKitFiles = true;
        void this.refresh();
      });
    }
    box.scrollIntoView({ block: 'nearest' });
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
    // A phone or tablet shows the notice for every stamp (the system may end the app during it); a computer, above 5 MB.
    const progress = Platform.isMobileApp
      ? new Notice(MOBILE_PROGRESS_NOTICE, 0)
      : bytes.length > PROGRESS_NOTICE_BYTES
        ? new Notice('Stamping…', 0)
        : null;

    let out: TFile | null = null;
    let warnings: string[] = [];
    let notes = prepared.notes;
    const source = this.protectedSource;
    const keep = this.keepProtection;
    let protection: CopyProtection = 'none';
    let stage: 'stamp' | 'write' = 'stamp';
    try {
      // TRD §6.10: a kit file problem stops the stamp here too, before anything is written. The problem can
      // show only now (above the preview limit, where nothing was stamped ahead), or the dialog's result can
      // carry a warning that names a kit file. Stamp stays off until Retry.
      const accept = this.acceptKitFiles;
      const checkedStamp = this.stamped
        ? checkStamped(this.stamped, prepared, accept)
        : await stampChecked(bytes, prepared, source, accept);
      const result = checkedStamp.result;
      if (!result) {
        this.stamped = null;
        this.busy = false;
        this.showKitFilesMessage(checkedStamp.problems);
        return;
      }
      notes = checkedStamp.prepared.notes;
      // Stamped bytes, keep protection?, protectPdf, then the write. A ProtectPdfError leaves nothing written.
      let outBytes = result.bytes;
      if (source) {
        outBytes = await protectStamped(result.bytes, source, keep);
        protection = copyProtection(source.info, keep);
      }
      stage = 'write';
      // A protected or signed PDF is never overwritten (D13), whatever the toggle says.
      if (this.overwrite && !Platform.isMobileApp && !source && !this.isSigned() && this.source.kind === 'vault') {
        out = await overwriteOutput(this.plugin, this.source.file, outBytes);
      } else {
        const folder = this.source.kind === 'vault' ? (this.source.file.parent?.path ?? '') : this.source.folder;
        const path = await uniquePath(this.app, folder, this.outputBaseName(), '.pdf');
        out = await writeNewOutput(this.plugin, path, outBytes);
      }
      warnings = [...notes, ...result.warnings.map((w) => w.message)];
    } catch (e) {
      // OutputError messages already say what happened to the original. A ProtectPdfError carries its
      // own fixed message (no password, no library text). Other failures happen before anything is
      // written over the original, so "not changed" is true for them.
      const text =
        e instanceof OutputError || e instanceof ProtectPdfError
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
    announceResult(this.plugin, out, warnings, protection);
  }
}
