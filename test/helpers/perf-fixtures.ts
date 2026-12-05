// Generated fixtures and timing helpers for the performance tests (task 8.17, TRD §5.7).
// Nothing is committed as a binary: every document is built in memory.
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFStream,
  StandardFonts,
  type PDFRef,
} from '@cantoo/pdf-lib';
import { A4, encryptStrings, isWrittenUncompressed } from './fixtures';
import { signPdf } from './signatures';

/** How the links and outline entries of a generated document point at their pages. */
export type DestinationKind = 'Fit' | 'XYZ';

export interface PerfPdfOptions {
  /**
   * `XYZ` writes `[page /XYZ left top zoom]` destinations, the form most exporters write and the
   * one the incremental save's change tracking pays for (every destination is an array object
   * that holds a page reference). `Fit` is the cheap form. Default `XYZ`.
   */
  destinations?: DestinationKind;
  /** One outline entry for every n-th page. Default 10. */
  outlineEvery?: number;
}

const LINES_PER_PAGE = 45;

function destination(target: PDFRef, kind: DestinationKind) {
  return kind === 'XYZ'
    ? [target, PDFName.of('XYZ'), 72, 780, 0]
    : [target, PDFName.of('Fit')];
}

/**
 * A text document: 45 lines and one internal link per page, plus an outline entry for every tenth
 * page (a document of the size that the budgets of TRD §5.7 talk about). Returned unsaved, so
 * callers can encrypt or sign it.
 */
export async function buildPerfDoc(pageCount: number, options: PerfPdfOptions = {}): Promise<PDFDocument> {
  const kind = options.destinations ?? 'XYZ';
  const outlineEvery = options.outlineEvery ?? 10;
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.setTitle('Perf Fixture');
  const ctx = doc.context;
  const pages = Array.from({ length: pageCount }, () => doc.addPage(A4));
  pages.forEach((page, p) => {
    for (let line = 0; line < LINES_PER_PAGE; line++) {
      page.drawText(`Page ${p + 1} line ${line + 1}: the quick brown fox jumps over the lazy dog`, {
        x: 72,
        y: 760 - line * 15,
        size: 10,
        font,
      });
    }
    const target = pages[(p + 1) % pageCount]!;
    page.node.addAnnot(
      ctx.register(
        ctx.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [72, 60, 200, 74],
          Border: [0, 0, 0],
          Dest: destination(target.ref, kind),
        }),
      ),
    );
  });
  const outlines = ctx.nextRef();
  const items = pages.filter((_, p) => p % outlineEvery === 0).map((page, i) => ({ ref: ctx.nextRef(), page, i }));
  items.forEach(({ ref, page, i }) => {
    const entries: Record<string, unknown> = {
      Title: PDFHexString.fromText(`Section ${i + 1}`),
      Parent: outlines,
      Dest: destination(page.ref, kind),
    };
    if (i > 0) entries.Prev = items[i - 1]!.ref;
    if (i < items.length - 1) entries.Next = items[i + 1]!.ref;
    ctx.assign(ref, ctx.obj(entries as never));
  });
  ctx.assign(
    outlines,
    ctx.obj({ Type: 'Outlines', First: items[0]!.ref, Last: items[items.length - 1]!.ref, Count: items.length }),
  );
  doc.catalog.set(PDFName.of('Outlines'), outlines);
  return doc;
}

/** A plain generated document, saved without object streams (like the existing long fixture). */
export async function makePerfPdf(pageCount: number, options: PerfPdfOptions = {}): Promise<Uint8Array> {
  return (await buildPerfDoc(pageCount, options)).save({ useObjectStreams: false });
}

/** A generated document with one fake signature, as a classic table or an xref stream. */
export async function makeSignedPerfPdf(
  pageCount: number,
  options: PerfPdfOptions & { useObjectStreams?: boolean } = {},
): Promise<Uint8Array> {
  const base = await makePerfPdf(pageCount, options);
  return signPdf(base, { useObjectStreams: options.useObjectStreams ?? false });
}

export type PerfAlgorithm = 'AES-256' | 'RC4-128';

export const PERF_USER_PASSWORD = 'perf-user';
export const PERF_OWNER_PASSWORD = 'perf-owner';

/**
 * A generated document protected with a user password: encrypted streams and, as the standard
 * says, encrypted strings (the library's `save()` alone encrypts streams only, so the strings of
 * every top-level object are encrypted here with the library's own cipher, as `makeProtectedPdf`
 * does for its two pages).
 */
export async function makeProtectedPerfPdf(
  pageCount: number,
  algorithm: PerfAlgorithm,
  options: PerfPdfOptions & { objectStreams?: boolean } = {},
): Promise<Uint8Array> {
  const objectStreams = options.objectStreams ?? true;
  const doc = await buildPerfDoc(pageCount, options);
  doc.encrypt({
    userPassword: PERF_USER_PASSWORD,
    ownerPassword: PERF_OWNER_PASSWORD,
    permissions: {
      printing: 'highResolution',
      modifying: true,
      copying: true,
      annotating: true,
      fillingForms: true,
      contentAccessibility: true,
      documentAssembly: true,
    },
    algorithm,
    allowWeakCryptography: algorithm === 'RC4-128',
  });
  const ctx = doc.context;
  const security = ctx.security;
  if (!security) throw new Error('encrypt() did not set up the security handler');
  const encryptRef = ctx.trailerInfo.Encrypt;
  for (const [ref, obj] of ctx.enumerateIndirectObjects()) {
    if (encryptRef && ref === encryptRef) continue;
    if (objectStreams && !isWrittenUncompressed(ref, obj)) continue;
    const fn = security.getEncryptFn(ref.objectNumber, ref.generationNumber);
    if (obj instanceof PDFStream) encryptStrings(obj.dict, fn);
    else if (obj instanceof PDFDict || obj instanceof PDFArray) encryptStrings(obj, fn);
  }
  return doc.save({ useObjectStreams: objectStreams });
}

// --- Timing -------------------------------------------------------------------------------------

export interface Timing {
  /** Every timed run, milliseconds, in order. */
  runs: number[];
  median: number;
  max: number;
}

/** Number of timed runs per case; the median of these is what the budgets are checked against. */
export const TIMED_RUNS = 3;

/**
 * Runs `warmup` once untimed (JIT and module warm-up; `fn` itself by default, a cheaper call on a
 * smaller fixture when `fn` is slow, `null` for none), then `fn` `runs` times timed, and returns the
 * median and the maximum. The median keeps one slow outlier (a garbage collection, a busy CI
 * neighbour) from failing the build; a real regression moves every run, so it moves the median.
 * Returns the last result too, for the correctness checks that follow.
 */
export async function timeCase<T>(
  fn: () => Promise<T>,
  runs: number = TIMED_RUNS,
  warmup: (() => Promise<unknown>) | null = fn,
): Promise<{ timing: Timing; result: T }> {
  if (warmup) await warmup();
  const samples: number[] = [];
  let result!: T;
  for (let i = 0; i < runs; i++) {
    const started = performance.now();
    result = await fn();
    samples.push(performance.now() - started);
  }
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    timing: { runs: samples, median: sorted[Math.floor(sorted.length / 2)]!, max: sorted[sorted.length - 1]! },
    result,
  };
}

/** One line for the log: `[perf] name: median 123 ms, max 150 ms (runs 120 / 123 / 150), budget 2000 ms`. */
export function perfLine(name: string, timing: Timing, budgetMs: number, extra = ''): string {
  const runs = timing.runs.map((r) => Math.round(r)).join(' / ');
  return (
    `[perf] ${name}: median ${Math.round(timing.median)} ms, max ${Math.round(timing.max)} ms ` +
    `(runs ${runs}), budget ${budgetMs} ms${extra ? `; ${extra}` : ''}`
  );
}
