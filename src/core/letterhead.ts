// The letterhead (F22, ADR-0008, TRD §5.5.8): page 1 of a PDF template drawn on every page of the
// stamped PDF, under the content (default) or over it. Each template is embedded once per stamp as
// one Form XObject that every page references. PURE: no Obsidian, Node or DOM APIs.
//
// Spaces (see layout.ts). The embedded page is the template's effective box (CropBox ∩ MediaBox)
// moved to the origin: its point (0, 0) is the box corner, and it is drawn in the template's USER
// orientation, because embedding ignores the template's /Rotate. One matrix per target page chains
//   embedded space -> template visual space (undo the template's /Rotate)
//                  -> target visible page (fit or stretch)
//                  -> target user space (`toUser`, which honors the target's CropBox and /Rotate).
// The three steps are all affine, so the matrix is read off the images of the points (0,0), (1,0), (0,1).
import {
  EncryptedPDFError,
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFDocument,
  PDFObjectCopier,
  PDFName,
  PDFRawStream,
  beginMarkedContent,
  concatTransformationMatrix,
  decodePDFRawStream,
  drawObject,
  endMarkedContent,
  popGraphicsState,
  pushGraphicsState,
  type PDFContext,
  type PDFObject,
  type PDFPage,
  type PDFRef,
} from '@cantoo/pdf-lib';
import { drawAsArtifact } from './artifact';
import { lostEncryption } from './encryption';
import { toUser, type PageFrame } from './layout';
import { readPageGeometry } from './page-geometry';
import { formatPageList } from './page-plan';
import { cleanTemplateContent } from './template-content';
import type { LetterheadFit, StampWarning } from './types';

/** Why a template cannot be used. A template that is not there at all is reported by the caller. */
export type LetterheadError = 'encrypted' | 'empty' | 'unreadable';

export interface LetterheadInfo {
  /** Pages of the template file (0 when it could not be read). Only page 1 is used. */
  pageCount: number;
  /** Visible size of page 1 (CropBox ∩ MediaBox, after /Rotate), points; 0 when there is no page 1. */
  width: number;
  height: number;
  error: LetterheadError | null;
}

/** Aspect ratios that differ by more than this share (1 %) get the `letterhead-size` warning. */
export const ASPECT_TOLERANCE = 0.01;

/** User-facing reason for a skipped template, for the stamp dialog and the kit editor. */
export const LETTERHEAD_ERROR_TEXT: Record<LetterheadError, string> = {
  encrypted: 'it is password-protected',
  empty: 'its first page is empty',
  unreadable: 'it could not be read as a PDF',
};

/** The reason text for a template that cannot be used; a file without pages says so, not "empty page". */
export function letterheadErrorText(info: Pick<LetterheadInfo, 'error' | 'pageCount'>): string {
  if (info.error === null) return '';
  if (info.error === 'empty' && info.pageCount === 0) return 'it has no pages';
  return LETTERHEAD_ERROR_TEXT[info.error];
}

const TYPE = PDFName.of('Type');
const PAGE = PDFName.of('Page');
const CONTENTS = PDFName.of('Contents');
const RESOURCES = PDFName.of('Resources');

/** A template that opened and has content, ready to be embedded. */
interface OpenTemplate {
  pageCount: number;
  /** Visible frame of the template page: its effective box and /Rotate. */
  frame: PageFrame;
  /** The page content after `cleanTemplateContent`. */
  content: Uint8Array;
  /** The page's resources (a dictionary of the template's own document). */
  resources: PDFDict;
  context: PDFContext;
}

type Opened = { ok: true; template: OpenTemplate } | { ok: false; error: LetterheadError; info: LetterheadInfo };

const failure = (error: LetterheadError, pageCount = 0, width = 0, height = 0): Opened => ({
  ok: false,
  error,
  info: { pageCount, width, height, error },
});

/**
 * The most a template page may cost: 32 MB. A letterhead is a page of vector art, a logo and a few
 * lines of text, a few hundred KB at most; a compressed stream can inflate a thousandfold, so a
 * small file can ask for gigabytes. The cost of a page is what its content streams decode to, in
 * every stage of every filter chain, plus `CONTENT_STREAM_COST` for each stream. Over the cap the
 * template is skipped as unreadable, like any other template that cannot be used.
 */
export const MAX_TEMPLATE_CONTENT = 32 * 1024 * 1024;

/**
 * What one content stream costs on top of its bytes: 1 KB. A page can list one small stream a
 * million times, and each listing is an object, a decoder and a buffer. At 1 KB, the cap allows
 * 32768 streams.
 */
const CONTENT_STREAM_COST = 1024;

/** The longest filter chain of one stream that is read. Real files use one or two. */
const MAX_FILTERS = 4;

/** The part of the library's decoding streams used here. */
interface Decoder {
  ensureBuffer?: (requested: number) => Uint8Array;
  /** The stream a filter reads from; a filter chain is a linked list of decoders. */
  stream?: unknown;
  decode(): Uint8Array;
}

/**
 * Decodes one stream and stops as soon as the decoders together would hold more than `limit` bytes.
 * The library has no limit of its own, and it decodes a whole deflate block at a time, which is as
 * large as the data asks for; but every decoder of a filter chain gets its output buffer through
 * `ensureBuffer`, so that is where a request is refused, before the memory is allocated. Each
 * decoder keeps its whole output, so the stages of a chain share one budget: what a stage has been
 * given counts against every other. (A buffer is a power of two, so the memory can be up to twice
 * the budget.)
 *
 * It fails closed: a chain with more than `MAX_FILTERS` filters is refused, and so is a chain in
 * which fewer decoders could be limited than there are filters (a library that no longer builds
 * its decoders as this expects; canary 5 in library-canary.test.ts pins it).
 *
 * Exported for the tests.
 */
export function decodeWithin(stream: PDFRawStream, limit: number): Uint8Array {
  const filter = stream.dict.lookup(PDFName.of('Filter'));
  const filters = filter instanceof PDFArray ? filter.size() : filter === undefined ? 0 : 1;
  if (filters > MAX_FILTERS) throw new Error('The template content has too many filters.');
  const decoder = decodePDFRawStream(stream) as unknown as Decoder;
  let given = 0; // what the decoders of this chain have been given together
  let limited = 0;
  for (let step: Decoder | undefined = decoder; step !== undefined && typeof step.ensureBuffer === 'function'; step = step.stream as Decoder | undefined) {
    limited++;
    let mine = 0; // what this decoder has been given
    const grant = step.ensureBuffer.bind(step);
    step.ensureBuffer = (requested) => {
      if (requested > mine) {
        const total = given - mine + requested;
        if (total > limit) throw new Error('The template content is larger than the limit.');
        given = total;
        mine = requested;
      }
      return grant(requested);
    };
  }
  if (limited < filters) throw new Error('The decoding of the template content could not be limited.');
  const bytes = decoder.decode();
  if (bytes.length > limit) throw new Error('The template content is larger than the limit.');
  return bytes;
}

/**
 * The decoded content of the page: its content streams, each followed by a newline (a viewer joins
 * them as if they were separated by whitespace). They cost at most `MAX_TEMPLATE_CONTENT` in all;
 * throws on anything the embedder would reject, and on content over the limit.
 */
function decodedContents(page: PDFPage): Uint8Array {
  const raw: PDFObject | undefined = page.node.lookup(CONTENTS);
  if (raw === undefined) return new Uint8Array(0);
  const count = raw instanceof PDFArray ? raw.size() : 1;
  if (count * CONTENT_STREAM_COST > MAX_TEMPLATE_CONTENT) throw new Error('The template page has too many content streams.');
  let remaining = MAX_TEMPLATE_CONTENT;
  const parts: Uint8Array[] = [];
  let size = 0;
  for (let i = 0; i < count; i++) {
    const stream = raw instanceof PDFArray ? raw.lookup(i) : raw;
    remaining -= CONTENT_STREAM_COST;
    if (remaining < 0) throw new Error('The template content is larger than the limit.');
    let bytes: Uint8Array;
    if (stream instanceof PDFRawStream) bytes = decodeWithin(stream, remaining);
    else if (stream instanceof PDFContentStream) bytes = stream.getUnencodedContents();
    else throw new Error('A content entry of the template is not a stream.');
    if (bytes.length > remaining) throw new Error('The template content is larger than the limit.');
    remaining -= bytes.length;
    // A copy of its own: the decoder's buffer (up to twice as large) is released with the decoder.
    parts.push(bytes.slice());
    size += bytes.length + 1;
  }
  const joined = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    joined.set(part, at);
    at += part.length;
    joined[at++] = 10;
  }
  return joined;
}

/**
 * Keeps only what embedding needs: the content and the resources (inherited ones included). The
 * library copies every entry of the page with everything it points to, so annotations (their
 * destinations lead to the template's page tree), thumbnails and structure entries would all end
 * up in the stamped file. Links and form fields of a template are not carried over (ADR-0008).
 */
function isolate(page: PDFPage): void {
  const node = page.node;
  const contents = node.get(CONTENTS);
  const resources = node.getInheritableAttribute(RESOURCES);
  for (const key of node.keys()) node.delete(key);
  node.set(TYPE, PAGE);
  if (contents !== undefined) node.set(CONTENTS, contents);
  if (resources !== undefined) node.set(RESOURCES, resources);
}

/**
 * Opens a template: strict load (a damaged file must not lose content silently), then page 1.
 * A password is told apart from damage as in the stamp's own load.
 */
async function openTemplate(bytes: Uint8Array): Promise<Opened> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false, throwOnInvalidObject: true });
  } catch (e) {
    if (e instanceof EncryptedPDFError) return failure('encrypted');
    // A strict load of an encrypted file fails on its scrambled objects before the library says why.
    try {
      await PDFDocument.load(bytes, { updateMetadata: false });
    } catch (lenient) {
      if (lenient instanceof EncryptedPDFError) return failure('encrypted');
    }
    return failure('unreadable');
  }
  try {
    if (lostEncryption(doc, bytes)) return failure('unreadable');
    const pageCount = doc.getPageCount();
    if (pageCount === 0) return failure('empty');
    const page = doc.getPages()[0]!;
    const { frame } = readPageGeometry(page);
    const size = [pageCount, frame.width, frame.height] as const;
    isolate(page);
    // One new content stream, without structure marks and with balanced q/Q and marked content
    // (see template-content.ts): the form must not carry the template's tags into the page.
    const joined = decodedContents(page);
    const cleaned = cleanTemplateContent(joined);
    // A page that draws nothing (blank, or only marks and q Q) is empty, whatever bytes it holds.
    if (cleaned.operators === 0) return failure('empty', ...size);
    // The library's own page normalizing is the check that the dictionaries around the content
    // (resources and their fonts, images, graphics states) have the types it expects.
    page.node.normalize();
    const resources = page.node.Resources();
    if (!resources) return failure('unreadable');
    return { ok: true, template: { pageCount, frame, content: cleaned.bytes, resources, context: doc.context } };
  } catch {
    return failure('unreadable');
  }
}

/**
 * What the kit editor shows for a template file: page count, visible size of page 1 and, when the
 * template cannot be used, the reason. Never throws.
 */
export async function inspectLetterhead(bytes: Uint8Array): Promise<LetterheadInfo> {
  const opened = await openTemplate(bytes);
  if (!opened.ok) return opened.info;
  const { pageCount, frame } = opened.template;
  return { pageCount, width: frame.width, height: frame.height, error: null };
}

/** A template embedded in the stamped document. */
export interface LetterheadTemplate {
  /** The Form XObject, once per stamp. */
  ref: PDFRef;
  /** Visible frame of the template page. */
  frame: PageFrame;
  /** Base of the name under which the page resources hold the form. */
  name: string;
}

export interface EmbeddedLetterhead {
  template: LetterheadTemplate | null;
  /** Set when the template was skipped: why, with the page count and size that were read. */
  failed: LetterheadInfo | null;
}

/**
 * Loads a template and embeds its page 1 once into `doc`. The form is cut to the template's
 * effective box. A template that cannot be used is skipped: `template` is null and `error` says why.
 */
export async function embedLetterhead(doc: PDFDocument, bytes: Uint8Array, name: string): Promise<EmbeddedLetterhead> {
  const opened = await openTemplate(bytes);
  if (!opened.ok) return { template: null, failed: opened.info };
  const { frame, content, resources, context } = opened.template;
  const { x, y, width, height } = frame.box;
  try {
    // The form is built here, not by the library's embedPage: that copies the whole template page,
    // and leaves its content stream behind in the output next to the form's own copy. This copies
    // only what the form uses (the resources), compresses the cleaned content, and fails now, not at save.
    const resourcesCopy = PDFObjectCopier.for(context, doc.context).copy(resources);
    const ref = doc.context.register(
      doc.context.flateStream(content, {
        Type: 'XObject',
        Subtype: 'Form',
        FormType: 1,
        BBox: [x, y, x + width, y + height],
        Matrix: [1, 0, 0, 1, -x, -y], // the box corner becomes the origin
        Resources: resourcesCopy,
      }),
    );
    return { template: { ref, frame, name }, failed: null };
  } catch {
    return { template: null, failed: { pageCount: opened.template.pageCount, width: frame.width, height: frame.height, error: 'unreadable' } };
  }
}

/** The six numbers of a PDF `cm`: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export type Matrix = [number, number, number, number, number, number];

/** Embedded-page point -> template visual point: undoes the template's /Rotate. */
function toTemplateVisual(frame: PageFrame, ex: number, ey: number): { x: number; y: number } {
  const { width: w, height: h } = frame.box;
  switch (frame.rotation) {
    case 90: return { x: ey, y: w - ex };
    case 180: return { x: w - ex, y: h - ey };
    case 270: return { x: h - ey, y: ex };
    default: return { x: ex, y: ey };
  }
}

export interface LetterheadPlacement {
  matrix: Matrix;
  /** The template's aspect differs from the page's by more than `ASPECT_TOLERANCE`. */
  aspectMismatch: boolean;
}

/** The matrix that draws a template on a page of the given frame. */
export function placeLetterhead(template: Pick<LetterheadTemplate, 'frame'>, target: PageFrame, fit: LetterheadFit): LetterheadPlacement {
  const { width: vw, height: vh } = template.frame;
  const sx = fit === 'stretch' ? target.width / vw : Math.min(target.width / vw, target.height / vh);
  const sy = fit === 'stretch' ? target.height / vh : sx;
  const ox = (target.width - sx * vw) / 2;
  const oy = (target.height - sy * vh) / 2;
  const map = (ex: number, ey: number) => {
    const v = toTemplateVisual(template.frame, ex, ey);
    return toUser(target, sx * v.x + ox, sy * v.y + oy);
  };
  const origin = map(0, 0);
  const px = map(1, 0);
  const py = map(0, 1);
  const aspectMismatch = Math.abs(vw / vh / (target.width / target.height) - 1) > ASPECT_TOLERANCE;
  return {
    matrix: [px.x - origin.x, px.y - origin.y, py.x - origin.x, py.y - origin.y, origin.x, origin.y],
    aspectMismatch,
  };
}

/**
 * The name of the form in the page's resources. It is the same name on every page, so pages that
 * share one resource dictionary (the library does not copy an inherited one) get one entry.
 * Falls back to a free name when the page already uses ours for something else.
 */
function xObjectName(page: PDFPage, ref: PDFRef, base: string): PDFName {
  const { XObject } = page.node.normalizedEntries();
  for (let n = 1; ; n++) {
    const name = PDFName.of(n === 1 ? base : `${base}${n}`);
    const existing = XObject.get(name);
    if (existing === undefined || existing === ref) {
      XObject.set(name, ref);
      return name;
    }
  }
}

/** `q`, the matrix, the form and `Q`: balanced, so it leaves no graphics state behind. */
function drawOperators(name: PDFName, matrix: Matrix) {
  return [pushGraphicsState(), concatTransformationMatrix(...matrix), drawObject(name), popGraphicsState()];
}

/**
 * `under`: a new content stream at index 0 of the page's `/Contents`, before everything else.
 * Call it AFTER `applyShrink`: the shrink wraps the content in its own streams at the front, so a
 * stream added earlier would be scaled with the page.
 */
export function drawLetterheadUnder(page: PDFPage, template: LetterheadTemplate, matrix: Matrix): void {
  const name = xObjectName(page, template.ref, template.name);
  const context = page.doc.context;
  const stream = context.register(
    PDFContentStream.of(context.obj({}), [
      beginMarkedContent('Artifact'),
      ...drawOperators(name, matrix),
      endMarkedContent(),
    ]),
  );
  const contents = page.node.Contents();
  if (contents instanceof PDFArray) contents.insert(0, stream);
  else page.node.addContentStream(stream); // a page without content: the letterhead is all there is
}

/** `over`: drawn first in the stamp, so it lies on the content and under the watermark, header and footer. */
export function drawLetterheadOver(page: PDFPage, template: LetterheadTemplate, matrix: Matrix): void {
  const name = xObjectName(page, template.ref, template.name);
  drawAsArtifact(page, () => page.pushOperators(...drawOperators(name, matrix)));
}

/** The two templates of a kit: `later` is the kit's `letterhead`, `first` is `letterhead-first`. */
export type LetterheadKey = 'later' | 'first';

/**
 * Which template a page gets, or null for none. `isFirst` means the PDF's own first page, which
 * takes `letterhead-first` when the kit has one and `letterhead` otherwise; `first-page-letterhead`
 * off removes the letterhead from it. A first-page template that cannot be used leaves page 1
 * without a letterhead (the stamp says why) instead of showing a design the kit did not ask for.
 */
export function letterheadKey(
  kit: { 'first-page-letterhead': boolean; 'letterhead-first': string },
  isFirst: boolean,
): LetterheadKey | null {
  if (!isFirst) return 'later';
  if (!kit['first-page-letterhead']) return null;
  return kit['letterhead-first'] !== '' ? 'first' : 'later';
}

/** The `letterhead-size` warning for the pages whose proportions differ, or null for none. */
export function sizeWarning(pages: readonly number[], fit: LetterheadFit): StampWarning | null {
  if (pages.length === 0) return null;
  const how =
    fit === 'stretch'
      ? 'It is stretched to fill the page, so it looks slightly distorted.'
      : 'It is scaled to fit and centered, so there are gaps at the sides or at the top and bottom.';
  return {
    code: 'letterhead-size',
    message: `The letterhead has different proportions from ${formatPageList(pages)}. ${how}`,
    pages: [...pages].sort((a, b) => a - b),
  };
}

/** The warning for a template that was skipped, naming the reason. `first`: it is the first-page template alone. */
export function skippedWarning(path: string, failed: LetterheadInfo, first: boolean): StampWarning {
  const reason = letterheadErrorText(failed);
  return {
    code: 'letterhead',
    message: `The ${first ? 'first-page letterhead' : 'letterhead'} was skipped because ${reason}: ${path}`,
    file: { key: first ? 'letterhead-first' : 'letterhead', path, reason: 'not-decodable', detail: reason },
  };
}
