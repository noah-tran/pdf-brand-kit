// The password flow end to end on real encrypted files, with the pure decisions of the stamp dialog
// (task 8.15): preflight, start stage, unlock, new open password (D28), stamp, protect.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  OPEN_PASSWORD_IS_OWNER_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  featurePermissions,
  inspectEncryption,
  keepsProtection,
  outputProtectionFor,
  preflight,
  protectPdf,
  protectionRow,
  restrictKit,
  stageAfterNewPassword,
  stageAfterUnlock,
  startStage,
  stampPdf,
  unlockPdf,
  type EncryptionInfo,
  type StampContext,
} from '../src/core';
import { PROTECTED_FIXTURE, makeProtectedPdf } from './helpers/fixtures';

const ctx: StampContext = { title: 'Sample', date: '2026-12-05', file: 'sample', properties: {} };
const kit = { ...DEFAULT_KIT, header: 'Sample Kit', 'shrink-content': true };

async function infoOf(bytes: Uint8Array): Promise<EncryptionInfo> {
  const info = await inspectEncryption(bytes);
  if (!info) throw new Error('fixture is not encrypted');
  return info;
}

describe('password step to protected copy', { timeout: 30_000 }, () => {
  it('walks the user-password path: ask, wrong, retry, unlock, stamp, protect with the typed password', async () => {
    const original = await makeProtectedPdf({ userPassword: 'user-secret', ownerPassword: 'owner-secret' });
    const pre = await preflight(original);
    expect(pre.encrypted).toBe(true);
    expect(startStage(pre)).toEqual({ stage: 'password', error: null });
    const info = pre.encryption!;

    for (let i = 0; i < 3; i++) {
      const wrong = await unlockPdf(original, `nope-${i}`);
      expect(stageAfterUnlock(info, wrong)).toEqual({ stage: 'password', error: WRONG_PASSWORD_MESSAGE });
    }
    const result = await unlockPdf(original, 'user-secret');
    expect(stageAfterUnlock(info, result)).toEqual({ stage: 'ready', passwordKind: 'user' });
    if (!result.ok) throw new Error('unreachable');

    // The signature and page checks read the unlocked bytes.
    const inner = await preflight(result.bytes);
    expect(inner.error).toBeNull();
    expect(inner.pageCount).toBe(PROTECTED_FIXTURE.pageCount);
    expect(inner.title).toBe(PROTECTED_FIXTURE.title);

    const stamped = await stampPdf(result.bytes, kit, {}, ctx, { incremental: false });
    const plan = outputProtectionFor(info, 'user-secret', 'user');
    if (!plan.ok) throw new Error('plan refused');
    const out = await protectPdf(stamped.bytes, plan.protection);
    expect((await unlockPdf(out, 'user-secret')).ok).toBe(true);
    expect(await unlockPdf(out, '')).toEqual({ ok: false, reason: 'needs-password' });
  });

  it('asks for a new open password after the owner password and never hands the owner password on (D28)', async () => {
    const original = await makeProtectedPdf({ userPassword: 'user-secret', ownerPassword: 'owner-secret' });
    const info = await infoOf(original);
    const result = await unlockPdf(original, 'owner-secret');
    expect(stageAfterUnlock(info, result)).toEqual({ stage: 'new-password', error: null });
    if (!result.ok) throw new Error('unreachable');

    expect(stageAfterNewPassword(info, 'owner-secret', 'owner', 'owner-secret')).toEqual({
      stage: 'new-password',
      error: OPEN_PASSWORD_IS_OWNER_MESSAGE,
    });
    expect(stageAfterNewPassword(info, 'owner-secret', 'owner', 'fresh-secret')).toEqual({ stage: 'ready', passwordKind: 'owner' });

    const stamped = await stampPdf(result.bytes, kit, {}, ctx, { incremental: false });
    const plan = outputProtectionFor(info, 'owner-secret', 'owner', 'fresh-secret');
    if (!plan.ok) throw new Error('plan refused');
    expect(protectionRow(info, true).text).toMatch(/new password you chose/);
    const out = await protectPdf(stamped.bytes, plan.protection);
    expect((await unlockPdf(out, 'fresh-secret')).ok).toBe(true);
    expect((await unlockPdf(out, 'owner-secret')).ok).toBe(false);
    expect((await unlockPdf(out, 'user-secret')).ok).toBe(false);
  });

  it('unlocks an owner-only file by itself, and its protection cannot be dropped', async () => {
    const original = await makeProtectedPdf({ userPassword: '', ownerPassword: 'owner-secret', permissions: { copying: false } });
    const pre = await preflight(original);
    expect(startStage(pre)).toEqual({ stage: 'auto-unlock' });
    const info = pre.encryption!;
    const result = await unlockPdf(original, '');
    expect(stageAfterUnlock(info, result)).toEqual({ stage: 'ready', passwordKind: 'user' });
    expect(protectionRow(info, false).locked).toBe(true);
    expect(keepsProtection(info, false)).toBe(true);
    const plan = outputProtectionFor(info, '', 'user');
    expect(plan.ok && plan.protection.userPassword).toBe('');
    expect(plan.ok && plan.protection.permissions.copy).toBe(false);
  });

  it('blocks a file whose owner forbids changes before any password is asked', async () => {
    const original = await makeProtectedPdf({ permissions: { modifying: false } });
    const pre = await preflight(original);
    expect(startStage(pre).stage).toBe('blocked');
  });
});

describe('permissions per feature (D29), enforced on the kit', { timeout: 30_000 }, () => {
  it('turns shrink off without annotate and the cover off without assemble', async () => {
    const original = await makeProtectedPdf({ permissions: { annotating: false, documentAssembly: false } });
    const info = await infoOf(original);
    const restricted = restrictKit({ ...kit, cover: true }, featurePermissions(info));
    expect(restricted['shrink-content']).toBe(false);
    expect(restricted.cover).toBe(false);
  });

  it('leaves both on when the owner allows them', async () => {
    const original = await makeProtectedPdf({ permissions: { printing: 'lowResolution' } });
    const info = await infoOf(original);
    const same = restrictKit({ ...kit, cover: true }, featurePermissions(info));
    expect(same['shrink-content']).toBe(true);
    expect(same.cover).toBe(true);
  });
});
