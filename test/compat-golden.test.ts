// ADR-0009, enforcement test 3: golden output per release. The text and image positions of the fixture PDFs stamped
// with a release's corpus kit were recorded from that release's own stamping code by `npm run gen:compat -- <tag>`
// (scripts/gen-compat-corpus.mjs) into test/fixtures/compat/<version>/golden.json, which is never regenerated after the
// release. The current code puts every item at the same place within 0.5 pt, or the change
// needs a CHANGELOG `Fixed` entry that says what moves and a decision to refresh the golden file (ADR-0009, section 2).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseKit, stampPdf } from '../src/core';
import { COMPAT_DIR, corpusVersions } from './helpers/compat';
import { collectGolden } from './helpers/golden';
import type { Snapshot } from './helpers/snapshot';

const TOLERANCE = 0.5; // points

describe('golden output per release', () => {
  it('has a golden file for 0.1.0, 0.1.1, 0.1.2 and 0.2.0', () => {
    for (const v of ['0.1.0', '0.1.1', '0.1.2', '0.2.0']) {
      expect(existsSync(join(COMPAT_DIR, v, 'golden.json')), `${v}/golden.json`).toBe(true);
    }
  });

  describe.each(corpusVersions())('corpus kit of %s', (version) => {
    it('is stamped at the positions that release stamped it, within 0.5 pt', async () => {
      const stored = JSON.parse(readFileSync(join(COMPAT_DIR, version, 'golden.json'), 'utf8')) as Snapshot;
      const actual = await collectGolden({ parseKit, stampPdf }, version);
      expect(Object.keys(actual).sort()).toEqual(Object.keys(stored).sort());

      const near = (what: string, a: number, b: number) =>
        expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(TOLERANCE);

      for (const [name, pages] of Object.entries(stored)) {
        const got = actual[name] ?? [];
        expect(got.length, `${name}: page count`).toBe(pages.length);
        pages.forEach((page, p) => {
          const here = `${name} page ${p + 1}`;
          const now = got[p];
          if (!now) throw new Error(`${here}: missing`);
          near(`${here} width`, now.width, page.width);
          near(`${here} height`, now.height, page.height);
          expect(
            now.text.map((t) => t.str),
            `${here}: text items`,
          ).toEqual(page.text.map((t) => t.str));
          page.text.forEach((t, i) => {
            near(`${here} "${t.str}" x`, now.text[i]?.x ?? NaN, t.x);
            near(`${here} "${t.str}" y`, now.text[i]?.y ?? NaN, t.y);
            near(`${here} "${t.str}" width`, now.text[i]?.width ?? NaN, t.width);
          });
          expect(now.images.length, `${here}: image count`).toBe(page.images.length);
          page.images.forEach((b, i) => {
            for (const key of ['x', 'y', 'width', 'height'] as const) near(`${here} image ${key}`, now.images[i]?.[key] ?? NaN, b[key]);
          });
        });
      }
    });

    it('is a real recording: every fixture has stamped text, and the kit draws its images where it has some', () => {
      const stored = JSON.parse(readFileSync(join(COMPAT_DIR, version, 'golden.json'), 'utf8')) as Snapshot;
      expect(Object.keys(stored).length).toBeGreaterThanOrEqual(4);
      for (const [name, pages] of Object.entries(stored)) {
        expect(pages.length, name).toBeGreaterThan(0);
        expect(pages.some((p) => p.text.length > 0), `${name}: no text`).toBe(true);
      }
      expect(Object.values(stored).some((pages) => pages.some((p) => p.images.length > 0)), 'no image').toBe(true);
    });
  });
});
