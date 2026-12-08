// Core contract shared by src/core, src/importers and src/obsidian.
// PURE: this file and everything in src/core must not import 'obsidian',
// Node built-ins or Electron.

import type { EncryptionInfo } from './encryption';
import type { KitFileProblem } from './kit-files';

/** Current kit schema version written to `brand-kit-schema`. */
export const KIT_SCHEMA_VERSION = 2;

/** Standard PDF fonts. Text is encoded with WinAnsi (Windows-1252: Western European characters). */
export type KitFont = 'helvetica' | 'times' | 'courier';

/** How a letterhead page that differs in size from the stamped page is placed. */
export type LetterheadFit = 'fit' | 'stretch';

/** Whether the letterhead is drawn under or over the page content. */
export type LetterheadLayer = 'under' | 'over';

export type LogoPosition = 'header-left' | 'header-right' | 'footer-left' | 'footer-right' | 'none';

/**
 * A kit as stored in the frontmatter of `<kit folder>/kit.md`.
 * Keys are flat so every field is editable in Obsidian's Properties UI.
 * Paths are relative to the kit folder. Colors are "#RRGGBB".
 * Sizes are in points; band offsets in millimetres from the page edge.
 */
export interface Kit {
  'brand-kit-schema': number;
  name: string;
  logo: string; // '' = no logo
  'logo-position': LogoPosition;
  'logo-height-mm': number;
  'color-primary': string;
  'color-secondary': string;
  font: KitFont;
  'header-left': string;
  'header-center': string;
  'header-right': string;
  'header-size': number;
  'header-rule': boolean;
  'footer-left': string;
  'footer-center': string;
  'footer-right': string;
  'footer-size': number;
  /** false removes any slot that contains {page} or {pages}. */
  'page-numbers': boolean;
  /** moment-style format; the Obsidian layer formats the date, core receives the string. */
  'date-format': string;
  watermark: boolean;
  'watermark-text': string;
  'watermark-opacity': number;
  'watermark-angle': number;
  'watermark-size': number;
  'watermark-color': string;
  'band-top-mm': number;
  'band-bottom-mm': number;
  'band-left-mm': number;
  'band-right-mm': number;
  'first-page-header': boolean;
  'first-page-footer': boolean;
  'first-page-number': boolean;

  // Schema 2, milestone A: robust stamping. Defaults reproduce 0.1 behavior.
  'shrink-content': boolean;
  /** 0-100 mm; 0 = automatic (room for the header row). */
  'shrink-top-mm': number;
  /** 0-100 mm; 0 = automatic (room for the footer row). */
  'shrink-bottom-mm': number;
  /** '' = no image; a path ending in .png, .jpg or .jpeg. Replaces the text watermark when set. */
  'watermark-image': string;
  /** 5-100, percent of the visible page width. */
  'watermark-image-width-pct': number;
  'first-page-watermark': boolean;
  'mirror-even-pages': boolean;

  // Schema 2, milestone B: letterhead and cover page.
  /** '' = none; a path ending in .pdf. Later pages, and page 1 when letterhead-first is empty. */
  letterhead: string;
  /** '' = use `letterhead` on page 1 too; a path ending in .pdf. */
  'letterhead-first': string;
  'first-page-letterhead': boolean;
  'letterhead-fit': LetterheadFit;
  'letterhead-layer': LetterheadLayer;
  cover: boolean;
  /** Placeholders as in header slots. */
  'cover-title': string;
  'cover-subtitle': string;
  'cover-date': string;
}

/** Keys a note may override with a `brand-<key>` property (F13). */
export const OVERRIDABLE_KEYS: readonly (keyof Kit)[] = [
  'header-left', 'header-center', 'header-right',
  'footer-left', 'footer-center', 'footer-right',
  'page-numbers', 'watermark', 'watermark-text',
  'first-page-header', 'first-page-footer', 'first-page-number',
  'shrink-content', 'first-page-watermark', 'first-page-letterhead',
  'cover', 'cover-title', 'cover-subtitle', 'cover-date',
] as const;

export interface FieldError {
  key: string;
  message: string;
}

export interface KitLoadResult {
  kit: Kit;
  /** Keys present in the source but not part of the schema; preserved on save. */
  extra: Record<string, unknown>;
  errors: FieldError[];
  /** True when the source schema is newer than KIT_SCHEMA_VERSION. */
  readOnly: boolean;
}

/** Values for placeholders. {page}/{pages} are filled per page by the stamper. */
export interface StampContext {
  title: string;
  date: string; // already formatted
  file: string; // PDF base name without extension
  properties: Record<string, unknown>;
}

export interface StampAssets {
  logo?: Uint8Array;
  logoType?: 'png' | 'jpg';
  /** Bytes of `watermark-image`; absent when the file is missing (no watermark is drawn then). */
  watermarkImage?: Uint8Array;
  watermarkImageType?: 'png' | 'jpg';
  /** Bytes of the PDF template named by `letterhead`; absent when the file is missing (the caller already noted that). */
  letterhead?: Uint8Array;
  /** Bytes of the PDF template named by `letterhead-first`; absent when the file is missing. */
  letterheadFirst?: Uint8Array;
}

export type StampWarningCode =
  | 'unsupported-characters' // characters outside WinAnsi were replaced with '?'
  | 'unknown-placeholder'
  | 'overlap' // existing content found inside a band (from preflight)
  | 'band-fit' // items of a header or footer row overlap each other or run past the page edge
  | 'user-unit' // a page has /UserUnit other than 1; sizes in mm may look scaled in some viewers
  | 'shrink' // shrink left a page unchanged (scale below 0.5) or scaled it below 0.8
  | 'watermark-image' // the watermark image could not be read; no watermark was drawn
  | 'annots' // a page's /Annots was not an array; the unreadable value was removed
  | 'letterhead' // a letterhead template was skipped: it is password-protected, has no pages or an empty first page, or could not be read
  | 'letterhead-size' // the template's proportions differ from a page's by more than 1 %
  | 'page-labels'; // the cover could not be added to the page labels (a nested tree, or an unreadable list)

export interface StampWarning {
  code: StampWarningCode;
  message: string;
  page?: number; // 1-based
  /** Pages a grouped warning covers (the overlap check: one warning per band), ascending, 1-based. */
  pages?: number[];
  /** Set on the `watermark-image` and `letterhead` warnings: the kit file the stamp could not use (TRD §6.10). */
  file?: KitFileProblem;
}

/** Options of one `stampPdf` call. */
export interface StampOptions {
  /**
   * Save as an incremental update (D14): the input bytes stay an exact prefix of the output, so the
   * signed revision of a signed PDF is kept. `undefined`: incremental when the input is signed or
   * certified. `false`: always rewrite the whole file (a protected input after it was unlocked,
   * where the original bytes are no longer the file that was signed).
   */
  incremental?: boolean;
}

export interface StampResult {
  bytes: Uint8Array;
  warnings: StampWarning[];
}

/** Digital signatures found in a PDF (F20). */
export interface SignatureInfo {
  /** Signed signature fields (`/FT /Sig` with a `/V` that has `/ByteRange`). */
  count: number;
  /** The catalog's `/Perms` has `/DocMDP`: the document is certified. */
  certified: boolean;
}

export interface PreflightResult {
  encrypted: boolean;
  /** What `inspectEncryption` found; null when the file is not encrypted. */
  encryption: EncryptionInfo | null;
  pageCount: number;
  /** PDF Title metadata (trimmed); null when missing, empty, encrypted or unreadable. */
  title: string | null;
  /** Zero signatures for an encrypted or unreadable file. */
  signatures: SignatureInfo;
  /** null when the file could not be parsed */
  error: string | null;
}

/** Single-file kit package (F8), file extension `.brandkit.json`. */
export interface KitPackage {
  format: 'brand-kit';
  formatVersion: 1;
  kitSchema: number;
  kit: Record<string, unknown>;
  body: string;
  files: KitPackageFile[];
}

export type KitPackageFile =
  | { path: string; base64: string }
  | { path: string; text: string };
