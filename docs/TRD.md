Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections); Project owner, 2026-12-08 (0.3.0 sections); Project owner, 2026-12-10 (§6.2 shipped values)
Last updated: 2026-12-10
Change log: 2026-12-05 added §5 "Release 0.2.0 design", approved by the owner on 2026-12-05; sections 1 to 4 are the approved v0.1 design, changed only where the 2026-12-06 entry below says. 2026-12-05 §5.5.4 and §5.7 updated for owner decisions D27 to D29 (signature strings encrypted, owner password detected, permissions per feature) after the 8.14 security review. 2026-12-06 (owner-approved) §2.4 (a pointer to §5.6), §3 (the `@cantoo/pdf-lib` row), §5.1, §5.2, §5.5.3, §5.5.4, §5.5.8, §5.5.9, §5.5.11, §5.6, §5.7, §5.9, §5.10 and the new §5.11 updated to match the shipped 0.2.0 code: the letterhead is a Form XObject built by hand from sanitized template content, with limits; the full warning codes and core contracts; library bugs and workaround C, canaries 4 and 5; the /Perms check; D28 restated; performance tests as implemented; known limits. 2026-12-06 (owner-approved, later) §2.4 (a pointer to `removeAsset`), §5.2, the new §5.5.12 and §5.5.13, §5.6 and §5.8 updated to match the shipped code: the `band-fit` warning, the `copyProtection` and `resultNoticeText` contracts, the kit editor's cleanup of unused file copies (`assetsToRemove`, `KitStore.removeAsset`). 2026-12-07 added §2.7 "Compatibility across versions" and updated §2.3 (kit rules, per-note properties, placeholders, single-file kit, plugin settings), §2.4 (stamping behaviour), §5.4, §5.5.9, §5.5.11, §5.8 and §5.11 for ADR-0009 (data compatibility across versions) and ADR-0010 (the stamp mark), approved by the owner on 2026-12-07. 2026-12-07 §2.4 `LoadedKit` gains `frontmatter` (kit.md as read, ADR-0009), approved by the owner on 2026-12-07. 2026-12-08 added §6 "Release 0.3.0 design (phones and tablets)" and updated §2.1, §2.2, §2.6, §4, §5.5.6, §5.5.8 and §5.5.10 for ADR-0011; the former §6 "Done when" is now §7; approved by the owner on 2026-12-08. 2026-12-10 §6.2 gains "Values shipped in 0.3.0": the five values were set without device measurement by the owner's decision of that day (ADR-0011), approved by the owner on 2026-12-10.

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
| Runtime | Obsidian desktop, and from 0.3.0 Obsidian on iOS, iPadOS and Android: `isDesktopOnly: false` (D33, [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)). v0.1.0 to 0.2.x were desktop-only (D10, [ADR-0003](decisions/0003-desktop-only-first-release.md)). Files from outside the vault stay desktop-only, behind `Platform.isDesktopApp` (§6.6). | Core has no Node API. |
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
- Desktop-only code sits in `platform/` and is reached through a dynamic check of `Platform.isDesktopApp`. From 0.3.0 the plugin runs on phones and tablets, and these guards keep files from outside the vault desktop-only (§6.6).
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

- `brand-kit-schema` is an integer. Load: if lower than current, run migrations in order in memory; write back only on save. If higher than current: open read-only with a warning. Every kit change (a new key, enum value or path extension, a widened range, a new meaning) raises it by one and registers a migration step (ADR-0009). Nothing writes a kit with a higher schema: Duplicate and Export copy it as written, Import refuses it.
- Keys, enum values and ranges are never removed or narrowed, and the defaults of existing keys never change.
- Unknown keys are preserved on save (other plugins or users may add properties).
- Validation: hex colors, `font` is one of the three standard fonts, numbers in range (opacity 0–1, sizes 4–200), the logo file exists and is PNG/JPG.

#### Per-note properties (F2, F13)

| Property | Meaning |
| --- | --- |
| `brand` | Kit name. Overrides the default kit. |
| `brand-<key>` | Overrides kit key `<key>` for this note, for the keys in `OVERRIDABLE_KEYS` (`src/core/types.ts`; schema 2 additions in §5.3). Older versions ignore `brand-*` properties they do not know. |

#### Placeholders (F4)

| Placeholder | Value |
| --- | --- |
| `{title}` | Note title (file base name, or `title` property if present); for a PDF with no note: PDF Title metadata, else file base name |
| `{date}` | Stamp date, formatted with `date-format` |
| `{page}`, `{pages}` | Current page, total pages |
| `{prop:key}` | Any note property; lists joined with ", "; missing → empty |
| `{file}` | PDF file base name |

Text is NFC-normalized, then converted to WinAnsi. All output text goes through this conversion before drawing: typographic characters (curly quotes, dashes, ellipsis, bullet) map to their WinAnsi equivalents, and any other character outside WinAnsi is replaced with `?` and reported as an `unsupported-characters` warning. Unknown placeholders are printed as-is (visible typo, not silent loss). A new placeholder may be added without a schema bump; older versions print it as written, with an `unknown-placeholder` warning.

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

Import validates `format`, rejects paths with `..` or absolute paths, and caps total size at 20 MB. A package whose `formatVersion`, `kitSchema` or kit `brand-kit-schema` is above the plugin's is refused with "This kit was made with a newer version of the plugin." The 20 MB cap may rise, never fall.

#### Plugin settings (`data.json`)

`kitsRoot` (string), `defaultKit` (string), `offerToStampNewPdfs` (bool, default false), `outputSuffix` (default " (branded)"), `allowOverwrite` (bool, default false), `tipDismissed` (bool, default false; set after the first stamp, hides the margin tip). Additive only: keys are added, never renamed, retyped or reused (ADR-0009).

### 2.4 Contracts

```ts
// core/types.ts (the authoritative definitions; excerpt)
export interface StampAssets { logo?: Uint8Array; logoType?: 'png' | 'jpg'; }
export interface StampContext { title: string; date: string; file: string; properties: Record<string, unknown>; }
export type StampWarningCode = 'unsupported-characters' | 'unknown-placeholder' | 'overlap';
export interface StampWarning { code: StampWarningCode; message: string; page?: number; }
export interface StampResult { bytes: Uint8Array; warnings: StampWarning[]; }
// 0.2.0 adds more warning codes and fields: see §5.6.
// Also in types.ts: Kit, KitFont ('helvetica' | 'times' | 'courier'), LogoPosition, KitLoadResult,
// FieldError, PreflightResult ({ encrypted, pageCount, title, error }), KitPackage, OVERRIDABLE_KEYS, KIT_SCHEMA_VERSION.

// core/stamp.ts
export function stampPdf(input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext): Promise<StampResult>;
export function preflight(input: Uint8Array): Promise<PreflightResult>;

// core/overlap.ts — text boxes in visual page coordinates (origin bottom-left), produced by pdf.js in the Obsidian layer
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[]): StampWarning[];

// ports/kit-store.ts — v1 implementation: VaultKitStore
export interface LoadedKit { kit: Kit; body: string; extra: Record<string, unknown>; frontmatter: Record<string, unknown>; errors: FieldError[]; readOnly: boolean; } // frontmatter (0.2.1, ADR-0009): kit.md as read; Duplicate and Export copy it for a read-only kit
export interface KitStore {
  list(): Promise<KitSummary[]>;
  load(id: string): Promise<LoadedKit>;
  save(id: string, kit: Kit, body?: string): Promise<void>;
  readAsset(id: string, path: string): Promise<Uint8Array>;
  writeAsset(id: string, path: string, data: Uint8Array): Promise<void>;
  // 0.2.0 adds removeAsset(id, path): Promise<boolean>, see §5.6.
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
- Every page the stamp processes, and the cover, starts its stamp stream with the stamp mark `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC EMC` (`/Cover` on the cover) (ADR-0010).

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
| Mobile | Manual device checks from 0.3.0 ([TESTING-GUIDE §4](TESTING-GUIDE.md#4-release-030-additions-phones-and-tablets)) | The owner's iPhone, iPad, Android phone and Android tablet, with the test vault and its plugin folder synced to them |
| Release | Community directory | GitHub release with `main.js`, `manifest.json`, `styles.css`, built and attested by a GitHub Actions workflow on a tag push ([ADR-0006](decisions/0006-release-via-github-actions.md)) |

### 2.7 Compatibility across versions

Accepted by the owner on 2026-12-07 ([ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md)). Release 1.0.0 is a data-compatibility promise: kits, `.brandkit.json` packages and note properties written by any released version keep working in every later version, migrated automatically. The rules apply from 0.2.1. [ADR-0009 §2](decisions/0009-data-compatibility-across-plugin-versions.md#2-the-frozen-surface) holds the full tables.

**Frozen surface.**

- The keys, types, units, allowed values and defaults of the kit file (`kit.md` frontmatter, schema 2) and the parse rules of `parseKit`.
- The kit folder layout (`<kits root>/<kit folder>/kit.md`, with `assets/` and `blocks/`).
- The kit package format (`formatVersion` 1), with a size cap that may rise, never fall.
- The note properties `brand` and `brand-<key>` (`OVERRIDABLE_KEYS` only grows) and the placeholders.
- The command ids (added, never renamed, removed or reused).
- The names of the files the plugin writes (the stamped copy, the overwrite backup, the export).
- The output guarantees: input unchanged, Info, XMP, outline, links and destinations kept, incremental update for signed input, artifacts, the cover's page label, layout within 0.5 pt, and the stamp mark of ADR-0010.
- The settings (`data.json`): additive only.

**Not covered.** UI text and notices, CSS classes, warning codes and messages, the TypeScript API of `src/core` and `src/importers`, the bytes of a stamped file as long as the guarantees hold, the order of keys and the YAML formatting in `kit.md`, how the Rhino theme importer maps fields, speed and memory use.

**Change rules.**

1. Every kit change bumps `brand-kit-schema` and registers `MIGRATIONS[n]` (an identity step when nothing moves). Within one schema number, nothing that `parseKit` accepts or rejects changes.
2. Prefer a new key to a new value of an existing key while 0.1.x and 0.2.0 are in use.
3. Nothing narrows: accepted keys, enum values and ranges stay accepted, and defaults of existing keys never change.
4. Old formats are read forever (kit schemas 0, 1, 2 and every later one; package `formatVersion` 1). Migrations are never deleted.
5. Nothing writes a kit it cannot read: an older plugin opens a newer kit read-only and may stamp with it; Duplicate and Export copy it as written; Import refuses it.
6. An older version ignores `brand-*` properties it does not know. New overridable keys are named `brand-<kit key>`.
7. `minAppVersion` may rise in a minor release; the README names the last release for older Obsidian versions.
8. New surfaces (such as the 0.4.0 dossier notes) carry a format version of their own from their first release and follow rules 1 to 5, with no "experimental" exemption.

**Enforcement** (tests and the skew check): see [ADR-0009 §4](decisions/0009-data-compatibility-across-plugin-versions.md#4-enforcement) and [TESTING-GUIDE §2.2](TESTING-GUIDE.md#22-core-tests-in-detail).

## 3. Dependencies

Runtime dependencies are bundled into `main.js`; all must be GPL-3.0-compatible (for example MIT, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0). This project itself is GPL-3.0-or-later ([ADR-0004](decisions/0004-license-gpl-3-or-later.md)). Sizes are minified + gzip from research Q1.

Runtime and build dev dependencies match `package.json`; the lint-only dev dependencies match `tools/lint/package.json`. The production `main.js` is about 270 KB gzipped, almost all of it `@cantoo/pdf-lib` and its own dependencies.

| Package | Use | License | Where | Status |
| --- | --- | --- | --- | --- |
| `@cantoo/pdf-lib` 2.11.1 (exact pin, D23) | Load, draw, save PDFs | MIT | runtime (bundled) | Active, 2.11.1 (2026-09). Pinned because three workarounds depend on its behaviour (§5.1 items 2, 3 and 11) and the template content cap depends on how it builds its stream decoders (canary 5); upgrades go through `test/library-canary.test.ts` |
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
| Large PDFs exhaust memory on mobile | Medium from 0.3.0 | High: the app reloads and the stamp is lost | Measured size and page limits on phones and tablets, with a margin of 2 on the weakest test device; preview and overlap check skipped above a lower size; one pdf.js document at a time (§6.2, §6.3) |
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
| 1 | Open a protected PDF with its password | Works with the Standard security handler, `/V` 1, 2, 4 and 5 (RC4 40 and 128 bit, AES-128, AES-256), with the user or the owner password. The password `""` opens files whose user password is empty. Verified: AES-256, AES-128, RC4-128 and RC4-40 with both passwords, with and without object streams (`test/encryption.test.ts`); owner-only files with `""`. The library does not say whether the user or the owner password matched. | `api/PDFDocumentOptions.ts` line 37 (`password`); `api/PDFDocument.ts` lines 219–236 (decrypting re-parse); `core/crypto.ts` lines 1610–1623 (filter and algorithm checks), 1727 (`NEEDS PASSWORD`), 1749 (`Password incorrect`) | Unlock in the core (§5.5.4). |
| 2 | Library bug: decryption and cross-reference streams | When a protected file uses a cross-reference stream, the parser also decrypts that stream, which the PDF standard never encrypts. The stream becomes an invalid object and the trailer loses `/Info` and `/ID`: Title, Author and the file ID disappear, and strict loading (`throwOnInvalidObject`) fails. Verified. | `core/parser/PDFObjectParser.ts` lines 272–277 (every stream is decrypted); `core/parser/PDFParser.ts` lines 186–199 (the xref stream is parsed after that) | Workaround A (§5.5.4). Verified: its output reloads in strict mode without a password; pdf.js reads Title, bookmarks, links and named destinations. |
| 3 | Library bug: writing protected output | `encrypt()` followed by `save()` encrypts streams only, never strings. Title, bookmark titles, link URIs and named destinations come out as garbage in pdf.js. With object streams some strings are encrypted and some are not, and the library cannot reload its own file. Verified. | `core/writers/PDFWriter.ts` lines 276–286 (`encrypt()` handles `PDFStream` only); `api/PDFDocument.ts` line 1906 | Workaround B (§5.5.4) with the public `getEncryptFn()` (`core/security/PDFSecurity.ts` line 437). Verified with pdf.js (user and owner password) and with a strict reload in the library. |
| 4 | Detect digital signatures | A raw walk of `/AcroForm /Fields` and `/Kids` for `/FT /Sig` whose `/V` has `/ByteRange`, plus `/SigFlags` and the catalog's `/Perms`, works. `getForm()` must not be used: it adds an AcroForm to a PDF that has none, and it deletes XFA form data. Verified. | `api/PDFDocument.ts` line 382 (`getForm`); `core/structures/PDFCatalog.ts` line 47 (`getOrCreateAcroForm`) | Core module `signatures.ts` (§5.5.5). |
| 5 | Incremental update | `load(bytes, { forIncrementalUpdate: true })` then `save()` appends the changes, and the original bytes stay an exact prefix of the output. Stamped text, the shrink wrap and an inserted cover page all work in this mode, for inputs with a classic xref table and with xref streams: pdf.js reads the result and the library reloads it strictly. Verified with a fake signature (no real certificate). How signature validators word the change: UNVERIFIED. Changes inside an object are tracked by scanning every object of the file, which is slow on large files. | `api/PDFDocument.ts` lines 196–253 (option) and 1994–2022 (save appends); `core/PDFContext.ts` lines 395–420 (change tracking) | Signed PDFs (§5.5.5, D14). |
| 6 | Page boxes and rotation | `getCropBox()` falls back to the MediaBox and orders the corners, but it does not intersect with the MediaBox. `/Rotate` is inherited. pdf.js shows `CropBox ∩ MediaBox`, treats a `/Rotate` that is not a multiple of 90 as 0, and honors `/UserUnit`. Verified. | `api/PDFPage.ts` lines 160–163 and 504–507; `core/objects/PDFArray.ts` line 118 (`asRectangle`); `get view()` and `get rotate()` in `pdfjs-dist/legacy/build/pdf.worker.mjs` | §5.5.1 aligns the core with the viewer. |
| 7 | Transform existing page content (shrink) | Works. `normalize()` wraps the existing content in one `q`/`Q` pair; a new stream with `q`, a `cm` matrix and a clip inserted after it, and a `Q` stream before its end, scale the content while later drawing stays unscaled. `scaleContent()` and `translateContent()` are unsuitable: they also wrap the stream the stamp is drawn into. `scaleAnnot()` only multiplies. Verified with pdf.js on A4, `/Rotate 90`, CropBox-offset and state-leaking pages: positions matched the math exactly. | `core/structures/PDFPageLeaf.ts` lines 125 (`wrapContentStreams`) and 204 (`normalize`); `core/parser/PDFObjectParser.ts` line 231 (parsed pages normalize); `api/PDFPage.ts` lines 588, 646, 678 and 1740 | [ADR-0007](decisions/0007-shrink-content-with-a-wrapped-transform.md). |
| 8 | Annotations are not in the content stream | They must be moved separately: `Rect`, `QuadPoints`, `L`, `Vertices`, `CL`, `InkList` and `Path` take the full transform, `RD` takes the scale only. Verified for a link `Rect`; the other keys follow the same code path [inferred]. | Experiment only | ADR-0007. |
| 9 | Draw a page of another PDF (letterhead) | `embedPage(page, box)` creates a Form XObject. The default box is the MediaBox (pass the effective box instead). Embedding ignores the template's `/Rotate` (our matrix handles it). A page without content throws `MissingPageContentsEmbeddingError`. `embedPdf()` loads with default options, so a protected template fails. A stream inserted at index 0 of `/Contents` draws under the page. Verified with pdf.js: a template with `/Rotate 90` and a CropBox, drawn under A4, Letter (fit scale 0.94) and `/Rotate 90` and `270` pages, came out upright where expected. | `core/embedders/PDFPageEmbedder.ts` lines 40–60 and 85–106; `api/PDFDocument.ts` lines 1755–1773, 1807 and 1849; `api/PDFPage.ts` line 1192; `api/operations.ts` line 171 | [ADR-0008](decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md). This was the first design. The shipped code does not call `embedPage`: it builds the Form XObject by hand from sanitized template content (`src/core/letterhead.ts` and `src/core/template-content.ts`), because `embedPage` copies the whole template page (content stream, annotations, structure entries) and has no limit on decoded size. The matrix math and the `/Contents` insert verified here are used unchanged. Limits: §5.5.8. |
| 10 | Marked content | `beginMarkedContent()` and `endMarkedContent()` exist. | `api/operators.ts` lines 364–367 | §5.5.11. |
| 11 | Library bug: decrypted literal strings are not escaped | The decrypting parse decrypts the literal strings of a top-level object and puts the raw bytes into a string object that is supposed to hold the escaped form. Saved, those bytes are read as PDF syntax: a parenthesis breaks the file, a backslash eats the next character (`C:\t` comes back as `C:` and a tab), UTF-16 text is garbled, and a crafted value can add keys to a dictionary. Hex strings are not affected. Strings of objects that came out of an object stream are not affected either, because nothing decrypts those one by one. Verified (canary 4). | `core/parser/PDFObjectParser.ts` lines 159–162 (`actualValue = arrayAsString(decrypted)`) | Workaround C (§5.5.4): every decrypted literal string of a top-level object becomes a hex string of its bytes. |
| 12 | Library bug: strings in a cross-reference stream dictionary are decrypted | The dictionary of a cross-reference stream is never encrypted, but the decrypting parse decrypts its strings too. The trailer's `/ID` (a direct array there) and a direct `/Info` would come out as decrypted plain text, which is then written raw and can add trailer keys. This is the same cause as item 2, seen on strings instead of on the stream. Verified (`test/encryption-xref-trailer.test.ts`). | `core/parser/PDFObjectParser.ts` lines 112–121 and 159–162 (every string of an indirect object is decrypted); `core/parser/PDFParser.ts` lines 186–199 | Part of workaround A (§5.5.4): `/ID` and a direct `/Info` always come from the raw pass, where they are as the file has them. |

Nothing in the 0.2.0 scope is infeasible with the library. Items 2, 3, 11 and 12 are library bugs with small workarounds that use public API only; §5.7 adds canary tests so a library update cannot silently break them (§5.7 lists the five canaries). One more behaviour is pinned because a limit depends on it: how the library builds its stream decoders, which the template content cap relies on (canary 5, §5.5.8).

### 5.2 Architecture changes

```text
src/core/
├── stamp.ts            # orchestrates the page plan; full save, or incremental save for signed PDFs
├── page-plan.ts        # NEW: per page: frame (effective box, rotation), page number, first/even, mirrored slots, band extents
├── page-geometry.ts    # NEW: readPageGeometry(page): effective box, /Rotate as pdf.js reads it, /UserUnit; shared by the stamp (target pages) and the letterhead (template pages)
├── layout.ts           # effective box (CropBox ∩ MediaBox); rotation rule aligned with pdf.js
├── fonts.ts            # NEW: FONT_NAMES, the standard fonts a kit can name (regular and bold); shared by the stamp and the cover
├── image.ts            # NEW: sniffImage(), PNG or JPEG by magic bytes; shared by the stamp and the cover
├── artifact.ts         # NEW: drawAsArtifact(), the /Artifact BMC … EMC wrapper (§5.5.11)
├── shrink.ts           # NEW (ADR-0007): reserves, matrix, content wrap, annotations, destinations
├── watermark.ts        # NEW: text and image watermark (moved out of stamp.ts)
├── letterhead.ts       # NEW (ADR-0008): inspect, build the Form XObject once from sanitized content, fit matrix, under or over; the template limits (§5.5.8)
├── template-content.ts # NEW: cleanTemplateContent(): removes structure marks from a template's content and balances q/Q and marked content (§5.5.8)
├── letterhead-field.ts # NEW: the texts of a letterhead picker in the kit editor (size and page count, "Reading the letterhead…", inline errors)
├── cover.ts            # NEW: createCoverPage(), page labels, coverPageCount(); reusable by the later dossier release
├── encryption.ts       # NEW: inspect, unlock (workarounds A and C, /Perms check, password kind), protect (workaround B), permissions
├── password-flow.ts    # NEW: the pure decisions and fixed texts of the stamp dialog's password flow, protection row and permission notes (Flow 7); copyProtection() and resultNoticeText() for the result notice
├── signatures.ts       # NEW: signature and certification detection (raw walk, never getForm())
├── overlap.ts          # all pages; shrink-aware; mirrored bands; grouped warnings; the time-budget page loop
├── band-fit.ts         # NEW: bandItemsCollide() and bandFitWarnings(): the stamp's own header or footer items against each other and the page edge (§5.5.12)
├── asset-cleanup.ts    # NEW: assetsToRemove(): which files the kit editor copied into assets/ that no kept field uses (§5.5.13)
├── preview-pager.ts    # NEW: the page-index logic of the preview pager and the clickable page lists of overlap warnings
├── kit-schema.ts       # schema v2, migration 1 → 2
└── types.ts            # new types (§5.6)
src/obsidian/
├── stamp-modal.ts      # password step, protection row, signature warning, shrink toggle, overlap progress, pager
├── stamp-service.ts    # unlock and protect calls, new assets (watermark image, letterheads), output rules
├── stamp-preview.ts    # the preview area and pager of the stamp dialog; owns the PreviewDocument
├── pdf-preview.ts      # PreviewDocument (open once, render any page); extractTextBoxes with a time budget
├── vault-kit-store.ts  # KitStore over the vault; removeAsset() moves one file under assets/ to the trash
└── kit-editor-modal.ts # sections: Watermark (image), Pages, Make room, Letterhead, Cover; removes unused file copies when it closes (§5.5.13)
```

The shared modules `page-geometry.ts`, `fonts.ts`, `image.ts` and `artifact.ts` exist so that the stamp, the cover and the letterhead use one reading of the page, one font table, one image check and one artifact wrapper, and cannot disagree. All of them are pure.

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
- A kit with a schema above 2 opens read-only, as today. Duplicate and Export copy it as written; Import refuses it (ADR-0009).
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

- `extractTextBoxes(bytes, { budgetMs, onProgress, isStale, shouldStop, now })` in `pdf-preview.ts` reads pages in order until all are read, the budget is spent, or `shouldStop()` turns true (the **Skip check** link). The page loop itself is the pure `readPagesWithBudget` in `core/overlap.ts`, with an injected clock (`now`) so tests do not depend on real time. The budget is checked between pages, never inside one, so a page that was started is finished; the first page is always read unless `shouldStop` is already true. The existing 30 s pdf.js timeout still stops a page that hangs. `onProgress(checked, total)` is called with `(0, total)` at the start and after every page. `isStale()` turning true (the dialog closed) stops pdf.js and rejects the call. It returns `{ pages, checked, total, stoppedBy }`, where `stoppedBy` is `'complete'`, `'time'` or `'skipped'`; `incompleteCheckMessage` turns that into the text the dialog shows.
- Budget: `OVERLAP_BUDGET_MS` in `src/core/overlap.ts`, 10 s (D20). In Node, reading the text of a generated 200-page PDF took about 1 s on 2026-12-05 (§5.7).
- The dialog shows "Checking pages for overlap… N of M". Stamp is disabled until the check ends; a **Skip check** link ends it early. An incomplete check shows "Checked N of M pages (time limit)".
- `findBandOverlaps(kit, pages, { totalPages, shrink })` reads the page plan (first page, mirrored bands) and maps the boxes with the shrink map when shrink is on. `totalPages` is the page count of the whole document when `pages` holds only the pages that were read in time (it defaults to `pages.length`), so the plan of the pages that were read matches what the stamp will draw. Warnings are grouped per band with a page list ("header band: pages 1–3, 9"), not one warning per page: the list is in the message and in `StampWarning.pages`.
- Text boxes are cached per input for the dialog's lifetime; changing the kit or the shrink toggle reuses them. (The dialog has no control for note overrides: they are read from the note's properties when the dialog opens, so a change to them needs the dialog closed and opened again.)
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
export type PasswordKind = 'user' | 'owner'; // which password was typed
export type UnlockFailure = 'needs-password' | 'wrong-password' | 'unsupported' | 'damaged';
export type UnlockResult =
  | { ok: true; bytes: Uint8Array; passwordKind: PasswordKind | 'none' } // unlocked, unencrypted PDF; kept in memory only; 'none' for a file that is not encrypted
  | { ok: false; reason: UnlockFailure };
export interface OutputProtection {
  userPassword: string; // '' makes an owner-only copy
  permissions: PdfPermissions;
}
export type ProtectFailure = 'input' | 'unavailable' | 'failed';
export class ProtectPdfError extends Error { readonly reason: ProtectFailure; } // fixed message and reason; never the password or a library message
export interface FeaturePermissions { stamp: boolean; shrink: boolean; cover: boolean; }
export type ProtectionPlan =
  | { ok: true; protection: OutputProtection }
  | { ok: false; reason: 'unsupported' | 'modify-denied' | 'needs-password' | 'needs-open-password' | 'open-password-is-owner' };

export function inspectEncryption(input: Uint8Array): Promise<EncryptionInfo | null>; // null: not encrypted
export function unsupportedEncryptionInfo(): EncryptionInfo; // nothing known, nothing allowed
export function unlockPdf(input: Uint8Array, password: string): Promise<UnlockResult>; // never throws
export function protectPdf(plain: Uint8Array, protection: OutputProtection): Promise<Uint8Array>; // throws ProtectPdfError
export function outputProtectionFor(
  source: EncryptionInfo, typedPassword: string, passwordKind: PasswordKind, newOpenPassword?: string,
): ProtectionPlan;
export function mayDropProtection(source: EncryptionInfo): boolean; // only when the source denies nothing
export function featurePermissions(source: EncryptionInfo | null): FeaturePermissions; // null = not encrypted = everything
```

`inspectEncryption` loads with `ignoreEncryption` and reads `/Filter`, `/V` and `/P`. Permission bits follow ISO 32000-1 Table 22: 3 print, 4 modify, 5 copy, 6 annotate, 9 fill forms, 10 accessibility, 11 assemble, 12 high-quality print. It then tries to unlock with `""` to learn whether an open password is needed. For a handler the plugin cannot read, it returns `supported: false` and `needsPassword: true`, with the permissions read from `/P`. `unsupportedEncryptionInfo()` (nothing known, nothing allowed) is used only when `/Encrypt` is missing or is not a dictionary, and by the preflight when the file looks encrypted but `inspectEncryption` finds nothing. In both cases `featurePermissions` allows nothing.

`unlockPdf` (workarounds A and C for §5.1 items 2, 11 and 12):

1. Load with `ignoreEncryption` (raw pass: trailer `/Info` and `/ID`, object types). Refuse as `unsupported` a handler or crypt filter the plugin cannot undo, and as `damaged` a file cut off after its last trailer.
2. Load with `password` (lenient parse).
3. Workaround C (item 11): every decrypted literal string of a top-level object becomes a hex string of its bytes. Objects that came out of an object stream are left alone.
4. Check the permissions of an AES-256 file (below). The result is `damaged` or `unsupported` when the check fails.
5. Find out which password was typed (`passwordKind`, below).
6. Workaround A (items 2 and 12): restore trailer `/Info` and `/ID` from the raw pass (always `/ID`; `/Info` when it is not a reference); drop invalid objects that are cross-reference streams in the raw pass. Any other invalid object fails as `damaged`, which keeps the strict behaviour of v0.1. The trailer must still name the same catalog as the raw pass, and there must be only one catalog when a cross-reference stream was dropped, or the file is `damaged`.
7. Save without encryption (object streams on), reload it strictly without a password, check that every page is there, and return the bytes.

Library errors map to reasons: `NEEDS PASSWORD` → `needs-password`; `Password incorrect` → `wrong-password`; `unknown encryption method` and `unsupported encryption algorithm` → `unsupported`; anything else → `damaged`. Messages never contain the password.

**Permissions of an AES-256 file (`/Perms`).** The library never reads `/Perms`, so an edited `/P` (granting modify, say) would be believed. For a revision 6 file (V 5, AES-256), `unlockPdf` decrypts `/Perms` (one AES block under the file key, derived from the typed password through `/U` or `/O`) and compares its 32 permission bits with `/P` and checks the marker `adb`. A `/Perms` that is missing, is not 16 bytes, disagrees with `/P`, or cannot be decrypted with the typed password makes the file `damaged`. The check fails closed: when Web Crypto is not available, or a call throws, the file is `unsupported`, never trusted. The library derives revision 6 keys without Web Crypto, so a file can unlock where this check cannot run; believing `/P` then would be the very hole the check closes. The length checks come before any Web Crypto call, so a bad `/Perms` is `damaged` in every environment. Revisions 2 to 4 have no `/Perms`. Revision 5 (the withdrawn draft of AES-256) has a `/Perms` as well, but the plugin does not check it (it only accepts the file as a supported handler), so the `/P` of a revision 5 file is believed.

**Which password was typed (`passwordKind`).** The library opens a file with either password and does not say which one matched. `encryption.ts` repeats the library's user password check (revisions 2 to 4 with MD5 and RC4, revisions 5 and 6 with SHA-2 and AES through Web Crypto) against `/U`: `user` only when the typed password is shown to match `/U` (an empty password for an owner-only file included); anything else the library accepted is the owner password. When the check cannot run (no Web Crypto for revisions 5 and 6, an unusual `/Encrypt` dictionary) the answer is `owner`, which asks for more, never fewer, questions downstream. A file that is not encrypted gives `none`.

`protectPdf` (workaround B for §5.1 item 3):

1. Load the stamped plain bytes strictly.
2. Call `encrypt({ userPassword, ownerPassword, permissions, algorithm: 'AES-256' })`. The owner password is 32 random bytes from `crypto.getRandomValues`, as hex; it is never stored or shown.
3. For every indirect object except the `/Encrypt` dictionary, replace each string (also inside stream dictionaries, arrays and nested dictionaries) with a hex string encrypted by `security.getEncryptFn(objectNumber, generationNumber)`. Signature `/Contents` strings are encrypted too (D27): an exemption would let a tampered source carry plain text into the copy. Before encrypting, cross-reference and object streams of the input are dropped, a direct trailer `/Info` is made indirect, and a direct `/Root` is refused.
4. Save without object streams.
5. Self-check: reload with the user password and compare the page count and every object; read the raw file and require AES-256 (V 5, R 6, `/StdCF` with `/AESV3`), the requested `/P`, a trailer that holds only references and `/ID`, and an AES-shaped value for every string outside `/Encrypt`. On failure throw, so a broken file is never written.

`protectPdf` throws `ProtectPdfError` with a fixed message and a `reason`, never the password or a library message: `input` (not a plain PDF this module can protect completely, with its own wording for a file that claims PDF/A conformance, because PDF/A forbids encryption), `unavailable` (no secure random source for the owner password) or `failed` (the library failed, or the read-back found a difference). The stamp dialog shows "Could not protect the branded copy, so nothing was written." for every failure, and adds "This PDF claims PDF/A conformance, which forbids encryption." for the PDF/A case.

Policy (D12, D13):

- Refuse when the modify permission (bit 4) is denied: "The owner of this PDF does not allow changes, so it cannot be stamped."
- Each feature respects its own permission (D29), through `featurePermissions(source)`: the stamp needs modify (bit 4); shrink also needs annotate (bit 6); the cover also needs assemble (bit 11). `null` (a file that is not encrypted) allows everything; a handler the plugin cannot read allows nothing. A denied feature is skipped with a note; the stamp itself still goes ahead. `restrictKit` in `password-flow.ts` applies this to the kit, so shrink and cover stay off for a source that forbids them even when a caller forgets the dialog's toggle.
- `outputProtectionFor(source, typedPassword, passwordKind, newOpenPassword?)` is the one place that decides the protection of the copy. It returns `unsupported` or `modify-denied` for a source that cannot be stamped, `needs-password` for a source that needs a password and was given an empty one (a copy must never open without the password the original asks for), and otherwise the open password of the copy: `""` for an owner-only source, the typed password when it was the user password, or `newOpenPassword` when the typed one was the owner password. Without a new password the plan is `needs-open-password`; an empty one counts as not given. The permissions are the source's own, unchanged.
- When the typed password is the owner password and the source has an open password (D28), the dialog asks for a new open password for the copy, so the owner password is never handed on. The unlock reports which password matched (`passwordKind`); a password that cannot be confirmed as the user password counts as the owner password. D28, as implemented: the new open password may not equal the typed one, or **read the same** to the source's handler (`open-password-is-owner`; `readsAsSamePassword` in `encryption.ts`). Two passwords read the same when either test holds:
  - their first 32 bytes are equal when each character is cut to its Latin-1 byte (the low byte of its code unit) and the result is padded to 32 bytes with the standard's padding string. This is what revisions 2 to 4 read. Revision 5 reads the first 127 such bytes, and two passwords equal in 127 are equal in 32, so this one test covers revisions 2 to 5 (it also refuses a few passwords that revision 5 could tell apart, which only asks the user for another one);
  - their first 127 bytes are equal when each is encoded as UTF-8. This is what revision 6 reads. `EncryptionInfo` does not carry the revision, so both readings are always tried. A password with a lone surrogate is read as low bytes instead of UTF-8 (as the library does for revision 6), so two different strings can be the same bytes.

  So the owner password with anything added after its 32nd character is refused, because for revisions 2 to 4, which cut a password to 32 bytes, the source would open for it as the owner too. For revision 6 (127 bytes of UTF-8) the refusal is only a precaution. A password that is both the user and the owner password counts as the user password: whoever holds it already has full rights.
- "Keep password protection", on by default: AES-256; user password = the password the user typed when it is the user password (`""` for owner-only files), or the new open password (D28); the source's permissions; a random owner password. The owner of the original keeps the original file.
- Turning protection off is allowed only when the source denies no permission; otherwise the toggle stays on, with a note that says why.
- Protected inputs are always stamped to a new file (no overwrite), so the protected original stays as it was.
- The new-PDF notice keeps skipping protected PDFs.
- pdf.js never receives the password: the preview and the overlap check read the unlocked bytes held in memory.
- `@cantoo/pdf-lib` is pinned to exactly 2.11.1 (D23), and canary tests (§5.7) fail if an update changes a behaviour that a workaround depends on (workarounds A, B and C), or that the template content cap depends on (§5.5.8).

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
- A missing or unreadable image: no watermark, and a note in the dialog (the logo pattern). From 0.3.0 the dialog stops before stamping instead and names the file (D40, §6.10); the note is used only for **Stamp without them** on a computer.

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
export function inspectLetterhead(bytes: Uint8Array): Promise<LetterheadInfo>; // for the kit editor; never throws, never needs a password
export const LETTERHEAD_ERROR_TEXT: Record<'encrypted' | 'empty' | 'unreadable', string>; // "it is password-protected", "its first page is empty", "it could not be read as a PDF"
export function letterheadErrorText(info: Pick<LetterheadInfo, 'error' | 'pageCount'>): string; // "it has no pages" for a file without pages
// letterhead.ts also exports the helpers stamp.ts uses: embedLetterhead (build the form once),
// placeLetterhead (the matrix for a page), drawLetterheadUnder and drawLetterheadOver.
// letterhead-field.ts: letterheadFieldState() and formatLetterheadInfo() give the picker texts of the kit editor.
```

- `StampAssets` gains `letterhead` and `letterheadFirst` (bytes), read by `prepareStamp` from the kit folder.
- **How a template becomes a form.** `embedLetterhead` loads the template strictly, keeps only page 1's content and resources (annotations, thumbnails and structure entries are dropped before anything is copied), decodes and joins the content streams under the limits below, cleans the result with `cleanTemplateContent`, copies the resources into the stamped document and writes one compressed Form XObject whose box is the template's effective box. It does not call the library's `embedPage` (§5.1 item 9). One matrix per target page (`placeLetterhead`) chains the template's rotation, the fit or stretch, and the target page's own box and rotation.
- **What the cleaning does** (`src/core/template-content.ts`; bytes in, bytes out, read once in time proportional to the input). It removes every structure mark (`BMC`, or `BDC` with its `EMC`) except optional content (`/OC … BDC`), so a tagged template does not bring marked-content ids that clash with the page's own, or tagged content inside our `/Artifact`. It balances `q`/`Q` and marked content: an unclosed sequence would swallow our own `EMC`, and a stray `EMC` or `Q` would close our `/Artifact` or pop the stamp's graphics state early. Strings, dictionaries, arrays, comments and inline image data are skipped, so an `EMC` inside one is never taken for an operator; where inline image data ends follows pdf.js. A template that draws nothing after the cleaning (only marks and `q`/`Q`) is `empty`. Forms nested inside the template are not cleaned.
- **Limits on a template (untrusted input; fail closed).** A compressed stream can inflate a thousandfold, so reading a template is bounded (ADR-0008 has the reasoning):
  - 32 MB of decoded content for the whole page (`MAX_TEMPLATE_CONTENT`), as one budget across every stage of a filter chain: each decoder's output buffer is requested through `ensureBuffer`, and a request that would take the decoders of the chain over the budget is refused before the memory is allocated;
  - at most 4 filters in the chain of one content stream (`MAX_FILTERS`);
  - each content stream is charged 1 KB on top of its bytes (`CONTENT_STREAM_COST`), so at most 32768 streams fit in the budget;
  - a content entry that is not a stream, a chain that cannot be limited, or any of the limits above makes the template `unreadable`. A chain that cannot be limited is a library whose decoders are no longer built as the cap expects (canary 5, §5.7).

  The cap counts the page's own content streams, not images and not nested forms; the preview decodes those without a limit (§5.11).
- At stamp time, a template that is missing, password-protected, empty or unreadable (including over a limit) is skipped and the dialog shows a note naming the reason (the logo pattern); the preview makes the gap visible. The kit editor already refuses to save such a template, so this only happens when files change outside the editor.
- Warning code `letterhead`: a template was skipped. The text is "The letterhead was skipped because <reason>: <path>", or "The first-page letterhead was skipped because …" for the first-page template alone; the reason is one of "it is password-protected", "its first page is empty", "it has no pages" or "it could not be read as a PDF". A first-page template that cannot be used leaves page 1 without a letterhead; it never falls back to the other template. A template that is missing from the kit folder is noted by `prepareStamp` ("Letterhead file not found, so it was skipped: <path>") and has no warning code. From 0.3.0, a missing template and a template that the stamp skips stop the stamp first (D40, §6.10). The core still reports the `letterhead` warning; the texts above are used only for **Stamp without them** on a computer.
- Warning code `letterhead-size`: the template's aspect differs from a page's by more than 1 % (reported once, with the pages).

#### 5.5.9 Cover page (F23)

```ts
export type CoverWarn = (key: string, warning: StampWarning) => void; // a repeated key is dropped by the caller
export interface CoverOptions {
  size: { width: number; height: number }; // visible size of the PDF's page 1
  index: number;                            // insert position; 0 for the stamp. Page labels are only maintained for 0
  warn?: CoverWarn;                         // receives the placeholder and character warnings of the cover's text, the cover's image warnings and the page-labels warning
  shared?: {                                // objects the caller already embedded in `doc`, so they are not embedded twice
    font?: PDFFont; boldFont?: PDFFont;
    logo?: PDFImage | null;                 // null: no logo
    watermarkImage?: PDFImage | null;       // null: no watermark image
  };                                        // a missing member is embedded from `assets` and the kit
}
export function createCoverPage(
  doc: PDFDocument, kit: Kit, assets: StampAssets, ctx: StampContext, options: CoverOptions,
): Promise<PDFPage>;
export function addCoverPageLabels(doc: PDFDocument, warn?: CoverWarn): void;
export function coverPageCount(kit: Pick<Kit, 'cover'>, inputPages: number): 0 | 1;
```

`warn` and `shared` are how the stamp calls the cover: it passes its own warning collector (`warnOnce`, so a warning with the same key is reported once, whether a page or the cover raised it first) and the fonts, logo and watermark image it has already embedded (so each is embedded once). A caller that passes neither, such as the later dossier release, still gets a complete cover. `coverPageCount` is the one rule for whether a stamp adds a cover: the kit has `cover` on and the PDF has at least one page (the cover takes page 1's size). `stampPdf` and the stamp dialog both call it, so what the dialog announces ("Adds a cover page"), what the preview pager offsets by, and what the stamped bytes contain cannot disagree. The dialog's `coverState` (in `password-flow.ts`) combines it with the owner's permissions (D29): it returns the kit that is really stamped (no cover when the owner forbids inserting pages), the number of pages in front of the PDF's own (0 or 1), the line "Adds a cover page" and the note "This PDF's owner does not allow inserting pages, so the cover is left out." when the kit asks for a cover the owner forbids.

- Layout (constants in `cover.ts`): the kit logo centered, 25 mm high, its top edge at 20 % of the page height from the top. The title in the bold variant of the kit font, primary color, 28 pt, wrapped between the side bands, at most 4 lines; a longer title shrinks in 2 pt steps down to 16 pt and is then cut with "…". The title starts 15 mm below the logo (at 35 % from the top without a logo). The subtitle in the regular font, secondary color, 14 pt, at most 2 lines, 8 mm below the title. The date in the regular font, secondary color, 11 pt, above the bottom band.
- Text goes through placeholders and WinAnsi like every slot. On the cover, `{page}` is empty and `{pages}` is the PDF's own page count.
- Rules (D17): the cover is inserted at index 0, with page 1's visible size and no rotation. It never gets a header, footer, page number or letterhead. It gets the watermark when `watermark` is on. First-page options keep meaning the PDF's own first page. `{page}`, `{pages}` and the odd/even parity count the PDF's own pages only.
- Page labels: when the input has no `/PageLabels`, add `0 → /P (Cover)` and `1 → /S /D /St 1`, so viewers show "Cover, 1, 2, …". When it has a flat `/Nums` array, shift every key by one and add the cover label. A label tree with `/Kids` is left as it is, with a `page-labels` warning.
- Bookmarks, links and named destinations need no change: they reference page objects, not page indexes.
- Reuse: the later dossier release calls `createCoverPage` on its merged document; nothing in it depends on the stamp loop. `createCoverPage` writes the stamp mark with `/Role /Cover`, so the dossier's cover is marked too (ADR-0010).

#### 5.5.10 Multi-page preview (F24)

- `pdf-preview.ts` gets a `PreviewDocument` handle: it opens the stamped bytes once (via `loadPdfJs()`), renders any page on request (`render(pageIndex, host, isStale)`) and is destroyed when the dialog closes or the stamped result changes.
- A pager sits under the preview: previous, next, "Page N of M". The overlap warning's page numbers show that page in the preview.
- Limits stay: no preview above 10 MB; a failure shows "Preview unavailable" and never blocks stamping. Phones and tablets have their own limits (§6.2, §6.3).

#### 5.5.11 Stamped content marked as artifacts (D24)

The stamp's own drawing (letterhead, watermark, header, footer, logo) is wrapped in `/Artifact BMC … EMC`. One empty sequence carries the stamp mark of ADR-0010; it is the only artifact with a property list. Assistive technology then skips it in tagged PDFs, and the tags of the original content stay intact. The letterhead's own structure marks are removed when its template content is cleaned (§5.5.8), because tagged content may not sit inside an artifact. The content of the generated cover page is not tagged; this is a known limitation for tagged PDFs.

#### 5.5.12 Header and footer fit

- While it draws a header or footer row, `stampPdf` collects the box of each item it draws: the text slots and the logo, in visual page coordinates (origin bottom-left, points). A text box is its drawn width by the font's ascent, the same height the overlap check uses (§5.5.3).
- The drawn width is the sum of the widths of the single characters, because `drawText` writes one plain `Tj` and applies no kerning pairs. The library's `widthOfTextAtSize` applies pair kerning and reports less. Slot positions still use `widthOfTextAtSize` (the layout of 0.1 and 0.2.0 stays as it was); only this check uses the drawn width. The widths are memoized per string and size.
- `bandItemsCollide(items, width, height)` (`src/core/band-fit.ts`) is true when two items overlap by more than 0.5 pt in both directions, or an item runs more than 0.5 pt past an edge of the visible page (`width` by `height`, origin 0,0). A smaller overlap is rounding, not a collision.
- A page that collides is added to the list of its band, and `bandFitWarnings({ header, footer })` returns one `band-fit` warning per band that has pages, header first, with the pages in `StampWarning.pages`: "Header items overlap or run past the page edge on pages 1–4. Shorten the text or use a smaller font size." Page numbers are the PDF's own, as for overlap warnings.
- Nothing is moved, shortened or dropped: the stamp is the same with or without the warning. The stamp dialog shows the warning with clickable page numbers, like an overlap warning, and the result notice lists it. For a PDF over 10 MB, and for **Stamp** on the new-PDF notice when it stamps without opening the dialog, the warning appears only in the result notice.

#### 5.5.13 Kit editor: cleanup of unused file copies

- A picker in the kit editor (logo, watermark image, letterhead PDFs) copies a file into the kit's `assets/` folder at once. Without a cleanup, a Cancel, a replaced pick or a rejected file would leave the copy behind. The cleanup applies to every picker, so it also covers the logo picker, which 0.1.x already had.
- The editor records the paths it created in this session (`copiedAssets`; a path is chosen only when no file of that name exists, so a file that was already in `assets/` is never recorded). A path that a running copy has reserved is held apart (`pendingCopies`) until its write ends.
- `assetsToRemove(copied, referenced)` (`src/core/asset-cleanup.ts`, pure) returns the recorded paths that no kept field refers to: each once, in the order of `copied`, compared with slashes, no leading "./" and lower case. The kept files are those of the kit on disk (the saved kit after a save, else the kit as loaded), plus the kit whose write to `kit.md` is still running, plus, while the editor is open, the editor's current fields.
- The pass runs when the editor closes, saved or not; after a copy that fails midway; after a copy whose write ends once the editor is already closed (that copy is removed, not set on a field); and after a save that fails once the editor is already closed (the close pass had kept the files of the kit being written). Each removal re-reads the kept files first, because fields change and copies land while an earlier removal waits. A path leaves `copiedAssets` only when its file was really trashed; a failure shows "Could not remove the unused file "<path>": <reason>" and the path is tried again at the next pass.
- A letterhead pick that `inspectLetterhead` rejects (password-protected, no pages or an empty first page, or unreadable) is removed at once: the field is cleared, a notice (10 s) gives the reason, and only that path is removed. A file that was already in the kit is not removed; its error stays on the field.
- Save is disabled while a file is being copied or a letterhead is being read, and while a save runs; the editor allows one save at a time. A pick under the kit's own `assets/` folder is used in place and is never copied or removed.
- `KitStore.removeAsset(id, path)` removes one file with `trashOrThrow`, so Obsidian's **Deleted files** setting applies (trash, system trash or permanent deletion). It accepts only a safe relative path under `assets/`, returns false when no such file exists, and throws when the file could not be moved.

### 5.6 Contracts (0.2.0)

```ts
// core/types.ts additions
export type StampWarningCode =
  | 'unsupported-characters' // characters outside WinAnsi were replaced with '?'
  | 'unknown-placeholder'
  | 'overlap'                // existing content found inside a band
  | 'band-fit'               // items of a header or footer row overlap each other or run past the page edge
  | 'user-unit'              // a page has /UserUnit other than 1; sizes in mm may look scaled in some viewers
  | 'shrink'                 // shrink left a page unchanged (scale below 0.5) or scaled it below 0.8
  | 'watermark-image'        // the watermark image could not be read; no watermark was drawn
  | 'annots'                 // a page's /Annots was not an array; the unreadable value was removed
  | 'letterhead'             // a letterhead template was skipped: password-protected, no pages or an empty first page, or unreadable
  | 'letterhead-size'        // the template's proportions differ from a page's by more than 1 %
  | 'page-labels';           // the cover could not be added to the page labels (a nested tree, or an unreadable list)
export interface StampWarning {
  code: StampWarningCode;
  message: string;
  page?: number;    // 1-based
  pages?: number[]; // pages a grouped warning covers (one warning per band for overlap), ascending, 1-based
}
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
  // Save as an incremental update (D14): the input bytes stay an exact prefix of the output.
  // undefined: incremental when the input is signed or certified. false: always rewrite the whole
  // file (a protected input after it was unlocked: the original bytes are no longer the signed file).
  incremental?: boolean;
}

// core/stamp.ts
export function stampPdf(
  input: Uint8Array, kit: Kit, assets: StampAssets, ctx: StampContext, options?: StampOptions,
): Promise<StampResult>;
export const UNREADABLE_PDF_MESSAGE: string; // user-facing text for a PDF the strict loader rejects

// core/overlap.ts
export interface FindOverlapsOptions {
  totalPages?: number; // page count of the whole document when `pages` holds only some of its pages; default pages.length
  shrink?: boolean;    // whether the stamp shrinks the content; boxes are then mapped with the shrink map; default: the kit's shrink-content
}
export function findBandOverlaps(kit: Kit, pages: PageTextBoxes[], options?: FindOverlapsOptions): StampWarning[];
export const OVERLAP_BUDGET_MS = 10_000;
export function readPagesWithBudget<T>(options: BudgetedReadOptions<T>): Promise<BudgetedRead<T>>; // stoppedBy: 'complete' | 'time' | 'skipped'

// obsidian/pdf-preview.ts (the only module that uses pdf.js)
export interface ExtractOptions {
  budgetMs?: number;                                   // default OVERLAP_BUDGET_MS
  onProgress?: (checked: number, total: number) => void;
  isStale?: () => boolean;                             // true: nobody wants the result (dialog closed); pdf.js is stopped and the call rejects
  shouldStop?: () => boolean;                          // true: end with the pages read so far (Skip check)
  now?: () => number;                                  // clock in ms; tests inject their own
}
export function extractTextBoxes(bytes: Uint8Array, options?: ExtractOptions): Promise<TextBoxScan>; // { pages, checked, total, stoppedBy }
```

There is no `shrink` member in `StampOptions`: the per-stamp shrink toggle of the dialog works on the kit. `withShrink` in `stamp-service.ts` returns the prepared stamp with `shrink-content` forced on or off, and the stamp, the preview and the overlap check all read that one value, so they stay in step. The encryption and cover contracts are in §5.5.4 and §5.5.9; the public surface of the core, with a comment for each entry, is `src/core/index.ts`.

Contracts added after the first 0.2.0 build (the core ones are exported from `src/core/index.ts`; `removeAsset` is in `src/ports/kit-store.ts`):

```ts
// core/password-flow.ts: what the written copy needs to open it
export type CopyProtection = 'password' | 'restrictions' | 'none';
// `keep` is the dialog's toggle. 'none' when the copy is not protected (keepsProtection(info, keep) is false);
// else 'password' when the source needs a password to open, 'restrictions' when it has an owner password only
// (the copy then has no open password either, so it must not say "password-protected").
export function copyProtection(info: EncryptionInfo, keep: boolean): CopyProtection;
// The result notice's first line: "Stamped → <fileName>", plus " (password-protected)" for 'password',
// " (restrictions kept)" for 'restrictions', and nothing for 'none'.
export function resultNoticeText(fileName: string, protection: CopyProtection): string;

// core/band-fit.ts (§5.5.12)
export interface BandItemBox { x: number; y: number; width: number; height: number; } // visual page coordinates, points
export function bandItemsCollide(items: readonly BandItemBox[], width: number, height: number): boolean;
export function bandFitWarnings(hit: Record<'header' | 'footer', readonly number[]>): StampWarning[];

// core/asset-cleanup.ts (§5.5.13)
export function assetsToRemove(copied: Iterable<string>, referenced: Iterable<string>): string[];

// ports/kit-store.ts: added to KitStore
// Moves one file under assets/ to the trash: true when it was trashed, false when it was not there.
// Throws when it could not be removed. VaultKitStore implements it with trashOrThrow.
removeAsset(id: string, path: string): Promise<boolean>;
```

`announceResult(plugin, file, warnings, protection)` in `stamp-service.ts` takes the `CopyProtection` of the copy (default `'none'`) and shows `resultNoticeText(file.name, protection)` as the first line.

Warning codes in 0.2.0 and when each is raised:

| Code | Raised when | Pages |
| --- | --- | --- |
| `unsupported-characters` | Text had characters outside WinAnsi; they became `?` | `page` (first page that raised it; the same text is reported once). None when the cover's own text raises it |
| `unknown-placeholder` | A slot has a placeholder the plugin does not know; it is printed as written | `page` (as above). None when the cover's own text raises it |
| `overlap` | Existing text lies in a band the kit draws (§5.5.3); one warning per band | `pages` |
| `band-fit` | Items of a header or footer row (text slots and logo), measured by their drawn width without kerning, overlap each other by more than 0.5 pt or run more than 0.5 pt past the visible page (§5.5.12); one warning per band. Nothing is moved | `pages` |
| `user-unit` | A page has `/UserUnit` other than 1 (§5.5.1) | listed in the message |
| `shrink` | Shrink left a page unchanged (scale below 0.5), or scaled it below 0.8 (§5.5.2); one warning each | listed in the message |
| `watermark-image` | The watermark image could not be read as PNG or JPG; no watermark was drawn (§5.5.6) | none |
| `annots` | A page's `/Annots` was neither an array nor null; the unreadable value was removed (the library's page normalizing throws on it, and pdf.js counts it as no annotations) | `pages` |
| `letterhead` | A letterhead template was skipped (§5.5.8) | none |
| `letterhead-size` | A template's proportions differ from a page's by more than 1 % (§5.5.8) | `pages` |
| `page-labels` | The cover was added, but the PDF's page labels are in a form the plugin does not update (§5.5.9) | none |

### 5.7 Performance budget and tests (F21)

| Scenario (Node) | Design budget | Budget in `test/perf.test.ts` | Measured, 2026-12-05 (median of 3 runs) |
| --- | --- | --- | --- |
| 20-page PDF, every feature on (header, footer, logo, page numbers, image watermark, shrink, letterhead, cover, mirroring) | < 2 s | 1 s | 78 ms |
| 200-page PDF, same kit | < 15 s | 8 s | 915 ms |
| 200-page signed PDF, same kit, incremental save (`/XYZ` destinations; `/Fit` destinations) | < 15 s | 15 s | 4.8 s (4.6 s) |
| 200-page protected PDF: unlock, stamp, protect (AES-256; RC4-128) | < 15 s | 15 s | 4.9 s (3.4 s) |
| Overlap check, 200 pages (pdf.js text extraction and the band check) | < 10 s (the dialog's budget, `OVERLAP_BUDGET_MS`) | 5 s | 1.0 s |

The measured numbers are the `[perf]` lines that `npx vitest run --project perf` printed on a Windows developer machine with Node 22. The tests call `stampPdf`, `unlockPdf`, `protectPdf` and `findBandOverlaps` themselves, with every 0.2.0 feature on. They replace the first baseline of this section (about 0.1 s and 0.8 s), which came from library calls that only approximated the pipeline. The design budget is the ceiling; the test budget is the stricter limit that CI enforces.

How the tests are built (`test/perf.test.ts`, `test/helpers/perf-fixtures.ts`, `vitest.config.ts`):

- **Own Vitest project.** `vitest.config.ts` has two projects, `unit` (every test file except `perf.test.ts`) and `perf`. `perf` has a later `groupOrder`, so Vitest starts it only after every unit test has finished, and its files run one after another (`fileParallelism` off). Wall-clock timings would otherwise compete with the other test files for CPU and become noisy. Both projects run in `npm test` (D21) and in CI. Run only the timings with `npx vitest run --project perf` (about 90 s). The `unit` project has a 30 s test timeout because the AES-256 password check hashes 64 or more rounds with Web Crypto.
- **Per-test fixtures.** Each test generates its own document in memory (45 lines of text and one link per page, `/XYZ` or `/Fit` destinations, an outline entry for every tenth page; signed and protected variants), not in `beforeAll` and not committed. Only the two letterhead templates are built once, in `beforeAll`.
- **Median of 3 runs.** `timeCase` runs a warm-up once without timing (the case itself, or a 20-page version of it when the case is slow, so that the warm-up does not cost as much as a timed run), then times the case `TIMED_RUNS` = 3 times and checks the **median** against the budget. One slow run (a garbage collection, a busy CI neighbour) cannot fail the build, while a real regression moves every run. Each case prints one line with the prefix `[perf]`: the median, the maximum, the three runs and the budget.
- **Budgets.** The test budgets are never above the design budget. Against the medians measured on the machine above: the overlap check about 5 times, the 20-page stamp about 13 times, the 200-page stamp about 9 times, and the signed and protected cases (which sit at the design budget) about 3 times (about 4 for RC4-128). That is loose enough for a slow CI runner and tight enough that a real regression (for example a walk that grows with pages × objects, or a per-page re-parse) still fails.
- **What else a case checks.** Outside the timed part, the cases check their results. The plain stamp cases: no warnings; the stamp on the first and last page; the cover first, without header or letterhead; exactly one Form XObject per letterhead template however many pages there are. The signed cases: the signed bytes as an exact prefix, a strict reload, and the same outline, links and Info. The protected cases: the copy opens with the same password and carries the stamp on the first and last page.
- **Overlap time budget.** The dialog's 10 s limit is `OVERLAP_BUDGET_MS` in `src/core/overlap.ts` (D20), not a test setting. The overlap case measures the extraction and the band check; the budget loop itself is tested with an injected clock (§5.5.3).
- The PRD metric (< 2 s for 20 pages on a mid-range laptop, from the Stamp click to the notice) is checked by hand ([TESTING-GUIDE §3.5](TESTING-GUIDE.md#35-manual-checklist-additions-obsidian)).
- **Canary tests** (`test/library-canary.test.ts`) assert that the library behaviours the workarounds and the template cap depend on are still present in the pinned version. If an update changes one, its test fails on purpose, and the matching workaround is removed or adjusted before release:
  1. `encrypt()` followed by `save()` leaves strings in the clear (§5.1 item 3, workaround B);
  2. unlocking a file with a cross-reference stream loses `/Info` and fails strict loading (item 2, workaround A);
  3. a password load also decrypts a signature `/Contents` that the file never encrypted, so `protectPdf` seals it like every other string (D27);
  4. a decrypted literal string keeps its raw bytes where the escaped form belongs (item 11, workaround C);
  5. every decoder of a filter chain gets its output buffer through `ensureBuffer`, is linked by `.stream` down to a stream that has none, and the decoding really calls it (the template content cap of §5.5.8; if this changes, `decodeWithin` must change before the pin is upgraded, and until then a template that cannot be limited is skipped, not read without a limit).

### 5.8 Security and privacy (0.2.0)

- **Password.** Typed into a masked field in the stamp dialog; held only by that dialog; used to unlock; dropped when the dialog closes (field cleared, references released). Never written to settings (`data.json`), kits, notes, file names or the output's metadata. Never logged, never shown in a notice, never put in an error or exception message, never passed to pdf.js. JavaScript cannot wipe a string from memory; this is accepted.
- **Unlocked bytes.** Memory only; never written to the vault, a backup or a temp file. When protection is kept, the output is written only after `protectPdf` succeeds.
- **Owner password of a protected output.** Random and never stored.
- **Files removed by the kit editor.** Only files the editor itself copied into `assets/` in the session, and only through `removeAsset`, which refuses any path that is not a safe relative path under `assets/` and removes the file with `trashOrThrow`, the way the user configured Obsidian's **Deleted files** setting (Obsidian trash, system trash or permanent deletion), so with that setting on permanent deletion the file is gone for good (§5.5.13). A file that was already in `assets/` is never removed.
- **Permissions are honored** (D12); the plugin never removes a restriction.
- **Signed inputs** are never overwritten; signature dictionaries are never edited.
- **Templates and images** are untrusted input like any PDF: parsed with caught errors and the existing size limits; a template that needs a password is rejected.
- **No network** (unchanged; the network guard covers the bundle).
- **Stamp mark (0.2.1).** Holds only the key, `/V` and `/Role`; never kit, file, vault, date or version data (ADR-0010).
- **Tests:** the error messages of unlock, protect and stamp never contain the password, and nothing is logged during the encryption tests (console spied).

### 5.9 Dependencies (0.2.0)

No new runtime or dev dependency. `@cantoo/pdf-lib` moves from `^2.11.1` to exactly `2.11.1` (D23), because the three workarounds (A, B and C) and the template content cap depend on its current behaviour. Upgrades go through the canary tests. The pin has landed: the dependency table in §3 shows the exact version and the reason.

### 5.10 Risks (0.2.0)

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| A library update fixes string encryption and workaround B encrypts strings twice | Medium | High | Exact pin; canary test fails the build; round-trip tests with pdf.js |
| A library update changes how cross-reference streams are decrypted | Medium | Medium | Canary test; workaround A fails closed (`damaged`) |
| Shrink misplaces content on unusual PDFs (several unbalanced `q`, NoZoom annotations) | Low | Medium | Shrink is opt-in; preview; real-world fixtures (D25) |
| Signature validators word the change after signing more harshly than the warning says | Medium | Low | The warning says checks will report the change; the signed original is always kept |
| Incremental save is slow on large signed PDFs (change tracking scans every object) | Low | Low | Signed PDFs are usually short; a 200-page signed fixture is in the performance tests (§5.7): measured about 4.8 s, budget 15 s |
| A letterhead drawn under the content is hidden by an opaque page background (scans) | Medium | Medium | `letterhead-layer: over`; hint in the editor; preview |
| Passwords with characters outside Latin-1 are not accepted for older encryption (RC4, AES-128) | Low | Low | Recorded limit. The library turns a password into bytes by keeping the low byte of each character (revisions 2 to 4), which is the same as Latin-1 only up to U+00FF; a tool that encodes the password differently for a Cyrillic or CJK password produces other bytes, and the user sees "Wrong password". AES-256 (revision 6) reads UTF-8 and is not affected (test: a non-ASCII password opens in pdf.js). Not checked against files from real encryption tools [UNVERIFIED]. Documented in the README |
| An edited `/P` on an AES-256 file grants rights the owner did not give (the library never reads `/Perms`) | Low | High | `unlockPdf` compares the 32 bits of `/Perms` with `/P` for revision 6 files (§5.5.4) and fails closed: `damaged` when they differ or `/Perms` is missing, `unsupported` when Web Crypto is not available to check them. Remaining risk: revision 5 (the withdrawn draft of AES-256) has a `/Perms` that is not checked, so an edited `/P` on such a file is believed (as the library does). Revisions 2 to 4 have no `/Perms`, but `/P` is part of their file key, so an edited `/P` fails the password check |
| A small template file inflates to gigabytes when its content is decoded (a decompression bomb), or lists one tiny stream many times | Low | High | 32 MB decoded budget across a filter chain, at most 4 filters, 1 KB charged per content stream, all fail closed (§5.5.8); the cap counts the page's own content streams only, so images and nested forms are not capped (§5.11) |
| A library update changes how stream decoders are built, so the template content cap no longer limits a filter | Medium | Medium | Exact pin; canary 5 fails the build; a chain the cap cannot limit is refused (the template is skipped), never read without a limit |
| A decrypted literal string is written back unescaped (library bug) and breaks or changes the unlocked file | Medium | High | Workaround C turns each such string into a hex string; canary 4 fails the build if the library starts escaping; round-trip tests with strings such as `C:\t` and parentheses |
| The overlap check misses pages of huge PDFs | Medium | Low | The dialog says how many pages were checked |
| The cover shifts the input's own page labels | Low | Low | Flat label lists are shifted; otherwise a warning |
| Decision numbers (D11 and later) clash with another branch | Low | Low | Renumber when merging |

### 5.11 Known limits (0.2.0)

Limits of the shipped code that are accepted for 0.2.0. The README lists them for users under Limitations. Limits that already have a section of their own (no non-Latin text, signed PDFs, shrink below 50 %, the time limit of the overlap check, the untagged cover) are not repeated here.

- **Small pages and the cover.** The cover's layout constants are fixed sizes (logo 25 mm high, title up to 28 pt, subtitle 14 pt, date 11 pt above the bottom band), placed from the top of the page. On a very small page (A6 landscape and smaller), a logo with a long title and a two-line subtitle can leave the subtitle reaching the date.
- **No logo, no cover logo.** With `logo-position: none` the kit has no logo, and the cover has none either (§5.5.9 draws the kit's logo only).
- **Placeholders on the cover.** The cover's text, and the watermark text drawn on it, go through the same placeholder pass as the header slots, with `{page}` empty and `{pages}` the PDF's own page count (§5.5.9). A watermark or subtitle such as "Page {page} of {pages}" therefore prints on the cover with an empty page number.
- **Letterhead under an opaque page.** `letterhead-layer: under` is hidden by a page that paints an opaque background (a scan). `over` is the workaround (§5.10).
- **Structure marks in nested drawings.** The cleaning of a template's content removes structure marks from the page's own content only. Marks inside forms nested in the template stay as they are (§5.5.8).
- **Optional-content layers of a template.** `/OC … BDC` sequences are kept, with the layer definitions they use, but the stamped PDF's catalog is not changed to declare them. A viewer therefore shows the layers of the template whatever their default state in the template file.
- **The preview and the content cap.** The 32 MB cap and the limits of §5.5.8 apply to the template page's own content streams, when the editor inspects a template and when the stamp builds the form. Images and nested forms are copied as they are, and the preview (pdf.js, reading the stamped bytes) decodes them without a memory limit.
- **Very large pages.** Header and footer sizes (`header-size`, `footer-size`) are in points and the bands are in millimetres, and they do not scale with the page, so on a very large page (A0) the text is small in proportion to the page.
- **Stamping a stamped file.** The plugin does not detect that a PDF was stamped before. Stamping it again draws the header, footer, watermark and letterhead again and adds another cover. From 0.2.1 the stamp writes a mark that a later release can read (ADR-0010).
- **Older passwords.** For RC4 and AES-128 files, a password with characters outside Latin-1 may not be accepted (§5.10).

## 6. Release 0.3.0 design (phones and tablets)

Approved by the owner on 2026-12-08. It designs the 0.3.0 scope in [PRD §7](PRD.md#7-release-030-phones-and-tablets) and the flows in [APP-FLOW §2.7](APP-FLOW.md#27-release-030-flows-and-states-phones-and-tablets). The decision and its alternatives are in [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md), and the decisions are D33 to D41 in PRD §7.1. In this section, "phone or tablet" means `Platform.isMobileApp`.

### 6.1 Facts and device results

Checked in the code at 0.2.1 (details in ADR-0011, Context):

- The core uses no Node or Electron API. PDFs and kits are read and written through the vault.
- Files from outside the vault are behind `Platform.isDesktopApp` (§6.6).
- `confirmLargeOnMobile` asks "Continue?" above 50 MB when `Platform.isMobile`. It is replaced (§6.3).
- The overlap check and the preview run at the same time as the pre-stamp, each on its own pdf.js copy of the bytes.
- `onload` reads only `data.json`. With **Offer to stamp new PDFs** on, the watcher reads and parses every new PDF.
- AES-256 unlock needs `crypto.subtle`. Protecting a copy needs only `crypto.getRandomValues`.
- `prepareStamp` turns a missing kit file, or one whose name is not PNG, JPG or PDF, into a note, and the stamp goes on without it. The quick stamp shows the notes only in its result notice (§6.10).
- Settings are read once at load and written as a whole. `onExternalSettingsChange` is not implemented (§6.7).
- The dialog does nothing when the app goes to the background. `onClose` stops the overlap check, destroys the preview document and drops the bytes, the stamped result and the kit (§6.11).

Device results (from the spike and the measurements of §6.2; filled in by IMPLEMENTATION-PLAN task 12.1):

| Check | iPhone | iPad | Android phone | Android tablet |
| --- | --- | --- | --- | --- |
| Model, OS version, RAM, Obsidian version, sync method | | | | |
| `loadPdfJs()` resolves, and how long it takes | | | | |
| pdf.js runs in a worker | | | | |
| The preview draws page 1 of a 10 MB PDF | | | | |
| The text of 200 pages is read within 10 s (overlap check) | | | | |
| `isSecureContext` and `crypto.subtle` are present | | | | |
| With `isDesktopOnly: true`, a synced plugin folder does not load the plugin | | | | |
| After the flip, the synced plugin loads at the next start, with no question | | | | |
| `<input type=file>` opens a picker, delivers the bytes, and fires `cancel` (recorded for 0.3.x; D37 was answered no) | | | | |
| Start-up time of the plugin (§6.4) | | | | |
| Largest size and page count that complete on paths A, B and C (§6.2) | | | | |
| `visibilitychange` fires `hidden` on an app switch and on a screen lock, and `visible` on return (§6.11) | | | | |
| A stamp with the app in the background for 30 s: finished in the background, paused and finished on return, or Obsidian reloaded (§6.11) | | | | |
| After a reload during the write: no stamped file, or a partial one (its size) | | | | |
| Memory 30 s after each of 5 stamps in a row of a {P1} MB PDF: Android PSS; on iOS, whether the fifth completes (§6.11) | | | | |
| A stamp at both limits while sync downloads a large batch: completes or not, and how long it takes (§6.11) | | | | |
| A kit file that has not synced yet: no file, an empty file or a partial file, per sync method (§6.10) | | | | |

### 6.2 Device limits

A new pure module, `src/core/mobile-limits.ts`, exported from `src/core/index.ts`:

```ts
export const MOBILE_MAX_BYTES: number;       // {P1} MB, never below 10 MB
export const MOBILE_MAX_PAGES: number;       // {P2}
export const MOBILE_CHECK_MAX_BYTES: number; // {P3} MB, at most MOBILE_MAX_BYTES and at most 10 MB
export type MobileRefusal =
  | { kind: 'size'; bytes: number; limit: number }
  | { kind: 'pages'; pages: number; limit: number };
/** Size first; pages only when pageCount is given. null when the PDF is within the limits. */
export function mobileRefusal(sizeBytes: number, pageCount?: number): MobileRefusal | null;
export function mobileRefusalMessage(refusal: MobileRefusal): string;
/** True when the preview and the overlap check run: sizeBytes <= MOBILE_CHECK_MAX_BYTES. */
export function mobileRunsChecks(sizeBytes: number): boolean;
export function checksSkippedNote(): string;
export const PDFJS_UNAVAILABLE_NOTE: string;
```

- A PDF exactly at a limit is allowed. One byte or one page more is refused. MB means 1,048,576 bytes; messages show the size with one decimal and the limit as a whole number. The texts are those of APP-FLOW §2.7.
- The module knows nothing about platforms. `src/obsidian/` applies it only on a phone or tablet.

How the numbers are set (ADR-0011 §2.2). All runs use the weakest test device and "Sample Kit", a kit with every feature on (bands, logo, page numbers, a PNG watermark image, shrink, mirroring, two letterhead templates, cover) and about 3 MB of images.

- **Path A:** an AES-256 protected PDF; unlock; no preview and no overlap check; protection kept; written to a new file.
- **Path B:** an unprotected PDF; no preview and no overlap check; written to a new file. It sets the limits alone on a platform where path A cannot run (no `crypto.subtle`). D41 was answered "not offered on phones and tablets", so path B never overwrites.
- **Path C:** path A with the overlap check, then the preview.
- **Fixtures:** image-heavy PDFs of 10, 15, 20, 30, 40 and 50 MB (one photo per page), and text-heavy PDFs of 100, 200, 400, 800 and 1,600 pages (45 lines per page, as in the performance tests). Each has an AES-256 protected variant.
- **Completes:** 3 runs of 3 finish without an app reload, each run after a fresh app start.
- **{P1}:** half the largest size that completes on paths A and B, rounded down to a multiple of 5 MB. It is never below 10 MB; if it would be, PRD decision D35 applies.
- **{P2}:** half the largest page count that completes on paths A and C, rounded down to a multiple of 50. It is lowered further if path A takes more than 60 s for that many pages.
- **{P3}:** half the largest size that completes on path C, rounded down to a whole MB, at most 10 MB and at most {P1}.
- **Both limits at once:** a PDF of {P1} MB with {P2} pages completes on paths A, B and C. If it does not, both limits come down one step. The same PDF must also complete on path C while sync downloads a large batch (§6.11, check M20).
- **Also recorded:** on Android, the peak memory of each step (read, preflight, unlock, overlap check, pre-stamp, preview, protect, write) from `adb shell dumpsys meminfo`; on iOS, pass or fail only. The time from **Stamp** to the result notice for 20 and 200 pages. Whether a 20 MB kit package imports and exports.

**Values shipped in 0.3.0.** By the owner's decision of 2026-12-10 ([ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)), 0.3.0 is released without the device measurements of task 12.1 and without the release-candidate run. The braces above keep defining the derivation rules; the shipped values are the provisional constants of the code, set without device measurement. A later patch replaces them with the measured values once task 12.1 is done.

| Symbol | Shipped value | Constant |
|---|---|---|
| {P1} | 10 MB | `MOBILE_MAX_BYTES` |
| {P2} | 200 pages | `MOBILE_MAX_PAGES` |
| {P3} | 5 MB | `MOBILE_CHECK_MAX_BYTES` |
| {P4} | pdf.js is tried on every platform | `PDFJS_PLATFORM_FLAGS` (all true) |
| {P5} | start-time budget not measured | none |

Where the memory goes [inferred; the Android numbers confirm or correct it]. For an input of S bytes, the dialog holds:

- the input bytes (S);
- the stamped bytes (about S), kept for the write;
- one parsed document at a time at its peak: pdf-lib's (preflight, pre-stamp, protect) or pdf.js's (the overlap check on a copy of the input, the preview on a copy of the stamped bytes). A parsed document takes several times its file size.

Unlocking keeps the unlocked bytes and drops the original. On desktop, the overlap check and the preview run beside the pre-stamp. On a phone or tablet they run one after the other (§6.3), so only one parsed document exists at a time.

### 6.3 Stamp dialog on a phone or tablet

```text
stamp entry (file menu or command)
├─ paused (§6.9)? ............ paused notice, nothing read
├─ TFile.stat.size > {P1} MB . size refusal, only Close, nothing read
├─ read, preflight ........... "Checking the PDF…"
├─ pageCount > {P2} .......... page refusal, only Close, before the password step
├─ refused files, no kits, password step: as on desktop (Flow 7)
├─ refresh
│  ├─ prepareStamp: a kit file missing or unusable → kit files message, Stamp off (§6.10)
│  ├─ size ≤ {P3} MB, pdf.js available: overlap check on the input, then pre-stamp and preview
│  ├─ size > {P3} MB: checks-skipped note; no pre-stamp (as above 10 MB on desktop)
│  ├─ pdf.js not available: no-pdf.js note; the pre-stamp still runs (fit warnings), no preview
│  └─ the pre-stamp finds a kit file it cannot use → kit files message, Stamp off (§6.10)
├─ app hidden, then visible .. optional work stopped, then run again (§6.11)
└─ Stamp: "Stamping…" notice, stamp, kit files check (§6.10), protect (when kept),
          write a new file (never an overwrite, D41), result notice
```

- The size check replaces `confirmLargeOnMobile` and `MOBILE_WARN_BYTES`, in `stamp-modal.ts` (`init`) and in `stamp-service.ts` (`quickStamp`). Both are removed.
- The page check runs right after `preflight` in `init`, before `startStage`.
- On a phone or tablet, `refresh()` waits for the overlap check before it calls `stampUnlocked`. The check is cached for the dialog, so a later refresh (another kit, the shrink switch) only stamps and renders again.
- pdf.js availability ({P4}): `pdf-preview.ts` exports `pdfJsAvailable(): Promise<boolean>`. On a platform that the spike marked as without pdf.js, it returns false at once. Elsewhere it loads pdf.js once per session and remembers a failure (an error, or the 30 s timeout) for the rest of the session. When it is false, the dialog shows the no-pdf.js note.
- `PROGRESS_NOTICE_BYTES` (5 MB) stays for desktop. On a phone or tablet the notice shows for every stamp, with the text "Stamping… Keep Obsidian open until it is done."
- On a phone or tablet the dialog builds no **Overwrite original** row, whatever `allowOverwrite` says (D41). Today the row is built when `allowOverwrite` is on and the source is a vault file (`stamp-modal.ts`); the condition gains `!Platform.isMobileApp`. `doStamp` then never calls `overwriteOutput` there.
- Before the preview adds a new page's canvas, it sets the width and height of the canvas it replaces to 0. Then paging through a document does not hold one bitmap per page until garbage collection [inferred: WebKit keeps a canvas's memory until then].

### 6.4 Start-up

- `onload` does not change. It reads `data.json`, registers the commands, the settings tab and the file-menu item, and starts the watcher, which registers its vault events after layout-ready. It reads no PDF, kit or note and writes nothing. Nothing new runs at load: the limits, the pdf.js check and the pause switch run when a stamp starts. `onExternalSettingsChange` runs only when sync changes `data.json`, and the `visibilitychange` listener exists only while a stamp dialog is open.
- On a phone or tablet, `NewPdfWatcher.onCreate` records the latest PDF and returns. It does not call `offerWhenReady`, so there is no read, no `preflight` and no wait for the note cache.
- Budget: {P5} ms added to Obsidian's start on the weakest test phone. A debug build (never shipped) logs how long `onload` takes, how long `main.js` takes to evaluate, and each `visibilitychange` (for check M18). The log is read over a cable: Safari's Web Inspector on macOS for iOS, Chrome's remote debugging for Android [inferred].
- If the budget is exceeded, the core and `@cantoo/pdf-lib` are evaluated on the first stamp, through a dynamic `import()`. esbuild keeps that code inside the single `main.js` (no code splitting), so the bundle is still parsed at load [inferred].
- Regex lookbehind (`(?<=`, `(?<!`) is a syntax error on iOS before 16.4 ([research Q7](research/brand-kit-findings.md#q7-mobile)). Neither `src/` nor the 0.2.1 `main.js` has one. A build check keeps it that way (task 12.9, Should).

### 6.5 Small screens and the on-screen keyboard

- On a phone, Obsidian shows modals full screen [inferred]. The kit editor's fixed size (`.pdf-brand-kit-editor-modal`: 640 px wide, at most 95 vw and 85 vh) applies only off phones, through `body:not(.is-phone)`. The class name is confirmed on a device first [inferred].
- Password fields (the password step and the new open password) get `enterkeyhint="go"`, so the keyboard's action key reads Go. Enter already presses **Unlock** or **Continue**. `autocomplete="off"` and `spellcheck=false` stay.
- Number fields stay `type="number"` without `inputmode`: the iOS decimal keypad has no minus key, and `watermark-angle` takes -360 to 360 [inferred].
- On phones, the pager buttons and the page links in warnings are at least 44 × 44 CSS px.
- The kit editor is long. The device checks look for a field that the keyboard hides; if one is found, the field scrolls into view when it gets focus.
- The preview keeps `max-height: 45vh`. In landscape on a phone the preview is small, which is accepted.

### 6.6 Desktop-only features

| Feature | Guard (file) | Why |
| --- | --- | --- |
| Stamp a PDF from disk… | `checkCallback` returns false unless `Platform.isDesktopApp` (`main.ts`) | D37 |
| Kit editor: Import from disk… (logo, watermark image, letterheads) | `Platform.isDesktopApp` (`kit-editor-modal.ts`) | D37 |
| Kit and Rhino import: Choose a file from disk… | `Platform.isDesktopApp` (`kit-sharing.ts`) | D37 |
| `pickFileFromDisk` | Returns null unless `Platform.isDesktopApp` (`desktop-files.ts`) | Safety net |
| Offer to stamp new PDFs | New: no offer when `Platform.isMobileApp` (`new-pdf-watcher.ts`); the settings row shows the value, disabled, with a note (`settings-tab.ts`) | D38 |
| Overwrite original | New: no **Overwrite original** row in the stamp dialog when `Platform.isMobileApp` (`stamp-modal.ts`); the settings row shows the value, disabled, with a note (`settings-tab.ts`) | D41 |
| Stamp without them | New: offered only when `Platform.isMobileApp` is false (`stamp-modal.ts`, §6.10) | D40 |

D37 was answered no for 0.3.0. If the owner later turns on files from outside the vault for phones and tablets (0.3.x), `pickFileFromDisk` checks `File.size` against `MOBILE_MAX_BYTES` before `arrayBuffer()`. The picker is then offered only on platforms where the spike showed that `cancel` fires.

### 6.7 Data and compatibility

- Kit schema 2, the kit package format and `data.json` do not change. The schema manifest test of ADR-0009 passes without a new manifest.
- **Synced settings.** `data.json` sits in the plugin folder and syncs with it. What a phone or tablet does with each key:

  | Key | On a phone or tablet |
  | --- | --- |
  | `kitsRoot`, `defaultKit`, `outputSuffix` | Used as on a computer. A change made on the phone reaches every device. |
  | `tipDismissed` | Used. The first stamp on the device sets it when the synced value is still `false`. |
  | `offerToStampNewPdfs` | No effect (D38). The row shows the synced value, disabled, with a note. |
  | `allowOverwrite` | No effect (D41): no **Overwrite original** row, and the stamp writes a new file. The row shows the synced value, disabled, with a note. |
  | Keys from a newer version | Kept and written back, as on a computer (ADR-0009). |

  A phone never changes `offerToStampNewPdfs` or `allowOverwrite`; its saves write the whole object with both values as synced. No key is added, removed, renamed or retyped, and both keys keep their meaning on computers. The declarative `control` has no disabled state [inferred], so on a phone or tablet these two rows are `render` items with a disabled toggle.
- **Settings changed by sync.** `BrandKitPlugin.onExternalSettingsChange()` calls `loadSettings()`, on every platform (Obsidian 1.5.7 and later, within `minAppVersion`). A device that sync gave a new `data.json` uses it at once and does not write stale values back on its next save. An open settings tab shows the new values when it is opened again [inferred]. Two devices that save at the same moment still race, and the last whole-file write wins [inferred] (§6.13).
- The limits are constants, not settings. They are device limits and lie outside the frozen surface of ADR-0009, which does not cover speed and memory use. A later release may change them, and the CHANGELOG then says so.
- Skew: a phone on 0.3.0 and a computer on 0.2.x read and write the same schema, so nothing new is needed. It is checked by hand (TESTING-GUIDE U2, U3).
- Output: the same code stamps on every platform, so the same input and kit give the same layout, within 0.5 pt (ADR-0009). Identical bytes are not promised across platforms: JavaScript engines may round math functions such as `Math.cos` differently in the last digit, which can change a number in a rotated watermark [inferred].

### 6.8 Security and privacy (0.3.0)

- **Passwords.** The rules of §5.8 hold on every platform. The system password manager may offer to save a password that was typed into a password field; `autocomplete="off"` is only a hint [unverified]. The device checks record what each platform does (M9). If a platform offers to save, the README says so, and the user can decline.
- **Web Crypto.** The AES-256 password check and the `/Perms` check need `crypto.subtle`, which needs a secure context. Without it, AES-256 files fail closed as unsupported (§5.10).
- **Files that sync brings in** are never read, because there is no new-PDF offer on phones and tablets.
- **No network.** Unchanged; the network guard covers the bundle on every platform.
- **Check N2 on a device.** The developer console of a phone needs a cable and a computer [inferred]. So N2 searches the synced `data.json` and kit folders on a computer.

### 6.9 Pause switch and rollback

- `src/obsidian/mobile.ts` exports the constant `MOBILE_STAMPING_ENABLED` (`true`) and `stampingPaused(isMobileApp = Platform.isMobileApp, enabled = MOBILE_STAMPING_ENABLED): boolean`, which is true only on a phone or tablet with the switch off.
- `BrandKitPlugin.stampPdfFile` (every vault stamp entry goes through it) and `quickStamp` call it first. When stamping is paused, they show the paused notice of APP-FLOW §2.7 and read nothing.
- Rollback plan (RELEASE.md §2.6): a fix in a patch release; when no fix is ready, a patch release with the switch off. `isDesktopOnly: true` only if the plugin cannot load on mobile at all (ADR-0011 §2.5).

### 6.10 Missing or unusable kit files

On every platform (D40; ADR-0011 §2.7). A kit file that the stamp would use and that is missing or cannot be used stops the stamp before anything is written.

**Which files.** The rules of `prepareStamp` at 0.2.1, applied after the note overrides: the logo unless `logo-position` is `none`; the watermark image when `watermark` is on; `letterhead`; `letterhead-first` when `first-page-letterhead` is on and it is not the same file as `letterhead`.

**Detection, step 1: `prepareStamp`, before any stamp work.** For each of those files, in this order:

| Reason | Test |
| --- | --- |
| `wrong-type` | The name does not end in `.png`, `.jpg` or `.jpeg` (logo, watermark image), or in `.pdf` (templates) |
| `missing` | `vault.adapter.exists(path)` is false: the file is not in the vault on this device. A file that sync has not delivered looks like this [inferred] |
| `unreadable` | `readAsset` throws for another reason |
| `empty` | The file has 0 bytes, for example a file that sync has created but not filled yet [inferred] |

**Detection, step 2: the stamp, before the write.** The core already reports what it cannot use. The Obsidian layer now treats these as problems too:

| Core result today | Reason |
| --- | --- |
| The logo cannot be embedded: `stamp.ts` throws "The logo could not be read as a PNG or JPG image" | `not-decodable` |
| Warning `watermark-image` | `not-decodable` |
| Warning `letterhead` (a template that is password-protected, has no usable first page, or cannot be read as a PDF) | `not-decodable`, with the reason text of `letterheadErrorText` |

- The core names the file in what it reports. The `watermark-image` and `letterhead` warnings gain an optional `file` field (a `KitFileProblem`), set where they are made (`watermark.ts`, `letterhead.ts`). The logo error becomes a typed `KitFileError` with the same field, thrown from `stamp.ts`. The message texts do not change.
- When the dialog stamps ahead (the preview, or the fit warnings without pdf.js), step 2 runs before **Stamp** is pressed. Otherwise (above 10 MB on a computer, above {P3} MB on a phone or tablet) it runs when **Stamp** is pressed: the stamped bytes are dropped, nothing is written, and the message shows.

**API.** In `src/core/kit-files.ts` (new, pure, exported from `src/core/index.ts`):

```ts
export type KitFileKey = 'logo' | 'watermark-image' | 'letterhead' | 'letterhead-first';
export type KitFileReason = 'wrong-type' | 'missing' | 'unreadable' | 'empty' | 'not-decodable';
export interface KitFileProblem {
  key: KitFileKey;
  path: string;
  reason: KitFileReason;
  /** For a template that cannot be used: the reason text of letterheadErrorText. */
  detail?: string;
}
/** Thrown by the stamp when the logo cannot be embedded. */
export class KitFileError extends Error {
  readonly file: KitFileProblem;
}
/** The problems that the stamp reported in its warnings (step 2). */
export function kitFileProblemsFromWarnings(warnings: readonly StampWarning[]): KitFileProblem[];
/** The lines of the kit files message of APP-FLOW §2.7, in kit order. */
export function kitFilesMessage(problems: readonly KitFileProblem[]): string[];
```

- `PreparedStamp` gains `kitFileProblems: KitFileProblem[]` (step 1). `notes` keeps the 0.2.1 note for each of them, so **Stamp without them** reports exactly what 0.2.1 reported.
- The dialog: while there are problems, it runs no overlap check, no pre-stamp and no preview, shows the message in the Warnings area as an error, and keeps **Stamp** off. Under the message: **Retry** (calls `refresh()`, which reads `kit.md` and the files again), **Edit kit…** (as for kit errors today) and, when `Platform.isMobileApp` is false, **Stamp without them**. That button sets a flag for this dialog, runs `refresh()` again with the problems accepted, and lets the stamp go on without those files. The result notice lists the notes and warnings as in 0.2.1.
- `quickStamp` (computer only, D38): with problems from step 1, or from step 2 after `runStamp`, it opens the dialog instead of writing, as it does for a protected PDF.
- What this does not catch: a complete file that is older than on another device, and a partly written JPEG or PDF that still parses. pdf-lib embeds a JPEG without decoding it [inferred]. Both are known limits (§6.13).

### 6.11 Background, return and repeated stamps

On a phone or tablet only (ADR-0011 §2.8). A computer keeps the 0.2.1 behavior.

- **Listener.** `StampModal.onOpen` adds a `visibilitychange` listener on the dialog's document; `onClose` removes it. It is not a plugin-level `registerDomEvent`, so a closed dialog leaves nothing behind.
- **Hidden** (`document.visibilityState === 'hidden'`), while no stamp is running (`busy` is false):
  - the overlap check stops (`shouldStop` also reads a new `hidden` flag) and its partial result is dropped: `scan` and `scanPromise` go back to empty, so it runs again in full;
  - `gen` goes up, so a refresh in flight stops at its next stale check;
  - the pre-stamp result (`stamped`) is dropped, and the preview is reset: its document is destroyed and its canvas released (width and height 0);
  - kept: the PDF bytes (after unlock, the unlocked bytes), the protected source, the kit choice, the output name, the toggles and the user's place in the pager.
- **Visible** again, with the dialog open and no stamp running: `refresh()` runs, as after a change of kit. The check, the pre-stamp and the preview run again, and the pager returns to the page the user was on. While the kit files message shows, this acts as **Retry**. During the password step `refresh()` does nothing, as today (`ready` is false).
- **A stamp in progress** (`busy` is true) is left alone, because stopping during the write is worse than finishing it. If the system pauses it, it goes on when the app returns. If the system ends the app, the stamp is lost, and the original is unchanged because the stamp writes a new file (D41). The "Stamping…" notice asks to keep Obsidian open (§6.3).
- **A partial stamped file.** If check M18 finds one after a reload during the write, `writeNewOutput` writes to `<name>.pdf.brandkit-partial` first and renames it when the write is done. That name is not a PDF, so it is never offered for stamping. The final path is marked as the plugin's own output (`watcher.markOwn`), as `writeNewOutput` does today.
- **Repeated stamps.** At 0.2.1, `onClose` already drops the bytes, the stamped result, the kit and the scan, and destroys the preview document. 0.3.0 adds the canvas release, and a test that after `onClose` no field of the dialog holds a `Uint8Array`. Outside the dialog, the plugin keeps no stamp state, only the watcher's latest PDF (a file reference). Check M19 stamps the same PDF 5 times in a row and records memory after each.
- **Sync.** Sync running during a stamp uses memory in the same app [inferred]. No code change: check M20 runs a stamp at both limits while sync downloads a large batch, and the limits come down one step if it fails (§6.2).

### 6.12 Risks (0.3.0)

| Risk | Likelihood | Impact | Mitigation |
| --- | --- | --- | --- |
| A phone runs out of memory within the limits (a weaker device, a heavier kit, other apps) | Medium | High | A margin of 2 on the weakest test device; one pdf.js document at a time; the pause switch; limits can come down in a patch |
| `loadPdfJs()` does not work on a platform | Medium [unverified] | Medium | A flag from the spike, the per-session fallback and a visible note; stamping does not depend on pdf.js |
| Sync starts the plugin on phones and it slows Obsidian's start | Medium | Medium | Nothing new at load; the {P5} budget; the lazy core as a fallback; M1 and M3 |
| The system password manager stores a PDF password | Low [unverified] | Medium | Recorded per platform (M9); a README note if it happens |
| Two devices with two versions damage kit values | Low | High | The ADR-0009 rules; U2 and U3 |
| A rollback through `isDesktopOnly: true` strands phone users on a faulty version | Low | High | The pause switch instead (§6.9) |
| The phone layout differs from what §6.5 assumes (`is-phone`, full-screen modals) | Medium | Low | Checks M15 and M16 before the release |
| A kit file that has not synced yet is left out, and the branded PDF looks finished | Medium on phones [inferred] | High | The stop of §6.10, on every platform; check M17. What it cannot catch is a known limit (§6.13) |
| The system ends a stamp while the app is in the background | Medium [unverified] | Medium: the stamp is lost, the original is unchanged | The notice asks to keep Obsidian open; optional work is released in the background; checks M13 and M18 |
| Memory grows from one stamp to the next | Low [unverified] | High | `onClose` drops every byte array (a test); check M19; the release waits for a fix |
| Sync uses memory during a stamp | Medium [inferred] | High | Check M20 at both limits; the limits come down one step if it fails |
| A phone writes stale settings back over a change made on a computer | Low with §6.7 | Medium | The reload on `onExternalSettingsChange`; a phone never changes the two computer-only keys |

### 6.13 Known limits (0.3.0)

- PDFs over {P1} MB or {P2} pages cannot be stamped on a phone or tablet. Stamp them on a computer.
- Above {P3} MB, and wherever pdf.js is not available, there is no preview and no overlap check on a phone or tablet.
- Phones and tablets have no files from outside the vault, no new-PDF notice and no **Overwrite original**: the stamp always writes a new file there.
- A stamp that the system ends (lack of memory, the app closed, or kept in the background too long) is lost. The original is unchanged, because phones and tablets never overwrite (D41).
- Switching to another app while the dialog checks the PDF makes the checks start again on return.
- A kit file that sync delivered complete but in an older version is used as it is. A partly written JPEG or PDF that still parses can give a damaged image or a blank letterhead (§6.10).
- Two devices that stamp the same PDF at about the same time write the same output name; sync then keeps one copy, or makes a conflict copy [inferred].
- Two devices that save settings at the same moment: the last write of `data.json` wins [inferred].
- A kit package near the 20 MB cap may fail to import or export on a weak phone (measured in §6.2). The cap of ADR-0009 is unchanged.
- A kit with very large images uses more memory on every stamp. The limits are measured with about 3 MB of images.

## 7. Done when

- [x] Stack chosen and justified.
- [x] Data model and contracts cover every flow in `APP-FLOW.md`.
- [x] Security, validation and environments defined.
- [x] `Project facts` in `AGENTS.md` filled with real commands.
- [x] Header `Status` set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [x] 0.2.0: every new kit key has a type, default and validation, and a migration from schema 1 (§5.3, §5.4).
- [x] 0.2.0: library feasibility checked with file references; unverified points marked (§5.1).
- [x] 0.2.0: owner decisions D11 to D29 recorded in PRD §5.6.
- [ ] 0.3.0: device limits, the pdf.js fallback, the start-up rule, the desktop-only list, the synced settings, the pause switch, the stop for missing kit files and the background handling are designed (§6), and every number in braces is filled in from the measurements (§6.1, §6.2).
- [x] 0.3.0: owner decisions D33 to D41 recorded in PRD §7.1 (approved 2026-12-08).
