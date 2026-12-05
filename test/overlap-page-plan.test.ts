// Drawing and the overlap check read one page plan (TRD §5.5.1), so they cannot disagree:
// the text the stamp draws must sit inside the bands the overlap check reports, on the pages and
// in the bands where the stamp draws it, and nowhere else.
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, findBandOverlaps, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { A4, A4_LANDSCAPE, LETTER, makeGeometryPdf, type GeometryPageSpec } from './helpers/fixtures';
import { extractTextBoxes } from './helpers/pdfjs';
import { makePng } from './helpers/png';

const ctx: StampContext = { title: 'Plan Title', date: '2026-12-04', file: 'fixture', properties: {} };

const base: Kit = { ...DEFAULT_KIT, 'header-right': '', 'footer-right': '' };

/** Pages the overlap check flags, as "page:band", for the text of a stamped PDF. */
async function flagged(input: Uint8Array, kit: Kit, assets: StampAssets = {}): Promise<string[]> {
  const stamped = await stampPdf(input, kit, assets, ctx);
  // The check reads the text of a PDF the kit was NOT yet applied to; here the stamped text itself
  // is the "existing text", and the original body text sits far from both bands.
  const pages = await extractTextBoxes(stamped.bytes, 50);
  return findBandOverlaps(kit, pages).map((w) => `${w.page}:${w.message.match(/header|footer/)?.[0]}`);
}

const specs: GeometryPageSpec[] = [
  { size: A4 },
  { size: LETTER, cropBox: [50, 70, 480, 640], rotate: 90 },
  { size: A4_LANDSCAPE },
  { size: A4, cropBox: [-100, -100, 900, 1100], rotate: 180 },
  { size: A4, rotate: 270 },
];

describe('stamp and overlap check agree on the page plan', () => {
  it('flags the header and footer of every page when both are drawn', async () => {
    const kit: Kit = { ...base, 'header-left': 'HL', 'footer-center': 'FC' };
    const result = await flagged(await makeGeometryPdf(specs), kit);
    expect(result).toEqual(['1:header', '1:footer', '2:header', '2:footer', '3:header', '3:footer', '4:header', '4:footer', '5:header', '5:footer']);
  });

  it('flags only the header when only the header is drawn', async () => {
    const result = await flagged(await makeGeometryPdf(specs), { ...base, 'header-center': 'HC' });
    expect(result).toEqual(['1:header', '2:header', '3:header', '4:header', '5:header']);
  });

  it('skips page 1 where the first-page flags hide the band', async () => {
    const kit: Kit = { ...base, 'header-left': 'HL', 'footer-left': 'FL', 'first-page-header': false };
    const result = await flagged(await makeGeometryPdf(specs), kit);
    expect(result).not.toContain('1:header');
    expect(result).toContain('1:footer');
    expect(result).toContain('2:header');
  });

  it('skips page 1 where only the page number would show and first-page-number is off', async () => {
    const kit: Kit = { ...base, 'footer-right': 'Page {page}', 'first-page-number': false };
    const result = await flagged(await makeGeometryPdf(specs), kit);
    expect(result).toEqual(['2:footer', '3:footer', '4:footer', '5:footer']);
  });

  it('flags nothing when page numbers are off and only a page-number slot exists', async () => {
    const kit: Kit = { ...base, 'footer-right': 'Page {page}', 'page-numbers': false };
    expect(await flagged(await makeGeometryPdf(specs), kit)).toEqual([]);
  });

  it('follows custom bands and a logo on tall rows', async () => {
    const kit: Kit = {
      ...base,
      'header-left': 'HL',
      logo: 'assets/logo.png', // the overlap check knows the logo from the kit, the stamp from the loaded asset
      'logo-position': 'header-right',
      'logo-height-mm': 14,
      'band-top-mm': 12,
      'band-bottom-mm': 14,
      'band-left-mm': 25,
      'band-right-mm': 10,
      'footer-left': 'FL',
    };
    const result = await flagged(await makeGeometryPdf(specs), kit, { logo: makePng(40, 20), logoType: 'png' });
    expect(result).toEqual(['1:header', '1:footer', '2:header', '2:footer', '3:header', '3:footer', '4:header', '4:footer', '5:header', '5:footer']);
  });

  it('leaves a clean page clean: the original body text is outside both bands', async () => {
    const stamped = await extractTextBoxes(await makeGeometryPdf(specs), 50);
    expect(findBandOverlaps({ ...base, 'header-left': 'HL', 'footer-left': 'FL' }, stamped)).toEqual([]);
  });
});
