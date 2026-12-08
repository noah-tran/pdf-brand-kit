import { Notice, Platform } from 'obsidian';
import type { TFile } from 'obsidian';
import type { App } from 'obsidian';
import {
  KitFileError,
  MODIFY_DENIED_MESSAGE,
  PROTECT_FAILED_MESSAGE,
  ProtectPdfError,
  UNREADABLE_PDF_MESSAGE,
  applyNoteOverrides,
  featurePermissions,
  findBandOverlaps,
  isSigned,
  incompleteCheckMessage,
  kitFileProblemsFromWarnings,
  keepsProtection,
  kitDrawsBands,
  mobileRefusal,
  mobileRefusalMessage,
  outputProtectionFor,
  preflight,
  protectFailureMessage,
  protectPdf,
  resolveTitle,
  restrictKit,
  resultNoticeText,
  signatureWarning,
  stampPdf,
  validateKit,
} from '../core';
import type {
  CopyProtection,
  EncryptionInfo,
  FieldError,
  Kit,
  KitFileKey,
  KitFileProblem,
  PasswordKind,
  PreflightResult,
  StampAssets,
  StampContext,
  StampOptions,
  StampResult,
  StampWarning,
} from '../core';
import type BrandKitPlugin from './main';
import { STAMPING_PAUSED_MESSAGE, stampingPaused } from './mobile';
import { getNoteInfo } from './note-context';
import { extractTextBoxes } from './pdf-preview';
import type { ExtractOptions, TextBoxScan } from './pdf-preview';
import type { NoteInfo } from './note-context';
import {
  errorMessage,
  formatNow,
  isSafeRelativePath,
  isVaultFile,
  joinPath,
  sanitizeName,
  toArrayBuffer,
  trashOrThrow,
  uniquePath,
} from './vault-utils';

/** Files above this size show a "Stamping…" notice. */
export const PROGRESS_NOTICE_BYTES = 5 * 1024 * 1024;

/** The "Stamping…" notice of every stamp on a phone or tablet (APP-FLOW §2.7); a computer keeps the 5 MB rule and "Stamping…". */
export const MOBILE_PROGRESS_NOTICE = 'Stamping… Keep Obsidian open until it is done.';

/**
 * A failure while writing the output. The message already says what happened to the
 * original file, so callers show it as is.
 */
export class OutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OutputError';
  }
}

/**
 * On a phone or tablet only (TRD §6.3): the refusal text for a file that is over the size limit, or null.
 * It looks at the size the vault reports (`TFile.stat.size`), so it runs before the file is read.
 */
export function mobileSizeRefusal(sizeBytes: number): string | null {
  if (!Platform.isMobileApp) return null;
  const refusal = mobileRefusal(sizeBytes);
  return refusal ? mobileRefusalMessage(refusal) : null;
}

/**
 * On a phone or tablet only (TRD §6.3): the refusal text for a PDF that is over the size limit or has too
 * many pages, or null. Used once the file is read and `preflight` has counted the pages. `sizeBytes` 0 checks
 * the pages alone (the unlocked copy of a protected PDF: its size is not the size of the file in the vault).
 */
export function mobileLimitRefusal(sizeBytes: number, pageCount: number): string | null {
  if (!Platform.isMobileApp) return null;
  const refusal = mobileRefusal(sizeBytes, pageCount);
  return refusal ? mobileRefusalMessage(refusal) : null;
}

export interface PreparedStamp {
  kit: Kit;
  /** Override keys applied from note properties. */
  applied: string[];
  /** `brand-*` note properties this version does not use (an override of a newer version, or a value of the wrong type). */
  ignored: string[];
  assets: StampAssets;
  ctx: StampContext;
  /** Validation errors; stamping is blocked while there are any. */
  errors: FieldError[];
  readOnly: boolean;
  /** Non-fatal problems found while loading assets (for example a missing logo). */
  notes: string[];
  /** TRD §6.10, step 1: the kit files the stamp would use that are missing or unusable. The stamp stops on these (D40). */
  kitFileProblems: KitFileProblem[];
  /** The notes of 0.2.1 that `kitFileProblems` account for: a subset of `notes`, so a dialog that stops on them does not say it twice. */
  kitFileNotes: string[];
}

/**
 * User-facing message for a PDF that cannot be read, or null if it is fine. A password-protected PDF
 * is not a problem here: the dialog's password step (Flow 7) handles it, so it never gets a message.
 */
export function preflightMessage(pre: PreflightResult): string | null {
  return pre.error !== null ? UNREADABLE_PDF_MESSAGE : null;
}

/**
 * A password-protected source after it was unlocked (Flow 7). Held in the dialog's memory only and
 * dropped when it closes; pdf.js and the preview never receive the password.
 */
export interface ProtectedSource {
  info: EncryptionInfo;
  /** What the user typed to unlock (`''` for a file with owner restrictions only). */
  password: string;
  /** Which password it was (D28); the owner password is never handed on as the copy's open password. */
  passwordKind: PasswordKind;
  /** D28: the open password chosen for the copy after the owner password was typed. */
  newOpenPassword: string | null;
}

/**
 * Preflight of the unlocked bytes, for the dialog of a protected PDF: page count, Title and, above
 * all, `detectSignatures` run on the unlocked file, so a signed and protected PDF still gets the signed
 * warning. It stays `encrypted: true` with the source's `encryption`, which is what makes that warning
 * say "makes the signature invalid" (the output is a full rewrite, see `signedSaveIsIncremental`).
 */
export async function preflightUnlocked(unlocked: Uint8Array, info: EncryptionInfo): Promise<PreflightResult> {
  const inner = await preflight(unlocked);
  const error = inner.error ?? (inner.encrypted ? UNREADABLE_PDF_MESSAGE : null);
  return { ...inner, encrypted: true, encryption: info, error };
}

/**
 * D14: a signed, unprotected PDF is saved as an incremental update, so the signed revision stays an
 * exact prefix of the output. A protected PDF is not: it is unlocked, stamped and protected again,
 * which rewrites the whole file and invalidates the signature (the warning says so).
 *
 * `pre.encrypted` stays true for an unlocked PDF (`preflightUnlocked`), so this is false for it, and
 * `stampUnlocked` passes `{ incremental: false }` to `stampPdf`.
 */
export function signedSaveIsIncremental(pre: PreflightResult): boolean {
  return !pre.encrypted;
}

/** True when the PDF carries a digital signature or a certification. */
export function isSignedPdf(pre: PreflightResult): boolean {
  return isSigned(pre.signatures);
}

/** The signature warning for the stamp dialog, or null for an unsigned PDF. */
export function signedWarningText(pre: PreflightResult): string | null {
  return signatureWarning(pre.signatures, signedSaveIsIncremental(pre));
}

/**
 * Loads a kit, applies note overrides, reads the logo and builds the stamp context.
 * `pdfTitle` is the PDF's Title metadata; it is the `{title}` fallback when no note matches.
 */
export async function prepareStamp(
  plugin: BrandKitPlugin,
  kitId: string,
  info: NoteInfo,
  pdfBaseName: string,
  pdfTitle: string | null,
): Promise<PreparedStamp> {
  const loaded = await plugin.store.load(kitId);
  const merged = applyNoteOverrides(loaded.kit, info.properties);
  const kit = merged.kit;
  const errors: FieldError[] = validateKit(kit);

  const assets: StampAssets = {};
  const notes: string[] = [];
  for (const e of loaded.errors) {
    notes.push(`Kit field "${e.key}" was invalid and the default was used. ${e.message}`);
  }

  // TRD §6.10, step 1: every kit file the stamp would use is checked here, before any stamp work. Each
  // problem is kept (the dialog stops on it) and keeps the note of 0.2.1, so "Stamp without them" reports
  // exactly what 0.2.1 reported. `kitFileNotes` is the part of `notes` that the problems account for.
  const kitFileProblems: KitFileProblem[] = [];
  const kitFileNotes: string[] = [];
  const checked = async (key: KitFileKey, path: string): Promise<Uint8Array | undefined> => {
    const read = await readKitFile(plugin, kitId, key, path);
    if (read.problem) {
      kitFileProblems.push(read.problem);
      const note = kitFileNote(read.problem);
      if (note) {
        notes.push(note);
        kitFileNotes.push(note);
      }
    }
    return read.bytes;
  };

  if (kit.logo !== '' && kit['logo-position'] !== 'none') {
    const bytes = await checked('logo', kit.logo);
    if (bytes) {
      assets.logo = bytes;
      assets.logoType = imageTypeOf(kit.logo) ?? 'png';
    }
  }

  // The watermark image replaces the text (D19), so without the file there is no watermark at all.
  if (kit.watermark && kit['watermark-image'] !== '') {
    const bytes = await checked('watermark-image', kit['watermark-image']);
    if (bytes) {
      assets.watermarkImage = bytes;
      assets.watermarkImageType = imageTypeOf(kit['watermark-image']) ?? 'png';
    }
  }

  const format = kit['date-format'].trim() === '' ? 'YYYY-MM-DD' : kit['date-format'];
  // Letterhead templates (ADR-0008): read like the logo. A template that is not there, cannot be read or
  // is not a PDF is a problem here; one that needs a password, has an empty first page or cannot be read
  // as a PDF is found by the stamp (step 2), which says why in its warnings.
  for (const key of ['letterhead', 'letterhead-first'] as const) {
    const path = kit[key];
    if (path === '') continue;
    // Page 1 has no letterhead at all when `first-page-letterhead` is off, so its template is not read.
    if (key === 'letterhead-first' && !kit['first-page-letterhead']) continue;
    // The same file for both keys is read, and noted, once: the stamp embeds it once too.
    if (key === 'letterhead-first' && path === kit.letterhead) {
      assets.letterheadFirst = assets.letterhead;
      continue;
    }
    const bytes = await checked(key, path);
    if (!bytes) continue;
    if (key === 'letterhead') assets.letterhead = bytes;
    else assets.letterheadFirst = bytes;
  }

  const ctx: StampContext = {
    title: resolveTitle(info.title, pdfTitle, pdfBaseName),
    date: formatNow(format),
    file: pdfBaseName,
    properties: info.properties,
  };
  return {
    kit,
    applied: merged.applied,
    ignored: merged.ignored,
    assets,
    ctx,
    errors,
    readOnly: loaded.readOnly,
    notes,
    kitFileProblems,
    kitFileNotes,
  };
}

/** `png` or `jpg` for a file name that ends in .png, .jpg or .jpeg; otherwise null. */
function imageTypeOf(path: string): 'png' | 'jpg' | null {
  const lower = path.toLowerCase();
  if (lower.endsWith('.png')) return 'png';
  return lower.endsWith('.jpg') || lower.endsWith('.jpeg') ? 'jpg' : null;
}

/**
 * Step 1 for one kit file (TRD §6.10), in this order: the file type, then "is it in the vault on this
 * device" (`vault.adapter.exists`), then the read, then "is it empty". An empty file's bytes are still
 * returned: the stamp skips it as 0.2.1 did.
 */
async function readKitFile(
  plugin: BrandKitPlugin,
  kitId: string,
  key: KitFileKey,
  path: string,
): Promise<{ bytes?: Uint8Array; problem?: KitFileProblem }> {
  const problem = (reason: KitFileProblem['reason']): { problem: KitFileProblem } => ({ problem: { key, path, reason } });
  const isImage = key === 'logo' || key === 'watermark-image';
  if (isImage ? imageTypeOf(path) === null : !path.toLowerCase().endsWith('.pdf')) return problem('wrong-type');
  // An unsafe path is not looked up: `readAsset` refuses it below.
  if (isSafeRelativePath(path)) {
    let there: boolean;
    try {
      there = await plugin.app.vault.adapter.exists(joinPath(plugin.store.folderPath(kitId), path));
    } catch {
      return problem('unreadable');
    }
    if (!there) return problem('missing');
  }
  let bytes: Uint8Array;
  try {
    bytes = await plugin.store.readAsset(kitId, path);
  } catch {
    return problem('unreadable');
  }
  return bytes.length === 0 ? { bytes, ...problem('empty') } : { bytes };
}

/**
 * The note that 0.2.1 showed for a kit file that was left out. An empty file had none (the stamp skips
 * it without a word), and nothing is invented for it here: "Stamp without them" gives the 0.2.1 output.
 */
function kitFileNote(problem: KitFileProblem): string | null {
  const { key, path, reason } = problem;
  if (reason === 'empty') return null;
  const wrongType = reason === 'wrong-type';
  switch (key) {
    case 'logo':
      return wrongType ? `The logo is not a PNG or JPG file, so it was skipped: ${path}` : `Logo file not found, so it was skipped: ${path}`;
    case 'watermark-image':
      return wrongType
        ? `The watermark image is not a PNG or JPG file, so no watermark was drawn: ${path}`
        : `Watermark image file not found, so no watermark was drawn: ${path}`;
    case 'letterhead':
    case 'letterhead-first': {
      const label = key === 'letterhead' ? 'Letterhead' : 'First-page letterhead';
      return wrongType ? `${label} is not a PDF file, so it was skipped: ${path}` : `${label} file not found, so it was skipped: ${path}`;
    }
  }
}

/**
 * The same stamp with shrink forced on or off (the dialog's per-stamp toggle). The stamp, the
 * preview and the overlap check all read the kit's shrink-content value, so they stay in step.
 */
export function withShrink(prepared: PreparedStamp, shrink: boolean): PreparedStamp {
  if (prepared.kit['shrink-content'] === shrink) return prepared;
  return { ...prepared, kit: { ...prepared.kit, 'shrink-content': shrink } };
}

/**
 * Text boxes of the input's pages for the overlap check, read within the time budget (D20);
 * null when they cannot be read, which skips the check.
 */
export async function readTextBoxes(bytes: Uint8Array, options: ExtractOptions = {}): Promise<TextBoxScan | null> {
  try {
    return await extractTextBoxes(bytes, options);
  } catch {
    return null;
  }
}

/** Whether the overlap check has anything to look at: the kit must draw a header or a footer. */
export function needsOverlapCheck(prepared: PreparedStamp, pageCount: number): boolean {
  return kitDrawsBands(overlapKit(prepared), pageCount);
}

/** A logo that did not load (or has no bytes) is not drawn, as in stampPdf, so it does not count as band content either. */
function overlapKit(prepared: PreparedStamp): Kit {
  return prepared.assets.logo?.length ? prepared.kit : { ...prepared.kit, logo: '' };
}

/**
 * Overlap warnings for a prepared kit on the pages that were read: one per band, with the
 * pages listed. With shrink on (kit, note or dialog toggle) the boxes are mapped with the shrink
 * map first. Any failure skips the check.
 */
export function overlapWarnings(prepared: PreparedStamp, scan: TextBoxScan | null): StampWarning[] {
  if (!scan) return [];
  try {
    return findBandOverlaps(overlapKit(prepared), scan.pages, { totalPages: scan.total });
  } catch {
    return [];
  }
}

/** "Checked N of M pages (time limit)" and the like; null when every page was checked or the check was skipped. */
export function scanNote(scan: TextBoxScan | null): string | null {
  return scan ? incompleteCheckMessage(scan) : null;
}

/** `options.incremental` is left to `stampPdf`, which saves a signed or certified input incrementally. */
export function runStamp(input: Uint8Array, prepared: PreparedStamp, options?: StampOptions): Promise<StampResult> {
  return stampPdf(input, prepared.kit, prepared.assets, prepared.ctx, options);
}

/**
 * Stamps the bytes the dialog works on: the PDF itself, or the unlocked copy of a protected one. The
 * result is never protected (the preview reads it); `protectStamped` does that at write time.
 *
 * For a protected source this is where the owner's permissions are enforced, whatever the dialog
 * shows (D12, D29): no stamp without modify, no shrink without annotate, no cover without assemble.
 * It is always a full rewrite (`incremental: false`): the unlocked bytes are not the file that was signed.
 */
export function stampUnlocked(input: Uint8Array, prepared: PreparedStamp, source: ProtectedSource | null): Promise<StampResult> {
  if (!source) return runStamp(input, prepared);
  const perms = featurePermissions(source.info);
  if (!perms.stamp) return Promise.reject(new Error(MODIFY_DENIED_MESSAGE));
  return runStamp(input, { ...prepared, kit: restrictKit(prepared.kit, perms) }, { incremental: false });
}

/**
 * What a stamp made ahead of the write found out about the kit files (TRD §6.10, step 2). `result` is null
 * when a kit file problem stops the stamp: the dialog and the quick stamp then write nothing.
 */
export interface CheckedStamp {
  result: StampResult | null;
  /** The problems that stop the stamp; empty when `result` is set. */
  problems: KitFileProblem[];
  /** The stamp as it was made: `prepared`, or a copy without the logo that could not be embedded (only when `accept` is true). */
  prepared: PreparedStamp;
}

/**
 * Sorts a stamp result by the kit files it could not use: the `watermark-image` and `letterhead` warnings
 * name them. `accept` is the dialog's "Stamp without them" (a computer only): the problems are let through,
 * and the result is the 0.2.1 one, with its warnings.
 */
export function checkStamped(result: StampResult, prepared: PreparedStamp, accept: boolean): CheckedStamp {
  const problems = accept ? [] : [...prepared.kitFileProblems, ...kitFileProblemsFromWarnings(result.warnings)];
  return { result: problems.length > 0 ? null : result, problems, prepared };
}

/**
 * `stampUnlocked`, then step 2 of TRD §6.10. Without `accept`, nothing is stamped while step 1 found a
 * problem, and a logo that cannot be embedded (`KitFileError`) or a warning that names a kit file comes back
 * as `problems`. With `accept`, the stamp goes on without those files: a logo that cannot be embedded is left
 * out (0.2.1 had no way past it) and a note says so. Any other error is thrown as before.
 */
export async function stampChecked(
  input: Uint8Array,
  prepared: PreparedStamp,
  source: ProtectedSource | null,
  accept: boolean,
): Promise<CheckedStamp> {
  if (!accept && prepared.kitFileProblems.length > 0) return { result: null, problems: prepared.kitFileProblems, prepared };
  let used = prepared;
  let result: StampResult;
  try {
    result = await stampUnlocked(input, used, source);
  } catch (e) {
    if (!(e instanceof KitFileError)) throw e;
    if (!accept) return { result: null, problems: [e.file], prepared };
    const assets = { ...prepared.assets };
    delete assets.logo;
    delete assets.logoType;
    used = {
      ...prepared,
      assets,
      notes: [...prepared.notes, `The logo could not be read as a PNG or JPG file, so it was skipped: ${e.file.path}`],
    };
    result = await stampUnlocked(input, used, source);
  }
  return checkStamped(result, used, accept);
}

/**
 * Stamped bytes, keep protection?, `protectPdf` (TRD §5.5.4). The plan comes only from
 * `outputProtectionFor`, so the owner password never becomes the copy's open password and every
 * restriction is kept. Throws `ProtectPdfError` with a fixed message and no password; the caller
 * writes nothing then. Without protection (the toggle is off and allowed) the bytes come back as they are.
 */
export async function protectStamped(stamped: Uint8Array, source: ProtectedSource, keep: boolean): Promise<Uint8Array> {
  if (!keepsProtection(source.info, keep)) return stamped;
  const plan = outputProtectionFor(source.info, source.password, source.passwordKind, source.newOpenPassword ?? undefined);
  if (!plan.ok) throw new ProtectPdfError('input', PROTECT_FAILED_MESSAGE);
  try {
    return await protectPdf(stamped, plan.protection);
  } catch (e) {
    // APP-FLOW §2.6: one approved sentence (the PDF/A refusal adds why); the core's own text and any
    // library message are never shown.
    const reason = e instanceof ProtectPdfError ? e.reason : 'failed';
    throw new ProtectPdfError(reason, protectFailureMessage(e instanceof ProtectPdfError ? e : { message: '' }));
  }
}

export async function readPdf(app: App, file: TFile): Promise<Uint8Array> {
  return new Uint8Array(await app.vault.readBinary(file));
}

/** Writes stamped bytes as a new file. Returns the created file. */
export async function writeNewOutput(plugin: BrandKitPlugin, path: string, bytes: Uint8Array): Promise<TFile> {
  plugin.watcher.markOwn(path);
  try {
    return await plugin.app.vault.createBinary(path, toArrayBuffer(bytes));
  } catch (e) {
    plugin.watcher.unmarkOwn(path);
    throw e;
  }
}

/**
 * Overwrites an existing PDF without ever losing the original:
 * 1. the original bytes are kept in memory and written to a sibling backup file
 *    (`<name>.pdf.brandkit-backup`, not a .pdf, so it is never offered for stamping);
 *    if that fails, nothing is changed;
 * 2. the original file is modified;
 * 3. on success the backup is deleted; on failure the original bytes are written back from
 *    memory, and if even that fails the backup is kept and named in the error.
 * Every failure is thrown as an OutputError whose message states the state of the original.
 */
export async function overwriteOutput(plugin: BrandKitPlugin, target: TFile, bytes: Uint8Array): Promise<TFile> {
  const app = plugin.app;

  if (!isVaultFile(app, target)) {
    throw new OutputError('This PDF is outside the vault, so it cannot be overwritten. The original was not changed.');
  }

  let original: Uint8Array;
  try {
    original = new Uint8Array(await app.vault.readBinary(target));
  } catch (e) {
    throw new OutputError(`Could not read the original PDF (${errorMessage(e)}). The original was not changed.`);
  }

  let backup: TFile;
  try {
    const backupPath = await uniquePath(app, target.parent?.path ?? '', target.name, '.brandkit-backup');
    backup = await app.vault.createBinary(backupPath, toArrayBuffer(original));
  } catch (e) {
    throw new OutputError(
      `Could not create a backup of the original PDF (${errorMessage(e)}), so nothing was overwritten. The original was not changed.`,
    );
  }

  try {
    await app.vault.modifyBinary(target, toArrayBuffer(bytes));
  } catch (e) {
    const reason = errorMessage(e);
    try {
      await app.vault.modifyBinary(target, toArrayBuffer(original));
    } catch (restoreError) {
      throw new OutputError(
        `Could not write the stamped PDF (${reason}) and could not restore the original (${errorMessage(restoreError)}). ` +
          `The original is saved as "${backup.path}".`,
      );
    }
    try {
      await trashOrThrow(app, backup);
    } catch (deleteError) {
      throw new OutputError(
        `Could not write the stamped PDF (${reason}). The original was restored, but the backup file "${backup.path}" could not be removed (${errorMessage(deleteError)}).`,
      );
    }
    throw new OutputError(`Could not write the stamped PDF (${reason}). The original was restored.`);
  }

  try {
    await trashOrThrow(app, backup);
  } catch (e) {
    new Notice(`The PDF was stamped, but the backup file "${backup.path}" could not be removed: ${errorMessage(e)}`);
  }
  return target;
}

export function defaultOutputName(plugin: BrandKitPlugin, baseName: string): string {
  return `${baseName}${plugin.settings.outputSuffix}.pdf`;
}

/**
 * Notice after a successful stamp, with warnings and an "Open" button.
 * Never throws: the file is already written, so a problem here must not be reported as a failed stamp.
 * The notice hides itself after 12 s (Obsidian's own timer; no timer of ours to clean up).
 */
export function announceResult(plugin: BrandKitPlugin, file: TFile, warnings: string[], protection: CopyProtection = 'none'): void {
  let notice: Notice | null = null;
  try {
    const shown = new Notice('', 12000);
    notice = shown;
    const box = shown.messageEl;
    box.empty();
    box.createDiv({ text: resultNoticeText(file.name, protection) });
    for (const w of warnings.slice(0, 4)) {
      box.createDiv({ text: w, cls: 'pdf-brand-kit-notice-warning' });
    }
    if (warnings.length > 4) {
      box.createDiv({ text: `…and ${warnings.length - 4} more warning(s).`, cls: 'pdf-brand-kit-notice-warning' });
    }
    const row = box.createDiv({ cls: 'pdf-brand-kit-notice-actions' });
    row.createEl('button', { text: 'Open' }).addEventListener('click', () => {
      shown.hide();
      void plugin.app.workspace.getLeaf('tab').openFile(file);
    });
    row.createEl('button', { text: 'Dismiss' }).addEventListener('click', () => shown.hide());
  } catch {
    try {
      notice?.hide();
      new Notice(resultNoticeText(file.name, protection));
    } catch {
      // Nothing more can be shown; the stamped file exists.
    }
  }
}

/** Stamps a vault PDF with a given kit without opening the dialog (used by the new-PDF notice). */
export async function quickStamp(plugin: BrandKitPlugin, pdf: TFile, kitId: string): Promise<void> {
  // A version that pauses phones and tablets (F32, TRD §6.9): the notice, and nothing is read.
  if (stampingPaused()) {
    new Notice(STAMPING_PAUSED_MESSAGE);
    return;
  }
  if (!isVaultFile(plugin.app, pdf)) {
    new Notice('This PDF is outside the vault, so it cannot be stamped here.');
    return;
  }
  // The quick stamp is for computers (D38); this keeps it from reading a PDF that a phone or tablet would refuse.
  const tooLarge = mobileSizeRefusal(pdf.stat.size);
  if (tooLarge) {
    new Notice(tooLarge);
    return;
  }
  const progress = new Notice('Stamping…', 0);
  try {
    const bytes = await readPdf(plugin.app, pdf);
    const pre = await preflight(bytes);
    const problem = preflightMessage(pre);
    if (problem) {
      new Notice(problem);
      return;
    }
    // A protected PDF always goes through the dialog: it needs its password (Flow 7), which is never
    // asked for or kept here. A signed PDF does too: the user must confirm "Stamp anyway".
    if (pre.encrypted || isSignedPdf(pre)) {
      progress.hide();
      plugin.stampPdfFile(pdf);
      return;
    }
    const info = getNoteInfo(plugin.app, pdf);
    const prepared = await prepareStamp(plugin, kitId, info, pdf.basename, pre.title);
    if (prepared.errors.length > 0) {
      new Notice(`This kit has errors (${prepared.errors[0]?.message ?? 'invalid'}). Open the kit editor to fix them.`);
      return;
    }
    // D40 (TRD §6.10): a kit file that is missing or unusable stops the stamp on every platform. Nothing is
    // written; the dialog says which file and offers Retry and Edit kit….
    if (prepared.kitFileProblems.length > 0) {
      progress.hide();
      plugin.stampPdfFile(pdf);
      return;
    }
    // Same overlap check as the dialog (all pages, 10 s budget). With warnings, let the user decide in the dialog.
    let scan: TextBoxScan | null = null;
    if (needsOverlapCheck(prepared, pre.pageCount)) {
      scan = await readTextBoxes(bytes, {
        onProgress: (checked, total) => progress.setMessage(`Checking pages for overlap… ${checked} of ${total}`),
      });
      progress.setMessage('Stamping…');
    }
    if (overlapWarnings(prepared, scan).length > 0) {
      progress.hide();
      plugin.stampPdfFile(pdf);
      return;
    }
    // Step 2: a logo that cannot be embedded, or a watermark image or template that the stamp could not use,
    // also stops the stamp before the write. The dialog shows the message.
    const checkedStamp = await stampChecked(bytes, prepared, null, false);
    const result = checkedStamp.result;
    if (!result) {
      progress.hide();
      plugin.stampPdfFile(pdf);
      return;
    }
    const typed = sanitizeName(`${pdf.basename}${plugin.settings.outputSuffix}`);
    const base = typed === '' ? `${pdf.basename}${plugin.settings.outputSuffix}`.trim() : typed;
    const out = await uniquePath(plugin.app, pdf.parent?.path ?? '', base, '.pdf');
    const file = await writeNewOutput(plugin, out, result.bytes);
    const incomplete = scanNote(scan);
    announceResult(plugin, file, [
      ...prepared.notes,
      ...(incomplete ? [incomplete] : []),
      ...result.warnings.map((w) => w.message),
    ]);
  } catch (e) {
    new Notice(`Could not stamp this PDF: ${errorMessage(e)}`);
  } finally {
    progress.hide();
  }
}

