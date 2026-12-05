// Regression guarantee (TRD §5.4): a schema 1 kit stamped by 0.2.0 puts every header, footer,
// logo and watermark item where 0.1.2 did. The stored snapshot was generated from the 0.1.2
// stamping code (task 8.4, before the page-plan refactor). Regenerate it only on purpose:
//   UPDATE_STAMP_SNAPSHOT=1 npm test -- stamp-snapshot
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SNAPSHOT_PATH, collectSnapshot, type Snapshot } from './helpers/snapshot';

const TOLERANCE = 0.5; // points

describe('0.1.2 stamping snapshot', () => {
  if (process.env.UPDATE_STAMP_SNAPSHOT) {
    it('writes the snapshot', async () => {
      writeFileSync(SNAPSHOT_PATH, `${JSON.stringify(await collectSnapshot(), null, 1)}\n`, 'utf8');
    });
    return;
  }

  it('has a stored snapshot', () => {
    expect(existsSync(SNAPSHOT_PATH)).toBe(true);
  });

  it('matches the 0.1.2 text and image positions within 0.5 pt for a schema 1 kit', async () => {
    const stored = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8')) as Snapshot;
    const actual = await collectSnapshot();
    expect(Object.keys(actual).sort()).toEqual(Object.keys(stored).sort());
    expect(Object.keys(stored).length).toBeGreaterThanOrEqual(30);

    const near = (what: string, a: number, b: number) =>
      expect(Math.abs(a - b), `${what}: ${a} vs ${b}`).toBeLessThanOrEqual(TOLERANCE);

    for (const [name, pages] of Object.entries(stored)) {
      const got = actual[name]!;
      expect(got.length, `${name}: page count`).toBe(pages.length);
      pages.forEach((page, p) => {
        const here = `${name} page ${p + 1}`;
        const now = got[p]!;
        near(`${here} width`, now.width, page.width);
        near(`${here} height`, now.height, page.height);
        expect(now.text.map((t) => t.str), `${here}: text items`).toEqual(page.text.map((t) => t.str));
        page.text.forEach((t, i) => {
          near(`${here} "${t.str}" x`, now.text[i]!.x, t.x);
          near(`${here} "${t.str}" y`, now.text[i]!.y, t.y);
          near(`${here} "${t.str}" width`, now.text[i]!.width, t.width);
        });
        expect(now.images.length, `${here}: image count`).toBe(page.images.length);
        page.images.forEach((b, i) => {
          for (const key of ['x', 'y', 'width', 'height'] as const) near(`${here} image ${key}`, now.images[i]![key], b[key]);
        });
      });
    }
  });
});
