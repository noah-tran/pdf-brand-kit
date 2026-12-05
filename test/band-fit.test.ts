// Band fit: the stamp warns (`band-fit`, one per band) when the items of a header or footer row
// overlap each other or run past the visible page. The drawing itself is not changed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  bandFitWarnings,
  bandItemsCollide,
  splitPageListMessage,
  stampPdf,
  type Kit,
  type StampContext,
  type StampWarning,
} from '../src/core';
import { MM } from '../src/core/layout';
import { A4, A5, makePdf, type PageSpec } from './helpers/fixtures';
import { makePng } from './helpers/png';

const ctx: StampContext = { title: 'Sample Title', date: '2026-12-04', file: 'fixture', properties: {} };
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

const A6: [number, number] = [297.64, 419.53];
const CARD: [number, number] = [252, 144]; // 3.5 x 2 in

const LONG_TITLE = 'A very long document title that goes on and on, '.repeat(3).slice(0, 130);

async function warningsOf(sizes: [number, number][], kit: Kit, context: StampContext = ctx, assets = {}) {
  const out = await stampPdf(await makePdf(sizes.map((size) => ({ size }))), kit, assets, context);
  return out.warnings.filter((w) => w.code === 'band-fit');
}

describe('band-fit warning', () => {
  it('warns for a 130-character title in a header slot next to other items (A4)', async () => {
    expect(LONG_TITLE).toHaveLength(130);
    const k = kitWith({ 'header-left': 'Client A', 'header-center': '{title}', 'header-right': 'Draft' });
    const [w, ...rest] = await warningsOf([A4, A4], k, { ...ctx, title: LONG_TITLE });
    expect(rest).toEqual([]);
    expect(w).toEqual({
      code: 'band-fit',
      message: 'Header items overlap or run past the page edge on pages 1–2. Shorten the text or use a smaller font size.',
      pages: [1, 2],
    });
  });

  it('warns for the default kit with a very long title, which runs past the left edge', async () => {
    const [w] = await warningsOf([A4], DEFAULT_KIT, { ...ctx, title: 'W'.repeat(80) });
    expect(w?.message).toBe(
      'Header items overlap or run past the page edge on page 1. Shorten the text or use a smaller font size.',
    );
  });

  it('warns for a centered text that runs past the page edge on A5', async () => {
    const k = kitWith({ 'header-right': '', 'header-center': '{title}' });
    const out = await warningsOf([A5], k, { ...ctx, title: 'W'.repeat(75) }); // wider than the 419.5 pt page
    expect(out.map((w) => w.pages)).toEqual([[1]]);
  });

  it('warns for the footer with the footer wording, and keeps the header out of it', async () => {
    const k = kitWith({ 'footer-left': 'Client A', 'footer-center': '{title}', 'footer-right': 'Page {page} of {pages}' });
    const out = await warningsOf([A4, A4, A4], k, { ...ctx, title: LONG_TITLE });
    expect(out).toEqual([
      {
        code: 'band-fit',
        message: 'Footer items overlap or run past the page edge on pages 1–3. Shorten the text or use a smaller font size.',
        pages: [1, 2, 3],
      },
    ]);
  });

  it('warns for both bands in one run, header first', async () => {
    const k = kitWith({ 'header-center': '{title}', 'header-right': 'R', 'footer-left': 'Client A', 'footer-center': '{title}', 'footer-right': 'R' });
    const out = await warningsOf([A4], k, { ...ctx, title: LONG_TITLE });
    expect(out.map((w) => w.message.split(' ')[0])).toEqual(['Header', 'Footer']);
  });

  it('warns on narrow pages even with short text (A6 and a 3.5 x 2 in card)', async () => {
    const k = kitWith({
      'header-left': 'Client A report 2026',
      'header-center': 'Sample Kit overview',
      'header-right': 'Draft 2026-12-04',
      'header-size': 9,
    });
    for (const size of [A6, CARD]) {
      const out = await warningsOf([size], k);
      expect(out.map((w) => w.pages), `${size.join('x')}`).toEqual([[1]]);
    }
  });

  it('warns when the logo intersects a text', async () => {
    const png = makePng(40, 20); // 2:1, about 16 mm wide at the default 8 mm height
    const k = kitWith({ 'logo-position': 'header-left', 'header-right': '', 'header-center': '{title}' });
    const assets = { logo: png, logoType: 'png' as const };
    const out = await warningsOf([A4], k, { ...ctx, title: 'W'.repeat(60) }, assets);
    expect(out.map((w) => w.pages)).toEqual([[1]]);
    // The same kit with a short title: the logo and the centered text are far apart.
    expect(await warningsOf([A4], k, ctx, assets)).toEqual([]);
  });

  it('does not warn for the default kit on A4, with and without a logo', async () => {
    const png = makePng(40, 20);
    expect(await warningsOf([A4, A4, A4], DEFAULT_KIT)).toEqual([]);
    expect(await warningsOf([A4, A4, A4], DEFAULT_KIT, ctx, { logo: png, logoType: 'png' })).toEqual([]);
  });

  it('does not warn for the default kit on the real exports', async () => {
    for (const name of ['builtin-export.pdf', 'chromium-outline.pdf']) {
      const out = await stampPdf(fixture(name), DEFAULT_KIT, {}, ctx);
      expect(out.warnings.filter((w) => w.code === 'band-fit'), name).toEqual([]);
    }
  });

  it('measures even pages with their mirrored side bands', async () => {
    const mirrored = (text: string) =>
      kitWith({
        'mirror-even-pages': true,
        'band-left-mm': 40,
        'band-right-mm': 10,
        'first-page-header': false,
        'header-left': text,
        'header-right': '',
        'header-size': 10,
      });
    // Helvetica 10 pt "W" is 9.44 pt wide: 49 of them (463 pt) fit between 40 mm and 10 mm on every page.
    expect(await warningsOf([A4, A4, A4, A4], mirrored('W'.repeat(49)))).toEqual([]);
    // 55 (519 pt) runs past the edge: from 40 mm on odd pages, up to the 40 mm band on even pages.
    const [w] = await warningsOf([A4, A4, A4, A4], mirrored('W'.repeat(55)));
    expect(w?.pages).toEqual([2, 3, 4]);
  });

  it('leaves the cover out: pages are the input PDF\'s own and the cover has no bands', async () => {
    const k = kitWith({ cover: true, 'header-center': '{title}', 'header-right': 'R' });
    const [w] = await warningsOf([A4, A4], k, { ...ctx, title: LONG_TITLE });
    expect(w?.pages).toEqual([1, 2]);
    // A cover is not a page that is stamped: one input page, one warned page.
    const [one] = await warningsOf([A4], k, { ...ctx, title: LONG_TITLE });
    expect(one?.pages).toEqual([1]);
  });

  it('groups pages like the overlap warnings', async () => {
    const k = kitWith({ 'header-left': 'a'.repeat(30), 'header-center': 'a'.repeat(30), 'header-right': 'a'.repeat(30) });
    const out = await warningsOf([A4, A6, A6, A4, A6], k);
    expect(out).toHaveLength(1);
    expect(out[0]!.pages).toEqual([2, 3, 5]);
    expect(out[0]!.message).toBe(
      'Header items overlap or run past the page edge on pages 2–3, 5. Shorten the text or use a smaller font size.',
    );
  });

  it('measures the text as drawn (no kerning): a footer title that only touches the logo side text without kerning', async () => {
    const png = makePng(40, 20); // logo at footer-right: 16 mm wide, 2 mm gap before the right text
    const k = kitWith({
      'logo-position': 'footer-right',
      'footer-left': 'Client A',
      'footer-center': '{title}',
      'footer-right': 'Page {page} of {pages}',
    });
    // 85 characters, full of kerning pairs: the kerned width ends the centered title at about 450.5 pt, before
    // 'Page 1 of 1' (452.6 pt); the drawn (unkerned) text ends at about 480 pt, over it.
    const title = `${'AVAVAVAV Tay Way To Yo '.repeat(3)}${'i'.repeat(16)}`;
    expect(title).toHaveLength(85);
    const [w] = await warningsOf([A4], k, { ...ctx, title }, { logo: png, logoType: 'png' as const });
    expect(w?.message).toBe(
      'Footer items overlap or run past the page edge on page 1. Shorten the text or use a smaller font size.',
    );
  });

  it('measures a heavily kerned string next to another slot by its drawn width', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const size = 9;
    const text = 'AV'.repeat(30);
    const kerned = font.widthOfTextAtSize(text, size);
    const drawn = [...text].reduce((sum, ch) => sum + font.widthOfTextAtSize(ch, size), 0);
    expect(drawn - kerned).toBeGreaterThan(10); // the pairs really kern
    const right = 'R';
    const rightWidth = font.widthOfTextAtSize(right, size);
    const centerStart = (A4[0] - kerned) / 2;
    // The right text starts halfway between the kerned end and the drawn end of the centered text.
    const rightStart = centerStart + kerned + (drawn - kerned) / 2;
    const bandRightMm = (A4[0] - (rightStart + rightWidth)) / MM;
    const k = kitWith({
      'header-center': text,
      'header-right': right,
      'band-right-mm': bandRightMm,
      'header-size': size,
    });
    const [w] = await warningsOf([A4], k);
    expect(w?.pages).toEqual([1]);
  });

  it('a colliding header adds the band-fit warning and no other warning', async () => {
    const k = kitWith({ 'header-center': '{title}', 'header-right': 'R' });
    const out = await stampPdf(await makePdf([{ size: A4 }]), k, {}, { ...ctx, title: LONG_TITLE });
    expect(out.warnings.map((w) => w.code)).toEqual(['band-fit']);
  });

  it('its message splits into clickable page numbers', () => {
    const [w] = bandFitWarnings({ header: [1, 2, 3, 4], footer: [] }) as [StampWarning];
    expect(w.message).toBe(
      'Header items overlap or run past the page edge on pages 1–4. Shorten the text or use a smaller font size.',
    );
    const split = splitPageListMessage(w.message, w.pages!);
    expect(split?.prefix).toBe('Header items overlap or run past the page edge on pages ');
    expect(split?.parts.filter((p) => p.page !== undefined).map((p) => p.page)).toEqual([1, 4]);
    expect(split?.suffix).toBe('. Shorten the text or use a smaller font size.');
  });
});

describe('band-fit warning: page geometry', () => {
  const k = kitWith({ 'header-left': 'Client A', 'header-right': '{title}', 'header-center': '' });
  const wide = { ...ctx, title: 'W'.repeat(60) };
  const pagesFor = async (spec: PageSpec) => {
    const out = await stampPdf(await makePdf([spec]), k, {}, wide);
    return out.warnings.filter((w) => w.code === 'band-fit').map((w) => w.pages);
  };

  it('warns on A4 portrait', async () => {
    expect(await pagesFor({ size: A4 })).toEqual([[1]]);
  });

  it('does not warn when /Rotate 90 or 270 makes the visible page 842 pt wide', async () => {
    expect(await pagesFor({ size: A4, rotate: 90 })).toEqual([]);
    expect(await pagesFor({ size: A4, rotate: 270 })).toEqual([]);
  });

  it('measures against the crop box: a cropped 900 x 1100 page warns like plain A4', async () => {
    const cropped = await pagesFor({ size: [900, 1100], cropBox: [150, 120, 595.28, 841.89] });
    expect(cropped).toEqual(await pagesFor({ size: A4 }));
    expect(cropped).toEqual([[1]]);
  });
});

describe('bandItemsCollide', () => {
  const box = (x: number, width: number, y = 10, height = 6) => ({ x, y, width, height });

  it('ignores overlaps of 0.5 pt or less and items that touch', () => {
    expect(bandItemsCollide([box(10, 50), box(60.5, 50)], 300, 100)).toBe(false);
    expect(bandItemsCollide([box(10, 50), box(60, 50)], 300, 100)).toBe(false);
    expect(bandItemsCollide([box(10, 50), box(59, 50)], 300, 100)).toBe(true);
  });

  it('needs the items to overlap in height too', () => {
    expect(bandItemsCollide([box(10, 50, 10, 6), box(20, 50, 40, 6)], 300, 100)).toBe(false);
  });

  it('flags an item past any edge of the page, with 0.5 pt of slack', () => {
    expect(bandItemsCollide([box(-0.4, 20)], 300, 100)).toBe(false);
    expect(bandItemsCollide([box(-1, 20)], 300, 100)).toBe(true);
    expect(bandItemsCollide([box(290, 20)], 300, 100)).toBe(true);
    expect(bandItemsCollide([box(10, 20, 96, 6)], 300, 100)).toBe(true);
    expect(bandItemsCollide([box(10, 20, -2, 6)], 300, 100)).toBe(true);
  });
});
