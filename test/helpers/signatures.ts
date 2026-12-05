// Fixtures with digital signatures, built from raw objects. The signatures are fake (no certificate):
// detection only looks at the structure.
import { PDFDocument, PDFHexString, PDFName, PDFNumber, PDFString, type PDFRef } from '@cantoo/pdf-lib';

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
          Filter: 'Adobe.PPKLite',
          SubFilter: 'adbe.pkcs7.detached',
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
