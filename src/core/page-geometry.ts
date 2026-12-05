// Reads where a page is and how a viewer shows it. Shared by the stamp (target pages) and the
// letterhead (template pages). PURE: no Obsidian, Node or DOM APIs.
import { PDFName, PDFNumber, type PDFObject, type PDFPage } from '@cantoo/pdf-lib';
import { effectiveBox, pageFrame, type PageBox, type PageFrame } from './layout';

const ZERO_BOX: PageBox = { x: 0, y: 0, width: 0, height: 0 };

/**
 * Where the page is and how it shows: the effective box (CropBox ∩ MediaBox), the `/Rotate` as
 * pdf.js reads it and the `/UserUnit`. A box the library cannot read counts as missing.
 */
export function readPageGeometry(page: PDFPage): { frame: PageFrame; userUnit: number } {
  const read = (get: () => PageBox): PageBox | undefined => {
    try {
      return get();
    } catch {
      return undefined;
    }
  };
  const box = effectiveBox(read(() => page.getMediaBox()) ?? ZERO_BOX, read(() => page.getCropBox()));
  // Read without type checks that throw: pdf.js counts anything that is not a number as missing.
  const numberOf = (value: PDFObject | undefined): number | undefined => {
    const resolved = value === undefined ? undefined : page.doc.context.lookup(value);
    return resolved instanceof PDFNumber ? resolved.asNumber() : undefined;
  };
  const rotate = numberOf(page.node.getInheritableAttribute(PDFName.of('Rotate'))) ?? 0; // inherited
  const unit = numberOf(page.node.get(PDFName.of('UserUnit'))); // not inherited
  return {
    frame: pageFrame(box, rotate),
    userUnit: unit !== undefined && unit > 0 ? unit : 1,
  };
}
