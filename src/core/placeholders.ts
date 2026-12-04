// Placeholder substitution for header/footer/watermark text. PURE.
import type { StampContext } from './types';

export type PlaceholderContext = StampContext & { page: number; pages: number };

/** Matches {name} and {prop:any key}. Nested braces are not supported. */
const PLACEHOLDER = /\{([^{}\n]+)\}/g;

/** True when the template contains {page} or {pages}. */
export function hasPageNumberPlaceholder(template: string): boolean {
  return /\{pages?\}/.test(template ?? '');
}

/** Property value to display text: lists joined with ", ", missing -> "". */
export function propertyToString(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (Array.isArray(value)) {
    return value
      .map((v) => propertyToString(v))
      .filter((s) => s !== '')
      .join(', ');
  }
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'object') return '';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return '';
}

/**
 * Replace {title} {date} {file} {page} {pages} {prop:key}.
 * Unknown placeholders stay verbatim (so a typo is visible) and are reported in
 * `unknown` (each distinct placeholder once, as written, e.g. "{tilte}").
 */
export function fillPlaceholders(
  template: string,
  ctx: PlaceholderContext,
): { text: string; unknown: string[] } {
  const unknown: string[] = [];
  if (!template) return { text: '', unknown };
  const text = template.replace(PLACEHOLDER, (whole, rawName: string) => {
    if (rawName.startsWith('prop:')) {
      const key = rawName.slice(5).trim();
      if (!key) {
        if (!unknown.includes(whole)) unknown.push(whole);
        return whole;
      }
      return propertyToString(ctx.properties?.[key]);
    }
    switch (rawName) {
      case 'title': return ctx.title ?? '';
      case 'date': return ctx.date ?? '';
      case 'file': return ctx.file ?? '';
      case 'page': return String(ctx.page);
      case 'pages': return String(ctx.pages);
      default:
        if (!unknown.includes(whole)) unknown.push(whole);
        return whole;
    }
  });
  return { text, unknown };
}

/**
 * Value of `{title}`: the note title, else the PDF's Title metadata, else the file base name.
 * Blank values are skipped.
 */
export function resolveTitle(noteTitle: string | null, pdfTitle: string | null, fileBase: string): string {
  for (const candidate of [noteTitle, pdfTitle]) {
    if (typeof candidate === 'string' && candidate.trim() !== '') return candidate.trim();
  }
  return fileBase;
}
