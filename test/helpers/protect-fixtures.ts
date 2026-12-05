// A plain PDF with a string in every place a protected output must encrypt (task 8.14), and helpers
// that look for those strings in raw bytes. Built from public library calls.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFStream,
  PDFString,
  StandardFonts,
  type PDFObject,
} from '@cantoo/pdf-lib';

/** Unique strings, one per place. Each must be absent from a protected output in every encoding. */
export const MARKERS = {
  title: 'Marker Title Q7',
  author: 'Marker Author Q7',
  /** The Info /Subject is a reference to an object that is a bare string. */
  indirectSubject: 'Marker Indirect Subject Q7',
  keywords: 'Marker Keywords Q7',
  creator: 'Marker Creator Q7',
  producer: 'Marker Producer Q7',
  xmp: 'Marker Xmp Title Q7',
  outline: 'Marker Outline Q7',
  outlineChild: 'Marker Outline Child Q7',
  destName: 'marker-dest-q7',
  uri: 'https://example.com/marker-q7',
  textAnnotContents: 'Marker Annotation Contents Q7',
  textAnnotAuthor: 'Marker Annotation Author Q7',
  fieldName: 'marker_field_q7',
  fieldValue: 'Marker Field Value Q7',
  fieldDefault: '/Helv 0 Tf 0 g MarkerDefaultAppearanceQ7',
  fileName: 'marker-attachment-q7.txt',
  fileDescription: 'Marker Attachment Description Q7',
  attachmentData: 'MARKER ATTACHMENT STREAM DATA Q7',
  plainStream: 'MARKER PLAIN STREAM DATA Q7',
  streamDictNested: 'Marker Nested In Stream Dict Q7',
  nestedArray: 'Marker Deep Array Q7',
  nestedDict: 'Marker Deep Dict Q7',
  orphan: 'Marker Orphan Object Q7',
  sigReason: 'Marker Signature Reason Q7',
  sigName: 'Marker Signature Name Q7',
  untypedSigReason: 'Marker Untyped Signature Reason Q7',
  /** The fixture's literal string is this text, then a space, an escaped backslash, a space and an escaped "(x)". */
  literalOddBytes: 'Marker Odd Literal Q7',
  nonAscii: 'Marker Naïve Café Q7',
} as const;

/** The /Contents of the two signature dictionaries. They are sealed like every other string. */
export const SIG_CONTENTS_HEX = '5a'.repeat(48);
export const UNTYPED_SIG_CONTENTS_HEX = '3c'.repeat(48);

const XMP =
  '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/">' +
  '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" ' +
  'xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">' +
  `${MARKERS.xmp}</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;

export interface RichPlainOptions {
  /** Write object streams and a cross-reference stream (what stampPdf writes). Default true. */
  objectStreams?: boolean;
  /** Add the two signature dictionaries (fake signatures). Default true. */
  signatures?: boolean;
}

/** Plain two-page PDF with a marker string in each place a protected output must seal. */
export async function makeRichPlainPdf(options: RichPlainOptions = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = [1, 2].map((n) => {
    const page = doc.addPage([595, 842]);
    page.drawText(`Rich body text of page ${n}`, { x: 72, y: 700, size: 18, font });
    return page;
  });
  const ctx = doc.context;
  const hex = (text: string): PDFHexString => PDFHexString.fromText(text);

  // Info: the /Subject is a reference to a bare string object.
  doc.setTitle(MARKERS.title);
  doc.setAuthor(MARKERS.author);
  doc.setKeywords([MARKERS.keywords]);
  doc.setCreator(MARKERS.creator);
  doc.setProducer(MARKERS.producer);
  const info = ctx.lookup(ctx.trailerInfo.Info, PDFDict);
  info.set(PDFName.of('Subject'), ctx.register(PDFString.of(MARKERS.indirectSubject)));

  // XMP and an unrelated plain stream, both stored uncompressed.
  doc.catalog.set(PDFName.of('Metadata'), ctx.register(ctx.stream(XMP, { Type: 'Metadata', Subtype: 'XML' })));
  doc.catalog.set(PDFName.of('MarkerStream'), ctx.register(ctx.stream(MARKERS.plainStream)));
  doc.catalog.set(PDFName.of('MarkerStreamWithStrings'), ctx.register(ctx.stream('x', { Custom: [PDFString.of(MARKERS.streamDictNested)] })));

  // Outline with a child, names tree, named destinations.
  const outlines = ctx.nextRef();
  const item = ctx.nextRef();
  const child = ctx.nextRef();
  ctx.assign(child, ctx.obj({ Title: hex(MARKERS.outlineChild), Parent: item, Dest: [pages[1]!.ref, PDFName.of('Fit')] }));
  ctx.assign(item, ctx.obj({ Title: hex(MARKERS.outline), Parent: outlines, First: child, Last: child, Count: 1, Dest: [pages[0]!.ref, PDFName.of('Fit')] }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 2 }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  const dests = ctx.register(ctx.obj({ Names: [PDFString.of(MARKERS.destName), ctx.obj([pages[1]!.ref, PDFName.of('Fit')])] }));
  const attachment = ctx.register(ctx.stream(MARKERS.attachmentData, { Type: 'EmbeddedFile' }));
  const fileSpec = ctx.register(
    ctx.obj({ Type: 'Filespec', F: PDFString.of(MARKERS.fileName), UF: hex(MARKERS.fileName), Desc: hex(MARKERS.fileDescription), EF: { F: attachment } }),
  );
  const embedded = ctx.register(ctx.obj({ Names: [PDFString.of(MARKERS.fileName), fileSpec] }));
  doc.catalog.set(PDFName.of('Names'), ctx.obj({ Dests: dests, EmbeddedFiles: embedded }));

  // Annotations: links, a text annotation and a form field with a value.
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 200, 620], Dest: PDFString.of(MARKERS.destName) }));
  const uri = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 560, 200, 580], A: ctx.obj({ S: 'URI', URI: PDFString.of(MARKERS.uri) }) }));
  const note = ctx.register(
    ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [72, 500, 92, 520], Contents: hex(MARKERS.textAnnotContents), T: hex(MARKERS.textAnnotAuthor) }),
  );
  const widget = ctx.register(
    ctx.obj({
      Type: 'Annot',
      Subtype: 'Widget',
      FT: 'Tx',
      Rect: [72, 400, 272, 420],
      T: PDFString.of(MARKERS.fieldName),
      V: hex(MARKERS.fieldValue),
      DV: hex(MARKERS.fieldValue),
      DA: PDFString.of(MARKERS.fieldDefault),
    }),
  );
  for (const annot of [link, uri, note, widget]) pages[0]!.node.addAnnot(annot);
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [widget], DA: PDFString.of(MARKERS.fieldDefault) }));

  // Deeply nested direct values, an odd literal and a non-ASCII hex string, and an orphan object.
  doc.catalog.set(
    PDFName.of('MarkerNested'),
    ctx.obj({ Deep: [[[PDFString.of(MARKERS.nestedArray), { Deeper: { Key: PDFString.of(MARKERS.nestedDict) } }]]], Odd: PDFString.of(`${MARKERS.literalOddBytes} \\\\ \\(x\\)`), Wide: hex(MARKERS.nonAscii), Empty: PDFString.of('') }),
  );
  ctx.register(ctx.obj({ Orphan: PDFString.of(MARKERS.orphan) }));

  if (options.signatures ?? true) {
    const typed = ctx.register(
      ctx.obj({
        Type: 'Sig',
        Filter: 'Sample.Handler',
        SubFilter: 'sample.detached',
        ByteRange: [0, 100, 200, 300],
        Contents: PDFHexString.of(SIG_CONTENTS_HEX),
        Reason: PDFString.of(MARKERS.sigReason),
        Name: hex(MARKERS.sigName),
      }),
    );
    const untyped = ctx.register(
      ctx.obj({
        Filter: 'Sample.Handler',
        ByteRange: [0, 100, 200, 300],
        Contents: PDFHexString.of(UNTYPED_SIG_CONTENTS_HEX),
        Reason: PDFString.of(MARKERS.untypedSigReason),
      }),
    );
    const fields = ctx.obj([
      ctx.register(ctx.obj({ FT: 'Sig', T: PDFString.of('Sig1'), V: typed })),
      ctx.register(ctx.obj({ FT: 'Sig', T: PDFString.of('Sig2'), V: untyped })),
    ]);
    const acro = ctx.lookup(doc.catalog.get(PDFName.of('AcroForm')), PDFDict);
    const all = ctx.lookup(acro.get(PDFName.of('Fields')), PDFArray);
    for (const f of fields.asArray()) all.push(f);
  }
  return doc.save({ useObjectStreams: options.objectStreams ?? true });
}

// ---------------------------------------------------------------------------------------------
// Looking for plaintext in raw bytes.
// ---------------------------------------------------------------------------------------------

function latin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}

/** The forms in which a PDF can hold `text`: literal, hex, UTF-16BE (literal and hex), lowercased for matching. */
function forms(text: string): string[] {
  const ascii = Array.from(text, (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('');
  const utf16 = Array.from(text, (c) => c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  const utf8 = Array.from(new TextEncoder().encode(text), (b) => b.toString(16).padStart(2, '0')).join('');
  const wideLiteral = Array.from(text, (c) => `\0${c}`).join('');
  return [text, ascii, utf16, utf8, wideLiteral].map((f) => f.toLowerCase());
}

/** True when `text` appears in `bytes` in any common encoding (case-insensitive for hex). */
export function holdsText(bytes: Uint8Array, text: string): boolean {
  const hay = latin1(bytes).toLowerCase();
  return forms(text).some((f) => hay.includes(f));
}

/** Every string (decoded to bytes) in a document, with the object it sits in. Plain recursion: test code. */
export function allStrings(doc: PDFDocument): Array<{ ref: string; bytes: Uint8Array; owner: PDFDict | null }> {
  const out: Array<{ ref: string; bytes: Uint8Array; owner: PDFDict | null }> = [];
  const visit = (value: PDFObject | undefined, ref: string, owner: PDFDict | null, seen: Set<PDFObject>): void => {
    if (value instanceof PDFString || value instanceof PDFHexString) out.push({ ref, bytes: value.asBytes(), owner });
    else if (value instanceof PDFStream) visit(value.dict, ref, owner, seen);
    else if (value instanceof PDFDict) {
      if (seen.has(value)) return;
      seen.add(value);
      for (const [, v] of value.entries()) visit(v, ref, value, seen);
    } else if (value instanceof PDFArray) {
      if (seen.has(value)) return;
      seen.add(value);
      for (const v of value.asArray()) visit(v, ref, owner, seen);
    }
  };
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) visit(obj, `${ref.objectNumber} ${ref.generationNumber}`, null, new Set());
  return out;
}
