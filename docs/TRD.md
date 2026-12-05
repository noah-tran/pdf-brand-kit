Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-05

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
| `@cantoo/pdf-lib` ^2.11.1 | Load, draw, save PDFs | MIT | runtime (bundled) | Active, 2.11.1 (2026-09) |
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

## 5. Done when

- [x] Stack chosen and justified.
- [x] Data model and contracts cover every flow in `APP-FLOW.md`.
- [x] Security, validation and environments defined.
- [x] `Project facts` in `AGENTS.md` filled with real commands.
- [x] Header `Status` set to `Approved` with approver name and date.
