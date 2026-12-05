// Pure page-index logic of the preview pager (task 9.5).
import { describe, expect, it } from 'vitest';
import { clampPage, pagerState, previewPageForInputPage, splitPageListMessage, stepPage } from '../src/core';
import { formatPageList } from '../src/core/page-plan';

describe('clampPage', () => {
  it('keeps the page inside 1..total', () => {
    expect(clampPage(0, 5)).toBe(1);
    expect(clampPage(-3, 5)).toBe(1);
    expect(clampPage(3, 5)).toBe(3);
    expect(clampPage(9, 5)).toBe(5);
  });

  it('copes with an empty or odd total and a non-finite page', () => {
    expect(clampPage(4, 0)).toBe(1);
    expect(clampPage(Number.NaN, 5)).toBe(1);
    expect(clampPage(2.7, 5)).toBe(2);
  });
});

describe('pagerState', () => {
  it('writes the label and the button states', () => {
    expect(pagerState(2, 41)).toEqual({
      page: 2,
      total: 41,
      label: 'Page 2 of 41',
      canPrevious: true,
      canNext: true,
    });
  });

  it('disables previous on the first page and next on the last', () => {
    expect(pagerState(1, 3)).toMatchObject({ canPrevious: false, canNext: true });
    expect(pagerState(3, 3)).toMatchObject({ canPrevious: true, canNext: false });
  });

  it('a one-page document has both buttons disabled', () => {
    expect(pagerState(1, 1)).toMatchObject({ label: 'Page 1 of 1', canPrevious: false, canNext: false });
  });

  it('clamps a page that no longer exists (a result with fewer pages)', () => {
    expect(pagerState(10, 4)).toMatchObject({ page: 4, label: 'Page 4 of 4' });
  });
});

describe('stepPage', () => {
  it('moves one page and stops at both ends', () => {
    expect(stepPage(2, 5, 1)).toBe(3);
    expect(stepPage(2, 5, -1)).toBe(1);
    expect(stepPage(1, 5, -1)).toBe(1);
    expect(stepPage(5, 5, 1)).toBe(5);
  });

  it('reaches every page of a document by stepping', () => {
    const seen = [1];
    for (let page = 1; seen.length < 20; ) {
      page = stepPage(page, 20, 1);
      seen.push(page);
    }
    expect(seen).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });
});

describe('previewPageForInputPage', () => {
  it('is the same page number without a cover page', () => {
    expect(previewPageForInputPage(9, 0, 12)).toBe(9);
  });

  it('moves one page on when a cover page was added', () => {
    expect(previewPageForInputPage(1, 1, 13)).toBe(2);
    expect(previewPageForInputPage(12, 1, 13)).toBe(13);
  });

  it('never leaves the preview', () => {
    expect(previewPageForInputPage(99, 0, 12)).toBe(12);
    expect(previewPageForInputPage(0, 0, 12)).toBe(1);
    expect(previewPageForInputPage(12, 1, 12)).toBe(12);
  });

  it('does not depend on how many pages the input has, and ignores a negative or odd cover count', () => {
    expect(previewPageForInputPage(3, -1, 5)).toBe(3);
    expect(previewPageForInputPage(3, Number.NaN, 5)).toBe(3);
  });
});

describe('splitPageListMessage', () => {
  const join = (m: NonNullable<ReturnType<typeof splitPageListMessage>>) =>
    m.prefix + m.parts.map((p) => p.text).join('') + m.suffix;

  it('splits ranges and single pages into clickable numbers', () => {
    const message = 'Existing text overlaps the header band on pages 1–3, 9.';
    const split = splitPageListMessage(message, [1, 2, 3, 9]);
    expect(split).not.toBeNull();
    expect(split!.prefix).toBe('Existing text overlaps the header band on pages ');
    expect(split!.parts).toEqual([
      { text: '1', page: 1 },
      { text: '–' },
      { text: '3', page: 3 },
      { text: ', ' },
      { text: '9', page: 9 },
    ]);
    expect(split!.suffix).toBe('.');
    expect(join(split!)).toBe(message);
  });

  it('handles a single page', () => {
    const message = 'Existing text overlaps the footer band on page 12.';
    const split = splitPageListMessage(message, [12]);
    expect(split!.prefix).toBe('Existing text overlaps the footer band on page ');
    expect(split!.parts).toEqual([{ text: '12', page: 12 }]);
    expect(join(split!)).toBe(message);
  });

  it('round-trips the real page-list format for assorted lists', () => {
    for (const pages of [[1], [1, 2], [1, 3], [4, 5, 6, 8, 10, 11], [20, 2, 3, 3]]) {
      const message = `Existing text overlaps the header band on ${formatPageList(pages)}.`;
      const split = splitPageListMessage(message, pages);
      expect(join(split!)).toBe(message);
      const clickable = split!.parts.filter((p) => p.page !== undefined).map((p) => p.page);
      expect(clickable.every((n) => pages.includes(n!))).toBe(true);
    }
  });

  it('returns null when the message does not contain the list, or there are no pages', () => {
    expect(splitPageListMessage('Something else happened.', [1, 2])).toBeNull();
    expect(splitPageListMessage('Existing text overlaps the header band on pages 1–3, 9.', [])).toBeNull();
  });
});
