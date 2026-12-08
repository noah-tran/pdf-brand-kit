// Kit files that are missing or cannot be used (TRD §6.10, APP-FLOW Flow 13, D40). PURE: no Obsidian,
// Node or DOM APIs. `prepareStamp` finds the first four reasons (step 1); the stamp reports
// `not-decodable` through `KitFileError` (the logo) and the `file` field of its warnings (step 2).
import type { StampWarning } from './types';

/** The kit files the stamp may use, in kit order. */
export type KitFileKey = 'logo' | 'watermark-image' | 'letterhead' | 'letterhead-first';

export type KitFileReason = 'wrong-type' | 'missing' | 'unreadable' | 'empty' | 'not-decodable';

export interface KitFileProblem {
  key: KitFileKey;
  /** Path relative to the kit folder, as the kit names it. */
  path: string;
  reason: KitFileReason;
  /** For a template that cannot be used: the reason text of `letterheadErrorText`. */
  detail?: string;
}

/** Thrown by the stamp when the logo cannot be embedded. The message is the text of 0.2.1. */
export class KitFileError extends Error {
  readonly file: KitFileProblem;

  constructor(message: string, file: KitFileProblem, options?: ErrorOptions) {
    super(message, options);
    this.name = 'KitFileError';
    this.file = file;
  }
}

const KEY_ORDER: readonly KitFileKey[] = ['logo', 'watermark-image', 'letterhead', 'letterhead-first'];

const LABEL: Record<KitFileKey, string> = {
  logo: 'Logo',
  'watermark-image': 'Watermark image',
  letterhead: 'Letterhead',
  'letterhead-first': 'First-page letterhead',
};

const isTemplate = (key: KitFileKey): boolean => key === 'letterhead' || key === 'letterhead-first';

/** The problems that the stamp reported in its warnings (step 2), once per file, in kit order. */
export function kitFileProblemsFromWarnings(warnings: readonly StampWarning[]): KitFileProblem[] {
  const found = new Map<KitFileKey, KitFileProblem>();
  for (const w of warnings) {
    if (w.file !== undefined && !found.has(w.file.key)) found.set(w.file.key, w.file);
  }
  return sortProblems([...found.values()]);
}

function sortProblems(problems: readonly KitFileProblem[]): KitFileProblem[] {
  return [...problems].sort((a, b) => KEY_ORDER.indexOf(a.key) - KEY_ORDER.indexOf(b.key));
}

function reasonText(problem: KitFileProblem): string {
  switch (problem.reason) {
    case 'wrong-type':
      return isTemplate(problem.key) ? 'not a PDF file' : 'not a PNG or JPG file';
    case 'missing':
      return 'not in the vault on this device';
    case 'unreadable':
      return 'it could not be read';
    case 'empty':
      return 'the file is empty';
    case 'not-decodable':
      return isTemplate(problem.key)
        ? (problem.detail ?? 'it could not be read as a PDF')
        : 'it could not be read as a PNG or JPG file';
  }
}

/**
 * The lines of the kit files message of APP-FLOW §2.7, in kit order: the first line, one line per file,
 * and the last line. A file named twice is listed once. No problems, no lines.
 */
export function kitFilesMessage(problems: readonly KitFileProblem[]): string[] {
  const once = new Map<KitFileKey, KitFileProblem>();
  for (const p of problems) if (!once.has(p.key)) once.set(p.key, p);
  if (once.size === 0) return [];
  return [
    'Some files this kit uses are missing or cannot be used, so nothing can be stamped yet:',
    ...sortProblems([...once.values()]).map((p) => `${LABEL[p.key]}: ${p.path} (${reasonText(p)})`),
    'If the vault is still syncing, wait and press Retry. Otherwise, press Edit kit… to fix the kit.',
  ];
}
