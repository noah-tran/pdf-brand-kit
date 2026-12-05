// Page geometry on real PDFs (TRD §5.5.1): the stamp uses the area a viewer shows
// (CropBox ∩ MediaBox), reads /Rotate the way pdf.js does and warns about /UserUnit.
// Every expectation is checked against pdf.js, which is the reference viewer.
import { PDFBool, PDFName, PDFString } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { MM } from '../src/core/layout';
import { A4, A4_LANDSCAPE, LETTER, makeGeometryPdf, type GeometryPageSpec } from './helpers/fixtures';
import { extractText, type PageText } from './helpers/pdfjs';
import { makePng } from './helpers/png';
import { extractImageBoxes } from './helpers/snapshot';

const ctx: StampContext = { title: 'Geometry Title', date: '2026-12-04', file: 'fixture', properties: {} };
const NO_ASSETS: StampAssets = {};
const ASCENT_9 = 0.718 * 9;
const kit: Kit = {
  ...DEFAULT_KIT,
  'header-left': 'HL',
  'header-center': 'HC',
  'header-right': 'HR',
  'footer-left': 'FL',
  'footer-center': 'FC',
  'footer-right': 'FR',
};

const near = (actual: number, expected: number, tol = 1) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

function find(page: PageText, str: string) {
  const item = page.items.find((t) => t.str === str);
  expect(item, `"${str}" on page (found: ${page.items.map((t) => t.str).join(' | ')})`).toBeDefined();
  return item!;
}

/** The visible size the viewer shows, worked out independently of the code under test. */
function visibleSize(spec: GeometryPageSpec, inheritedRotate = 0): [number, number] {
  let [x, y, w, h]: [number, number, number, number] = spec.mediaBox ?? [0, 0, spec.size[0], spec.size[1]];
  if (spec.cropBox) {
    const [cx, cy, cw, ch] = spec.cropBox;
    const x0 = Math.max(x, cx);
    const y0 = Math.max(y, cy);
    const x1 = Math.min(x + w, cx + cw);
    const y1 = Math.min(y + h, cy + ch);
    if (x1 > x0 && y1 > y0) [x, y, w, h] = [x0, y0, x1 - x0, y1 - y0];
  }
  const rotate = spec.rotate ?? inheritedRotate;
  const quarter = rotate % 90 === 0 && (((rotate % 360) + 360) % 360) % 180 === 90;
  return quarter ? [h, w] : [w, h];
}

/** The six slots sit in the visible top and bottom bands of a page of the given visible size. */
function expectBands(page: PageText, [vw, vh]: [number, number], k: Kit = kit) {
  near(page.width, vw, 0.01);
  near(page.height, vh, 0.01);
  const headerBaseline = k['band-top-mm'] * MM + ASCENT_9;
  const footerBaseline = vh - k['band-bottom-mm'] * MM;
  const left = k['band-left-mm'] * MM;
  const right = vw - k['band-right-mm'] * MM;
  for (const s of ['HL', 'HC', 'HR']) near(find(page, s).y, headerBaseline);
  for (const s of ['FL', 'FC', 'FR']) near(find(page, s).y, footerBaseline);
  near(find(page, 'HL').x, left);
  near(find(page, 'FL').x, left);
  const hr = find(page, 'HR');
  near(hr.x + hr.width, right);
  const fr = find(page, 'FR');
  near(fr.x + fr.width, right);
  const hc = find(page, 'HC');
  near(hc.x + hc.width / 2, vw / 2);
}

const rotations = [0, 90, 180, 270];

describe('effective box: CropBox ∩ MediaBox', () => {
  const cases: [string, GeometryPageSpec][] = [
    ['CropBox larger than the MediaBox on every side', { size: LETTER, cropBox: [-100, -100, 900, 1000] }],
    ['CropBox that overlaps the MediaBox partly', { size: LETTER, cropBox: [100, 100, 800, 900] }],
    ['CropBox hanging over the top right corner', { size: A4, cropBox: [200, 300, 700, 900] }],
    ['CropBox beyond a MediaBox with an offset origin', { size: A4, mediaBox: [30, 40, 500, 700], cropBox: [0, 0, 400, 400] }],
    ['CropBox that does not touch the MediaBox (the MediaBox is shown)', { size: A4, cropBox: [2000, 2000, 100, 100] }],
  ];
  for (const [name, base] of cases) {
    for (const rotate of rotations) {
      it(`${name}, /Rotate ${rotate}: the bands sit in the area pdf.js shows`, async () => {
        const spec = { ...base, rotate };
        const out = await stampPdf(await makeGeometryPdf([spec]), kit, NO_ASSETS, ctx);
        const [page] = await extractText(out.bytes);
        expectBands(page!, visibleSize(spec));
      });
    }
  }

  it('keeps the logo inside the visible area when the CropBox is larger than the MediaBox', async () => {
    const spec: GeometryPageSpec = { size: LETTER, cropBox: [-100, -100, 900, 1000] };
    const k: Kit = { ...kit, 'logo-position': 'header-left' };
    const out = await stampPdf(await makeGeometryPdf([spec]), k, { logo: makePng(40, 20), logoType: 'png' }, ctx);
    const [images] = await extractImageBoxes(out.bytes);
    expect(images).toHaveLength(1);
    const logo = images![0]!;
    near(logo.x, 18 * MM);
    near(logo.y, k['band-top-mm'] * MM); // the logo row hangs from the top band
    near(logo.height, 8 * MM, 0.01);
    expect(logo.x + logo.width).toBeLessThan(LETTER[0]);
  });

  it('centers the watermark on the area pdf.js shows when the CropBox overhangs the MediaBox', async () => {
    const spec: GeometryPageSpec = { size: LETTER, cropBox: [100, 100, 800, 900], rotate: 90 };
    const k: Kit = { ...kit, 'header-right': '', 'footer-right': '', watermark: true, 'watermark-text': 'DRAFT', 'watermark-angle': 45, 'watermark-size': 60 };
    const [page] = await extractText((await stampPdf(await makeGeometryPdf([spec]), k, NO_ASSETS, ctx)).bytes);
    const wm = find(page!, 'DRAFT');
    const a = (45 * Math.PI) / 180;
    const cx = wm.x + (wm.width / 2) * Math.cos(a) + 60 * 0.35 * -Math.sin(a);
    const cy = wm.y - (wm.width / 2) * Math.sin(a) - 60 * 0.35 * Math.cos(a);
    const [vw, vh] = visibleSize(spec);
    near(cx, vw / 2, 2);
    near(cy, vh / 2, 2);
  });
});

describe('/Rotate that is not a multiple of 90', () => {
  for (const rotate of [45, 135, 89.5, -45]) {
    it(`/Rotate ${rotate} counts as 0, as in pdf.js`, async () => {
      const spec: GeometryPageSpec = { size: A4, rotate };
      const out = await stampPdf(await makeGeometryPdf([spec]), kit, NO_ASSETS, ctx);
      const [page] = await extractText(out.bytes);
      expect(page!.width).toBeCloseTo(A4[0], 1); // pdf.js shows the page unrotated
      expectBands(page!, A4);
    });
  }

  it('normalizes multiples of 90 outside 0 to 270 the way pdf.js does', async () => {
    for (const [rotate, shown] of [[-90, 270], [360, 0], [450, 90], [540, 180]] as const) {
      const spec: GeometryPageSpec = { size: A4, rotate };
      const [page] = await extractText((await stampPdf(await makeGeometryPdf([spec]), kit, NO_ASSETS, ctx)).bytes);
      expectBands(page!, visibleSize({ size: A4, rotate: shown }));
    }
  });
});

describe('inherited /Rotate', () => {
  it('uses the /Rotate of the page tree for pages without their own', async () => {
    const specs: GeometryPageSpec[] = [{ size: A4 }, { size: LETTER, cropBox: [20, 30, 400, 500] }];
    const out = await stampPdf(await makeGeometryPdf(specs, { inheritedRotate: 90 }), kit, NO_ASSETS, ctx);
    const pages = await extractText(out.bytes);
    expect(pages).toHaveLength(2);
    specs.forEach((spec, i) => expectBands(pages[i]!, visibleSize(spec, 90)));
    near(pages[0]!.width, A4[1], 0.01); // landscape on screen
  });

  it('lets a page /Rotate override the inherited one', async () => {
    const specs: GeometryPageSpec[] = [{ size: A4, rotate: 180 }, { size: A4 }, { size: A4, rotate: 0 }];
    const out = await stampPdf(await makeGeometryPdf(specs, { inheritedRotate: 90 }), kit, NO_ASSETS, ctx);
    const pages = await extractText(out.bytes);
    specs.forEach((spec, i) => expectBands(pages[i]!, visibleSize(spec, 90)));
    near(pages[1]!.width, A4[1], 0.01);
    near(pages[2]!.width, A4[0], 0.01);
  });

  it('treats an inherited /Rotate of 45 as 0', async () => {
    const out = await stampPdf(await makeGeometryPdf([{ size: A4 }], { inheritedRotate: 45 }), kit, NO_ASSETS, ctx);
    const [page] = await extractText(out.bytes);
    expectBands(page!, A4);
  });
});

describe('a landscape page in a portrait document', () => {
  const specs: GeometryPageSpec[] = [{ size: A4 }, { size: A4_LANDSCAPE }, { size: A4 }, { size: A4, rotate: 90 }];

  it('places every page by its own frame and numbers by the PDF page', async () => {
    const k: Kit = { ...kit, 'footer-right': 'Page {page} of {pages}' };
    const out = await stampPdf(await makeGeometryPdf(specs), k, NO_ASSETS, ctx);
    const pages = await extractText(out.bytes);
    expect(pages).toHaveLength(4);
    pages.forEach((p, i) => {
      near(p.width, visibleSize(specs[i]!)[0], 0.01);
      near(p.height, visibleSize(specs[i]!)[1], 0.01);
      const right = find(p, `Page ${i + 1} of 4`);
      near(right.x + right.width, p.width - k['band-right-mm'] * MM);
      near(right.y, p.height - k['band-bottom-mm'] * MM);
      near(find(p, 'HL').y, k['band-top-mm'] * MM + ASCENT_9);
    });
  });

  it('draws the watermark at the center of the landscape page', async () => {
    const k: Kit = { ...kit, watermark: true, 'watermark-text': 'DRAFT', 'watermark-angle': 0, 'watermark-size': 40 };
    const pages = await extractText((await stampPdf(await makeGeometryPdf(specs), k, NO_ASSETS, ctx)).bytes);
    const wm = find(pages[1]!, 'DRAFT');
    near(wm.x + wm.width / 2, A4_LANDSCAPE[0] / 2, 1.5);
    near(wm.y, A4_LANDSCAPE[1] / 2 + 40 * 0.35, 1.5);
  });
});

describe('/UserUnit', () => {
  it('adds one user-unit warning that names the pages with a unit other than 1', async () => {
    const specs: GeometryPageSpec[] = [{ size: A4 }, { size: A4, userUnit: 2 }, { size: A4, userUnit: 2 }, { size: A4, userUnit: 1 }, { size: A4, userUnit: 4 }];
    const out = await stampPdf(await makeGeometryPdf(specs), kit, NO_ASSETS, ctx);
    const warnings = out.warnings.filter((w) => w.code === 'user-unit');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.page).toBeUndefined(); // the message lists the pages; the dialog would prefix "Page N:"
    expect(warnings[0]!.message).toContain('pages 2–3, 5');
    expect(warnings[0]!.message).toContain('/UserUnit');
  });

  it('names a single page without a range', async () => {
    const out = await stampPdf(await makeGeometryPdf([{ size: A4 }, { size: A4, userUnit: 2 }]), kit, NO_ASSETS, ctx);
    expect(out.warnings.map((w) => w.code)).toEqual(['user-unit']);
    expect(out.warnings[0]!.message).toContain('page 2');
  });

  it('gives no warning for /UserUnit 1 or when it is absent', async () => {
    const out = await stampPdf(await makeGeometryPdf([{ size: A4 }, { size: A4, userUnit: 1 }]), kit, NO_ASSETS, ctx);
    expect(out.warnings.filter((w) => w.code === 'user-unit')).toEqual([]);
  });

  it('still stamps the page in default units', async () => {
    const out = await stampPdf(await makeGeometryPdf([{ size: A4, userUnit: 2 }]), kit, NO_ASSETS, ctx);
    const [page] = await extractText(out.bytes);
    expect(page!.text).toContain('HL');
    expect(page!.text).toContain('FR');
  });
});

describe('malformed /UserUnit and /Rotate values', () => {
  // 0.1.2 stamped these files; pdf.js shows them as if the entry were missing.
  const notNumbers = [
    ['a name', PDFName.of('Two')],
    ['a string', PDFString.of('2')],
    ['a boolean', PDFBool.True],
  ] as const;

  for (const [label, value] of notNumbers) {
    it(`stamps a page whose /UserUnit is ${label}, with no user-unit warning`, async () => {
      const spec: GeometryPageSpec = { size: A4, rawUserUnit: value };
      const out = await stampPdf(await makeGeometryPdf([spec]), kit, NO_ASSETS, ctx);
      expect(out.warnings.filter((w) => w.code === 'user-unit')).toEqual([]);
      const [page] = await extractText(out.bytes);
      expectBands(page!, A4);
    });

    it(`stamps a page whose /Rotate is ${label} as /Rotate 0`, async () => {
      const spec: GeometryPageSpec = { size: A4, rawRotate: value };
      const out = await stampPdf(await makeGeometryPdf([spec]), kit, NO_ASSETS, ctx);
      const [page] = await extractText(out.bytes);
      expect(page!.width).toBeCloseTo(A4[0], 1); // pdf.js shows it unrotated
      expectBands(page!, A4);
    });
  }

  it('gives no user-unit warning for a /UserUnit of zero or below', async () => {
    const specs: GeometryPageSpec[] = [{ size: A4, userUnit: 0 }, { size: A4, userUnit: -2 }];
    const out = await stampPdf(await makeGeometryPdf(specs), kit, NO_ASSETS, ctx);
    expect(out.warnings.filter((w) => w.code === 'user-unit')).toEqual([]);
  });
});
