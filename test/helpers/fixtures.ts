// PDF fixtures generated with @cantoo/pdf-lib.
import {
  PDFArray,
  PDFCatalog,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFInvalidObject,
  PDFName,
  PDFNumber,
  PDFPageLeaf,
  PDFPageTree,
  PDFRef,
  PDFStream,
  PDFString,
  StandardFonts,
  degrees,
  pushGraphicsState,
  scale,
} from '@cantoo/pdf-lib';
import type { PDFObject, SecurityOptions } from '@cantoo/pdf-lib';

export type EncryptFn = (buffer: Uint8Array) => Uint8Array;

export const A4: [number, number] = [595.28, 841.89];
export const LETTER: [number, number] = [612, 792];
export const A5: [number, number] = [419.53, 595.28];

export interface PageSpec {
  /** MediaBox size; the MediaBox origin is (0, 0). */
  size: [number, number];
  rotate?: 0 | 90 | 180 | 270;
  /** Move the MediaBox origin: [x, y, width, height]. */
  mediaBox?: [number, number, number, number];
  /** [x, y, width, height] in user space. */
  cropBox?: [number, number, number, number];
  /** Leave a scaled CTM open at the end of the page content (a sloppy exporter). */
  leakCtm?: boolean;
}

export async function makePdf(specs: PageSpec[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  specs.forEach((spec, i) => {
    const page = doc.addPage(spec.size);
    page.drawText(`Body text of page ${i + 1}`, { x: 100, y: spec.size[1] / 2, size: 14, font });
    if (spec.mediaBox) page.setMediaBox(...spec.mediaBox);
    if (spec.cropBox) page.setCropBox(...spec.cropBox);
    if (spec.rotate) page.setRotation(degrees(spec.rotate));
    if (spec.leakCtm) page.pushOperators(pushGraphicsState(), scale(0.5, 0.5));
  });
  return doc.save();
}

// --- Page geometry fixtures (task 8.4) ---------------------------------------------------------
// A separate block so task branches that add fixtures elsewhere in this file merge cleanly.

export const A4_LANDSCAPE: [number, number] = [A4[1], A4[0]];

export interface GeometryPageSpec extends Omit<PageSpec, 'rotate'> {
  /** The page's own /Rotate, any number. pdf-lib's `setRotation` only accepts multiples of 90. */
  rotate?: number;
  /** /UserUnit of the page. */
  userUnit?: number;
  /** Written as the page's /Rotate or /UserUnit as is, for values that are not numbers (a name, a string, ...). */
  rawRotate?: PDFObject;
  rawUserUnit?: PDFObject;
}

export interface GeometryPdfOptions {
  /** /Rotate on the page tree root; pages without their own /Rotate inherit it. */
  inheritedRotate?: number;
}

/** Like `makePdf`, plus a raw /Rotate (45, -90, ...), an inherited /Rotate and /UserUnit. */
export async function makeGeometryPdf(specs: GeometryPageSpec[], options: GeometryPdfOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  specs.forEach((spec, i) => {
    const page = doc.addPage(spec.size);
    page.drawText(`Body text of page ${i + 1}`, { x: 100, y: spec.size[1] / 2, size: 14, font });
    if (spec.mediaBox) page.setMediaBox(...spec.mediaBox);
    if (spec.cropBox) page.setCropBox(...spec.cropBox);
    if (spec.rotate !== undefined) page.node.set(PDFName.of('Rotate'), PDFNumber.of(spec.rotate));
    if (spec.userUnit !== undefined) page.node.set(PDFName.of('UserUnit'), PDFNumber.of(spec.userUnit));
    if (spec.rawRotate) page.node.set(PDFName.of('Rotate'), spec.rawRotate);
    if (spec.rawUserUnit) page.node.set(PDFName.of('UserUnit'), spec.rawUserUnit);
    if (spec.leakCtm) page.pushOperators(pushGraphicsState(), scale(0.5, 0.5));
  });
  if (options.inheritedRotate !== undefined) {
    doc.catalog.Pages().set(PDFName.of('Rotate'), PDFNumber.of(options.inheritedRotate));
  }
  return doc.save();
}

// --- end of page geometry fixtures --------------------------------------------------------------

export const XMP_XML =
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
  '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
  '<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/">' +
  '<dc:title><rdf:Alt><rdf:li xml:lang="x-default">Sample XMP title</rdf:li></rdf:Alt></dc:title>' +
  '</rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';

/**
 * Three pages of mixed sizes, with Info fields, an XMP stream, a nested
 * outline and internal links (explicit destinations and GoTo actions).
 */
export async function makeRichPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const sizes = [A4, LETTER, A5];
  const pages = sizes.map((s, i) => {
    const p = doc.addPage(s);
    p.drawText(`Body text of page ${i + 1}`, { x: 100, y: s[1] / 2, size: 14, font });
    return p;
  });

  doc.setTitle('Rich Fixture Title');
  doc.setAuthor('Fixture Author');
  doc.setSubject('Fixture subject');
  doc.setKeywords(['alpha', 'beta']);
  doc.setProducer('Fixture Producer 1.0');
  doc.setCreator('Fixture Creator 2.0');
  doc.setCreationDate(new Date('2024-01-02T03:04:05Z'));
  doc.setModificationDate(new Date('2024-02-03T04:05:06Z'));

  const ctx = doc.context;
  const xmp = ctx.stream(XMP_XML, { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(xmp));

  // Outline: Chapter 1 (page 1) > Section 1.1 (page 2); Chapter 2 (page 3)
  const outlines = ctx.nextRef();
  const ch1 = ctx.nextRef();
  const sec11 = ctx.nextRef();
  const ch2 = ctx.nextRef();
  const dest = (i: number) => [pages[i]!.ref, PDFName.of('Fit')];
  ctx.assign(ch1, ctx.obj({ Title: PDFHexString.fromText('Chapter 1'), Parent: outlines, Next: ch2, First: sec11, Last: sec11, Count: 1, Dest: dest(0) }));
  ctx.assign(sec11, ctx.obj({ Title: PDFHexString.fromText('Section 1.1'), Parent: ch1, Dest: dest(1) }));
  ctx.assign(ch2, ctx.obj({ Title: PDFHexString.fromText('Chapter 2'), Parent: outlines, Prev: ch1, Dest: dest(2) }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: ch1, Last: ch2, Count: 3 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);

  // Links on page 1: -> page 3 (Dest), -> page 2 (GoTo), plus a URI link that must not count.
  const link = (rect: number[], extra: Record<string, unknown>): PDFRef =>
    ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: rect, Border: [0, 0, 0], ...extra }));
  pages[0]!.node.addAnnot(link([100, 700, 200, 720], { Dest: dest(2) }));
  pages[0]!.node.addAnnot(link([100, 650, 200, 670], { A: ctx.obj({ S: 'GoTo', D: dest(1) }) }));
  pages[0]!.node.addAnnot(link([100, 600, 200, 620], { A: ctx.obj({ S: 'URI', URI: PDFHexString.fromText('https://example.com/') }) }));
  // Link on page 3 back to page 1.
  pages[2]!.node.addAnnot(link([50, 500, 150, 520], { Dest: dest(0) }));

  return doc.save();
}

export async function makeEncryptedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage(A4);
  doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret' });
  return doc.save();
}

/** Encrypted PDF with text on its pages (encrypted content streams, as real exporters write). */
export async function makeEncryptedTextPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 2; i++) doc.addPage(A4).drawText(`Encrypted page ${i}`, { x: 72, y: 700, size: 18, font });
  doc.encrypt({ userPassword: 'user-secret', ownerPassword: 'owner-secret', permissions: { printing: 'highResolution' } });
  return doc.save();
}

/** Two A4 pages whose text hugs the very top and very bottom edges (an exporter with tiny margins). */
export async function makeEdgeTextPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < 2; i++) {
    const page = doc.addPage(A4);
    page.drawText('Text at the very top', { x: 60, y: A4[1] - 14, size: 12, font });
    page.drawText('Text at the very bottom', { x: 60, y: 12, size: 10, font });
  }
  return doc.save();
}

/** A one-page PDF with the given Title metadata (none when null). */
export async function makeTitledPdf(title: string | null): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage(A4);
  if (title !== null) doc.setTitle(title);
  return doc.save();
}

// ---------------------------------------------------------------------------------------------
// Correctly encrypted fixtures (task 8.2).
//
// `doc.encrypt()` + `doc.save()` encrypts streams only, never strings (TRD §5.1 item 3), so a file
// it writes is not a valid protected PDF: viewers see garbage in the Title, outline and links.
// `makeProtectedPdf` encrypts the strings itself (ISO 32000-1 §7.6.2) with the library's public
// `getEncryptFn`, which gives fixtures that real readers (and pdf.js) open. `makeEncryptedPdf` and
// `makeEncryptedTextPdf` above stay as they are: they are enough for detection tests.
// ---------------------------------------------------------------------------------------------

export type ProtectedAlgorithm = 'AES-256' | 'AES-128' | 'RC4-128' | 'RC4-40';

export interface ProtectedPdfOptions {
  /** Default 'AES-256'. */
  algorithm?: ProtectedAlgorithm;
  /** Write object streams and a cross-reference stream (PDF 1.5). Default false: classic xref. */
  objectStreams?: boolean;
  /** Open password. Default 'user-secret'; '' makes an owner-only file. */
  userPassword?: string;
  /** Default 'owner-secret'. */
  ownerPassword?: string;
  /**
   * Permissions in the library's own terms. Omitted keys are ALLOWED here (the library itself
   * denies every omitted key, so the helper starts from `ALL_PERMISSIONS`).
   */
  permissions?: SecurityOptions['permissions'];
  /**
   * Add one object whose bytes are not valid PDF syntax (written as they are, never encrypted), so
   * it is invalid both in a raw load and in a decrypting load. Default false.
   */
  invalidObject?: boolean;
  /**
   * Add a stream with its own /Crypt filter (alone or in a filter array). The library does not
   * apply per-stream crypt filters, so such a file is unsupported. Default none.
   */
  cryptFilterStream?: 'single' | 'array';
}

/** Every permission granted: the base `makeProtectedPdf` applies `options.permissions` over. */
export const ALL_PERMISSIONS = {
  printing: 'highResolution',
  modifying: true,
  copying: true,
  annotating: true,
  fillingForms: true,
  contentAccessibility: true,
  documentAssembly: true,
} as const;

/** Text and metadata every protected fixture carries, for assertions. */
export const PROTECTED_FIXTURE = {
  title: 'Protected Fixture Title',
  author: 'Fixture Author',
  outlineTitle: 'Chapter One',
  uri: 'https://example.com/',
  namedDest: 'sec-2',
  pageText: (page: number): string => `Protected body text of page ${page}`,
  pageCount: 2,
  /** Catalog /Lang: the catalog is never put in an object stream, so this string is always encrypted by the helper's own pass. */
  language: 'en-US',
} as const;

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function encryptValue(value: PDFObject, fn: EncryptFn): PDFObject {
  if (value instanceof PDFString || value instanceof PDFHexString) return PDFHexString.of(toHex(fn(value.asBytes())));
  if (value instanceof PDFDict || value instanceof PDFArray) encryptStrings(value, fn);
  return value;
}

/** Replace every string in `obj` (through direct arrays and dictionaries) with its encrypted hex form. */
export function encryptStrings(obj: PDFDict | PDFArray, fn: EncryptFn): void {
  if (obj instanceof PDFDict) {
    for (const [key, value] of obj.entries()) {
      const next = encryptValue(value, fn);
      if (next !== value) obj.set(key, next);
    }
  } else {
    for (let i = 0; i < obj.size(); i++) {
      const value = obj.get(i);
      const next = encryptValue(value, fn);
      if (next !== value) obj.set(i, next);
    }
  }
}

/**
 * Whether the object writer keeps `obj` outside an object stream. Objects inside an object stream
 * are encrypted as part of that stream, so their strings must stay plain; every other object
 * needs its strings encrypted. This mirrors the library's object stream writer.
 */
export function isWrittenUncompressed(ref: PDFRef, obj: PDFObject): boolean {
  return (
    obj instanceof PDFStream ||
    obj instanceof PDFInvalidObject ||
    obj instanceof PDFCatalog ||
    obj instanceof PDFPageTree ||
    obj instanceof PDFPageLeaf ||
    ref.generationNumber !== 0 ||
    (obj instanceof PDFDict && obj.lookup(PDFName.of('Type')) === PDFName.of('Sig'))
  );
}

/**
 * A two-page protected PDF with a Title, Author, one outline item, a named destination and two
 * links (a named destination and a URI), whose strings are encrypted the way the standard says.
 */
export async function makeProtectedPdf(options: ProtectedPdfOptions = {}): Promise<Uint8Array> {
  const algorithm = options.algorithm ?? 'AES-256';
  const objectStreams = options.objectStreams ?? false;
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [1, 2].map((n) => {
    const page = doc.addPage(A4);
    page.drawText(PROTECTED_FIXTURE.pageText(n), { x: 72, y: 700, size: 18, font });
    return page;
  });
  doc.setTitle(PROTECTED_FIXTURE.title);
  doc.setAuthor(PROTECTED_FIXTURE.author);

  const ctx = doc.context;
  if (options.cryptFilterStream) {
    const filter = options.cryptFilterStream === 'single' ? 'Crypt' : ['FlateDecode', 'Crypt'];
    ctx.register(ctx.stream(new Uint8Array([1, 2, 3]), { Filter: filter }));
  }
  if (options.invalidObject) ctx.register(PDFInvalidObject.of(new TextEncoder().encode('<< /Broken [ ) >>')));
  doc.catalog.set(PDFName.of('Lang'), PDFString.of(PROTECTED_FIXTURE.language));
  const outlines = ctx.nextRef();
  const item = ctx.nextRef();
  ctx.assign(item, ctx.obj({ Title: PDFHexString.fromText(PROTECTED_FIXTURE.outlineTitle), Parent: outlines, Dest: [pages[1]!.ref, PDFName.of('Fit')] }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  const dests = ctx.register(ctx.obj({ Names: [PDFString.of(PROTECTED_FIXTURE.namedDest), ctx.obj([pages[1]!.ref, PDFName.of('Fit')])] }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: dests }));
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 200, 620], Dest: PDFString.of(PROTECTED_FIXTURE.namedDest) }));
  const uri = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 560, 200, 580], A: ctx.obj({ S: 'URI', URI: PDFString.of(PROTECTED_FIXTURE.uri) }) }));
  pages[0]!.node.addAnnot(link);
  pages[0]!.node.addAnnot(uri);

  doc.encrypt({
    userPassword: options.userPassword ?? 'user-secret',
    ownerPassword: options.ownerPassword ?? 'owner-secret',
    permissions: { ...ALL_PERMISSIONS, ...options.permissions },
    algorithm,
    allowWeakCryptography: algorithm.startsWith('RC4'),
  });
  const security = ctx.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const encryptRef = ctx.trailerInfo.Encrypt;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (encryptRef && ref === encryptRef) continue;
    if (objectStreams && !isWrittenUncompressed(ref, obj)) continue;
    const fn = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFStream) encryptStrings(obj.dict, fn);
    else if (obj instanceof PDFDict || obj instanceof PDFArray) encryptStrings(obj, fn);
  }
  return doc.save({ useObjectStreams: objectStreams });
}

/**
 * A PDF whose /Encrypt names a security handler that is not the Standard one (a vendor plug-in
 * handler). No reader without that plug-in can open it, so the plugin must report it as
 * unsupported. The page content is NOT encrypted: the file only claims to be.
 */
export async function makeCustomHandlerPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.addPage(A4);
  const ctx = doc.context;
  ctx.trailerInfo.Encrypt = ctx.register(
    ctx.obj({
      Filter: 'SomeCustomHandler',
      SubFilter: 'Custom.v1',
      V: 0,
      Length: 128,
      CustomData: PDFHexString.of('00112233445566778899aabbccddeeff'),
    }),
  );
  const id = PDFHexString.of('0123456789abcdef0123456789abcdef');
  ctx.trailerInfo.ID = ctx.obj([id, id]);
  return doc.save({ useObjectStreams: false });
}
