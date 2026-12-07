// Stamped content marked as artifacts (D24, TRD §5.5.11): every drawing of the stamp sits in its own
// `/Artifact BMC … EMC` pair, outside the shrink transform, and the original content (its q/Q, its
// marked content and its structure tree) is left exactly as it was.
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRef, type PDFObject } from '@cantoo/pdf-lib';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_KIT, stampPdf, type Kit, type StampAssets, type StampContext } from '../src/core';
import { A4, A5, LETTER, makePdf, type PageSpec } from './helpers/fixtures';
import { analyze, pageContent, scanContent, type Analysis } from './helpers/content';
import { makePng } from './helpers/png';
import { extractText } from './helpers/pdfjs';

const fixture = (name: string) => new Uint8Array(readFileSync(fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url))));
const ctx: StampContext = { title: 'Artifact Title', date: '2026-12-05', file: 'fixture', properties: {} };

/** Everything the stamp can draw: header with rule and logo, footer with page numbers, watermark. */
const FULL_KIT: Kit = {
  ...DEFAULT_KIT,
  'header-left': 'HL',
  'header-center': 'HC',
  'header-right': 'HR',
  'footer-left': 'FL',
  'footer-center': 'FC',
  'footer-right': 'Page {page} of {pages}',
  'logo-position': 'header-left',
  watermark: true,
  'watermark-text': 'DRAFT',
};
const ASSETS: StampAssets = { logo: makePng(40, 20), logoType: 'png' };
const IMAGE_WATERMARK_KIT: Kit = { ...FULL_KIT, 'watermark-image': 'wm.png' };
const IMAGE_ASSETS: StampAssets = { ...ASSETS, watermarkImage: makePng(60, 30, [30, 30, 200]), watermarkImageType: 'png' };

async function analyses(bytes: Uint8Array): Promise<Analysis[]> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  return Promise.all(doc.getPages().map(async (_, i) => analyze(scanContent(await pageContent(bytes, i)))));
}

/** Balanced q/Q and marked content on every page; all stamp drawing inside artifacts at q depth 0. */
function expectClean(label: string, stamped: Analysis[], original: Analysis[]) {
  expect(stamped.length).toBe(original.length);
  stamped.forEach((page, i) => {
    const here = `${label} page ${i + 1}`;
    expect(page.minQ, `${here}: Q without q`).toBe(0);
    expect(page.endQ, `${here}: q left open`).toBe(0);
    expect(page.minMarked, `${here}: EMC without BMC`).toBe(0);
    expect(page.endMarked, `${here}: marked content left open`).toBe(0);
    expect(page.nestedInArtifact, `${here}: marked content inside an artifact`).toBe(0);
    expect(page.qAtArtifact.every((d) => d === 0), `${here}: artifact inside a q (${page.qAtArtifact.join(",")})`).toBe(true);
    // The original painting and structure are the same operators in the same order.
    expect(page.paintedOutside, `${here}: painting outside artifacts`).toEqual(original[i]!.paintedOutside);
    expect(page.structure, `${here}: original marked content`).toEqual(original[i]!.structure);
  });
}

describe('stamp drawing is marked as artifacts', () => {
  it('wraps header, rule, logo, footer and page numbers; nothing else is drawn bare', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER }, { size: A5 }]);
    const { bytes } = await stampPdf(input, FULL_KIT, ASSETS, ctx);
    const before = await analyses(input);
    const after = await analyses(bytes);
    expectClean('full kit', after, before);
    for (const page of after) {
      // 3 header slots + 3 footer slots + watermark text, a rule line, the logo image.
      expect(page.paintedInArtifact.filter((o) => o === 'Tj' || o === 'TJ').length).toBe(7);
      expect(page.paintedInArtifact.filter((o) => o === 'Do').length).toBe(1);
      expect(page.paintedInArtifact.filter((o) => o === 'S').length).toBe(1);
      // Ten sequences: the stamp mark (ADR-0010) and nine drawings.
      expect(page.qAtArtifact.length).toBe(10);
    }
  });

  it('wraps an image watermark and the logo', async () => {
    const input = await makePdf([{ size: A4 }]);
    const { bytes } = await stampPdf(input, IMAGE_WATERMARK_KIT, IMAGE_ASSETS, ctx);
    const [page] = await analyses(bytes);
    expectClean('image watermark', [page!], await analyses(input));
    expect(page!.paintedInArtifact.filter((o) => o === 'Do').length).toBe(2); // watermark + logo
  });

  it('writes a plain /Artifact BMC for every drawing; the only property list is the stamp mark', async () => {
    const input = await makePdf([{ size: A4 }]);
    const { bytes } = await stampPdf(input, FULL_KIT, ASSETS, ctx);
    const ops = scanContent(await pageContent(bytes, 0));
    const begins = ops.filter((o) => o.op === 'BMC' || o.op === 'BDC');
    expect(begins.length).toBeGreaterThan(1);
    const written = begins.map((b) => `${b.operands.join(' ')} ${b.op}`);
    expect(written[0]).toBe('/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC');
    for (const b of written.slice(1)) expect(b).toBe('/Artifact BMC');
  });

  it('still writes the stamp mark, and nothing else, when nothing is drawn on the page', async () => {
    const input = await makePdf([{ size: A4 }]);
    const kit: Kit = { ...DEFAULT_KIT, 'header-right': '', 'footer-right': '', 'page-numbers': false };
    const { bytes } = await stampPdf(input, kit, {}, ctx);
    const [page] = await analyses(bytes);
    expect(page!.qAtArtifact).toEqual([0]); // the mark only
    expect(page!.paintedInArtifact).toEqual([]);
  });

  it('keeps the page numbers and the original text readable for pdf.js', async () => {
    const input = await makePdf([{ size: A4 }, { size: A4 }]);
    const before = await extractText(input);
    const { bytes } = await stampPdf(input, FULL_KIT, ASSETS, ctx);
    const after = await extractText(bytes);
    after.forEach((page, i) => {
      const strings = page.items.map((t) => t.str);
      for (const t of before[i]!.items) expect(strings).toContain(t.str);
      for (const s of ['HL', 'HC', 'HR', 'FL', 'FC', 'DRAFT', `Page ${i + 1} of 2`]) expect(strings).toContain(s);
    });
  });

  it('adds no q and no marked content of its own when the original leaves a q open', async () => {
    const specs: PageSpec[] = [{ size: A4, leakCtm: true }, { size: A4, leakCtm: true, rotate: 90 }];
    const input = await makePdf(specs);
    const before = await analyses(input);
    expect(before.map((p) => p.endQ)).toEqual([1, 1]); // the sloppy exporter's leak
    const { bytes } = await stampPdf(input, FULL_KIT, ASSETS, ctx);
    expectLeakOnly(await analyses(bytes), before);
  });
});

/** Like expectClean, but the original's own open q stays open: the stamp adds none and closes none. */
function expectLeakOnly(stamped: Analysis[], original: Analysis[]) {
  stamped.forEach((page, i) => {
    expect(page.minQ, `page ${i + 1}: Q without q`).toBe(0);
    expect(page.endQ, `page ${i + 1}: the original's open q only`).toBe(original[i]!.endQ);
    expect(page.endMarked, `page ${i + 1}: marked content left open`).toBe(0);
    expect(page.nestedInArtifact).toBe(0);
    expect(page.qAtArtifact.length).toBeGreaterThan(0);
    // Every artifact sits at the same q depth, so no artifact is inside a q of the stamp itself.
    expect(new Set(page.qAtArtifact).size, `page ${i + 1}: artifact depths ${page.qAtArtifact.join(",")}`).toBe(1);
  });
}

describe('artifacts with shrink', () => {
  const shrinkKit: Kit = { ...FULL_KIT, 'shrink-content': true };

  it('keeps q/Q and BMC/EMC balanced, with the stamp outside the shrink transform', async () => {
    const input = await makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }, { size: A5, cropBox: [10, 10, 300, 400] }]);
    const { bytes } = await stampPdf(input, shrinkKit, ASSETS, ctx);
    expectClean('shrink', await analyses(bytes), await analyses(input));
  });

  it('does so for an image watermark and an open q in the original', async () => {
    const input = await makePdf([{ size: A4, leakCtm: true }]);
    const { bytes } = await stampPdf(input, { ...shrinkKit, 'watermark-image': 'wm.png' }, IMAGE_ASSETS, ctx);
    expectLeakOnly(await analyses(bytes), await analyses(input));
  });
});

// --- the tagged fixture --------------------------------------------------------------------------

/** The structure tree as plain strings: the root, every element reachable through /K, by reference. */
function structure(doc: PDFDocument): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (value: PDFObject | undefined) => {
    if (value instanceof PDFArray) {
      for (let i = 0; i < value.size(); i++) walk(value.get(i));
      return;
    }
    if (!(value instanceof PDFRef) || out.has(value.toString())) return;
    const dict = doc.context.lookup(value);
    if (dict instanceof PDFDict) {
      out.set(value.toString(), dict.toString());
      walk(dict.get(PDFName.of('K')));
    }
  };
  walk(doc.catalog.get(PDFName.of('StructTreeRoot')));
  return out;
}

describe('tagged fixture chromium-outline.pdf', () => {
  const stampIt = async (kit: Kit) => (await stampPdf(fixture('chromium-outline.pdf'), kit, ASSETS, ctx)).bytes;

  for (const [name, kit] of [['plain', FULL_KIT], ['shrink', { ...FULL_KIT, 'shrink-content': true }]] as const) {
    it(`keeps its structure tree, mark info and page links (${name})`, async () => {
      const input = fixture('chromium-outline.pdf');
      const was = await PDFDocument.load(input, { updateMetadata: false });
      const now = await PDFDocument.load(await stampIt(kit), { updateMetadata: false });
      expect(now.catalog.has(PDFName.of('StructTreeRoot'))).toBe(true);
      expect(now.catalog.get(PDFName.of('StructTreeRoot'))?.toString()).toBe(was.catalog.get(PDFName.of('StructTreeRoot'))?.toString());
      expect(now.catalog.lookup(PDFName.of('MarkInfo'))?.toString()).toBe(was.catalog.lookup(PDFName.of('MarkInfo'))?.toString());
      expect(now.catalog.lookup(PDFName.of('MarkInfo'))?.toString()).toContain('/Marked true');
      const tree = structure(was);
      expect(tree.size).toBeGreaterThan(5);
      expect(structure(now)).toEqual(tree);
      was.getPages().forEach((page, i) => {
        const key = PDFName.of('StructParents');
        const before = page.node.get(key);
        expect(before, `page ${i + 1} has /StructParents`).toBeInstanceOf(PDFNumber);
        expect(now.getPages()[i]!.node.get(key)?.toString()).toBe(before!.toString());
      });
    });

    it(`keeps its marked content, with the stamp in artifacts only (${name})`, async () => {
      const input = fixture('chromium-outline.pdf');
      const before = await analyses(input);
      expect(before.some((p) => p.structure.length > 0), 'the fixture has marked content').toBe(true);
      expectClean(`tagged ${name}`, await analyses(await stampIt(kit)), before);
    });
  }
});

describe('builtin-export.pdf', () => {
  it('is balanced after stamping', async () => {
    const input = fixture('builtin-export.pdf');
    const { bytes } = await stampPdf(input, FULL_KIT, ASSETS, ctx);
    expectClean('builtin', await analyses(bytes), await analyses(input));
  });
});
