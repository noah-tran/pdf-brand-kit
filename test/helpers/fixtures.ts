// PDF fixtures generated with @cantoo/pdf-lib.
import {
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRef,
  StandardFonts,
  degrees,
  pushGraphicsState,
  scale,
} from '@cantoo/pdf-lib';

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
