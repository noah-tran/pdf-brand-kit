// Device limits of phones and tablets (task 12.2, TRD §6.2, APP-FLOW §2.7). The numbers are provisional until
// task 12.1, so every expectation here is built from the exported constants, never from a literal limit.
import { describe, expect, it } from 'vitest';
import {
  MOBILE_CHECK_MAX_BYTES,
  MOBILE_MAX_BYTES,
  MOBILE_MAX_PAGES,
  PDFJS_UNAVAILABLE_NOTE,
  checksSkippedNote,
  mobileRefusal,
  mobileRefusalMessage,
  mobileRunsChecks,
} from '../src/core';
import type { MobileRefusal } from '../src/core';

const MB = 1024 * 1024;

describe('the numbers follow the rules of TRD §6.2', () => {
  it('MOBILE_MAX_BYTES is never below 10 MB', () => {
    expect(MOBILE_MAX_BYTES).toBeGreaterThanOrEqual(10 * MB);
  });

  it('MOBILE_CHECK_MAX_BYTES is at most MOBILE_MAX_BYTES and at most 10 MB', () => {
    expect(MOBILE_CHECK_MAX_BYTES).toBeLessThanOrEqual(MOBILE_MAX_BYTES);
    expect(MOBILE_CHECK_MAX_BYTES).toBeLessThanOrEqual(10 * MB);
  });

  it('every number is a positive whole number', () => {
    for (const n of [MOBILE_MAX_BYTES, MOBILE_MAX_PAGES, MOBILE_CHECK_MAX_BYTES]) {
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThan(0);
    }
  });

  it('the size limits are whole megabytes, so the messages show them as they are', () => {
    expect(MOBILE_MAX_BYTES % MB).toBe(0);
    expect(MOBILE_CHECK_MAX_BYTES % MB).toBe(0);
  });
});

describe('mobileRefusal', () => {
  it('allows a PDF exactly at the size limit and refuses one byte more', () => {
    expect(mobileRefusal(MOBILE_MAX_BYTES)).toBeNull();
    expect(mobileRefusal(MOBILE_MAX_BYTES + 1)).toEqual({ kind: 'size', bytes: MOBILE_MAX_BYTES + 1, limit: MOBILE_MAX_BYTES });
  });

  it('allows a PDF exactly at the page limit and refuses one page more', () => {
    expect(mobileRefusal(1000, MOBILE_MAX_PAGES)).toBeNull();
    expect(mobileRefusal(1000, MOBILE_MAX_PAGES + 1)).toEqual({ kind: 'pages', pages: MOBILE_MAX_PAGES + 1, limit: MOBILE_MAX_PAGES });
  });

  it('allows a PDF at both limits at once', () => {
    expect(mobileRefusal(MOBILE_MAX_BYTES, MOBILE_MAX_PAGES)).toBeNull();
  });

  it('checks the pages only when the page count is given', () => {
    expect(mobileRefusal(1000)).toBeNull();
    expect(mobileRefusal(1000, undefined)).toBeNull();
  });

  it('does not refuse an empty file or a PDF of one page', () => {
    expect(mobileRefusal(0, 0)).toBeNull();
    expect(mobileRefusal(1, 1)).toBeNull();
  });

  it('size comes first: a PDF over both limits is refused for its size', () => {
    expect(mobileRefusal(MOBILE_MAX_BYTES + 1, MOBILE_MAX_PAGES + 1)?.kind).toBe('size');
  });

  it('refuses a very large file and a very long one', () => {
    expect(mobileRefusal(MOBILE_MAX_BYTES * 100)?.kind).toBe('size');
    expect(mobileRefusal(1000, MOBILE_MAX_PAGES * 100)?.kind).toBe('pages');
  });
});

describe('the messages of APP-FLOW §2.7, word for word', () => {
  it('over the size limit: the size with one decimal, the limit as a whole number', () => {
    const refusal: MobileRefusal = { kind: 'size', bytes: Math.round(12.34 * MB), limit: 10 * MB };
    expect(mobileRefusalMessage(refusal)).toBe(
      'This PDF is too large to stamp on a phone or tablet: 12.3 MB, and the limit is 10 MB. Stamp it on a computer.',
    );
  });

  it('rounds the size to one decimal and shows a size just over the limit with the limit beside it', () => {
    expect(mobileRefusalMessage({ kind: 'size', bytes: Math.round(25.06 * MB), limit: 20 * MB })).toBe(
      'This PDF is too large to stamp on a phone or tablet: 25.1 MB, and the limit is 20 MB. Stamp it on a computer.',
    );
    const over = mobileRefusal(MOBILE_MAX_BYTES + 1);
    expect(over).not.toBeNull();
    expect(mobileRefusalMessage(over!)).toBe(
      `This PDF is too large to stamp on a phone or tablet: ${((MOBILE_MAX_BYTES + 1) / MB).toFixed(1)} MB, ` +
        `and the limit is ${MOBILE_MAX_BYTES / MB} MB. Stamp it on a computer.`,
    );
  });

  it('over the page limit', () => {
    expect(mobileRefusalMessage({ kind: 'pages', pages: 321, limit: 250 })).toBe(
      'This PDF has 321 pages. A phone or tablet can stamp up to 250 pages. Stamp it on a computer.',
    );
    const over = mobileRefusal(1000, MOBILE_MAX_PAGES + 1);
    expect(mobileRefusalMessage(over!)).toBe(
      `This PDF has ${MOBILE_MAX_PAGES + 1} pages. A phone or tablet can stamp up to ${MOBILE_MAX_PAGES} pages. Stamp it on a computer.`,
    );
  });

  it('checks skipped', () => {
    expect(checksSkippedNote()).toBe(
      `Preview and overlap check are skipped on phones and tablets for PDFs over ${MOBILE_CHECK_MAX_BYTES / MB} MB. Check the stamped file before you send it.`,
    );
  });

  it('pdf.js not available', () => {
    expect(PDFJS_UNAVAILABLE_NOTE).toBe(
      'Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it.',
    );
  });
});

describe('mobileRunsChecks', () => {
  it('runs the preview and the overlap check up to and including the limit', () => {
    expect(mobileRunsChecks(0)).toBe(true);
    expect(mobileRunsChecks(MOBILE_CHECK_MAX_BYTES)).toBe(true);
  });

  it('skips them one byte above the limit', () => {
    expect(mobileRunsChecks(MOBILE_CHECK_MAX_BYTES + 1)).toBe(false);
    expect(mobileRunsChecks(MOBILE_MAX_BYTES)).toBe(MOBILE_MAX_BYTES <= MOBILE_CHECK_MAX_BYTES);
  });
});
