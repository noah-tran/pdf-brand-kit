// Marked content and structure tree of a page as pdf.js reads them, and hand-written templates for
// the cases the library's drawing calls cannot write (tagged content, unclosed sequences, strings
// that look like operators).
import { PDFDocument, PDFName, StandardFonts, type PDFPage } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { A4 } from './fixtures';

/** One entry of pdf.js `getTextContent({ includeMarkedContent: true })`, reduced to what the tests read. */
export interface MarkedEvent {
  type: 'begin' | 'beginProps' | 'end' | 'text';
  tag?: string;
  /** `p<page>R_mc<n>`: the id pdf.js gives a marked-content sequence that has an MCID. */
  id?: string;
  str?: string;
}

export interface MarkedContent {
  events: MarkedEvent[];
  /** The page's structure tree as pdf.js reads it (null for an untagged page). */
  structTree: unknown;
}

/** Marked content and structure tree of one page (1-based), as pdf.js reads them. */
export async function extractMarkedContent(bytes: Uint8Array, pageNumber = 1): Promise<MarkedContent> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent({ includeMarkedContent: true });
  // The library's typings leave `tag` out of the marked-content entries; pdf.js writes it on both.
  type Marker = { type: string; tag?: string; id?: string };
  const events: MarkedEvent[] = content.items.map((raw) => {
    if ('str' in raw) return { type: 'text', str: raw.str };
    const marker = raw as Marker;
    if (marker.type === 'endMarkedContent') return { type: 'end' };
    if (marker.type === 'beginMarkedContentProps') return { type: 'beginProps', tag: marker.tag, id: marker.id };
    return { type: 'begin', tag: marker.tag };
  });
  const structTree = await page.getStructTree();
  page.cleanup();
  await pdf.destroy();
  return { events, structTree };
}

/** The text items that have an `Artifact` sequence open around them, and those that have not. */
export function splitByArtifact(events: MarkedEvent[]): { inside: string[]; outside: string[] } {
  const stack: (string | undefined)[] = [];
  const inside: string[] = [];
  const outside: string[] = [];
  for (const event of events) {
    if (event.type === 'begin' || event.type === 'beginProps') stack.push(event.tag);
    else if (event.type === 'end') stack.pop();
    else if (event.str !== undefined && event.str.trim() !== '') (stack.includes('Artifact') ? inside : outside).push(event.str);
  }
  return { inside, outside };
}

export interface RawTemplateOptions {
  size?: [number, number];
  /** Returns the page content as written; `font` is the name of a Helvetica font resource, with its slash. */
  content: (font: string) => string;
  /** Extra setup on the template, for example resources that the content refers to. */
  setup?: (doc: PDFDocument, page: PDFPage) => void;
}

/** A template with hand-written page content. */
export async function makeRawTemplate(options: RawTemplateOptions): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage(options.size ?? A4);
  const key = page.node.newFontDictionary('Raw', font.ref);
  options.setup?.(doc, page);
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(options.content(key.toString()))));
  return doc.save();
}
