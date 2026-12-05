// Overlap check on all pages (task 8.10): grouped warnings with compressed page lists, and the
// time-budget page loop (pure, with an injected clock).
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_KIT,
  OVERLAP_BUDGET_MS,
  findBandOverlaps,
  formatPageList,
  incompleteCheckMessage,
  kitDrawsBands,
  readPagesWithBudget,
  stampPdf,
  type Kit,
  type PageTextBoxes,
  type StampContext,
} from '../src/core';
import { MM } from '../src/core/layout';
import { A4, makeGeometryPdf, type GeometryPageSpec } from './helpers/fixtures';
import { extractTextBoxes } from './helpers/pdfjs';

const kitWith = (patch: Partial<Kit>): Kit => ({ ...DEFAULT_KIT, ...patch });
const [W, H] = A4;

describe('formatPageList', () => {
  it('compresses runs of three or more into a range', () => {
    expect(formatPageList([1, 2, 3, 9])).toBe('1–3, 9');
    expect(formatPageList([1, 2, 3, 4, 5, 6])).toBe('1–6');
    expect(formatPageList([2, 3, 4, 8, 9, 10, 11, 20])).toBe('2–4, 8–11, 20');
  });

  it('lists a pair of neighbours and single pages as they are', () => {
    expect(formatPageList([4, 5])).toBe('4, 5');
    expect(formatPageList([7])).toBe('7');
    expect(formatPageList([1, 3, 5])).toBe('1, 3, 5');
  });

  it('sorts, drops duplicates and handles an empty list', () => {
    expect(formatPageList([9, 3, 1, 2, 2])).toBe('1–3, 9');
    expect(formatPageList([])).toBe('');
  });
});

describe('findBandOverlaps: grouped per band', () => {
  const kit = kitWith({ 'band-top-mm': 10, 'band-bottom-mm': 9 });
  const headerTop = H - 10 * MM;
  const footerBottom = 9 * MM;
  const page = (pageNumber: number, y: number): PageTextBoxes => ({
    pageNumber,
    width: W,
    height: H,
    items: [{ x: 100, y, width: 100, height: 10 }],
  });

  it('gives one warning per band with the compressed page list', () => {
    const pages = Array.from({ length: 12 }, (_, i) =>
      page(i + 1, [1, 2, 3, 9].includes(i + 1) ? headerTop - 12 : 400),
    );
    const warnings = findBandOverlaps(kit, pages);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatchObject({ code: 'overlap', pages: [1, 2, 3, 9] });
    expect(warnings[0]!.page).toBeUndefined();
    expect(warnings[0]!.message).toBe(
      'Existing text overlaps the header band on pages 1–3, 9, so the stamp may collide with it.',
    );
  });

  it('lists the header band first, then the footer band, each with its own pages', () => {
    const pages = [page(1, footerBottom + 2), page(2, headerTop - 12), page(3, footerBottom + 2), page(4, 400)];
    const warnings = findBandOverlaps(kit, pages);
    expect(warnings.map((w) => w.pages)).toEqual([[2], [1, 3]]);
    expect(warnings[0]!.message).toMatch(/header band on page 2,/);
    expect(warnings[1]!.message).toMatch(/footer band on pages 1, 3,/);
  });

  it('reports nothing when no page overlaps', () => {
    expect(findBandOverlaps(kit, [page(1, 400), page(2, 500)])).toEqual([]);
  });

  it('uses the document page count for a check that stopped early', () => {
    // "Page {page} of {pages}" in the footer is blank-free on any page, so the band exists either way;
    // the plan must still be built with the real page count.
    const k = kitWith({ 'footer-left': '', 'footer-center': '', 'footer-right': 'Page {page} of {pages}' });
    const partial = [page(1, footerBottom), page(2, footerBottom)];
    expect(findBandOverlaps(k, partial, { totalPages: 300 })).toHaveLength(1);
    expect(findBandOverlaps(k, partial)).toHaveLength(1);
  });

  it('groups real extracted pages of a stamped PDF', async () => {
    const specs: GeometryPageSpec[] = Array.from({ length: 5 }, () => ({ size: A4 }));
    const ctx: StampContext = { title: 'T', date: '2026-12-05', file: 'f', properties: {} };
    const k = kitWith({ 'header-left': 'HL', 'header-right': '', 'footer-right': '' });
    const stamped = await stampPdf(await makeGeometryPdf(specs), k, {}, ctx);
    const warnings = findBandOverlaps(k, await extractTextBoxes(stamped.bytes, 50));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.message).toContain('header band on pages 1–5');
  });
});

describe('kitDrawsBands', () => {
  it('is true for the default kit and false for a kit with no text and no logo', () => {
    expect(kitDrawsBands(DEFAULT_KIT, 10)).toBe(true);
    const empty = kitWith({
      'header-left': '', 'header-center': '', 'header-right': '',
      'footer-left': '', 'footer-center': '', 'footer-right': '', logo: '',
    });
    expect(kitDrawsBands(empty, 10)).toBe(false);
  });

  it('sees a band that only shows after page 1', () => {
    const k = kitWith({
      'header-left': 'HL', 'header-center': '', 'header-right': '',
      'footer-left': '', 'footer-center': '', 'footer-right': '',
      'first-page-header': false,
    });
    expect(kitDrawsBands(k, 5)).toBe(true);
    expect(kitDrawsBands(k, 1)).toBe(false);
  });
});

describe('readPagesWithBudget (injected clock)', () => {
  /** A clock that moves only when a page is read: `cost` ms per page. */
  function fakeReader(cost: number | ((page: number) => number)) {
    let t = 1_000; // does not start at 0, so the helper must measure from its own start
    const read: number[] = [];
    return {
      now: () => t,
      read,
      readPage: async (pageNumber: number) => {
        read.push(pageNumber);
        t += typeof cost === 'number' ? cost : cost(pageNumber);
        return pageNumber;
      },
    };
  }

  it('reads every page when the budget is enough', async () => {
    const r = fakeReader(10);
    const out = await readPagesWithBudget({ total: 5, budgetMs: 10_000, now: r.now, readPage: r.readPage });
    expect(out).toEqual({ items: [1, 2, 3, 4, 5], checked: 5, total: 5, stoppedBy: 'complete' });
  });

  it('stops between pages when the budget is spent and reports checked and total', async () => {
    const r = fakeReader(3_000);
    const out = await readPagesWithBudget({ total: 20, budgetMs: 10_000, now: r.now, readPage: r.readPage });
    // t = 0, 3, 6, 9 s start a page; at 12 s the budget is over
    expect(r.read).toEqual([1, 2, 3, 4]);
    expect(out).toMatchObject({ checked: 4, total: 20, stoppedBy: 'time' });
    expect(out.items).toEqual([1, 2, 3, 4]);
  });

  it('never abandons a page that was started, even when it ends far past the budget', async () => {
    const r = fakeReader((page) => (page === 2 ? 60_000 : 1));
    const out = await readPagesWithBudget({ total: 6, budgetMs: 10_000, now: r.now, readPage: r.readPage });
    expect(out.items).toEqual([1, 2]);
    expect(out.stoppedBy).toBe('time');
  });

  it('always reads the first page, even with a budget of zero', async () => {
    const r = fakeReader(5);
    const out = await readPagesWithBudget({ total: 3, budgetMs: 0, now: r.now, readPage: r.readPage });
    expect(out).toMatchObject({ checked: 1, total: 3, stoppedBy: 'time' });
  });

  it('reports progress at the start and after every page', async () => {
    const r = fakeReader(1);
    const calls: [number, number][] = [];
    await readPagesWithBudget({
      total: 3,
      budgetMs: 10_000,
      now: r.now,
      readPage: r.readPage,
      onProgress: (checked, total) => calls.push([checked, total]),
    });
    expect(calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });

  it('stops when asked to (Skip check) and keeps the pages read so far', async () => {
    const r = fakeReader(1);
    let stop = false;
    const out = await readPagesWithBudget({
      total: 10,
      budgetMs: 10_000,
      now: r.now,
      readPage: async (page) => {
        if (page === 3) stop = true; // the user clicks while page 3 is being read
        return r.readPage(page);
      },
      shouldStop: () => stop,
    });
    expect(out).toMatchObject({ items: [1, 2, 3], checked: 3, total: 10, stoppedBy: 'skipped' });
  });

  it('reads nothing when asked to stop at once, and handles an empty document', async () => {
    const r = fakeReader(1);
    const skipped = await readPagesWithBudget({
      total: 4, budgetMs: 10_000, now: r.now, readPage: r.readPage, shouldStop: () => true,
    });
    expect(skipped).toMatchObject({ checked: 0, total: 4, stoppedBy: 'skipped' });
    const empty = await readPagesWithBudget({ total: 0, budgetMs: 10_000, now: r.now, readPage: r.readPage });
    expect(empty).toEqual({ items: [], checked: 0, total: 0, stoppedBy: 'complete' });
  });

  it('uses a 10 second budget by default (D20)', () => {
    expect(OVERLAP_BUDGET_MS).toBe(10_000);
  });
});

describe('incompleteCheckMessage', () => {
  it('is silent for a complete check', () => {
    expect(incompleteCheckMessage({ checked: 40, total: 40, stoppedBy: 'complete' })).toBeNull();
  });

  it('names the pages checked when the time limit stopped it', () => {
    const message = incompleteCheckMessage({ checked: 85, total: 300, stoppedBy: 'time' });
    expect(message).toContain('Checked 85 of 300 pages (time limit)');
  });

  it('says so when the user skipped the check', () => {
    expect(incompleteCheckMessage({ checked: 12, total: 40, stoppedBy: 'skipped' })).toBe(
      'Overlap check skipped after 12 of 40 pages.',
    );
    expect(incompleteCheckMessage({ checked: 0, total: 40, stoppedBy: 'skipped' })).toBe('Overlap check skipped.');
  });
});
