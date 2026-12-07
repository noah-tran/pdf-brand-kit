// The stamp mark (ADR-0010): one empty artifact sequence with a private property list, written as the
// first operators of the stamp stream of every page the stamp processes and of every cover the plugin
// creates, so that a later version can recognize pages it has already stamped.
//
//   /Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC
//   EMC
//
// The bytes are the same in every file: nothing from the kit, the note or the file goes in, no date, no
// plugin version, no identifier. PURE: no Obsidian, Node or DOM APIs.
import { PDFOperator, PDFOperatorNames, endMarkedContent, type PDFPage } from '@cantoo/pdf-lib';

/** The private key: a four-letter developer prefix and a name (ISO 32000-1, Annex E). Frozen once released. */
export const STAMP_MARK_KEY = 'PDBK_Stamp';

/** Version of the mark's own format; it rises only when a field changes its meaning. */
export const STAMP_MARK_VERSION = 1;

/** `Page` is a page of the input, `Cover` is a page the plugin created. */
export type StampMarkRole = 'Page' | 'Cover';

/**
 * The operands of the mark's `BDC`, built only from the constants above. The library's operand type
 * has no dictionary, and a string operand is written as it is, so the property list goes in as text.
 */
export function stampMarkOperands(role: StampMarkRole): [string, string] {
  return ['/Artifact', `<< /${STAMP_MARK_KEY} << /V ${STAMP_MARK_VERSION} /Role /${role} >> >>`];
}

/**
 * Pushes the mark onto `page`. Call it where it must be the first thing in the stamp stream: for a
 * stamped page, after `applyShrink` and the letterhead `under` and before anything else is drawn, so
 * the first push creates the stamp stream and the mark opens it at `q` depth 0; for a cover, before
 * its first drawing.
 */
export function writeStampMark(page: PDFPage, role: StampMarkRole): void {
  page.pushOperators(PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, stampMarkOperands(role)), endMarkedContent());
}
