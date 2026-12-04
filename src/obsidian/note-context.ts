import { TFile } from 'obsidian';
import type { App } from 'obsidian';
import type { KitSummary } from '../ports/kit-store';
import { joinPath, parentPath, baseNameOf } from './vault-utils';

export interface NoteInfo {
  note: TFile | null;
  properties: Record<string, unknown>;
  /** Note `title` property, else note base name; null when there is no note. */
  title: string | null;
}

/** The note with the same base name in the same folder as the PDF, if any. */
export function findNoteForPdf(app: App, pdf: TFile): TFile | null {
  const path = joinPath(parentPath(pdf.path), `${pdf.basename}.md`);
  const found = app.vault.getAbstractFileByPath(path);
  return found instanceof TFile ? found : null;
}

/** Frontmatter of a note as a plain object, from the metadata cache. */
export function getNoteProperties(app: App, note: TFile | null): Record<string, unknown> {
  if (!note) return {};
  const fm: Record<string, unknown> | undefined = app.metadataCache.getFileCache(note)?.frontmatter;
  if (!fm) return {};
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fm)) {
    if (key === 'position') continue;
    out[key] = value;
  }
  return out;
}

export function getNoteInfo(app: App, pdf: TFile | null): NoteInfo {
  if (!pdf) return { note: null, properties: {}, title: null };
  const note = findNoteForPdf(app, pdf);
  if (!note) return { note: null, properties: {}, title: null };
  const properties = getNoteProperties(app, note);
  const t = properties['title'];
  const title = typeof t === 'string' && t.trim() !== '' ? t.trim() : baseNameOf(note.name);
  return { note, properties, title };
}

/** Value of the `brand` property as a trimmed string, or null. */
export function brandProperty(properties: Record<string, unknown>): string | null {
  const raw = properties['brand'];
  const value: unknown = Array.isArray(raw) ? (raw as unknown[])[0] : raw;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Matches a `brand` value against kit ids and names (case-insensitive). */
export function matchKit(kits: KitSummary[], brand: string): KitSummary | null {
  const wanted = brand.toLowerCase();
  return (
    kits.find((k) => k.id === brand) ??
    kits.find((k) => k.id.toLowerCase() === wanted || k.name.toLowerCase() === wanted) ??
    null
  );
}

/** Kit id to pre-select: note `brand` property, else the default kit, else the first kit. */
export function pickInitialKit(
  kits: KitSummary[],
  properties: Record<string, unknown>,
  defaultKit: string,
): { id: string | null; fromNote: boolean; missingBrand: string | null } {
  const brand = brandProperty(properties);
  let missingBrand: string | null = null;
  if (brand) {
    const hit = matchKit(kits, brand);
    if (hit) return { id: hit.id, fromNote: true, missingBrand: null };
    missingBrand = brand;
  }
  const def = kits.find((k) => k.id === defaultKit);
  if (def) return { id: def.id, fromNote: false, missingBrand };
  return { id: kits[0]?.id ?? null, fromNote: false, missingBrand };
}
