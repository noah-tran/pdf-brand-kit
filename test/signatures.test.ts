import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  SIGNED_OVERWRITE_NOTE,
  detectSignatures,
  isSigned,
  preflight,
  signatureWarning,
  stampPdf,
} from '../src/core';
import { makeEncryptedPdf, makePdf, A4 } from './helpers/fixtures';
import { setPerms, sigFixture } from './helpers/signatures';

const ctxForStamp = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };

/** Detection on the saved and reloaded bytes, like the plugin does. */
async function detect(bytes: Uint8Array) {
  return detectSignatures(await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true }));
}

describe('detectSignatures', () => {
  it('reports nothing for a PDF without an AcroForm', async () => {
    expect(await detect(await makePdf([{ size: A4 }]))).toEqual({ count: 0, certified: false });
  });

  it('detects a signed field', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig', V: f.signed() })]);
    expect(await detect(await f.save())).toEqual({ count: 1, certified: false });
  });

  it('counts several signed fields', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig', V: f.signed() }), f.field({ FT: 'Sig', V: f.signed() })]);
    expect((await detect(await f.save())).count).toBe(2);
  });

  it('counts one signature dictionary once, even when two fields point at it', async () => {
    const f = await sigFixture();
    const value = f.signed();
    f.setFields([f.field({ FT: 'Sig', V: value }), f.field({ FT: 'Sig', V: value })]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('ignores an unsigned signature field (no /V)', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig' })]);
    expect(await detect(await f.save())).toEqual({ count: 0, certified: false });
  });

  it('ignores a /V without /ByteRange', async () => {
    const f = await sigFixture();
    const value = f.doc.context.register(f.doc.context.obj({ Type: 'Sig', Filter: 'Sample.Handler' }));
    f.setFields([f.field({ FT: 'Sig', V: value })]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('ignores a /V that is not a dictionary and a /ByteRange that is not an array', async () => {
    const f = await sigFixture();
    const odd = f.doc.context.register(f.doc.context.obj({ Type: 'Sig', ByteRange: 5 }));
    f.setFields([f.field({ FT: 'Sig', V: 7 }), f.field({ FT: 'Sig', V: odd })]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('ignores fields of another type that carry a signature-like value', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Tx', V: f.signed() }), f.field({ V: f.signed() })]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('finds a signature on a kid of a field tree', async () => {
    const f = await sigFixture();
    const kid = f.field({ FT: 'Sig', V: f.signed() });
    const parent = f.field({ Kids: [kid] });
    f.setFields([parent]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('uses a field type inherited from the parent (the kid has no /FT)', async () => {
    const f = await sigFixture();
    const signedKid = f.field({ V: f.signed() });
    const unsignedKid = f.field({});
    const parent = f.field({ FT: 'Sig', Kids: [signedKid, unsignedKid] });
    f.setFields([parent]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('inherits the type through several levels', async () => {
    const f = await sigFixture();
    const leaf = f.field({ V: f.signed() });
    const mid = f.field({ Kids: [leaf] });
    const top = f.field({ FT: 'Sig', Kids: [mid] });
    f.setFields([top]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('finds the inherited type through /Parent when the kid is listed before its parent', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const parentRef = ctx.nextRef();
    const kid = f.field({ V: f.signed(), Parent: parentRef });
    ctx.assign(parentRef, ctx.obj({ T: PDFString.of('P'), FT: 'Sig', Kids: [kid] }));
    f.setFields([kid, parentRef]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('finds the inherited type through several /Parent levels', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const topRef = ctx.nextRef();
    const midRef = ctx.nextRef();
    const leaf = f.field({ V: f.signed(), Parent: midRef });
    ctx.assign(midRef, ctx.obj({ T: PDFString.of('M'), Parent: topRef, Kids: [leaf] }));
    ctx.assign(topRef, ctx.obj({ T: PDFString.of('T'), FT: 'Sig', Kids: [midRef] }));
    f.setFields([leaf, topRef]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('does not loop on a /Parent cycle without any /FT', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const aRef = ctx.nextRef();
    const bRef = ctx.nextRef();
    ctx.assign(aRef, ctx.obj({ T: PDFString.of('A'), Parent: bRef, V: f.signed() }));
    ctx.assign(bRef, ctx.obj({ T: PDFString.of('B'), Parent: aRef }));
    f.setFields([aRef, bRef]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('does not treat a field whose parent chain has a non-signature type as a signature', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const parentRef = ctx.nextRef();
    const kid = f.field({ V: f.signed(), Parent: parentRef });
    ctx.assign(parentRef, ctx.obj({ T: PDFString.of('P'), FT: 'Tx', Kids: [kid] }));
    f.setFields([kid, parentRef]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('lets a kid override the inherited type', async () => {
    const f = await sigFixture();
    const kid = f.field({ FT: 'Tx', V: f.signed() });
    f.setFields([f.field({ FT: 'Sig', Kids: [kid] })]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('does not loop on a reference cycle in /Kids', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const parentRef = ctx.nextRef();
    const kid = f.field({ FT: 'Sig', V: f.signed(), Kids: [parentRef] });
    ctx.assign(parentRef, ctx.obj({ T: 'Parent', Kids: [kid, parentRef] }));
    f.setFields([parentRef, kid]);
    expect((await detect(await f.save())).count).toBe(1);
  });

  it('does not loop on a field that lists itself', async () => {
    const f = await sigFixture();
    const ctx = f.doc.context;
    const selfRef = ctx.nextRef();
    ctx.assign(selfRef, ctx.obj({ FT: 'Sig', Kids: [selfRef] }));
    f.setFields([selfRef]);
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('survives a very deep /Kids chain', async () => {
    const f = await sigFixture();
    let ref = f.field({ FT: 'Sig', V: f.signed() });
    for (let i = 0; i < 500; i++) ref = f.field({ Kids: [ref] });
    f.setFields([ref]);
    // Deeper than the depth limit: the signature is not reached, and nothing throws.
    expect((await detect(await f.save())).count).toBe(0);
  });

  it('copes with a malformed form structure', async () => {
    const f = await sigFixture();
    f.doc.catalog.set(PDFName.of('AcroForm'), f.doc.context.obj({ Fields: 'not an array' }));
    expect(await detect(await f.save())).toEqual({ count: 0, certified: false });

    const g = await sigFixture();
    g.setFields([g.field({ FT: 'Sig', Kids: 'oops' })]);
    expect(await detect(await g.save())).toEqual({ count: 0, certified: false });

    const h = await sigFixture();
    h.doc.catalog.set(PDFName.of('AcroForm'), h.doc.context.obj({ Fields: [1, 'x', null] }));
    expect(await detect(await h.save())).toEqual({ count: 0, certified: false });
  });

  it('detects certification through /Perms /DocMDP', async () => {
    const f = await sigFixture();
    const value = f.signed();
    f.setFields([f.field({ FT: 'Sig', V: value })]);
    setPerms(f.doc, { DocMDP: value });
    expect(await detect(await f.save())).toEqual({ count: 1, certified: true });
  });

  it('reports certification even without a signature field', async () => {
    const f = await sigFixture();
    setPerms(f.doc, { DocMDP: f.signed() });
    expect(await detect(await f.save())).toEqual({ count: 0, certified: true });
  });

  it('does not treat other /Perms entries (usage rights) as certification', async () => {
    const f = await sigFixture();
    setPerms(f.doc, { UR3: f.signed() });
    expect((await detect(await f.save())).certified).toBe(false);
  });
});

describe('detection does not touch the form', () => {
  it('adds no AcroForm to a PDF without one (preflight and stamp)', async () => {
    const bytes = await makePdf([{ size: A4 }]);
    const pre = await preflight(bytes);
    expect(pre.signatures).toEqual({ count: 0, certified: false });

    const out = await stampPdf(bytes, DEFAULT_KIT, {}, ctxForStamp);
    const stamped = await PDFDocument.load(out.bytes, { updateMetadata: false });
    expect(stamped.catalog.get(PDFName.of('AcroForm'))).toBeUndefined();
  });

  it('leaves a document without an AcroForm exactly as it was (detectSignatures called directly)', async () => {
    const doc = await PDFDocument.load(await makePdf([{ size: A4 }]), { updateMetadata: false });
    const before = doc.context.enumerateIndirectObjects().length;
    expect(detectSignatures(doc)).toEqual({ count: 0, certified: false });
    expect(doc.catalog.get(PDFName.of('AcroForm'))).toBeUndefined();
    expect(doc.context.enumerateIndirectObjects().length).toBe(before);
  });

  it('keeps /XFA in the AcroForm after detection', async () => {
    const f = await sigFixture();
    const template = f.doc.context.register(f.doc.context.obj({}));
    f.setFields([f.field({ FT: 'Sig', V: f.signed() })], { XFA: [PDFString.of('template'), template] });
    const doc = await PDFDocument.load(await f.save(), { updateMetadata: false });
    expect(detectSignatures(doc).count).toBe(1);
    const acro = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict);
    expect(acro.get(PDFName.of('XFA'))).toBeDefined();
    expect(acro.lookup(PDFName.of('XFA'), PDFArray).size()).toBe(2);
  });

  it('does not modify the document it inspects', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig', V: f.signed() })]);
    const bytes = await f.save();
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const before = doc.context.enumerateIndirectObjects().length;
    detectSignatures(doc);
    expect(doc.context.enumerateIndirectObjects().length).toBe(before);
    const acro = doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict);
    expect(acro.lookup(PDFName.of('Fields'), PDFArray).size()).toBe(1);
  });

  it('keeps the signature dictionaries in the stamped output', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig', V: f.signed() })]);
    const out = await stampPdf(await f.save(), DEFAULT_KIT, {}, ctxForStamp);
    expect(await detect(out.bytes)).toEqual({ count: 1, certified: false });
  });
});

describe('preflight signatures', () => {
  it('reports a signed PDF', async () => {
    const f = await sigFixture();
    f.setFields([f.field({ FT: 'Sig', V: f.signed() })]);
    const pre = await preflight(await f.save());
    expect(pre).toMatchObject({ encrypted: false, error: null, signatures: { count: 1, certified: false } });
  });

  it('reports a certified PDF', async () => {
    const f = await sigFixture();
    const value = f.signed();
    f.setFields([f.field({ FT: 'Sig', V: value })]);
    setPerms(f.doc, { DocMDP: value });
    expect((await preflight(await f.save())).signatures).toEqual({ count: 1, certified: true });
  });

  it('reports no signatures for an encrypted or an unreadable file', async () => {
    expect((await preflight(await makeEncryptedPdf())).signatures).toEqual({ count: 0, certified: false });
    const bad = await preflight(new Uint8Array([1, 2, 3, 4]));
    expect(bad.error).not.toBeNull();
    expect(bad.signatures).toEqual({ count: 0, certified: false });
  });
});

describe('signatureWarning', () => {
  const signed = { count: 1, certified: false };
  const certified = { count: 1, certified: true };

  it('is null for an unsigned PDF', () => {
    expect(signatureWarning({ count: 0, certified: false }, true)).toBeNull();
    expect(signatureWarning({ count: 0, certified: false }, false)).toBeNull();
    expect(isSigned({ count: 0, certified: false })).toBe(false);
    expect(isSigned(signed)).toBe(true);
    expect(isSigned({ count: 0, certified: true })).toBe(true);
  });

  it('describes the incremental save for signed and certified PDFs', () => {
    expect(signatureWarning(signed, true)).toContain('modified after it was signed');
    expect(signatureWarning(certified, true)).toBe('This PDF is certified. Stamping breaks the certification.');
  });

  it('says the signature becomes invalid when the file is rewritten', () => {
    expect(signatureWarning(signed, false)).toBe('Stamping makes the signature invalid.');
    expect(signatureWarning(certified, false)).toBe('Stamping makes the signature invalid.');
  });

  it('has the overwrite note', () => {
    expect(SIGNED_OVERWRITE_NOTE).toMatch(/always stamped to a new file/);
  });
});
