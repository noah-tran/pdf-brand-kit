// The overlap check with shrink (task 8.9, ADR-0007 "Overlap check", TRD §5.5.2/§5.5.3): boxes are
// mapped with the same shrink map the stamp applies, so content the shrink moves out of the bands is
// not reported, and a page the shrink leaves alone still is.
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  applyNoteOverrides,
  findBandOverlaps,
  stampPdf,
  textRunToBox,
  type Kit,
  type PageTextBoxes,
  type StampContext,
} from '../src/core';
import { MM } from '../src/core/layout';
import { fontAscent } from '../src/core/page-plan';
import { A4, A5, LETTER } from './helpers/fixtures';
import { EDGE_MM, makeEdgeMarginPdf, pageBands } from './helpers/overlap';

const ctx: StampContext = { title: 'Overlap Title', date: '2026-12-05', file: 'fixture', properties: {} };
const base: Kit = { ...DEFAULT_KIT, 'header-right': 'HDR', 'footer-right': 'FTR' };
const shrinking: Kit = { ...base, 'shrink-content': true };

/** Text boxes of every page, with their strings, in visual coordinates (as pdf-preview.ts reads them). */
async function readBoxes(bytes: Uint8Array): Promise<(PageTextBoxes & { strings: string[] })[]> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  const pages: (PageTextBoxes & { strings: string[] })[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: PageTextBoxes['items'] = [];
    const strings: string[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || raw.str.trim() === '' || !(raw.width > 0)) continue;
      items.push(textRunToBox(pdfjs.Util.transform(viewport.transform, raw.transform), raw.width, viewport.height));
      strings.push(raw.str);
    }
    pages.push({ pageNumber: i, width: viewport.width, height: viewport.height, items, strings });
    page.cleanup();
  }
  await pdf.destroy();
  return pages;
}

const sizes: [number, number][] = [A4, LETTER, A4];

describe('overlap check with shrink', () => {
  it('warns for text 3 mm from the top and bottom without shrink, and not with it', async () => {
    const pages = await readBoxes(await makeEdgeMarginPdf(sizes.map((size) => ({ size }))));
    expect(pageBands(findBandOverlaps(base, pages))).toEqual([
      '1:header', '1:footer', '2:header', '2:footer', '3:header', '3:footer',
    ]);
    expect(findBandOverlaps(shrinking, pages)).toEqual([]);
  });

  it('follows the kit value by default and the explicit option over it', async () => {
    const pages = await readBoxes(await makeEdgeMarginPdf([{ size: A4 }]));
    expect(findBandOverlaps(shrinking, pages, { shrink: false })).toHaveLength(2);
    expect(findBandOverlaps(base, pages, { shrink: true })).toEqual([]);
    expect(findBandOverlaps(base, pages, { shrink: false })).toHaveLength(2);
  });

  it('the fixture really has its text 3 mm from the edges', async () => {
    const [page] = await readBoxes(await makeEdgeMarginPdf([{ size: A4 }]));
    const top = Math.max(...page!.items.map((i) => i.y + i.height));
    const bottom = Math.min(...page!.items.map((i) => i.y));
    expect((page!.height - top) / MM).toBeCloseTo(EDGE_MM, 1);
    expect(bottom / MM).toBeCloseTo(EDGE_MM, 1);
  });

  it('a page whose shrink is skipped (scale below 0.5) still reports, the others do not', async () => {
    const kit: Kit = { ...shrinking, 'shrink-top-mm': 20, 'shrink-bottom-mm': 20 };
    const pages = await readBoxes(await makeEdgeMarginPdf([{ size: A4 }, { size: [300, 200] }, { size: A4 }]));
    // 200 pt high with 2 x 20 mm reserved: s = 0.43, left unchanged by the stamp
    expect(pageBands(findBandOverlaps(kit, pages))).toEqual(['2:header', '2:footer']);
    const stamped = await stampPdf(await makeEdgeMarginPdf([{ size: A4 }, { size: [300, 200] }, { size: A4 }]), kit, {}, ctx);
    expect(stamped.warnings.filter((w) => w.code === 'shrink')).toHaveLength(1);
  });

  it('a partial scan (pages 1 and 2 of 40) uses the reserves of the whole document', async () => {
    const pages = await readBoxes(await makeEdgeMarginPdf([{ size: A4 }, { size: A4 }]));
    expect(findBandOverlaps(shrinking, pages, { totalPages: 40 })).toEqual([]);
    expect(findBandOverlaps(base, pages, { totalPages: 40 })).toHaveLength(2);
  });

  it('reserves follow the kit: a footer-only kit reserves nothing at the top', async () => {
    // Only the footer is drawn, so only the bottom reserve exists and top text is never reported.
    const kit: Kit = { ...shrinking, 'header-right': '', 'shrink-top-mm': 0 };
    const pages = await readBoxes(await makeEdgeMarginPdf([{ size: A4 }]));
    expect(findBandOverlaps(kit, pages)).toEqual([]);
    const tall: Kit = { ...kit, 'shrink-bottom-mm': 40 };
    expect(pageBands(findBandOverlaps(tall, pages))).toEqual([]);
  });

  // The overlap check must answer what the stamped file would show: stamp with shrink, read the
  // body of the result back with pdf.js and run the unshrunk check on it. Both must agree.
  // Some pairs still overlap (5 / 5 hits the footer, 3 / 12 the header), most clear the bands.
  const reserves: [number, number][] = [[0, 0], [5, 5], [3, 12], [8, 6], [12, 9], [20, 15], [30, 25]];
  for (const [top, bottom] of reserves) {
    it(`agrees with the stamped result for reserves ${top || 'auto'} / ${bottom || 'auto'} mm`, async () => {
      const kit: Kit = { ...shrinking, 'header-right': 'HDR', 'footer-right': 'FTR', 'shrink-top-mm': top, 'shrink-bottom-mm': bottom };
      const input = await makeEdgeMarginPdf([{ size: A4 }, { size: LETTER }, { size: A5 }]);
      const predicted = pageBands(findBandOverlaps(kit, await readBoxes(input)));
      const stamped = await readBoxes((await stampPdf(input, kit, {}, ctx)).bytes);
      // Leave out the stamp's own text, keep what came from the input.
      const body = stamped.map((page) => {
        const keep = page.strings.map((s) => /^(Top|Body|Bottom) text/.test(s));
        return { ...page, items: page.items.filter((_, i) => keep[i]) };
      });
      const actual = pageBands(findBandOverlaps({ ...kit, 'shrink-content': false }, body));
      expect(predicted).toEqual(actual);
    });
  }
});

describe('overlap band height', () => {
  it('measures a row by the font ascent, like the stamp does', async () => {
    const doc = await PDFDocument.create({ updateMetadata: false });
    const fonts = [
      ['helvetica', StandardFonts.Helvetica],
      ['times', StandardFonts.TimesRoman],
      ['courier', StandardFonts.Courier],
    ] as const;
    for (const [kitFont, name] of fonts) {
      const font = await doc.embedFont(name);
      for (const size of [4, 9, 12.5, 72]) {
        expect(fontAscent(kitFont, size)).toBeCloseTo(font.heightAtSize(size, { descender: false }), 9);
      }
    }
  });
});

describe('note override brand-shrink-content', () => {
  it('turns shrink on, and off again, from the note', () => {
    const on = applyNoteOverrides(DEFAULT_KIT, { 'brand-shrink-content': true });
    expect(on.kit['shrink-content']).toBe(true);
    expect(on.applied).toContain('shrink-content');
    const fromText = applyNoteOverrides({ ...DEFAULT_KIT, 'shrink-content': true }, { 'brand-shrink-content': 'false' });
    expect(fromText.kit['shrink-content']).toBe(false);
    expect(fromText.applied).toContain('shrink-content');
  });

  it('does not let a note set the manual reserves', () => {
    const r = applyNoteOverrides(DEFAULT_KIT, { 'brand-shrink-top-mm': 20, 'brand-shrink-bottom-mm': 20 });
    expect(r.kit['shrink-top-mm']).toBe(0);
    expect(r.ignored).toEqual(['brand-shrink-top-mm', 'brand-shrink-bottom-mm']);
  });
});
