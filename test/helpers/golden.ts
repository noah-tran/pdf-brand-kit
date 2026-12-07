// Golden output per release (ADR-0009, enforcement test 3): the text and image positions of fixture PDFs stamped with
// the corpus kit of one release. `test/fixtures/compat/<version>/golden.json` is recorded from that release's own
// stamping code by `npm run gen:compat -- <tag>` (scripts/gen-compat-corpus.mjs, which runs test/gen-compat-golden.test.ts
// for the golden part) and is never regenerated afterwards; the current code must match it within 0.5 pt.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Kit, StampAssets, StampContext } from '../../src/core';
import { COMPAT_DIR } from './compat';
import { A4, A5, LETTER, makePdf, type PageSpec } from './fixtures';
import { extractText } from './pdfjs';
import { extractImageBoxes, type Snapshot } from './snapshot';

/** The two functions of a plugin version that the golden output exercises. */
export interface GoldenEngine {
  parseKit(frontmatter: Record<string, unknown>): { kit: Kit; errors: unknown[] };
  stampPdf(input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext): Promise<{ bytes: Uint8Array }>;
}

const ctx: StampContext = {
  title: 'Golden Title',
  date: '2026-12-04',
  file: 'fixture',
  properties: { client: 'Client A' },
};

const fixtureBytes = (name: string) =>
  new Uint8Array(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url))));

/** The fixture PDFs every release's corpus kit is stamped onto. */
const inputs: [string, () => Promise<Uint8Array> | Uint8Array][] = [
  ['chromium-outline', () => fixtureBytes('chromium-outline.pdf')],
  ['builtin-export', () => fixtureBytes('builtin-export.pdf')],
  ['three-pages-a4', () => makePdf([{ size: A4 }, { size: A4 }, { size: A4 }])],
  ['mixed-sizes', () => makePdf([{ size: A4 }, { size: LETTER, rotate: 90 }, { size: A5, cropBox: [20, 20, 300, 500], rotate: 270 }, { size: A4, rotate: 180 }] as PageSpec[])],
];

/** The files of a corpus folder that the kit refers to, as the stamp service reads them. */
function corpusAssets(version: string, baseDir: string): StampAssets {
  const read = (rel: string): Uint8Array | undefined => {
    const path = join(baseDir, version, rel);
    return existsSync(path) ? new Uint8Array(readFileSync(path)) : undefined;
  };
  const assets: StampAssets = {};
  const logo = read('assets/logo.png');
  if (logo) Object.assign(assets, { logo, logoType: 'png' });
  const mark = read('assets/watermark.png');
  if (mark) Object.assign(assets, { watermarkImage: mark, watermarkImageType: 'png' });
  const letterhead = read('assets/letterhead.pdf');
  if (letterhead) assets.letterhead = letterhead;
  const first = read('assets/letterhead-first.pdf');
  if (first) assets.letterheadFirst = first;
  return assets;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** Stamps every fixture PDF with the kit of `test/fixtures/compat/<version>/kit.json` and records the positions (0.001 pt). */
export async function collectGolden(engine: GoldenEngine, version: string, baseDir: string = COMPAT_DIR): Promise<Snapshot> {
  const frontmatter = JSON.parse(readFileSync(join(baseDir, version, 'kit.json'), 'utf8')) as Record<string, unknown>;
  const { kit, errors } = engine.parseKit(frontmatter);
  if (errors.length > 0) throw new Error(`The ${version} corpus kit has errors: ${JSON.stringify(errors)}`);
  const assets = corpusAssets(version, baseDir);
  const snapshot: Snapshot = {};
  for (const [name, make] of inputs) {
    const stamped = await engine.stampPdf(await make(), kit, assets, ctx);
    const texts = await extractText(stamped.bytes);
    const images = await extractImageBoxes(stamped.bytes);
    snapshot[name] = texts.map((page, i) => ({
      width: r3(page.width),
      height: r3(page.height),
      text: page.items.map((t) => ({ str: t.str, x: r3(t.x), y: r3(t.y), width: r3(t.width) })),
      images: (images[i] ?? []).map((b) => ({ x: r3(b.x), y: r3(b.y), width: r3(b.width), height: r3(b.height) })),
    }));
  }
  return snapshot;
}
