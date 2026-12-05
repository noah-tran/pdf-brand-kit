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
