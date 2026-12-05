// Protected fixtures for the cases the library mishandles without an error (security review of 8.13):
// a decoy catalog, split crypt filters and an unencrypted XMP stream. Built from public library
// calls, like `makeProtectedPdf`.
import { PDFArray, PDFBool, PDFDict, PDFDocument, PDFName, PDFStream, StandardFonts } from '@cantoo/pdf-lib';
import { ALL_PERMISSIONS, encryptStrings, isWrittenUncompressed, type EncryptFn } from './fixtures';

export const XMP_TITLE = 'Xmp Title Fixture';
const XMP =
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">' +
  `${XMP_TITLE}</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

export const BODY = 'Fixture body text';
export const DECOY_TEXT = 'DECOY PAGE CONTENT';

type Algorithm = 'AES-128' | 'AES-256';

/** Replace the writer's encrypt function: `pick(objectNumber)` returns a replacement, or undefined to keep it. */
function overrideEncryptFn(doc: PDFDocument, pick: (objectNumber: number) => EncryptFn | undefined): void {
  const security = doc.context.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const real = security.getEncryptFn.bind(security);
  (security as unknown as { getEncryptFn: (o: number, g: number) => EncryptFn }).getEncryptFn = (o, g) => pick(o) ?? real(o, g);
}

/** Encrypt the strings of every object the way a conforming writer does (see `makeProtectedPdf`). */
function encryptAllStrings(doc: PDFDocument, objectStreams: boolean): void {
  const ctx = doc.context;
  const security = ctx.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const encryptRef = ctx.trailerInfo.Encrypt;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (ref === encryptRef) continue;
    if (objectStreams && !isWrittenUncompressed(ref, obj)) continue;
    const fn = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFStream) encryptStrings(obj.dict, fn);
    else if (obj instanceof PDFDict || obj instanceof PDFArray) encryptStrings(obj, fn);
  }
}

function encryptDict(doc: PDFDocument): PDFDict {
  return doc.context.lookup(doc.context.trailerInfo.Encrypt, PDFDict);
}

/**
 * AES-256 file with a cross-reference stream and object streams, whose real document has two pages
 * and which also holds a second, unreferenced catalog over a decoy page (higher object number).
 * The trailer (inside the cross-reference stream) names the real catalog.
 */
export async function makeDecoyCatalogPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const n of [1, 2]) doc.addPage([595, 842]).drawText(`Real page ${n}`, { x: 72, y: 700, size: 18, font });
  const decoy = doc.addPage([595, 842]);
  decoy.drawText(DECOY_TEXT, { x: 72, y: 700, size: 18, font });
  doc.removePage(2); // the leaf stays in the context, out of the real page tree
  const ctx = doc.context;
  const decoyPages = ctx.register(ctx.obj({ Type: 'Pages', Kids: [decoy.ref], Count: 1 }));
  decoy.node.set(PDFName.of('Parent'), decoyPages);
  ctx.register(ctx.obj({ Type: 'Catalog', Pages: decoyPages }));
  doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm: 'AES-256' });
  encryptAllStrings(doc, true);
  return doc.save({ useObjectStreams: true });
}

/**
 * A correct file whose strings and streams use different crypt filters, which the library cannot
 * undo: `strf-identity` encrypts only streams (/StrF /Identity), `stmf-identity` only strings
 * (/StmF /Identity). Written without object streams.
 */
export async function makeSplitFilterPdf(kind: 'strf-identity' | 'stmf-identity', algorithm: Algorithm): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(BODY, { x: 72, y: 700, size: 18, font });
  doc.setTitle('Plain Title');
  doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm });
  if (kind === 'strf-identity') {
    // The writer encrypts streams and leaves strings plain: with /StrF /Identity that is correct.
    encryptDict(doc).set(PDFName.of('StrF'), PDFName.of('Identity'));
  } else {
    encryptDict(doc).set(PDFName.of('StmF'), PDFName.of('Identity'));
    encryptAllStrings(doc, false);
    overrideEncryptFn(doc, () => (bytes) => bytes); // the writer then leaves streams plain
  }
  return doc.save({ useObjectStreams: false });
}

/** AES-128 file whose embedded-file filter (/EFF) differs from the stream filter. */
export async function makeSplitEmbeddedFilePdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage([595, 842]);
  doc.setTitle('Plain Title');
  doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm: 'AES-128' });
  encryptDict(doc).set(PDFName.of('EFF'), PDFName.of('Identity'));
  encryptAllStrings(doc, false);
  return doc.save({ useObjectStreams: false });
}

/**
 * File with /EncryptMetadata false. With AES-256 the catalog's XMP stream is stored in the clear.
 * With RC4-128 (/V 2) the entry means nothing: the key is not affected and the XMP is encrypted
 * like every other stream.
 */
export async function makeEncryptMetadataFalsePdf(objectStreams: boolean, algorithm: 'AES-256' | 'RC4-128' = 'AES-256'): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText(BODY, { x: 72, y: 700, size: 18, font });
  doc.setTitle('Plain Title');
  const ctx = doc.context;
  const xmpRef = ctx.register(ctx.stream(XMP, { Type: 'Metadata', Subtype: 'XML' }));
  doc.catalog.set(PDFName.of('Metadata'), xmpRef);
  doc.encrypt({ userPassword: 'u', ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm, allowWeakCryptography: algorithm === 'RC4-128' });
  encryptDict(doc).set(PDFName.of('EncryptMetadata'), PDFBool.False);
  encryptAllStrings(doc, objectStreams);
  if (algorithm === 'AES-256') overrideEncryptFn(doc, (objectNumber) => (objectNumber === xmpRef.objectNumber ? (bytes) => bytes : undefined));
  return doc.save({ useObjectStreams: objectStreams });
}

/**
 * AES-256 file with object streams that holds a stream with a /Crypt filter reached through an
 * indirect object, which lives in an encrypted object stream (invisible to a raw pass).
 * `userPassword` is the open password (`''` for an owner-only file, which a password-less inspect can open and look into).
 * `name`: /Filter points at an indirect /Crypt name; `array`: /Filter points at an indirect
 * [/Crypt]; `in-array`: /Filter is a direct array holding an indirect /Crypt name.
 */
export async function makeIndirectCryptFilterPdf(variant: 'name' | 'array' | 'in-array', userPassword = 'u'): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage([595, 842]);
  const ctx = doc.context;
  const cryptName = ctx.register(PDFName.of('Crypt'));
  const filter =
    variant === 'name' ? cryptName : variant === 'array' ? ctx.register(ctx.obj(['Crypt'])) : ctx.obj([cryptName]);
  const streamRef = ctx.register(ctx.stream('ATTACHMENT STORED IN THE CLEAR', { Filter: filter }));
  doc.catalog.set(PDFName.of('ProbeStream'), streamRef);
  doc.encrypt({ userPassword, ownerPassword: 'o', permissions: ALL_PERMISSIONS, algorithm: 'AES-256' });
  encryptAllStrings(doc, true);
  overrideEncryptFn(doc, (objectNumber) => (objectNumber === streamRef.objectNumber ? (bytes) => bytes : undefined));
  return doc.save({ useObjectStreams: true });
}
