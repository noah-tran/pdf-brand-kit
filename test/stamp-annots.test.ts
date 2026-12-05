// A page whose /Annots is not an array (a dict, a number, a name, a string, or a reference to one)
// made stamping throw in the library's normalize(). The stamp now removes such a value first and
// says so in one warning. Valid arrays, null and a dangling reference stay as they are.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNull, PDFNumber, PDFRef, PDFString, type PDFObject } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, stampPdf, type Kit, type StampContext } from '../src/core';
import { A4, makePdf } from './helpers/fixtures';
import { extractText } from './helpers/pdfjs';
import { signPdf } from './helpers/signatures';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-05', file: 'sample', properties: {} };
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });

const STAMP = { 'header-left': 'Stamp header' } as const;
const SHRINK = { ...STAMP, 'shrink-content': true, 'shrink-top-mm': 20, 'shrink-bottom-mm': 15 } as const;
// Shrink on, and nothing drawn: every slot is empty, so only the shrink reaches the pages.
const SHRINK_ONLY = { 'shrink-content': true, 'shrink-top-mm': 20, 'shrink-bottom-mm': 15 } as const;

const MODES = [
  { name: 'shrink off', kit: kitWith(STAMP) },
  { name: 'shrink on', kit: kitWith(SHRINK) },
] as const;

const ANNOTS = PDFName.of('Annots');
const hasPrefix = (output: Uint8Array, input: Uint8Array) =>
  output.length > input.length && input.every((byte, i) => output[i] === byte);

type MakeValue = (doc: PDFDocument) => PDFObject;

const BAD_VALUES: Record<string, MakeValue> = {
  dict: (doc) => doc.context.obj({ Type: 'Annot' }),
  number: () => PDFNumber.of(5),
  name: () => PDFName.of('Nope'),
  string: () => PDFString.of('Nope'),
  'ref to a dict': (doc) => doc.context.register(doc.context.obj({ Type: 'Annot' })),
  'ref to a number': (doc) => doc.context.register(PDFNumber.of(7)),
};

/** A PDF with `count` pages; `set` may change the /Annots of each page (1-based page number). */
async function makeWith(count: number, set: (page: number, doc: PDFDocument) => PDFObject | undefined): Promise<Uint8Array> {
  const doc = await PDFDocument.load(await makePdf(Array.from({ length: count }, () => ({ size: A4 }))), { updateMetadata: false });
  doc.getPages().forEach((page, i) => {
    const value = set(i + 1, doc);
    if (value) page.node.set(ANNOTS, value);
  });
  return doc.save({ useObjectStreams: false });
}

const annotsOf = async (bytes: Uint8Array, index: number): Promise<PDFObject | undefined> =>
  (await PDFDocument.load(bytes, { updateMetadata: false })).getPages()[index]!.node.get(ANNOTS);

/** Number of annotations on a page of the output; 0 for an absent or empty list. */
const annotCount = async (bytes: Uint8Array, index: number): Promise<number> => {
  const list = (await PDFDocument.load(bytes, { updateMetadata: false })).getPages()[index]!.node.lookupMaybe(ANNOTS, PDFArray);
  return list?.size() ?? 0;
};

describe('a non-array /Annots', () => {
  for (const [label, make] of Object.entries(BAD_VALUES)) {
    for (const mode of MODES) {
      it(`is removed with a warning, ${label}, ${mode.name}`, async () => {
        const input = await makeWith(3, (page, doc) => (page === 2 ? make(doc) : undefined));
        const out = await stampPdf(input, mode.kit, {}, ctx);
        expect(out.warnings.filter((w) => w.code === 'annots')).toEqual([
          { code: 'annots', message: 'Page 2: an unreadable annotation list was removed.', pages: [2] },
        ]);
        expect(await annotCount(out.bytes, 1)).toBe(0);
        // The stamp is there on all three pages.
        const pages = await extractText(out.bytes);
        expect(pages).toHaveLength(3);
        for (const page of pages) expect(page.items.some((t) => t.str === 'Stamp header')).toBe(true);
      });
    }
  }

  it('gives one warning that names every page', async () => {
    const input = await makeWith(6, (page, doc) => (page === 2 || page === 5 ? BAD_VALUES.dict!(doc) : undefined));
    for (const mode of MODES) {
      const out = await stampPdf(input, mode.kit, {}, ctx);
      expect(out.warnings.filter((w) => w.code === 'annots')).toEqual([
        { code: 'annots', message: 'Pages 2, 5: an unreadable annotation list was removed.', pages: [2, 5] },
      ]);
    }
  });

  it('lets shrink run on a page where nothing is drawn', async () => {
    const input = await makeWith(2, (page, doc) => (page === 1 ? BAD_VALUES.dict!(doc) : undefined));
    const out = await stampPdf(input, kitWith(SHRINK_ONLY), {}, ctx);
    expect(out.warnings.map((w) => w.code)).toEqual(['annots']);
    expect(await annotCount(out.bytes, 0)).toBe(0);
    expect(await extractText(out.bytes)).toHaveLength(2);
  });

  for (const mode of MODES) {
    it(`keeps the input bytes as a prefix on a signed file, ${mode.name}`, async () => {
      // The signature goes on page 1; page 2 carries the unreadable value.
      const base = await makeWith(3, (page, doc) => (page === 2 ? BAD_VALUES.dict!(doc) : undefined));
      for (const useObjectStreams of [false, true]) {
        const input = await signPdf(base, { useObjectStreams });
        const out = await stampPdf(input, mode.kit, {}, ctx);
        expect(hasPrefix(out.bytes, input)).toBe(true);
        expect(out.warnings.filter((w) => w.code === 'annots')).toHaveLength(1);
        expect(await annotCount(out.bytes, 1)).toBe(0);
        // The signature widget on page 1 is still there.
        expect(await annotCount(out.bytes, 0)).toBe(1);
      }
    });
  }
});

describe('a /Annots the stamp leaves alone', () => {
  const ARRAY: MakeValue = (doc) =>
    doc.context.obj([doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10] }))]);
  const CASES: Record<string, MakeValue> = {
    'a valid array': ARRAY,
    'an array by reference': (doc) => doc.context.register(ARRAY(doc)),
    null: () => PDFNull,
    'a dangling reference': () => PDFRef.of(9999, 0),
  };

  for (const [label, make] of Object.entries(CASES)) {
    for (const mode of MODES) {
      it(`${label}, ${mode.name}`, async () => {
        const input = await makeWith(3, (page, doc) => (page === 2 ? make(doc) : undefined));
        const out = await stampPdf(input, mode.kit, {}, ctx);
        expect(out.warnings.filter((w) => w.code === 'annots')).toEqual([]);
        expect(await extractText(out.bytes)).toHaveLength(3);
        const value = await annotsOf(out.bytes, 1);
        if (label.includes('array')) {
          const doc = await PDFDocument.load(out.bytes, { updateMetadata: false });
          const annots = doc.getPages()[1]!.node.lookup(ANNOTS);
          expect(annots).toBeInstanceOf(PDFArray);
          expect(annots instanceof PDFArray && annots.lookup(0)).toBeInstanceOf(PDFDict);
        } else {
          // Not removed (a null stays null, a dangling reference stays a reference).
          expect(value).toBeDefined();
        }
      });
    }
  }
});
