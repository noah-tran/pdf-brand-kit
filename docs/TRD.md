Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections)
Last updated: 2026-12-05
Change log: 2026-12-05 added §5 "Release 0.2.0 design", approved by the owner on 2026-12-05; sections 1 to 4 are the approved v0.1 design, unchanged. 2026-12-05 §5.5.4 and §5.7 updated for owner decisions D27 to D29 (signature strings encrypted, owner password detected, permissions per feature) after the 8.14 security review.

# Technical Requirements Document (TRD) — Brand Kit

## 1. Purpose

How the plugin will be built: stack, architecture, kit schema, contracts, dependencies, risks. Follows [APP-FLOW.md](APP-FLOW.md). Evidence: [research findings](research/brand-kit-findings.md), including the stamping prototype results.

## 2. Design

### 2.1 Stack

| Layer | Choice | Rationale |
| --- | --- | --- |
| Language | TypeScript (strict) | Obsidian API ships typings. |
| Build | esbuild, the usual Obsidian plugin setup; single `main.js` bundle | Standard for community plugins. |
| PDF editing | `@cantoo/pdf-lib` (decision D2, v0.1.0 default); standard PDF fonts only, no fontkit | MIT, maintained, same API as upstream `pdf-lib`. Standard fonts keep the bundle small (see [ADR-0002](decisions/0002-english-only-standard-fonts.md)). |
| Preview rendering | Obsidian's public `loadPdfJs()`; `pdfjs-dist` as **dev** dependency for types only | No second copy of pdf.js in the bundle. |
| Tests | Vitest for the core (Node); fixture PDFs; `pdfjs-dist` for text-position checks (dev only, no page rendering) | Core is pure JS, testable outside Obsidian. |
| Runtime | Obsidian desktop only for v0.1.0: `isDesktopOnly: true` (D10, decided by owner 2026-12-04, [ADR-0003](decisions/0003-desktop-only-first-release.md)). The code keeps its `Platform` guards and has no Node API, so mobile can be enabled later. | Core has no Node API. |
| Minimum Obsidian | 1.13.0 (`minAppVersion`, [ADR-0005](decisions/0005-min-app-version-1-13.md)). The settings tab is declarative (`getSettingDefinitions()`) with no `display()` fallback, and destructive buttons use `setDestructive()`. | Both APIs are new in 1.13.0; no version checks needed. |
| Storage | Vault files only | No network, no account. |

### 2.2 Architecture

```text
src/
├── core/                    # PURE: no 'obsidian' import, no Node API. Bytes in, bytes out.
│   ├── index.ts             # public surface of the core; the Obsidian layer imports only from here
│   ├── types.ts             # shared contract: Kit, StampContext, StampAssets, StampResult, PreflightResult, warnings, KitPackage
│   ├── stamp.ts             # stampPdf(pdfBytes, resolvedKit, assets, context) → { bytes, warnings }; preflight(pdfBytes) → encrypted?, page count, Title metadata
│   ├── layout.ts            # band geometry, alignment, rotation/CropBox handling
│   ├── placeholders.ts      # {title} {date} {file} {page} {pages} {prop:x}; resolveTitle()
│   ├── winansi.ts           # text → NFC → WinAnsi: map typographic characters, replace the rest with '?', report them
│   ├── overlap.ts           # findBandOverlaps(kit, textBoxes): does existing text sit in a band? (text boxes come from pdf.js in the Obsidian layer)
│   ├── color.ts             # hex color helpers
│   ├── kit-schema.ts        # types, defaults, validation, migrations (schema v1 → vN)
│   ├── kit-merge.ts         # kit + per-note overrides (F13) → resolved kit
│   └── kit-package.ts       # single-file export/import (F8) — pure (de)serialization, import path and error helpers
├── importers/
│   └── rhino-theme.ts       # PURE: Rhino theme JSON → kit (F9). Reads format only.
├── ports/                   # extension interfaces (no extra implementations in v1)
│   ├── kit-store.ts         # KitStore interface
│   └── document-target.ts   # DocumentTarget interface ("send to a document service")
├── obsidian/                # everything that imports 'obsidian'
│   ├── main.ts              # Plugin class, command registration (F11)
│   ├── settings.ts          # settings shape and defaults
│   ├── settings-tab.ts
│   ├── vault-kit-store.ts   # KitStore over the vault (frontmatter read/write)
│   ├── kit-editor-modal.ts  # F3
│   ├── kit-sharing.ts       # kit export/import and Rhino theme import (F8, F9)
│   ├── stamp-modal.ts       # F5/F6/F10
│   ├── stamp-service.ts     # prepare a stamp, write the output (new file or safe overwrite), result notice
│   ├── pdf-preview.ts       # the ONLY module that touches pdf.js (via loadPdfJs): preview and text boxes for the overlap check
│   ├── new-pdf-watcher.ts   # vault 'create' listener for the two-step chain (F6)
│   ├── note-context.ts      # finds the note for a PDF, reads its properties (metadataCache)
│   ├── blocks.ts            # content block insert command (F7)
│   ├── pickers.ts           # small modals: list picker, text prompt, choice
│   └── vault-utils.ts       # path and file helpers
└── platform/
    └── desktop-files.ts     # file pickers outside the vault; used only when Platform.isDesktopApp
```

Rules:

- `core/` and `importers/` never import `obsidian`, Node or Electron. `test/purity.test.ts` is the import guard: it fails `npm test` on a forbidden import. There is no ESLint.
- No network. `npm run check:no-network` is the network guard: it fails when the built `main.js` contains a network API (see §2.5). `npm run build` runs it after esbuild.
- All pdf.js use goes through `obsidian/pdf-preview.ts` (project rule: viewer internals live in one module).
- Desktop-only code sits in `platform/` and is reached through a dynamic check of `Platform.isDesktopApp`. v0.1.0 ships as desktop-only, so these guards are a safety net that keeps a later mobile release cheap.
- No call into other plugins. No `app.commands.executeCommandById` in v1 (decision D5).

Data flow for a stamp:

```text
PDF file ──readBinary──► bytes ─┐
kit.md ──KitStore.load──► Kit ──┼─► kit-merge (note overrides) ─► ResolvedKit
note properties ──metadataCache─┘                                   │
logo file ──readBinary──► assets ───────────────────────────────────┤
                                                                    ▼
                         pdf-preview (pdf.js text boxes) ─► core/overlap ─► overlap warnings (dialog, "Stamp anyway")
                                         core/preflight ─► core/stamp ─► bytes ─createBinary─► "<name> (branded).pdf"
```

### 2.3 Data model

#### Kit config: `kit.md` (schema v1, draft)

Flat keys so every field works in the Properties UI (nested YAML is not supported there). Colors are hex strings; sizes in points; band offsets in millimetres from the page edge. Paths are relative to the kit folder. The default bands (4 mm top, 5 mm bottom) are chosen so a kit without a logo clears Obsidian's built-in export with Default margins; a logo, or Minimal/None margins, can overlap (the overlap warning reports it).

```markdown
---
brand-kit-schema: 1
name: Client A
logo: assets/logo.png
logo-position: header-left        # header-left | header-right | footer-left | footer-right | none
logo-height-mm: 8
color-primary: "#2F5BEA"
color-secondary: "#5B6475"
font: helvetica                    # helvetica | times | courier (standard PDF fonts, WinAnsi)
header-left: ""
header-center: ""
header-right: "{title} - {prop:client}"
header-size: 9
header-rule: true
footer-left: "Confidential"
footer-center: "{date}"
footer-right: "Page {page} of {pages}"
footer-size: 8
page-numbers: true                 # false strips {page}/{pages} slots
date-format: YYYY-MM-DD            # moment.js format, as in Obsidian core
watermark: false
watermark-text: DRAFT
watermark-opacity: 0.1
watermark-angle: 45
watermark-size: 72
watermark-color: "#5B6475"
band-top-mm: 4                     # default: fits Obsidian's built-in export (Default margins: text from ~10 mm top, to ~12 mm bottom)
band-bottom-mm: 5
band-left-mm: 18
band-right-mm: 18
first-page-header: true            # F12
first-page-footer: true
first-page-number: true
tags: [brand-kit]
---

# Client A

Brand notes for humans: tone, which kit to use when, who owns the logo.
Content blocks live in `blocks/`.
```

Rules:

- `brand-kit-schema` is an integer. Load: if lower than current, run migrations in order in memory; write back only on save. If higher than current: open read-only with a warning.
- Unknown keys are preserved on save (other plugins or users may add properties).
- Validation: hex colors, `font` is one of the three standard fonts, numbers in range (opacity 0–1, sizes 4–200), the logo file exists and is PNG/JPG.

#### Per-note properties (F2, F13)

| Property | Meaning |
| --- | --- |
| `brand` | Kit name. Overrides the default kit. |
| `brand-<key>` | Overrides kit key `<key>` for this note, for a whitelist: `header-*`, `footer-*`, `watermark`, `watermark-text`, `first-page-*`, `page-numbers`. |

#### Placeholders (F4)

| Placeholder | Value |
| --- | --- |
| `{title}` | Note title (file base name, or `title` property if present); for a PDF with no note: PDF Title metadata, else file base name |
| `{date}` | Stamp date, formatted with `date-format` |
| `{page}`, `{pages}` | Current page, total pages |
| `{prop:key}` | Any note property; lists joined with ", "; missing → empty |
| `{file}` | PDF file base name |

Text is NFC-normalized, then converted to WinAnsi. All output text goes through this conversion before drawing: typographic characters (curly quotes, dashes, ellipsis, bullet) map to their WinAnsi equivalents, and any other character outside WinAnsi is replaced with `?` and reported as an `unsupported-characters` warning. Unknown placeholders are printed as-is (visible typo, not silent loss).

#### Single-file kit (F8): `<name>.brandkit.json` (D4 default)

```json
{
  "format": "brand-kit",
  "formatVersion": 1,
  "kitSchema": 1,
  "kit": { "name": "Client A", "color-primary": "#2F5BEA", "...": "same keys as kit.md frontmatter" },
  "body": "# Client A\n\nBrand notes…",
  "files": [
    { "path": "assets/logo.png", "base64": "iVBORw0…" },
    { "path": "blocks/signature.md", "text": "Best regards,\n…" }
  ]
}
```

Import validates `format`, rejects paths with `..` or absolute paths, and caps total size at 20 MB.

#### Plugin settings (`data.json`)

`kitsRoot` (string), `defaultKit` (string), `offerToStampNewPdfs` (bool, default false), `outputSuffix` (default " (branded)"), `allowOverwrite` (bool, default false), `tipDismissed` (bool, default false; set after the first stamp, hides the margin tip).

### 2.4 Contracts

```ts
// core/types.ts (the authoritative definitions; excerpt)
export interface StampAssets { logo?: Uint8Array; logoType?: 'png' | 'jpg'; }
export interface StampContext { title: string; date: string; file: string; properties: Record<string, unknown>; }
export type StampWarningCode = 'unsupported-characters' | 'unknown-placeholder' | 'overlap';
export interface StampWarning { code: StampWarningCode; message: string; page?: number; }
export interface StampResult { bytes: Uint8Array; warnings: StampWarning[]; }
// Also in types.ts: Kit, KitFont ('helvetica' | 'times' | 'courier'), LogoPosition, KitLoadResult,
// FieldError, PreflightResult ({ encrypted, pageCount, title, error }), KitPackage, OVERRIDABLE_KEYS, KIT_SCHEMA_VERSION.

// core/stamp.ts
export function stampPdf(input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext): Promise<StampResult>;
export function preflight(input: Uint8Array): Promise<PreflightResult>;

// core/overlap.ts — text boxes in visual page coordinates (origin bottom-left), produced by pdf.js in the Obsidian layer
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[]): StampWarning[];

// ports/kit-store.ts — v1 implementation: VaultKitStore
export interface LoadedKit { kit: Kit; body: string; extra: Record<string, unknown>; errors: FieldError[]; readOnly: boolean; }
export interface KitStore {
  list(): Promise<KitSummary[]>;
  load(id: string): Promise<LoadedKit>;
  save(id: string, kit: Kit, body?: string): Promise<void>;
  readAsset(id: string, path: string): Promise<Uint8Array>;
  writeAsset(id: string, path: string, data: Uint8Array): Promise<void>;
  remove(id: string): Promise<void>;
}

// ports/document-target.ts — no implementation in v1
export interface DocumentTarget {
  readonly id: string;
  readonly label: string;
  isAvailable(): Promise<boolean>;
  send(pdf: Uint8Array, meta: { fileName: string; title?: string }): Promise<{ url?: string }>;
}
```

Stamping behaviour (from the prototype):

- `PDFDocument.load(bytes, { updateMetadata: false })` so Producer and ModDate stay as they were. Do not touch the outline, annotations, Info or XMP.
- Draw on top of existing content (append a content stream per page); never re-create pages.
- Use each page's CropBox and `/Rotate` for geometry (the prototype did not cover this; task M1.3).
- Fonts: embed the standard font chosen by `kit.font` (no font files, nothing to subset); all text goes through `winansi.ts` first.
- Save with object streams enabled in production (smaller), disabled in debug.

### 2.5 Security and privacy

- **No network.** No `fetch`, no `requestUrl`. `npm run check:no-network` (run by `npm run build` after esbuild) fails if `main.js` contains `fetch(`, `XMLHttpRequest`, `requestUrl`, `WebSocket`, `sendBeacon` or `EventSource`.
- **No telemetry, no self-update, no obfuscation.** Developer policies.
- **File safety.** Never overwrite the input unless the user turns it on per action. An overwrite first writes the original bytes to a sibling backup (`<name>.pdf.brandkit-backup`, aborting if that fails), then modifies the original, and deletes the backup only on success; on failure it restores the original from memory and, if even that fails, keeps the backup and names it in the error. Import rejects path traversal, oversized packages and files outside `assets/` and `blocks/`; a Replace import installs into a temporary folder first.
- **Untrusted input.** PDFs and kit packages from others are parsed with size limits and caught errors; no code in kit files is ever executed.
- **Secrets.** None.

### 2.6 Environments

| Environment | Purpose | Target |
| --- | --- | --- |
| Local core | Unit tests on the core | `npm test` (Node 22) |
| Dev vault | Manual tests in Obsidian desktop | A test vault with the plugin symlinked into `.obsidian/plugins/<id>/` |
| Mobile | Deferred until mobile support (D10) | Same vault synced to an iOS or Android device |
| Release | Community directory | GitHub release with `main.js`, `manifest.json`, `styles.css`, built and attested by a GitHub Actions workflow on a tag push ([ADR-0006](decisions/0006-release-via-github-actions.md)) |

## 3. Dependencies

Runtime dependencies are bundled into `main.js`; all must be GPL-3.0-compatible (for example MIT, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0). This project itself is GPL-3.0-or-later ([ADR-0004](decisions/0004-license-gpl-3-or-later.md)). Sizes are minified + gzip from research Q1.

Runtime and build dev dependencies match `package.json`; the lint-only dev dependencies match `tools/lint/package.json`. The production `main.js` is about 270 KB gzipped, almost all of it `@cantoo/pdf-lib` and its own dependencies.

| Package | Use | License | Where | Status |
| --- | --- | --- | --- | --- |
| `@cantoo/pdf-lib` 2.11.1 (exact pin, D23) | Load, draw, save PDFs | MIT | runtime (bundled) | Active, 2.11.1 (2026-09). Pinned because two workarounds depend on its behaviour (§5.1 items 2 and 3); upgrades go through `test/library-canary.test.ts` |
| `obsidian` ^1.16.0 | API typings | MIT | dev only | — |
| `pdfjs-dist` ^5.7.284 | Types for `loadPdfJs()`; text extraction in tests | Apache-2.0 | dev only | — |
| `esbuild` ^0.28.2 | Bundle `main.js` | MIT | dev only | — |
| `typescript` ^7.0.2 | Type check (`tsc --noEmit`) | Apache-2.0 | dev only | — |
| `vitest` ^5.1.2 | Tests | MIT | dev only | — |
| `@types/node` ^26.6.11 | Node typings for tests and scripts | MIT | dev only | — |
| `eslint` ^9.39.0 | Linter; runs the Obsidian review rules (`npm run lint`) | MIT | dev only, `tools/lint` | — |
| `typescript-eslint` ^8.35.1 | TypeScript parser and type-checked rules for ESLint | MIT | dev only, `tools/lint` | — |
| `eslint-plugin-obsidianmd` ^0.6.0 | Obsidian community plugin review rules | MIT | dev only, `tools/lint` | The plugin directory's automated review uses the latest rules |
| `typescript` ~5.9.3 (lint only) | JavaScript compiler API that `typescript-eslint` needs | Apache-2.0 | dev only, `tools/lint` | — |

The lint tooling lives in its own package, `tools/lint`, with its own lockfile. The build uses TypeScript 7 (the native compiler, which has no JavaScript API), but `typescript-eslint` 8 supports only TypeScript up to 6.0, so linting uses a separate TypeScript 5 that never touches the build. Install it with `npm run lint:install` (CI: `npm ci --prefix tools/lint`); run it with `npm run lint`.

These are transitive dependencies of `@cantoo/pdf-lib`, bundled into `main.js`; none is a direct dependency of this project:

| Package | Use | License |
| --- | --- | --- |
| `culori` 4.0.2 | Color parsing (via `@cantoo/pdf-lib`) | MIT |
| `fflate` 0.8.3 | Compression (via `@cantoo/pdf-lib`) | MIT |
| `node-html-better-parser` 1.5.9 | HTML parsing (via `@cantoo/pdf-lib`) | MIT |
| `html-entities` 2.6.0 | Entity decoding (via `node-html-better-parser`) | MIT |
| `tslib` 2.9.1 | TypeScript helpers (via `@cantoo/pdf-lib`) | 0BSD |

Excluded: `mupdf` (AGPL-3.0). No code is copied from Advanced PDF Export (GPL-3.0), Rhino PDF Export (GPL-3.0) or Letterhead (AGPL-3.0); see rule 5 in [AGENTS.md](../AGENTS.md).

**Reference plugins** (not dependencies; formats or behaviour only):

| Plugin | License | How we use it |
| --- | --- | --- |
| Better Export PDF | MIT | Source of PDFs to stamp; test fixture |
| Batch PDF Export | 0BSD | Source of PDFs to stamp; test fixture |
| Advanced PDF Export | GPL-3.0 | Source of PDFs to stamp only |
| Rhino PDF Export | GPL-3.0 | Read its theme JSON format (F9) |
| Letterhead | AGPL-3.0 | Product comparison only |

## 4. Risks

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| Stamp overlaps content (small margins, exporter's own header/footer) | High | Medium | Pre-flight text-position check with pdf.js warns; dialog tip; README guidance; later: shrink-to-fit option |
| Upstream library abandoned / fork diverges | Medium | Medium | Core behind `core/stamp.ts`; `@libpdf/core` as plan B; stamping tests run against the fork |
| Encrypted PDFs | Medium | Low | Detect and show a clear message; fork can decrypt with a user-supplied password later |
| Large PDFs exhaust memory on mobile | Low for v0.1.0 (desktop-only) | Medium | Deferred until mobile support: the code warns above 50 MB on mobile; manual test with a large file then |
| Rotated pages or non-zero CropBox misplace stamps | Medium | Medium | Geometry uses CropBox + Rotate; fixtures for both |
| Non-Latin text (Vietnamese, Cyrillic, CJK, Thai, Arabic) cannot be stamped with standard fonts | Medium | Medium | Characters outside WinAnsi become `?` and a visible warning lists them; documented limitation; custom fonts are a possible later feature |
| Two-step chain feels clunky | Medium | Medium | Opt-in "offer to stamp new PDFs" notice; measure feedback; D5 revisits automation |
| Plugin id regret | Low | High | D1 decided 2026-12-04: `pdf-brand-kit` is final |
| Overwriting the user's original | Low | High | New file by default; overwrite needs explicit per-action toggle; backup file written first, restored on failure |
| `loadPdfJs()` returns a pdf.js version with a changed API | Low | Low | Preview only; feature-detect; preview failure never blocks stamping |
| Overlap with existing `letterhead` plugin | Unknown | Medium | Product review (D8) |

## 5. Release 0.2.0 design

Approved by the owner on 2026-12-05. It designs the 0.2.0 scope in [PRD §5](PRD.md#5-release-020) and the flows in [APP-FLOW §2.6](APP-FLOW.md#26-release-020-flows-and-states). Two ADRs hold the main design choices: [ADR-0007](decisions/0007-shrink-content-with-a-wrapped-transform.md) (content shrink) and [ADR-0008](decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md) (letterhead). Decisions are D11 to D29 in [PRD §5.6](PRD.md#56-decisions-020).

Library behaviour was checked on 2026-12-05 against `@cantoo/pdf-lib` 2.11.1. File paths in §5.1 are relative to `node_modules/@cantoo/pdf-lib/src/`. The checks were throwaway experiments whose output was read back with `pdfjs-dist` 5.7 (the dev dependency) and with the library itself. Anything not checked is marked UNVERIFIED.

### 5.1 Library feasibility

| # | Capability | Finding | Evidence | Consequence |
| --- | --- | --- | --- | --- |
| 1 | Open a protected PDF with its password | Works with the Standard security handler, `/V` 1, 2, 4 and 5 (RC4 40 and 128 bit, AES-128, AES-256), with the user or the owner password. The password `""` opens files whose user password is empty. Verified: AES-256, AES-128 and RC4-128 with both passwords; owner-only files with `""`. RC4-40: UNVERIFIED. The library does not say whether the user or the owner password matched. | `api/PDFDocumentOptions.ts` line 37 (`password`); `api/PDFDocument.ts` lines 219–236 (decrypting re-parse); `core/crypto.ts` lines 1610–1623 (filter and algorithm checks), 1727 (`NEEDS PASSWORD`), 1749 (`Password incorrect`) | Unlock in the core (§5.5.4). |
| 2 | Library bug: decryption and cross-reference streams | When a protected file uses a cross-reference stream, the parser also decrypts that stream, which the PDF standard never encrypts. The stream becomes an invalid object and the trailer loses `/Info` and `/ID`: Title, Author and the file ID disappear, and strict loading (`throwOnInvalidObject`) fails. Verified. | `core/parser/PDFObjectParser.ts` lines 272–277 (every stream is decrypted); `core/parser/PDFParser.ts` lines 186–199 (the xref stream is parsed after that) | Workaround A (§5.5.4). Verified: its output reloads in strict mode without a password; pdf.js reads Title, bookmarks, links and named destinations. |
| 3 | Library bug: writing protected output | `encrypt()` followed by `save()` encrypts streams only, never strings. Title, bookmark titles, link URIs and named destinations come out as garbage in pdf.js. With object streams some strings are encrypted and some are not, and the library cannot reload its own file. Verified. | `core/writers/PDFWriter.ts` lines 276–286 (`encrypt()` handles `PDFStream` only); `api/PDFDocument.ts` line 1906 | Workaround B (§5.5.4) with the public `getEncryptFn()` (`core/security/PDFSecurity.ts` line 437). Verified with pdf.js (user and owner password) and with a strict reload in the library. |
| 4 | Detect digital signatures | A raw walk of `/AcroForm /Fields` and `/Kids` for `/FT /Sig` whose `/V` has `/ByteRange`, plus `/SigFlags` and the catalog's `/Perms`, works. `getForm()` must not be used: it adds an AcroForm to a PDF that has none, and it deletes XFA form data. Verified. | `api/PDFDocument.ts` line 382 (`getForm`); `core/structures/PDFCatalog.ts` line 47 (`getOrCreateAcroForm`) | Core module `signatures.ts` (§5.5.5). |
| 5 | Incremental update | `load(bytes, { forIncrementalUpdate: true })` then `save()` appends the changes, and the original bytes stay an exact prefix of the output. Stamped text, the shrink wrap and an inserted cover page all work in this mode, for inputs with a classic xref table and with xref streams: pdf.js reads the result and the library reloads it strictly. Verified with a fake signature (no real certificate). How signature validators word the change: UNVERIFIED. Changes inside an object are tracked by scanning every object of the file, which is slow on large files. | `api/PDFDocument.ts` lines 196–253 (option) and 1994–2022 (save appends); `core/PDFContext.ts` lines 395–420 (change tracking) | Signed PDFs (§5.5.5, D14). |
| 6 | Page boxes and rotation | `getCropBox()` falls back to the MediaBox and orders the corners, but it does not intersect with the MediaBox. `/Rotate` is inherited. pdf.js shows `CropBox ∩ MediaBox`, treats a `/Rotate` that is not a multiple of 90 as 0, and honors `/UserUnit`. Verified. | `api/PDFPage.ts` lines 160–163 and 504–507; `core/objects/PDFArray.ts` line 118 (`asRectangle`); `get view()` and `get rotate()` in `pdfjs-dist/legacy/build/pdf.worker.mjs` | §5.5.1 aligns the core with the viewer. |
| 7 | Transform existing page content (shrink) | Works. `normalize()` wraps the existing content in one `q`/`Q` pair; a new stream with `q`, a `cm` matrix and a clip inserted after it, and a `Q` stream before its end, scale the content while later drawing stays unscaled. `scaleContent()` and `translateContent()` are unsuitable: they also wrap the stream the stamp is drawn into. `scaleAnnot()` only multiplies. Verified with pdf.js on A4, `/Rotate 90`, CropBox-offset and state-leaking pages: positions matched the math exactly. | `core/structures/PDFPageLeaf.ts` lines 125 (`wrapContentStreams`) and 204 (`normalize`); `core/parser/PDFObjectParser.ts` line 231 (parsed pages normalize); `api/PDFPage.ts` lines 588, 646, 678 and 1740 | [ADR-0007](decisions/0007-shrink-content-with-a-wrapped-transform.md). |
| 8 | Annotations are not in the content stream | They must be moved separately: `Rect`, `QuadPoints`, `L`, `Vertices`, `CL`, `InkList` and `Path` take the full transform, `RD` takes the scale only. Verified for a link `Rect`; the other keys follow the same code path [inferred]. | Experiment only | ADR-0007. |
| 9 | Draw a page of another PDF (letterhead) | `embedPage(page, box)` creates a Form XObject. The default box is the MediaBox (pass the effective box instead). Embedding ignores the template's `/Rotate` (our matrix handles it). A page without content throws `MissingPageContentsEmbeddingError`. `embedPdf()` loads with default options, so a protected template fails. A stream inserted at index 0 of `/Contents` draws under the page. Verified with pdf.js: a template with `/Rotate 90` and a CropBox, drawn under A4, Letter (fit scale 0.94) and `/Rotate 90` and `270` pages, came out upright where expected. | `core/embedders/PDFPageEmbedder.ts` lines 40–60 and 85–106; `api/PDFDocument.ts` lines 1755–1773, 1807 and 1849; `api/PDFPage.ts` line 1192; `api/operations.ts` line 171 | [ADR-0008](decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md). |
| 10 | Marked content | `beginMarkedContent()` and `endMarkedContent()` exist. | `api/operators.ts` lines 364–367 | §5.5.11. |

Nothing in the 0.2.0 scope is infeasible with the library. Items 2 and 3 are library bugs with small workarounds that use public API only; §5.7 adds canary tests so a library update cannot silently break them.

### 5.2 Architecture changes

```text
src/core/
├── stamp.ts            # orchestrates the page plan; full save, or incremental save for signed PDFs
├── page-plan.ts        # NEW: per page: frame (effective box, rotation), page number, first/even, mirrored slots, band extents
├── layout.ts           # effective box (CropBox ∩ MediaBox); rotation rule aligned with pdf.js
├── shrink.ts           # NEW (ADR-0007): reserves, matrix, content wrap, annotations, destinations
├── watermark.ts        # NEW: text and image watermark (moved out of stamp.ts)
├── letterhead.ts       # NEW (ADR-0008): inspect, embed once, fit matrix, under or over
├── cover.ts            # NEW: createCoverPage(), page labels; reusable by the later dossier release
├── encryption.ts       # NEW: inspect, unlock (workaround A), protect (workaround B), permissions
├── signatures.ts       # NEW: signature and certification detection (raw walk, never getForm())
├── overlap.ts          # all pages; shrink-aware; mirrored bands; grouped warnings
├── kit-schema.ts       # schema v2, migration 1 → 2
└── types.ts            # new types (§5.6)
src/obsidian/
├── stamp-modal.ts      # password step, protection row, signature warning, shrink toggle, overlap progress, pager
├── stamp-service.ts    # unlock and protect calls, new assets (watermark image, letterheads), output rules
├── pdf-preview.ts      # PreviewDocument (open once, render any page); extractTextBoxes with a time budget
└── kit-editor-modal.ts # sections: Watermark (image), Pages, Make room, Letterhead, Cover
```

The rules of §2.2 stay: the core stays pure (import guard), pdf.js is used only in `pdf-preview.ts`, there is no network. The password and the unlocked bytes live only in the stamp dialog's memory (§5.8).

Data flow for a stamp in 0.2.0:

```text
PDF bytes ─► preflight ─► protected? ─► password (dialog) ─► unlockPdf ─► plain bytes (memory only)
                         signed?    ─► warning; new file only; incremental save
plain bytes ─► pdf-preview: text boxes of all pages, time budget ─► core/overlap (shrink-aware) ─► warnings
plain bytes + resolved kit + assets (logo, watermark image, letterhead PDFs) ─► stampPdf ─► stamped bytes ─► preview pager
stamped bytes ─► keep protection? ─► protectPdf ─► createBinary "<name> (branded).pdf"
```

### 5.3 Kit schema v2

`KIT_SCHEMA_VERSION` becomes 2. All new keys of both milestones arrive in this one bump. As in v1, a missing key takes its default silently, and every default below reproduces the v0.1 behaviour.

| Key | Type | Default | Validation | Note override | Milestone |
| --- | --- | --- | --- | --- | --- |
| `shrink-content` | boolean | `false` | boolean | yes | A |
| `shrink-top-mm` | number | `0` | 0–100; `0` means automatic | no | A |
| `shrink-bottom-mm` | number | `0` | 0–100; `0` means automatic | no | A |
| `watermark-image` | string | `""` | safe relative path ending in `.png`, `.jpg` or `.jpeg`; the editor checks the file; clearable | no | A |
| `watermark-image-width-pct` | number | `50` | 5–100 (percent of the visible page width) | no | A |
| `first-page-watermark` | boolean | `true` | boolean | yes | A |
| `mirror-even-pages` | boolean | `false` | boolean | no | A |
| `letterhead` | string | `""` | safe relative path ending in `.pdf`; the editor checks that the file opens without a password and that its page 1 has content; clearable | no | B |
| `letterhead-first` | string | `""` | as `letterhead`; `""` means `letterhead` is used on page 1 too | no | B |
| `first-page-letterhead` | boolean | `true` | boolean | yes | B |
| `letterhead-fit` | enum | `fit` | `fit` or `stretch` | no | B |
| `letterhead-layer` | enum | `under` | `under` or `over` | no | B |
| `cover` | boolean | `false` | boolean | yes | B |
| `cover-title` | string | `"{title}"` | placeholders as in header slots; clearable | yes | B |
| `cover-subtitle` | string | `""` | as `cover-title` | yes | B |
| `cover-date` | string | `"{date}"` | as `cover-title` | yes | B |

Rules:

- Paths use `isSafeRelativePath` and the extension check. The editor stores picked files under `assets/`. A path elsewhere in the kit folder is a warning in the editor, because a kit package carries only `assets/` and `blocks/`.
- When `watermark-image` is set, it replaces the text watermark (D19). `watermark-opacity` and `watermark-angle` apply to both; `watermark-text`, `watermark-size` and `watermark-color` only to text.
- `CLEARABLE_KEYS` gains `watermark-image`, `letterhead`, `letterhead-first`, `cover-title`, `cover-subtitle` and `cover-date`.
- `OVERRIDABLE_KEYS` gains `shrink-content`, `first-page-watermark`, `first-page-letterhead`, `cover`, `cover-title`, `cover-subtitle` and `cover-date`. File paths are never overridable from a note.
- Package: `.brandkit.json` keeps `formatVersion: 1`; its `kitSchema` is 2. Letterhead PDFs and the watermark image travel under `assets/` and count toward the 20 MB limit.
- Older plugins: 0.1.x refuses a package with `kitSchema` 2 with its existing "newer version" message. It opens a v2 `kit.md` read-only and stamps with its existing warning "Results may differ" (letterhead, cover, shrink, mirroring and the image watermark are then missing).

Frontmatter added by schema v2 (all v1 keys stay as they are):

```yaml
brand-kit-schema: 2
shrink-content: false
shrink-top-mm: 0                 # 0 = automatic: room for the header row
shrink-bottom-mm: 0              # 0 = automatic: room for the footer row
watermark-image: ""              # e.g. assets/watermark.png; replaces the text watermark
watermark-image-width-pct: 50
first-page-watermark: true
mirror-even-pages: false
letterhead: ""                   # e.g. assets/letterhead.pdf: later pages, and page 1 when letterhead-first is empty
letterhead-first: ""             # e.g. assets/letterhead-first.pdf
first-page-letterhead: true
letterhead-fit: fit              # fit | stretch
letterhead-layer: under          # under | over
cover: false
cover-title: "{title}"
cover-subtitle: ""
cover-date: "{date}"
```

### 5.4 Migration from schema 1 to 2

- `MIGRATIONS[1]` upgrades v1 frontmatter to v2. It changes no existing key and adds none: the defaults of the new keys reproduce v0.1 behaviour (for example `first-page-watermark: true` keeps the watermark on page 1). The step is registered so the migration runner, its tests and the schema number stay explicit.
- Load: a v1 kit is migrated in memory. Nothing is written until the user saves in the kit editor, which then writes `brand-kit-schema: 2` and every key.
- A kit with a schema above 2 opens read-only, as today.
- Regression guarantee (test): a v1 kit stamped by 0.2.0 puts every header, footer, logo and watermark item at the same position as 0.1.2 did (pdf.js text positions against a stored snapshot, tolerance 0.5 pt).

### 5.5 Feature design

#### 5.5.1 Page geometry on real PDFs (F16)

- Effective box = CropBox ∩ MediaBox; the MediaBox when the intersection is empty (the pdf.js rule). Every feature uses it instead of `getCropBox()`.
- A `/Rotate` that is not a multiple of 90 counts as 0, as in pdf.js; other values are normalized to 0, 90, 180 or 270 as today.
- `/UserUnit` other than 1: stamp in default units and add a `user-unit` warning for those pages, because sizes given in mm will look scaled in viewers that honor it. Such files are rare (large-format drawings); scaling every computation is not worth it.
- Mixed sizes: every per-page value (bands, shrink scale, watermark position and image width, letterhead fit) comes from that page's frame. The cover takes page 1's visible size.
- `page-plan.ts` computes for each page: frame, page number (the PDF's own numbering), `isFirst`, `isEven`, mirrored slots and side bands, and band extents. Drawing, shrink and the overlap check all read this plan, so they cannot disagree.

#### 5.5.2 Content shrink (F14)

The model, matrix, content wrap, annotation and destination updates and limits are in [ADR-0007](decisions/0007-shrink-content-with-a-wrapped-transform.md). In addition:

- Automatic top reserve: `band-top-mm` + row height (header size, or the logo height when the logo sits in the header) + rule gap and thickness when `header-rule` is on + 2 mm. Automatic bottom reserve: `band-bottom-mm` + row height + 2 mm. A band the kit draws on no page reserves 0. Computed once per stamp.
- The stamp dialog has a per-stamp toggle "Shrink content to make room"; its default is the resolved kit value (kit plus note override). Toggling it re-runs the stamp for the preview and the overlap check; the text boxes of the input are reused.
- Warning code `shrink`: a page was left unchanged because its scale would be below 0.5, or (informational) its scale is below 0.8.

#### 5.5.3 Overlap check on all pages (F15)

- `extractTextBoxes(bytes, { budgetMs, onProgress, isStale })` in `pdf-preview.ts` reads pages in order until all are read or the budget is spent; the budget is checked between pages, and the existing 30 s pdf.js timeout still stops a page that hangs. It returns `{ pages, checked, total }`.
- Budget: 10 s, a constant (D20). In Node, reading the text of a generated 200-page PDF took about 1 s on 2026-12-05.
- The dialog shows "Checking pages for overlap… N of M". Stamp is disabled until the check ends; a **Skip check** link ends it early. An incomplete check shows "Checked N of M pages (time limit)".
- `findBandOverlaps` reads the page plan (first page, mirrored bands) and maps the boxes with the shrink map when shrink is on. Warnings are grouped per band with a page list ("header band: pages 1–3, 9"), not one warning per page.
- Text boxes are cached per input for the dialog's lifetime; changing kit, override or shrink reuses them.
- `quickStamp` (the new-PDF notice) runs the same check; any overlap opens the dialog, as today.

#### 5.5.4 Password-protected PDFs (F17)

Core module `encryption.ts`:

```ts
export interface PdfPermissions {
  print: 'none' | 'low' | 'high';
  modify: boolean;
  copy: boolean;
  annotate: boolean;
  fillForms: boolean;
  accessibility: boolean;
  assemble: boolean;
}
export interface EncryptionInfo {
  supported: boolean;      // Standard security handler with /V 1, 2, 4 or 5
  needsPassword: boolean;  // false when the user password is empty (owner restrictions only)
  permissions: PdfPermissions;
  restricted: boolean;     // at least one permission is denied
}
export type UnlockResult =
  | { ok: true; bytes: Uint8Array } // unlocked, unencrypted PDF; kept in memory only
  | { ok: false; reason: 'needs-password' | 'wrong-password' | 'unsupported' | 'damaged' };
export interface OutputProtection {
  userPassword: string;
  permissions: PdfPermissions;
}
export function inspectEncryption(input: Uint8Array): Promise<EncryptionInfo | null>; // null: not encrypted
export function unlockPdf(input: Uint8Array, password: string): Promise<UnlockResult>;
export function protectPdf(plain: Uint8Array, protection: OutputProtection): Promise<Uint8Array>;
```

`inspectEncryption` loads with `ignoreEncryption` and reads `/Filter`, `/V` and `/P`. Permission bits follow ISO 32000-1 Table 22: 3 print, 4 modify, 5 copy, 6 annotate, 9 fill forms, 10 accessibility, 11 assemble, 12 high-quality print. It then tries to unlock with `""` to learn whether an open password is needed.

`unlockPdf` (workaround A for §5.1 item 2):

1. Load with `ignoreEncryption` (raw pass: trailer `/Info` and `/ID`, object types).
2. Load with `password` (lenient parse).
3. Restore trailer `/Info` and `/ID` from the raw pass when they are missing.
4. Drop invalid objects that are cross-reference streams in the raw pass. Any other invalid object fails as `damaged`, which keeps the strict behaviour of v0.1.
5. Save without encryption (object streams on) and return the bytes.

Library errors map to reasons: `NEEDS PASSWORD` → `needs-password`; `Password incorrect` → `wrong-password`; `unknown encryption method` and `unsupported encryption algorithm` → `unsupported`; anything else → `damaged`. Messages never contain the password.

`protectPdf` (workaround B for §5.1 item 3):

1. Load the stamped plain bytes strictly.
2. Call `encrypt({ userPassword, ownerPassword, permissions, algorithm: 'AES-256' })`. The owner password is 32 random bytes from `crypto.getRandomValues`, as hex; it is never stored or shown.
3. For every indirect object except the `/Encrypt` dictionary, replace each string (also inside stream dictionaries, arrays and nested dictionaries) with a hex string encrypted by `security.getEncryptFn(objectNumber, generationNumber)`. Signature `/Contents` strings are encrypted too (D27): an exemption would let a tampered source carry plain text into the copy. Before encrypting, cross-reference and object streams of the input are dropped, a direct trailer `/Info` is made indirect, and a direct `/Root` is refused.
4. Save without object streams.
5. Self-check: reload with the user password and compare the page count and every object; read the raw file and require AES-256 (V 5, R 6, `/StdCF` with `/AESV3`), the requested `/P`, a trailer that holds only references and `/ID`, and an AES-shaped value for every string outside `/Encrypt`. On failure throw, so a broken file is never written.

Policy (D12, D13):

- Refuse when the modify permission (bit 4) is denied: "The owner of this PDF does not allow changes, so it cannot be stamped."
- Each feature respects its own permission (D29): shrink also needs annotate (bit 6), the cover also needs assemble (bit 11). A denied feature is skipped with a note; the stamp itself still goes ahead.
- When the typed password is the owner password and the source has an open password (D28), the dialog asks for a new open password for the copy, so the owner password is never handed on. The unlock reports which password matched (`passwordKind`); a password that cannot be confirmed as the user password counts as the owner password. The new open password may not equal the typed one, or read the same to the source's handler (its first 32 Latin-1 bytes for revisions 2 to 4, its first 127 UTF-8 bytes for revisions 5 and 6) (`open-password-is-owner`). A password that is both the user and the owner password counts as the user password: whoever holds it already has full rights.
- "Keep password protection", on by default: AES-256; user password = the password the user typed when it is the user password (`""` for owner-only files), or the new open password (D28); the source's permissions; a random owner password. The owner of the original keeps the original file.
- Turning protection off is allowed only when the source denies no permission; otherwise the toggle stays on, with a note that says why.
- Protected inputs are always stamped to a new file (no overwrite), so the protected original stays as it was.
- The new-PDF notice keeps skipping protected PDFs.
- pdf.js never receives the password: the preview and the overlap check read the unlocked bytes held in memory.
- `@cantoo/pdf-lib` is pinned to exactly 2.11.1 (D23), and canary tests (§5.7) fail if an update changes the behaviour either workaround depends on.

#### 5.5.5 Signed PDFs (F20)

- `signatures.ts` walks `/AcroForm /Fields` and `/Kids` (cycle-safe) for `/FT /Sig` (the field type can be inherited) whose `/V` dictionary has `/ByteRange`. It also reports certification (catalog `/Perms` with `/DocMDP`). It never calls `getForm()` (§5.1 item 4).
- `PreflightResult.signatures` is `{ count, certified }`. For a protected file it is filled after unlocking.
- Dialog: a warning that cannot be dismissed; the Stamp button reads "Stamp anyway"; overwrite is disabled ("Signed PDFs are always stamped to a new file").
- Save (D14): a signed, unprotected input is saved as an incremental update (`forIncrementalUpdate`). The signed bytes stay an exact prefix, so the signature still covers its revision, and validators report changes after signing (their exact wording is UNVERIFIED). A signed and protected input is fully rewritten, and the warning says the signature will no longer be valid.
- Signature dictionaries are never removed or edited.
- `quickStamp` on a signed PDF opens the dialog.

#### 5.5.6 Watermark (F18)

- The watermark code moves to `watermark.ts`. Text works as in v0.1.
- Image (`watermark-image`, PNG or JPG): centered on the visible page; width = `watermark-image-width-pct` percent of the visible width; height from the image's aspect; rotated by `watermark-angle` around its center; `watermark-opacity`. A PNG keeps its transparency. The image replaces the text (D19).
- `first-page-watermark: false` hides the watermark (text or image) on page 1 of the PDF.
- Drawing order: letterhead (when `over`), watermark, then header and footer, as today.
- A missing or unreadable image: no watermark, and a note in the dialog (the logo pattern).

#### 5.5.7 Odd and even pages (F19)

- `mirror-even-pages: true`: on even pages (by the PDF's own page number), swap the `*-left` and `*-right` slots of header and footer, the logo side, and `band-left-mm` with `band-right-mm`. Center slots do not change. The page plan carries the mirrored values, so the overlap check and the drawing agree (D18).

#### 5.5.8 Letterhead (F22)

The storage and drawing design is in [ADR-0008](decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md). Core API:

```ts
export interface LetterheadInfo {
  pageCount: number;
  width: number;   // visible size of page 1, points
  height: number;
  error: 'encrypted' | 'empty' | 'unreadable' | null;
}
export function inspectLetterhead(bytes: Uint8Array): Promise<LetterheadInfo>; // for the kit editor
// letterhead.ts also exports the helpers stamp.ts uses: embed each template once, then draw it per page.
```

- `StampAssets` gains `letterhead` and `letterheadFirst` (bytes), read by `prepareStamp` from the kit folder.
- At stamp time, a template that is missing, password-protected, empty or unreadable is skipped and the dialog shows a note naming the reason (the logo pattern); the preview makes the gap visible. The kit editor already refuses to save such a template, so this only happens when files change outside the editor.
- Warning code `letterhead-size`: the template's aspect differs from a page's by more than 1 % (reported once, with the pages).

#### 5.5.9 Cover page (F23)

```ts
export interface CoverOptions {
  size: { width: number; height: number }; // visible size of the PDF's page 1
  index: number;                            // insert position; 0 for the stamp
}
export function createCoverPage(
  doc: PDFDocument, kit: Kit, assets: StampAssets, ctx: StampContext, options: CoverOptions,
): Promise<PDFPage>;
```

- Layout (constants in `cover.ts`): the kit logo centered, 25 mm high, its top edge at 20 % of the page height from the top. The title in the bold variant of the kit font, primary color, 28 pt, wrapped between the side bands, at most 4 lines; a longer title shrinks in 2 pt steps down to 16 pt and is then cut with "…". The title starts 15 mm below the logo (at 35 % from the top without a logo). The subtitle in the regular font, secondary color, 14 pt, at most 2 lines, 8 mm below the title. The date in the regular font, secondary color, 11 pt, above the bottom band.
- Text goes through placeholders and WinAnsi like every slot. On the cover, `{page}` is empty and `{pages}` is the PDF's own page count.
- Rules (D17): the cover is inserted at index 0, with page 1's visible size and no rotation. It never gets a header, footer, page number or letterhead. It gets the watermark when `watermark` is on. First-page options keep meaning the PDF's own first page. `{page}`, `{pages}` and the odd/even parity count the PDF's own pages only.
- Page labels: when the input has no `/PageLabels`, add `0 → /P (Cover)` and `1 → /S /D /St 1`, so viewers show "Cover, 1, 2, …". When it has a flat `/Nums` array, shift every key by one and add the cover label. A label tree with `/Kids` is left as it is, with a `page-labels` warning.
- Bookmarks, links and named destinations need no change: they reference page objects, not page indexes.
- Reuse: the later dossier release calls `createCoverPage` on its merged document; nothing in it depends on the stamp loop.

#### 5.5.10 Multi-page preview (F24)

- `pdf-preview.ts` gets a `PreviewDocument` handle: it opens the stamped bytes once (via `loadPdfJs()`), renders any page on request (`render(pageIndex, host, isStale)`) and is destroyed when the dialog closes or the stamped result changes.
- A pager sits under the preview: previous, next, "Page N of M". The overlap warning's page numbers show that page in the preview.
- Limits stay: no preview above 10 MB; a failure shows "Preview unavailable" and never blocks stamping.

#### 5.5.11 Stamped content marked as artifacts (D24)

The stamp's own drawing (letterhead, watermark, header, footer, logo) is wrapped in `/Artifact BMC … EMC`. Assistive technology then skips it in tagged PDFs, and the tags of the original content stay intact. The content of the generated cover page is not tagged; this is a known limitation for tagged PDFs.

### 5.6 Contracts (0.2.0)

```ts
// core/types.ts additions
export type StampWarningCode =
  | 'unsupported-characters' | 'unknown-placeholder' | 'overlap'
  | 'shrink' | 'letterhead-size' | 'page-labels' | 'user-unit';
export interface SignatureInfo { count: number; certified: boolean; }
export interface PreflightResult {
  encrypted: boolean;
  encryption: EncryptionInfo | null;
  pageCount: number;
  title: string | null;
  signatures: SignatureInfo; // count 0 for a protected file until it is unlocked
  error: string | null;
}
export interface StampAssets {
  logo?: Uint8Array; logoType?: 'png' | 'jpg';
  watermarkImage?: Uint8Array; watermarkImageType?: 'png' | 'jpg';
  letterhead?: Uint8Array; letterheadFirst?: Uint8Array;
}
export interface StampOptions {
  shrink?: boolean;      // per-stamp toggle; default: the resolved kit value
  incremental?: boolean; // signed, unprotected inputs (D14)
}

// core/stamp.ts
export function stampPdf(
  input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext, options?: StampOptions,
): Promise<StampResult>;

// core/overlap.ts
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[], options?: { shrink?: boolean }): StampWarning[];
```

### 5.7 Performance budget and tests (F21)

| Scenario (Node on the CI runner) | Budget | Baseline, 2026-12-05 |
| --- | --- | --- |
| 20-page PDF, every feature on (header, footer, logo, page numbers, image watermark, shrink, letterhead, cover, mirroring) | < 2 s | about 0.1 s |
| 200-page PDF, same kit | < 15 s | about 0.8 s |
| 200-page protected PDF: unlock, stamp, protect | < 15 s | not measured (UNVERIFIED; expected about 2 s) |
| Overlap text extraction, 200 pages (pdf.js) | < 10 s (the dialog's budget) | about 1 s |

The baseline was measured on a developer machine (Node 22) with library calls that approximate the 0.2.0 pipeline (text stamping, the shrink wrap with annotation updates, a letterhead drawn under each page), not with `stampPdf` itself.

- The tests live in `test/perf.test.ts` and run in `npm test` (D21). Fixtures are generated in `beforeAll` (45 lines of text and one link per page), not committed. One warm-up run is excluded from timing; the timings are printed.
- Budgets more than ten times the baseline keep CI from flaking, while a real regression (for example a walk that grows with pages × objects) still fails.
- The PRD metric (< 2 s for 20 pages on a mid-range laptop, from the Stamp click to the notice) is checked by hand ([TESTING-GUIDE §3.5](TESTING-GUIDE.md#35-manual-checklist-additions-obsidian)).
- Canary tests (`test/library-canary.test.ts`) assert the library behaviours the workarounds depend on are still present (the two bugs of §5.1, and the password load that also decrypts signature `/Contents`) in the pinned version. If an update fixes one, the test fails and the matching workaround is removed before release.

### 5.8 Security and privacy (0.2.0)

- **Password.** Typed into a masked field in the stamp dialog; held only by that dialog; used to unlock; dropped when the dialog closes (field cleared, references released). Never written to settings (`data.json`), kits, notes, file names or the output's metadata. Never logged, never shown in a notice, never put in an error or exception message, never passed to pdf.js. JavaScript cannot wipe a string from memory; this is accepted.
- **Unlocked bytes.** Memory only; never written to the vault, a backup or a temp file. When protection is kept, the output is written only after `protectPdf` succeeds.
- **Owner password of a protected output.** Random and never stored.
- **Permissions are honored** (D12); the plugin never removes a restriction.
- **Signed inputs** are never overwritten; signature dictionaries are never edited.
- **Templates and images** are untrusted input like any PDF: parsed with caught errors and the existing size limits; a template that needs a password is rejected.
- **No network** (unchanged; the network guard covers the bundle).
- **Tests:** the error messages of unlock, protect and stamp never contain the password, and nothing is logged during the encryption tests (console spied).

### 5.9 Dependencies (0.2.0)

No new runtime or dev dependency. `@cantoo/pdf-lib` moves from `^2.11.1` to exactly `2.11.1` (D23), because the two workarounds depend on its current behaviour. Upgrades go through the canary tests. The dependency table in §3 is updated when the pin lands.

### 5.10 Risks (0.2.0)

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| A library update fixes string encryption and workaround B encrypts strings twice | Medium | High | Exact pin; canary test fails the build; round-trip tests with pdf.js |
| A library update changes how cross-reference streams are decrypted | Medium | Medium | Canary test; workaround A fails closed (`damaged`) |
| Shrink misplaces content on unusual PDFs (several unbalanced `q`, NoZoom annotations) | Low | Medium | Shrink is opt-in; preview; real-world fixtures (D25) |
| Signature validators word the change after signing more harshly than the warning says | Medium | Low | The warning says checks will report the change; the signed original is always kept |
| Incremental save is slow on large signed PDFs (change tracking scans every object) | Low | Low | Signed PDFs are usually short; a 200-page signed fixture in the performance tests (timing UNVERIFIED) |
| A letterhead drawn under the content is hidden by an opaque page background (scans) | Medium | Medium | `letterhead-layer: over`; hint in the editor; preview |
| Passwords with non-ASCII characters are rejected for older encryption (RC4, AES-128) | Low | Low | UNVERIFIED; documented limitation; the user sees "Wrong password" |
| The overlap check misses pages of huge PDFs | Medium | Low | The dialog says how many pages were checked |
| The cover shifts the input's own page labels | Low | Low | Flat label lists are shifted; otherwise a warning |
| Decision numbers (D11 and later) clash with another branch | Low | Low | Renumber when merging |

## 6. Done when

- [x] Stack chosen and justified.
- [x] Data model and contracts cover every flow in `APP-FLOW.md`.
- [x] Security, validation and environments defined.
- [x] `Project facts` in `AGENTS.md` filled with real commands.
- [x] Header `Status` set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [x] 0.2.0: every new kit key has a type, default and validation, and a migration from schema 1 (§5.3, §5.4).
- [x] 0.2.0: library feasibility checked with file references; unverified points marked (§5.1).
- [x] 0.2.0: owner decisions D11 to D29 recorded in PRD §5.6.
