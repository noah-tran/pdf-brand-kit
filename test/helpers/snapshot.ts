// Position snapshot of stamped output: pdf.js text positions and image placements per page.
// Used by test/stamp-snapshot.test.ts to prove that a kit from schema 1 is stamped at the same
// positions by 0.2.0 as by 0.1.2 (TRD §5.4). The stored snapshot was generated from the 0.1.2
// stamping code before the page-plan refactor of task 8.4.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { parseKit, stampPdf, type Kit, type StampAssets, type StampContext } from '../../src/core';
import { A4, A5, LETTER, makePdf, type PageSpec } from './fixtures';
import { extractText } from './pdfjs';
import { makePng } from './png';

export interface SnapshotText {
  str: string;
  x: number;
  y: number;
  width: number;
}

export interface SnapshotImage {
  /** Bounding box of the drawn image in visible coordinates, origin top-left, y down. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** An image placement plus the direction of its bottom edge on screen (degrees, counter-clockwise). */
export interface ImageBox extends SnapshotImage {
  angle: number;
}

export interface SnapshotPage {
  width: number;
  height: number;
  text: SnapshotText[];
  images: SnapshotImage[];
}

export type Snapshot = Record<string, SnapshotPage[]>;

const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))));

export const SNAPSHOT_PATH = fileURLToPath(new URL('../fixtures/stamp-snapshot-0.1.2.json', import.meta.url));

const ctx: StampContext = {
  title: 'Snapshot Title',
  date: '2026-12-04',
  file: 'fixture',
  properties: { client: 'Client A' },
};

/** A schema 1 kit as 0.1.2 wrote it: only the keys that existed then. */
const V1_FRONTMATTER: Record<string, unknown> = {
  'brand-kit-schema': 1,
  name: 'Sample Kit',
  'header-left': 'HL {title}',
  'header-center': 'HC',
  'header-right': 'HR {prop:client}',
  'footer-left': 'FL {file}',
  'footer-center': 'FC {date}',
  'footer-right': 'Page {page} of {pages}',
  'header-rule': true,
  watermark: true,
  'watermark-text': 'DRAFT {page}',
  'watermark-angle': 45,
  'watermark-size': 60,
  'watermark-opacity': 0.2,
};

export function v1Kit(patch: Partial<Kit> = {}): Kit {
  const loaded = parseKit(V1_FRONTMATTER);
  if (loaded.errors.length > 0) throw new Error(`v1 snapshot kit is invalid: ${JSON.stringify(loaded.errors)}`);
  return { ...loaded.kit, ...patch };
}

const rotations = [0, 90, 180, 270] as const;
const variants: [string, (r: 0 | 90 | 180 | 270) => PageSpec][] = [
  ['plain', (rotate) => ({ size: A4, rotate })],
  ['cropbox-offset', (rotate) => ({ size: LETTER, cropBox: [50, 70, 480, 640], rotate })],
  ['mediabox-offset', (rotate) => ({ size: A4, mediaBox: [30, 40, 500, 700], rotate })],
  ['leaked-ctm', (rotate) => ({ size: A4, rotate, leakCtm: true })],
];

const png = makePng(40, 20);

interface Scenario {
  name: string;
  input: () => Promise<Uint8Array> | Uint8Array;
  kit: Kit;
  assets?: StampAssets;
}

export function scenarios(): Scenario[] {
  const list: Scenario[] = [];
  list.push({ name: 'chromium-outline', input: () => fixtureBytes('chromium-outline.pdf'), kit: v1Kit() });
  list.push({ name: 'builtin-export-no-first-page', input: () => fixtureBytes('builtin-export.pdf'), kit: v1Kit({ 'first-page-header': false, 'first-page-footer': false }) });
  for (const [name, make] of variants) {
    for (const rotate of rotations) {
      list.push({ name: `${name}-rotate-${rotate}`, input: () => makePdf([make(rotate)]), kit: v1Kit() });
    }
  }
  list.push({
    name: 'mixed-sizes',
    input: () =>
      makePdf([
        { size: A4 },
        { size: LETTER, rotate: 90 },
        { size: A5, cropBox: [20, 20, 300, 500], rotate: 270 },
        { size: A4, rotate: 180 },
      ]),
    kit: v1Kit(),
  });
  list.push({
    name: 'custom-bands',
    input: () => makePdf([{ size: A4, rotate: 90, cropBox: [10, 10, 500, 700] }]),
    kit: v1Kit({ 'band-top-mm': 20, 'band-bottom-mm': 15, 'band-left-mm': 25, 'band-right-mm': 10 }),
  });
  for (const font of ['times', 'courier'] as const) {
    list.push({ name: `font-${font}`, input: () => makePdf([{ size: A4 }, { size: A4 }]), kit: v1Kit({ font, 'header-size': 11, 'footer-size': 10 }) });
  }
  for (const position of ['header-left', 'header-right', 'footer-left', 'footer-right'] as const) {
    for (const rotate of [0, 90] as const) {
      list.push({
        name: `logo-${position}-rotate-${rotate}`,
        input: () => makePdf([{ size: A4, rotate }, { size: LETTER, cropBox: [50, 70, 480, 640], rotate }]),
        kit: v1Kit({ 'logo-position': position, logo: 'assets/logo.png' }),
        assets: { logo: png, logoType: 'png' },
      });
    }
  }
  return list;
}

/** `a` applied after `b`, both as PDF matrices [a b c d e f] (the pdf.js `Util.transform` convention). */
function multiply(a: number[], b: number[]): number[] {
  const [a0, a1, a2, a3, a4, a5] = a as [number, number, number, number, number, number];
  const [b0, b1, b2, b3, b4, b5] = b as [number, number, number, number, number, number];
  return [
    a0 * b0 + a2 * b1,
    a1 * b0 + a3 * b1,
    a0 * b2 + a2 * b3,
    a1 * b2 + a3 * b3,
    a0 * b4 + a2 * b5 + a4,
    a1 * b4 + a3 * b5 + a5,
  ];
}

/** Image placements of every page, from the pdf.js operator list. */
export async function extractImageBoxes(bytes: Uint8Array): Promise<ImageBox[][]> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 }).promise;
  const out: ImageBox[][] = [];
  const { OPS } = pdfjs;
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const list = await page.getOperatorList();
    const images: ImageBox[] = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack: number[][] = [];
    for (let k = 0; k < list.fnArray.length; k++) {
      const fn = list.fnArray[k];
      const args = list.argsArray[k] as unknown[];
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() ?? ctm;
      else if (fn === OPS.transform) ctm = multiply(ctm, args as number[]);
      else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject) {
        const m = multiply(viewport.transform, ctm);
        const corners = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => ({
          x: m[0]! * u! + m[2]! * v! + m[4]!,
          y: m[1]! * u! + m[3]! * v! + m[5]!,
        }));
        const xs = corners.map((c) => c.x);
        const ys = corners.map((c) => c.y);
        images.push({
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs),
          height: Math.max(...ys) - Math.min(...ys),
          angle: (Math.atan2(-m[1]!, m[0]!) * 180) / Math.PI,
        });
      }
    }
    out.push(images);
    page.cleanup();
  }
  await pdf.destroy();
  return out;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Stamp every scenario and record text and image positions (rounded to 0.001 pt). */
export async function collectSnapshot(): Promise<Snapshot> {
  const snapshot: Snapshot = {};
  for (const scenario of scenarios()) {
    const stamped = await stampPdf(await scenario.input(), scenario.kit, scenario.assets ?? {}, ctx);
    const texts = await extractText(stamped.bytes);
    const images = await extractImageBoxes(stamped.bytes);
    snapshot[scenario.name] = texts.map((page, i) => ({
      width: r3(page.width),
      height: r3(page.height),
      text: page.items.map((t) => ({ str: t.str, x: r3(t.x), y: r3(t.y), width: r3(t.width) })),
      images: (images[i] ?? []).map((b) => ({ x: r3(b.x), y: r3(b.y), width: r3(b.width), height: r3(b.height) })),
    }));
  }
  return snapshot;
}
