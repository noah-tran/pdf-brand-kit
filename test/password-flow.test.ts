// Pure decisions of the stamp dialog's password flow (task 8.15, APP-FLOW Flow 7, D28, D29).
import { describe, expect, it } from 'vitest';
import {
  COVER_DENIED_NOTE,
  DEFAULT_KIT,
  ENTER_NEW_PASSWORD_MESSAGE,
  ENTER_PASSWORD_MESSAGE,
  MODIFY_DENIED_MESSAGE,
  OPEN_PASSWORD_IS_OWNER_MESSAGE,
  PDFA_PROTECT_MESSAGE,
  PDFA_PROTECT_NOTE,
  PROTECTED_OVERWRITE_NOTE,
  PROTECT_FAILED_MESSAGE,
  ProtectPdfError,
  SHRINK_DENIED_NOTE,
  SubmitGuard,
  UNREADABLE_PDF_MESSAGE,
  UNSUPPORTED_ENCRYPTION_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  checkPasswordInput,
  copyProtection,
  featureState,
  keepsProtection,
  overwriteRule,
  protectFailureMessage,
  protectionRow,
  resultNoticeText,
  restrictKit,
  stageAfterNewPassword,
  stageAfterUnlock,
  startStage,
  unsupportedEncryptionInfo,
} from '../src/core';
import type { EncryptionInfo, PdfPermissions, UnlockResult } from '../src/core';

const ALL: PdfPermissions = { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true };

function info(over: Partial<EncryptionInfo> = {}, perms: Partial<PdfPermissions> = {}): EncryptionInfo {
  const permissions = { ...ALL, ...perms };
  const restricted = permissions.print !== 'high' || Object.values(permissions).some((v) => v === false);
  return { supported: true, needsPassword: true, permissions, restricted, ...over };
}

const ok = (passwordKind: 'user' | 'owner' | 'none'): UnlockResult => ({ ok: true, bytes: new Uint8Array(1), passwordKind });
const fail = (reason: 'needs-password' | 'wrong-password' | 'unsupported' | 'damaged'): UnlockResult => ({ ok: false, reason });

describe('startStage', () => {
  it('has no password flow for a file that is not encrypted', () => {
    expect(startStage({ encrypted: false, encryption: null })).toEqual({ stage: 'plain' });
  });

  it('asks for the password of a file that needs one', () => {
    expect(startStage({ encrypted: true, encryption: info() })).toEqual({ stage: 'password', error: null });
  });

  it('unlocks an owner-only file by itself', () => {
    expect(startStage({ encrypted: true, encryption: info({ needsPassword: false }, { print: 'none' }) })).toEqual({ stage: 'auto-unlock' });
  });

  it('blocks an encryption the plugin cannot open', () => {
    expect(startStage({ encrypted: true, encryption: unsupportedEncryptionInfo() })).toEqual({
      stage: 'blocked',
      message: UNSUPPORTED_ENCRYPTION_MESSAGE,
    });
    expect(startStage({ encrypted: true, encryption: null })).toEqual({ stage: 'blocked', message: UNSUPPORTED_ENCRYPTION_MESSAGE });
  });

  it('blocks a file whose owner forbids changes, with or without an open password', () => {
    for (const needsPassword of [true, false]) {
      expect(startStage({ encrypted: true, encryption: info({ needsPassword }, { modify: false }) })).toEqual({
        stage: 'blocked',
        message: MODIFY_DENIED_MESSAGE,
      });
    }
  });

  it('lets a file through that only restricts other things', () => {
    expect(startStage({ encrypted: true, encryption: info({}, { copy: false, print: 'low' }) })).toEqual({ stage: 'password', error: null });
  });
});

describe('checkPasswordInput', () => {
  it('refuses an empty field and nothing else', () => {
    expect(checkPasswordInput('')).toBe(ENTER_PASSWORD_MESSAGE);
    expect(checkPasswordInput(' ')).toBeNull();
    expect(checkPasswordInput('secret')).toBeNull();
  });
});

describe('stageAfterUnlock', () => {
  it('goes on after the user password', () => {
    expect(stageAfterUnlock(info(), ok('user'))).toEqual({ stage: 'ready', passwordKind: 'user' });
  });

  it('asks for a new open password after the owner password, only when the source has an open password (D28)', () => {
    expect(stageAfterUnlock(info(), ok('owner'))).toEqual({ stage: 'new-password', error: null });
    expect(stageAfterUnlock(info({ needsPassword: false }), ok('owner'))).toEqual({ stage: 'ready', passwordKind: 'owner' });
  });

  it('reads an unencrypted answer as the user password', () => {
    expect(stageAfterUnlock(info(), ok('none'))).toEqual({ stage: 'ready', passwordKind: 'user' });
  });

  it('asks again after a wrong password, as often as the user likes', () => {
    let stage = stageAfterUnlock(info(), fail('wrong-password'));
    for (let i = 0; i < 20; i++) {
      expect(stage).toEqual({ stage: 'password', error: WRONG_PASSWORD_MESSAGE });
      stage = stageAfterUnlock(info(), fail('wrong-password'));
    }
    expect(stageAfterUnlock(info(), fail('needs-password'))).toEqual({ stage: 'password', error: WRONG_PASSWORD_MESSAGE });
  });

  it('blocks an unsupported or damaged file with a message and only Close', () => {
    expect(stageAfterUnlock(info(), fail('unsupported'))).toEqual({ stage: 'blocked', message: UNSUPPORTED_ENCRYPTION_MESSAGE });
    expect(stageAfterUnlock(info(), fail('damaged'))).toEqual({ stage: 'blocked', message: UNREADABLE_PDF_MESSAGE });
  });

  it('does not ask for a password when the file needs none and the empty one failed', () => {
    expect(stageAfterUnlock(info({ needsPassword: false }), fail('wrong-password'))).toEqual({
      stage: 'blocked',
      message: UNREADABLE_PDF_MESSAGE,
    });
  });
});

describe('stageAfterNewPassword (D28)', () => {
  it('accepts a different password', () => {
    expect(stageAfterNewPassword(info(), 'owner-pw', 'owner', 'fresh')).toEqual({ stage: 'ready', passwordKind: 'owner' });
  });

  it('refuses the owner password as the new one, and keeps asking', () => {
    expect(stageAfterNewPassword(info(), 'owner-pw', 'owner', 'owner-pw')).toEqual({
      stage: 'new-password',
      error: OPEN_PASSWORD_IS_OWNER_MESSAGE,
    });
  });

  it('refuses an empty password', () => {
    expect(stageAfterNewPassword(info(), 'owner-pw', 'owner', '')).toEqual({ stage: 'new-password', error: ENTER_NEW_PASSWORD_MESSAGE });
  });

  it('blocks when the plan itself refuses the source', () => {
    expect(stageAfterNewPassword(info({}, { modify: false }), 'owner-pw', 'owner', 'fresh')).toEqual({
      stage: 'blocked',
      message: MODIFY_DENIED_MESSAGE,
    });
    expect(stageAfterNewPassword(unsupportedEncryptionInfo(), 'owner-pw', 'owner', 'fresh')).toEqual({
      stage: 'blocked',
      message: UNSUPPORTED_ENCRYPTION_MESSAGE,
    });
  });
});

describe('protectionRow', () => {
  it('names the typed password and can be turned off when nothing is restricted', () => {
    const row = protectionRow(info(), false);
    expect(row.text).toBe("The branded copy opens with the password you entered and keeps this PDF's restrictions.");
    expect(row.locked).toBe(false);
    expect(row.note).toBeNull();
  });

  it('names the new password after D28', () => {
    expect(protectionRow(info(), true).text).toBe(
      "The branded copy opens with the new password you chose and keeps this PDF's restrictions.",
    );
  });

  it('locks the toggle, with a reason, when the source restricts anything', () => {
    for (const perms of [{ print: 'none' as const }, { print: 'low' as const }, { copy: false }, { fillForms: false }]) {
      const row = protectionRow(info({}, perms), false);
      expect(row.locked).toBe(true);
      expect(row.note).toBe('It cannot be turned off because this PDF restricts printing, copying or other uses.');
    }
  });

  it('says the copy opens without a password for an owner-only file', () => {
    expect(protectionRow(info({ needsPassword: false }, { copy: false }), false).text).toMatch(/without a password/);
  });

  it('keeps protection on when locked, whatever the choice', () => {
    const locked = info({}, { copy: false });
    expect(keepsProtection(locked, false)).toBe(true);
    expect(keepsProtection(locked, true)).toBe(true);
    expect(keepsProtection(info(), false)).toBe(false);
    expect(keepsProtection(info(), true)).toBe(true);
  });
});

describe('featureState and restrictKit (D29)', () => {
  const kit = { ...DEFAULT_KIT, 'shrink-content': true, cover: true };

  it('allows everything for a file that is not encrypted', () => {
    const s = featureState(null, kit);
    expect(s).toEqual({ shrinkAllowed: true, shrinkNote: null, coverAllowed: true, coverNote: null });
  });

  it('switches shrink off without the annotate permission, with its note', () => {
    const s = featureState(info({}, { annotate: false }), kit);
    expect(s.shrinkAllowed).toBe(false);
    expect(s.shrinkNote).toBe(SHRINK_DENIED_NOTE);
    expect(s.coverAllowed).toBe(true);
  });

  it('skips the cover without the assemble permission, with its note only when the kit has a cover', () => {
    const s = featureState(info({}, { assemble: false }), kit);
    expect(s.coverAllowed).toBe(false);
    expect(s.coverNote).toBe(COVER_DENIED_NOTE);
    expect(featureState(info({}, { assemble: false }), { cover: false }).coverNote).toBeNull();
    expect(s.shrinkAllowed).toBe(true);
  });

  it('restrictKit turns off exactly what is not allowed', () => {
    const shrinkOff = restrictKit(kit, { stamp: true, shrink: false, cover: true });
    expect(shrinkOff['shrink-content']).toBe(false);
    expect(shrinkOff.cover).toBe(true);
    const coverOff = restrictKit(kit, { stamp: true, shrink: true, cover: false });
    expect(coverOff['shrink-content']).toBe(true);
    expect(coverOff.cover).toBe(false);
    expect(kit['shrink-content']).toBe(true); // the input is not changed
  });

  it('restrictKit returns the same kit when nothing changes', () => {
    expect(restrictKit(kit, { stamp: true, shrink: true, cover: true })).toBe(kit);
    const off = { ...DEFAULT_KIT, 'shrink-content': false, cover: false };
    expect(restrictKit(off, { stamp: true, shrink: false, cover: false })).toBe(off);
  });
});

describe('overwriteRule and resultNoticeText', () => {
  it('disables overwrite for a protected PDF, and says so first', () => {
    expect(overwriteRule({ protectedSource: true, signed: false }, 'signed note')).toEqual({ disabled: true, note: PROTECTED_OVERWRITE_NOTE });
    expect(overwriteRule({ protectedSource: true, signed: true }, 'signed note').note).toBe(PROTECTED_OVERWRITE_NOTE);
  });

  it('keeps the signed note and the free case', () => {
    expect(overwriteRule({ protectedSource: false, signed: true }, 'signed note')).toEqual({ disabled: true, note: 'signed note' });
    expect(overwriteRule({ protectedSource: false, signed: false }, 'signed note')).toEqual({ disabled: false, note: null });
  });

  it('names the protection of the copy in the notice', () => {
    expect(resultNoticeText('report (branded).pdf', 'password')).toBe('Stamped → report (branded).pdf (password-protected)');
    expect(resultNoticeText('report (branded).pdf', 'restrictions')).toBe('Stamped → report (branded).pdf (restrictions kept)');
    expect(resultNoticeText('report (branded).pdf', 'none')).toBe('Stamped → report (branded).pdf');
  });
});

describe('copyProtection', () => {
  it('says password only when the copy needs a password to open', () => {
    expect(copyProtection(info(), true)).toBe('password');
    expect(copyProtection(info({ needsPassword: true }, { print: 'none' }), true)).toBe('password');
  });

  it('says restrictions for an owner-only source: the copy opens without a password', () => {
    expect(copyProtection(info({ needsPassword: false }, { print: 'none' }), true)).toBe('restrictions');
    // The toggle is locked on a restricted source, so a "no" choice changes nothing.
    expect(copyProtection(info({ needsPassword: false }, { copy: false }), false)).toBe('restrictions');
  });

  it('says none when an unrestricted source drops protection', () => {
    expect(copyProtection(info(), false)).toBe('none');
    expect(copyProtection(info({ needsPassword: false }), false)).toBe('none');
  });
});

describe('SubmitGuard', () => {
  it('lets one run in at a time and lets the next in after leave()', () => {
    const guard = new SubmitGuard();
    expect(guard.enter()).toBe(true);
    expect(guard.enter()).toBe(false);
    guard.leave();
    expect(guard.enter()).toBe(true);
  });

  it('two Continues on the same step run the step once (a second click while it is still reading)', async () => {
    const guard = new SubmitGuard();
    let forms = 0;
    const finishUnlock = async () => {
      if (!guard.enter()) return; // the dialog's one-shot guard, set before the first await
      await Promise.resolve(); // the re-read of the unlocked bytes
      forms++;
    };
    await Promise.all([finishUnlock(), finishUnlock()]);
    await finishUnlock();
    expect(forms).toBe(1);
  });

  it('a step that ended in a retry can be submitted again', async () => {
    const guard = new SubmitGuard();
    let runs = 0;
    const submit = async () => {
      if (!guard.enter()) return;
      await Promise.resolve();
      runs++;
      guard.leave(); // wrong password: the step is shown again
    };
    await Promise.all([submit(), submit()]);
    await submit();
    expect(runs).toBe(2);
  });
});

describe('protectFailureMessage', () => {
  it('shows only the approved sentence for every reason except PDF/A', () => {
    for (const reason of ['input', 'unavailable', 'failed'] as const) {
      expect(protectFailureMessage(new ProtectPdfError(reason))).toBe(PROTECT_FAILED_MESSAGE);
    }
    expect(protectFailureMessage(new Error('a library message'))).toBe(PROTECT_FAILED_MESSAGE);
    expect(protectFailureMessage(new ProtectPdfError('input', MODIFY_DENIED_MESSAGE))).toBe(PROTECT_FAILED_MESSAGE);
  });

  it('adds why after the approved sentence for a PDF/A source', () => {
    const message = protectFailureMessage(new ProtectPdfError('input', PDFA_PROTECT_MESSAGE));
    expect(message).toBe(`${PROTECT_FAILED_MESSAGE} ${PDFA_PROTECT_NOTE}`);
    expect(PDFA_PROTECT_MESSAGE).toContain(PDFA_PROTECT_NOTE.replace(/\.$/, ''));
  });
});
