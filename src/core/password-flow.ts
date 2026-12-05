// Pure decisions of the stamp dialog's password flow (task 8.15, APP-FLOW §2.6 Flow 7, TRD §5.5.4):
// which step comes next, which texts the dialog shows, and what the owner's permissions switch off.
// No Obsidian, DOM or PDF library calls and no password storage: the dialog holds the passwords, and
// every function here only receives them to compare or to hand to `outputProtectionFor`.
import {
  MODIFY_DENIED_MESSAGE,
  PDFA_PROTECT_MESSAGE,
  featurePermissions,
  mayDropProtection,
  outputProtectionFor,
  unsupportedEncryptionInfo,
} from './encryption';
import type { EncryptionInfo, FeaturePermissions, PasswordKind, UnlockResult } from './encryption';
import { coverPageCount } from './cover';
import { UNREADABLE_PDF_MESSAGE } from './stamp';
import type { Kit, PreflightResult } from './types';

// Strings of Flow 7 and of the state matrix (APP-FLOW §2.6). Keep them exactly as written there.
export const PASSWORD_PROMPT =
  'This PDF is password-protected. Enter its password to stamp a copy. The password is used for this stamp only and is never saved.';
export const ENTER_PASSWORD_MESSAGE = 'Enter the password.';
// Not in APP-FLOW: the new open password step has its own empty-field message.
export const ENTER_NEW_PASSWORD_MESSAGE = 'Enter a new password.';
export const WRONG_PASSWORD_MESSAGE = 'Wrong password.';
export const UNSUPPORTED_ENCRYPTION_MESSAGE = 'This PDF uses an encryption method the plugin cannot open.';
export const NEW_OPEN_PASSWORD_PROMPT =
  'You entered the owner password. Choose an open password for the branded copy, so the owner password is not shared.';
export const OPEN_PASSWORD_IS_OWNER_MESSAGE = 'Use a different password from the owner password.';
export const PROTECTED_OVERWRITE_NOTE = 'Protected PDFs are always stamped to a new file.';
export const SHRINK_DENIED_NOTE = "This PDF's owner does not allow moving annotations, so content shrink is off.";
export const COVER_DENIED_NOTE = "This PDF's owner does not allow inserting pages, so the cover is left out.";
export const PROTECT_FAILED_MESSAGE = 'Could not protect the branded copy, so nothing was written.';
// Added after PROTECT_FAILED_MESSAGE for a PDF/A source (the core's own refusal says the same).
export const PDFA_PROTECT_NOTE = 'This PDF claims PDF/A conformance, which forbids encryption.';

const PROTECTION_TYPED_TEXT = "The branded copy opens with the password you entered and keeps this PDF's restrictions.";
const PROTECTION_NEW_TEXT = "The branded copy opens with the new password you chose and keeps this PDF's restrictions.";
// Not in APP-FLOW: a PDF with restrictions only has no open password, so there is none to name.
const PROTECTION_NONE_TEXT = "The branded copy opens without a password and keeps this PDF's restrictions.";
// Not in APP-FLOW: the flow says only that the toggle "says why".
const PROTECTION_LOCKED_NOTE = 'It cannot be turned off because this PDF restricts printing, copying or other uses.';
// The result notice's ending for an owner-only source, whose copy opens without a password (APP-FLOW Flow 7 step 8).
export const RESTRICTIONS_KEPT_SUFFIX = ' (restrictions kept)';
const PASSWORD_PROTECTED_SUFFIX = ' (password-protected)';

/** What the dialog shows next while a protected PDF is being opened. */
export type PasswordStage =
  /** Ask for the password; `error` is the inline message of the last try. */
  | { stage: 'password'; error: string | null }
  /** D28: the owner password was typed; ask for a new open password for the copy. */
  | { stage: 'new-password'; error: string | null }
  /** Nothing can be stamped: show `message` with only Close. Nothing is written. */
  | { stage: 'blocked'; message: string }
  /** Unlocked: the normal dialog follows. `passwordKind` says which password opened the file. */
  | { stage: 'ready'; passwordKind: PasswordKind };

export type StartStage =
  /** Not encrypted: no password flow. */
  | { stage: 'plain' }
  /** Owner restrictions only: unlock with the empty password, with no step of its own. */
  | { stage: 'auto-unlock' }
  | Extract<PasswordStage, { stage: 'password' | 'blocked' }>;

/**
 * The first step for a preflighted file. A handler the plugin cannot read and an owner who forbids
 * changes both end here (D12): there is nothing to ask a password for, and nothing is written.
 */
export function startStage(pre: Pick<PreflightResult, 'encrypted' | 'encryption'>): StartStage {
  if (!pre.encrypted) return { stage: 'plain' };
  const info = pre.encryption ?? unsupportedEncryptionInfo();
  if (!info.supported) return { stage: 'blocked', message: UNSUPPORTED_ENCRYPTION_MESSAGE };
  if (!featurePermissions(info).stamp) return { stage: 'blocked', message: MODIFY_DENIED_MESSAGE };
  return info.needsPassword ? { stage: 'password', error: null } : { stage: 'auto-unlock' };
}

/** Empty field → the inline message and no unlock; otherwise null. */
export function checkPasswordInput(typed: string): string | null {
  return typed === '' ? ENTER_PASSWORD_MESSAGE : null;
}

/**
 * The step after `unlockPdf` (also for the automatic unlock of an owner-only file, where the password
 * is empty and a wrong-password answer cannot be a typing mistake: it means the file is unreadable).
 * A wrong password asks again, with no limit on tries. A source that has an open password and was
 * opened with its owner password asks for a new open password (D28).
 */
export function stageAfterUnlock(info: EncryptionInfo, result: UnlockResult): PasswordStage {
  if (result.ok) {
    const passwordKind: PasswordKind = result.passwordKind === 'owner' ? 'owner' : 'user';
    if (passwordKind === 'owner' && info.needsPassword) return { stage: 'new-password', error: null };
    return { stage: 'ready', passwordKind };
  }
  switch (result.reason) {
    case 'wrong-password':
    case 'needs-password':
      return info.needsPassword
        ? { stage: 'password', error: WRONG_PASSWORD_MESSAGE }
        : { stage: 'blocked', message: UNREADABLE_PDF_MESSAGE };
    case 'unsupported':
      return { stage: 'blocked', message: UNSUPPORTED_ENCRYPTION_MESSAGE };
    case 'damaged':
      return { stage: 'blocked', message: UNREADABLE_PDF_MESSAGE };
  }
}

/**
 * The step after the new open password was typed (D28). The decision is `outputProtectionFor`'s, so the
 * dialog never builds a protection itself: it refuses the owner password as the new one.
 */
export function stageAfterNewPassword(
  info: EncryptionInfo,
  typedPassword: string,
  passwordKind: PasswordKind,
  newOpenPassword: string,
): PasswordStage {
  const plan = outputProtectionFor(info, typedPassword, passwordKind, newOpenPassword);
  if (plan.ok) return { stage: 'ready', passwordKind };
  switch (plan.reason) {
    case 'open-password-is-owner':
      return { stage: 'new-password', error: OPEN_PASSWORD_IS_OWNER_MESSAGE };
    case 'needs-open-password':
    case 'needs-password':
      return { stage: 'new-password', error: ENTER_NEW_PASSWORD_MESSAGE };
    case 'modify-denied':
      return { stage: 'blocked', message: MODIFY_DENIED_MESSAGE };
    case 'unsupported':
      return { stage: 'blocked', message: UNSUPPORTED_ENCRYPTION_MESSAGE };
  }
}

/** The Protection row of the stamp dialog. */
export interface ProtectionRow {
  /** The description of "Keep password protection": which password the copy opens with. */
  text: string;
  /** The toggle cannot be turned off (D12): the source has a restriction. */
  locked: boolean;
  /** Why it is locked; null when it can be turned off. */
  note: string | null;
}

/**
 * Text and toggle rules of the Protection row (Flow 7 step 6). `usesNewPassword`: the copy opens with
 * the new open password of D28 and not with the password that was typed.
 */
export function protectionRow(info: EncryptionInfo, usesNewPassword: boolean): ProtectionRow {
  const locked = !mayDropProtection(info);
  const text = !info.needsPassword ? PROTECTION_NONE_TEXT : usesNewPassword ? PROTECTION_NEW_TEXT : PROTECTION_TYPED_TEXT;
  return { text, locked, note: locked ? PROTECTION_LOCKED_NOTE : null };
}

/** Whether the copy is protected: always when the toggle is locked, else the user's choice (on by default). */
export function keepsProtection(info: EncryptionInfo, choice: boolean): boolean {
  return mayDropProtection(info) ? choice : true;
}

/** What the owner's permissions switch off for one stamp (D29), with the note for each. */
export interface FeatureState {
  /** The shrink toggle may be used. When false it is off, disabled and shows `shrinkNote`. */
  shrinkAllowed: boolean;
  shrinkNote: string | null;
  /** The kit's cover page may be added (task 9.3 reads this). */
  coverAllowed: boolean;
  /** Set only when the kit wants a cover and the owner forbids inserting pages. */
  coverNote: string | null;
}

/** `source` is null for a PDF that is not encrypted: everything is allowed. */
export function featureState(source: EncryptionInfo | null, kit: Pick<Kit, 'cover'>): FeatureState {
  const perms = featurePermissions(source);
  return {
    shrinkAllowed: perms.shrink,
    shrinkNote: perms.shrink ? null : SHRINK_DENIED_NOTE,
    coverAllowed: perms.cover,
    coverNote: kit.cover && !perms.cover ? COVER_DENIED_NOTE : null,
  };
}

/**
 * The kit that is allowed to run on this source (D29): shrink is off without the annotate permission,
 * the cover is off without the assemble permission. The stamp service applies this itself, so a
 * caller that forgets the dialog's toggle still cannot shrink or cover a PDF whose owner forbids it.
 */
export function restrictKit(kit: Kit, perms: FeaturePermissions): Kit {
  if ((perms.shrink || !kit['shrink-content']) && (perms.cover || !kit.cover)) return kit;
  return {
    ...kit,
    'shrink-content': kit['shrink-content'] && perms.shrink,
    cover: kit.cover && perms.cover,
  };
}

/** The line the stamp dialog shows when the stamped copy gets a cover page. */
export const COVER_ADDED_TEXT = 'Adds a cover page';

/** What the stamp dialog shows and tells the preview pager about the cover of one stamp. */
export interface CoverState {
  /** The kit that is stamped: `kit` after `restrictKit` (D29), so no cover for an owner who forbids inserting pages. */
  kit: Kit;
  /** Pages in front of the input in the stamped copy: 1 with a cover, else 0. The preview pager adds it to the PDF's own page numbers. */
  coverPages: 0 | 1;
  /** "Adds a cover page" only when the stamp really adds a cover; never for a source that denies it. */
  line: string | null;
  /** The D29 note, only when the kit (with the note overrides) wants a cover and the owner forbids it. */
  note: string | null;
}

/**
 * The dialog's cover decision. `kit` is the resolved kit (kit file plus note overrides); `source` is the
 * unlocked protected PDF's info, or null for a file that is not encrypted. `inputPages` is the PDF's own
 * page count: a PDF without pages gets no cover (`coverPageCount`, the rule `stampPdf` uses too).
 */
export function coverState(source: EncryptionInfo | null, kit: Kit, inputPages: number): CoverState {
  const restricted = restrictKit(kit, featurePermissions(source));
  const coverPages = coverPageCount(restricted, inputPages);
  return {
    kit: restricted,
    coverPages,
    line: coverPages === 1 ? COVER_ADDED_TEXT : null,
    note: featureState(source, kit).coverNote,
  };
}

/** The "Overwrite original" row: protected and signed PDFs are always stamped to a new file (D13). */
export function overwriteRule(flags: { protectedSource: boolean; signed: boolean }, signedNote: string): { disabled: boolean; note: string | null } {
  if (flags.protectedSource) return { disabled: true, note: PROTECTED_OVERWRITE_NOTE };
  if (flags.signed) return { disabled: true, note: signedNote };
  return { disabled: false, note: null };
}

/** What the written copy needs to open it: a password, nothing (restrictions only), or no protection at all. */
export type CopyProtection = 'password' | 'restrictions' | 'none';

/**
 * Which protection the written copy really has. `keep` is the dialog's toggle (`keepsProtection` applies
 * the lock). A source without an open password (owner restrictions only) gives a copy with no open
 * password either, so it is "restrictions" and never "password".
 */
export function copyProtection(info: EncryptionInfo, keep: boolean): CopyProtection {
  if (!keepsProtection(info, keep)) return 'none';
  return info.needsPassword ? 'password' : 'restrictions';
}

/** The result notice's first line; "(password-protected)" only when the copy needs a password to open it. */
export function resultNoticeText(fileName: string, protection: CopyProtection): string {
  const suffix = protection === 'password' ? PASSWORD_PROTECTED_SUFFIX : protection === 'restrictions' ? RESTRICTIONS_KEPT_SUFFIX : '';
  return `Stamped → ${fileName}${suffix}`;
}

/**
 * Lets one run of an async step go at a time. `enter()` is false while another run holds it, so a
 * double click, a double Enter or a click during a slow re-read cannot run a step twice. Release it
 * with `leave()` when the step ends in a place the user can act again; a step that moves on for good
 * never releases it.
 */
export class SubmitGuard {
  private held = false;

  enter(): boolean {
    if (this.held) return false;
    this.held = true;
    return true;
  }

  leave(): void {
    this.held = false;
  }
}

/**
 * The text of a failed protect. Every failure shows the approved sentence and nothing of the library or
 * the file; only the PDF/A refusal adds why, because the user can act on it (turn protection off, when
 * it may be turned off).
 */
export function protectFailureMessage(error: { message: string }): string {
  return error.message === PDFA_PROTECT_MESSAGE ? `${PROTECT_FAILED_MESSAGE} ${PDFA_PROTECT_NOTE}` : PROTECT_FAILED_MESSAGE;
}
