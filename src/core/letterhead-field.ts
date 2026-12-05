// What the kit editor shows next to a letterhead picker (task 9.2): the template's size and page
// count, "Reading the letterhead…", or an inline error. Pure, so the texts are tested without the
// editor. PURE: no Obsidian, Node or DOM APIs.
import { MM } from './layout';
import { letterheadErrorText, type LetterheadInfo } from './letterhead';

/** The two pickers of the Letterhead section. */
export type LetterheadSlot = 'letterhead' | 'letterhead-first';

/** Common paper sizes, in mm with the short side first. A page within 1 mm of one is shown by name. */
const NAMED_SIZES: readonly (readonly [string, number, number])[] = [
  ['A3', 297, 420],
  ['A4', 210, 297],
  ['A5', 148, 210],
  ['Letter', 215.9, 279.4],
  ['Legal', 215.9, 355.6],
];

const NAME_TOLERANCE_MM = 1;

/** A page size given in points as text, for example "A4 portrait (210 × 297 mm)" or "180 × 90 mm". */
export function formatPageSize(widthPt: number, heightPt: number): string {
  const w = widthPt / MM;
  const h = heightPt / MM;
  const dims = `${Math.round(w)} × ${Math.round(h)} mm`;
  const short = Math.min(w, h);
  const long = Math.max(w, h);
  const named = NAMED_SIZES.find(
    ([, s, l]) => Math.abs(short - s) <= NAME_TOLERANCE_MM && Math.abs(long - l) <= NAME_TOLERANCE_MM,
  );
  if (!named) return dims;
  return `${named[0]} ${w > h ? 'landscape' : 'portrait'} (${dims})`;
}

/** The size and page count of a readable template, for example "A4 portrait (210 × 297 mm), 1 page". */
export function formatLetterheadInfo(info: Pick<LetterheadInfo, 'pageCount' | 'width' | 'height'>): string {
  const pages = `${info.pageCount} page${info.pageCount === 1 ? '' : 's'}`;
  const size = formatPageSize(info.width, info.height);
  return `${size}, ${pages}${info.pageCount > 1 ? '. Only the first page is used.' : ''}`;
}

export type LetterheadFieldState =
  | { kind: 'empty'; text: string }
  | { kind: 'reading'; text: string }
  | { kind: 'ok'; text: string }
  /** The file cannot be used; `text` is the inline error (it also blocks Save). */
  | { kind: 'error'; text: string };

export interface LetterheadFieldInput {
  slot: LetterheadSlot;
  /** The kit value: a path relative to the kit folder, or ''. */
  path: string;
  /** The kit's `first-page-letterhead`. */
  firstPageOn: boolean;
  /** Whether the kit's `letterhead` is set (it is then used on page 1 too, unless a first-page one is set). */
  laterSet: boolean;
  /** Whether the file exists in the kit folder (only read when `path` is not empty). */
  fileFound: boolean;
  /** The result of `inspectLetterhead`; 'reading' while it runs; null when it was not started. */
  info: LetterheadInfo | 'reading' | null;
}

/** What an empty picker says. Page 1 takes the letterhead unless the first-page toggle is off (ADR-0008). */
function emptyText(input: LetterheadFieldInput): string {
  if (input.slot === 'letterhead') return 'No letterhead';
  if (!input.firstPageOn) {
    return 'No first-page letterhead. Page 1 has no letterhead ("Letterhead on the first page" is off).';
  }
  return input.laterSet ? 'No first-page letterhead: the letterhead is used on page 1.' : 'No first-page letterhead';
}

const NOT_FOUND_TEXT: Record<LetterheadSlot, string> = {
  letterhead: 'Letterhead file not found in the kit folder.',
  'letterhead-first': 'First-page letterhead file not found in the kit folder.',
};

/** What a picker shows for its current value. A path that is not a PDF is reported by the kit validation, not here. */
export function letterheadFieldState(input: LetterheadFieldInput): LetterheadFieldState {
  if (input.path === '') return { kind: 'empty', text: emptyText(input) };
  if (!input.fileFound) return { kind: 'error', text: NOT_FOUND_TEXT[input.slot] };
  const info = input.info;
  if (info === null || info === 'reading') {
    return { kind: 'reading', text: input.slot === 'letterhead' ? 'Reading the letterhead…' : 'Reading the first-page letterhead…' };
  }
  if (info.error !== null) {
    const hint = info.error === 'encrypted' ? ' Save an unprotected copy of the letterhead first.' : '';
    return { kind: 'error', text: `This file cannot be used: ${letterheadErrorText(info)}.${hint}` };
  }
  return { kind: 'ok', text: formatLetterheadInfo(info) };
}
