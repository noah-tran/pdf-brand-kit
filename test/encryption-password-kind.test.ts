// Which password was typed: user or owner (task 8.14, owner decision B). Every revision the plugin
// reads, each with the user and the owner password. The expected answer is known by construction
// (the fixture says which password it was given); the unlock itself is the library's.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { inspect } from 'node:util';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFBool } from '@cantoo/pdf-lib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { unlockPdf, type UnlockResult } from '../src/core';
import { ALL_PERMISSIONS, makeProtectedPdf, makeTitledPdf, type ProtectedAlgorithm } from './helpers/fixtures';

const ALGORITHMS: ProtectedAlgorithm[] = ['RC4-40', 'RC4-128', 'AES-128', 'AES-256'];
const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

async function kindOf(input: Uint8Array, password: string): Promise<string> {
  const result = await unlockPdf(input, password);
  if (!result.ok) return `failed: ${result.reason}`;
  return result.passwordKind;
}

/** ISO 32000-2 Algorithm 2.B, written again with node:crypto (the code under test uses Web Crypto). */
function hashRevision6(password: Uint8Array, input: Uint8Array, user: Uint8Array): Uint8Array {
  const sha = (bits: string, data: Uint8Array): Uint8Array => new Uint8Array(createHash(bits).update(data).digest());
  let k = sha('sha256', input);
  let last = 0;
  for (let round = 0; round < 64 || last > round - 32; round++) {
    const unit = Buffer.concat([password, k, user]);
    const cipher = createCipheriv('aes-128-cbc', k.subarray(0, 16), k.subarray(16, 32));
    cipher.setAutoPadding(false);
    const e = new Uint8Array(Buffer.concat([cipher.update(Buffer.concat(Array(64).fill(unit))), cipher.final()]));
    const remainder = e.subarray(0, 16).reduce((sum, b) => sum + b, 0) % 3;
    k = sha(remainder === 0 ? 'sha256' : remainder === 1 ? 'sha384' : 'sha512', e);
    last = e[e.length - 1]!;
  }
  return k.subarray(0, 32);
}

function failureOf(result: UnlockResult): string {
  return result.ok ? 'unlocked' : result.reason;
}

describe('unlockPdf: which password was typed', () => {
  for (const algorithm of ALGORITHMS) {
    for (const objectStreams of [false, true]) {
      describe(`${algorithm} ${objectStreams ? 'with' : 'without'} object streams`, () => {
        const options = { algorithm, objectStreams, userPassword: 'user-secret', ownerPassword: 'owner-secret' };

        it('the user password is reported as user', async () => {
          expect(await kindOf(await makeProtectedPdf(options), 'user-secret')).toBe('user');
        });

        it('the owner password is reported as owner', async () => {
          expect(await kindOf(await makeProtectedPdf(options), 'owner-secret')).toBe('owner');
        });

        it('a wrong password is refused, with no kind', async () => {
          const input = await makeProtectedPdf(options);
          for (const wrong of ['wrong', 'user-secre', 'User-Secret', 'owner-secret ']) {
            expect(failureOf(await unlockPdf(input, wrong)), wrong).toBe('wrong-password');
          }
          expect(failureOf(await unlockPdf(input, ''))).toBe('needs-password');
        });

        it('an owner-only file (empty user password): the empty password is the user password, the owner password is owner', async () => {
          const input = await makeProtectedPdf({ ...options, userPassword: '' });
          expect(await kindOf(input, '')).toBe('user');
          expect(await kindOf(input, 'owner-secret')).toBe('owner');
        });

        it('the same password for both is reported as user (the user check comes first)', async () => {
          expect(await kindOf(await makeProtectedPdf({ ...options, userPassword: 'same-pw', ownerPassword: 'same-pw' }), 'same-pw')).toBe('user');
        });

        it('a password with accented letters', async () => {
          const input = await makeProtectedPdf({ ...options, userPassword: 'pässwörd-ÿ', ownerPassword: 'öwner-Ä-é' });
          expect(await kindOf(input, 'pässwörd-ÿ')).toBe('user');
          expect(await kindOf(input, 'öwner-Ä-é')).toBe('owner');
          expect(failureOf(await unlockPdf(input, 'passwoerd-y'))).toBe('wrong-password');
        });
      });
    }
  }

  it('AES-256: passwords with characters beyond Latin-1 are read as UTF-8 (revision 6)', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: 'пароль-密码-€', ownerPassword: 'владелец-🔑' });
    expect(await kindOf(input, 'пароль-密码-€')).toBe('user');
    expect(await kindOf(input, 'владелец-🔑')).toBe('owner');
  });

  it('AES-256: only the first 127 bytes count, for either password', async () => {
    const user = 'u'.repeat(150);
    const owner = 'o'.repeat(150);
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: user, ownerPassword: owner });
    expect(await kindOf(input, user)).toBe('user');
    expect(await kindOf(input, owner)).toBe('owner');
    expect(await kindOf(input, `${'u'.repeat(127)}different tail`)).toBe('user');
  });

  for (const algorithm of ['RC4-40', 'RC4-128', 'AES-128'] as const) {
    it(`${algorithm}: only the first 32 bytes count, for either password`, async () => {
      const user = `${'u'.repeat(32)}-tail`;
      const owner = `${'o'.repeat(32)}-tail`;
      const input = await makeProtectedPdf({ algorithm, userPassword: user, ownerPassword: owner });
      expect(await kindOf(input, user)).toBe('user');
      expect(await kindOf(input, owner)).toBe('owner');
      expect(await kindOf(input, 'u'.repeat(32))).toBe('user');
      expect(await kindOf(input, 'o'.repeat(32))).toBe('owner');
    });
  }

  it('a file that is not encrypted reports none', async () => {
    const result = await unlockPdf(await makeTitledPdf('Plain'), '');
    expect(result).toMatchObject({ ok: true, passwordKind: 'none' });
    expect(await kindOf(await makeTitledPdf('Plain'), 'anything')).toBe('none');
  });
});

describe('unlockPdf: the password kind of files the library cannot make', () => {
  /** A one-page document with no strings and no streams, so only /Encrypt and /ID matter. */
  async function blankEncrypted(algorithm: 'AES-128' | 'AES-256', userPassword: string, ownerPassword: string): Promise<PDFDocument> {
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.encrypt({ userPassword, ownerPassword, permissions: ALL_PERMISSIONS, algorithm });
    return doc;
  }

  function encryptDict(doc: PDFDocument): PDFDict {
    return doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
  }

  function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
    const s = Uint8Array.from({ length: 256 }, (_, i) => i);
    let j = 0;
    for (let i = 0; i < 256; i++) {
      j = (j + s[i]! + key[i % key.length]!) & 255;
      [s[i], s[j]] = [s[j]!, s[i]!];
    }
    const out = new Uint8Array(data.length);
    let a = 0;
    let b = 0;
    for (let n = 0; n < data.length; n++) {
      a = (a + 1) & 255;
      b = (b + s[a]!) & 255;
      [s[a], s[b]] = [s[b]!, s[a]!];
      out[n] = data[n]! ^ s[(s[a]! + s[b]!) & 255]!;
    }
    return out;
  }

  const md5 = (...parts: Uint8Array[]): Uint8Array => {
    const hash = createHash('md5');
    for (const part of parts) hash.update(part);
    return new Uint8Array(hash.digest());
  };

  const PAD = new Uint8Array([
    0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c,
    0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
  ]);

  /**
   * An AES-128 file (revision 4) whose /P and /EncryptMetadata the library would not write: /U is
   * worked out here, from the standard's own steps, with Node's MD5 and the RC4 above.
   */
  async function forgeAes128(user: string, owner: string, options: { flags?: number; noMetadata: boolean }): Promise<Uint8Array> {
    const doc = await blankEncrypted('AES-128', user, owner);
    const enc = encryptDict(doc);
    const oValue = enc.lookup(PDFName.of('O'));
    if (!(oValue instanceof PDFHexString)) throw new Error('/O is not a hex string');
    const id = doc.context.lookup(doc.context.trailerInfo.ID, PDFArray).lookup(0, PDFHexString).asBytes();
    if (options.flags !== undefined) enc.set(PDFName.of('P'), PDFNumber.of(options.flags));
    const flags = enc.lookup(PDFName.of('P'), PDFNumber).asNumber();
    const padded = new Uint8Array(32);
    const typed = new TextEncoder().encode(user);
    padded.set(typed);
    padded.set(PAD.subarray(0, 32 - typed.length), typed.length);
    const flagBytes = new Uint8Array([flags & 255, (flags >> 8) & 255, (flags >> 16) & 255, (flags >>> 24) & 255]);
    let key = md5(padded, oValue.asBytes(), flagBytes, id, new Uint8Array(options.noMetadata ? [255, 255, 255, 255] : []));
    for (let i = 0; i < 50; i++) key = md5(key.subarray(0, 16));
    key = key.subarray(0, 16);
    let check = rc4(key, md5(PAD, id));
    for (let i = 1; i <= 19; i++) check = rc4(key.map((byte) => byte ^ i), check);
    const u = new Uint8Array(32);
    u.set(check);
    enc.set(PDFName.of('U'), PDFHexString.of(hex(u)));
    if (options.noMetadata) enc.set(PDFName.of('EncryptMetadata'), PDFBool.False);
    return doc.save({ useObjectStreams: false });
  }

  for (const [label, options] of [
    ['/EncryptMetadata false adds four 0xff bytes to the key hash', { noMetadata: true }],
    ['/EncryptMetadata absent', { noMetadata: false }],
    ['/P with every byte different (the four bytes go in low byte first)', { noMetadata: false, flags: 0x12345678 }],
    ['/P with every byte different and /EncryptMetadata false', { noMetadata: true, flags: 0x12a4b6c8 }],
  ] as const) {
    it(`AES-128 (revision 4): ${label}`, async () => {
      const input = await forgeAes128('u1', 'o1', options);
      expect(await kindOf(input, 'u1')).toBe('user');
      expect(await kindOf(input, 'o1')).toBe('owner');
      expect(failureOf(await unlockPdf(input, 'nope'))).toBe('wrong-password');
    });
  }

  it('AES-256 revision 6, known answer: a validation salt that needs 69 rounds of Algorithm 2.B', async () => {
    // /U = hash, validation salt, key salt. The hash is for the password `user-r6` with this salt; the
    // rounds run past 64 until the last byte of the cipher text is no longer above (round - 32), so an
    // off-by-one in that stop rule gives another hash and the password would be reported as owner.
    const doc = await blankEncrypted('AES-256', 'ignored', 'ignored-too');
    const dict = encryptDict(doc);
    dict.set(PDFName.of('U'), PDFHexString.of('e0eb63408d578db5a3545ec9060b69b08fbe7a6962a317137b6b384fb01aab5c' + '0000000000000016' + '0000000000000000'));
    dict.set(PDFName.of('UE'), PDFHexString.of('00'.repeat(32)));
    // The file key is /UE decrypted under the hash of the key salt (all zero here), and /Perms must be
    // authentic under it (unlock checks that), so the fixture seals a matching /Perms with node:crypto.
    const password = new TextEncoder().encode('user-r6');
    const intermediate = hashRevision6(password, new Uint8Array([...password, ...new Uint8Array(8)]), new Uint8Array(0));
    const decipher = createDecipheriv('aes-256-cbc', intermediate, new Uint8Array(16));
    decipher.setAutoPadding(false);
    const fileKey = new Uint8Array(Buffer.concat([decipher.update(new Uint8Array(32)), decipher.final()]));
    const flags = dict.lookup(PDFName.of('P'), PDFNumber).asNumber() | 0;
    const block = new Uint8Array(16);
    new DataView(block.buffer).setInt32(0, flags, true);
    block.set([0xff, 0xff, 0xff, 0xff, 0x54, 0x61, 0x64, 0x62], 4);
    const perms = createCipheriv('aes-256-ecb', fileKey, null);
    perms.setAutoPadding(false);
    dict.set(PDFName.of('Perms'), PDFHexString.of(hex(new Uint8Array(Buffer.concat([perms.update(block), perms.final()])))));
    const input = await doc.save({ useObjectStreams: false });

    expect(await kindOf(input, 'user-r6')).toBe('user');
    expect(failureOf(await unlockPdf(input, 'user-r7'))).toBe('wrong-password');
  });

  it('AES-256 revision 5 (SHA-256 only): user and owner passwords', async () => {
    const sha = (...parts: Uint8Array[]): Uint8Array => {
      const hash = createHash('sha256');
      for (const part of parts) hash.update(part);
      return new Uint8Array(hash.digest());
    };
    const aes = (key: Uint8Array, data: Uint8Array): Uint8Array => {
      const cipher = createCipheriv('aes-256-cbc', key, new Uint8Array(16));
      cipher.setAutoPadding(false);
      return new Uint8Array(Buffer.concat([cipher.update(data), cipher.final()]));
    };
    // Revision 5 reads the password one byte per character (Latin-1), not as UTF-8.
    const enc = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
    const doc = await blankEncrypted('AES-256', 'ignored', 'ignored-too');
    const dict = encryptDict(doc);
    const fileKey = new Uint8Array(randomBytes(32));
    const salts = [0, 1, 2, 3].map(() => new Uint8Array(randomBytes(8)));
    const [uValidation, uKey, oValidation, oKey] = salts as [Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    const user = enc('usér-r5');
    const owner = enc('öwner-r5');
    const u = new Uint8Array([...sha(user, uValidation), ...uValidation, ...uKey]);
    const o = new Uint8Array([...sha(owner, oValidation, u), ...oValidation, ...oKey]);
    dict.set(PDFName.of('R'), PDFNumber.of(5));
    dict.set(PDFName.of('U'), PDFHexString.of(hex(u)));
    dict.set(PDFName.of('UE'), PDFHexString.of(hex(aes(sha(user, uKey), fileKey))));
    dict.set(PDFName.of('O'), PDFHexString.of(hex(o)));
    dict.set(PDFName.of('OE'), PDFHexString.of(hex(aes(sha(owner, oKey, u), fileKey))));
    const input = await doc.save({ useObjectStreams: false });

    expect(await kindOf(input, 'usér-r5')).toBe('user');
    expect(await kindOf(input, 'öwner-r5')).toBe('owner');
    expect(failureOf(await unlockPdf(input, 'user-r5'))).toBe('wrong-password');
  });

  for (const [label, edit] of [
    ['16 bytes', (cf: PDFDict) => cf.set(PDFName.of('Length'), PDFNumber.of(16))],
    ['128 bits', (cf: PDFDict) => cf.set(PDFName.of('Length'), PDFNumber.of(128))],
    ['none (the default of 128 bits)', (cf: PDFDict) => cf.delete(PDFName.of('Length'))],
  ] as const) {
    it(`AES-128 without a top-level /Length: the key length comes from the crypt filter (${label})`, async () => {
      const doc = await blankEncrypted('AES-128', 'user-cf', 'owner-cf');
      const dict = encryptDict(doc);
      dict.delete(PDFName.of('Length'));
      edit(doc.context.lookup(dict.lookup(PDFName.of('CF'), PDFDict).get(PDFName.of('StdCF')), PDFDict));
      const input = await doc.save({ useObjectStreams: false });
      expect(await kindOf(input, 'user-cf')).toBe('user');
      expect(await kindOf(input, 'owner-cf')).toBe('owner');
    });
  }

  it('RC4-128 without /Length falls back to 40 bits, like the library (the file then cannot be opened with the real key)', async () => {
    // A revision 3 file written with a 128-bit key but no /Length is read by the library with 40 bits:
    // neither password matches and the library refuses it, so there is no kind to report.
    const doc = await PDFDocument.create({ updateMetadata: false });
    doc.addPage([595, 842]);
    doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm: 'RC4-128', allowWeakCryptography: true });
    encryptDict(doc).delete(PDFName.of('Length'));
    const input = await doc.save({ useObjectStreams: false });
    expect(failureOf(await unlockPdf(input, 'u'))).toBe('wrong-password');
  });

  it('AES-256: a password with a lone surrogate is read as raw code units, like the library', async () => {
    const user = 'lone-\ud800-user';
    const owner = 'lone-\udc00-owner';
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: user, ownerPassword: owner });
    expect(await kindOf(input, user)).toBe('user');
    expect(await kindOf(input, owner)).toBe('owner');
  });
});

describe('unlockPdf: the password kind check keeps the password to itself', () => {
  const SECRET = 'Sentinel-Kind-Pw-7Q!';
  const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
  let calls: unknown[][] = [];

  beforeEach(() => {
    calls = [];
    for (const method of CONSOLE_METHODS) vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void calls.push(args));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  for (const algorithm of ALGORITHMS) {
    it(`${algorithm}: the result holds a kind and bytes only, and nothing is printed`, async () => {
      const input = await makeProtectedPdf({ algorithm, userPassword: SECRET, ownerPassword: `${SECRET}-owner` });
      for (const typed of [SECRET, `${SECRET}-owner`]) {
        const result = await unlockPdf(input, typed);
        expect(Object.keys(result).sort()).toEqual(['bytes', 'ok', 'passwordKind']);
        if (result.ok) expect(inspect({ ...result, bytes: undefined }, { depth: 8 })).not.toContain(SECRET);
      }
      const wrong = await unlockPdf(input, `${SECRET}-wrong`);
      expect(inspect(wrong, { depth: 8 })).not.toContain(SECRET);
      expect(Object.keys(wrong).sort()).toEqual(['ok', 'reason']);
      for (const args of calls) for (const a of args) expect(inspect(a, { depth: 8 })).not.toContain(SECRET);
      expect(calls).toEqual([]);
    });
  }

  it('AES-256 without Web Crypto: the file is refused as unsupported (its /Perms cannot be checked), and it unlocks again with it', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: 'user-secret', ownerPassword: 'owner-secret' });
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
    expect(await unlockPdf(input, 'user-secret')).toEqual({ ok: false, reason: 'unsupported' });
    expect(await unlockPdf(input, 'owner-secret')).toEqual({ ok: false, reason: 'unsupported' });
    vi.unstubAllGlobals();
    expect(await kindOf(input, 'user-secret')).toBe('user');
  });

  it('AES-256 with a Web Crypto that throws: the file is refused as unsupported, with no message kept', async () => {
    const input = await makeProtectedPdf({ algorithm: 'AES-256', userPassword: SECRET, ownerPassword: 'owner-secret' });
    const broken = { getRandomValues: crypto.getRandomValues.bind(crypto), subtle: { digest: () => Promise.reject(new Error(`boom ${SECRET}`)) } };
    vi.stubGlobal('crypto', broken);
    const result = await unlockPdf(input, SECRET);
    expect(result).toEqual({ ok: false, reason: 'unsupported' });
    expect(inspect(result, { depth: 8 })).not.toContain(SECRET);
    expect(calls).toEqual([]);
  });
});
