// Generated letterhead templates (task 9.1): PDFs with known marks, built in memory. Nothing is
// committed as a binary. Neutral sample data only.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  StandardFonts,
  degrees,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { A4 } from './fixtures';

export interface TemplateSpec {
  /** MediaBox size, origin (0, 0) unless `mediaBox` is given. Default A4. */
  size?: [number, number];
  rotate?: 0 | 90 | 180 | 270;
  /** [x, y, width, height] in user space. */
  mediaBox?: [number, number, number, number];
  cropBox?: [number, number, number, number];
  /** Pages in the file; only page 1 carries the marks. Default 1. */
  pages?: number;
  /** Distinguishes two templates in one test: the marks read `LH-<label>-TOP` and `LH-<label>-BOTTOM`. Default `A`. */
  label?: string;
  /** Extra filler lines, to make the template large (the size tests). Default 0. */
  lines?: number;
  /** Add a link on page 1 to page 2 (needs `pages` >= 2): the library would copy the template's page tree with it. */
  link?: boolean;
  /** A page with no drawing at all. */
  blank?: boolean;
  /** A page without a /Contents entry. */
  noContents?: boolean;
}

export const marks = (label = 'A') => ({ top: `LH-${label}-TOP`, bottom: `LH-${label}-BOTTOM` });

/**
 * A template with two marks, one near the top-left and one near the bottom-right of the visible
 * page. The text is drawn turned by the page's /Rotate, so it reads upright in a viewer.
 */
export async function makeTemplate(spec: TemplateSpec = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = spec.size ?? A4;
  const count = spec.pages ?? 1;
  const rotate = spec.rotate ?? 0;
  const label = spec.label ?? 'A';
  const pages: PDFPage[] = [];
  for (let i = 0; i < count; i++) {
    const page = doc.addPage(size);
    if (spec.mediaBox) page.setMediaBox(...spec.mediaBox);
    if (spec.cropBox) page.setCropBox(...spec.cropBox);
    if (rotate) page.setRotation(degrees(rotate));
    pages.push(page);
  }
  pages.forEach((page, i) => {
    if (spec.blank) return;
    const [bx, by, bw, bh] = spec.cropBox ?? spec.mediaBox ?? [0, 0, size[0], size[1]];
    const turn = degrees(rotate);
    const [vw, vh] = rotate === 90 || rotate === 270 ? [bh, bw] : [bw, bh];
    // A visual point (origin bottom-left of the visible page) as a user-space point, worked out here
    // on its own: marks must land inside the visible page, and the text is turned by /Rotate to read upright.
    const place = (vx: number, vy: number) => {
      switch (rotate) {
        case 90: return { x: bx + bw - vy, y: by + vx };
        case 180: return { x: bx + bw - vx, y: by + bh - vy };
        case 270: return { x: bx + vy, y: by + bh - vx };
        default: return { x: bx + vx, y: by + vy };
      }
    };
    if (i === 0) {
      page.drawText(`LH-${label}-TOP`, { ...place(40, vh - 60), size: 16, font, rotate: turn });
      page.drawText(`LH-${label}-BOTTOM`, { ...place(vw - 200, 40), size: 16, font, rotate: turn });
      // A filled bar, so the template has ink that is not text.
      page.drawRectangle({ ...place(20, 20), width: 60, height: 6, rotate: turn });
    } else {
      page.drawText(`LH-${label}-PAGE-${i + 1}`, { ...place(40, 40), size: 16, font, rotate: turn });
    }
    for (let line = 0; line < (spec.lines ?? 0) && i === 0; line++) {
      page.drawText(`Sample letterhead line ${line}: the quick brown fox jumps over the lazy dog`, {
        ...place(60, vh - 100 - (line % 40) * 12), size: 8, font, rotate: turn,
      });
    }
  });
  if (spec.link && count >= 2) {
    const ctx = doc.context;
    pages[0]!.node.addAnnot(
      ctx.register(
        ctx.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, 40, 120, 60], Border: [0, 0, 0], Dest: [pages[1]!.ref, PDFName.of('Fit')] }),
      ),
    );
  }
  if (spec.noContents) pages[0]!.node.delete(PDFName.of('Contents'));
  return doc.save();
}

/** A template whose /Annots is not an array, which the library's page normalizing rejects. */
export async function makeTemplateWithBadAnnots(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makeTemplate(), { updateMetadata: false });
  doc.getPages()[0]!.node.set(PDFName.of('Annots'), PDFName.of('Broken'));
  return doc.save();
}

/** The decoded content streams of one page, one string each, in order. */
export async function contentStreams(bytes: Uint8Array, pageIndex: number, decode: (s: PDFRawStream) => Uint8Array): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents = doc.getPages()[pageIndex]!.node.Contents();
  const streams = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, k) => contents.lookup(k)) : [contents];
  return streams.map((s) => {
    if (!(s instanceof PDFRawStream)) throw new Error('page content is not a stream');
    return new TextDecoder('latin1').decode(decode(s));
  });
}

/** Form XObjects in the file: every indirect object that is a stream with /Subtype /Form. */
export async function formXObjects(bytes: Uint8Array): Promise<PDFRawStream[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const forms: PDFRawStream[] = [];
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFRawStream && object.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) forms.push(object);
  }
  return forms;
}

/** Objects of /Type /Page in the file (the page tree of a template must not leak into the output). */
export async function pageObjectCount(bytes: Uint8Array): Promise<number> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  let count = 0;
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (object instanceof PDFDict && object.get(PDFName.of('Type')) === PDFName.of('Page')) count++;
  }
  return count;
}

/** A template whose /Resources /Font is a name: the library throws on it when the page is embedded. */
export async function makeTemplateWithBadResources(): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makeTemplate(), { updateMetadata: false });
  doc.getPages()[0]!.node.Resources()!.set(PDFName.of('Font'), PDFName.of('Broken'));
  return doc.save();
}
