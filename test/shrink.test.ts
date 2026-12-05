// Content shrink (ADR-0007, TRD §5.5.2). The expectations are worked out here from the ADR's
// formulas, independently of src/core/shrink.ts, and read back with pdf.js (the reference viewer).
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFRef,
  PDFString,
  decodePDFRawStream,
  type PDFObject,
} from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { MM, pageFrame, toUser, type PageBox } from '../src/core/layout';
import { planPage } from '../src/core/page-plan';
import { planShrink, shrinkMap, shrinkReserves, shrinkVerdict } from '../src/core/shrink';
import { A4, A4_LANDSCAPE, A5, LETTER, makePdf, type PageSpec } from './helpers/fixtures';
import { inspect } from './helpers/inspect';
import { extractText, type PageText } from './helpers/pdfjs';

const ctx: StampContext = { title: 'Shrink Title', date: '2026-12-05', file: 'fixture', properties: {} };
const NO_ASSETS: StampAssets = {};
const ASCENT = (size: number) => 0.718 * size; // Helvetica, no descender (as the stamp measures it)
const RULE_DEPTH = 4 + 0.6; // the header rule: gap + thickness
const TOP_MM = 20;
const BOTTOM_MM = 15;

const base: Kit = {
  ...DEFAULT_KIT,
  'header-left': 'HL',
  'header-center': 'HC',
  'header-right': 'HR',
  'footer-left': 'FL',
  'footer-center': 'FC',
  'footer-right': 'FR',
};
const manual: Kit = { ...base, 'shrink-content': true, 'shrink-top-mm': TOP_MM, 'shrink-bottom-mm': BOTTOM_MM };

const near = (what: string, actual: number, expected: number, tol = 0.5) =>
  expect(Math.abs(actual - expected), `${what}: ${actual} vs ${expected}`).toBeLessThanOrEqual(tol);

const body = (page: PageText) => {
  const item = page.items.find((t) => t.str.startsWith('Body text'));
  expect(item, 'body text').toBeDefined();
  return item!;
};
const item = (page: PageText, str: string) => {
  const found = page.items.find((t) => t.str === str);
  expect(found, `"${str}"`).toBeDefined();
  return found!;
};

/** The ADR's visual map in pdf.js (top-left, y down) coordinates: x' = s·x + dx, y' = s·y + T. */
function expectedViewport(width: number, height: number, topPt: number, bottomPt: number) {
  const s = (height - topPt - bottomPt) / height;
  return { s, x: (x: number) => s * x + ((1 - s) * width) / 2, y: (y: number) => s * y + topPt };
}

// --- the math ------------------------------------------------------------------------------------

describe('shrinkMap', () => {
  it('matches the hand-worked ADR numbers on an unrotated page', () => {
    const frame = pageFrame({ x: 0, y: 0, width: 600, height: 800 }, 0);
    const m = shrinkMap(frame, { top: 60, bottom: 40 }); // s = 700 / 800
    expect(m.scale).toBeCloseTo(0.875, 12);
    expect(m.dx).toBeCloseTo((0.125 * 600) / 2, 12);
    expect(m.dy).toBe(40);
    expect(m.e).toBeCloseTo(37.5, 12);
    expect(m.f).toBeCloseTo(40, 12);
  });

  it('matches the hand-worked numbers on a /Rotate 90 page and a CropBox offset', () => {
    // /Rotate 90 on a 600 x 800 box at (50, 70): visible 800 x 600; toUser(vx, vy) = (50 + 600 − vy, 70 + vx).
    const frame = pageFrame({ x: 50, y: 70, width: 600, height: 800 }, 90);
    const m = shrinkMap(frame, { top: 60, bottom: 40 }); // s = 500 / 600
    const s = 500 / 600;
    const dx = ((1 - s) * 800) / 2;
    expect(m.scale).toBeCloseTo(s, 12);
    expect(m.e).toBeCloseTo(50 + 600 - 40 - s * (50 + 600), 9);
    expect(m.f).toBeCloseTo(70 + dx - s * 70, 9);
  });

  // The user-space matrix must do to the content what V does in visual space, whatever /Rotate and
  // CropBox offset the page has. The inverse of toUser is written out here, not imported.
  const boxes: PageBox[] = [
    { x: 0, y: 0, width: 595.28, height: 841.89 },
    { x: 50, y: 70, width: 430, height: 570 },
    { x: -30, y: 12.5, width: 300, height: 700 },
  ];
  for (const box of boxes) {
    for (const rotation of [0, 90, 180, 270]) {
      it(`U equals V in visual space: box ${box.x},${box.y} ${box.width}x${box.height} rotate ${rotation}`, () => {
        const frame = pageFrame(box, rotation);
        const reserves = { top: 41.3, bottom: 22.7 };
        const m = shrinkMap(frame, reserves);
        const toVisual = (px: number, py: number) => {
          const { x, y, width: w, height: h } = box;
          switch (rotation) {
            case 90: return { x: py - y, y: x + w - px };
            case 180: return { x: x + w - px, y: y + h - py };
            case 270: return { x: y + h - py, y: px - x };
            default: return { x: px - x, y: py - y };
          }
        };
        for (const [vx, vy] of [[0, 0], [frame.width, frame.height], [37, 211], [frame.width / 2, 5]] as const) {
          const p = toUser(frame, vx, vy);
          const viaU = { x: m.scale * p.x + m.e, y: m.scale * p.y + m.f };
          const visual = toVisual(viaU.x, viaU.y);
          near('x', visual.x, m.scale * vx + m.dx, 1e-9);
          near('y', visual.y, m.scale * vy + m.dy, 1e-9);
        }
        // The visible page maps into the space between the reserves.
        const topEdge = m.scale * frame.height + m.dy;
        near('top edge', frame.height - topEdge, reserves.top, 1e-9);
      });
    }
  }
});

describe('shrinkVerdict', () => {
  it('skips below 0.5, flags below 0.8 and accepts the rest', () => {
    expect(shrinkVerdict(0.4999)).toBe('skip');
    expect(shrinkVerdict(0.5)).toBe('low');
    expect(shrinkVerdict(0.7999)).toBe('low');
    expect(shrinkVerdict(0.8)).toBe('ok');
    expect(shrinkVerdict(1)).toBe('ok');
    expect(shrinkVerdict(Number.NaN)).toBe('skip');
    expect(shrinkVerdict(-3)).toBe('skip');
  });
});

describe('planShrink', () => {
  const a4 = pageFrame({ x: 0, y: 0, width: 595.28, height: 841.89 }, 0);
  const small = pageFrame({ x: 0, y: 0, width: 200, height: 220 }, 0);

  it('does nothing when the reserves are 0', () => {
    const plan = planShrink([a4, small], { top: 0, bottom: 0 });
    expect(plan.maps).toEqual([null, null]);
    expect(plan.warnings).toEqual([]);
  });

  it('gives pages of one size one scale and decides per size', () => {
    const plan = planShrink([a4, small, a4], { top: 100, bottom: 50 });
    const [first, second, third] = plan.maps;
    expect(first!.scale).toBeCloseTo((841.89 - 150) / 841.89, 12);
    expect(third).toEqual(first);
    expect(second).toBeNull(); // (220 - 150) / 220 = 0.32
    expect(plan.warnings).toHaveLength(1);
    expect(plan.warnings[0]).toMatchObject({ code: 'shrink' });
    expect(plan.warnings[0]!.message).toContain('page 2');
    expect(plan.warnings[0]!.message).toContain('31 %');
  });

  it('groups the pages of one warning', () => {
    const plan = planShrink([small, a4, small, small], { top: 100, bottom: 50 });
    expect(plan.warnings[0]!.message).toContain('pages 1, 3–4');
  });
});

// --- automatic and manual reserves ---------------------------------------------------------------

describe('shrinkReserves', () => {
  const frame = pageFrame({ x: 0, y: 0, width: 595.28, height: 841.89 }, 0);
  const plans = (kit: Kit, count = 2, hasLogo = false) =>
    Array.from({ length: count }, (_, i) =>
      planPage({ kit, frame, pageNumber: i + 1, pageCount: count, hasLogo, logoHeight: 8 * MM, textHeight: ASCENT }),
    );
  const reserves = (kit: Kit, count = 2, hasLogo = false) => shrinkReserves(kit, plans(kit, count, hasLogo), RULE_DEPTH);
  const kit = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });

  it('is band offset + row height + rule + 2 mm for the header, band offset + row height + 2 mm for the footer', () => {
    const r = reserves(kit({}));
    near('top', r.top, 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM, 1e-9);
    near('bottom', r.bottom, 5 * MM + ASCENT(8) + 2 * MM, 1e-9);
  });

  it('leaves the rule out when header-rule is off', () => {
    near('top', reserves(kit({ 'header-rule': false })).top, 4 * MM + ASCENT(9) + 2 * MM, 1e-9);
  });

  it('uses the logo height when the logo is taller than the text and sits in the band', () => {
    near('header logo', reserves(kit({ 'logo-position': 'header-left' }), 2, true).top, 4 * MM + 8 * MM + RULE_DEPTH + 2 * MM, 1e-9);
    const footer = reserves(kit({ 'logo-position': 'footer-right' }), 2, true);
    near('footer logo', footer.bottom, 5 * MM + 8 * MM + 2 * MM, 1e-9);
    near('header without the logo', footer.top, 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM, 1e-9);
  });

  it('is 0 for a band the kit draws nothing in on any page', () => {
    expect(reserves(kit({ 'header-right': '' })).top).toBe(0);
    expect(reserves(kit({ 'footer-right': '' })).bottom).toBe(0);
    expect(reserves(kit({ 'page-numbers': false })).bottom).toBe(0); // the only footer slot has {page}
  });

  it('counts a band that only some pages draw, and not one that no page draws', () => {
    const noFirst = kit({ 'first-page-header': false });
    expect(reserves(noFirst, 1).top).toBe(0);
    near('page 2 draws the header', reserves(noFirst, 2).top, 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM, 1e-9);
  });

  it('takes a manual value as given and keeps the other side automatic', () => {
    const r = reserves(kit({ 'shrink-top-mm': 12 }));
    expect(r.top).toBe(12 * MM);
    near('bottom stays automatic', r.bottom, 5 * MM + ASCENT(8) + 2 * MM, 1e-9);
    const both = reserves(kit({ 'shrink-top-mm': 12, 'shrink-bottom-mm': 7, 'header-right': '', 'footer-right': '' }));
    expect(both).toEqual({ top: 12 * MM, bottom: 7 * MM });
  });
});

// --- stamped output read back with pdf.js --------------------------------------------------------

interface Case {
  name: string;
  spec: PageSpec;
}
const rotations = [0, 90, 180, 270] as const;
const cases: Case[] = [
  ...rotations.map((rotate): Case => ({ name: `A4 /Rotate ${rotate}`, spec: { size: A4, rotate } })),
  ...rotations.map((rotate): Case => ({ name: `Letter CropBox offset /Rotate ${rotate}`, spec: { size: LETTER, cropBox: [50, 70, 480, 640], rotate } })),
  { name: 'MediaBox offset', spec: { size: A4, mediaBox: [30, 40, 500, 700] } },
  { name: 'landscape A4', spec: { size: A4_LANDSCAPE } },
  { name: 'A5 cropped /Rotate 270', spec: { size: A5, cropBox: [20, 20, 300, 500], rotate: 270 } },
  { name: 'one unbalanced q', spec: { size: A4, leakCtm: true } },
  { name: 'one unbalanced q on /Rotate 90', spec: { size: A4, leakCtm: true, rotate: 90 } },
];

describe('shrunk output (manual reserves)', () => {
  const T = TOP_MM * MM;
  const B = BOTTOM_MM * MM;

  it('puts the page text where V says and leaves the stamp at full size', async () => {
    const input = await makePdf(cases.map((c) => c.spec));
    const original = await extractText(input);
    const off = await extractText((await stampPdf(input, base, NO_ASSETS, ctx)).bytes);
    const result = await stampPdf(input, manual, NO_ASSETS, ctx);
    // Small pages get the "below 80 %" note; none is left alone.
    expect(result.warnings.length).toBeGreaterThan(0);
    for (const w of result.warnings) expect(w.message).toContain('scaled down');
    const shrunk = await extractText(result.bytes);
    expect(shrunk).toHaveLength(cases.length);

    cases.forEach((c, i) => {
      const before = original[i]!;
      const after = shrunk[i]!;
      const v = expectedViewport(before.width, before.height, T, B);
      expect(v.s, `${c.name}: scale is a real shrink`).toBeLessThan(1);
      near(`${c.name}: page width`, after.width, before.width, 0.01);
      near(`${c.name}: page height`, after.height, before.height, 0.01);
      const b = body(before);
      const a = body(after);
      near(`${c.name}: x`, a.x, v.x(b.x));
      near(`${c.name}: y`, a.y, v.y(b.y));
      near(`${c.name}: width`, a.width, v.s * b.width);
      // Header and footer: the same place and size as without shrink.
      for (const str of ['HL', 'HC', 'HR', 'FL', 'FC', 'FR']) {
        const unshrunk = item(off[i]!, str);
        const stamped = item(after, str);
        near(`${c.name}: ${str} x`, stamped.x, unshrunk.x);
        near(`${c.name}: ${str} y`, stamped.y, unshrunk.y);
        near(`${c.name}: ${str} width`, stamped.width, unshrunk.width, 0.01);
      }
    });
  });

  it('works on mixed sizes in one document, each size with its own scale', async () => {
    const specs: PageSpec[] = [{ size: A4 }, { size: LETTER, rotate: 90 }, { size: A4 }, { size: A4_LANDSCAPE }];
    const input = await makePdf(specs);
    const original = await extractText(input);
    const shrunk = await extractText((await stampPdf(input, manual, NO_ASSETS, ctx)).bytes);
    const scales = shrunk.map((page, i) => {
      const v = expectedViewport(original[i]!.width, original[i]!.height, T, B);
      near(`page ${i + 1} x`, body(page).x, v.x(body(original[i]!).x));
      near(`page ${i + 1} y`, body(page).y, v.y(body(original[i]!).y));
      return body(page).width / body(original[i]!).width;
    });
    expect(Math.abs(scales[0]! - scales[2]!)).toBeLessThan(1e-4); // same size, same scale
    expect(Math.abs(scales[0]! - scales[1]!)).toBeGreaterThan(0.01); // different size, different scale
  });

  it('gives all pages of one size one scale even when only some draw a header', async () => {
    const kit: Kit = { ...DEFAULT_KIT, 'shrink-content': true, 'first-page-header': false, 'header-right': 'HR', 'footer-right': 'FR' };
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const original = await extractText(input);
    const shrunk = await extractText((await stampPdf(input, kit, NO_ASSETS, ctx)).bytes);
    const s0 = body(shrunk[0]!).width / body(original[0]!).width;
    const s1 = body(shrunk[1]!).width / body(original[1]!).width;
    near('scale', s0, s1, 1e-4);
    const top = 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM;
    const bottom = 5 * MM + ASCENT(8) + 2 * MM;
    near('automatic scale', s0, (original[0]!.height - top - bottom) / original[0]!.height, 1e-4);
  });

  it('leaves no stamped item inside the shrunk content with automatic reserves', async () => {
    const kit: Kit = { ...base, 'shrink-content': true };
    const input = await makePdf([{ size: A4 }]);
    const original = (await extractText(input))[0]!;
    const shrunk = (await stampPdf(input, kit, NO_ASSETS, ctx)).bytes;
    const page = (await extractText(shrunk))[0]!;
    const top = 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM;
    const v = expectedViewport(original.width, original.height, top, 5 * MM + ASCENT(8) + 2 * MM);
    near('body y', body(page).y, v.y(body(original).y));
    // The header sits above where the content now starts: the text of its top edge is at 4 mm + ascent.
    expect(item(page, 'HL').y).toBeLessThan(top);
  });
});

describe('with shrink off', () => {
  it('adds nothing to the page content', async () => {
    const input = await makePdf([{ size: A4 }]);
    const off = await contentOf((await stampPdf(input, base, NO_ASSETS, ctx)).bytes);
    expect(off.join('\n')).not.toMatch(/\scm\b/);
    expect(off.join('\n')).not.toMatch(/\bW\b/);
  });

  it('is byte-identical to a kit with shrink-content false and manual reserves set', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }]);
    const plain = (await stampPdf(input, base, NO_ASSETS, ctx)).bytes;
    const reserves = (await stampPdf(input, { ...base, 'shrink-top-mm': 30, 'shrink-bottom-mm': 30 }, NO_ASSETS, ctx)).bytes;
    expect(Buffer.from(reserves).equals(Buffer.from(plain))).toBe(true);
  });
});

// --- the content wrap and the clip ---------------------------------------------------------------

async function contentOf(bytes: Uint8Array, pageIndex = 0): Promise<string[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const contents = doc.getPages()[pageIndex]!.node.Contents();
  expect(contents).toBeInstanceOf(PDFArray);
  const out: string[] = [];
  for (let i = 0; i < (contents as PDFArray).size(); i++) {
    const stream = (contents as PDFArray).lookup(i);
    expect(stream).toBeInstanceOf(PDFRawStream);
    out.push(new TextDecoder().decode(decodePDFRawStream(stream as PDFRawStream).decode()));
  }
  return out;
}

describe('content wrap and clip', () => {
  it('writes q, U cm and the old visible box as a clip before the content, and Q after it', async () => {
    const spec: PageSpec = { size: LETTER, cropBox: [50, 70, 480, 640], rotate: 90 };
    const input = await makePdf([spec]);
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const streams = await contentOf(bytes);
    const joined = streams.join('\n');

    const frame = pageFrame({ x: 50, y: 70, width: 480, height: 640 }, 90);
    const m = shrinkMap(frame, { top: TOP_MM * MM, bottom: BOTTOM_MM * MM });
    const num = '(-?[0-9.]+)';
    const wrap = new RegExp(
      `^q\\s+${num} 0 0 ${num} ${num} ${num} cm\\s+${num} ${num} ${num} ${num} re\\s+W\\s+n$`,
    );
    const startIndex = streams.findIndex((s) => wrap.test(s.trim()));
    expect(startIndex, `a start stream in:\n${joined}`).toBe(1);
    const g = wrap.exec(streams[startIndex]!.trim())!.slice(1).map(Number);
    near('a', g[0]!, m.scale, 1e-4);
    near('d', g[1]!, m.scale, 1e-4);
    near('e', g[2]!, m.e, 1e-3);
    near('f', g[3]!, m.f, 1e-3);
    // The clip is the old effective box in pre-transform user space.
    expect(g.slice(4)).toEqual([50, 70, 480, 640]);

    // Order: normalize's q, our start, the original content, our Q, normalize's Q, then the stamp.
    expect(streams[0]!.trim()).toBe('q');
    expect(streams[2]).toContain('<426F6479'); // "Body" as a hex string
    expect(streams[3]!.trim()).toBe('Q');
    expect(streams[4]!.trim()).toBe('Q');
    const stamp = streams.slice(5).join('\n');
    expect(stamp).toContain('<484C>'); // "HL" as a hex string
    expect(stamp).not.toMatch(/\bcm\b|\bW\b/); // the stamp is drawn with the identity matrix
  });

  it('clips the page content before it is drawn, as pdf.js reads it', async () => {
    const input = await makePdf([{ size: A4, mediaBox: [0, 0, 595.28, 841.89], cropBox: [40, 60, 400, 600] }]);
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
    const page = await pdf.getPage(1);
    const list = await page.getOperatorList();
    const { OPS } = pdfjs;
    const fns = Array.from(list.fnArray);
    const clipAt = fns.indexOf(OPS.clip);
    const firstText = fns.indexOf(OPS.showText);
    expect(clipAt).toBeGreaterThan(-1);
    expect(clipAt).toBeLessThan(firstText);
    // pdf.js emits the clip operator before the path that ends it (`re W n`); that path ends with n.
    expect(fns[clipAt + 1]).toBe(OPS.constructPath);
    expect((list.argsArray[clipAt + 1] as unknown[])[0]).toBe(OPS.endPath);
    await pdf.destroy();
  });

  it('has no clip and no wrap on a page that is left alone', async () => {
    const input = await makePdf([{ size: A4 }]);
    const kit: Kit = { ...manual, 'shrink-top-mm': 100, 'shrink-bottom-mm': 100 }; // s = 0.29
    const { bytes, warnings } = await stampPdf(input, kit, NO_ASSETS, ctx);
    expect(warnings.map((w) => w.code)).toEqual(['shrink']);
    expect((await contentOf(bytes)).join('\n')).not.toMatch(/\scm\b/);
  });
});

// --- thresholds ------------------------------------------------------------------------------------

describe('scale limits', () => {
  const letter = (topAndBottomMm: number): Kit => ({ ...base, 'shrink-content': true, 'shrink-top-mm': topAndBottomMm / 2, 'shrink-bottom-mm': topAndBottomMm / 2 });
  // Letter is 792 pt high = 279.4 mm. s = 0.5 at 139.7 mm of reserves in total, 0.8 at 55.88 mm.

  it('leaves a page unchanged below 0.5 with a shrink warning, and the output equals shrink off', async () => {
    const input = await makePdf([{ size: LETTER }, { size: LETTER, rotate: 90 }]);
    const off = (await stampPdf(input, base, NO_ASSETS, ctx)).bytes;
    const kit = letter(139.9);
    const { bytes, warnings } = await stampPdf(input, kit, NO_ASSETS, ctx);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe('shrink');
    expect(warnings[0]!.message).toContain('pages 1–2');
    expect(warnings[0]!.message).toContain('not shrunk');
    const original = await extractText(input);
    const after = await extractText(bytes);
    after.forEach((page, i) => {
      near(`page ${i + 1} x`, body(page).x, body(original[i]!).x);
      near(`page ${i + 1} y`, body(page).y, body(original[i]!).y);
    });
    expect(Buffer.from(bytes).equals(Buffer.from(off))).toBe(true);
  });

  it('shrinks at a scale just above 0.5 and says so as information', async () => {
    const input = await makePdf([{ size: LETTER }]);
    const { bytes, warnings } = await stampPdf(input, letter(139.5), NO_ASSETS, ctx);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.code).toBe('shrink');
    expect(warnings[0]!.message).toContain('page 1');
    expect(warnings[0]!.message).toContain('scaled down to');
    const s = body((await extractText(bytes))[0]!).width / body((await extractText(input))[0]!).width;
    expect(s).toBeGreaterThan(0.5);
    expect(s).toBeLessThan(0.502);
  });

  it('warns below 0.8 and stays silent from 0.8', async () => {
    const input = await makePdf([{ size: LETTER }]);
    expect((await stampPdf(input, letter(56.5), NO_ASSETS, ctx)).warnings.map((w) => w.code)).toEqual(['shrink']); // s < 0.8
    expect((await stampPdf(input, letter(55.5), NO_ASSETS, ctx)).warnings).toEqual([]); // s > 0.8
  });

  it('decides per page size: only the small page is left alone', async () => {
    const input = await makePdf([{ size: A4 }, { size: [200, 260] }]);
    const kit: Kit = { ...base, 'shrink-content': true, 'shrink-top-mm': 40, 'shrink-bottom-mm': 20 };
    const { bytes, warnings } = await stampPdf(input, kit, NO_ASSETS, ctx);
    // Page 1: s = 0.79, an informational note. Page 2 (260 pt high, 170 pt of reserves): s = 0.35, left alone.
    expect(warnings).toHaveLength(2);
    expect(warnings.find((w) => w.message.includes('not shrunk'))!.message).toContain('page 2');
    const original = await extractText(input);
    const after = await extractText(bytes);
    expect(body(after[0]!).width).toBeLessThan(body(original[0]!).width * 0.99);
    near('small page width', body(after[1]!).width, body(original[1]!).width, 0.01);
  });
});

// --- annotations ---------------------------------------------------------------------------------

/** Adds an annotation dictionary (built by `make`) to the given pages; one object shared when `shared`. */
async function withAnnotations(
  input: Uint8Array,
  make: (doc: PDFDocument) => Record<string, unknown>,
  pageIndexes: number[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  const ref = doc.context.register(doc.context.obj(make(doc) as never));
  const pages = doc.getPages();
  for (const i of pageIndexes) pages[i]!.node.addAnnot(ref);
  return doc.save();
}

async function numbersAt(bytes: Uint8Array, pageIndex: number, key: string): Promise<number[] | number[][] | null> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const annots = doc.getPages()[pageIndex]!.node.Annots();
  const dict = annots?.lookup(0) as import('@cantoo/pdf-lib').PDFDict | undefined;
  const arr = dict?.lookup(PDFName.of(key));
  if (!(arr instanceof PDFArray)) return null;
  const read = (a: PDFArray): number[] => Array.from({ length: a.size() }, (_, i) => (a.lookup(i) as PDFNumber).asNumber());
  if (arr.size() > 0 && arr.lookup(0) instanceof PDFArray) {
    return Array.from({ length: arr.size() }, (_, i) => read(arr.lookup(i) as PDFArray));
  }
  return read(arr);
}

describe('annotations', () => {
  const geometry = [
    { rotate: 0 as const, box: { x: 0, y: 0, width: A4[0], height: A4[1] } },
    { rotate: 90 as const, box: { x: 0, y: 0, width: A4[0], height: A4[1] } },
  ];
  const annotation = {
    Type: 'Annot',
    Subtype: 'Link',
    Rect: [100, 400, 250, 420],
    QuadPoints: [100, 420, 250, 420, 100, 400, 250, 400],
    L: [110, 410, 240, 412],
    Vertices: [100, 400, 175, 420, 250, 400],
    CL: [100, 400, 150, 450, 250, 450],
    InkList: [[100, 400, 120, 410, 140, 400], [200, 400, 210, 415]],
    Path: [[100, 400], [150, 420], [200, 400, 220, 410, 240, 400], []],
    RD: [4, 6, 8, 10],
    Border: [0, 0, 0],
  };
  const T = TOP_MM * MM;
  const B = BOTTOM_MM * MM;

  for (const { rotate, box } of geometry) {
    it(`transforms Rect, QuadPoints, L, Vertices, CL, InkList and Path with U and RD with s (/Rotate ${rotate})`, async () => {
      const plain = await makePdf([{ size: A4, rotate }]);
      const input = await withAnnotations(plain, () => annotation, [0]);
      const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
      const frame = pageFrame(box, rotate);
      const m = shrinkMap(frame, { top: T, bottom: B });
      const U = (x: number, y: number): [number, number] => [m.scale * x + m.e, m.scale * y + m.f];
      const pairs = (flat: number[]) => flat.flatMap((_, i) => (i % 2 === 0 ? U(flat[i]!, flat[i + 1]!) : []));

      for (const key of ['Rect', 'QuadPoints', 'L', 'Vertices', 'CL'] as const) {
        const got = (await numbersAt(bytes, 0, key)) as number[];
        const want = pairs(annotation[key]);
        want.forEach((value, i) => near(`${key}[${i}]`, got[i]!, value, 1e-6));
      }
      for (const key of ['InkList', 'Path'] as const) {
        const got = (await numbersAt(bytes, 0, key)) as number[][];
        annotation[key].forEach((inner, j) => {
          const want = pairs(inner);
          expect(got[j]).toHaveLength(want.length);
          want.forEach((value, i) => near(`${key}[${j}][${i}]`, got[j]![i]!, value, 1e-6));
        });
      }
      const rd = (await numbersAt(bytes, 0, 'RD')) as number[];
      annotation.RD.forEach((value, i) => near(`RD[${i}]`, rd[i]!, m.scale * value, 1e-9));
    });
  }

  it('moves a link rectangle with its text, read back by pdf.js (all rotations and a CropBox)', async () => {
    const specs: PageSpec[] = [
      ...rotations.map((rotate): PageSpec => ({ size: A4, rotate })),
      { size: LETTER, cropBox: [50, 70, 480, 640], rotate: 90 },
    ];
    const plain = await makePdf(specs);
    // A link around the body text (at x = 100, y = H / 2, 14 pt).
    const doc = await PDFDocument.load(plain, { updateMetadata: false });
    doc.getPages().forEach((page) => {
      const h = page.getHeight();
      page.node.addAnnot(
        doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [100, h / 2 - 3, 250, h / 2 + 11], Border: [0, 0, 0] })),
      );
    });
    const input = await doc.save();

    const rects = async (bytes: Uint8Array) => {
      const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
      const out: { w: number; h: number; rect: number[] }[] = [];
      for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        const viewport = page.getViewport({ scale: 1 });
        const annots = await page.getAnnotations();
        const r = viewport.convertToViewportRectangle((annots as { rect: number[] }[])[0]!.rect) as number[];
        out.push({ w: viewport.width, h: viewport.height, rect: [Math.min(r[0]!, r[2]!), Math.min(r[1]!, r[3]!), Math.max(r[0]!, r[2]!), Math.max(r[1]!, r[3]!)] });
      }
      await pdf.destroy();
      return out;
    };
    const before = await rects(input);
    const after = await rects((await stampPdf(input, manual, NO_ASSETS, ctx)).bytes);
    before.forEach((b, i) => {
      const v = expectedViewport(b.w, b.h, T, B);
      near(`page ${i + 1} x0`, after[i]!.rect[0]!, v.x(b.rect[0]!));
      near(`page ${i + 1} y0`, after[i]!.rect[1]!, v.y(b.rect[1]!));
      near(`page ${i + 1} x1`, after[i]!.rect[2]!, v.x(b.rect[2]!));
      near(`page ${i + 1} y1`, after[i]!.rect[3]!, v.y(b.rect[3]!));
    });
  });

  it('updates an annotation shared by two pages once', async () => {
    const plain = await makePdf([{ size: A4 }, { size: A4 }]);
    const input = await withAnnotations(plain, () => ({ Type: 'Annot', Subtype: 'Link', Rect: [100, 400, 250, 420], RD: [4, 4, 4, 4] }), [0, 1]);
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const m = shrinkMap(pageFrame({ x: 0, y: 0, width: A4[0], height: A4[1] }, 0), { top: T, bottom: B });
    const once = [m.scale * 100 + m.e, m.scale * 400 + m.f, m.scale * 250 + m.e, m.scale * 420 + m.f];
    for (const page of [0, 1]) {
      const rect = (await numbersAt(bytes, page, 'Rect')) as number[];
      once.forEach((value, i) => near(`page ${page + 1} Rect[${i}]`, rect[i]!, value, 1e-6));
      const rd = (await numbersAt(bytes, page, 'RD')) as number[];
      near('RD scaled once', rd[0]!, 4 * m.scale, 1e-9);
    }
  });

  it('survives annotations it cannot read: no /Rect, a /Rect with a name in it, a null entry', async () => {
    const plain = await makePdf([{ size: A4 }]);
    const doc = await PDFDocument.load(plain, { updateMetadata: false });
    const page = doc.getPages()[0]!;
    page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Text' })));
    page.node.addAnnot(doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [1, 2, PDFName.of('x'), 4] })));
    page.node.Annots()!.push(doc.context.obj(null as never));
    const input = await doc.save();
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const out = await PDFDocument.load(bytes, { updateMetadata: false });
    const rect = out.getPages()[0]!.node.Annots()!.lookup(1) as import('@cantoo/pdf-lib').PDFDict;
    const arr = rect.lookup(PDFName.of('Rect')) as PDFArray;
    expect((arr.lookup(0) as PDFNumber).asNumber()).toBe(1); // untouched
    expect(arr.lookup(2)?.toString()).toBe('/x');
  });

  // A value that exists but has the wrong type must not abort the stamp (the typed lookups of the
  // library throw on it): it is left as written, and the annotation's other keys still move.
  const malformed: [string, string, unknown][] = [
    ['/Rect 5', 'Rect', 5],
    ['/Rect /X', 'Rect', PDFName.of('X')],
    ['a flat /InkList', 'InkList', [1, 2, 3, 4]],
    ['a flat /Path', 'Path', [1, 2, 3, 4]],
    ['/QuadPoints as a dictionary', 'QuadPoints', { A: 1 }],
    ['/RD 3', 'RD', 3],
  ];
  for (const [name, key, value] of malformed) {
    it(`leaves ${name} as written and still transforms the well-formed keys`, async () => {
      const plain = await makePdf([{ size: A4 }]);
      const good = { L: [110, 410, 240, 412], Vertices: [100, 400, 175, 420] };
      const input = await withAnnotations(plain, () => ({ Type: 'Annot', Subtype: 'Link', ...good, [key]: value }), [0]);
      const read = async (bytes: Uint8Array) => {
        const doc = await PDFDocument.load(bytes, { updateMetadata: false });
        const annotation = doc.getPages()[0]!.node.Annots()!.lookup(0) as import('@cantoo/pdf-lib').PDFDict;
        return annotation.get(PDFName.of(key))!.toString();
      };
      const written = await read(input);
      const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
      expect(await read(bytes)).toBe(written);

      const m = shrinkMap(pageFrame({ x: 0, y: 0, width: A4[0], height: A4[1] }, 0), { top: TOP_MM * MM, bottom: BOTTOM_MM * MM });
      const l = (await numbersAt(bytes, 0, 'L')) as number[];
      [110, 410, 240, 412].forEach((v, i) => near(`L[${i}]`, l[i]!, m.scale * v + (i % 2 === 0 ? m.e : m.f), 1e-6));
      const vertices = (await numbersAt(bytes, 0, 'Vertices')) as number[];
      [100, 400, 175, 420].forEach((v, i) => near(`Vertices[${i}]`, vertices[i]!, m.scale * v + (i % 2 === 0 ? m.e : m.f), 1e-6));
    });
  }
});

describe('reported percentages', () => {
  it('round down, so a scale of 0.4999 never reads as the limit of 50 %', () => {
    const frame = pageFrame({ x: 0, y: 0, width: 100, height: 1000 }, 0);
    const skipped = planShrink([frame], { top: 500.1, bottom: 0 }).warnings[0]!.message; // s = 0.4999
    expect(skipped).toContain('scaled to 49 %');
    const low = planShrink([frame], { top: 200.1, bottom: 0 }).warnings[0]!.message; // s = 0.7999
    expect(low).toContain('scaled down to 79 %');
  });
});

// --- a tagged export -----------------------------------------------------------------------------

describe('tagged export with outline', () => {
  it('shrinks every page and keeps the outline and links on their pages', async () => {
    const input = new Uint8Array(readFileSync(new URL('./fixtures/chromium-outline.pdf', import.meta.url)));
    const kit: Kit = { ...base, 'shrink-content': true };
    const { bytes, warnings } = await stampPdf(input, kit, NO_ASSETS, ctx);
    expect(warnings).toEqual([]);
    const before = await extractText(input);
    const after = await extractText(bytes);
    const top = 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM;
    const bottom = 5 * MM + ASCENT(8) + 2 * MM;
    before.forEach((page, i) => {
      const v = expectedViewport(page.width, page.height, top, bottom);
      const first = page.items[0]!;
      const got = after[i]!.items.find((t) => t.str === first.str)!;
      near(`page ${i + 1} x`, got.x, v.x(first.x));
      near(`page ${i + 1} y`, got.y, v.y(first.y));
    });
    const was = await inspect(input);
    const now = await inspect(bytes);
    expect(now.outline).toEqual(was.outline);
    expect(now.internalLinks).toEqual(was.internalLinks);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    expect(doc.catalog.has(PDFName.of('StructTreeRoot'))).toBe(true);
  });
});

// --- destinations (task 8.8) ---------------------------------------------------------------------

type DestValue = number | string | null;
/** Pages 0 and 1 (A4, /Rotate 0 and 90) shrink; page 2 is so small that it is left alone. */
const DEST_SPECS: PageSpec[] = [{ size: A4 }, { size: A4, rotate: 90 }, { size: [100, 100] }];
const DEST_BOXES = [
  { rotate: 0 as const, box: { x: 0, y: 0, width: A4[0], height: A4[1] } },
  { rotate: 90 as const, box: { x: 0, y: 0, width: A4[0], height: A4[1] } },
];

/** U of page `index`: x and y as plain functions, worked out from the shrink map. */
function destMap(index: number) {
  const { rotate, box } = DEST_BOXES[index]!;
  const m = shrinkMap(pageFrame(box, rotate), { top: TOP_MM * MM, bottom: BOTTOM_MM * MM });
  return { x: (v: number) => m.scale * v + m.e, y: (v: number) => m.scale * v + m.f };
}

/** A destination array as plain values: the page reference as 'page', names as strings, null as null. */
function plain(array: PDFObject | undefined): DestValue[] {
  if (!(array instanceof PDFArray)) throw new Error(`not an array: ${String(array)}`);
  return Array.from({ length: array.size() }, (_, i): DestValue => {
    const v = array.get(i);
    if (v instanceof PDFRef) return 'page';
    if (v instanceof PDFNumber) return v.asNumber();
    if (v instanceof PDFName) return v.decodeText();
    return null;
  });
}

const closeTo = (what: string, actual: DestValue[], expected: DestValue[], tol = 1e-6) => {
  expect(actual, what).toHaveLength(expected.length);
  expected.forEach((want, i) => {
    if (typeof want === 'number') near(`${what}[${i}]`, actual[i] as number, want, tol);
    else expect(actual[i], `${what}[${i}]`).toBe(want);
  });
};

/** Loads `input`, lets `build` add destinations (it gets the page references), saves. */
async function withDestinations(
  input: Uint8Array,
  build: (doc: PDFDocument, pages: PDFRef[]) => void,
): Promise<Uint8Array> {
  const doc = await PDFDocument.load(input, { updateMetadata: false });
  build(doc, doc.getPages().map((p) => p.ref));
  return doc.save();
}

/** The destination with the page reference swapped in; `'XYZ'`-style strings become names. */
const destArray = (doc: PDFDocument, page: PDFRef, kind: string, ...values: (number | null)[]) =>
  doc.context.obj([page, kind, ...values]);

describe('destinations: explicit forms', () => {
  // [kind, values, axis of each value]: x and y take U, anything else stays.
  const forms: { kind: string; values: (number | null)[]; axes: ('x' | 'y' | null)[] }[] = [
    { kind: 'XYZ', values: [100, 700, 1.5], axes: ['x', 'y', null] },
    { kind: 'XYZ', values: [null, 700, null], axes: ['x', 'y', null] },
    { kind: 'XYZ', values: [100, null, 0], axes: ['x', 'y', null] },
    { kind: 'FitH', values: [700], axes: ['y'] },
    { kind: 'FitH', values: [null], axes: ['y'] },
    { kind: 'FitBH', values: [650], axes: ['y'] },
    { kind: 'FitV', values: [120], axes: ['x'] },
    { kind: 'FitBV', values: [130], axes: ['x'] },
    { kind: 'FitR', values: [50, 60, 300, 400], axes: ['x', 'y', 'x', 'y'] },
    { kind: 'Fit', values: [], axes: [] },
    { kind: 'FitB', values: [], axes: [] },
  ];

  for (const target of [0, 1]) {
    it(`maps the coordinates of every form with U (page ${target + 1}, /Rotate ${DEST_BOXES[target]!.rotate})`, async () => {
      const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
        const dests = doc.context.obj({});
        forms.forEach((f, i) => dests.set(PDFName.of(`f${i}`), destArray(doc, pages[target]!, f.kind, ...f.values)));
        doc.catalog.set(PDFName.of('Dests'), dests);
      });
      const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      const dests = doc.catalog.lookup(PDFName.of('Dests'), PDFDict);
      const U = destMap(target);
      forms.forEach((f, i) => {
        const expected: DestValue[] = ['page', f.kind, ...f.values.map((v, j) => {
          const axis = f.axes[j];
          if (v === null || !axis) return v;
          return axis === 'x' ? U.x(v) : U.y(v);
        })];
        closeTo(`${f.kind} #${i}`, plain(dests.lookup(PDFName.of(`f${i}`))), expected);
      });
    });
  }
});

describe('destinations: sources', () => {
  const XYZ = [100, 700, null] as const;

  for (const target of [0, 1]) {
    it(`updates bookmarks, links, /Dests, the name tree and /OpenAction (page ${target + 1})`, async () => {
      const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
        const ctxo = doc.context;
        const to = pages[target]!;
        const other = pages[2]!; // a page that is not shrunk
        const goTo = (page: PDFRef, next?: PDFObject) =>
          ctxo.obj({ S: 'GoTo', D: destArray(doc, page, 'XYZ', ...XYZ), ...(next ? { Next: next } : {}) });
        const link = (entries: Record<string, unknown>) =>
          ctxo.register(ctxo.obj({ Type: 'Annot', Subtype: 'Link', Rect: [10, 10, 50, 50], Border: [0, 0, 0], ...entries } as never));

        // Links sit on the page that is not shrunk: their targets still move.
        const annots = [
          link({ Dest: destArray(doc, to, 'XYZ', ...XYZ) }),
          link({ A: goTo(to) }),
          link({ A: ctxo.obj({ S: 'URI', URI: PDFString.of('https://example.invalid'), Next: goTo(to) }) }),
          link({ A: goTo(to, ctxo.obj([goTo(to)])) }),
          link({ Dest: destArray(doc, other, 'XYZ', ...XYZ) }), // a destination to the unshrunk page
        ];
        annots.forEach((a) => doc.getPages()[2]!.node.addAnnot(a));

        // Outline: item 1 (/Dest) -> item 2 (/A) with a child (/Dest) -> item 5 to the unshrunk page.
        const item = (entries: Record<string, unknown>) => ctxo.register(ctxo.obj({ Title: PDFString.of('t'), ...entries } as never));
        const child = item({ Dest: destArray(doc, to, 'XYZ', ...XYZ) });
        const item3 = item({ Dest: destArray(doc, other, 'XYZ', ...XYZ) });
        const item2 = item({ A: goTo(to), First: child, Next: item3 });
        const item1 = item({ Dest: destArray(doc, to, 'XYZ', ...XYZ), Next: item2 });
        doc.catalog.set(PDFName.of('Outlines'), ctxo.obj({ Type: 'Outlines', First: item1 }));

        // Legacy /Dests: an array and a dictionary with /D.
        doc.catalog.set(
          PDFName.of('Dests'),
          ctxo.obj({ arr: destArray(doc, to, 'XYZ', ...XYZ), dict: { D: destArray(doc, to, 'XYZ', ...XYZ) }, away: destArray(doc, other, 'XYZ', ...XYZ) } as never),
        );
        // The name tree: /Kids with a leaf that holds an array and a dictionary, and a nested kid.
        const leaf2 = ctxo.register(ctxo.obj({ Names: [PDFString.of('n3'), destArray(doc, to, 'XYZ', ...XYZ)] } as never));
        const leaf1 = ctxo.register(
          ctxo.obj({
            Names: [
              PDFString.of('n1'), destArray(doc, to, 'XYZ', ...XYZ),
              PDFString.of('n2'), { D: destArray(doc, to, 'XYZ', ...XYZ) },
              PDFString.of('n4'), destArray(doc, other, 'XYZ', ...XYZ),
            ],
          } as never),
        );
        const middle = ctxo.register(ctxo.obj({ Kids: [leaf2] } as never));
        doc.catalog.set(
          PDFName.of('Names'),
          ctxo.obj({ Dests: { Kids: [leaf1, middle] } } as never),
        );
        doc.catalog.set(PDFName.of('OpenAction'), destArray(doc, to, 'XYZ', ...XYZ));
      });

      const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
      const doc = await PDFDocument.load(bytes, { updateMetadata: false });
      const U = destMap(target);
      const moved: DestValue[] = ['page', 'XYZ', U.x(100), U.y(700), null];
      const same: DestValue[] = ['page', 'XYZ', 100, 700, null];
      const dictOf = (o: PDFObject | undefined) => {
        expect(o).toBeInstanceOf(PDFDict);
        return o as PDFDict;
      };
      const destOf = (d: PDFDict) => plain(d.lookup(PDFName.of('Dest')));
      const actionDest = (action: PDFObject | undefined) => plain(dictOf(action).lookup(PDFName.of('D')));

      // Links on page 3.
      const annots = doc.getPages()[2]!.node.Annots()!;
      const at = (i: number) => dictOf(annots.lookup(i));
      closeTo('link /Dest', destOf(at(0)), moved);
      closeTo('link GoTo', actionDest(at(1).lookup(PDFName.of('A'))), moved);
      const uri = dictOf(at(2).lookup(PDFName.of('A')));
      closeTo('GoTo after a URI action (Next)', actionDest(uri.lookup(PDFName.of('Next'))), moved);
      const chain = dictOf(at(3).lookup(PDFName.of('A')));
      closeTo('GoTo with Next array', actionDest(chain), moved);
      const next = chain.lookup(PDFName.of('Next')) as PDFArray;
      closeTo('GoTo inside the Next array', actionDest(next.lookup(0)), moved);
      closeTo('link to the unshrunk page', destOf(at(4)), same);

      // Outline.
      const item1 = dictOf(dictOf(doc.catalog.lookup(PDFName.of('Outlines'))).lookup(PDFName.of('First')));
      closeTo('bookmark /Dest', destOf(item1), moved);
      const item2 = dictOf(item1.lookup(PDFName.of('Next')));
      closeTo('bookmark /A', actionDest(item2.lookup(PDFName.of('A'))), moved);
      closeTo('child bookmark', destOf(dictOf(item2.lookup(PDFName.of('First')))), moved);
      closeTo('bookmark to the unshrunk page', destOf(dictOf(item2.lookup(PDFName.of('Next')))), same);

      // Legacy /Dests.
      const legacy = dictOf(doc.catalog.lookup(PDFName.of('Dests')));
      closeTo('/Dests array', plain(legacy.lookup(PDFName.of('arr'))), moved);
      closeTo('/Dests dictionary', actionDest(legacy.lookup(PDFName.of('dict'))), moved);
      closeTo('/Dests unshrunk page', plain(legacy.lookup(PDFName.of('away'))), same);

      // Name tree.
      const tree = dictOf(dictOf(doc.catalog.lookup(PDFName.of('Names'))).lookup(PDFName.of('Dests')));
      const kids = tree.lookup(PDFName.of('Kids')) as PDFArray;
      const names1 = dictOf(kids.lookup(0)).lookup(PDFName.of('Names')) as PDFArray;
      closeTo('name tree array', plain(names1.lookup(1)), moved);
      closeTo('name tree dictionary', actionDest(names1.lookup(3)), moved);
      closeTo('name tree unshrunk page', plain(names1.lookup(5)), same);
      const nested = (dictOf(kids.lookup(1)).lookup(PDFName.of('Kids')) as PDFArray).lookup(0);
      closeTo('nested kid', plain((dictOf(nested).lookup(PDFName.of('Names')) as PDFArray).lookup(1)), moved);

      closeTo('/OpenAction', plain(doc.catalog.lookup(PDFName.of('OpenAction'))), moved);
    });
  }
});

describe('destinations: sharing, other targets, shrink off', () => {
  const XYZ = [100, 700, 2] as const;

  it('updates one array shared by several sources once', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      const c = doc.context;
      const shared = c.register(destArray(doc, pages[0]!, 'XYZ', ...XYZ));
      const inline = () => destArray(doc, pages[0]!, 'XYZ', ...XYZ); // equal values, a different object each time
      doc.getPages()[2]!.node.addAnnot(
        c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [1, 1, 2, 2], Dest: shared, A: { S: 'GoTo', D: shared } } as never)),
      );
      doc.catalog.set(PDFName.of('Dests'), c.obj({ a: shared, b: { D: shared }, c: inline() } as never));
      doc.catalog.set(PDFName.of('Names'), c.obj({ Dests: { Names: [PDFString.of('n'), shared] } } as never));
      doc.catalog.set(PDFName.of('OpenAction'), shared);
      doc.catalog.set(
        PDFName.of('Outlines'),
        c.obj({ First: c.register(c.obj({ Title: PDFString.of('t'), Dest: shared, Next: c.register(c.obj({ Title: PDFString.of('u'), A: { S: 'GoTo', D: shared } } as never)) } as never)) } as never),
      );
    });
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const U = destMap(0);
    const moved: DestValue[] = ['page', 'XYZ', U.x(100), U.y(700), 2];
    const dests = doc.catalog.lookup(PDFName.of('Dests'), PDFDict);
    closeTo('shared via /Dests', plain(dests.lookup(PDFName.of('a'))), moved);
    closeTo('equal inline array', plain(dests.lookup(PDFName.of('c'))), moved);
    closeTo('/OpenAction', plain(doc.catalog.lookup(PDFName.of('OpenAction'))), moved);
    const link = doc.getPages()[2]!.node.Annots()!.lookup(0, PDFDict);
    closeTo('shared via the link', plain(link.lookup(PDFName.of('Dest'))), moved);
  });

  it('updates a GoTo action in /OpenAction', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      doc.catalog.set(PDFName.of('OpenAction'), doc.context.obj({ S: 'GoTo', D: destArray(doc, pages[1]!, 'FitH', 700) }));
    });
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const action = doc.catalog.lookup(PDFName.of('OpenAction'), PDFDict);
    closeTo('FitH in /OpenAction', plain(action.lookup(PDFName.of('D'))), ['page', 'FitH', destMap(1).y(700)]);
  });

  it('leaves destinations that are not explicit page destinations alone', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      const c = doc.context;
      doc.getPages()[0]!.node.addAnnot(
        c.register(
          c.obj({
            Type: 'Annot',
            Subtype: 'Link',
            Rect: [1, 1, 2, 2],
            // Another file: the first entry is a page number, and the target is not this document.
            A: { S: 'GoToR', F: PDFString.of('other.pdf'), D: [0, 'XYZ', 100, 700, null] },
          } as never),
        ),
      );
      doc.getPages()[0]!.node.addAnnot(
        c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [1, 1, 2, 2], Dest: PDFString.of('named') } as never)),
      );
    });
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const annots = doc.getPages()[0]!.node.Annots()!;
    const remote = annots.lookup(0, PDFDict).lookup(PDFName.of('A'), PDFDict);
    closeTo('remote destination', plain(remote.lookup(PDFName.of('D'))), [0, 'XYZ', 100, 700, null]);
    expect(annots.lookup(1, PDFDict).lookup(PDFName.of('Dest'))).toBeInstanceOf(PDFString);
  });

  it('leaves every destination alone with shrink off', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      doc.catalog.set(PDFName.of('Dests'), doc.context.obj({ a: destArray(doc, pages[0]!, 'XYZ', ...XYZ) } as never));
      doc.catalog.set(PDFName.of('OpenAction'), destArray(doc, pages[1]!, 'FitR', 1, 2, 3, 4));
    });
    const { bytes } = await stampPdf(input, base, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    closeTo('/Dests', plain(doc.catalog.lookup(PDFName.of('Dests'), PDFDict).lookup(PDFName.of('a'))), ['page', 'XYZ', 100, 700, 2]);
    closeTo('/OpenAction', plain(doc.catalog.lookup(PDFName.of('OpenAction'))), ['page', 'FitR', 1, 2, 3, 4]);
  });
});

describe('destinations: malformed input', () => {
  it('skips what it cannot read, never throws, and still moves the valid destinations', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      const c = doc.context;
      const good = () => destArray(doc, pages[0]!, 'XYZ', 100, 700, null);
      const page = pages[0]!;
      // Destination arrays that are too short, hold the wrong types or point nowhere.
      doc.catalog.set(
        PDFName.of('Dests'),
        c.obj({
          empty: [],
          onlyPage: [page],
          noCoordinates: [page, 'XYZ'],
          partial: [page, 'XYZ', 10],
          nameInPlace: [page, 'XYZ', 'left', 700, null],
          kindIsNumber: [page, 5, 100],
          shortRect: [page, 'FitR', 1, 2],
          remote: [7, 'XYZ', 1, 2, null],
          dangling: [PDFRef.of(9999), 'XYZ', 1, 2, null],
          unknownKind: [page, 'Weird', 1, 2],
          notADestination: 42,
          dictWithoutD: { Type: 'Whatever' },
          good: good(),
        } as never),
      );
      const annot = (entries: Record<string, unknown>) =>
        c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [1, 1, 2, 2], ...entries } as never));
      const node = doc.getPages()[2]!.node;
      node.addAnnot(annot({ Dest: 42 }));
      node.addAnnot(annot({ A: 42 }));
      node.addAnnot(annot({ A: { S: 'GoTo' } }));
      node.addAnnot(annot({ A: { S: 'GoTo', D: 'someName' } }));
      node.addAnnot(annot({ A: { S: 'GoTo', D: 7, Next: 'x' } }));
      node.addAnnot(annot({ A: { S: 'GoTo', Next: [1, null, { S: 'GoTo', D: good() }] } }));
      node.addAnnot(annot({ Dest: PDFRef.of(8888) }));
      // Annotations that are not dictionaries.
      (node.lookup(PDFName.of('Annots')) as PDFArray).push(c.obj(5));
      (node.lookup(PDFName.of('Annots')) as PDFArray).push(PDFRef.of(7777));
      doc.catalog.set(
        PDFName.of('Outlines'),
        c.obj({ First: c.register(c.obj({ Title: PDFString.of('x'), Dest: good(), First: 3, Next: 4 } as never)) } as never),
      );
      doc.catalog.set(
        PDFName.of('Names'),
        c.obj({
          Dests: {
            Names: [PDFString.of('a'), 3, PDFString.of('b'), good(), PDFString.of('odd')],
            Kids: [7, null, 'x', { Names: [PDFString.of('c'), good()] }],
          },
        } as never),
      );
    });
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const U = destMap(0);
    const moved: DestValue[] = ['page', 'XYZ', U.x(100), U.y(700), null];
    const dests = doc.catalog.lookup(PDFName.of('Dests'), PDFDict);
    const get = (key: string) => plain(dests.lookup(PDFName.of(key)));
    closeTo('good', get('good'), moved);
    // A partial array maps the entries that exist; entries that are not numbers stay.
    closeTo('partial', get('partial'), ['page', 'XYZ', U.x(10)]);
    closeTo('name in a coordinate slot', get('nameInPlace'), ['page', 'XYZ', 'left', U.y(700), null]);
    closeTo('FitR with two values', get('shortRect'), ['page', 'FitR', U.x(1), U.y(2)]);
    closeTo('empty', get('empty'), []);
    closeTo('only a page', get('onlyPage'), ['page']);
    closeTo('no coordinates', get('noCoordinates'), ['page', 'XYZ']);
    closeTo('kind is a number', get('kindIsNumber'), ['page', 5, 100]);
    closeTo('another document', get('remote'), [7, 'XYZ', 1, 2, null]);
    closeTo('dangling page', get('dangling'), ['page', 'XYZ', 1, 2, null]);
    closeTo('unknown kind', get('unknownKind'), ['page', 'Weird', 1, 2]);

    const annots = doc.getPages()[2]!.node.Annots()!;
    const chain = annots.lookup(5, PDFDict).lookup(PDFName.of('A'), PDFDict).lookup(PDFName.of('Next'), PDFArray);
    closeTo('action reached through a damaged Next array', plain(chain.lookup(2, PDFDict).lookup(PDFName.of('D'))), moved);
    const first = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict).lookup(PDFName.of('First'), PDFDict);
    closeTo('bookmark with a damaged child and sibling', plain(first.lookup(PDFName.of('Dest'))), moved);
    const tree = doc.catalog.lookup(PDFName.of('Names'), PDFDict).lookup(PDFName.of('Dests'), PDFDict);
    closeTo('name tree leaf after a bad pair', plain(tree.lookup(PDFName.of('Names'), PDFArray).lookup(3)), moved);
    const kid = tree.lookup(PDFName.of('Kids'), PDFArray).lookup(3, PDFDict);
    closeTo('name tree kid after bad kids', plain(kid.lookup(PDFName.of('Names'), PDFArray).lookup(1)), moved);
  });

  it('survives wrong types for the containers themselves', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      const c = doc.context;
      doc.catalog.set(PDFName.of('Dests'), c.obj([1, 2]));
      doc.catalog.set(PDFName.of('Outlines'), c.obj(5));
      doc.catalog.set(PDFName.of('OpenAction'), c.obj(7));
      doc.catalog.set(PDFName.of('Names'), c.obj({ Dests: 9 }));
      void pages;
    });
    await expect(stampPdf(input, manual, NO_ASSETS, ctx)).resolves.toBeDefined();
    const second = await withDestinations(await makePdf(DEST_SPECS), (doc) => {
      doc.catalog.set(PDFName.of('Names'), doc.context.obj('nope'));
      doc.catalog.set(PDFName.of('Outlines'), doc.context.obj({ First: 4 }));
    });
    await expect(stampPdf(second, manual, NO_ASSETS, ctx)).resolves.toBeDefined();
  });

  it('terminates on loops in the outline, the name tree and the action chain', async () => {
    const input = await withDestinations(await makePdf(DEST_SPECS), (doc, pages) => {
      const c = doc.context;
      const good = () => destArray(doc, pages[0]!, 'XYZ', 100, 700, null);
      const outlines = c.register(c.obj({ Type: 'Outlines' }));
      const a = c.register(c.obj({ Title: PDFString.of('a'), Dest: good() }));
      const b = c.register(c.obj({ Title: PDFString.of('b'), Dest: good(), Parent: outlines }));
      const aDict = c.lookup(a, PDFDict);
      aDict.set(PDFName.of('Next'), b);
      aDict.set(PDFName.of('First'), outlines); // a child that is the root
      c.lookup(b, PDFDict).set(PDFName.of('Next'), a); // a sibling loop
      c.lookup(outlines, PDFDict).set(PDFName.of('First'), a);
      doc.catalog.set(PDFName.of('Outlines'), outlines);

      const leaf = c.register(c.obj({ Names: [PDFString.of('n'), good()] }));
      const root = c.register(c.obj({ Kids: [leaf] }));
      c.lookup(root, PDFDict).set(PDFName.of('Kids'), c.obj([leaf, root])); // the root is its own kid
      doc.catalog.set(PDFName.of('Names'), c.obj({ Dests: root }));

      const action = c.register(c.obj({ S: 'GoTo', D: good() }));
      c.lookup(action, PDFDict).set(PDFName.of('Next'), action);
      doc.catalog.set(PDFName.of('OpenAction'), action);
    });
    const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
    const doc = await PDFDocument.load(bytes, { updateMetadata: false });
    const U = destMap(0);
    const moved: DestValue[] = ['page', 'XYZ', U.x(100), U.y(700), null];
    const a = doc.catalog.lookup(PDFName.of('Outlines'), PDFDict).lookup(PDFName.of('First'), PDFDict);
    closeTo('first bookmark', plain(a.lookup(PDFName.of('Dest'))), moved);
    closeTo('second bookmark', plain(a.lookup(PDFName.of('Next'), PDFDict).lookup(PDFName.of('Dest'))), moved);
    closeTo('/OpenAction', plain(doc.catalog.lookup(PDFName.of('OpenAction'), PDFDict).lookup(PDFName.of('D'))), moved);
    const tree = doc.catalog.lookup(PDFName.of('Names'), PDFDict).lookup(PDFName.of('Dests'), PDFDict);
    const leaf = tree.lookup(PDFName.of('Kids'), PDFArray).lookup(0, PDFDict);
    closeTo('name tree leaf', plain(leaf.lookup(PDFName.of('Names'), PDFArray).lookup(1)), moved);
  });
});

// --- destinations read back with pdf.js ------------------------------------------------------------

/** Destinations of one pdf.js document as viewport (top-left, y down) points, by page index. */
async function viewportDestinations(bytes: Uint8Array, key: 'outline' | 'named') {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise;
  const out: { page: number; width: number; height: number; x: number; y: number; title?: string }[] = [];
  const flat: { title: string; dest: unknown }[] = [];
  if (key === 'outline') {
    const walk = (items: { title: string; dest: unknown; items?: unknown[] }[]) => {
      for (const item of items ?? []) {
        flat.push({ title: item.title, dest: item.dest });
        walk((item.items ?? []) as never);
      }
    };
    walk(await pdf.getOutline());
  } else {
    const all = (await pdf.getDestinations()) as Record<string, unknown>;
    for (const [name, dest] of Object.entries(all)) flat.push({ title: name, dest });
  }
  for (const { title, dest: raw } of flat) {
    const dest = (typeof raw === 'string' ? await pdf.getDestination(raw) : raw) as [{ num: number; gen: number }, { name: string }, number, number, number];
    const pageIndex = await pdf.getPageIndex(dest[0]);
    const page = await pdf.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale: 1 });
    const [x, y] = viewport.convertToViewportPoint(dest[2], dest[3]) as [number, number];
    out.push({ page: pageIndex, width: viewport.width, height: viewport.height, x, y, title });
    page.cleanup();
  }
  await pdf.destroy();
  return out;
}

describe('destinations read back with pdf.js', () => {
  const specs: PageSpec[] = [
    { size: A4 },
    { size: A4, rotate: 90 },
    { size: A4, rotate: 180 },
    { size: A4, rotate: 270 },
    { size: LETTER, cropBox: [50, 70, 480, 640], rotate: 90 },
  ];

  for (const key of ['outline', 'named'] as const) {
    it(`a ${key} destination lands where V puts the original point (within 0.5 pt)`, async () => {
      const input = await withDestinations(await makePdf(specs), (doc, pages) => {
        const c = doc.context;
        const items = pages.map((page, i) => ({ page, name: `dest${i}`, p: doc.getPages()[i]! }));
        const box = (i: number) => {
          const crop = doc.getPages()[i]!.getCropBox();
          return { x: crop.x + 120, y: crop.y + 300 };
        };
        const dests = c.obj({});
        const entries = items.map((it, i) => {
          const point = box(i);
          const array = destArray(doc, it.page, 'XYZ', point.x, point.y, null);
          dests.set(PDFName.of(it.name), array);
          return c.register(c.obj({ Title: PDFString.of(it.name), Dest: key === 'outline' ? array : PDFString.of(it.name) } as never));
        });
        // Link the siblings with /Next (the outline needs no /Parent, /Last or /Count for pdf.js).
        entries.forEach((ref, i) => {
          if (i + 1 < entries.length) c.lookup(ref, PDFDict).set(PDFName.of('Next'), entries[i + 1]!);
        });
        doc.catalog.set(PDFName.of('Dests'), dests);
        doc.catalog.set(PDFName.of('Outlines'), c.obj({ Type: 'Outlines', First: entries[0]!, Last: entries.at(-1)!, Count: entries.length } as never));
      });
      const { bytes } = await stampPdf(input, manual, NO_ASSETS, ctx);
      const before = await viewportDestinations(input, key);
      const after = await viewportDestinations(bytes, key);
      expect(after).toHaveLength(specs.length);
      for (const original of before) {
        const moved = after.find((a) => a.title === original.title)!;
        expect(moved.page).toBe(original.page);
        const v = expectedViewport(original.width, original.height, TOP_MM * MM, BOTTOM_MM * MM);
        near(`${original.title} x`, moved.x, v.x(original.x));
        near(`${original.title} y`, moved.y, v.y(original.y));
      }
    });
  }

  it('lands every bookmark of the tagged export on its heading (within 2 pt of the scaled offset)', async () => {
    const input = new Uint8Array(readFileSync(new URL('./fixtures/chromium-outline.pdf', import.meta.url)));
    const { bytes } = await stampPdf(input, { ...base, 'shrink-content': true }, NO_ASSETS, ctx);
    const top = 4 * MM + ASCENT(9) + RULE_DEPTH + 2 * MM;
    const bottom = 5 * MM + ASCENT(8) + 2 * MM;
    const before = await viewportDestinations(input, 'outline');
    const after = await viewportDestinations(bytes, 'outline');
    const textBefore = await extractText(input);
    const textAfter = await extractText(bytes);
    expect(after.length).toBeGreaterThanOrEqual(5);
    expect(after).toHaveLength(before.length);
    const headingOf = (pages: PageText[], page: number, title: string) => {
      const found = pages[page]!.items.find((t) => title.startsWith(t.str) || t.str.startsWith(title));
      expect(found, `heading "${title}" on page ${page + 1}`).toBeDefined();
      return found!;
    };
    for (const original of before) {
      const moved = after.find((a) => a.title === original.title)!;
      const v = expectedViewport(original.width, original.height, top, bottom);
      // The bookmark moved with V ...
      near(`${original.title}: x`, moved.x, v.x(original.x));
      near(`${original.title}: y`, moved.y, v.y(original.y));
      // ... and still sits on its heading: the offset between them only scaled.
      const offsetBefore = original.y - headingOf(textBefore, original.page, original.title!).y;
      const offsetAfter = moved.y - headingOf(textAfter, moved.page, original.title!).y;
      expect(Math.abs(offsetBefore), `${original.title}: the original target is on the heading`).toBeLessThan(25);
      near(`${original.title}: offset to the heading`, offsetAfter, v.s * offsetBefore, 2);
    }
  });
});
