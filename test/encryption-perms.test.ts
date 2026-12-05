// /Perms of a revision 6 file (ISO 32000-2 Algorithm 13): the permission flags are sealed under the file key,
// and the library never checks them, so an edited /P (granting modify, say) was believed. `unlockPdf`
// decrypts /Perms and refuses a file whose block disagrees with /P or lacks the "adb" marker.
import { createCipheriv } from 'node:crypto';
import { PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString } from '@cantoo/pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { inspectEncryption, protectPdf, unlockPdf } from '../src/core';
import { makeProtectedPdf, makeTitledPdf } from './helpers/fixtures';

const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** The encrypted file with its /Encrypt dictionary edited, nothing else touched (a raw load and save). */
async function withEncryptEdit(input: Uint8Array, edit: (dict: PDFDict) => void): Promise<Uint8Array> {
  const doc = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  edit(doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict));
  return doc.save({ useObjectStreams: false });
}

describe('/Perms of an AES-256 file is checked against /P', () => {
  // Modify (bit 4) and printing are denied by the owner.
  const permissions = { modifying: false, printing: false } as const;
  afterEach(() => vi.unstubAllGlobals());

  it('an untouched file unlocks with the user password and with the owner password', async () => {
    for (const objectStreams of [false, true]) {
      const input = await makeProtectedPdf({ algorithm: 'AES-256', objectStreams, permissions });
      expect(await unlockPdf(input, 'user-secret')).toMatchObject({ ok: true, passwordKind: 'user' });
      expect(await unlockPdf(input, 'owner-secret')).toMatchObject({ ok: true, passwordKind: 'owner' });
    }
  });

  it('an owner-only file (empty open password) unlocks', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: '', permissions });
    expect(await unlockPdf(input, '')).toMatchObject({ ok: true, passwordKind: 'user' });
    expect(await unlockPdf(input, 'owner-secret')).toMatchObject({ ok: true, passwordKind: 'owner' });
  });

  it('a /P edited to allow modify is refused as damaged, with either password', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', permissions });
    const original = (await inspectEncryption(input))?.permissions;
    expect(original).toMatchObject({ modify: false, print: 'none' });
    const flags = await readFlags(input);
    const tampered = await withEncryptEdit(input, (dict) => dict.set(PDFName.of('P'), PDFNumber.of(flags | 0x8 | 0x4 | 0x800)));
    // Control: the library and `inspectEncryption` believe the edit, so only /Perms can catch it.
    expect(await inspectEncryption(tampered)).toMatchObject({ permissions: { modify: true, print: 'high' } });
    expect(await unlockPdf(tampered, 'user-secret')).toEqual({ ok: false, reason: 'damaged' });
    expect(await unlockPdf(tampered, 'owner-secret')).toEqual({ ok: false, reason: 'damaged' });
  });

  it('an edited /P with a cut /O, /OE or /UE that the password does not use is refused', async () => {
    // The library still opens these through the other entry, so only the key check refuses them.
    const input = await makeProtectedPdf({ algorithm: 'AES-256', permissions });
    const flags = await readFlags(input);
    const cut = (dict: PDFDict, key: string, n: number): void => {
      const value = dict.lookup(PDFName.of(key));
      const bytes = value instanceof PDFHexString || value instanceof PDFString ? value.asBytes() : new Uint8Array(0);
      dict.set(PDFName.of(key), PDFHexString.of(hex(bytes.subarray(0, n))));
    };
    const cases: Array<[string, number, string]> = [
      ['O', 47, 'user-secret'],
      ['O', 40, 'user-secret'],
      ['OE', 31, 'user-secret'],
      ['UE', 31, 'owner-secret'],
    ];
    for (const [key, n, password] of cases) {
      const tampered = await withEncryptEdit(input, (dict) => {
        dict.set(PDFName.of('P'), PDFNumber.of(flags | 0x8 | 0x4 | 0x800));
        cut(dict, key, n);
      });
      expect(await unlockPdf(tampered, password), `${key} cut to ${n}`).toEqual({ ok: false, reason: 'damaged' });
    }
  });

  it('a /P edited to deny something is refused too (the block no longer matches)', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256' });
    const flags = await readFlags(input);
    const tampered = await withEncryptEdit(input, (dict) => dict.set(PDFName.of('P'), PDFNumber.of(flags & ~0x10)));
    expect(await unlockPdf(tampered, 'user-secret')).toEqual({ ok: false, reason: 'damaged' });
  });

  it('a /Perms block that was changed or removed is refused', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', permissions });
    const flipped = await withEncryptEdit(input, (dict) => {
      const perms = (dict.lookup(PDFName.of('Perms')) as PDFHexString).asBytes().slice();
      perms[15] = perms[15]! ^ 0x01;
      dict.set(PDFName.of('Perms'), PDFHexString.of(hex(perms)));
    });
    expect(await unlockPdf(flipped, 'user-secret')).toEqual({ ok: false, reason: 'damaged' });
    const removed = await withEncryptEdit(input, (dict) => dict.delete(PDFName.of('Perms')));
    expect(await unlockPdf(removed, 'user-secret')).toEqual({ ok: false, reason: 'damaged' });
    const short = await withEncryptEdit(input, (dict) => dict.set(PDFName.of('Perms'), PDFHexString.of('00'.repeat(15))));
    expect(await unlockPdf(short, 'user-secret')).toEqual({ ok: false, reason: 'damaged' });
  });

  it('a /Perms of 17 or 32 bytes is damaged, with Web Crypto and without it', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', permissions });
    const resized = (size: number): Promise<Uint8Array> =>
      withEncryptEdit(input, (dict) => {
        const perms = (dict.lookup(PDFName.of('Perms')) as PDFHexString).asBytes();
        const grown = new Uint8Array(size);
        grown.set(perms);
        dict.set(PDFName.of('Perms'), PDFHexString.of(hex(grown)));
      });
    for (const size of [17, 32]) {
      const file = await resized(size);
      expect(await unlockPdf(file, 'user-secret'), `${size} bytes`).toEqual({ ok: false, reason: 'damaged' });
      vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
      expect(await unlockPdf(file, 'user-secret'), `${size} bytes, no Web Crypto`).toEqual({ ok: false, reason: 'damaged' });
      vi.unstubAllGlobals();
    }
  });

  describe('when the check cannot run, the file is refused rather than believed', () => {
    const subtleMissing = { getRandomValues: crypto.getRandomValues.bind(crypto) };
    const subtleThrows = {
      getRandomValues: crypto.getRandomValues.bind(crypto),
      subtle: { digest: () => Promise.reject(new Error('boom')), importKey: () => Promise.reject(new Error('boom')) },
    };
    for (const [label, stub] of [['subtle missing', subtleMissing], ['subtle throwing', subtleThrows]] as const) {
      it(`an edited /P does not unlock (${label}), with either password`, async () => {
        const input = await makeProtectedPdf({ algorithm: 'AES-256', permissions });
        const flags = await readFlags(input);
        const tampered = await withEncryptEdit(input, (dict) => dict.set(PDFName.of('P'), PDFNumber.of(flags | 0x8 | 0x4 | 0x800)));
        vi.stubGlobal('crypto', stub);
        expect(await unlockPdf(tampered, 'user-secret')).toEqual({ ok: false, reason: 'unsupported' });
        expect(await unlockPdf(tampered, 'owner-secret')).toEqual({ ok: false, reason: 'unsupported' });
        // An untouched file is refused as well: the check cannot tell the two apart.
        expect(await unlockPdf(input, 'user-secret')).toEqual({ ok: false, reason: 'unsupported' });
      });
    }
  });

  it('a block that matches /P but lacks the marker "adb" is refused', async () => {
    // Seal a block of our own under the real file key (read from the library's security handler):
    // the flags are right, so only the marker (bytes 9 to 11) can tell the files apart.
    async function sealed(marker: string, metadataFlag = 'T'): Promise<Uint8Array> {
      const doc = await PDFDocument.create({ updateMetadata: false });
      doc.addPage([595, 842]);
      doc.encrypt({ userPassword: 'u', ownerPassword: 'o', algorithm: 'AES-256', permissions: { modifying: true, copying: false } });
      const key = (doc.context.security as unknown as { encryptionKey: Uint8Array }).encryptionKey;
      const dict = doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
      const flags = dict.lookup(PDFName.of('P'), PDFNumber).asNumber() | 0;
      const block = new Uint8Array(16);
      new DataView(block.buffer).setInt32(0, flags, true);
      block.set([0xff, 0xff, 0xff, 0xff], 4);
      block[8] = metadataFlag.charCodeAt(0);
      block.set(Array.from(marker, (c) => c.charCodeAt(0)), 9);
      const cipher = createCipheriv('aes-256-ecb', key, null);
      cipher.setAutoPadding(false);
      dict.set(PDFName.of('Perms'), PDFHexString.of(hex(new Uint8Array(Buffer.concat([cipher.update(block), cipher.final()])))));
      return doc.save({ useObjectStreams: false });
    }
    expect(await unlockPdf(await sealed('adb'), 'u')).toMatchObject({ ok: true }); // control: this block is right
    // Each of the first three differs from "adb" in exactly one byte (9, 10, 11 in turn), so no byte check can be dropped.
    for (const marker of ['bdb', 'aeb', 'adc', 'xyz', 'bda']) {
      expect(await unlockPdf(await sealed(marker), 'u'), marker).toEqual({ ok: false, reason: 'damaged' });
    }
  });

  it('our own protected output passes, with its permissions', async () => {
    const out = await protectPdf(await makeTitledPdf('Plain Title'), {
      userPassword: 'pw',
      permissions: { print: 'low', modify: true, copy: false, annotate: true, fillForms: false, accessibility: true, assemble: false },
    });
    expect(await unlockPdf(out, 'pw')).toMatchObject({ ok: true, passwordKind: 'user' });
    const ownerOnly = await protectPdf(await makeTitledPdf('Plain Title'), {
      userPassword: '',
      permissions: { print: 'high', modify: false, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true },
    });
    expect(await unlockPdf(ownerOnly, '')).toMatchObject({ ok: true });
  });

  it('files of other revisions have no /Perms and are not affected', async () => {
    for (const algorithm of ['RC4-40', 'RC4-128', 'AES-128'] as const) {
      expect(await unlockPdf(await makeProtectedPdf({ algorithm, permissions }), 'user-secret'), algorithm).toMatchObject({ ok: true });
    }
  });
});

async function readFlags(input: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
  return doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict).lookup(PDFName.of('P'), PDFNumber).asNumber();
}
