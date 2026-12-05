// Pure page-index logic for the stamp dialog's preview pager (F24): no DOM, no pdf.js.
import { formatPageList } from './page-plan';

/** Keeps a 1-based page number inside 1..total (1 when the document has no pages). */
export function clampPage(page: number, total: number): number {
  const last = Math.max(1, Math.floor(total) || 1);
  const wanted = Number.isFinite(page) ? Math.floor(page) : 1;
  return Math.min(last, Math.max(1, wanted));
}

export interface PagerState {
  /** Current page, 1-based, clamped into 1..total. */
  page: number;
  total: number;
  /** "Page 2 of 41". */
  label: string;
  canPrevious: boolean;
  canNext: boolean;
}

export function pagerState(page: number, total: number): PagerState {
  const count = Math.max(1, Math.floor(total) || 1);
  const current = clampPage(page, count);
  return {
    page: current,
    total: count,
    label: `Page ${current} of ${count}`,
    canPrevious: current > 1,
    canNext: current < count,
  };
}

/** The page after moving `delta` pages (negative = back), stopping at the first and last page. */
export function stepPage(page: number, total: number, delta: number): number {
  return clampPage(clampPage(page, total) + delta, total);
}

/**
 * Maps a page number of the INPUT PDF (what the overlap check reports) to a page of the stamped
 * preview. A cover page is inserted at the front, so the preview then has exactly one page more
 * than the input and every input page moves back by one.
 */
export function previewPageForInputPage(inputPage: number, inputPages: number, previewPages: number): number {
  const offset = inputPages > 0 && previewPages === inputPages + 1 ? 1 : 0;
  return clampPage(inputPage + offset, previewPages);
}

/** A piece of a message: plain text, or a page number the user can click. */
export interface MessagePart {
  text: string;
  /** Set on a page number (1-based, as written in the text). */
  page?: number;
}

export interface PageListMessage {
  /** Everything before the numbers, including the word "pages". */
  prefix: string;
  /** The numbers and their separators; the texts joined equal the page list as `formatPageList` writes it. */
  parts: MessagePart[];
  /** Everything after the list (the final period). */
  suffix: string;
}

/**
 * Splits a grouped warning such as "Existing text overlaps the header band on pages 1–3, 9."
 * into prefix, clickable page numbers and suffix. Returns null when the message does not contain
 * the page list of `pages` (the caller then shows the message as plain text).
 */
export function splitPageListMessage(message: string, pages: readonly number[]): PageListMessage | null {
  if (pages.length === 0) return null;
  const list = formatPageList(pages);
  const at = message.lastIndexOf(list);
  if (at < 0) return null;
  const word = list.slice(0, list.indexOf(' ') + 1);
  const numbers = list.slice(word.length);
  const parts: MessagePart[] = [];
  for (const token of numbers.match(/\d+|\D+/g) ?? []) {
    parts.push(/^\d/.test(token) ? { text: token, page: Number(token) } : { text: token });
  }
  return { prefix: message.slice(0, at) + word, parts, suffix: message.slice(at + list.length) };
}
