import { Notice, Platform } from 'obsidian';
import type { TFile } from 'obsidian';
import type { App } from 'obsidian';
import {
  MODIFY_DENIED_MESSAGE,
  PROTECT_FAILED_MESSAGE,
  ProtectPdfError,
  UNREADABLE_PDF_MESSAGE,
  applyNoteOverrides,
  featurePermissions,
  findBandOverlaps,
  isSigned,
  incompleteCheckMessage,
  keepsProtection,
  kitDrawsBands,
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
  PasswordKind,
  PreflightResult,
  StampAssets,
  StampContext,
  StampOptions,
  StampResult,
  StampWarning,
} from '../core';
import type BrandKitPlugin from './main';
import { getNoteInfo } from './note-context';
import { extractTextBoxes } from './pdf-preview';
import type { ExtractOptions, TextBoxScan } from './pdf-preview';
import { confirm } from './pickers';
import type { NoteInfo } from './note-context';
import { errorMessage, formatNow, isVaultFile, sanitizeName, toArrayBuffer, trashOrThrow, uniquePath } from './vault-utils';

/** Files above this size show a "Stamping…" notice. */
export const PROGRESS_NOTICE_BYTES = 5 * 1024 * 1024;

/** On mobile, files above this size get a warning before any work starts. */
export const MOBILE_WARN_BYTES = 50 * 1024 * 1024;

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
 * On mobile, asks before working on a PDF above 50 MB (it can run out of memory).
 * Resolves to true when it is fine to go on.
 */
export async function confirmLargeOnMobile(plugin: BrandKitPlugin, sizeBytes: number): Promise<boolean> {
  if (!Platform.isMobile || sizeBytes <= MOBILE_WARN_BYTES) return true;
  const mb = Math.round(sizeBytes / (1024 * 1024));
  return confirm(
    plugin.app,
    'Large PDF',
    `This PDF is ${mb} MB. Stamping a file this large on a phone or tablet can be slow or run out of memory. Continue?`,
    'Continue',
  );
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
  if (kit.logo !== '' && kit['logo-position'] !== 'none') {
    const ext = kit.logo.split('.').pop()?.toLowerCase() ?? '';
    const type = ext === 'png' ? 'png' : ext === 'jpg' || ext === 'jpeg' ? 'jpg' : null;
    if (!type) {
      notes.push(`The logo is not a PNG or JPG file, so it was skipped: ${kit.logo}`);
    } else {
      try {
        assets.logo = await plugin.store.readAsset(kitId, kit.logo);
        assets.logoType = type;
      } catch {
        notes.push(`Logo file not found, so it was skipped: ${kit.logo}`);
      }
    }
  }

  // The watermark image replaces the text (D19), so without the file there is no watermark at all.
  if (kit.watermark && kit['watermark-image'] !== '') {
    const path = kit['watermark-image'];
    const ext = path.split('.').pop()?.toLowerCase() ?? '';
    const type = ext === 'png' ? 'png' : ext === 'jpg' || ext === 'jpeg' ? 'jpg' : null;
    if (!type) {
      notes.push(`The watermark image is not a PNG or JPG file, so no watermark was drawn: ${path}`);
    } else {
      try {
        assets.watermarkImage = await plugin.store.readAsset(kitId, path);
        assets.watermarkImageType = type;
      } catch {
        notes.push(`Watermark image file not found, so no watermark was drawn: ${path}`);
      }
    }
  }

  const format = kit['date-format'].trim() === '' ? 'YYYY-MM-DD' : kit['date-format'];
  // Letterhead templates (ADR-0008): read like the logo. A missing file is noted here; one that needs
  // a password, is empty or is not a PDF is skipped by the stamp, which says why in its warnings.
  for (const [key, label] of [
    ['letterhead', 'Letterhead'],
    ['letterhead-first', 'First-page letterhead'],
  ] as const) {
    const path = kit[key];
    if (path === '') continue;
    // Page 1 has no letterhead at all when `first-page-letterhead` is off, so its template is not read.
    if (key === 'letterhead-first' && !kit['first-page-letterhead']) continue;
    // The same file for both keys is read, and noted, once: the stamp embeds it once too.
    if (key === 'letterhead-first' && path === kit.letterhead) {
      assets.letterheadFirst = assets.letterhead;
      continue;
    }
    if (!path.toLowerCase().endsWith('.pdf')) {
      notes.push(`${label} is not a PDF file, so it was skipped: ${path}`);
      continue;
    }
    try {
      const bytes = await plugin.store.readAsset(kitId, path);
      if (key === 'letterhead') assets.letterhead = bytes;
      else assets.letterheadFirst = bytes;
    } catch {
      notes.push(`${label} file not found, so it was skipped: ${path}`);
    }
  }

  const ctx: StampContext = {
    title: resolveTitle(info.title, pdfTitle, pdfBaseName),
    date: formatNow(format),
    file: pdfBaseName,
    properties: info.properties,
  };
  return { kit, applied: merged.applied, ignored: merged.ignored, assets, ctx, errors, readOnly: loaded.readOnly, notes };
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
  if (!isVaultFile(plugin.app, pdf)) {
    new Notice('This PDF is outside the vault, so it cannot be stamped here.');
    return;
  }
  if (!(await confirmLargeOnMobile(plugin, pdf.stat.size))) return;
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
    const result = await runStamp(bytes, prepared);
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

