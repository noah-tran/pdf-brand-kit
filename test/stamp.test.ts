import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, UNREADABLE_PDF_MESSAGE, preflight, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { MM } from '../src/core/layout';
import {
  A4, A5, LETTER, XMP_XML, makeEncryptedPdf, makeEncryptedTextPdf, makePdf, makeRichPdf, makeTitledPdf, type PageSpec,
} from './helpers/fixtures';
import { imageCounts, inspect } from './helpers/inspect';
import { makePng } from './helpers/png';
import { extractText, type PageText } from './helpers/pdfjs';

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));

const ctx: StampContext = {
  title: 'Stamp Title X',
  date: '2026-12-04',
  file: 'fixture',
  properties: { client: 'Client A' },
};

const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const NO_ASSETS: StampAssets = {};

/** Distance from the visible top edge to the text baseline for a header line of `size`. */
const ASCENT_9 = 0.718 * 9; // Helvetica ascent as pdf-lib computes it for 9 pt (7.18 per 10 pt)
const near = (actual: number, expected: number, tol = 1) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

function find(page: PageText, str: string) {
  const item = page.items.find((t) => t.str === str);
  expect(item, `"${str}" on page (found: ${page.items.map((t) => t.str).join(' | ')})`).toBeDefined();
  return item!;
}

describe('preflight', () => {
  it('reports page count for a valid PDF', async () => {
    const r = await preflight(fixture('chromium-outline.pdf'));
    expect(r).toMatchObject({ encrypted: false, pageCount: 4, error: null });
    expect(typeof r.title).toBe('string');
    expect(r.title).not.toBe('');
  });

  it('detects encryption without throwing', async () => {
    const r = await preflight(await makeEncryptedPdf());
    expect(r.encrypted).toBe(true);
    expect(r.error).toBeNull();
    expect(r.title).toBeNull();
  });

  it('detects encryption in a PDF that has text content', async () => {
    const r = await preflight(await makeEncryptedTextPdf());
    expect(r).toMatchObject({ encrypted: true, error: null, title: null });
  });

  it('reads the PDF Title metadata, trimmed; null when missing or blank', async () => {
    expect((await preflight(await makeTitledPdf('  Annual Plan  '))).title).toBe('Annual Plan');
    expect((await preflight(await makeTitledPdf(null))).title).toBeNull();
    expect((await preflight(await makeTitledPdf('   '))).title).toBeNull();
    expect((await preflight(await makeRichPdf())).title).toBe('Rich Fixture Title');
  });

  it('returns an error message for garbage and empty input', async () => {
    for (const bytes of [new Uint8Array(0), new TextEncoder().encode('not a pdf at all'), new Uint8Array([1, 2, 3])]) {
      const r = await preflight(bytes);
      expect(r.encrypted).toBe(false);
      expect(r.pageCount).toBe(0);
      expect(r.title).toBeNull();
      expect(r.error).toEqual(expect.any(String));
      expect(r.error).not.toBe('');
    }
  });

  it('rejects a truncated PDF instead of repairing it', async () => {
    for (const fixtureName of ['chromium-outline.pdf', 'builtin-export.pdf']) {
      const whole = fixture(fixtureName);
      for (const fraction of [0.45, 0.6, 0.8]) {
        const cut = whole.slice(0, Math.floor(whole.length * fraction));
        const r = await preflight(cut);
        expect(r.error, `${fixtureName} cut at ${fraction}`).toEqual(expect.any(String));
        expect(r.pageCount).toBe(0);
        await expect(stampPdf(cut, DEFAULT_KIT, NO_ASSETS, ctx)).rejects.toThrow(UNREADABLE_PDF_MESSAGE);
      }
    }
  });

  it('does not modify its input', async () => {
    const bytes = fixture('chromium-outline.pdf');
    const copy = bytes.slice();
    await preflight(bytes);
    expect(bytes).toEqual(copy);
  });
});

describe('stampPdf errors', () => {
  it('rejects an encrypted PDF with a clear message', async () => {
    await expect(stampPdf(await makeEncryptedPdf(), DEFAULT_KIT, NO_ASSETS, ctx)).rejects.toThrow(/encrypted/i);
  });

  it('rejects an encrypted PDF that has text content with the encryption message', async () => {
    await expect(stampPdf(await makeEncryptedTextPdf(), DEFAULT_KIT, NO_ASSETS, ctx)).rejects.toThrow(/encrypted/i);
  });

  it('rejects garbage with a readable message', async () => {
    await expect(stampPdf(new TextEncoder().encode('nope'), DEFAULT_KIT, NO_ASSETS, ctx)).rejects.toThrow(UNREADABLE_PDF_MESSAGE);
  });

  it('rejects an unreadable logo with a readable message', async () => {
    const pdf = await makePdf([{ size: A4 }]);
    await expect(
      stampPdf(pdf, DEFAULT_KIT, { logo: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]), logoType: 'png' }, ctx),
    ).rejects.toThrow(/logo/i);
  });
});

describe('preservation on the Chromium export (outline + jump links)', () => {
  const kit = kitWith({
    'header-left': 'Confidential',
    'header-right': '{title}',
    'footer-left': '{prop:client}',
    'footer-center': '{date}',
    'footer-right': 'Page {page} of {pages}',
  });

  it('keeps pages, outline, links and Info; input bytes untouched', async () => {
    const input = fixture('chromium-outline.pdf');
    const before = input.slice();
    const out = await stampPdf(input, kit, NO_ASSETS, ctx);
    expect(input).toEqual(before);
    expect(out.warnings).toEqual([]);

    const a = await inspect(input);
    const b = await inspect(out.bytes);
    expect(b.pageCount).toBe(a.pageCount);
    expect(a.outline.length).toBe(6);
    expect(b.outline.length).toBe(a.outline.length);
    expect(b.outline.map((o) => o.title)).toEqual(a.outline.map((o) => o.title));
    expect(b.outline.map((o) => o.pageIndex)).toEqual(a.outline.map((o) => o.pageIndex));
    expect(a.outline.every((o) => o.pageIndex !== null)).toBe(true);
    expect(a.internalLinks.length).toBeGreaterThanOrEqual(6);
    expect(b.internalLinks).toEqual(a.internalLinks);
    expect(a.internalLinks.every((l) => l.targetPage !== null)).toBe(true);
    expect(b.info).toEqual(a.info);
    for (const key of ['Title', 'Producer', 'Creator', 'CreationDate', 'ModDate']) {
      expect(b.info[key], key).toBeDefined();
      expect(b.info[key]).toBe(a.info[key]);
    }
    expect(b.xmp).toEqual(a.xmp);
    expect(out.bytes.length).toBeGreaterThan(input.length);
  });

  it('draws header and footer text on every page, extractable by pdf.js', async () => {
    const out = await stampPdf(fixture('chromium-outline.pdf'), kit, NO_ASSETS, ctx);
    const pages = await extractText(out.bytes);
    expect(pages).toHaveLength(4);
    pages.forEach((p, i) => {
      expect(p.text).toContain('Confidential');
      expect(p.text).toContain('Stamp Title X');
      expect(p.text).toContain('Client A');
      expect(p.text).toContain('2026-12-04');
      expect(p.text).toContain(`Page ${i + 1} of 4`);
    });
    // The original content is still there.
    expect(pages[0]!.text).toContain('Quarterly Report');
  });

  it('is deterministic: stamping twice gives identical bytes', async () => {
    const input = fixture('chromium-outline.pdf');
    const a = await stampPdf(input, kit, NO_ASSETS, ctx);
    const b = await stampPdf(input, kit, NO_ASSETS, ctx);
    expect(a.bytes).toEqual(b.bytes);
  });

  it('hides header, footer and numbers on page 1 per the first-page flags', async () => {
    const noHeader = await extractText((await stampPdf(fixture('chromium-outline.pdf'), { ...kit, 'first-page-header': false }, NO_ASSETS, ctx)).bytes);
    expect(noHeader[0]!.text).not.toContain('Confidential');
    expect(noHeader[0]!.text).not.toContain('Stamp Title X');
    expect(noHeader[0]!.text).toContain('Page 1 of 4');
    expect(noHeader[1]!.text).toContain('Confidential');

    const noFooter = await extractText((await stampPdf(fixture('chromium-outline.pdf'), { ...kit, 'first-page-footer': false }, NO_ASSETS, ctx)).bytes);
    expect(noFooter[0]!.text).not.toContain('Page 1 of 4');
    expect(noFooter[0]!.text).not.toContain('Client A');
    expect(noFooter[0]!.text).toContain('Confidential');
    expect(noFooter[1]!.text).toContain('Page 2 of 4');

    const noNumber = await extractText((await stampPdf(fixture('chromium-outline.pdf'), { ...kit, 'first-page-number': false }, NO_ASSETS, ctx)).bytes);
    expect(noNumber[0]!.text).not.toContain('Page 1 of 4');
    expect(noNumber[0]!.text).toContain('Client A'); // slots without {page} stay
    expect(noNumber[1]!.text).toContain('Page 2 of 4');
  });

  it('page-numbers=false strips every slot with {page} or {pages}, header slots included', async () => {
    const k = kitWith({ ...kit, 'page-numbers': false, 'header-center': 'p. {page}', 'footer-left': 'Total {pages}' });
    const pages = await extractText((await stampPdf(fixture('chromium-outline.pdf'), k, NO_ASSETS, ctx)).bytes);
    for (const p of pages) {
      expect(p.text).not.toMatch(/Page \d/);
      expect(p.text).not.toContain('p. ');
      expect(p.text).not.toContain('Total');
      expect(p.text).toContain('Confidential');
      expect(p.text).toContain('2026-12-04');
    }
  });

  it('writes object streams by default', async () => {
    const out = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }]), kit, NO_ASSETS, ctx);
    expect(new TextDecoder('latin1').decode(out.bytes)).toContain('/ObjStm');
  });
});

describe('preservation on a PDF with Info, XMP, outline and links', () => {
  it('keeps Info fields, XMP bytes, outline titles and link targets', async () => {
    const input = await makeRichPdf();
    const before = input.slice();
    const out = await stampPdf(input, kitWith({ 'header-left': 'Draft' }), NO_ASSETS, ctx);
    expect(input).toEqual(before);

    const a = await inspect(input);
    const b = await inspect(out.bytes);
    expect(a.xmp).not.toBeNull();
    expect(new TextDecoder().decode(a.xmp!)).toBe(XMP_XML);
    expect(b.xmp).toEqual(a.xmp);
    expect(b.info).toEqual(a.info);
    expect(Object.keys(a.info).sort()).toEqual(
      ['Author', 'CreationDate', 'Creator', 'Keywords', 'ModDate', 'Producer', 'Subject', 'Title'],
    );
    expect(b.pageCount).toBe(3);
    expect(a.outline.map((o) => [o.title, o.level, o.pageIndex])).toEqual([
      ['Chapter 1', 0, 0], ['Section 1.1', 1, 1], ['Chapter 2', 0, 2],
    ]);
    expect(b.outline).toEqual(a.outline);
    expect(a.internalLinks).toEqual([
      { pageIndex: 0, targetPage: 2 }, { pageIndex: 0, targetPage: 1 }, { pageIndex: 2, targetPage: 0 },
    ]);
    expect(b.internalLinks).toEqual(a.internalLinks);
  });
});

describe('geometry', () => {
  const kit = kitWith({
    'header-left': 'HL',
    'header-center': 'HC',
    'header-right': 'HR',
    'footer-left': 'FL',
    'footer-center': 'FC',
    'footer-right': 'FR',
  });

  /** Visible page size for a spec. */
  const visible = (s: PageSpec): [number, number] => {
    const [w, h] = s.cropBox ? [s.cropBox[2], s.cropBox[3]] : s.mediaBox ? [s.mediaBox[2], s.mediaBox[3]] : s.size;
    return s.rotate === 90 || s.rotate === 270 ? [h, w] : [w, h];
  };

  /** Assert the six slots sit in the visible top and bottom bands. */
  function expectBands(page: PageText, spec: PageSpec, k: Kit = kit) {
    const [vw, vh] = visible(spec);
    near(page.width, vw, 0.01);
    near(page.height, vh, 0.01);
    const headerBaseline = k['band-top-mm'] * MM + ASCENT_9;
    const footerBaseline = vh - k['band-bottom-mm'] * MM;
    const left = k['band-left-mm'] * MM;
    const right = vw - k['band-right-mm'] * MM;
    for (const s of ['HL', 'HC', 'HR']) near(find(page, s).y, headerBaseline, 1);
    for (const s of ['FL', 'FC', 'FR']) near(find(page, s).y, footerBaseline, 1);
    near(find(page, 'HL').x, left, 1);
    near(find(page, 'FL').x, left, 1);
    const hr = find(page, 'HR');
    near(hr.x + hr.width, right, 1);
    const fr = find(page, 'FR');
    near(fr.x + fr.width, right, 1);
    const hc = find(page, 'HC');
    near(hc.x + hc.width / 2, vw / 2, 1);
    const fc = find(page, 'FC');
    near(fc.x + fc.width / 2, vw / 2, 1);
  }

  const rotations = [0, 90, 180, 270] as const;
  const variants: [string, (r: 0 | 90 | 180 | 270) => PageSpec][] = [
    ['plain', (rotate) => ({ size: A4, rotate })],
    ['cropbox offset', (rotate) => ({ size: LETTER, cropBox: [50, 70, 480, 640], rotate })],
    ['mediabox offset', (rotate) => ({ size: A4, mediaBox: [30, 40, 500, 700], rotate })],
    ['leaked CTM', (rotate) => ({ size: A4, rotate, leakCtm: true })],
  ];

  for (const [name, make] of variants) {
    for (const rotate of rotations) {
      it(`${name}, /Rotate ${rotate}: bands land at the visual top and bottom`, async () => {
        const spec = make(rotate);
        const out = await stampPdf(await makePdf([spec]), kit, NO_ASSETS, ctx);
        const [page] = await extractText(out.bytes);
        expectBands(page!, spec);
      });
    }
  }

  it('handles mixed page sizes and rotations in one document', async () => {
    const specs: PageSpec[] = [
      { size: A4 },
      { size: LETTER, rotate: 90 },
      { size: A5, cropBox: [20, 20, 300, 500], rotate: 270 },
      { size: A4, rotate: 180 },
    ];
    const out = await stampPdf(await makePdf(specs), kit, NO_ASSETS, ctx);
    const pages = await extractText(out.bytes);
    expect(pages).toHaveLength(4);
    pages.forEach((p, i) => expectBands(p, specs[i]!));
  });

  it('honors custom band offsets', async () => {
    const k = { ...kit, 'band-top-mm': 20, 'band-bottom-mm': 15, 'band-left-mm': 25, 'band-right-mm': 10 };
    const spec: PageSpec = { size: A4, rotate: 90, cropBox: [10, 10, 500, 700] };
    const [page] = await extractText((await stampPdf(await makePdf([spec]), k, NO_ASSETS, ctx)).bytes);
    expectBands(page!, spec, k);
  });

  for (const rotate of rotations) {
    it(`centers the rotated watermark on the visible page, /Rotate ${rotate}`, async () => {
      const spec: PageSpec = { size: LETTER, cropBox: [40, 50, 500, 650], rotate };
      const k = kitWith({ watermark: true, 'watermark-text': 'DRAFT', 'watermark-angle': 45, 'watermark-size': 60, 'header-right': '', 'footer-right': '' });
      const [page] = await extractText((await stampPdf(await makePdf([spec]), k, NO_ASSETS, ctx)).bytes);
      const wm = find(page!, 'DRAFT');
      const a = (45 * Math.PI) / 180;
      // Baseline start is in y-down visual coordinates; the text runs up and to the right.
      const cx = wm.x + (wm.width / 2) * Math.cos(a) + 60 * 0.35 * -Math.sin(a);
      const cy = wm.y - (wm.width / 2) * Math.sin(a) - 60 * 0.35 * Math.cos(a);
      const [vw, vh] = visible(spec);
      near(cx, vw / 2, 2);
      near(cy, vh / 2, 2);
    });
  }

  it('draws the watermark on every page, ignoring the first-page flags', async () => {
    const k = kitWith({ watermark: true, 'watermark-text': 'DRAFT {page}', 'first-page-header': false, 'first-page-footer': false });
    const pages = await extractText((await stampPdf(await makePdf([{ size: A4 }, { size: A4 }]), k, NO_ASSETS, ctx)).bytes);
    expect(pages[0]!.text).toContain('DRAFT 1');
    expect(pages[1]!.text).toContain('DRAFT 2');
  });
});

describe('fonts', () => {
  it.each(['helvetica', 'times', 'courier'] as const)('draws text in %s', async (font) => {
    const k = kitWith({ font, 'header-left': 'Hello', watermark: true });
    const [page] = await extractText((await stampPdf(await makePdf([{ size: A4 }]), k, NO_ASSETS, ctx)).bytes);
    expect(page!.text).toContain('Hello');
    expect(page!.text).toContain('DRAFT');
  });
});

describe('characters outside WinAnsi', () => {
  it('replaces them with ? and warns once per slot, not once per page', async () => {
    const k = kitWith({ 'header-left': 'Zürich ok, 日本 not', 'footer-left': '日' });
    const out = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]), k, NO_ASSETS, ctx);
    const warns = out.warnings.filter((w) => w.code === 'unsupported-characters');
    expect(warns).toHaveLength(2);
    expect(warns[0]!.message).toContain('header-left');
    expect(warns[0]!.message).toContain('日');
    expect(warns[0]!.page).toBe(1);
    const pages = await extractText(out.bytes);
    for (const p of pages) expect(p.text).toContain('Zürich ok, ?? not');
  });

  it('keeps typographic characters WinAnsi has', async () => {
    const k = kitWith({ 'header-left': 'A – B — “C” … €5 ™' });
    const out = await stampPdf(await makePdf([{ size: A4 }]), k, NO_ASSETS, ctx);
    expect(out.warnings).toEqual([]);
    const [page] = await extractText(out.bytes);
    expect(page!.text).toContain('A – B — “C” … €5 ™');
  });

  it('applies to placeholder values too', async () => {
    const out = await stampPdf(await makePdf([{ size: A4 }]), kitWith({ 'header-left': '{prop:client}' }), NO_ASSETS, {
      ...ctx,
      properties: { client: '客户 Inc' },
    });
    expect(out.warnings.map((w) => w.code)).toEqual(['unsupported-characters']);
    expect((await extractText(out.bytes))[0]!.text).toContain('?? Inc');
  });
});

describe('unknown placeholders', () => {
  it('prints them verbatim and warns once', async () => {
    const out = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }]), kitWith({ 'header-left': '{tilte}' }), NO_ASSETS, ctx);
    const warns = out.warnings.filter((w) => w.code === 'unknown-placeholder');
    expect(warns).toHaveLength(1);
    expect(warns[0]!.message).toContain('{tilte}');
    expect((await extractText(out.bytes))[1]!.text).toContain('{tilte}');
  });
});

describe('logo', () => {
  const png = makePng(40, 20); // 2:1
  const jpg = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/logo.jpg', import.meta.url))));
  const logoH = 8 * MM;
  const logoW = 2 * logoH;

  it('embeds a PNG in the header and pushes the left text next to it', async () => {
    const pdf = await makePdf([{ size: A4 }, { size: A4 }]);
    const k = kitWith({ 'header-left': 'HL', 'logo-position': 'header-left' });
    const out = await stampPdf(pdf, k, { logo: png, logoType: 'png' }, ctx);
    expect(await imageCounts(out.bytes)).toEqual([1, 1]);
    const [p1] = await extractText(out.bytes);
    near(find(p1!, 'HL').x, 18 * MM + logoW + 2 * MM, 1);
  });

  it('embeds a JPG, and trusts the file bytes over a wrong logoType', async () => {
    const pdf = await makePdf([{ size: A4 }]);
    const k = kitWith({ 'logo-position': 'footer-right', 'footer-right': 'FR' });
    for (const logoType of ['jpg', 'png'] as const) {
      const out = await stampPdf(pdf, k, { logo: jpg, logoType }, ctx);
      expect(await imageCounts(out.bytes)).toEqual([1]);
      const [p] = await extractText(out.bytes);
      const fr = find(p!, 'FR');
      // JPG is 80x40: logo width = 2 * height; right text sits left of the logo.
      near(fr.x + fr.width, A4[0] - 18 * MM - logoW - 2 * MM, 1);
    }
  });

  it('sniffs the image type when logoType is missing', async () => {
    const out = await stampPdf(await makePdf([{ size: A4 }]), DEFAULT_KIT, { logo: png }, ctx);
    expect(await imageCounts(out.bytes)).toEqual([1]);
  });

  it('draws no logo for position none or when no logo is given', async () => {
    const pdf = await makePdf([{ size: A4 }]);
    expect(await imageCounts((await stampPdf(pdf, kitWith({ 'logo-position': 'none' }), { logo: png }, ctx)).bytes)).toEqual([0]);
    expect(await imageCounts((await stampPdf(pdf, DEFAULT_KIT, NO_ASSETS, ctx)).bytes)).toEqual([0]);
  });

  it('hides a header logo on page 1 with first-page-header=false, footer logo with first-page-footer=false', async () => {
    const pdf = await makePdf([{ size: A4 }, { size: A4 }]);
    const h = await stampPdf(pdf, kitWith({ 'first-page-header': false }), { logo: png }, ctx);
    expect(await imageCounts(h.bytes)).toEqual([0, 1]);
    const f = await stampPdf(pdf, kitWith({ 'logo-position': 'footer-left', 'first-page-footer': false }), { logo: png }, ctx);
    expect(await imageCounts(f.bytes)).toEqual([0, 1]);
  });

  it('keeps header text in the same visual band on a rotated page with a logo', async () => {
    const spec: PageSpec = { size: A4, rotate: 90 };
    const k = kitWith({ 'header-left': 'HL', 'header-right': 'HR' });
    const out = await stampPdf(await makePdf([spec]), k, { logo: png }, ctx);
    const [p] = await extractText(out.bytes);
    const hl = find(p!, 'HL');
    near(hl.x, 18 * MM + logoW + 2 * MM, 1);
    // Row is as tall as the logo; text is vertically centered in it.
    near(hl.y, k['band-top-mm'] * MM + logoH / 2 + ASCENT_9 / 2, 1);
  });
});
