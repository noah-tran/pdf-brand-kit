// The cover page (F23, TRD §5.5.9): one generated page in front of the PDF, with the kit's logo, a
// title, a subtitle and a date, plus the page labels that make a viewer show "Cover, 1, 2, ...".
// PURE: no Obsidian, Node or DOM APIs. Nothing in here depends on the stamp loop, so the later dossier
// release can call `createCoverPage` on its merged document.
//
// The cover is not part of the PDF's own numbering: the stamp plans and numbers the PDF's pages first
// and inserts the cover afterwards, so `{page}`, `{pages}` and the odd and even parity never count it.
// It never gets a header, footer, page number or letterhead; it does get the watermark.
import {
  PDFArray,
  PDFDict,
  PDFName,
  PDFNull,
  PDFNumber,
  PDFRef,
  PDFString,
  degrees,
  rgb,
  type Color,
  type PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFObject,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { hexToRgb01 } from './color';
import { FONT_NAMES } from './fonts';
import { sniffImage } from './image';
import { MM, pageFrame } from './layout';
import { fillPlaceholders } from './placeholders';
import { writeStampMark } from './stamp-mark';
import type { Kit, StampAssets, StampContext, StampWarning } from './types';
import { drawWatermark, embedWatermarkImage, usesWatermarkImage, watermarkShown } from './watermark';
import { toWinAnsi } from './winansi';

/**
 * How many pages the stamp puts in front of a PDF of `inputPages` pages: 1 when the kit has a cover and
 * the PDF has a page to take its size from, else 0. The one rule `stampPdf` and the stamp dialog share,
 * so what the dialog announces and what the preview offsets match the stamped bytes.
 */
export function coverPageCount(kit: Pick<Kit, 'cover'>, inputPages: number): 0 | 1 {
  return kit.cover && inputPages > 0 ? 1 : 0;
}

// --- Layout constants (TRD §5.5.9) ---------------------------------------------------------------

/** Height of the logo on the cover. */
export const COVER_LOGO_HEIGHT = 25 * MM;
/** The top edge of the logo, as a share of the page height measured from the top. */
export const COVER_LOGO_TOP = 0.2;
/** Space between the logo and the top of the title. */
export const COVER_LOGO_GAP = 15 * MM;
/** The top of the title, as a share of the page height from the top, when there is no logo. */
export const COVER_TITLE_TOP = 0.35;
/** Title size: it starts at the maximum and shrinks in steps to the minimum before it is cut. */
export const COVER_TITLE_SIZE = 28;
export const COVER_TITLE_MIN_SIZE = 16;
export const COVER_TITLE_STEP = 2;
export const COVER_TITLE_MAX_LINES = 4;
export const COVER_SUBTITLE_SIZE = 14;
export const COVER_SUBTITLE_MAX_LINES = 2;
/** Space between the last title line and the subtitle. */
export const COVER_SUBTITLE_GAP = 8 * MM;
export const COVER_DATE_SIZE = 11;
/** The date's baseline stands this far above the bottom band (`band-bottom-mm`). */
export const COVER_DATE_LIFT = 10 * MM;
/** Line spacing as a multiple of the text size. */
const LINE_SPACING = 1.2;
const ELLIPSIS = '…';

/** The label the cover has in a viewer's page list. */
export const COVER_LABEL = 'Cover';

// --- Options -------------------------------------------------------------------------------------

/** Called for each warning; a call with the same `key` as an earlier one is dropped by the caller. */
export type CoverWarn = (key: string, warning: StampWarning) => void;

export interface CoverOptions {
  /** Visible size of the PDF's page 1, points. The cover has this size and no rotation. */
  size: { width: number; height: number };
  /** Insert position; 0 for the stamp. Page labels are only maintained for 0. */
  index: number;
  /** Receives the placeholder and character warnings of the cover's text and the labels warning. */
  warn?: CoverWarn;
  /**
   * Objects the caller already embedded in `doc`, so they are not embedded twice. A missing member is
   * embedded from `assets` and the kit.
   */
  shared?: {
    font?: PDFFont;
    boldFont?: PDFFont;
    /** The logo; null for none. */
    logo?: PDFImage | null;
    /** The watermark image; null for none. */
    watermarkImage?: PDFImage | null;
  };
}

// --- Text ----------------------------------------------------------------------------------------

/**
 * Fills the placeholders of one cover field and encodes it for the standard fonts. On the cover
 * `{page}` is empty and `{pages}` is the PDF's own page count. Collapses whitespace; '' for nothing.
 */
function fillCoverText(
  slotName: string,
  template: string | undefined,
  ctx: StampContext,
  pageCount: number,
  warn: CoverWarn,
): string {
  if (typeof template !== 'string' || template.trim() === '') return '';
  const filled = fillPlaceholders(template.replace(/\{page\}/g, ''), { ...ctx, page: 0, pages: pageCount });
  for (const ph of filled.unknown) {
    warn(`unknown:${slotName}:${ph}`, {
      code: 'unknown-placeholder',
      message: `Unknown placeholder ${ph} in ${slotName}; it is printed as written.`,
    });
  }
  const encoded = toWinAnsi(filled.text);
  if (encoded.replaced.length > 0) {
    warn(`chars:${slotName}:${encoded.replaced.join('')}`, {
      code: 'unsupported-characters',
      message:
        `${slotName}: characters the standard PDF fonts cannot draw were replaced with "?": ` +
        `${encoded.replaced.join(' ')}`,
    });
  }
  return encoded.text.replace(/\s+/g, ' ').trim();
}

/** Breaks `text` into lines no wider than `maxWidth`; a word wider than a line is broken inside. */
function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const width = (s: string) => font.widthOfTextAtSize(s, size);
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (word === '') continue;
    let rest = word;
    while (width(rest) > maxWidth && rest.length > 1) {
      if (line) {
        lines.push(line);
        line = '';
      }
      let n = rest.length - 1;
      while (n > 1 && width(rest.slice(0, n)) > maxWidth) n--;
      lines.push(rest.slice(0, n));
      rest = rest.slice(n);
    }
    const candidate = line ? `${line} ${rest}` : rest;
    if (line && width(candidate) > maxWidth) {
      lines.push(line);
      line = rest;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** The line with "…" at its end, trimmed so that it still fits. */
function withEllipsis(line: string, font: PDFFont, size: number, maxWidth: number): string {
  let s = line.trimEnd();
  while (s.length > 0 && font.widthOfTextAtSize(s + ELLIPSIS, size) > maxWidth) s = s.slice(0, -1).trimEnd();
  return s + ELLIPSIS;
}

/** At most `maxLines` lines; when the text needs more, the last line ends with "…". */
function limitLines(lines: string[], maxLines: number, font: PDFFont, size: number, maxWidth: number): string[] {
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  kept[maxLines - 1] = withEllipsis(kept[maxLines - 1]!, font, size, maxWidth);
  return kept;
}

export interface TitleLayout {
  lines: string[];
  size: number;
}

/**
 * Lays the title out: at most 4 lines at 28 pt; a longer title shrinks in 2 pt steps down to 16 pt and
 * is then cut with "…". Exported for tests.
 */
export function layoutCoverTitle(text: string, font: PDFFont, maxWidth: number): TitleLayout {
  let lines: string[] = [];
  for (let size = COVER_TITLE_SIZE; size >= COVER_TITLE_MIN_SIZE; size -= COVER_TITLE_STEP) {
    lines = wrapText(text, font, size, maxWidth);
    if (lines.length <= COVER_TITLE_MAX_LINES) return { lines, size };
  }
  return {
    lines: limitLines(lines, COVER_TITLE_MAX_LINES, font, COVER_TITLE_MIN_SIZE, maxWidth),
    size: COVER_TITLE_MIN_SIZE,
  };
}

// --- The page ------------------------------------------------------------------------------------

function color(hex: string): Color {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

/**
 * Inserts the cover page into `doc` at `options.index` and returns it. Draws, from the top: the logo,
 * the title, the subtitle; the date stands above the bottom band. The watermark goes first, so the
 * text sits on top of it. With `index` 0 it also adds the page labels (see `addCoverPageLabels`).
 */
export async function createCoverPage(
  doc: PDFDocument,
  kit: Kit,
  assets: StampAssets,
  ctx: StampContext,
  options: CoverOptions,
): Promise<PDFPage> {
  const warn: CoverWarn = options.warn ?? (() => undefined);
  const { width, height } = options.size;
  const pageCount = doc.getPageCount(); // the PDF's own pages, before the cover goes in
  const shared = options.shared ?? {};

  const names = FONT_NAMES[kit.font] ?? FONT_NAMES.helvetica;
  const font = shared.font ?? (await doc.embedFont(names.regular));
  const boldFont = shared.boldFont ?? (await doc.embedFont(names.bold));

  let logo: PDFImage | null = null;
  if (shared.logo !== undefined) logo = shared.logo;
  else if (assets.logo && assets.logo.length > 0 && kit['logo-position'] !== 'none') {
    const type = sniffImage(assets.logo) ?? assets.logoType;
    try {
      logo = type === 'jpg' ? await doc.embedJpg(assets.logo) : await doc.embedPng(assets.logo);
    } catch {
      logo = null; // the stamp reports an unreadable logo; the cover just goes without
    }
  }
  let watermarkImage: PDFImage | null;
  if (shared.watermarkImage !== undefined) watermarkImage = shared.watermarkImage;
  else {
    const embedWarnings: StampWarning[] = [];
    watermarkImage = await embedWatermarkImage(
      doc,
      kit,
      assets.watermarkImage,
      assets.watermarkImage ? (sniffImage(assets.watermarkImage) ?? assets.watermarkImageType) : undefined,
      embedWarnings,
    );
    for (const w of embedWarnings) warn(`${w.code}:${w.message}`, w);
  }

  const page = doc.insertPage(options.index, [width, height]);
  // No rotation, and no box that a page tree node could hand down: the cover is exactly this size.
  page.setRotation(degrees(0));
  page.setMediaBox(0, 0, width, height);
  page.setCropBox(0, 0, width, height);

  // The stamp mark (ADR-0010) opens the cover's only content stream, before the watermark.
  writeStampMark(page, 'Cover');

  // The watermark under everything else; page 1's own first-page rule does not apply to the cover.
  if (watermarkShown(kit, false)) {
    const text = usesWatermarkImage(kit) ? '' : fillCoverText('watermark-text', kit['watermark-text'], ctx, pageCount, warn);
    drawWatermark({ page, frame: pageFrame({ x: 0, y: 0, width, height }, 0), kit, image: watermarkImage, text, font: boldFont });
  }

  // Text is centered on the page and wrapped inside both side bands.
  const left = kit['band-left-mm'] * MM;
  const right = width - kit['band-right-mm'] * MM;
  const half = Math.min(width / 2 - left, right - width / 2);
  const maxWidth = half > 10 * MM ? 2 * half : width; // bands wider than the page: use the whole width
  const centerX = width / 2;

  let top: number; // the top of the next block of text
  if (logo) {
    const scale = Math.min(1, maxWidth / ((logo.width * COVER_LOGO_HEIGHT) / logo.height));
    const logoH = COVER_LOGO_HEIGHT * scale;
    const logoW = (logo.width * logoH) / logo.height;
    const logoTop = height * (1 - COVER_LOGO_TOP);
    page.drawImage(logo, { x: centerX - logoW / 2, y: logoTop - logoH, width: logoW, height: logoH });
    top = logoTop - logoH - COVER_LOGO_GAP;
  } else {
    top = height * (1 - COVER_TITLE_TOP);
  }

  const drawLines = (lines: string[], size: number, f: PDFFont, c: Color) => {
    const ascent = f.heightAtSize(size, { descender: false });
    lines.forEach((line, i) => {
      const w = f.widthOfTextAtSize(line, size);
      page.drawText(line, { x: centerX - w / 2, y: top - i * size * LINE_SPACING - ascent, size, font: f, color: c });
    });
    top -= lines.length * size * LINE_SPACING;
  };

  const title = fillCoverText('cover-title', kit['cover-title'], ctx, pageCount, warn);
  if (title) {
    const layout = layoutCoverTitle(title, boldFont, maxWidth);
    drawLines(layout.lines, layout.size, boldFont, color(kit['color-primary']));
    top -= COVER_SUBTITLE_GAP;
  }

  const secondary = color(kit['color-secondary']);
  const subtitle = fillCoverText('cover-subtitle', kit['cover-subtitle'], ctx, pageCount, warn);
  if (subtitle) {
    const wrapped = wrapText(subtitle, font, COVER_SUBTITLE_SIZE, maxWidth);
    drawLines(limitLines(wrapped, COVER_SUBTITLE_MAX_LINES, font, COVER_SUBTITLE_SIZE, maxWidth), COVER_SUBTITLE_SIZE, font, secondary);
  }

  const date = fillCoverText('cover-date', kit['cover-date'], ctx, pageCount, warn);
  if (date) {
    const w = font.widthOfTextAtSize(date, COVER_DATE_SIZE);
    page.drawText(date, {
      x: centerX - w / 2,
      y: kit['band-bottom-mm'] * MM + COVER_DATE_LIFT,
      size: COVER_DATE_SIZE,
      font,
      color: secondary,
    });
  }

  if (options.index === 0) addCoverPageLabels(doc, warn);
  return page;
}

// --- Page labels ---------------------------------------------------------------------------------

/** Warning for page labels the cover could not be added to. They belong to the whole document, so no page is named. */
const LABELS_WARNING: StampWarning = {
  code: 'page-labels',
  message:
    'The page labels of this PDF are in a form the plugin does not update, so a viewer may show them one ' +
    'page off after the cover. The cover itself was added.',
};

/** The label of the cover: the text "Cover" and no number. */
function coverLabel(doc: PDFDocument): PDFObject {
  return doc.context.obj({ P: PDFString.of(COVER_LABEL) });
}

/** The label that restarts decimal numbering at 1 (the page after the cover). */
function decimalLabel(doc: PDFDocument): PDFObject {
  return doc.context.obj({ S: PDFName.of('D'), St: 1 });
}

/**
 * Makes a viewer show the cover apart from the rest ("Cover, 1, 2, ...") after the cover went in at
 * index 0 (TRD §5.5.9).
 * - No `/PageLabels`: adds `0 → /P (Cover)` and `1 → /S /D /St 1`.
 * - A flat `/Nums` list: every key moves up by one, the cover label comes first, and when the old
 *   list had no label for its page 0 the decimal label covers the pages up to the first old key, so
 *   they keep the numbers they had.
 * - A tree with `/Kids`, or a list that cannot be read: left alone, with one `page-labels` warning.
 */
export function addCoverPageLabels(doc: PDFDocument, warn: CoverWarn = () => undefined): void {
  const key = PDFName.of('PageLabels');
  const catalog = doc.catalog;
  const raw = catalog.get(key);
  const root = raw === undefined ? undefined : doc.context.lookup(raw);
  const leave = () => warn('page-labels', LABELS_WARNING);

  if (root === undefined || root === PDFNull) {
    catalog.set(key, doc.context.obj({ Nums: [0, coverLabel(doc), 1, decimalLabel(doc)] }));
    return;
  }
  if (!(root instanceof PDFDict)) return leave();
  if (root.get(PDFName.of('Kids')) !== undefined) return leave();
  const nums = root.lookup(PDFName.of('Nums'));
  if (nums === undefined) {
    // An empty tree labels nothing; it is the same as no tree.
    catalog.set(key, doc.context.obj({ Nums: [0, coverLabel(doc), 1, decimalLabel(doc)] }));
    return;
  }
  if (!(nums instanceof PDFArray) || nums.size() % 2 !== 0) return leave();

  const entries: PDFObject[] = [];
  for (let i = 0; i < nums.size(); i += 2) {
    const k = doc.context.lookup(nums.get(i));
    if (!(k instanceof PDFNumber)) return leave();
    entries.push(PDFNumber.of(k.asNumber() + 1), nums.get(i + 1));
  }
  const firstKey = entries.length > 0 ? (entries[0] as PDFNumber).asNumber() : Infinity;
  const head: PDFObject[] = [PDFNumber.of(0), coverLabel(doc)];
  if (firstKey !== 1) head.push(PDFNumber.of(1), decimalLabel(doc));
  // Edit the existing root in place. `PDFContext.assign` on an existing ref is not tracked by an
  // incremental save (the signed path), so replacing an indirect `/PageLabels` that way would be
  // dropped from the increment (docs/LESSONS.md). A direct root is replaced through the catalog.
  const shifted = doc.context.obj([...head, ...entries]);
  if (raw instanceof PDFRef) root.set(PDFName.of('Nums'), shifted);
  else catalog.set(key, doc.context.obj({ Nums: shifted }));
}
