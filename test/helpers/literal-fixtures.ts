// Protected fixtures whose strings are LITERAL strings (parentheses), encrypted per object the way a
// real producer writes them, with every byte that needs it written as an octal escape (task 8.14
// follow-up, workaround C). The same text goes into every place a reader looks at. Built from
// public library calls.
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, StandardFonts, type PDFObject } from '@cantoo/pdf-lib';
import { ALL_PERMISSIONS, isWrittenUncompressed, type ProtectedAlgorithm } from './fixtures';

export const STREAM_DATA = 'Literal fixture stream data';
export const OPEN_PASSWORD = 'u';
export const OWNER_PASSWORD = 'o';

const BACKSLASH = String.fromCharCode(0x5c);

/** A literal string's body for `bytes`: ( ) and the backslash escaped, every other non-printable byte as a 3-digit octal escape. */
export function escapeLiteral(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += BACKSLASH + String.fromCharCode(b);
    else if (b < 0x20 || b > 0x7e) out += BACKSLASH + b.toString(8).padStart(3, '0');
    else out += String.fromCharCode(b);
  }
  return out;
}

export const textBytes = (text: string): Uint8Array => new TextEncoder().encode(text);

/** Every place the fixture holds the text in, in the order `readPlaces` lists them. */
export const PLACES = [
  'info.Title',
  'outline.Title',
  'link.URI',
  'annot.Contents',
  'bare string object',
  'stream dict.Note',
  'catalog.Lang',
  'nested[0]',
  'nested[1][0]',
  'nested[2].K',
  'indirect array[0]',
] as const;
export type Place = (typeof PLACES)[number];

export interface LiteralPdfOptions {
  algorithm: ProtectedAlgorithm;
  /** Object streams: the objects the writer packs into one keep their strings plain (escaped, never encrypted one by one). */
  objectStreams: boolean;
  /** The text of every place (raw bytes). */
  text: Uint8Array;
}

export interface LiteralPdf {
  bytes: Uint8Array;
  /** The object number of the Info dictionary. */
  infoNumber: number;
  /** `bytes` encrypted the way the file's writer does for the top-level object `objectNumber` (generation 0). */
  seal(objectNumber: number, bytes: Uint8Array): Uint8Array;
}

/** Encrypt `bytes` the way the writer does for the object `ref`, then write them as the library reads a literal. */
type LiteralFor = (ref: PDFRef) => PDFString;

export async function makeLiteralPdf({ algorithm, objectStreams, text }: LiteralPdfOptions): Promise<LiteralPdf> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  page.drawText('Literal body text', { x: 72, y: 700, size: 18, font });
  doc.setTitle('placeholder');
  const ctx = doc.context;
  const placeholder = (): PDFString => PDFString.of('x');

  const infoRef = ctx.trailerInfo.Info as PDFRef;
  const outlines = ctx.nextRef();
  const item = ctx.nextRef();
  ctx.assign(item, ctx.obj({ Title: placeholder(), Parent: outlines, Dest: [page.ref, PDFName.of('Fit')] }));
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: item, Last: item, Count: 1 }));
  const action = ctx.obj({ S: 'URI', URI: placeholder() });
  const link = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [72, 600, 200, 620], A: action }));
  const note = ctx.register(ctx.obj({ Type: 'Annot', Subtype: 'Text', Rect: [72, 500, 92, 520], Contents: placeholder() }));
  page.node.addAnnot(link);
  page.node.addAnnot(note);
  const bare = ctx.register(placeholder());
  const stream = ctx.register(ctx.stream(STREAM_DATA, { Note: placeholder() }));
  const inner = ctx.obj([placeholder()]);
  const nestedDict = ctx.obj({ K: placeholder() });
  const nested = ctx.obj([placeholder(), inner, nestedDict]);
  const indirectArray = ctx.obj([placeholder()]);
  const indirectArrayRef = ctx.register(indirectArray);
  doc.catalog.set(PDFName.of('Lang'), placeholder());
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  doc.catalog.set(PDFName.of('Bare'), bare);
  doc.catalog.set(PDFName.of('Stm'), stream);
  doc.catalog.set(PDFName.of('Nested'), nested);
  doc.catalog.set(PDFName.of('Arr'), indirectArrayRef);

  doc.encrypt({
    userPassword: OPEN_PASSWORD,
    ownerPassword: OWNER_PASSWORD,
    permissions: ALL_PERMISSIONS,
    algorithm,
    allowWeakCryptography: algorithm.startsWith('RC4'),
  });
  const security = ctx.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const literalFor: LiteralFor = (ref) => {
    const obj = ctx.lookup(ref);
    // An object that goes into an object stream is encrypted with the stream, not string by string.
    const packed = objectStreams && obj !== undefined && !isWrittenUncompressed(ref, obj);
    const stored = packed ? text : security.getEncryptFn(ref.objectNumber, ref.generationNumber)(text);
    return PDFString.of(escapeLiteral(stored));
  };
  const root = ctx.trailerInfo.Root as PDFRef;
  const dictOf = (ref: PDFRef): PDFDict => ctx.lookup(ref, PDFDict);

  dictOf(infoRef).set(PDFName.of('Title'), literalFor(infoRef));
  dictOf(item).set(PDFName.of('Title'), literalFor(item));
  action.set(PDFName.of('URI'), literalFor(link));
  dictOf(note).set(PDFName.of('Contents'), literalFor(note));
  ctx.assign(bare, literalFor(bare));
  ctx.lookup(stream, PDFStream).dict.set(PDFName.of('Note'), literalFor(stream));
  doc.catalog.set(PDFName.of('Lang'), literalFor(root));
  nested.set(0, literalFor(root));
  inner.set(0, literalFor(root));
  nestedDict.set(PDFName.of('K'), literalFor(root));
  indirectArray.set(0, literalFor(indirectArrayRef));

  return {
    bytes: await doc.save({ useObjectStreams: objectStreams }),
    infoNumber: infoRef.objectNumber,
    seal: (objectNumber, bytes) => security.getEncryptFn(objectNumber, 0)(bytes),
  };
}

function bytesOf(value: PDFObject | undefined): Uint8Array {
  if (value instanceof PDFString || value instanceof PDFHexString) return value.asBytes();
  throw new Error(`not a string: ${String(value)}`);
}

/** The bytes of the string in every place of an UNENCRYPTED document built by `makeLiteralPdf`, read by structure. */
export function readPlaces(doc: PDFDocument): Record<Place, Uint8Array> {
  const ctx = doc.context;
  const catalog = doc.catalog;
  const info = ctx.lookup(ctx.trailerInfo.Info, PDFDict);
  const item = ctx.lookup(ctx.lookup(catalog.get(PDFName.of('Outlines')), PDFDict).get(PDFName.of('First')), PDFDict);
  const annots = ctx.lookup(doc.getPage(0).node.get(PDFName.of('Annots')), PDFArray);
  const link = ctx.lookup(annots.get(0), PDFDict);
  const note = ctx.lookup(annots.get(1), PDFDict);
  const stream = ctx.lookup(catalog.get(PDFName.of('Stm')), PDFStream);
  const nested = ctx.lookup(catalog.get(PDFName.of('Nested')), PDFArray);
  const array = ctx.lookup(catalog.get(PDFName.of('Arr')), PDFArray);
  return {
    'info.Title': bytesOf(info.get(PDFName.of('Title'))),
    'outline.Title': bytesOf(item.get(PDFName.of('Title'))),
    'link.URI': bytesOf(ctx.lookup(link.get(PDFName.of('A')), PDFDict).get(PDFName.of('URI'))),
    'annot.Contents': bytesOf(note.get(PDFName.of('Contents'))),
    'bare string object': bytesOf(ctx.lookup(catalog.get(PDFName.of('Bare')))),
    'stream dict.Note': bytesOf(stream.dict.get(PDFName.of('Note'))),
    'catalog.Lang': bytesOf(catalog.get(PDFName.of('Lang'))),
    'nested[0]': bytesOf(nested.get(0)),
    'nested[1][0]': bytesOf(ctx.lookup(nested.get(1), PDFArray).get(0)),
    'nested[2].K': bytesOf(ctx.lookup(nested.get(2), PDFDict).get(PDFName.of('K'))),
    'indirect array[0]': bytesOf(array.get(0)),
  };
}

/** The stream data of the fixture's /Stm stream, as text. */
export function readStreamData(doc: PDFDocument): string {
  const stream = doc.context.lookup(doc.catalog.get(PDFName.of('Stm')), PDFStream);
  return new TextDecoder().decode(stream.getContents());
}

/** The keys of the dictionaries an injected value could add keys to, as one list per place. */
export function readShape(doc: PDFDocument): Record<string, string[]> {
  const ctx = doc.context;
  const keys = (dict: PDFDict): string[] => dict.keys().map((k) => k.asString()).sort();
  const item = ctx.lookup(ctx.lookup(doc.catalog.get(PDFName.of('Outlines')), PDFDict).get(PDFName.of('First')), PDFDict);
  const annots = ctx.lookup(doc.getPage(0).node.get(PDFName.of('Annots')), PDFArray);
  const link = ctx.lookup(annots.get(0), PDFDict);
  const nested = ctx.lookup(doc.catalog.get(PDFName.of('Nested')), PDFArray);
  return {
    catalog: keys(doc.catalog),
    info: keys(ctx.lookup(ctx.trailerInfo.Info, PDFDict)),
    outline: keys(item),
    link: keys(link),
    action: keys(ctx.lookup(link.get(PDFName.of('A')), PDFDict)),
    note: keys(ctx.lookup(annots.get(1), PDFDict)),
    stream: keys(ctx.lookup(doc.catalog.get(PDFName.of('Stm')), PDFStream).dict),
    nested: keys(ctx.lookup(nested.get(2), PDFDict)),
    page: keys(doc.getPage(0).node),
  };
}
