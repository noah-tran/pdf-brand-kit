// The watermark (TRD §5.5.6): text or image, first-page option, rotated, cropped and mixed-size
// pages. Image placement is read back with pdf.js, which is the reference viewer.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, applyNoteOverrides, parseKit, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { A4, A4_LANDSCAPE, LETTER, makeGeometryPdf, makePdf, type PageSpec } from './helpers/fixtures';
import { extractText } from './helpers/pdfjs';
import { makePng, makePngRgba } from './helpers/png';
import { extractImageBoxes, type ImageBox } from './helpers/snapshot';

const ctx: StampContext = { title: 'Watermark Title', date: '2026-12-04', file: 'fixture', properties: {} };
const near = (actual: number, expected: number, tol = 0.5) => expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tol);

const IMAGE_W = 80;
const IMAGE_H = 40; // 2:1, so the height is half the width
const image = makePng(IMAGE_W, IMAGE_H);
const assets: StampAssets = { watermarkImage: image, watermarkImageType: 'png' };

const imageKit = (patch: Partial<Kit> = {}): Kit => ({
  ...DEFAULT_KIT,
  watermark: true,
  'watermark-image': 'assets/watermark.png',
  'watermark-image-width-pct': 50,
  'watermark-angle': 0,
  'watermark-opacity': 0.3,
  'header-right': '',
  'footer-right': '',
  ...patch,
});

/** Visible size of a page spec (CropBox ∩ MediaBox, /Rotate), worked out independently of the code under test. */
function visible(spec: PageSpec): [number, number] {
  const [mx, my, mw, mh] = spec.mediaBox ?? [0, 0, spec.size[0], spec.size[1]];
  let [w, h] = [mw, mh];
  if (spec.cropBox) {
    const [cx, cy, cw, ch] = spec.cropBox;
    w = Math.min(mx + mw, cx + cw) - Math.max(mx, cx);
    h = Math.min(my + mh, cy + ch) - Math.max(my, cy);
  }
  return spec.rotate === 90 || spec.rotate === 270 ? [h, w] : [w, h];
}

/** The one image drawn on page 1; fails when there are none or several. */
async function onlyImage(bytes: Uint8Array): Promise<ImageBox> {
  const boxes = (await extractImageBoxes(bytes))[0] ?? [];
  expect(boxes).toHaveLength(1);
  return boxes[0]!;
}

/** Opacity values (`/ca`) of the graphics states a page uses. */
async function opacities(bytes: Uint8Array, pageIndex: number): Promise<number[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const page = doc.getPages()[pageIndex]!;
  const states = page.node.Resources()?.lookupMaybe(PDFName.of('ExtGState'), PDFDict);
  const out: number[] = [];
  for (const [, ref] of states?.entries() ?? []) {
    const dict = doc.context.lookup(ref);
    const ca = dict instanceof PDFDict ? dict.lookup(PDFName.of('ca')) : undefined;
    if (ca instanceof PDFNumber) out.push(ca.asNumber());
  }
  return out;
}

/** True when an image XObject of the page carries a soft mask (the alpha channel of a PNG). */
async function hasSoftMask(bytes: Uint8Array): Promise<boolean> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const xobjects = doc.getPages()[0]!.node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
  for (const [, ref] of xobjects?.entries() ?? []) {
    const obj = doc.context.lookup(ref);
    if (obj instanceof PDFRawStream && obj.dict.has(PDFName.of('SMask'))) return true;
  }
  return false;
}

describe('image watermark geometry', () => {
  const specs: [string, PageSpec][] = [
    ['plain A4', { size: A4 }],
    ['CropBox offset', { size: LETTER, cropBox: [40, 50, 500, 650] }],
    ['MediaBox offset', { size: A4, mediaBox: [30, 40, 500, 700] }],
  ];
  for (const [name, base] of specs) {
    for (const rotate of [0, 90, 180, 270] as const) {
      it(`${name}, /Rotate ${rotate}: centered, width is 50% of the visible width`, async () => {
        const spec: PageSpec = { ...base, rotate };
        const stamped = await stampPdf(await makePdf([spec]), imageKit(), assets, ctx);
        const box = await onlyImage(stamped.bytes);
        const [vw, vh] = visible(spec);
        near(box.width, vw / 2);
        near(box.height, vw / 4);
        near(box.x + box.width / 2, vw / 2);
        near(box.y + box.height / 2, vh / 2);
      });
    }
  }

  for (const pct of [5, 25, 100]) {
    it(`width ${pct}% of the visible width`, async () => {
      const stamped = await stampPdf(await makePdf([{ size: A4 }]), imageKit({ 'watermark-image-width-pct': pct }), assets, ctx);
      const box = await onlyImage(stamped.bytes);
      near(box.width, (A4[0] * pct) / 100);
      near(box.height, (A4[0] * pct) / 200);
    });
  }

  it('measures the width on the visible width of a landscape page, not the portrait one', async () => {
    const stamped = await stampPdf(await makePdf([{ size: A4_LANDSCAPE }]), imageKit(), assets, ctx);
    const box = await onlyImage(stamped.bytes);
    near(box.width, A4_LANDSCAPE[0] / 2);
  });

  for (const rotate of [0, 90, 180, 270] as const) {
    it(`angle 30 turns the image around its center, /Rotate ${rotate}`, async () => {
      const spec: PageSpec = { size: LETTER, cropBox: [40, 50, 500, 650], rotate };
      const stamped = await stampPdf(await makePdf([spec]), imageKit({ 'watermark-angle': 30 }), assets, ctx);
      const box = await onlyImage(stamped.bytes);
      const [vw, vh] = visible(spec);
      const w = vw / 2;
      const h = w / 2;
      const a = (30 * Math.PI) / 180;
      // The bounding box of the turned image.
      near(box.width, w * Math.cos(a) + h * Math.sin(a));
      near(box.height, w * Math.sin(a) + h * Math.cos(a));
      near(box.x + box.width / 2, vw / 2);
      near(box.y + box.height / 2, vh / 2);
    });
  }

  it('takes size and center from each page of a document with mixed sizes and rotations', async () => {
    const specs: PageSpec[] = [
      { size: A4 },
      { size: LETTER, rotate: 90 },
      { size: A4, cropBox: [20, 20, 300, 500], rotate: 270 },
      { size: A4_LANDSCAPE, rotate: 180 },
    ];
    const stamped = await stampPdf(await makePdf(specs), imageKit(), assets, ctx);
    const pages = await extractImageBoxes(stamped.bytes);
    expect(pages).toHaveLength(specs.length);
    specs.forEach((spec, i) => {
      const [vw, vh] = visible(spec);
      const box = pages[i]![0]!;
      near(box.width, vw / 2);
      near(box.x + box.width / 2, vw / 2);
      near(box.y + box.height / 2, vh / 2);
    });
  });

  it('centers on the visible box for a rotation that is not a multiple of 90 (counts as 0)', async () => {
    const stamped = await stampPdf(await makeGeometryPdf([{ size: A4, rotate: 45 }]), imageKit(), assets, ctx);
    const box = await onlyImage(stamped.bytes);
    near(box.width, A4[0] / 2);
    near(box.x + box.width / 2, A4[0] / 2);
    near(box.y + box.height / 2, A4[1] / 2);
  });

  it('centers on the visible box for an inherited /Rotate and a CropBox larger than the MediaBox', async () => {
    const stamped = await stampPdf(
      await makeGeometryPdf([{ size: LETTER, cropBox: [-100, -100, 900, 1000] }], { inheritedRotate: 90 }),
      imageKit(),
      assets,
      ctx,
    );
    const box = await onlyImage(stamped.bytes);
    near(box.width, LETTER[1] / 2);
    near(box.x + box.width / 2, LETTER[1] / 2);
    near(box.y + box.height / 2, LETTER[0] / 2);
  });
});

describe('rotation direction', () => {
  // A positive angle turns the watermark counter-clockwise on screen, a negative one clockwise.
  // The bounding box of an image is the same for +a and -a, so the direction is read from the
  // drawing matrix (images) and the text matrix (text) as pdf.js reports them.
  const turn = (angle: number) => ((angle + 540) % 360) - 180; // to the range -180 to 180

  for (const rotate of [0, 90, 180, 270] as const) {
    for (const angle of [30, -30, 45, -45]) {
      it(`image turns ${angle} degrees counter-clockwise on a page with /Rotate ${rotate}`, async () => {
        const stamped = await stampPdf(await makePdf([{ size: A4, rotate }]), imageKit({ 'watermark-angle': angle }), assets, ctx);
        near(turn((await onlyImage(stamped.bytes)).angle), angle, 0.01);
      });

      it(`text turns ${angle} degrees counter-clockwise on a page with /Rotate ${rotate}`, async () => {
        const kit = imageKit({ 'watermark-image': '', 'watermark-text': 'DRAFT', 'watermark-angle': angle });
        const [page] = await extractText((await stampPdf(await makePdf([{ size: A4, rotate }]), kit, {}, ctx)).bytes);
        const item = page!.items.find((t) => t.str === 'DRAFT');
        expect(item).toBeDefined();
        near(turn(item!.angle), angle, 0.01);
      });
    }
  }
});

describe('image watermark look', () => {
  it('applies the opacity', async () => {
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), imageKit({ 'watermark-opacity': 0.3 }), assets, ctx);
    expect(await opacities(stamped.bytes, 0)).toContain(0.3);
  });

  it('keeps the transparency of a PNG (soft mask) and draws a PNG without alpha without one', async () => {
    const alpha = makePngRgba(IMAGE_W, IMAGE_H, [10, 120, 200], (x) => (x < IMAGE_W / 2 ? 0 : 255));
    const withAlpha = await stampPdf(await makePdf([{ size: A4 }]), imageKit(), { watermarkImage: alpha, watermarkImageType: 'png' }, ctx);
    expect(await hasSoftMask(withAlpha.bytes)).toBe(true);
    const plain = await stampPdf(await makePdf([{ size: A4 }]), imageKit(), assets, ctx);
    expect(await hasSoftMask(plain.bytes)).toBe(false);
  });

  it('draws a JPG, and trusts the file bytes over a wrong type', async () => {
    const jpg = new Uint8Array(readFileSync(fileURLToPath(new URL('./fixtures/logo.jpg', import.meta.url))));
    const kit = imageKit({ 'watermark-image': 'assets/watermark.jpg' });
    const right = await stampPdf(await makePdf([{ size: A4 }]), kit, { watermarkImage: jpg, watermarkImageType: 'jpg' }, ctx);
    const wrong = await stampPdf(await makePdf([{ size: A4 }]), kit, { watermarkImage: jpg, watermarkImageType: 'png' }, ctx);
    expect((await extractImageBoxes(right.bytes))[0]).toHaveLength(1);
    expect((await extractImageBoxes(wrong.bytes))[0]).toHaveLength(1);
    expect(wrong.warnings).toEqual([]);
  });

  it('embeds the image once for a document with many pages', async () => {
    const stamped = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }, { size: A4 }]), imageKit(), assets, ctx);
    const doc = await PDFDocument.load(stamped.bytes, { updateMetadata: false });
    let images = 0;
    for (const [, obj] of doc.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFRawStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') images++;
    }
    expect(images).toBe(1);
    for (const page of await extractImageBoxes(stamped.bytes)) expect(page).toHaveLength(1);
  });
});

describe('image replaces the text watermark (D19)', () => {
  it('draws no text when an image is set, and does not warn about the text', async () => {
    const kit = imageKit({ 'watermark-text': 'DRAFT {nope}' });
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), kit, assets, ctx);
    const [page] = await extractText(stamped.bytes);
    expect(page!.text).not.toContain('DRAFT');
    expect(stamped.warnings).toEqual([]);
  });

  it('draws the text again when the image is cleared', async () => {
    const kit = imageKit({ 'watermark-image': '', 'watermark-text': 'DRAFT' });
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), kit, assets, ctx);
    const [page] = await extractText(stamped.bytes);
    expect(page!.text).toContain('DRAFT');
    expect((await extractImageBoxes(stamped.bytes))[0]).toHaveLength(0);
  });

  it('draws nothing when the watermark is off, even with an image set', async () => {
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), imageKit({ watermark: false }), assets, ctx);
    expect((await extractImageBoxes(stamped.bytes))[0]).toHaveLength(0);
  });
});

describe('missing or unreadable image', () => {
  it('draws no watermark, not even the text, when the image bytes are missing', async () => {
    const kit = imageKit({ 'watermark-text': 'DRAFT' });
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), kit, {}, ctx);
    const [page] = await extractText(stamped.bytes);
    expect(page!.text).not.toContain('DRAFT');
    expect((await extractImageBoxes(stamped.bytes))[0]).toHaveLength(0);
  });

  it('treats empty image bytes as missing', async () => {
    const stamped = await stampPdf(await makePdf([{ size: A4 }]), imageKit(), { watermarkImage: new Uint8Array(0) }, ctx);
    expect((await extractImageBoxes(stamped.bytes))[0]).toHaveLength(0);
    expect(stamped.warnings).toEqual([]);
  });

  it('warns once and draws no watermark when the file is not a readable image', async () => {
    const broken = image.slice(0, 30); // PNG signature and a cut-off header
    const stamped = await stampPdf(await makePdf([{ size: A4 }, { size: A4 }]), imageKit(), { watermarkImage: broken, watermarkImageType: 'png' }, ctx);
    expect(stamped.warnings.map((w) => w.code)).toEqual(['watermark-image']);
    expect(stamped.warnings[0]!.message).toContain('assets/watermark.png');
    for (const page of await extractImageBoxes(stamped.bytes)) expect(page).toHaveLength(0);
  });
});

describe('first-page-watermark', () => {
  const pages: PageSpec[] = [{ size: A4 }, { size: A4 }];

  it('is true by default, so page 1 keeps the watermark as in 0.1', () => {
    expect(DEFAULT_KIT['first-page-watermark']).toBe(true);
    expect(parseKit({ 'brand-kit-schema': 1, watermark: true }).kit['first-page-watermark']).toBe(true);
  });

  it('false hides the image watermark on page 1 only', async () => {
    const stamped = await stampPdf(await makePdf(pages), imageKit({ 'first-page-watermark': false }), assets, ctx);
    const [first, second] = await extractImageBoxes(stamped.bytes);
    expect(first).toHaveLength(0);
    expect(second).toHaveLength(1);
  });

  it('false hides the text watermark on page 1 only', async () => {
    const kit = imageKit({ 'watermark-image': '', 'watermark-text': 'DRAFT {page}', 'first-page-watermark': false });
    const [first, second] = await extractText((await stampPdf(await makePdf(pages), kit, {}, ctx)).bytes);
    expect(first!.text).not.toContain('DRAFT');
    expect(second!.text).toContain('DRAFT 2');
  });

  it('true keeps the watermark on every page', async () => {
    const stamped = await stampPdf(await makePdf(pages), imageKit({ 'first-page-watermark': true }), assets, ctx);
    for (const page of await extractImageBoxes(stamped.bytes)) expect(page).toHaveLength(1);
  });

  it('does not touch header and footer on page 1', async () => {
    const kit = imageKit({ 'first-page-watermark': false, 'header-left': 'HL', 'footer-left': 'FL' });
    const [first] = await extractText((await stampPdf(await makePdf(pages), kit, assets, ctx)).bytes);
    expect(first!.text).toContain('HL');
    expect(first!.text).toContain('FL');
  });

  it('a note can override it with brand-first-page-watermark', () => {
    const merged = applyNoteOverrides(imageKit(), { 'brand-first-page-watermark': false });
    expect(merged.kit['first-page-watermark']).toBe(false);
  });
});
