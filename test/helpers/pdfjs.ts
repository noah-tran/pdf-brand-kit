// Text extraction with pdf.js (Node). Text only: no rendering, so no canvas needed.
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { textRunToBox, type TextBox } from '../../src/core';

export interface TextItem {
  str: string;
  /** Baseline-left position in the visible page, points, origin top-left, y down. */
  x: number;
  y: number;
  /** Advance width of the string along its baseline, points. */
  width: number;
  /** Direction of the baseline on screen, degrees counter-clockwise (0 = left to right). */
  angle: number;
}

export interface PageText {
  /** Visible page size in points (after CropBox and /Rotate). */
  width: number;
  height: number;
  items: TextItem[];
  /** All strings joined with a space. */
  text: string;
}

export async function extractText(bytes: Uint8Array): Promise<PageText[]> {
  // pdf.js takes ownership of the buffer, so hand it a copy.
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const pdf = await task.promise;
  const pages: PageText[] = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: TextItem[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || raw.str.trim() === '') continue;
      const m = pdfjs.Util.transform(viewport.transform, raw.transform);
      const angle = (Math.atan2(-(m[1] as number), m[0] as number) * 180) / Math.PI;
      items.push({ str: raw.str, x: m[4] as number, y: m[5] as number, width: raw.width, angle });
    }
    pages.push({
      width: viewport.width,
      height: viewport.height,
      items,
      text: items.map((t) => t.str).join(' '),
    });
    page.cleanup();
  }
  await pdf.destroy();
  return pages;
}

export interface PageBoxes {
  pageNumber: number;
  width: number;
  height: number;
  items: TextBox[];
}

/**
 * Text boxes in visual page coordinates (origin bottom-left) for the first
 * `maxPages` pages. Same conversion the plugin uses in src/obsidian/pdf-preview.ts.
 */
export async function extractTextBoxes(bytes: Uint8Array, maxPages = 3): Promise<PageBoxes[]> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, verbosity: 0 });
  const pdf = await task.promise;
  const pages: PageBoxes[] = [];
  for (let i = 1; i <= Math.min(pdf.numPages, maxPages); i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent();
    const items: TextBox[] = [];
    for (const raw of content.items) {
      if (!('str' in raw) || raw.str.trim() === '' || !(raw.width > 0)) continue;
      items.push(textRunToBox(pdfjs.Util.transform(viewport.transform, raw.transform), raw.width, viewport.height));
    }
    pages.push({ pageNumber: i, width: viewport.width, height: viewport.height, items });
    page.cleanup();
  }
  await pdf.destroy();
  return pages;
}
