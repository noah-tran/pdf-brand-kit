Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-05

# Implementation Plan — Brand Kit

## 1. Purpose

Small milestones, each with acceptance criteria, built on [TRD.md](TRD.md). The first milestone is the pure stamping core. Tasks fit one agent session. Decisions D1–D10 are listed in [PRD §2.7](PRD.md#27-needs-decision); tasks that depend on one say so.

M0 note: until the owner answers, the recommended defaults for D1–D10 in the "v0.1.0 default" column of the PRD are applied to build v0.1.0 (D6 is N/A: the plugin is English-only with standard PDF fonts, see [ADR-0002](decisions/0002-english-only-standard-fonts.md)). D8 stays open. D1 (name and id, final) and D10 (desktop-only for v0.1.0, see [ADR-0003](decisions/0003-desktop-only-first-release.md)) were decided by the owner on 2026-12-04. Nothing else is approved by this.

Tier column follows the model routing section of [AGENTS.md](../AGENTS.md) (`orchestrator` / `deep-reasoner` / `fast-worker` / `user`).

## 2. Milestones

| Milestone | Goal | Ships |
| --- | --- | --- |
| M0 | Decisions (defaults applied for v0.1.0 pending owner answers) | — |
| M1 | Stamping core (pure TS, tested in Node) | Library package inside the repo |
| M2 | Plugin skeleton + stamp an existing PDF | F5, F11 (partial) |
| M3 | Kits in the vault + editor | F1, F2, F3, F4 |
| M4 | Two-step chain + overrides | F6, F12, F13 |
| M5 | Sharing and content blocks | F7, F8 |
| M6 | Should-haves | F9, F10 |
| M7 | Release v0.1.0 | Community directory submission |

### M0: Decisions

#### Task 0.1: Owner decides D1–D10

- **Tier:** `user`
- **Depends on:** this plan
- **Scope / files:** `docs/PRD.md` §2.7, `docs/decisions/`
- **Acceptance criteria:**
  - [ ] Each decision has an ADR in `docs/decisions/` with status `Accepted`.
  - [x] PRD, APP-FLOW and TRD headers are `Approved`.
- **Verification:** review of `docs/decisions/README.md` index.

### M1: Stamping core

**Goal:** `stampPdf()` in TypeScript, pure, tested in Node against fixture PDFs. No Obsidian code yet.

#### Task 1.1: Project scaffold for the core + port the prototype

- **Tier:** `fast-worker`
- **Depends on:** D2
- **Scope / files:** `package.json`, `tsconfig.json`, `vitest.config.ts`, `test/purity.test.ts` (import guard for `src/core` and `src/importers`), `scripts/check-no-network.mjs` (network guard), `src/core/stamp.ts`, `src/core/placeholders.ts`
- **Description:** port the throwaway stamping prototype (plain JavaScript on upstream `pdf-lib`) to TypeScript on the chosen library.
- **Acceptance criteria:**
  - [x] `npm test` runs; `src/core` or `src/importers` importing `obsidian`, Node or Electron fails `test/purity.test.ts` (the import guard). Lint is separate: `npm run lint` (see `tools/lint`).
  - [x] `npm run check:no-network` fails when `main.js` contains `fetch(`, `XMLHttpRequest`, `requestUrl`, `WebSocket`, `sendBeacon` or `EventSource`; `npm run build` runs it after esbuild (the network guard).
  - [x] Stamping `fixtures/chromium-outline.pdf` keeps outline count, internal link count and Info fields (Title, Author, Producer, CreationDate, ModDate) equal to the input.
  - [x] English header, footer and watermark strings extract back unchanged from the stamped PDF. Test fixtures and sample kits use English text only.
- **Verification:** `npm test -- stamp purity`

#### Task 1.2: Placeholders and kit merge

- **Tier:** `fast-worker`
- **Depends on:** 1.1
- **Scope / files:** `src/core/placeholders.ts`, `src/core/kit-merge.ts`, tests
- **Acceptance criteria:**
  - [x] `{title} {date} {page} {pages} {file} {prop:x}` resolve; lists join with ", "; missing prop → empty; unknown placeholder kept verbatim.
  - [x] Whitelisted `brand-*` overrides apply; others are ignored with a warning.
- **Verification:** `npm test -- placeholders kit-merge`

#### Task 1.3: Page geometry

- **Tier:** `deep-reasoner` (design) → `fast-worker`
- **Depends on:** 1.1
- **Scope / files:** `src/core/layout.ts`, fixtures `rotated-90.pdf`, `cropbox-offset.pdf`, `mixed-sizes.pdf`
- **Acceptance criteria:**
  - [x] Header and footer land in the visible top and bottom bands for pages with `/Rotate` 0, 90, 180, 270, non-zero CropBox origin, and mixed A4/Letter pages (checked by text positions from pdf.js).
- **Verification:** `npm test -- stamp` (the geometry tests live in `test/stamp.test.ts`)

#### Task 1.4: WinAnsi text handling

- **Tier:** `fast-worker`
- **Depends on:** 1.1
- **Scope / files:** `src/core/winansi.ts`, tests
- **Acceptance criteria:**
  - [x] Western European text (Windows-1252; for example "Zürich", "café") passes through unchanged and renders in each standard font (Helvetica, Times, Courier).
  - [x] Typographic characters (curly quotes, dashes, ellipsis, bullet) map to their WinAnsi equivalents.
  - [x] Any other character is replaced with `?` and returned in `warnings` as `unsupported-characters`, with the characters listed.
- **Verification:** `npm test -- winansi`

#### Task 1.5: Pre-flight

- **Tier:** `fast-worker`
- **Depends on:** 1.3
- **Scope / files:** `src/core/overlap.ts`, `src/core/stamp.ts` (`preflight()`), `src/obsidian/pdf-preview.ts` (`extractTextBoxes`), `src/obsidian/stamp-modal.ts`
- **Acceptance criteria:**
  - [x] Encrypted fixture → `{ encrypted: true }` without throwing; `preflight()` also returns the PDF Title metadata.
  - [x] Given text boxes in visual page coordinates (from pdf.js in the Obsidian layer), content inside a band the kit draws yields an `overlap` warning with the page number; bands hidden on page 1 do not warn.
  - [ ] The stamp dialog runs the check on the input before stamping (first pages only; any failure skips the check) and offers "Stamp anyway".
- **Verification:** `npm test -- stamp overlap`

#### Task 1.6: Kit schema v1

- **Tier:** `fast-worker`
- **Depends on:** D3
- **Scope / files:** `src/core/kit-schema.ts`
- **Acceptance criteria:**
  - [x] Defaults, validation errors per field, unknown keys preserved, migration runner with a dummy v0 → v1 test, newer schema → read-only flag.
- **Verification:** `npm test -- kit-schema`

### M2: Plugin skeleton and stamp an existing PDF

#### Task 2.1: Plugin scaffold

- **Tier:** `fast-worker`
- **Depends on:** M1, D1
- **Scope / files:** `manifest.json`, `esbuild.config.mjs`, `src/obsidian/main.ts`, `LICENSE`, `README.md`
- **Acceptance criteria:**
  - [ ] `npm run build` produces `main.js`; plugin loads in a test vault with no console errors.
  - [x] `manifest.json` id/name per D1, `isDesktopOnly` per D10.
  - [x] `AGENTS.md` Project facts filled.
- **Verification:** `npm run build` + manual load

#### Task 2.2: Stamp a vault PDF with a hard-coded kit

- **Tier:** `fast-worker`
- **Depends on:** 2.1
- **Scope / files:** `src/obsidian/stamp-modal.ts`, `src/obsidian/main.ts`
- **Acceptance criteria:**
  - [ ] File menu on a PDF and command "Stamp current PDF with brand kit…" write `<name> (branded).pdf`; original unchanged (hash).
  - [ ] Encrypted and corrupt PDFs show the messages in APP-FLOW §2.5.
- **Verification:** manual checklist items S1–S4 in [TESTING-GUIDE](TESTING-GUIDE.md)

### M3: Kits in the vault and the editor

#### Task 3.1: VaultKitStore

- **Tier:** `fast-worker`
- **Depends on:** 1.6, 2.1
- **Scope / files:** `src/ports/kit-store.ts`, `src/obsidian/vault-kit-store.ts`
- **Acceptance criteria:**
  - [ ] List, load, save round-trip a `kit.md` without losing unknown keys or the body.
  - [ ] Kit folders under a configurable root; works with nested folders.
- **Verification:** `npm test -- kit-schema kit-merge` (pure parts) + manual K1–K5 (`VaultKitStore` needs Obsidian)

#### Task 3.2: Settings tab and kit editor (F3)

- **Tier:** `fast-worker`
- **Depends on:** 3.1
- **Scope / files:** `src/obsidian/settings-tab.ts`, `src/obsidian/kit-editor-modal.ts`
- **Acceptance criteria:**
  - [ ] All F3 fields editable; validation errors inline; saving writes `kit.md`.
  - [ ] Default kit selectable; empty state as in APP-FLOW.
- **Verification:** manual checklist K1–K5

#### Task 3.3: Kit selection (F2) and note context (F4)

- **Tier:** `fast-worker`
- **Depends on:** 3.1, 1.2
- **Scope / files:** `src/obsidian/note-context.ts`, stamp modal
- **Acceptance criteria:**
  - [ ] PDF with a same-name note having `brand: X` pre-selects kit X; otherwise default.
  - [x] `{prop:x}` reads that note's properties via `metadataCache`.
- **Verification:** manual checklist S5–S6

### M4: Two-step chain and overrides

#### Task 4.1: New-PDF watcher and "Stamp the latest PDF export…" (F6)

- **Tier:** `fast-worker`
- **Depends on:** 3.3, D5
- **Scope / files:** `src/obsidian/new-pdf-watcher.ts`
- **Acceptance criteria:**
  - [ ] With the setting on, creating a PDF in the vault shows the notice once; ignored during vault load (`onLayoutReady`).
  - [ ] Works with PDFs from the built-in export and Better Export PDF saved inside the vault.
- **Verification:** manual checklist C1–C3

#### Task 4.2: Desktop "Stamp a PDF from disk…"

- **Tier:** `fast-worker`
- **Depends on:** 2.2
- **Scope / files:** `src/platform/desktop-files.ts`
- **Acceptance criteria:**
  - [ ] Command hidden on mobile; on desktop the result lands in the chosen vault folder.
- **Verification:** manual checklist C4

#### Task 4.3: First page (F12) and per-note overrides (F13)

- **Tier:** `fast-worker`
- **Depends on:** 1.2, 3.3
- **Acceptance criteria:**
  - [x] `first-page-*` keys hide header, footer or page number on page 1 only.
  - [x] Dialog shows the number of overrides in effect.
- **Verification:** `npm test -- stamp kit-merge` (first-page and override tests) + manual S7

### M5: Sharing and content blocks

#### Task 5.1: Single-file export and import (F8)

- **Tier:** `fast-worker`
- **Depends on:** 3.1, D4
- **Scope / files:** `src/core/kit-package.ts`, commands
- **Acceptance criteria:**
  - [ ] Export → import on a second vault gives a kit whose stamped output is pixel-identical on fixture pages.
  - [x] Path traversal and > 20 MB packages are rejected.
- **Verification:** `npm test -- kit-package` + manual X1–X3

#### Task 5.2: Content blocks (F7)

- **Tier:** `fast-worker`
- **Depends on:** 3.1
- **Scope / files:** `src/obsidian/blocks.ts`
- **Acceptance criteria:**
  - [ ] "Insert content block…" lists `<kit>/blocks/*.md` and inserts an embed link that resolves.
- **Verification:** manual B1–B2

### M6: Should-haves

#### Task 6.1: Rhino theme import (F9)

- **Tier:** `fast-worker`
- **Depends on:** 1.6
- **Scope / files:** `src/importers/rhino-theme.ts`
- **Description:** read the theme JSON format described in research Q6. Do not look at or copy Rhino's source code (GPL-3.0); use the README and a theme file exported by the app.
- **Acceptance criteria:**
  - [x] Mapped fields per research Q6; summary lists unmapped fields.
- **Verification:** `npm test -- rhino-theme`

#### Task 6.2: First-page preview (F10)

- **Tier:** `fast-worker`
- **Depends on:** 2.2
- **Scope / files:** `src/obsidian/pdf-preview.ts`
- **Acceptance criteria:**
  - [ ] Preview renders page 1 within 1 s for a 20-page PDF on desktop; failure shows "Preview unavailable" without blocking Stamp.
- **Verification:** manual P1–P2

### M7: Release v0.1.0

#### Task 7.1: Release prep

- **Tier:** `fast-worker` + `user`
- **Depends on:** M1–M5 (M6 optional)
- **Acceptance criteria:**
  - [x] README covers: what it does, two-step workflow, kit format, sync folders (any synced folder works because kits are vault files), mobile limits, no network use.
  - [ ] `docs/RELEASE.md` filled; release built by CI; submission PR to the community directory prepared by the owner.
- **Verification:** `docs/RELEASE.md` checklist

## 3. Done when

- [x] Every PRD feature is covered by at least one task.
- [x] Every task has scope, acceptance criteria and a verification step.
- [x] Dependencies are explicit and acyclic.
- [x] Header `Status` is set to `Approved` with approver name and date.
