// The ONLY module that touches pdf.js. It uses Obsidian's public loadPdfJs().
import { loadPdfJs } from 'obsidian';
import { textRunToBox } from '../core';
import type { PageTextBoxes, TextBox } from '../core';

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
interface PdfPage {
  getViewport(options: { scale: number }): PdfViewport;
  getTextContent(): Promise<{ items: unknown[] }>;
  render(options: { canvasContext: CanvasRenderingContext2D; viewport: PdfViewport }): { promise: Promise<void> };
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

async function loadPdfJsLib(): Promise<PdfJs> {
  const lib = (await loadPdfJs()) as PdfJs | undefined;
  if (!lib || typeof lib.getDocument !== 'function') throw new Error('pdf.js is not available');
  return lib;
}

/**
 * Renders page 1 of a PDF into a canvas inside `host`.
 * Throws on any failure; callers show "Preview unavailable" and carry on.
 * `isStale` lets the caller drop a render that was superseded.
 */
export function renderFirstPage(bytes: Uint8Array, host: HTMLElement, isStale: () => boolean): Promise<void> {
  return withPdfTimeout((open) => renderFirstPageWork(bytes, host, isStale, open), isStale);
}

async function renderFirstPageWork(
  bytes: Uint8Array,
  host: HTMLElement,
  isStale: () => boolean,
  open: OpenJob,
): Promise<void> {
  const pdfjs = await loadPdfJsLib();
  const task = pdfjs.getDocument({ data: bytes.slice() });
  open.task = task;
  const doc = await task.promise;
  try {
    if (isStale()) return;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const ratio = Math.max(1, Math.min(host.win.devicePixelRatio || 1, 2));
    const viewport = page.getViewport({ scale: (PREVIEW_CSS_WIDTH / base.width) * ratio });
    // Rendered detached, then swapped into `host` in one step so the placeholder does not flicker.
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
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas is not available');
    await page.render({ canvasContext: context, viewport }).promise;
    if (isStale()) return;
    host.empty();
    host.appendChild(canvas);
  } finally {
    void task.destroy();
  }
}

/**
 * Text boxes of the first `maxPages` pages, in visual page coordinates (origin bottom-left,
 * after CropBox and /Rotate), for the overlap check. Throws on any failure; callers skip the check.
 */
export function extractTextBoxes(bytes: Uint8Array, maxPages = 3): Promise<PageTextBoxes[]> {
  return withPdfTimeout((open) => extractTextBoxesWork(bytes, maxPages, open));
}

async function extractTextBoxesWork(
  bytes: Uint8Array,
  maxPages: number,
  open: OpenJob,
): Promise<PageTextBoxes[]> {
  const pdfjs = await loadPdfJsLib();
  const util = pdfjs.Util;
  if (typeof util?.transform !== 'function') throw new Error('pdf.js is not available');
  const task = pdfjs.getDocument({ data: bytes.slice() });
  open.task = task;
  const doc = await task.promise;
  try {
    const pages: PageTextBoxes[] = [];
    const count = Math.min(Number(doc.numPages) || 0, maxPages);
    for (let pageNumber = 1; pageNumber <= count; pageNumber++) {
      const page = await doc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const content = await page.getTextContent();
      const items: TextBox[] = [];
      for (const raw of content.items as { str?: unknown; width?: unknown; transform?: unknown }[]) {
        if (typeof raw.str !== 'string' || raw.str.trim() === '') continue;
        if (!Array.isArray(raw.transform) || typeof raw.width !== 'number' || raw.width <= 0) continue;
        const m = util.transform(viewport.transform, raw.transform as number[]);
        items.push(textRunToBox(m, raw.width, viewport.height));
      }
      pages.push({ pageNumber, width: viewport.width, height: viewport.height, items });
      page.cleanup();
    }
    return pages;
  } finally {
    void task.destroy();
  }
}
