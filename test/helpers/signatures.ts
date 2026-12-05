// Fixtures with digital signatures, built from raw objects. The signatures are fake (no certificate):
// detection only looks at the structure.
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, StandardFonts, type PDFRef } from '@cantoo/pdf-lib';

export interface SigFixture {
  doc: PDFDocument;
  /** Adds a field dict to the document and returns its reference. */
  field: (entries: Record<string, unknown>) => PDFRef;
  /** A signature value dict with a /ByteRange (a signed signature). */
  signed: () => PDFRef;
  /** Sets /AcroForm /Fields on the catalog. */
  setFields: (refs: PDFRef[], extra?: Record<string, unknown>) => void;
  save: () => Promise<Uint8Array>;
}

export async function sigFixture(): Promise<SigFixture> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const page = doc.addPage([595, 842]);
  page.drawText('Signed body text', { x: 100, y: 400, size: 14 });
  const ctx = doc.context;
  return {
    doc,
    field: (entries) => ctx.register(ctx.obj({ T: PDFString.of('Field'), ...entries })),
    signed: () =>
      ctx.register(
        ctx.obj({
          Type: 'Sig',
          Filter: 'Sample.Handler',
          SubFilter: 'sample.detached',
          ByteRange: [0, 100, 200, 300],
          Contents: PDFHexString.of('00'.repeat(64)),
        }),
      ),
    setFields: (refs, extra = {}) => {
      doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: refs, SigFlags: PDFNumber.of(3), ...extra }));
    },
    save: () => doc.save(),
  };
}

/** Sets /Perms on the catalog from the given entries. */
export function setPerms(doc: PDFDocument, entries: Record<string, unknown>): void {
  const ctx = doc.context;
  const perms = ctx.obj({});
  for (const [key, value] of Object.entries(entries)) perms.set(PDFName.of(key), value as never);
  doc.catalog.set(PDFName.of('Perms'), perms);
}

// --- Signed files for the incremental save (task 8.12) ------------------------------------------
// Kept below the original helpers so branches that add fixtures above merge cleanly.

export interface SignedPdfOptions {
  /** Cross-reference form of the signed file: a classic table, or an xref stream with object streams. */
  useObjectStreams: boolean;
  /**
   * Add the signature as an incremental update of the base file (two revisions, a `/Prev` chain), like a
   * signing tool does, instead of rewriting everything into one revision.
   */
  chain?: boolean;
  /** Mark the signature as a certification (`/Perms /DocMDP`). */
  certify?: boolean;
}

/** Adds an AcroForm with one fake signed signature field to page 1 of `doc`. */
function addSignature(doc: PDFDocument, certify: boolean): void {
  const ctx = doc.context;
  const sig = ctx.register(
    ctx.obj({
      Type: 'Sig',
      Filter: 'Sample.Handler',
      SubFilter: 'sample.detached',
      ByteRange: [0, 100, 200, 300],
      Contents: PDFHexString.of('00'.repeat(64)),
    }),
  );
  const first = doc.getPage(0);
  const field = ctx.register(
    ctx.obj({
      FT: 'Sig',
      T: PDFString.of('Signature1'),
      Type: 'Annot',
      Subtype: 'Widget',
      Rect: [0, 0, 0, 0],
      F: 132,
      P: first.ref,
      V: sig,
    }),
  );
  first.node.addAnnot(field);
  doc.catalog.set(PDFName.of('AcroForm'), ctx.obj({ Fields: [field], SigFlags: PDFNumber.of(3) }));
  if (certify) {
    const perms = ctx.obj({});
    perms.set(PDFName.of('DocMDP'), sig);
    doc.catalog.set(PDFName.of('Perms'), perms);
  }
}

/** A text document: 45 lines and one internal link per page, plus an outline entry for every tenth page. */
export async function makeLongTextPdf(pageCount: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle('Long Fixture');
  const ctx = doc.context;
  const pages = Array.from({ length: pageCount }, () => doc.addPage([595.28, 841.89]));
  pages.forEach((page, p) => {
    for (let line = 0; line < 45; line++) {
      page.drawText(`Page ${p + 1} line ${line + 1}: the quick brown fox jumps over the lazy dog`, {
        x: 72,
        y: 760 - line * 15,
        size: 10,
        font,
      });
    }
    const target = pages[(p + 1) % pageCount]!;
    page.node.addAnnot(
      ctx.register(
        ctx.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [72, 60, 200, 74],
          Border: [0, 0, 0],
          Dest: [target.ref, PDFName.of('Fit')],
        }),
      ),
    );
  });
  const outlines = ctx.nextRef();
  const items = pages.filter((_, p) => p % 10 === 0).map((page, i) => ({ ref: ctx.nextRef(), page, i }));
  items.forEach(({ ref, page, i }) => {
    const entries: Record<string, unknown> = {
      Title: PDFHexString.fromText(`Section ${i + 1}`),
      Parent: outlines,
      Dest: [page.ref, PDFName.of('Fit')],
    };
    if (i > 0) entries.Prev = items[i - 1]!.ref;
    if (i < items.length - 1) entries.Next = items[i + 1]!.ref;
    ctx.assign(ref, ctx.obj(entries as never));
  });
  ctx.assign(outlines, ctx.obj({ Type: 'Outlines', First: items[0]!.ref, Last: items[items.length - 1]!.ref, Count: items.length }));
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  return doc.save({ useObjectStreams: false });
}

/** Turns plain PDF bytes into a (fake) signed PDF in the requested file layout. */
export async function signPdf(base: Uint8Array, options: SignedPdfOptions): Promise<Uint8Array> {
  const { useObjectStreams, chain = false, certify = false } = options;
  if (chain) {
    // Revision 1: the base file in the requested layout. Revision 2: the signature, appended.
    const first = await (await PDFDocument.load(base, { updateMetadata: false })).save({ useObjectStreams });
    const doc = await PDFDocument.load(first, { updateMetadata: false, forIncrementalUpdate: true });
    addSignature(doc, certify);
    return doc.save({ useObjectStreams });
  }
  const doc = await PDFDocument.load(base, { updateMetadata: false });
  addSignature(doc, certify);
  return doc.save({ useObjectStreams });
}
