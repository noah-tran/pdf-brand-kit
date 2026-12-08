// Public surface of the pure core. The Obsidian layer imports only from here.
// Signatures are the contract between src/core and src/obsidian; change them
// only together with their callers.

export * from './types';

// kit-schema.ts
//   DEFAULT_KIT: Kit
//   parseKit(frontmatter: Record<string, unknown>): KitLoadResult   (runs migrations, fills defaults, validates)
//   validateKit(kit: Kit): FieldError[]
//   serializeKit(kit: Kit, extra?: Record<string, unknown>): Record<string, unknown>  (frontmatter object, schema key first)
//   kitSchemaManifest(): KitSchemaManifest   (every key with type, default, range, enum values, path extensions, clearable, overridable; the schema manifest test compares it with test/fixtures/compat/schema-<n>.json)
export { DEFAULT_KIT, parseKit, validateKit, serializeKit, kitSchemaManifest } from './kit-schema';
export type { KitSchemaManifest, KitKeyManifest, KitKeyType } from './kit-schema';

// kit-merge.ts
//   applyNoteOverrides(kit: Kit, properties: Record<string, unknown>):
//     { kit: Kit; applied: string[]; ignored: string[] }
//   Reads `brand-<key>` properties; only OVERRIDABLE_KEYS apply.
export { applyNoteOverrides } from './kit-merge';

// placeholders.ts
//   fillPlaceholders(template: string, ctx: StampContext & { page: number; pages: number }):
//     { text: string; unknown: string[] }
//   {title} {date} {file} {page} {pages} {prop:key}; lists joined with ", "; missing prop -> "";
//   unknown placeholders kept verbatim and reported.
//   resolveTitle(noteTitle, pdfTitle, fileBase): string   (note title, else PDF Title metadata, else file name)
export { fillPlaceholders, resolveTitle } from './placeholders';

// winansi.ts
//   toWinAnsi(text: string): { text: string; replaced: string[] }
//   Maps typographic characters to WinAnsi where possible; anything else -> '?'.
export { toWinAnsi } from './winansi';

// stamp.ts
//   stampPdf(input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext, options?: StampOptions): Promise<StampResult>
//   (a signed or certified input is saved as an incremental update unless options.incremental is false; D14)
//   preflight(input: Uint8Array): Promise<PreflightResult>   (encrypted?, page count, PDF Title metadata)
//   UNREADABLE_PDF_MESSAGE: user-facing text for a PDF the strict loader rejects
export { stampPdf, preflight, UNREADABLE_PDF_MESSAGE } from './stamp';

// cover.ts
//   createCoverPage(doc, kit, assets, ctx, { size, index, warn?, shared? }): Promise<PDFPage>   (TRD §5.5.9; the stamp calls it when kit.cover is on)
//   addCoverPageLabels(doc, warn?): adds or shifts /PageLabels for a cover at index 0; a nested label tree gets a 'page-labels' warning
//   coverPageCount(kit, inputPages): 0 | 1, the one rule for whether the stamp adds a cover (kit.cover and at least one page)
export { createCoverPage, addCoverPageLabels, coverPageCount, COVER_LABEL } from './cover';
export type { CoverOptions } from './cover';
// stamp-mark.ts (ADR-0010): the mark every stamped page and cover starts its stamp stream with
//   writeStampMark(page, role): pushes `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC` and `EMC` ('Cover' on the cover)
export { writeStampMark, stampMarkOperands, STAMP_MARK_KEY, STAMP_MARK_VERSION } from './stamp-mark';
export type { StampMarkRole } from './stamp-mark';

// signatures.ts
//   detectSignatures(doc: PDFDocument): SignatureInfo   (raw walk of /AcroForm /Fields; never getForm())
//   isSigned(info): boolean; signatureWarning(info, incremental): string | null; SIGNED_OVERWRITE_NOTE
export { detectSignatures, isSigned, signatureWarning, SIGNED_OVERWRITE_NOTE, NO_SIGNATURES } from './signatures';

// encryption.ts
//   inspectEncryption(input: Uint8Array): Promise<EncryptionInfo | null>   (null: not encrypted; never needs a password)
//   unlockPdf(input: Uint8Array, password: string): Promise<UnlockResult>   (never throws; the result never holds the password;
//     on success `passwordKind` is 'user' | 'owner' (which password was typed) or 'none' for an unencrypted file;
//     an AES-256 file whose /Perms disagrees with /P is 'damaged', and 'unsupported' when /Perms cannot be checked (no Web Crypto))
//   unsupportedEncryptionInfo(): EncryptionInfo   (nothing known, nothing allowed)
//   protectPdf(plain: Uint8Array, protection: OutputProtection): Promise<Uint8Array>   (AES-256, always a full rewrite, read back before it returns;
//     throws ProtectPdfError with a fixed message and a reason, never the password or a library message)
//   outputProtectionFor(source: EncryptionInfo, typedPassword: string, passwordKind: PasswordKind, newOpenPassword?: string): ProtectionPlan
//     (D12: refuse when changes are forbidden, else keep every permission; an owner password typed for a source that has a user
//     password needs a new open password, else the plan is 'needs-open-password'; one equal to the owner password is 'open-password-is-owner')
//   mayDropProtection(source: EncryptionInfo): boolean   (D12: only when the source denies nothing)
//   featurePermissions(source: EncryptionInfo | null): { stamp: boolean; shrink: boolean; cover: boolean }
//     (stamp needs modify; shrink also annotate; cover also assemble; null = not encrypted = everything; unsupported = nothing)
export {
  MODIFY_DENIED_MESSAGE,
  PDFA_PROTECT_MESSAGE,
  ProtectPdfError,
  featurePermissions,
  inspectEncryption,
  mayDropProtection,
  outputProtectionFor,
  protectPdf,
  unlockPdf,
  unsupportedEncryptionInfo,
} from './encryption';
export type {
  EncryptionInfo,
  FeaturePermissions,
  OutputProtection,
  PasswordKind,
  PdfPermissions,
  ProtectFailure,
  ProtectionPlan,
  UnlockFailure,
  UnlockResult,
} from './encryption';

// password-flow.ts
//   Pure decisions of the stamp dialog's password flow (APP-FLOW Flow 7): startStage(pre), checkPasswordInput(typed),
//   stageAfterUnlock(info, result), stageAfterNewPassword(info, typed, kind, newPassword) (D28, through outputProtectionFor),
//   protectionRow(info, usesNewPassword), keepsProtection(info, choice), featureState(info | null, kit), restrictKit(kit, perms) and coverState(info | null, kit, inputPages) (D29; the dialog cover line and pager offset),
//   overwriteRule(flags, signedNote), copyProtection(info, keep), resultNoticeText(fileName, protection), protectFailureMessage(error), SubmitGuard (one run of a
//   step at a time), and the fixed user-facing strings.
export {
  COVER_ADDED_TEXT,
  COVER_DENIED_NOTE,
  ENTER_NEW_PASSWORD_MESSAGE,
  ENTER_PASSWORD_MESSAGE,
  NEW_OPEN_PASSWORD_PROMPT,
  OPEN_PASSWORD_IS_OWNER_MESSAGE,
  PASSWORD_PROMPT,
  PDFA_PROTECT_NOTE,
  PROTECTED_OVERWRITE_NOTE,
  PROTECT_FAILED_MESSAGE,
  SHRINK_DENIED_NOTE,
  SubmitGuard,
  UNSUPPORTED_ENCRYPTION_MESSAGE,
  WRONG_PASSWORD_MESSAGE,
  checkPasswordInput,
  copyProtection,
  coverState,
  featureState,
  keepsProtection,
  overwriteRule,
  protectFailureMessage,
  protectionRow,
  restrictKit,
  resultNoticeText,
  stageAfterNewPassword,
  stageAfterUnlock,
  startStage,
} from './password-flow';
export type { CopyProtection, CoverState, FeatureState, PasswordStage, ProtectionRow, StartStage } from './password-flow';

// kit-package.ts
//   packKit(kit: Record<string, unknown>, body: string, files: KitPackageFile[]): string   (JSON text)
//   unpackKit(json: string): { pkg: KitPackage | null; error: string | null }
//   MAX_PACKAGE_BYTES = 20 * 1024 * 1024
//   importErrorMessage(error): string   ("Not a brand kit file." for format errors; size/path errors and the newer-version message stay specific)
//   isAllowedPackagePath(path): boolean   (only assets/ and blocks/)
//   isPackageSchemaSupported(kitSchema): boolean   (false for a schema newer than this plugin's)
//   newerKitRefusal(pkg): string | null   (the newer-version message when the package's kitSchema or its kit's brand-kit-schema is newer: an import writes nothing)
//   isTextPackagePath(path): boolean   (blocks/*.md and *.txt travel as text; every other file as base64, letterhead PDFs included)
//   kitFilePaths(kit): string[]   (logo, watermark image and letterheads the kit refers to)
//   kitFilesNotPackaged(kit, packaged): string[]   (referenced files missing from an export or an import)
//   kitFilesLeftOut(kit, packaged): { outside, missing }   (why an export leaves a referenced file out)
//   filesToPackage(files, encode?) / filesFromPackage(files, decode?): the file entries of an export and the files an import writes
//   buildKitPackage(kit, frontmatter, body, files, encode?): { json, error, packaged, leftOut }   (an export is refused exactly when its import would be)
export {
  packKit,
  unpackKit,
  isPackageSchemaSupported,
  importErrorMessage,
  isAllowedPackagePath,
  isTextPackagePath,
  kitFilePaths,
  kitFilesNotPackaged,
  kitFilesLeftOut,
  filesToPackage,
  filesFromPackage,
  buildKitPackage,
  newerKitRefusal,
  MAX_PACKAGE_BYTES,
} from './kit-package';
export type { KitFileBytes, LeftOutFiles } from './kit-package';

// kit-notices.ts: text about data from another plugin version (ADR-0009)
//   NEWER_KIT_MESSAGE: "This kit was made with a newer version of the plugin."
//   parseIssueNotice(keys, readOnly): the kit editor notice for values that were replaced by defaults (no invitation to save for a read-only kit)
//   ignoredPropertiesLine(ignored): the stamp dialog line for ignored `brand-*` note properties, or null
export { NEWER_KIT_MESSAGE, parseIssueNotice, ignoredPropertiesLine } from './kit-notices';

// asset-cleanup.ts
//   assetsToRemove(copied, referenced): string[]   (files the kit editor copied into assets/ this session that no kept field refers to)
export { assetsToRemove } from './asset-cleanup';

// color.ts
//   isHexColor(value: string): boolean
export { isHexColor } from './color';

// preview-pager.ts
//   clampPage(page, total), pagerState(page, total): { page, total, label: "Page N of M", canPrevious, canNext }
//   stepPage(page, total, delta), previewPageForInputPage(inputPage, coverPages, previewPages)
//   splitPageListMessage(message, pages): prefix, clickable page numbers and suffix of a grouped overlap warning
//   Pure page-index logic for the stamp dialog's preview pager.
export { clampPage, pagerState, previewPageForInputPage, splitPageListMessage, stepPage } from './preview-pager';
export type { MessagePart, PageListMessage, PagerState } from './preview-pager';

// band-fit.ts
//   bandItemsCollide(items, width, height): boolean; bandFitWarnings({ header, footer }): StampWarning[]
//   Pure geometry for the stamp's `band-fit` warning: header/footer items that overlap or run past the page edge.
export { bandFitWarnings, bandItemsCollide } from './band-fit';
export type { BandItemBox } from './band-fit';

// overlap.ts
//   findBandOverlaps(kit: Kit, pages: PageTextBoxes[], options?: { totalPages?: number; shrink?: boolean }): StampWarning[]   (one warning per band, page list in `pages`; with shrink, boxes are mapped with the shrink map)
//   kitDrawsBands(kit, pageCount): boolean
//   readPagesWithBudget({ total, budgetMs, now, readPage, onProgress?, shouldStop? }): the page loop with a time budget (injected clock)
//   incompleteCheckMessage(read): string | null; OVERLAP_BUDGET_MS (10 s, D20)
//   Pure geometry: text boxes in visual page coordinates (origin bottom-left) vs. the header and footer bands.
//   textRunToBox(transform, width, pageHeight): TextBox   (pdf.js text run -> visual box)
export {
  OVERLAP_BUDGET_MS,
  findBandOverlaps,
  incompleteCheckMessage,
  kitDrawsBands,
  readPagesWithBudget,
  textRunToBox,
} from './overlap';
export type {
  BudgetedRead,
  BudgetedReadOptions,
  FindOverlapsOptions,
  PageTextBoxes,
  ReadStop,
  TextBox,
} from './overlap';

// letterhead.ts
//   inspectLetterhead(bytes: Uint8Array): Promise<LetterheadInfo>   (for the kit editor: page count and visible size of page 1,
//     or error 'encrypted' | 'empty' | 'unreadable'; never throws, never needs a password)
//   LETTERHEAD_ERROR_TEXT, letterheadErrorText(info): reason texts for the editor and the stamp dialog ("it is password-protected", "it has no pages", ...)
//   The stamp embeds each template once (one Form XObject) and draws it on every page, under (default) or over the content.
export { LETTERHEAD_ERROR_TEXT, inspectLetterhead, letterheadErrorText } from './letterhead';
export type { LetterheadError, LetterheadInfo } from './letterhead';

// mobile-limits.ts (TRD §6.2): the device limits of phones and tablets; the numbers are one set of named constants (provisional until task 12.1)
//   MOBILE_MAX_BYTES, MOBILE_MAX_PAGES, MOBILE_CHECK_MAX_BYTES
//   mobileRefusal(sizeBytes, pageCount?): MobileRefusal | null   (size first; a PDF exactly at a limit is allowed)
//   mobileRefusalMessage(refusal): the texts of APP-FLOW §2.7
//   mobileRunsChecks(sizeBytes): preview and overlap check run; checksSkippedNote(); PDFJS_UNAVAILABLE_NOTE
export {
  MOBILE_CHECK_MAX_BYTES,
  MOBILE_MAX_BYTES,
  MOBILE_MAX_PAGES,
  PDFJS_UNAVAILABLE_NOTE,
  checksSkippedNote,
  mobileRefusal,
  mobileRefusalMessage,
  mobileRunsChecks,
} from './mobile-limits';
export type { MobileRefusal } from './mobile-limits';

// kit-files.ts (TRD §6.10): a kit file that is missing or cannot be used stops the stamp, on every platform
//   KitFileKey, KitFileReason, KitFileProblem { key, path, reason, detail? }
//   KitFileError: thrown by the stamp when the logo cannot be embedded (the message text is the one of 0.2.1; `file` names the problem)
//   kitFileProblemsFromWarnings(warnings): the problems the stamp reported in its warnings (`watermark-image`, `letterhead`)
//   kitFilesMessage(problems): the lines of the kit files message of APP-FLOW §2.7, in kit order
export { KitFileError, kitFileProblemsFromWarnings, kitFilesMessage } from './kit-files';
export type { KitFileKey, KitFileProblem, KitFileReason } from './kit-files';

// letterhead-field.ts
//   letterheadFieldState({ slot, path, fileFound, info }): { kind: 'empty' | 'reading' | 'ok' | 'error'; text }   (what a picker in the kit editor shows)
//   formatLetterheadInfo(info): string   ("A4 portrait (210 × 297 mm), 1 page"); formatPageSize(widthPt, heightPt): string
export { formatLetterheadInfo, formatPageSize, letterheadFieldState } from './letterhead-field';
export type { LetterheadFieldInput, LetterheadFieldState, LetterheadSlot } from './letterhead-field';
