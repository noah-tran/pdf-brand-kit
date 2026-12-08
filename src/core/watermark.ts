// The watermark (F18): a text or an image, centered on the visible page, rotated and see-through.
// PURE: no Obsidian, Node or DOM APIs. Drawn by stamp.ts once per page, under header and footer.
import { degrees, rgb, type PDFDocument, type PDFFont, type PDFImage, type PDFPage } from '@cantoo/pdf-lib';
import { drawAsArtifact } from './artifact';
import { hexToRgb01 } from './color';
import { rotateVector, toUser, toUserAngle, type PageFrame } from './layout';
import type { Kit, StampWarning } from './types';

/** True when the kit's watermark is an image. The image replaces the text (D19). */
export function usesWatermarkImage(kit: Kit): boolean {
  return kit['watermark-image'] !== '';
}

/**
 * True when this page gets a watermark at all: the kit turns it on, and page 1 keeps it unless
 * `first-page-watermark` is off. `isFirst` means the PDF's own first page.
 */
export function watermarkShown(kit: Kit, isFirst: boolean): boolean {
  return kit.watermark && (!isFirst || kit['first-page-watermark']);
}

/**
 * Embeds the watermark image once for the whole document. Returns null when the kit has no
 * watermark image, the image is missing (the caller already noted that) or it cannot be read; the
 * last case adds a warning. No watermark is drawn without the image, not even the text.
 */
export async function embedWatermarkImage(
  doc: PDFDocument,
  kit: Kit,
  bytes: Uint8Array | undefined,
  type: 'png' | 'jpg' | undefined,
  warnings: StampWarning[],
): Promise<PDFImage | null> {
  if (!kit.watermark || !usesWatermarkImage(kit) || !bytes || bytes.length === 0) return null;
  try {
    return type === 'jpg' ? await doc.embedJpg(bytes) : await doc.embedPng(bytes);
  } catch {
    warnings.push({
      code: 'watermark-image',
      message: `The watermark image could not be read as a PNG or JPG file, so no watermark was drawn: ${kit['watermark-image']}`,
      file: { key: 'watermark-image', path: kit['watermark-image'], reason: 'not-decodable' },
    });
    return null;
  }
}

export interface WatermarkInput {
  page: PDFPage;
  frame: PageFrame;
  kit: Kit;
  /** The embedded image; null when the kit has none or it could not be loaded. */
  image: PDFImage | null;
  /** The text with placeholders filled and encoded; '' for nothing. Used only without an image. */
  text: string;
  /** Bold font for the text watermark. */
  font: PDFFont;
}

/** Draws the watermark of one page. Does nothing when there is nothing to draw. */
export function drawWatermark({ page, frame, kit, image, text, font }: WatermarkInput): void {
  const angle = kit['watermark-angle'];
  const opacity = kit['watermark-opacity'];
  const cx = frame.width / 2;
  const cy = frame.height / 2;

  if (usesWatermarkImage(kit)) {
    if (!image) return;
    // Width is a share of the visible width, the height follows the image's own aspect ratio.
    const width = (frame.width * kit['watermark-image-width-pct']) / 100;
    const height = (width * image.height) / image.width;
    // pdf-lib turns the image around its bottom-left corner, so start from that corner of the
    // turned image to leave its center on the page center.
    const corner = rotateVector(-width / 2, -height / 2, angle);
    const p = toUser(frame, cx + corner.x, cy + corner.y);
    drawAsArtifact(page, () =>
      page.drawImage(image, {
        x: p.x,
        y: p.y,
        width,
        height,
        rotate: degrees(toUserAngle(frame, angle)),
        opacity,
      }),
    );
    return;
  }

  if (!text) return;
  const size = kit['watermark-size'];
  const w = font.widthOfTextAtSize(text, size);
  const off = rotateVector(-w / 2, -size * 0.35, angle);
  const p = toUser(frame, cx + off.x, cy + off.y);
  const { r, g, b } = hexToRgb01(kit['watermark-color']);
  drawAsArtifact(page, () =>
    page.drawText(text, {
      x: p.x,
      y: p.y,
      size,
      font,
      color: rgb(r, g, b),
      rotate: degrees(toUserAngle(frame, angle)),
      opacity,
    }),
  );
}
