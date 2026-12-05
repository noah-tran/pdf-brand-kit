// What the kit editor shows next to a letterhead picker (task 9.2). The texts come from APP-FLOW §2.6.
import { describe, expect, it } from 'vitest';
import {
  formatLetterheadInfo,
  formatPageSize,
  inspectLetterhead,
  letterheadFieldState,
  type LetterheadFieldInput,
  type LetterheadInfo,
} from '../src/core';
import { A4, A4_LANDSCAPE, LETTER, makeEncryptedPdf } from './helpers/fixtures';
import { makeTemplate } from './helpers/letterhead-fixtures';

const MM = 72 / 25.4;
const ok = (pageCount: number, w: number, h: number): LetterheadInfo => ({ pageCount, width: w, height: h, error: null });
const input = (patch: Partial<LetterheadFieldInput>): LetterheadFieldInput => ({
  slot: 'letterhead',
  path: 'assets/letterhead.pdf',
  firstPageOn: true,
  laterSet: true,
  fileFound: true,
  info: ok(1, A4[0], A4[1]),
  ...patch,
});

describe('formatPageSize', () => {
  it('names the common paper sizes and gives the size in mm', () => {
    expect(formatPageSize(A4[0], A4[1])).toBe('A4 portrait (210 × 297 mm)');
    expect(formatPageSize(A4_LANDSCAPE[0], A4_LANDSCAPE[1])).toBe('A4 landscape (297 × 210 mm)');
    expect(formatPageSize(LETTER[0], LETTER[1])).toBe('Letter portrait (216 × 279 mm)');
    expect(formatPageSize(297 * MM, 420 * MM)).toBe('A3 portrait (297 × 420 mm)');
    expect(formatPageSize(148 * MM, 210 * MM)).toBe('A5 portrait (148 × 210 mm)');
  });

  it('gives only the size in mm for any other page', () => {
    expect(formatPageSize(180 * MM, 90 * MM)).toBe('180 × 90 mm');
    expect(formatPageSize(212 * MM, 297 * MM)).toBe('212 × 297 mm'); // 2 mm off A4: not A4
  });

  it('names a page within 1 mm of a paper size', () => {
    expect(formatPageSize(210.8 * MM, 296.4 * MM)).toMatch(/^A4 portrait/);
  });
});

describe('formatLetterheadInfo', () => {
  it('shows the size and the page count', () => {
    expect(formatLetterheadInfo(ok(1, A4[0], A4[1]))).toBe('A4 portrait (210 × 297 mm), 1 page');
  });

  it('says that only the first page is used when the file has more', () => {
    expect(formatLetterheadInfo(ok(3, LETTER[0], LETTER[1]))).toBe(
      'Letter portrait (216 × 279 mm), 3 pages. Only the first page is used.',
    );
  });
});

describe('letterheadFieldState', () => {
  it('shows "No letterhead" for an empty picker, whatever the toggle says', () => {
    expect(letterheadFieldState(input({ path: '', info: null }))).toEqual({ kind: 'empty', text: 'No letterhead' });
    expect(letterheadFieldState(input({ path: '', info: null, firstPageOn: false, laterSet: false })).text).toBe('No letterhead');
  });

  it('says what an empty first-page picker means: the letterhead on page 1, nothing, or page 1 without one', () => {
    const empty = (patch: Partial<LetterheadFieldInput>) =>
      letterheadFieldState(input({ slot: 'letterhead-first', path: '', info: null, ...patch }));
    // On, with a letterhead set: page 1 takes it.
    expect(empty({})).toEqual({ kind: 'empty', text: 'No first-page letterhead: the letterhead is used on page 1.' });
    // On, with no letterhead at all.
    expect(empty({ laterSet: false })).toEqual({ kind: 'empty', text: 'No first-page letterhead' });
    // Off: page 1 has no letterhead, set or not.
    const off = 'No first-page letterhead. Page 1 has no letterhead ("Letterhead on the first page" is off).';
    expect(empty({ firstPageOn: false })).toEqual({ kind: 'empty', text: off });
    expect(empty({ firstPageOn: false, laterSet: false }).text).toBe(off);
  });

  it('shows "Reading the letterhead…" until the file has been read', () => {
    expect(letterheadFieldState(input({ info: 'reading' }))).toEqual({ kind: 'reading', text: 'Reading the letterhead…' });
    expect(letterheadFieldState(input({ info: null })).kind).toBe('reading');
    expect(letterheadFieldState(input({ slot: 'letterhead-first', info: 'reading' })).text).toBe('Reading the first-page letterhead…');
  });

  it('shows the size and the page count of a readable file', () => {
    expect(letterheadFieldState(input({}))).toEqual({ kind: 'ok', text: 'A4 portrait (210 × 297 mm), 1 page' });
  });

  it('reports a missing file as an error', () => {
    expect(letterheadFieldState(input({ fileFound: false, info: null }))).toEqual({
      kind: 'error',
      text: 'Letterhead file not found in the kit folder.',
    });
    expect(letterheadFieldState(input({ slot: 'letterhead-first', fileFound: false, info: null })).text).toBe(
      'First-page letterhead file not found in the kit folder.',
    );
  });

  it('gives the reason of each error from the core, with the hint for a protected file', () => {
    const state = (error: LetterheadInfo['error'], pageCount = 1) =>
      letterheadFieldState(input({ info: { pageCount, width: 0, height: 0, error } }));
    expect(state('encrypted')).toEqual({
      kind: 'error',
      text: 'This file cannot be used: it is password-protected. Save an unprotected copy of the letterhead first.',
    });
    expect(state('empty')).toEqual({ kind: 'error', text: 'This file cannot be used: its first page is empty.' });
    expect(state('empty', 0)).toEqual({ kind: 'error', text: 'This file cannot be used: it has no pages.' });
    expect(state('unreadable')).toEqual({ kind: 'error', text: 'This file cannot be used: it could not be read as a PDF.' });
  });

  it('works on what inspectLetterhead reports for real files', async () => {
    const real = async (bytes: Uint8Array) => letterheadFieldState(input({ info: await inspectLetterhead(bytes) }));
    expect(await real(await makeTemplate())).toEqual({ kind: 'ok', text: 'A4 portrait (210 × 297 mm), 1 page' });
    expect((await real(await makeTemplate({ pages: 2, size: LETTER }))).text).toBe(
      'Letter portrait (216 × 279 mm), 2 pages. Only the first page is used.',
    );
    expect((await real(await makeEncryptedPdf())).text).toMatch(/password-protected\. Save an unprotected copy/);
    expect((await real(await makeTemplate({ blank: true }))).text).toMatch(/first page is empty/);
    expect((await real(new TextEncoder().encode('not a pdf'))).text).toMatch(/could not be read as a PDF/);
  });
});
