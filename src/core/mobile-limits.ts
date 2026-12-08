// Device limits for phones and tablets (TRD §6.2, ADR-0011 §2.2). PURE: no Obsidian, Node or DOM APIs.
// The module knows nothing about platforms: `src/obsidian/` applies it only on a phone or tablet.

const MB = 1024 * 1024;

// PROVISIONAL until task 12.1 (device results)
// ---------------------------------------------------------------------------------------------
// The one place where the device numbers {P1} to {P3} of TRD §6.2 live. Task 12.1 fills them in from
// the owner's measurements before the release candidate (task 12.11); nothing else in the code (or in
// the tests) repeats them, so changing a value here changes every message and every check.
// The rules of TRD §6.2 hold for any value: MOBILE_MAX_BYTES is never below 10 MB, and
// MOBILE_CHECK_MAX_BYTES is at most MOBILE_MAX_BYTES and at most 10 MB (test/mobile-limits.test.ts).
// ---------------------------------------------------------------------------------------------

/** {P1}: the largest PDF, in bytes, that a phone or tablet stamps. Never below 10 MB. */
export const MOBILE_MAX_BYTES = 10 * MB;

/** {P2}: the most pages that a phone or tablet stamps. */
export const MOBILE_MAX_PAGES = 200;

/** {P3}: the largest PDF, in bytes, that gets the preview and the overlap check on a phone or tablet. At most MOBILE_MAX_BYTES and at most 10 MB. */
export const MOBILE_CHECK_MAX_BYTES = 5 * MB;

// ---------------------------------------------------------------------------------------------

export type MobileRefusal =
  | { kind: 'size'; bytes: number; limit: number }
  | { kind: 'pages'; pages: number; limit: number };

/**
 * Size first; pages only when `pageCount` is given. `null` when the PDF is within the limits. A PDF
 * exactly at a limit is allowed; one byte or one page more is refused. For a size refusal, `bytes`
 * and `limit` are in bytes.
 */
export function mobileRefusal(sizeBytes: number, pageCount?: number): MobileRefusal | null {
  if (sizeBytes > MOBILE_MAX_BYTES) return { kind: 'size', bytes: sizeBytes, limit: MOBILE_MAX_BYTES };
  if (pageCount !== undefined && pageCount > MOBILE_MAX_PAGES) {
    return { kind: 'pages', pages: pageCount, limit: MOBILE_MAX_PAGES };
  }
  return null;
}

/** The texts of APP-FLOW §2.7: the size with one decimal, the limit as a whole number. */
export function mobileRefusalMessage(refusal: MobileRefusal): string {
  if (refusal.kind === 'size') {
    return (
      `This PDF is too large to stamp on a phone or tablet: ${(refusal.bytes / MB).toFixed(1)} MB, ` +
      `and the limit is ${Math.round(refusal.limit / MB)} MB. Stamp it on a computer.`
    );
  }
  return `This PDF has ${refusal.pages} pages. A phone or tablet can stamp up to ${refusal.limit} pages. Stamp it on a computer.`;
}

/** True when the preview and the overlap check run: `sizeBytes <= MOBILE_CHECK_MAX_BYTES`. */
export function mobileRunsChecks(sizeBytes: number): boolean {
  return sizeBytes <= MOBILE_CHECK_MAX_BYTES;
}

/** The note for a PDF above MOBILE_CHECK_MAX_BYTES: no preview, no overlap check. */
export function checksSkippedNote(): string {
  return (
    `Preview and overlap check are skipped on phones and tablets for PDFs over ${Math.round(MOBILE_CHECK_MAX_BYTES / MB)} MB. ` +
    'Check the stamped file before you send it.'
  );
}

/** The note for a device where pdf.js is not available. */
export const PDFJS_UNAVAILABLE_NOTE =
  'Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it.';
