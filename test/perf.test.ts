// Performance tests (task 8.17, TRD §5.7, PRD D21): they run in `npm test` on every CI run.
//
// Fixtures are generated in memory (45 lines and one link per page, /XYZ destinations, an outline
// entry for every tenth page). Each case runs once untimed, then TIMED_RUNS times; the median is
// checked against the budget and the timings are printed with a `[perf]` prefix.
//
// The budgets are several times the median measured on a developer machine (Node 22), and never
// above the budget of TRD §5.7: about 5x for the overlap check, 13x for 20 pages and 9x for 200
// pages. The two slowest cases (incremental save, protected PDF) sit at the TRD budget, about 3x
// their median (about 4x for RC4-128). That is loose enough for a slow CI runner and tight enough
// that a real regression (a walk that grows with pages x objects, a per-page re-parse) still fails.
import { PDFDocument } from '@cantoo/pdf-lib';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  detectSignatures,
  findBandOverlaps,
  inspectEncryption,
  outputProtectionFor,
  protectPdf,
  stampPdf,
  unlockPdf,
  type Kit,
  type StampAssets,
  type StampContext,
} from '../src/core';
import { inspect } from './helpers/inspect';
import { formXObjects, makeTemplate } from './helpers/letterhead-fixtures';
import { extractText, extractTextBoxes } from './helpers/pdfjs';
import {
  PERF_USER_PASSWORD,
  makePerfPdf,
  makeProtectedPerfPdf,
  makeSignedPerfPdf,
  TIMED_RUNS,
  perfLine,
  timeCase,
  type DestinationKind,
  type PerfAlgorithm,
} from './helpers/perf-fixtures';
import { makePng } from './helpers/png';

const ctx: StampContext = { title: 'Perf Title', date: '2026-12-05', file: 'perf', properties: {} };
const hasPrefix = (output: Uint8Array, input: Uint8Array) =>
  output.length > input.length && input.every((byte, i) => output[i] === byte);
const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });

/** Budgets in milliseconds. See the header: several times the developer-machine median. */
const BUDGET = {
  stamp20: 1_000,
  stamp200: 8_000,
  overlap200: 5_000,
  signed200: 15_000,
  protected200: 15_000,
} as const;

/** Every feature on: bands, logo, page numbers, image watermark, shrink, mirroring, a letterhead (a first-page and a later template, under the content), cover page. */
const FULL_KIT = kitWith({
  'header-left': 'Draft header',
  'header-center': '{title}',
  'header-right': '{date}',
  'footer-left': '{file}',
  'footer-center': 'Page {page} of {pages}',
  'footer-right': 'Confidential',
  logo: 'assets/logo.png',
  'logo-position': 'header-left',
  watermark: true,
  'watermark-image': 'assets/watermark.png',
  'watermark-image-width-pct': 50,
  'shrink-content': true,
  'mirror-even-pages': true,
  letterhead: 'assets/letterhead.pdf',
  'letterhead-first': 'assets/letterhead-first.pdf',
  // The cover page (task 9.3): one more page in front, with the logo, a title, a subtitle and a date.
  cover: true,
  'cover-title': '{title}',
  'cover-subtitle': 'Prepared for Client A',
  'cover-date': '{date}',
});
const ASSETS: StampAssets = {
  logo: makePng(120, 40),
  logoType: 'png',
  watermarkImage: makePng(200, 100),
  watermarkImageType: 'png',
};
// Templates of a realistic size (a logo-sized header and a page of small print), built once.
beforeAll(async () => {
  ASSETS.letterhead = await makeTemplate({ label: 'LATER', lines: 40 });
  ASSETS.letterheadFirst = await makeTemplate({ label: 'FIRST', lines: 40 });
});

describe('performance (TRD §5.7)', () => {
  for (const [pages, budget] of [
    [20, BUDGET.stamp20],
    [200, BUDGET.stamp200],
  ] as const) {
    it(`stamps a ${pages}-page PDF with shrink, image watermark, mirroring, logo and bands within ${budget} ms`, { timeout: 120_000 }, async () => {
      const input = await makePerfPdf(pages);
      const small = pages === 20 ? input : await makePerfPdf(20);
      const { timing, result } = await timeCase(
        () => stampPdf(input, FULL_KIT, ASSETS, ctx),
        TIMED_RUNS,
        () => stampPdf(small, FULL_KIT, ASSETS, ctx),
      );
      console.log(perfLine(`stamp ${pages} pages (shrink, image watermark, mirror, logo, bands)`, timing, budget, `input ${input.length} bytes`));
      expect(timing.median).toBeLessThan(budget);

      // Outside the timed part: the stamp landed on the first and the last page, with no warning.
      expect(result.warnings).toEqual([]);
      const doc = await PDFDocument.load(result.bytes, { updateMetadata: false, throwOnInvalidObject: true });
      expect(doc.getPageCount()).toBe(pages + 1); // the cover goes in front
      const stamped = await extractText(result.bytes);
      expect(stamped).toHaveLength(pages + 1);
      expect(stamped[0]!.text).toContain('Perf Title'); // the cover
      expect(stamped[0]!.text).not.toContain('Draft header');
      expect(stamped[0]!.text).not.toContain('LH-'); // the cover never gets a letterhead
      expect(stamped[1]!.text).toContain('Draft header');
      expect(stamped[pages]!.text).toContain(`Page ${pages} of ${pages}`);
      // The letterhead: the PDF's own page 1 (output page 2) has the first-page template, every later
      // page the later one, and the output holds one form per template however many pages there are.
      expect(stamped[1]!.text).toContain('LH-FIRST-TOP');
      expect(stamped[1]!.text).not.toContain('LH-LATER-TOP');
      expect(stamped[pages]!.text).toContain('LH-LATER-TOP');
      expect(await formXObjects(result.bytes)).toHaveLength(2);
    });
  }

  it(`runs the overlap check on 200 pages within ${BUDGET.overlap200} ms`, { timeout: 120_000 }, async () => {
    const input = await makePerfPdf(200);
    const { timing, result } = await timeCase(async () => {
      const boxes = await extractTextBoxes(input, 200);
      const warnings = findBandOverlaps(FULL_KIT, boxes);
      return { pages: boxes.length, warnings };
    });
    console.log(perfLine('overlap check 200 pages (pdf.js extraction + band check, shrink, mirror)', timing, BUDGET.overlap200));
    expect(timing.median).toBeLessThan(BUDGET.overlap200);
    expect(result.pages).toBe(200);
  });

  // The incremental save tracks changes per object, which grows faster than linearly with the
  // object count. /XYZ destinations (the common form) make every link and outline entry an array
  // that holds a page reference, so this case uses them; /Fit alone hides most of that cost.
  describe.each<{ destinations: DestinationKind }>([
    { destinations: 'XYZ' },
    { destinations: 'Fit' },
  ])('a signed 200-page PDF with /$destinations destinations (incremental save)', ({ destinations }) => {
    it(`is stamped incrementally with every feature on within ${BUDGET.signed200} ms`, { timeout: 180_000 }, async () => {
      const input = await makeSignedPerfPdf(200, { destinations, useObjectStreams: false });
      // Warm-up on a small file: a warm-up on the full file would cost as much as a timed run.
      const small = await makeSignedPerfPdf(20, { destinations, useObjectStreams: false });
      const { timing, result: out } = await timeCase(
        () => stampPdf(input, FULL_KIT, ASSETS, ctx),
        TIMED_RUNS,
        () => stampPdf(small, FULL_KIT, ASSETS, ctx),
      );
      console.log(
        perfLine(`signed 200 pages /${destinations} incremental stamp`, timing, BUDGET.signed200,
          `input ${input.length} bytes, increment ${out.bytes.length - input.length} bytes`),
      );
      expect(timing.median).toBeLessThan(BUDGET.signed200);

      // Coverage kept from the earlier signed 200-page test: the signed revision stays an exact
      // prefix, the file loads strictly, and the outline, links and Info survive.
      expect(hasPrefix(out.bytes, input)).toBe(true);
      const strict = await PDFDocument.load(out.bytes, { updateMetadata: false, throwOnInvalidObject: true });
      expect(strict.getPageCount()).toBe(201); // 200 pages and the cover
      expect(detectSignatures(strict).count).toBe(1);
      const a = await inspect(input);
      const b = await inspect(out.bytes);
      // Same page objects, one page further back.
      expect(b.outline).toEqual(a.outline.map((o) => ({ ...o, pageIndex: o.pageIndex! + 1 })));
      expect(b.internalLinks).toEqual(
        a.internalLinks.map((l) => ({ pageIndex: l.pageIndex + 1, targetPage: l.targetPage! + 1 })),
      );
      expect(b.info).toEqual(a.info);
      const [cover, first] = await extractText(out.bytes);
      expect(cover!.text).toContain('Perf Title');
      expect(first!.text).toContain('Draft header');
    });
  });

  describe.each<PerfAlgorithm>(['AES-256', 'RC4-128'])('a protected 200-page PDF (%s)', (algorithm) => {
    it(`unlocks, stamps and protects within ${BUDGET.protected200} ms`, { timeout: 180_000 }, async () => {
      const input = await makeProtectedPerfPdf(200, algorithm);
      // The same steps as the stamp dialog: read the encryption, unlock, stamp the unlocked bytes
      // as a whole-file rewrite, protect the result with the source's own permissions.
      const unlockStampProtect = async (bytes: Uint8Array) => {
        const info = await inspectEncryption(bytes);
        if (!info) throw new Error('the fixture is not encrypted');
        const unlocked = await unlockPdf(bytes, PERF_USER_PASSWORD);
        if (!unlocked.ok || unlocked.passwordKind === 'none') throw new Error('unlock failed');
        const plan = outputProtectionFor(info, PERF_USER_PASSWORD, unlocked.passwordKind);
        if (!plan.ok) throw new Error(`no protection plan: ${plan.reason}`);
        const stamped = await stampPdf(unlocked.bytes, FULL_KIT, ASSETS, ctx, { incremental: false });
        return protectPdf(stamped.bytes, plan.protection);
      };
      const small = await makeProtectedPerfPdf(20, algorithm);
      const { timing, result } = await timeCase(() => unlockStampProtect(input), TIMED_RUNS, () => unlockStampProtect(small));
      console.log(perfLine(`protected 200 pages ${algorithm}: unlock, stamp, protect`, timing, BUDGET.protected200, `input ${input.length} bytes, output ${result.length} bytes`));
      expect(timing.median).toBeLessThan(BUDGET.protected200);

      // The output opens with the same password and carries the stamp on every page.
      const reopened = await unlockPdf(result, PERF_USER_PASSWORD);
      expect(reopened.ok).toBe(true);
      if (!reopened.ok) return;
      // A plain file also unlocks ok (with passwordKind 'none'), so check that the output asks for a password.
      expect(reopened.passwordKind).toBe('user');
      expect((await inspectEncryption(result))?.needsPassword).toBe(true);
      const pages = await extractText(reopened.bytes);
      expect(pages).toHaveLength(201);
      expect(pages[0]!.text).toContain('Perf Title');
      expect(pages[1]!.text).toContain('Draft header');
      expect(pages[200]!.text).toContain('Page 200 of 200');
    });
  });
});
