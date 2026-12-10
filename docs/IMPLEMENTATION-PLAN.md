Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections); Project owner, 2026-12-07 (0.2.1 sections); Project owner, 2026-12-08 (0.3.0 sections); Project owner, 2026-12-10 (release without the device run)
Last updated: 2026-12-10
Change log: 2026-12-05 added §3 "Release 0.2.0" (milestones M8 to M10), approved by the owner on 2026-12-05; §1 and §2 are the approved v0.1 plan, unchanged. 2026-12-07 added §4 "Release 0.2.1" (milestone M11); the former §4 "Done when" is now §5; approved by the owner on 2026-12-07. 2026-12-08 added §5 "Release 0.3.0" (milestone M12); the former §5 "Done when" is now §6; approved by the owner on 2026-12-08. 2026-12-08 (owner ruling, after the approval) the §5 Gate lets code tasks 12.2 onward start before the device numbers are measured, and task 12.1 fills {P1} to {P5} in before the release candidate (12.11); task 12.1 gains a Status line and its approval criterion is ticked. The Gate now says where the code reads each number ({P1} to {P3} from `src/core/mobile-limits.ts`, {P4} from the per-platform flags of `pdf-preview.ts`, {P5} as the check M3 budget), that "Depends on: 12.1" means the approval part, that code tasks are accepted with the provisional values and re-checked when the numbers arrive, and that the README limits of task 12.10 are written then. The 0.3.0 "Done when" item is ticked. 2026-12-09 ticked the acceptance criteria of tasks 12.2 to 12.7, 12.9, 12.10, 12.13 and 12.14 that the code and the tests meet; the criteria that name a device number ({P1} to {P3}) or a device result stay open until task 12.1 fills them in, as do the conditional criterion of 12.14 (check M18) and the first criterion of 12.10 (its README and CHANGELOG limits are provisional). 2026-12-10 (owner decision, given in chat) 0.3.0 is released without the 7-day release-candidate run and without the device measurements of task 12.1, by the decision recorded in ADR-0011 (note of 2026-12-10): the shipped limits are the provisional constants of the code, listed in TRD §6.2, and the {P1} to {P5} symbols stay as the derivation rules. Tasks 12.1 and 12.11 are deferred to after the release; task 12.12 is done (release prepared 2026-12-10), with its device-dependent criteria left open; approved by the owner on 2026-12-10.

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

## 3. Release 0.2.0

**Gate.** No task below starts before the owner approves the 0.2.0 sections of [PRD](PRD.md#5-release-020), [APP-FLOW](APP-FLOW.md#26-release-020-flows-and-states), [TRD](TRD.md#5-release-020-design), this plan and [TESTING-GUIDE](TESTING-GUIDE.md#3-release-020-additions), and answers decisions D11 to D26 ([PRD §5.6](PRD.md#56-decisions-020)). AGENTS.md rule 3 applies.

**Order.** Milestone A (M8) is built and gated first; M9 starts when M8 is done. Both ship in one release, 0.2.0 (D22), with one schema bump done at the start (task 8.3). `minAppVersion` 1.13.0 is set by another branch and assumed here; `isDesktopOnly` stays `true`.

**Tiers.** `fast-worker`: the spec in the TRD or an ADR is precise enough to hand off. `deep-reasoner`: design or security review needed. `user`: owner action. A task marked **Should** can move to a later release without blocking 0.2.0.

**Size.** M8 has 18 tasks, about 15 to 18 agent sessions, or 2.5 to 3.5 weeks of calendar time including reviews. M9 has 6 tasks, about 6 to 8 sessions, or 1.5 to 2 weeks. M10 takes 2 to 3 days. Total: about 4 to 6 weeks. These are estimates.

| Milestone | Goal | Ships |
| --- | --- | --- |
| M8 | Milestone A: robust stamping on real PDFs | F14 to F21 |
| M9 | Milestone B: letterhead, cover, multi-page preview | F22 to F24 |
| M10 | Release 0.2.0 | Community directory update |

### M8: Robust stamping on real PDFs (milestone A)

#### Task 8.1: Owner approval and decisions

- **Tier:** `user`
- **Depends on:** this draft
- **Scope / files:** `docs/PRD.md` §5.6, the 0.2.0 sections of the five lifecycle docs, ADR-0007 and ADR-0008
- **Acceptance criteria:**
  - [x] D11 to D26 answered and recorded in PRD §5.6; documents adjusted where an answer differs from the draft default.
  - [x] The five lifecycle docs are `Approved` again; ADR-0007 and ADR-0008 are `Accepted` (or replaced).
- **Verification:** doc headers and the index in `docs/decisions/README.md`.

#### Task 8.2: Library pin and canary tests

- **Tier:** `fast-worker`
- **Depends on:** 8.1 (D23)
- **Scope / files:** `package.json`, `package-lock.json`, `test/library-canary.test.ts`, `test/helpers/fixtures.ts`, the dependency table in `docs/TRD.md` §3
- **Acceptance criteria:**
  - [x] `@cantoo/pdf-lib` pinned to exactly `2.11.1`; `npm ci`, `npm test` and `npm run build` pass.
  - [x] Canary 1: `encrypt()` then `save()` leaves the Info Title unencrypted (the bug is present). The test fails when an update starts encrypting strings.
  - [x] Canary 2: unlocking a correctly encrypted AES-256 file that uses object and cross-reference streams loses the trailer `/Info` (the bug is present). The test fails when an update fixes it.
  - [x] A helper writes correctly encrypted fixtures: strings encrypted; with and without object streams; AES-256, AES-128, RC4-128; owner-only; restricted permissions. The existing `makeEncryptedPdf` stays for detection tests.
- **Verification:** `npm test -- library-canary`

#### Task 8.3: Kit schema v2 and migration

- **Tier:** `fast-worker`
- **Depends on:** 8.1
- **Scope / files:** `src/core/types.ts`, `src/core/kit-schema.ts`, `src/core/kit-package.ts`, `src/obsidian/kit-sharing.ts`, `test/kit-schema.test.ts`, `test/kit-package.test.ts`
- **Acceptance criteria:**
  - [x] The 16 keys of TRD §5.3 exist with their type, default, range or enum, and the clearable and overridable lists; `KIT_SCHEMA_VERSION` is 2; `MIGRATIONS[1]` is registered.
  - [x] A v1 `kit.md` parses with no errors and the v2 defaults; saving writes schema 2 and keeps unknown keys and the body.
  - [x] Schema 3 opens read-only; packages with `kitSchema` 1 and 2 import; `formatVersion` stays 1.
  - [x] `letterhead` and `letterhead-first` must end in `.pdf`, `watermark-image` in `.png`, `.jpg` or `.jpeg`; all must be safe relative paths.
- **Verification:** `npm test -- kit-schema kit-package kit-merge`

#### Task 8.4: Page plan and geometry fixes

- **Tier:** `fast-worker`
- **Depends on:** 8.3
- **Scope / files:** `src/core/layout.ts`, `src/core/page-plan.ts` (new), `src/core/overlap.ts`, `src/core/stamp.ts`, `test/helpers/fixtures.ts`, tests
- **Acceptance criteria:**
  - [x] Effective box = CropBox ∩ MediaBox (the MediaBox when empty); a `/Rotate` that is not a multiple of 90 counts as 0; `/UserUnit` other than 1 gives a `user-unit` warning.
  - [x] One page plan (frame, page number, first, even, band extents) feeds drawing and the overlap check; every v0.1 test passes unchanged.
  - [x] A stored snapshot of text positions from 0.1.2 matches the 0.2.0 output for a v1 kit (tolerance 0.5 pt).
  - [x] New fixtures: a CropBox larger than the MediaBox, `/Rotate 45`, an inherited `/Rotate`, a landscape page in a portrait document.
- **Verification:** `npm test -- stamp overlap`

#### Task 8.5: Watermark: first-page option and image

- **Tier:** `fast-worker`
- **Depends on:** 8.4
- **Scope / files:** `src/core/watermark.ts` (new, moved out of `stamp.ts`), `src/core/stamp.ts`, `src/obsidian/stamp-service.ts` (load the image), `src/obsidian/kit-editor-modal.ts` (Watermark section), tests
- **Acceptance criteria:**
  - [x] `first-page-watermark: false` hides the text or image watermark on page 1 only; the default keeps v0.1 behaviour.
  - [x] The image watermark is centered on rotated, cropped and mixed-size pages; its width is the set percentage of the visible width; angle and opacity apply; a PNG keeps its transparency.
  - [ ] A missing image gives no watermark and a note; the editor's picker copies the file into `assets/`.
- **Verification:** `npm test -- stamp watermark` and manual W1 to W3

#### Task 8.6: Odd and even pages

- **Tier:** `fast-worker`
- **Depends on:** 8.4
- **Scope / files:** `src/core/page-plan.ts`, `src/core/overlap.ts`, `src/obsidian/kit-editor-modal.ts` (Pages section), tests
- **Acceptance criteria:**
  - [x] With `mirror-even-pages`, even pages swap the left and right slots, the logo side and the side bands; odd pages and center slots are unchanged; the overlap check uses the mirrored bands.
- **Verification:** `npm test -- stamp overlap` and manual O1

#### Task 8.7: Shrink core

- **Tier:** `fast-worker` (the spec is ADR-0007 and TRD §5.5.2)
- **Depends on:** 8.4
- **Scope / files:** `src/core/shrink.ts` (new), `src/core/stamp.ts`, `test/shrink.test.ts`
- **Acceptance criteria:**
  - [x] Automatic and manual reserves as in TRD §5.5.2; `s` and `U` as in ADR-0007; one scale for all pages of one size.
  - [x] After shrinking, pdf.js text positions match `V(v)` within 0.5 pt on `/Rotate` 0, 90, 180 and 270, a CropBox offset, mixed sizes and a page with one unbalanced `q`; header and footer are not scaled.
  - [x] Content outside the old effective box stays hidden (clip test).
  - [x] Annotation keys `Rect`, `QuadPoints`, `L`, `Vertices`, `CL`, `InkList` and `Path` take `U`; `RD` takes the scale; an annotation shared by two pages is updated once.
  - [x] A scale below 0.5 leaves the page unchanged with a `shrink` warning; below 0.8 gives an informational warning.
  - [x] With shrink off, the output layout is unchanged.
- **Verification:** `npm test -- shrink stamp`

#### Task 8.8: Shrink: destinations (Should)

- **Tier:** `fast-worker` (spec: ADR-0007)
- **Depends on:** 8.7
- **Scope / files:** `src/core/shrink.ts`, `test/shrink.test.ts`
- **Acceptance criteria:**
  - [x] Explicit destinations that point at shrunk pages are updated in bookmarks, link annotations, `/Dests`, the `/Names /Dests` tree (with `/Kids`) and `/OpenAction`; each array once; `null` kept; destinations to other pages untouched.
  - [x] On `fixtures/chromium-outline.pdf`, every bookmark's target lands on its heading within 2 pt after shrinking.
- **Verification:** `npm test -- shrink`

#### Task 8.9: Shrink in the dialog, editor and overlap check

- **Tier:** `fast-worker`
- **Depends on:** 8.7
- **Scope / files:** `src/core/overlap.ts`, `src/obsidian/stamp-modal.ts`, `src/obsidian/stamp-service.ts`, `src/obsidian/kit-editor-modal.ts` (Make room section)
- **Acceptance criteria:**
  - [ ] Dialog toggle "Shrink content to make room", defaulting to the kit and note value; toggling refreshes preview and overlap without reading text boxes again.
  - [x] The overlap check maps boxes with the shrink map: a fixture with text 3 mm from the top warns without shrink and not with it.
  - [ ] Editor fields for the three shrink keys with the help text "0 = automatic".
- **Verification:** `npm test -- overlap` and manual S15, S16

#### Task 8.10: Overlap check on all pages with a time budget

- **Tier:** `fast-worker`
- **Depends on:** 8.4
- **Scope / files:** `src/obsidian/pdf-preview.ts`, `src/obsidian/stamp-service.ts`, `src/obsidian/stamp-modal.ts`, `src/core/overlap.ts`
- **Acceptance criteria:**
  - [ ] Pages are read in order until all are read or 10 s have passed; progress "N of M"; Stamp disabled meanwhile, with **Skip check**; an incomplete check says "Checked N of M pages (time limit)".
  - [x] Warnings are grouped per band with compressed page lists ("1–3, 9").
  - [x] The budget logic is a pure helper, unit-tested with an injected clock.
  - [ ] `quickStamp` runs the same check.
- **Verification:** `npm test -- overlap` and manual S17

#### Task 8.11: Signature detection and warning

- **Tier:** `fast-worker`
- **Depends on:** 8.4
- **Scope / files:** `src/core/signatures.ts` (new), `src/core/stamp.ts` (`preflight`), `src/obsidian/stamp-modal.ts`, `src/obsidian/stamp-service.ts`, tests
- **Acceptance criteria:**
  - [x] Detects signed fields (with `/Kids`, an inherited `/FT` and reference cycles), ignores unsigned signature fields, and detects certification (`/Perms /DocMDP`).
  - [x] Detection on a PDF without an AcroForm adds none (the stamped output has no `/AcroForm`).
  - [ ] Dialog warning and "Stamp anyway"; overwrite disabled with its explanation; `quickStamp` opens the dialog.
- **Verification:** `npm test -- signatures stamp` and manual S14

#### Task 8.12: Signed PDFs saved as an incremental update (Should, D14)

- **Tier:** `fast-worker`
- **Depends on:** 8.11, 8.7
- **Scope / files:** `src/core/stamp.ts`, tests
- **Acceptance criteria:**
  - [x] A signed, unprotected input gives an output that starts with the exact input bytes; pdf.js reads the stamp; a strict reload works; also with shrink on.
  - [x] The preservation checks of TESTING-GUIDE §2.2 pass on this output.
  - [x] A 200-page signed fixture stays within the performance budget (timing recorded in the test output).
- **Verification:** `npm test -- signatures stamp perf`

#### Task 8.13: Encryption core: inspect and unlock

- **Tier:** `fast-worker` to implement (spec: TRD §5.5.4); `deep-reasoner` security review of the diff before the gate
- **Depends on:** 8.2
- **Scope / files:** `src/core/encryption.ts` (new), `src/core/stamp.ts` (`preflight`), `src/core/index.ts`, `test/encryption.test.ts`
- **Acceptance criteria:**
  - [x] `inspectEncryption` reports support, the need for a password and the permissions for AES-256, AES-128 and RC4-128 files, owner-only files and restricted files, and `supported: false` for a non-Standard security handler.
  - [x] `unlockPdf` with the user or the owner password returns bytes that reload strictly without a password and keep Title, Author, bookmark titles, link URIs, named destinations and `/ID`.
  - [x] Wrong password → `wrong-password`; an invalid object other than the cross-reference stream → `damaged`.
  - [x] No error message and no console output contains the password (console spied).
- **Verification:** `npm test -- encryption`

#### Task 8.14: Encryption core: protect

- **Tier:** `fast-worker` to implement (spec: TRD §5.5.4); `deep-reasoner` security review before the gate
- **Depends on:** 8.13
- **Scope / files:** `src/core/encryption.ts`, `test/encryption.test.ts`
- **Acceptance criteria:**
  - [x] The output of `protectPdf` opens in pdf.js with the user password (or with none when the user password is empty), shows Title, bookmark titles, link URIs and named destinations correctly, keeps the permission bits, and reloads strictly in the library with the password; without a password it does not open.
  - [x] The random owner password differs on every call and never appears in errors or in the output's metadata.
  - [x] Every string in the output is encrypted, including the `/Contents` of a signature dictionary (no exemption; owner decision 2026-12-05). A reload with the password returns the exact bytes.
  - [x] A failing self-check throws (forced in a test).
  - [x] Round trip unlock → stamp → protect on every encrypted fixture.
- **Verification:** `npm test -- encryption`

#### Task 8.15: Password flow in the stamp dialog

- **Tier:** `fast-worker`
- **Depends on:** 8.14, 8.10
- **Scope / files:** `src/obsidian/stamp-modal.ts`, `src/obsidian/stamp-service.ts`
- **Acceptance criteria:**
  - [ ] Flow 7 and the password rows of the state matrix in APP-FLOW §2.6: password step, inline wrong-password error with retry, unsupported and restricted messages, protection toggle rules, overwrite disabled, notice "(password-protected)".
  - [ ] D28: when `unlockPdf` reports the owner password and the source has an open password, the new-open-password step; protection is built only through `outputProtectionFor`, which refuses the owner password as the new one. Stamped bytes are protected with `incremental: false`.
  - [ ] D29: shrink and cover follow `featurePermissions`, each skipped with its note; a revision 6 PDF opened with its user password does not ask for a new password in Obsidian (Web Crypto available).
  - [ ] Preview and overlap check read the unlocked bytes; pdf.js never receives the password.
  - [ ] Closing the dialog drops the password and the unlocked bytes; the new-PDF notice still skips protected PDFs.
- **Verification:** manual S10 to S13 and N2

#### Task 8.16: Stamped content marked as artifacts (Should, D24)

- **Tier:** `fast-worker`
- **Depends on:** 8.5
- **Scope / files:** `src/core/stamp.ts`, `src/core/watermark.ts`, tests
- **Acceptance criteria:**
  - [x] All stamp drawing is wrapped in `/Artifact BMC … EMC`; text extraction with pdf.js is unchanged.
  - [x] The tagged fixture `chromium-outline.pdf` keeps its structure tree after stamping.
- **Verification:** `npm test -- stamp`

#### Task 8.17: Performance tests

- **Tier:** `fast-worker`
- **Depends on:** 8.7, 8.14
- **Scope / files:** `test/perf.test.ts` (new), `test/helpers/fixtures.ts`
- **Acceptance criteria:**
  - [x] Generated 20- and 200-page fixtures; budgets of TRD §5.7 for the milestone A features and for unlock, stamp and protect; timings printed; part of `npm test`.
- **Verification:** `npm test -- perf`

#### Task 8.18: Real-world PDF pass for milestone A

- **Tier:** `user` with `fast-worker`
- **Depends on:** 8.15, 8.17
- **Scope / files:** none committed unless license-clean (D25)
- **Acceptance criteria:**
  - [ ] The owner's PDFs (scanned, protected, signed, rotated, mixed sizes, a tagged export) stamp with shrink on and off; every problem found becomes a task.
- **Verification:** manual R1

### M9: Letterhead, cover and multi-page preview (milestone B)

#### Task 9.1: Letterhead core

- **Tier:** `fast-worker` (the spec is ADR-0008 and TRD §5.5.8)
- **Depends on:** M8
- **Scope / files:** `src/core/letterhead.ts` (new), `src/core/stamp.ts`, `src/obsidian/stamp-service.ts` (load the templates), `test/letterhead.test.ts`, `test/perf.test.ts`
- **Acceptance criteria:**
  - [ ] Each template is embedded once per stamp (one Form XObject per template in the output).
  - [ ] `under` adds a stream at index 0 of `/Contents`; `over` draws before the watermark; with shrink on, the letterhead is not scaled.
  - [ ] `fit` and `stretch` matrices; the template's `/Rotate` and CropBox are honored; positions checked with pdf.js on A4, Letter, `/Rotate 90` and `/Rotate 270` pages.
  - [ ] First-page template, `first-page-letterhead: false`, and one `letterhead-size` warning on aspect mismatch.
  - [ ] At stamp time, a missing, protected, empty or unreadable template is skipped with a note naming the reason, never a crash; `inspectLetterhead` reports page count, size and these errors for the editor.
  - [ ] The performance test kit includes a letterhead; budgets still met.
- **Verification:** `npm test -- letterhead stamp perf`

#### Task 9.2: Letterhead in the kit editor and in kit sharing

- **Tier:** `fast-worker`
- **Depends on:** 9.1
- **Scope / files:** `src/obsidian/kit-editor-modal.ts`, `src/obsidian/kit-sharing.ts`, `test/kit-package.test.ts`
- **Acceptance criteria:**
  - [ ] Letterhead section with two pickers (vault, disk, clear; files copied into `assets/`), the template's size and page count, inline errors, and the fit and layer choices.
  - [ ] Export then import on a second vault gives the same output on fixture pages (text positions and one XObject per template).
- **Verification:** `npm test -- kit-package` and manual L1 to L6

#### Task 9.3: Cover page core

- **Tier:** `fast-worker` (spec: TRD §5.5.9)
- **Depends on:** M8
- **Scope / files:** `src/core/cover.ts` (new), `src/core/stamp.ts`, `test/cover.test.ts`, `test/perf.test.ts`
- **Acceptance criteria:**
  - [ ] `createCoverPage` lays out logo, title (wrapping and shrinking), subtitle and date as specified; placeholders and WinAnsi warnings work on the cover.
  - [ ] Page numbers and odd/even parity exclude the cover; the cover has no header, footer, page number or letterhead, and has the watermark when it is on.
  - [ ] Page labels: added when absent; a flat `/Nums` list is shifted by one; a tree with `/Kids` is left alone with a `page-labels` warning.
  - [ ] Bookmarks, links and named destinations still resolve to the same page objects; the signed (incremental) and protected paths work with a cover.
  - [ ] The performance test kit includes a cover; budgets still met.
- **Verification:** `npm test -- cover stamp perf`

#### Task 9.4: Cover in the editor, the dialog and note overrides

- **Tier:** `fast-worker`
- **Depends on:** 9.3
- **Scope / files:** `src/obsidian/kit-editor-modal.ts`, `src/obsidian/stamp-modal.ts`
- **Acceptance criteria:**
  - [ ] Cover section in the editor; the dialog says "Adds a cover page" when the resolved kit has one.
  - [ ] `brand-cover: true` on a note adds the cover; `brand-cover-title` and the other cover keys override per note.
- **Verification:** `npm test -- kit-merge` and manual V1 to V3

#### Task 9.5: Multi-page preview

- **Tier:** `fast-worker`
- **Depends on:** 8.10
- **Scope / files:** `src/obsidian/pdf-preview.ts`, `src/obsidian/stamp-modal.ts`, `styles.css`
- **Acceptance criteria:**
  - [ ] A `PreviewDocument` handle opens the stamped bytes once, renders any page on request and is destroyed on close or when the result changes.
  - [ ] Pager (previous, next, "Page N of M"); page numbers in overlap warnings show that page.
  - [ ] Page 1 renders within 1 s for a 20-page PDF; the message above 10 MB is unchanged; a failure never blocks Stamp.
- **Verification:** manual P1 to P4

#### Task 9.6: README for 0.2.0

- **Tier:** `fast-worker`
- **Depends on:** 9.1 to 9.5
- **Scope / files:** `README.md`
- **Acceptance criteria:**
  - [ ] Sections for shrink, protected PDFs, signed PDFs, the image watermark, mirroring, the letterhead, the cover and the preview pager, with their limits (no Unicode fonts, one logo, template links not kept, the time limit of the overlap check); sample data only; no brand names.
- **Verification:** review; `npx markdownlint-cli2 README.md`

### M10: Release 0.2.0

#### Task 10.1: Manual checklist on Windows and macOS

- **Tier:** `user`
- **Depends on:** M9
- **Scope / files:** `docs/TESTING-GUIDE.md` §2.4 and §3.5
- **Acceptance criteria:**
  - [ ] The v0.1 checklist and the 0.2.0 additions pass on Windows and macOS, including N1 and N2.
- **Verification:** the checklists, ticked

#### Task 10.2: Release prep

- **Tier:** `fast-worker` and `user`
- **Depends on:** 10.1
- **Scope / files:** `manifest.json`, `package.json`, `versions.json`, `CHANGELOG.md`, `docs/RELEASE.md` checklist
- **Acceptance criteria:**
  - [ ] Version 0.2.0 everywhere, with `minAppVersion` 1.13.0 (from the other branch); CHANGELOG entries moved under `[0.2.0]`; CI green; the RELEASE.md checklist followed.
- **Verification:** `docs/RELEASE.md` checklist

## 4. Release 0.2.1

Approved by the owner on 2026-12-07 with [ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md) and [ADR-0010](decisions/0010-mark-stamped-output-pdfs.md); scope and decisions are in [PRD §6](PRD.md#6-release-021-and-the-road-to-100) (F25, F26, D30 to D32). 0.2.1 changes no kit schema. Tiers as in §3. Every task is `fast-worker`, because the ADRs hold the exact design, except task 11.7.

| Milestone | Goal | Ships |
| --- | --- | --- |
| M11 | Data compatibility and the stamp mark | F25, F26 |

### M11: Data compatibility and the stamp mark

#### Task 11.1: Stamp mark

- **Tier:** `fast-worker`
- **Depends on:** none
- **Scope / files:** `src/core/stamp-mark.ts` (new), `src/core/stamp.ts`, `src/core/cover.ts`, `src/core/index.ts`, `test/stamp-mark.test.ts` (new), `test/stamp-artifact.test.ts`, `test/cover.test.ts`, `test/letterhead-marks.test.ts`
- **Acceptance criteria:**
  - [ ] `writeStampMark(page, role)` writes `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC` and `EMC` (`/Cover` on a cover) from constants only; `stampPdf` calls it for each page after `applyShrink` and the letterhead `under` block and before `drawLetterheadOver`; `createCoverPage` calls it right after it sets the page boxes.
  - [ ] The six checks of [TESTING-GUIDE §2.2](TESTING-GUIDE.md#22-core-tests-in-detail) "Mark check" pass, and a file stamped by 0.2.1 is kept for the release corpus (task 11.5).
- **Verification:** `npm test -- stamp cover letterhead-marks`

#### Task 11.2: Schema manifest

- **Tier:** `fast-worker`
- **Depends on:** none
- **Scope / files:** `src/core/kit-schema.ts` (`kitSchemaManifest`), `src/core/index.ts`, `test/schema-manifest.test.ts`, `test/helpers/compat.ts`, `test/fixtures/compat/schema-<n>.json`
- **Acceptance criteria:**
  - [ ] `kitSchemaManifest()` is exported from `src/core/kit-schema.ts` and `src/core/index.ts`; the manifest test equals `test/fixtures/compat/schema-<n>.json` for `KIT_SCHEMA_VERSION` and requires each schema's manifest to extend the one before.
- **Verification:** `npm test -- schema-manifest`

#### Task 11.3: Writers keep kits they cannot read

- **Tier:** `fast-worker`
- **Depends on:** none
- **Scope / files:** `src/ports/kit-store.ts` (`LoadedKit.frontmatter`), `src/obsidian/vault-kit-store.ts` (`load`, `save`, `duplicate`), `src/obsidian/kit-sharing.ts` (`exportKitFlow`, `importKitFlow`), `src/core/kit-package.ts` (`packKit`, `unpackKit`, `importErrorMessage`, `newerKitRefusal`), `test/data-compat.test.ts`, `test/data-compat-writers.test.ts`, `test/kit-package.test.ts`
- **Acceptance criteria:**
  - [ ] Duplicate of a read-only kit writes the frontmatter as read, changing only `name`; Export packs the frontmatter as read, with its own `kitSchema`; Import refuses a package whose `formatVersion`, `kitSchema` or kit `brand-kit-schema` is newer, with "This kit was made with a newer version of the plugin."
  - [ ] "Writers never default" test of [TESTING-GUIDE §2.2](TESTING-GUIDE.md#22-core-tests-in-detail) passes.
- **Verification:** `npm test -- kit-package data-compat`

#### Task 11.4: Notices for read-only kits and ignored properties

- **Tier:** `fast-worker`
- **Depends on:** none
- **Scope / files:** `src/core/kit-notices.ts` (new), `src/obsidian/kit-editor-modal.ts`, `src/obsidian/stamp-service.ts` (`PreparedStamp.ignored`), `src/obsidian/stamp-modal.ts`, `test/data-compat.test.ts`, `test/data-compat-writers.test.ts`
- **Acceptance criteria:**
  - [ ] For a read-only kit, the parse-issue notice of the kit editor does not invite a save; it says that those values are kept in `kit.md`.
  - [ ] The stamp dialog shows one line under "Using '<kit>' from note properties (N overrides)" that names the `brand-*` properties this version does not use (`applyNoteOverrides` already returns them).
- **Verification:** `npm test`

#### Task 11.5: Release corpus, golden output and skew check

- **Tier:** `fast-worker`
- **Depends on:** 11.1, 11.2
- **Scope / files:** `test/fixtures/compat/<version>/` (0.1.0, 0.1.1, 0.1.2 and 0.2.0 backfilled from their tags, and 0.2.1), `test/compat-corpus.test.ts`, `test/compat-golden.test.ts`, `test/helpers/compat.ts`, `test/helpers/golden.ts`, `scripts/check-skew.mjs` and its `check:skew` script in `package.json`
- **Acceptance criteria:**
  - [ ] HEAD reads every corpus kit and package with no `FieldError`, applies the overrides, and matches the golden positions within 0.5 pt; `npm run check:skew` passes against every earlier tag.
- **Verification:** `npm test`, then `npm run check:skew`

#### Task 11.6: Documents

- **Tier:** `fast-worker`
- **Depends on:** 11.1 to 11.5
- **Scope / files:** `CHANGELOG.md` (`[Unreleased]`), `README.md` where the shipped behavior differs from the text already added
- **Acceptance criteria:**
  - [ ] CHANGELOG lists the mark, the compatibility rules and the kit-editor and stamp-dialog changes; the README matches the code.
- **Verification:** `npx -y markdownlint-cli2 "**/*.md" "#.git/**" "#node_modules/**"`

#### Task 11.7: Release 0.2.1

- **Tier:** `fast-worker` and `user`
- **Depends on:** 11.1 to 11.6
- **Scope / files:** `manifest.json`, `package.json`, `versions.json`, `CHANGELOG.md`, `docs/RELEASE.md` checklist, `docs/TESTING-GUIDE.md` §2.4 (U1) and §3.5
- **Acceptance criteria:**
  - [ ] The one-vault upgrade check U1 passes with a vault made with 0.1.2, and the manual checklist passes on Windows and macOS.
  - [ ] Version 0.2.1 everywhere; CHANGELOG entries moved under `[0.2.1]`; CI green; the RELEASE.md checklist followed.
- **Verification:** `docs/RELEASE.md` checklist

## 5. Release 0.3.0

Approved by the owner on 2026-12-08 with [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md). Scope and decisions are in [PRD §7](PRD.md#7-release-030-phones-and-tablets) (F27 to F35, D33 to D41), the design in [TRD §6](TRD.md#6-release-030-design-phones-and-tablets), and the checks in [TESTING-GUIDE §4](TESTING-GUIDE.md#4-release-030-additions-phones-and-tablets). 0.3.0 changes no kit schema and adds no setting. Tiers are as in §3.

**Gate.** The owner answered D33 to D41 on 2026-12-08. Only task 12.1 may start before the 0.3.0 sections are approved and ADR-0011 is `Accepted`. The owner ruled on 2026-12-08 that code tasks 12.2 onward may start before the numbers are measured: the code reads {P1} to {P3} from the named constants of `src/core/mobile-limits.ts` (TRD §6.2), marked provisional until 12.1, and {P4} from the per-platform flags of `pdf-preview.ts` (TRD §6.3); {P5} is the start-up budget of check M3. Task 12.1 fills the numbers in before the release candidate (12.11) starts. "Depends on: 12.1" means the approval part of 12.1. Code tasks are accepted with the provisional values, and their limit criteria are re-checked when 12.1 fills in the numbers. The README limits of task 12.10 are written then. AGENTS.md rule 3 applies.

**Order.** Tasks 12.2 to 12.7 and 12.13 can run in parallel after 12.1. Task 12.14 follows 12.4 and 12.13, because all three change `refresh()` in the stamp dialog. Task 12.10 (the manifest flip) comes after them, so the release candidate of 12.11 is the first build that phones load. Task 12.8 is not built: the owner answered no to D37. Tasks 12.13 and 12.14 are listed after 12.12 because they were added to the plan last.

**Size.** 14 tasks, of which 12.8 is not built: about 10 to 12 agent sessions, plus two owner sessions on the devices (the measurements, and the release candidate), with at least 7 days of use before the tag. These are estimates.

| Milestone | Goal | Ships |
| --- | --- | --- |
| M12 | Phones and tablets | F27 to F35 |

### M12: Phones and tablets

#### Task 12.1: Owner approval, device results and numbers

- **Status:** Deferred to after the 0.3.0 release, by the owner's decision of 2026-12-10 (ADR-0011). Partly done: owner approval done on 2026-12-08 (ADR-0011, the 0.3.0 sections and decisions D33 to D41, and the edits to the Approved docs, applied that day). The device numbers {P1} to {P5} are pending: they stay as named placeholders and are filled from the owner's spike runs before the release candidate (task 12.11). 0.3.0 ships the provisional constants (TRD §6.2); the measured values replace them in a later patch.
- **Tier:** `user` (approval and devices), then `orchestrator` (records the results)
- **Depends on:** the 0.3.0 proposal; the spike build
- **Scope / files:** ADR-0011; the 0.3.0 sections of the six lifecycle docs; the tables of TRD §6.1 and §6.2; `docs/decisions/0003-desktop-only-first-release.md` (status); `docs/decisions/README.md`; `AGENTS.md` (project facts)
- **Acceptance criteria:**
  - [x] The answers to D33 to D41 (given 2026-12-08) are recorded in PRD §7.1. ADR-0011 is `Accepted`, ADR-0003 is `Superseded by ADR-0011`, and the six docs are `Approved` again.
  - [ ] The device table of TRD §6.1 is filled in for the four devices. {P1} to {P5} are derived by the rules of TRD §6.2, and no `{P` is left in the six lifecycle docs.
- **Verification:** the doc headers, the ADR index, and a search of `docs/*.md` for `{P`

#### Task 12.2: Device limits in the core

- **Tier:** `fast-worker`
- **Depends on:** 12.1
- **Scope / files:** `src/core/mobile-limits.ts` (new), `src/core/index.ts`, `test/mobile-limits.test.ts` (new)
- **Acceptance criteria:**
  - [ ] The API of TRD §6.2, with the numbers from 12.1. A PDF at a limit is allowed, and one byte or one page more is refused. The messages match APP-FLOW §2.7 word for word.
  - [x] The import guard passes: the module imports no `obsidian`.
- **Verification:** `npm test -- mobile-limits purity`

#### Task 12.3: Limits in the stamp dialog

- **Tier:** `fast-worker`
- **Depends on:** 12.2
- **Scope / files:** `src/obsidian/stamp-modal.ts` (`init`); `src/obsidian/stamp-service.ts` (`quickStamp`; `confirmLargeOnMobile` and `MOBILE_WARN_BYTES` removed); a test that mocks `obsidian` with `Platform.isMobileApp: true`
- **Acceptance criteria:**
  - [x] On a phone or tablet, a PDF over the size limit is refused before `readBinary`. A PDF over the page limit is refused after `preflight` and before the password step. Both show their message with only **Close**. Desktop behavior does not change.
  - [x] No reference to `confirmLargeOnMobile` or `MOBILE_WARN_BYTES` is left.
- **Verification:** `npm test`, `npm run build`

#### Task 12.4: pdf.js fallback and one pdf.js document at a time

- **Tier:** `fast-worker`
- **Depends on:** 12.2
- **Scope / files:** `src/obsidian/pdf-preview.ts` (`pdfJsAvailable`, the per-platform flags, the canvas release); `src/obsidian/stamp-modal.ts` (`refresh`, `doStamp`); tests with the `obsidian` mock
- **Acceptance criteria:**
  - [ ] On a phone or tablet, above {P3} MB: no pre-stamp, no preview, no overlap check, and the checks-skipped note.
  - [x] Without pdf.js: the no-pdf.js note, the pre-stamp still runs, and **Stamp** is enabled without waiting for pdf.js.
  - [ ] Up to {P3} MB, the overlap check ends before the pre-stamp starts.
  - [x] The "Stamping…" notice shows for every stamp on a phone or tablet, with the text of APP-FLOW §2.7. Desktop keeps the 5 MB rule and its text.
  - [x] A replaced preview canvas has width and height 0.
- **Verification:** `npm test`, `npm run build`; device check M11

#### Task 12.5: New-PDF watcher, overwrite and synced settings

- **Tier:** `fast-worker`
- **Depends on:** 12.1
- **Scope / files:** `src/obsidian/new-pdf-watcher.ts` (`onCreate`); `src/obsidian/settings-tab.ts` (the two computer-only rows); `src/obsidian/stamp-modal.ts` (the **Overwrite original** row); `src/obsidian/main.ts` (`onExternalSettingsChange`); tests with the `obsidian` mock
- **Acceptance criteria:**
  - [x] On a phone or tablet with **Offer to stamp new PDFs** on, a new PDF becomes the latest PDF, and nothing is read or offered.
  - [x] On a phone or tablet with `allowOverwrite: true`, the stamp dialog has no **Overwrite original** row, and the stamp writes a new file.
  - [x] On a phone or tablet, the two rows show the synced value, disabled, with the descriptions of APP-FLOW §2.7. Nothing on a phone can change `offerToStampNewPdfs` or `allowOverwrite`.
  - [x] `onExternalSettingsChange` reloads the settings on every platform, and the next save writes the reloaded values (TRD §6.7). Unknown keys survive, as before.
  - [x] On desktop, the rows, the dialog and the settings behave as in 0.2.1.
- **Verification:** `npm test`; device check M12

#### Task 12.6: Pause switch

- **Tier:** `fast-worker`
- **Depends on:** 12.1
- **Scope / files:** `src/obsidian/mobile.ts` (new); `src/obsidian/main.ts` (`stampPdfFile`); `src/obsidian/stamp-service.ts` (`quickStamp`); `test/mobile-pause.test.ts` (new)
- **Acceptance criteria:**
  - [x] `MOBILE_STAMPING_ENABLED` is `true`. With it off on a phone or tablet, `stampPdfFile` and `quickStamp` show the paused notice and read no file. On desktop nothing changes.
- **Verification:** `npm test -- mobile-pause`

#### Task 12.7: Small screens and the keyboard

- **Tier:** `fast-worker`
- **Depends on:** 12.1
- **Scope / files:** `styles.css`; `src/obsidian/stamp-modal.ts` (the password fields)
- **Acceptance criteria:**
  - [x] The kit editor's fixed width and height apply only off phones.
  - [x] On phones, the pager buttons and the warning page links are at least 44 × 44 CSS px.
  - [x] The password fields have `enterkeyhint="go"`.
- **Verification:** `npm run build`, `npm run lint`; device checks M15 and M16

#### Task 12.8: Files from outside the vault on phones and tablets (not built: D37 was answered no)

- **Tier:** `deep-reasoner` (a design check against the spike results), then `fast-worker`
- **Depends on:** 12.1; not scheduled for 0.3.0, kept as the outline for 0.3.x (D37 was answered no on 2026-12-08)
- **Scope / files:** `src/platform/desktop-files.ts`, `src/obsidian/main.ts`, `src/obsidian/kit-editor-modal.ts`, `src/obsidian/kit-sharing.ts`, README
- **Acceptance criteria:**
  - [ ] `File.size` is checked against the size limit before `arrayBuffer()`. The picker is offered only on platforms where the spike showed that `cancel` fires.
- **Verification:** `npm test`; device check C4 on each device

#### Task 12.9: Syntax guard for older iOS (Should)

- **Tier:** `fast-worker`
- **Depends on:** none
- **Scope / files:** `scripts/check-mobile-syntax.mjs` (new); `package.json` (`build` runs it after `check:no-network`); the build command in `AGENTS.md`; the Guard row of TESTING-GUIDE §2.1
- **Acceptance criteria:**
  - [x] The build fails when `main.js` contains `(?<=` or `(?<!`, and it passes today.
- **Verification:** `npm run build`

#### Task 12.10: Manifest, README and templates

- **Tier:** `fast-worker`
- **Depends on:** 12.2 to 12.7, 12.13 and 12.14
- **Scope / files:** `manifest.json` (`isDesktopOnly: false`); `README.md` (section 11 of the 0.3.0 proposal); `CHANGELOG.md` (`[Unreleased]`); `.github/ISSUE_TEMPLATE/feature-request.yml`
- **Acceptance criteria:**
  - [ ] `isDesktopOnly` is `false`. The README and the CHANGELOG describe what ships, with the limits as numbers.
  - [x] `npm run lint` passes with the latest `eslint-plugin-obsidianmd` after the flip; the directory's review may check more for plugins that run on mobile [unverified].
- **Verification:** `npm run build`, `npm run lint`, `npx -y markdownlint-cli2 "**/*.md" "#.git/**" "#node_modules/**"`

#### Task 12.11: Device checks and the release candidate

- **Status:** Deferred to after the 0.3.0 release, by the owner's decision of 2026-12-10 (ADR-0011). If the checks find a problem, the fix is a patch release; for a serious problem, the pause switch (D39) ships in 0.3.1.
- **Tier:** `user`
- **Depends on:** 12.10
- **Scope / files:** TESTING-GUIDE §4 (the device matrix, M1 to M20, U1 to U3) and check W3 on Windows and macOS; a release candidate build installed in the test vault on a computer and synced to the devices
- **Acceptance criteria:**
  - [ ] Every item of TESTING-GUIDE §4.3 and §4.4 passes on the devices it names.
  - [ ] The release candidate is used on the test devices for at least 7 days, with no app reload during a stamp within the limits.
  - [ ] The desktop checklists of §2.4 and §3.5 pass on Windows and macOS.
- **Verification:** the ticked checklists; problems are filed as tasks

#### Task 12.12: Release 0.3.0

- **Status:** Done (release prepared 2026-12-10). The owner released without task 12.11 and without the device numbers of task 12.1 (ADR-0011, note of 2026-12-10). Tag, release workflow and smoke test are still to do.
- **Tier:** `fast-worker` and `user`
- **Depends on:** 12.11 (waived by the owner on 2026-12-10)
- **Scope / files:** `manifest.json`, `package.json`, `versions.json` (`"0.3.0": "1.13.0"`, unless 12.1 raised `minAppVersion`), `CHANGELOG.md`, the 0.3.0 release corpus (`npm run gen:compat`), the `docs/RELEASE.md` checklist
- **Acceptance criteria:**
  - [x] Version 0.3.0 everywhere, with the CHANGELOG entries under `[0.3.0]`. The 0.3.0 corpus is added and `npm run check:skew` passes.
  - [ ] CI is green on the release tag.
  - [ ] The RELEASE.md checklist is followed, including the smoke test on a phone. (The 0.3.0 item of §2.1 is waived by the owner, 2026-12-10.)
- **Verification:** the `docs/RELEASE.md` checklist

#### Task 12.13: Missing or unusable kit files (every platform)

- **Tier:** `fast-worker`
- **Depends on:** 12.1 (D40 was answered "every platform" on 2026-12-08)
- **Scope / files:** `src/core/kit-files.ts` (new), `src/core/index.ts`, `src/core/types.ts` (the optional `file` field of `StampWarning`), `src/core/watermark.ts`, `src/core/letterhead.ts`, `src/core/stamp.ts` (`KitFileError`); `src/obsidian/stamp-service.ts` (`prepareStamp`, `quickStamp`); `src/obsidian/stamp-modal.ts` (the message, **Retry**, **Edit kit…**, **Stamp without them**, the stop before the write); `test/kit-files.test.ts` (new) and the dialog tests
- **Acceptance criteria:**
  - [x] Each reason of TRD §6.10 is detected: `wrong-type`, `missing`, `unreadable` and `empty` in `prepareStamp`; `not-decodable` from the stamp, for the logo, the watermark image and each template. A test for each.
  - [x] With a problem, nothing is written: not by **Stamp** (also when the problem shows only then, above the preview limit), and not by the quick stamp, which opens the dialog instead.
  - [x] The message matches APP-FLOW §2.7 word for word. **Stamp** stays off; **Retry** reads `kit.md` and the files again and goes on when they are usable.
  - [x] **Stamp without them** is offered only when `Platform.isMobileApp` is false, and gives the 0.2.1 output and notes.
  - [x] The core's warning and error texts do not change, and the purity guard passes.
- **Verification:** `npm test`, `npm run build`; check W3 on desktop; device check M17

#### Task 12.14: Background, return and repeated stamps (phones and tablets)

- **Tier:** `fast-worker`
- **Depends on:** 12.4 and 12.13
- **Scope / files:** `src/obsidian/stamp-modal.ts` (the `visibilitychange` listener, `runScan`, `refresh`); `src/obsidian/stamp-preview.ts` (reset with the canvas release); `src/obsidian/stamp-service.ts` (`writeNewOutput`, only if check M18 finds a partial file); tests with a stubbed `document.visibilityState`
- **Acceptance criteria:**
  - [x] On a phone or tablet, `hidden` stops the overlap check and drops its partial result, drops the pre-stamp result and destroys the preview document. `visible` runs `refresh()` again, on the page the user was on. The unlocked bytes and the user's choices are kept.
  - [x] A stamp in progress is not touched by `hidden` or `visible`.
  - [x] The listener is added in `onOpen` and removed in `onClose`. On desktop no listener is added.
  - [x] After `onClose`, no field of the dialog holds a `Uint8Array` (a test).
  - [ ] Only if M18 found a partial file: the write goes to `<name>.pdf.brandkit-partial` and is renamed when complete (TRD §6.11).
- **Verification:** `npm test`, `npm run build`; device checks M18 and M19

## 6. Done when

- [x] Every PRD feature is covered by at least one task.
- [x] Every task has scope, acceptance criteria and a verification step.
- [x] Dependencies are explicit and acyclic.
- [x] Header `Status` is set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [x] 0.2.0: every scope item F14 to F24 has at least one task; every task has a tier.
- [x] 0.2.0: §3 approved by the owner.
- [x] 0.2.1: §4 approved by the owner on 2026-12-07; every scope item F25 and F26 has at least one task; every task has a tier.
- [x] 0.3.0: §5 approved by the owner (approved 2026-12-08); every scope item F27 to F35 has at least one task; every task has a tier.
