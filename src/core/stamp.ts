// Stamp a kit (watermark, header, footer, logo, page numbers) onto an existing
// PDF. PURE: bytes in, bytes out; no Obsidian, Node or DOM APIs.
import {
  EncryptedPDFError,
  PDFDocument,
  PDFArray,
  PDFName,
  PDFNull,
  degrees,
  rgb,
  type Color,
  type PDFFont,
  type PDFImage,
  type PDFPage,
} from '@cantoo/pdf-lib';
import { drawAsArtifact } from './artifact';
import { bandFitWarnings, bandItemsCollide, type BandItemBox } from './band-fit';
import { coverPageCount, createCoverPage } from './cover';
import { hexToRgb01 } from './color';
import { inspectEncryption, lostEncryption, unsupportedEncryptionInfo } from './encryption';
import { MM, slotX, toUser, toUserAngle } from './layout';
import { FONT_NAMES } from './fonts';
import { sniffImage } from './image';
import { KitFileError } from './kit-files';
import {
  drawLetterheadOver,
  drawLetterheadUnder,
  embedLetterhead,
  letterheadKey,
  placeLetterhead,
  sizeWarning,
  skippedWarning,
  type LetterheadKey,
  type LetterheadTemplate,
} from './letterhead';
import { readPageGeometry } from './page-geometry';
import {
  HEADER_RULE_DEPTH,
  RULE_GAP,
  RULE_THICKNESS,
  SLOTS,
  formatPageList,
  planPage,
  templateShown,
  type BandName,
  type BandPlan,
  type PagePlan,
} from './page-plan';
import { fillPlaceholders } from './placeholders';
import { applyShrink, createShrinkState, planShrink, shrinkDestinations, shrinkReserves } from './shrink';
import { NO_SIGNATURES, detectSignatures, isSigned } from './signatures';
import { writeStampMark } from './stamp-mark';
import type {
  Kit,
  PreflightResult,
  SignatureInfo,
  StampAssets,
  StampContext,
  StampOptions,
  StampResult,
  StampWarning,
} from './types';
import { drawWatermark, embedWatermarkImage, usesWatermarkImage, watermarkShown } from './watermark';
import { toWinAnsi } from './winansi';

const LOGO_GAP = 2 * MM;

function color(hex: string): Color {
  const { r, g, b } = hexToRgb01(hex);
  return rgb(r, g, b);
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Deletes a page's `/Annots` when it is neither an array nor null and returns true. The library's
 * `PDFPageLeaf.normalize()` (every draw call, and the shrink) reads the key with a type check that
 * throws on anything else. pdf.js counts such a value as no annotations, so nothing a reader shows is
 * lost. A missing key, null, an array and a dangling reference are left alone (the library copes).
 */
function dropUnreadableAnnots(page: PDFPage): boolean {
  const key = PDFName.of('Annots');
  const raw = page.node.get(key);
  if (raw === undefined) return false;
  const value = page.doc.context.lookup(raw);
  if (value === undefined || value instanceof PDFArray || value === PDFNull) return false;
  page.node.delete(key);
  return true;
}

/**
 * `updateMetadata: false` keeps Producer, ModDate and the rest of Info untouched. `throwOnInvalidObject`
 * makes a truncated or damaged file fail here, instead of being "repaired" into a stamped file with
 * missing page content.
 */
const LOAD_OPTIONS = { updateMetadata: false, throwOnInvalidObject: true } as const;

/**
 * Called after a strict load failed. An encrypted file fails the strict load on its scrambled
 * objects before the library reports the encryption, so ask a lenient load what is wrong.
 */
async function isEncryptedPdf(input: Uint8Array): Promise<boolean> {
  try {
    await PDFDocument.load(input, { updateMetadata: false });
    return false;
  } catch (e) {
    return e instanceof EncryptedPDFError;
  }
}

/** Cheap pre-checks before stamping. Never throws. */
/** User-facing message for a PDF that the strict loader rejects as damaged or unreadable. */
export const UNREADABLE_PDF_MESSAGE =
  'Could not read this PDF. Try re-saving or printing it to a new PDF, then stamp that file.';

/** Detection never fails a preflight: an odd form structure just reads as unsigned. */
function safeDetectSignatures(doc: PDFDocument): SignatureInfo {
  try {
    return detectSignatures(doc);
  } catch {
    return NO_SIGNATURES;
  }
}

export async function preflight(input: Uint8Array): Promise<PreflightResult> {
  try {
    const doc = await PDFDocument.load(input, LOAD_OPTIONS);
    if (lostEncryption(doc, input)) {
      return { encrypted: false, encryption: null, pageCount: 0, title: null, signatures: NO_SIGNATURES, error: UNREADABLE_PDF_MESSAGE };
    }
    const title = doc.getTitle()?.trim();
    return {
      encrypted: false,
      encryption: null,
      pageCount: doc.getPageCount(),
      title: title ? title : null,
      signatures: safeDetectSignatures(doc),
      error: null,
    };
  } catch (e) {
    if (e instanceof EncryptedPDFError || (await isEncryptedPdf(input))) {
      let pageCount = 0;
      try {
        const doc = await PDFDocument.load(input, { updateMetadata: false, ignoreEncryption: true });
        pageCount = doc.getPageCount();
      } catch {
        // page count stays 0: an encrypted file is rejected anyway
      }
      const encryption = (await inspectEncryption(input)) ?? unsupportedEncryptionInfo();
      return { encrypted: true, encryption, pageCount, title: null, signatures: NO_SIGNATURES, error: null };
    }
    return { encrypted: false, encryption: null, pageCount: 0, title: null, signatures: NO_SIGNATURES, error: errorMessage(e) };
  }
}

/**
 * Strict load, with the error mapping the dialog shows. `incremental` loads with change tracking
 * (`forIncrementalUpdate`), so `save()` appends the changes and keeps the input bytes as a prefix.
 */
async function loadForStamp(input: Uint8Array, incremental: boolean): Promise<PDFDocument> {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(input, incremental ? { ...LOAD_OPTIONS, forIncrementalUpdate: true } : LOAD_OPTIONS);
  } catch (e) {
    if (e instanceof EncryptedPDFError || (await isEncryptedPdf(input))) {
      throw new Error('This PDF is encrypted. Remove the password protection and try again.', { cause: e });
    }
    throw new Error(UNREADABLE_PDF_MESSAGE, { cause: e });
  }
  // Checked on every load, so it covers the document that is actually stamped (also the reload with
  // change tracking for signed inputs).
  if (lostEncryption(doc, input)) throw new Error(UNREADABLE_PDF_MESSAGE);
  return doc;
}

/** Chunk size of the backwards `startxref` search, and the bytes read past a chunk end to finish a match. */
const XREF_SCAN_CHUNK = 64 * 1024;
const XREF_SCAN_LOOKAHEAD = 64;

/**
 * True when the newest cross-reference section of the file is a classic `xref` table, false when it
 * is a cross-reference stream. When it cannot be told, true: a classic table is read by every tool.
 * The incremental update is written in the same form, so a file stays as readable for old tools as
 * it was.
 */
export function usesClassicXref(input: Uint8Array): boolean {
  const latin1 = new TextDecoder('latin1');
  const marker = 'startxref';
  // Walk back from the end in chunks (junk after %%EOF can be any size) to the last `startxref` with
  // a number behind it that points at a table or a stream object. A match that straddles a chunk
  // border is read through the extra bytes taken past the chunk end.
  for (let end = input.length; end > 0; end -= XREF_SCAN_CHUNK) {
    const start = Math.max(0, end - XREF_SCAN_CHUNK);
    const text = latin1.decode(input.subarray(start, Math.min(input.length, end + XREF_SCAN_LOOKAHEAD)));
    // Only matches that begin inside this chunk; later ones were looked at in an earlier round.
    let at = text.lastIndexOf(marker, end - start - 1);
    for (; at >= 0; at = at > 0 ? text.lastIndexOf(marker, at - 1) : -1) {
      const digits = /^\s*(\d+)/.exec(text.slice(at + marker.length, at + marker.length + 32))?.[1];
      const offset = digits === undefined ? NaN : Number.parseInt(digits, 10);
      if (!Number.isFinite(offset) || offset >= input.length) continue;
      const head = latin1.decode(input.subarray(offset, offset + 32));
      if (/^\s*xref/.test(head)) return true;
      // An indirect object ("12 0 obj") is a cross-reference stream.
      if (/^\s*\d+\s+\d+\s+obj/.test(head)) return false;
    }
  }
  return true;
}

export async function stampPdf(
  input: Uint8Array,
  kit: Kit,
  assets: StampAssets,
  ctx: StampContext,
  options: StampOptions = {},
): Promise<StampResult> {
  // Incremental save (D14, TRD §5.5.5): `true` forces it, `false` forbids it (a protected input that
  // was unlocked is rewritten, so its caller passes false) and undefined means "when the input is
  // signed or certified". Unsigned inputs keep the full rewrite, byte for byte.
  let incremental = options.incremental === true;
  let doc = await loadForStamp(input, incremental);
  if (options.incremental === undefined && isSigned(safeDetectSignatures(doc))) {
    // The signed revision must stay an exact prefix of the output: parse again with change tracking.
    incremental = true;
    doc = await loadForStamp(input, true);
  }

  const warnings: StampWarning[] = [];
  const warned = new Set<string>();
  const warnOnce = (key: string, warning: StampWarning) => {
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push(warning);
  };

  const names = FONT_NAMES[kit.font] ?? FONT_NAMES.helvetica;
  const font = await doc.embedFont(names.regular);
  const boldFont = await doc.embedFont(names.bold);

  let logo: PDFImage | null = null;
  if (assets.logo && assets.logo.length > 0 && kit['logo-position'] !== 'none') {
    const type = sniffImage(assets.logo) ?? assets.logoType;
    try {
      logo = type === 'jpg' ? await doc.embedJpg(assets.logo) : await doc.embedPng(assets.logo);
    } catch (e) {
      throw new KitFileError(
        `The logo could not be read as a PNG or JPG image: ${errorMessage(e)}`,
        { key: 'logo', path: kit.logo, reason: 'not-decodable' },
        { cause: e },
      );
    }
  }
  // Width of a string as drawText writes it: one plain Tj, so no kerning pairs. The font's
  // widthOfTextAtSize applies pair kerning and reports less; slot positions keep using it (the
  // layout must not move), the fit check uses this one. Memoized per string and size.
  const drawnWidths = new Map<string, number>();
  const drawnWidth = (t: string, size: number): number => {
    const key = `${size}|${t}`;
    let width = drawnWidths.get(key);
    if (width === undefined) {
      width = 0;
      for (const ch of t) width += font.widthOfTextAtSize(ch, size);
      drawnWidths.set(key, width);
    }
    return width;
  };
  const logoH = (kit['logo-height-mm'] ?? 8) * MM;
  const logoW = logo ? (logo.width * logoH) / logo.height : 0;

  const watermarkImage = await embedWatermarkImage(
    doc,
    kit,
    assets.watermarkImage,
    assets.watermarkImage ? (sniffImage(assets.watermarkImage) ?? assets.watermarkImageType) : undefined,
    warnings,
  );

  const primary = color(kit['color-primary']);
  const secondary = color(kit['color-secondary']);
  const pages = doc.getPages();
  const total = pages.length;

  // Letterhead (ADR-0008): each template a page really uses is embedded once, whatever the page
  // count. A template that cannot be used is skipped with a warning naming the reason; one that is
  // missing was already noted where the file is read.
  const letterheadFit = kit['letterhead-fit'];
  const letterheadLayer = kit['letterhead-layer'];
  const letterheads: Record<LetterheadKey, LetterheadTemplate | null> = { later: null, first: null };
  const needed = new Set([letterheadKey(kit, true), total > 1 ? letterheadKey(kit, false) : null]);
  // The same file for both keys is one template: embedded once, and a problem with it is said once.
  const sameFile = kit.letterhead !== '' && kit.letterhead === kit['letterhead-first'];
  for (const [key, path, bytes, name] of [
    ['later', kit.letterhead, sameFile ? (assets.letterhead ?? assets.letterheadFirst) : assets.letterhead, 'Letterhead'],
    ['first', kit['letterhead-first'], assets.letterheadFirst, 'LetterheadFirst'],
  ] as const) {
    if (path === '' || bytes === undefined || (sameFile && key === 'first')) continue;
    if (!needed.has(key) && !(sameFile && needed.has('first'))) continue;
    const embedded = await embedLetterhead(doc, bytes, name);
    letterheads[key] = embedded.template;
    if (sameFile) letterheads.first = embedded.template;
    if (embedded.failed) warnings.push(skippedWarning(path, embedded.failed, key === 'first'));
  }
  const letterheadSizePages: number[] = [];

  const userUnitPages: number[] = [];
  const bandFitPages: Record<BandName, number[]> = { header: [], footer: [] };

  // Before anything is drawn or shrunk: both reach `normalize()`, which throws on a non-array /Annots.
  const annotPages = pages.flatMap((page, i) => (dropUnreadableAnnots(page) ? [i + 1] : []));
  if (annotPages.length > 0) {
    const list = formatPageList(annotPages);
    warnings.push({
      code: 'annots',
      message: `${list.charAt(0).toUpperCase()}${list.slice(1)}: an unreadable annotation list was removed.`,
      pages: annotPages,
    });
  }

  const geometries = pages.map(readPageGeometry);
  // One plan per page: the frame, the numbering and the band extents all drawing below reads.
  const planOf = (index: number): PagePlan =>
    planPage({
      kit,
      frame: geometries[index]!.frame,
      pageNumber: index + 1,
      pageCount: total,
      userUnit: geometries[index]!.userUnit,
      hasLogo: logo !== null,
      logoHeight: logoH,
      textHeight: (size) => font.heightAtSize(size, { descender: false }),
    });

  // Shrink (ADR-0007): the reserves are decided once for the whole document, so pages of one size
  // share one scale. The stamp is drawn after the wrap and keeps its size.
  const shrink = kit['shrink-content']
    ? planShrink(
        geometries.map((g) => g.frame),
        shrinkReserves(kit, pages.map((_, i) => planOf(i)), HEADER_RULE_DEPTH),
      )
    : null;
  const shrinkState = createShrinkState();
  if (shrink) warnings.push(...shrink.warnings);

  pages.forEach((page, index) => {
    const geometry = geometries[index]!;
    const frame = geometry.frame;
    if (geometry.userUnit !== 1) userUnitPages.push(index + 1);
    const plan = planOf(index);
    const shrinkMap = shrink?.maps[index];
    if (shrinkMap) applyShrink(doc, page, frame, shrinkMap, shrinkState);
    const pageNo = plan.pageNumber;

    // The letterhead goes in AFTER the shrink: `under` becomes the first content stream, in front of
    // the shrink's wrapper, so the shrink does not scale it. It is not part of the shrunk content.
    const letterheadKeyOfPage = letterheadKey(kit, plan.isFirst);
    const letterhead = letterheadKeyOfPage ? letterheads[letterheadKeyOfPage] : null;
    const placement = letterhead ? placeLetterhead(letterhead, frame, letterheadFit) : null;
    if (letterhead && placement) {
      if (placement.aspectMismatch) letterheadSizePages.push(pageNo);
      if (letterheadLayer === 'under') drawLetterheadUnder(page, letterhead, placement.matrix);
    }

    // The stamp mark (ADR-0010) opens the stamp stream of every page, whatever the kit draws on it. It
    // goes in here and not earlier: the first push creates the stamp stream at the end of /Contents,
    // and applyShrink has already put its closing Q before the last entry, which must stay the
    // library's own Q. Not later either: the letterhead `over` and the drawings come after it.
    writeStampMark(page, 'Page');
    const pageCtx = { ...ctx, page: pageNo, pages: total };

    /** Fill, strip and encode one slot template. Returns '' when the slot is not drawn. */
    const resolve = (slotName: string, template: string): string => {
      if (!templateShown(kit, template, plan.isFirst)) return '';
      const filled = fillPlaceholders(template, pageCtx);
      for (const ph of filled.unknown) {
        warnOnce(`unknown:${slotName}:${ph}`, {
          code: 'unknown-placeholder',
          message: `Unknown placeholder ${ph} in ${slotName}; it is printed as written.`,
          page: pageNo,
        });
      }
      const encoded = toWinAnsi(filled.text);
      if (encoded.replaced.length > 0) {
        warnOnce(`chars:${slotName}:${encoded.replaced.join('')}`, {
          code: 'unsupported-characters',
          message:
            `${slotName}: characters the standard PDF fonts cannot draw were replaced with "?": ` +
            `${encoded.replaced.join(' ')}`,
          page: pageNo,
        });
      }
      return encoded.text.trim() === '' ? '' : encoded.text;
    };

    const text = (s: string, vx: number, vy: number, size: number, f: PDFFont, c: Color) => {
      const p = toUser(frame, vx, vy);
      drawAsArtifact(page, () =>
        page.drawText(s, {
          x: p.x,
          y: p.y,
          size,
          font: f,
          color: c,
          rotate: degrees(toUserAngle(frame, 0)),
        }),
      );
    };

    // Letterhead over the content comes first in the stamp: under the watermark, header and footer.
    if (letterhead && placement && letterheadLayer === 'over') drawLetterheadOver(page, letterhead, placement.matrix);

    // Watermark first, so header and footer sit on top of it.
    if (watermarkShown(kit, plan.isFirst)) {
      const wmText = usesWatermarkImage(kit) ? '' : resolve('watermark-text', kit['watermark-text']);
      drawWatermark({ page, frame, kit, image: watermarkImage, text: wmText, font: boldFont });
    }

    const drawLogo = (vx: number, vy: number) => {
      if (!logo) return;
      const p = toUser(frame, vx, vy);
      drawAsArtifact(page, () =>
        page.drawImage(logo, {
          x: p.x,
          y: p.y,
          width: logoW,
          height: logoH,
          rotate: degrees(toUserAngle(frame, 0)),
        }),
      );
    };

    /** Draw one row of three slots from the page plan; returns true when anything was drawn. */
    const drawRow = (band: BandPlan, c: Color): boolean => {
      const ascent = font.heightAtSize(band.size, { descender: false });
      const baseline = band.rowBottom + (band.rowHeight - ascent) / 2;
      let drew = false;
      const boxes: BandItemBox[] = [];
      for (const slot of SLOTS) {
        if (!band.slotUsed[slot]) continue;
        const key = band.slotKeys[slot];
        const t = resolve(key, kit[key]);
        if (!t) continue;
        const w = font.widthOfTextAtSize(t, band.size);
        let x = slotX(frame, slot, w, plan.bandLeftMm, plan.bandRightMm);
        if (band.logo === 'left' && slot === 'left') x += logoW + LOGO_GAP;
        if (band.logo === 'right' && slot === 'right') x -= logoW + LOGO_GAP;
        text(t, x, baseline, band.size, font, c);
        boxes.push({ x, y: baseline, width: drawnWidth(t, band.size), height: ascent });
        drew = true;
      }
      if (band.logo) {
        const lx = band.logo === 'left' ? plan.left : plan.right - logoW;
        const ly = band.rowBottom + (band.rowHeight - logoH) / 2;
        drawLogo(lx, ly);
        boxes.push({ x: lx, y: ly, width: logoW, height: logoH });
        drew = true;
      }
      // Warning only: what was drawn stays as it is.
      if (bandItemsCollide(boxes, frame.width, frame.height)) bandFitPages[band.name].push(pageNo);
      return drew;
    };

    if (plan.header) {
      const drew = drawRow(plan.header, primary);
      if (drew && kit['header-rule']) {
        const y = plan.header.rowBottom - RULE_GAP;
        const a = toUser(frame, plan.left, y);
        const b = toUser(frame, plan.right, y);
        drawAsArtifact(page, () => page.drawLine({ start: a, end: b, thickness: RULE_THICKNESS, color: primary }));
      }
    }

    if (plan.footer) drawRow(plan.footer, secondary);
  });

  // Destinations point at pages that moved their content; they need every page's map.
  shrinkDestinations(doc, shrinkState);

  const sizeNote = sizeWarning(letterheadSizePages, letterheadFit);
  if (sizeNote) warnings.push(sizeNote);

  warnings.push(...bandFitWarnings(bandFitPages));

  if (userUnitPages.length > 0) {
    warnings.push({
      code: 'user-unit',
      message:
        `The page scale (/UserUnit) is not 1 on ${formatPageList(userUnitPages)}. ` +
        'The stamp is sized in normal units, so it may look larger or smaller in viewers that apply the scale.',
      // No `page`: the message lists the pages, and the dialog would prefix "Page N:" to it.
    });
  }

  // The cover goes in last (TRD §5.5.9): the pages above were planned, numbered and drawn as the PDF's
  // own, so it takes no part in their numbering, bands, shrink or letterhead. It shares the embedded
  // logo, fonts and watermark image, and has the watermark but no header, footer or page number.
  if (coverPageCount(kit, pages.length) === 1) {
    const first = geometries[0]!.frame;
    await createCoverPage(doc, kit, assets, ctx, {
      size: { width: first.width, height: first.height },
      index: 0,
      warn: warnOnce,
      shared: { font, boldFont, logo, watermarkImage },
    });
  }

  const bytes = incremental
    ? await doc.save({ updateFieldAppearances: false, addDefaultPage: false, useObjectStreams: !usesClassicXref(input) })
    : await doc.save({ updateFieldAppearances: false, addDefaultPage: false });
  return { bytes, warnings };
}

