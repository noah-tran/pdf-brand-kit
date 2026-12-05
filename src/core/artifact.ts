// Marks the stamp's own drawing as an artifact (D24, TRD §5.5.11): `/Artifact BMC … EMC` around
// every drawing operation. Assistive technology then skips the stamp in tagged PDFs, and the
// structure tree of the original content is untouched (the marker has no MCID and no tag).
// PURE: no Obsidian, Node or DOM APIs.
import { beginMarkedContent, endMarkedContent, type PDFPage } from '@cantoo/pdf-lib';

/**
 * Runs `draw` with its operators wrapped in one `/Artifact BMC … EMC` pair on `page`. The pair is
 * closed even when `draw` throws, so a failed stamp never leaves an open marked-content sequence.
 * Call it only when `draw` is certain to draw something: it does not emit an empty pair on purpose.
 */
export function drawAsArtifact(page: PDFPage, draw: () => void): void {
  page.pushOperators(beginMarkedContent('Artifact'));
  try {
    draw();
  } finally {
    page.pushOperators(endMarkedContent());
  }
}
