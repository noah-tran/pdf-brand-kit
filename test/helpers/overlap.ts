import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import type { StampWarning } from '../../src/core';

/**
 * Flattens grouped overlap warnings (one per band, with `pages`) to "page:band" entries, ordered by
 * page and then header before footer, so a test can read which band was flagged on which page.
 */
export function pageBands(warnings: StampWarning[]): string[] {
  const entries: { page: number; band: 'header' | 'footer' }[] = [];
  for (const w of warnings) {
    const band = w.message.match(/header|footer/)?.[0] as 'header' | 'footer' | undefined;
    if (!band) continue;
    for (const page of w.pages ?? []) entries.push({ page, band });
  }
  entries.sort((a, b) => a.page - b.page || (a.band === b.band ? 0 : a.band === 'header' ? -1 : 1));
  return entries.map((e) => `${e.page}:${e.band}`);
}

// --- Text near the page edges (task 8.9) -----------------------------------------------------------

export interface EdgeTextPage {
  /** MediaBox size in points. */
  size: [number, number];
}

/** Distance of the text from the top and the bottom edge in the margin fixtures: Minimal margins. */
export const EDGE_MM = 3;

/**
 * Pages whose first line sits `EDGE_MM` from the top edge (its box top, one font size above the baseline, as pdf.js reports it) and whose last
 * line starts `EDGE_MM` above the bottom edge, with body text in between: an export with Minimal
 * margins. Every string is unique per page ("Top text 1", "Bottom text 1", "Body text 1").
 */
export async function makeEdgeMarginPdf(pages: EdgeTextPage[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const size = 10;
  const edge = (EDGE_MM * 72) / 25.4;
  pages.forEach((spec, i) => {
    const page = doc.addPage(spec.size);
    const n = i + 1;
    page.drawText(`Top text ${n}`, { x: 60, y: spec.size[1] - edge - size, size, font });
    page.drawText(`Body text ${n}`, { x: 60, y: spec.size[1] / 2, size, font });
    page.drawText(`Bottom text ${n}`, { x: 60, y: edge, size, font });
  });
  return doc.save();
}
