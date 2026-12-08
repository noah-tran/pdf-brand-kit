// The ONLY module that touches pdf.js. It uses Obsidian's public loadPdfJs().
import { Platform, loadPdfJs } from 'obsidian';
import { OVERLAP_BUDGET_MS, readPagesWithBudget, textRunToBox } from '../core';
import type { PageTextBoxes, ReadStop, TextBox } from '../core';

/** Files above this size are not previewed (the whole document is stamped in memory). */
export const PREVIEW_MAX_BYTES = 10 * 1024 * 1024;

const PREVIEW_CSS_WIDTH = 380;
/** The preview is at most this share of the window height, so the Stamp button stays on screen. */
const PREVIEW_MAX_HEIGHT_RATIO = 0.45;

/** pdf.js can wait forever on a damaged file; give up after this long (preview and overlap check are optional). */
const PDFJS_TIMEOUT_MS = 30_000;

/** The small part of the pdf.js API this plugin uses (Obsidian's `loadPdfJs()` is typed `any`). */
interface PdfViewport {
  width: number;
  height: number;
  transform: number[];
}
interface PdfRenderTask {
  promise: Promise<void>;
  /** Stops a running render; its promise then rejects. */
  cancel?(): void;
}
interface PdfPage {
  getViewport(options: { scale: number }): PdfViewport;
  getTextContent(): Promise<{ items: unknown[] }>;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): PdfRenderTask;
  cleanup(): void;
}
interface PdfDocument {
  numPages: number;
  getPage(pageNumber: number): Promise<PdfPage>;
  destroy(): Promise<void> | void;
}
interface PdfLoadingTask {
  promise: Promise<PdfDocument>;
  /** Cancels loading and destroys the document, even while pdf.js is still working on it. */
  destroy(): Promise<void> | void;
}
/** The pdf.js loading task of the running job; kept so it can be destroyed from outside. */
interface OpenJob {
  task: PdfLoadingTask | null;
}
interface PdfJs {
  getDocument(source: { data: Uint8Array }): PdfLoadingTask;
  Util?: { transform?(a: number[], b: number[]): number[] };
}

/** How often a running pdf.js job checks whether its caller still wants the result. */
const STALE_POLL_MS = 500;

/**
 * Runs `work` and rejects when it takes longer than `PDFJS_TIMEOUT_MS`, or when `isStale` turns true
 * (for example the dialog was closed). `work` gets a holder for the pdf.js loading task, so a timeout
 * or a stale caller can destroy it, which also ends any pending pdf.js call.
 */
async function withPdfTimeout<T>(
  work: (open: OpenJob) => Promise<T>,
  isStale: () => boolean = () => false,
): Promise<T> {
  const open: OpenJob = { task: null };
  let timer = 0;
  let poll = 0;
  const abort = new Promise<never>((_resolve, reject) => {
    const stop = (message: string) => {
      void open.task?.destroy();
      reject(new Error(message));
    };
    timer = window.setTimeout(() => stop('pdf.js did not finish in time'), PDFJS_TIMEOUT_MS);
    poll = window.setInterval(() => {
      if (isStale()) stop('pdf.js job is no longer needed');
    }, STALE_POLL_MS);
  });
  try {
    return await Promise.race([work(open), abort]);
  } finally {
    window.clearTimeout(timer);
    window.clearInterval(poll);
  }
}

/** Rejects when `work` takes longer than `PDFJS_TIMEOUT_MS`; `onTimeout` runs first (to cancel it). */
async function withinPdfTimeout<T>(work: Promise<T>, onTimeout?: () => void): Promise<T> {
  let timer = 0;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      onTimeout?.();
      reject(new Error('pdf.js did not finish in time'));
    }, PDFJS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    window.clearTimeout(timer);
  }
}

async function loadPdfJsLib(): Promise<PdfJs> {
  const lib = (await loadPdfJs()) as PdfJs | undefined;
  if (!lib || typeof lib.getDocument !== 'function') throw new Error('pdf.js is not available');
  return lib;
}

/** Whether pdf.js is expected to work on each platform; false skips even the attempt (TRD §6.3). */
export interface PdfJsPlatformFlags {
  desktop: boolean;
  ios: boolean;
  android: boolean;
}

// PROVISIONAL until task 12.1 (device results)
// {P4} of TRD §6.3: one flag per platform. Task 12.1 sets a flag to false where the owner's spike showed
// that `loadPdfJs()` does not work on that platform. Until then every platform is tried, and a failure
// (an error or the 30 s timeout) is remembered for the rest of the session by `pdfJsAvailable`.
const PDFJS_PLATFORM_FLAGS: PdfJsPlatformFlags = { desktop: true, ios: true, android: true };

/** The flag of the platform the app runs on (iOS and iPadOS, Android, or a computer). */
export function pdfJsFlagFor(
  platform: { isIosApp?: boolean; isAndroidApp?: boolean },
  flags: PdfJsPlatformFlags = PDFJS_PLATFORM_FLAGS,
): boolean {
  if (platform.isIosApp) return flags.ios;
  if (platform.isAndroidApp) return flags.android;
  return flags.desktop;
}

/** The one load attempt of this session: true when `loadPdfJs()` gave a usable pdf.js, false for an error or the timeout. */
let pdfJsLoad: Promise<boolean> | null = null;

/**
 * Whether the preview and the overlap check can use pdf.js here (TRD §6.3). On a platform that the spike
 * marked as without pdf.js it is false at once. Elsewhere pdf.js is loaded once per session, and a failure
 * is remembered, so a device where it does not work asks once and never waits for it again. Never rejects.
 */
export function pdfJsAvailable(flags: PdfJsPlatformFlags = PDFJS_PLATFORM_FLAGS): Promise<boolean> {
  if (!pdfJsFlagFor(Platform, flags)) return Promise.resolve(false);
  pdfJsLoad ??= withinPdfTimeout(loadPdfJsLib()).then(
    () => true,
    () => false,
  );
  return pdfJsLoad;
}

/**
 * Sets the width and height of every canvas under `host` to 0, so the bitmap memory is freed now and not at
 * the next garbage collection (WebKit keeps a canvas's memory until then [inferred], TRD §6.3). Call it before
 * a canvas leaves the page.
 */
export function releaseCanvases(host: HTMLElement): void {
  for (const canvas of Array.from(host.querySelectorAll('canvas'))) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

/**
 * Draws a page into a detached canvas that fits the preview, then swaps it into `host` in one step so
 * the placeholder (or the previous page) does not flicker. `onTask` receives the pdf.js render task so
 * a caller can cancel it. Resolves without touching `host` when `isStale` is true by the time the page
 * is ready. Rejects when pdf.js fails or takes longer than `PDFJS_TIMEOUT_MS`.
 */
async function drawPage(
  page: PdfPage,
  host: HTMLElement,
  isStale: () => boolean,
  onTask: (task: PdfRenderTask) => void,
): Promise<void> {
  const base = page.getViewport({ scale: 1 });
  const ratio = Math.max(1, Math.min(host.win.devicePixelRatio || 1, 2));
  const viewport = page.getViewport({ scale: (PREVIEW_CSS_WIDTH / base.width) * ratio });
  const canvas = createEl('canvas', { cls: 'pdf-brand-kit-preview-canvas' });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  // The bitmap has `ratio` times the pixels of its on-screen size; keep it within the dialog's height.
  // Only the width is set: CSS derives the height from the bitmap's aspect ratio.
  const maxHeight = Math.max(200, Math.floor(host.win.innerHeight * PREVIEW_MAX_HEIGHT_RATIO));
  const shrink = Math.min(1, maxHeight / (viewport.height / ratio));
  canvas.setCssProps({
    '--pdf-brand-kit-preview-width': `${Math.round((viewport.width / ratio) * shrink)}px`,
  });
  let attached = false;
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');
    const task = page.render({ canvasContext: context, viewport });
    onTask(task);
    await withinPdfTimeout(task.promise, () => task.cancel?.());
    if (isStale()) return;
    releaseCanvases(host); // the canvas this one replaces gives its bitmap back now (TRD §6.3)
    host.empty();
    host.appendChild(canvas);
    attached = true;
  } finally {
    // A render that was superseded or failed never shows its canvas: it gives its bitmap back too (TRD §6.3).
    if (!attached) {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
}

/**
 * The stamped PDF opened once for the preview (F24). Any page can be drawn on request; `destroy()` ends
 * the pdf.js document and its worker. Obtain one with `openPreviewDocument`.
 */
export interface PreviewDocument {
  /** Pages in the document (0 when pdf.js reports none). */
  readonly pageCount: number;
  /**
   * Draws the page at `pageIndex` (0-based) into `host`; `host` keeps what it shows until the new page is
   * ready. A render that was superseded (a newer `render` call, `destroy()`, or `isStale()` true) resolves
   * without drawing. Throws on any real failure; callers show "Preview unavailable".
   */
  render(pageIndex: number, host: HTMLElement, isStale?: () => boolean): Promise<void>;
  /** Cancels a running render and destroys the pdf.js document. Safe to call more than once. */
  destroy(): void;
}

class PdfPreviewDocument implements PreviewDocument {
  readonly pageCount: number;
  private destroyed = false;
  /** Counts render calls; only the newest one may draw. */
  private seq = 0;
  private active: PdfRenderTask | null = null;

  constructor(
    private readonly task: PdfLoadingTask,
    private readonly doc: PdfDocument,
  ) {
    this.pageCount = Math.max(0, Math.floor(Number(doc.numPages)) || 0);
  }

  async render(pageIndex: number, host: HTMLElement, isStale: () => boolean = () => false): Promise<void> {
    if (this.destroyed) throw new Error('The preview document was closed');
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= this.pageCount) {
      throw new RangeError(`Page ${pageIndex + 1} does not exist`);
    }
    const seq = ++this.seq;
    this.active?.cancel?.(); // a newer request replaces the one still drawing
    const dropped = () => this.destroyed || seq !== this.seq || isStale();
    let mine: PdfRenderTask | null = null;
    const page = await withinPdfTimeout(this.doc.getPage(pageIndex + 1));
    try {
      if (dropped()) return;
      await drawPage(page, host, dropped, (task) => {
        mine = task;
        this.active = task;
      });
    } catch (e) {
      if (dropped()) return; // cancelled on purpose: not a failure
      throw e;
    } finally {
      if (mine !== null && this.active === mine) this.active = null;
      page.cleanup();
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.active?.cancel?.();
    this.active = null;
    void this.task.destroy(); // the loading task's destroy is idempotent and never throws
  }
}

/**
 * Opens the stamped bytes in pdf.js once. Rejects on any failure, on the 30 s timeout, or when `isStale`
 * turns true while opening (the loading task is destroyed then). The caller owns the result and must call
 * `destroy()`, also when it no longer wants the document.
 */
export async function openPreviewDocument(
  bytes: Uint8Array,
  isStale: () => boolean = () => false,
): Promise<PreviewDocument> {
  // Set once the race ended in failure: work that is still running must not start or keep a loading task.
  let abandoned = false;
  const unwanted = () => abandoned || isStale();
  try {
    const opened = await withPdfTimeout(async (open) => {
      const pdfjs = await loadPdfJsLib();
      if (unwanted()) throw new Error('The preview is no longer needed');
      // pdf.js transfers the buffer to its worker; a copy keeps the stamped bytes usable for writing.
      const raw = pdfjs.getDocument({ data: bytes.slice() });
      // One destroy for every path (timeout, stale poll, failure, the document's own destroy()).
      let released = false;
      const task: PdfLoadingTask = {
        promise: raw.promise,
        destroy: () => {
          if (released) return;
          released = true;
          try {
            void Promise.resolve(raw.destroy()).catch(() => undefined);
          } catch {
            // Already gone.
          }
        },
      };
      open.task = task;
      let doc: PdfDocument;
      try {
        doc = await task.promise;
      } catch (e) {
        void task.destroy();
        throw e;
      }
      if (unwanted()) {
        void task.destroy();
        throw new Error('The preview is no longer needed');
      }
      return { task, doc };
    }, isStale);
    return new PdfPreviewDocument(opened.task, opened.doc);
  } catch (e) {
    abandoned = true;
    throw e;
  }
}

export interface TextBoxScan {
  pages: PageTextBoxes[];
  /** Pages read. */
  checked: number;
  /** Pages in the document. */
  total: number;
  /** Why reading ended: every page read, the time budget ran out, or `shouldStop` turned true. */
  stoppedBy: ReadStop;
}

export interface ExtractOptions {
  /** Pages are read in order until all are read or this much time has passed (checked between pages). */
  budgetMs?: number;
  /** Called with (pages read, total) at the start and after each page. */
  onProgress?: (checked: number, total: number) => void;
  /** True when nobody wants the result any more (the dialog closed): pdf.js is stopped and the call rejects. */
  isStale?: () => boolean;
  /** True ends reading early with the pages read so far (the user chose Skip check). */
  shouldStop?: () => boolean;
  /** Clock in milliseconds; tests inject their own. */
  now?: () => number;
}

/**
 * Text boxes of the pages, read in order within a time budget, in visual page coordinates
 * (origin bottom-left, after CropBox and /Rotate), for the overlap check. Throws on any failure
 * (including the 30 s pdf.js timeout); callers skip the check.
 */
export function extractTextBoxes(bytes: Uint8Array, options: ExtractOptions = {}): Promise<TextBoxScan> {
  return withPdfTimeout((open) => extractTextBoxesWork(bytes, options, open), options.isStale);
}

async function extractTextBoxesWork(
  bytes: Uint8Array,
  options: ExtractOptions,
  open: OpenJob,
): Promise<TextBoxScan> {
  const pdfjs = await loadPdfJsLib();
  const transform = pdfjs.Util?.transform?.bind(pdfjs.Util);
  if (typeof transform !== 'function') throw new Error('pdf.js is not available');
  const task = pdfjs.getDocument({ data: bytes.slice() });
  open.task = task;
  const doc = await task.promise;
  try {
    const read = await readPagesWithBudget<PageTextBoxes>({
      total: Number(doc.numPages) || 0,
      budgetMs: options.budgetMs ?? OVERLAP_BUDGET_MS,
      now: options.now ?? (() => performance.now()),
      onProgress: options.onProgress,
      shouldStop: options.shouldStop,
      readPage: async (pageNumber) => {
        const page = await doc.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: TextBox[] = [];
        for (const raw of content.items as { str?: unknown; width?: unknown; transform?: unknown }[]) {
          if (typeof raw.str !== 'string' || raw.str.trim() === '') continue;
          if (!Array.isArray(raw.transform) || typeof raw.width !== 'number' || raw.width <= 0) continue;
          const m = transform(viewport.transform, raw.transform as number[]);
          items.push(textRunToBox(m, raw.width, viewport.height));
        }
        page.cleanup();
        return { pageNumber, width: viewport.width, height: viewport.height, items };
      },
    });
    return { pages: read.items, checked: read.checked, total: read.total, stoppedBy: read.stoppedBy };
  } finally {
    void task.destroy();
  }
}
