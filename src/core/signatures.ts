// Digital signature detection (F20, TRD §5.5.5). PURE: works on a loaded PDFDocument.
//
// It walks the raw object graph. It never calls `getForm()`: that adds an AcroForm to a PDF
// that has none and deletes XFA form data (TRD §5.1 item 4). Nothing here writes to the document.
import { PDFArray, PDFDict, PDFName, type PDFDocument, type PDFObject } from '@cantoo/pdf-lib';
import type { SignatureInfo } from './types';

export const NO_SIGNATURES: Readonly<SignatureInfo> = Object.freeze({ count: 0, certified: false });

/** Guards against absurd or hostile files: nesting depth and total fields visited. */
const MAX_DEPTH = 64;
const MAX_FIELDS = 100_000;

const FT = PDFName.of('FT');
const PARENT = PDFName.of('Parent');
const V = PDFName.of('V');
const KIDS = PDFName.of('Kids');
const FIELDS = PDFName.of('Fields');
const BYTE_RANGE = PDFName.of('ByteRange');

/** Reads `key` of `dict`, following a reference; undefined when missing or invalid (never throws). */
function lookup(dict: PDFDict, key: PDFName): PDFObject | undefined {
  try {
    return dict.lookup(key);
  } catch {
    return undefined;
  }
}

function readDict(dict: PDFDict, key: PDFName): PDFDict | undefined {
  const value = lookup(dict, key);
  return value instanceof PDFDict ? value : undefined;
}

function readArray(dict: PDFDict, key: PDFName): PDFArray | undefined {
  const value = lookup(dict, key);
  return value instanceof PDFArray ? value : undefined;
}

function readName(dict: PDFDict, key: PDFName): PDFName | undefined {
  const value = lookup(dict, key);
  return value instanceof PDFName ? value : undefined;
}

/** The /FT of the nearest ancestor that has one, following /Parent (depth-limited, loop-safe). */
function typeFromParents(field: PDFDict): string | undefined {
  const visited = new Set<PDFDict>([field]);
  let current = readDict(field, PARENT);
  for (let depth = 0; current && depth < MAX_DEPTH && !visited.has(current); depth++) {
    visited.add(current);
    const type = readName(current, FT);
    if (type) return type.decodeText();
    current = readDict(current, PARENT);
  }
  return undefined;
}

/**
 * Counts signed signature fields: `/FT /Sig` (own or inherited from a parent field) whose `/V` is a
 * dictionary with `/ByteRange`. Unsigned signature fields (no `/V`, or a `/V` without `/ByteRange`)
 * are ignored. A signature dictionary reachable from several fields counts once. `certified` is true
 * when the catalog's `/Perms` has a `/DocMDP` entry.
 */
export function detectSignatures(doc: PDFDocument): SignatureInfo {
  const catalog = doc.catalog;
  const perms = readDict(catalog, PDFName.of('Perms'));
  const certified = perms !== undefined && readDict(perms, PDFName.of('DocMDP')) !== undefined;

  const signatures = new Set<PDFDict>();
  const acroForm = readDict(catalog, PDFName.of('AcroForm'));
  if (acroForm) {
    const seen = new Set<PDFDict>();
    let visited = 0;
    const visit = (fields: PDFArray | undefined, inheritedType: string | undefined, depth: number): void => {
      if (!fields || depth > MAX_DEPTH) return;
      for (let i = 0; i < fields.size(); i++) {
        if (++visited > MAX_FIELDS) return;
        let field: PDFObject | undefined;
        try {
          field = fields.lookup(i);
        } catch {
          continue;
        }
        if (!(field instanceof PDFDict) || seen.has(field)) continue;
        seen.add(field);
        const own = readName(field, FT);
        // No own /FT and none passed down: the field may be listed before its parent (a malformed
        // /Fields order), so look the type up through its /Parent chain.
        const type = own ? own.decodeText() : (inheritedType ?? typeFromParents(field));
        if (type === 'Sig') {
          const value = readDict(field, V);
          if (value && readArray(value, BYTE_RANGE)) signatures.add(value);
        }
        visit(readArray(field, KIDS), type, depth + 1);
      }
    };
    visit(readArray(acroForm, FIELDS), undefined, 0);
  }
  return { count: signatures.size, certified };
}

/** True when stamping would affect a signature or a certification. */
export function isSigned(info: SignatureInfo): boolean {
  return info.count > 0 || info.certified;
}

/**
 * The warning the stamp dialog shows for a signed PDF; null for an unsigned one.
 * `incremental`: the stamp is saved as an incremental update after the signed revision (task 8.12,
 * D14), so the signed bytes stay a prefix of the output. Without it (a protected PDF, or any signed
 * PDF until 8.12 lands) the file is fully rewritten and the signature becomes invalid.
 */
export function signatureWarning(info: SignatureInfo, incremental: boolean): string | null {
  if (!isSigned(info)) return null;
  if (!incremental) return 'Stamping makes the signature invalid.';
  if (info.certified) return 'This PDF is certified. Stamping breaks the certification.';
  return (
    'This PDF is digitally signed. The stamp is added as a change after signing, so signature checks will report ' +
    'that the document was modified after it was signed. The original file is not changed.'
  );
}

/** Why "Overwrite original" is disabled for a signed PDF. */
export const SIGNED_OVERWRITE_NOTE = 'Signed PDFs are always stamped to a new file, so the signed original is kept.';
