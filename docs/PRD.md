Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-05

# Product Requirements Document (PRD) — Brand Kit

Name and plugin id are final (decision D1, [section 2.7](#27-needs-decision)).

## 1. Purpose

This document defines **what** we are building and **why**. It must be marked `Approved` before designing flows in [APP-FLOW.md](APP-FLOW.md). Research behind it: [docs/research/brand-kit-findings.md](research/brand-kit-findings.md).

## 2. Requirements

### 2.1 Problem statement

People who write in Obsidian and send PDFs to others (proposals, reports, letters, quotes) want those PDFs to carry their identity: logo, colors, header, footer, page numbers, sometimes a watermark. Today they configure this inside each export plugin, per plugin, and cannot reuse it in another vault, share it with a colleague, or apply it to a PDF that did not come from a note. Export plugins render notes well; none treats the brand as a reusable asset.

### 2.2 Target users

- **Primary:** freelancers and small teams who produce client-facing PDFs from Obsidian and want a consistent look without design tools.
- **Secondary:** people who keep several identities (personal, a client, a side project) and switch between them.

### 2.3 Product idea and positioning

A brand kit is a folder in the vault: a readable config file plus asset files (logo). The plugin stamps a kit onto **any** PDF in the vault — including one just exported by Obsidian or by an export plugin. Because the kit is plain files, it travels with the vault and works in any synced folder (cloud drives, git), and can be shared as a single file.

Brand Kit complements export plugins; it does not replace them and does not render Markdown. The main path is two steps: the user exports with the tool they already use, then Brand Kit stamps the result.

v1 is an experiment: small enough to ship fast, useful enough to learn whether people want it.

### 2.4 v1 scope

Levels: **Must** = required for v1. **Should** = may move to v1.1 if it slows v1 down.

| ID | Requirement | Level |
| --- | --- | --- |
| F1 | Each kit is a folder in the vault: one human-readable config file plus asset files (logo). A configurable root folder holds all kits. | Must |
| F2 | Several kits; one is the default. The user picks a kit when stamping. A note can name its kit with the `brand` property. | Must |
| F3 | A plain settings form (not a drag-and-drop studio) to edit a kit. Minimum fields: name, logo, primary and secondary color, font (a standard PDF font: Helvetica, Times or Courier), header (left, center, right), footer (left, center, right), page numbers, watermark, margins (band offsets). | Must |
| F4 | Header and footer placeholders: title, date, page number, total pages, and any note property. | Must |
| F5 | Stamp a kit onto an existing PDF in the vault. Default output is a new file next to the original; never overwrite by default. Bookmarks, internal links and metadata of the input are preserved. | Must |
| F6 | Stamp a kit as part of exporting a note to PDF. v1 does this as a two-step chain with public APIs only (see [APP-FLOW](APP-FLOW.md#flow-3--export-a-note-then-stamp-two-step-chain)). | Must |
| F7 | Content blocks: reusable Markdown snippets stored in the kit folder, inserted into notes with Obsidian's normal embed syntax. | Must |
| F8 | Export a kit to a single file and import it back, for manual sharing. | Must |
| F9 | Import a Rhino PDF Export theme JSON by reading its file format only (that plugin is GPL-3.0; no code reuse). | Should |
| F10 | Preview of the first page with the selected kit in the stamp dialog. | Should |
| F11 | Every action is registered as an Obsidian command. | Must |
| F12 | First-page settings: hide header, footer or page number on page 1. | Should |
| F13 | A note overrides some kit settings through properties (for example hide the watermark, change header text). | Should |

### 2.5 Acceptance criteria for v1

A v1 build is accepted when all of these hold on desktop (Windows and macOS). Mobile criteria are deferred until mobile support (D10):

1. **F1/F2.** Creating two kits produces two folders under the kits root, each with `kit.md` and an `assets/` folder. One kit is marked default in settings. A note with `brand: Client A` is stamped with kit "Client A" without asking.
2. **F3.** Every field listed in F3 is editable in the form; saving writes `kit.md`; reopening the form shows the saved values. Invalid colors and missing logo files show an inline error and block saving.
3. **F4.** `{title}`, `{date}`, `{page}`, `{pages}` and `{prop:anyKey}` resolve correctly; an unknown placeholder is printed as-is; a missing property prints empty.
4. **F5.** Stamping `report.pdf` writes `report (branded).pdf` beside it; the original is byte-identical afterwards. Outline item count, internal link count, Title, Author, Producer and creation date are unchanged (checked by the test harness, see [TESTING-GUIDE](TESTING-GUIDE.md)).
5. **Text encoding.** Western European text (Windows-1252: Latin letters with accents, €, curly quotes, dashes; for example "Zürich", "café") renders correctly in header, footer and watermark. Characters outside WinAnsi are replaced with `?` and the stamp dialog shows a visible warning listing them.
6. **F6.** A PDF exported into the vault by the built-in export or Better Export PDF can be stamped in at most two actions (export, then "Stamp with brand kit" from the notice or file menu).
7. **F7.** Content blocks in `<kit>/blocks/` can be embedded with `![[...]]` and render in reading view and in the exported PDF.
8. **F8.** Export then import of a kit on another vault yields a kit whose stamped output is visually identical.
9. **F11.** Each action in [APP-FLOW](APP-FLOW.md#22-commands) appears in the command palette.
10. **Local only.** No network request is made at any time (checked in dev tools Network tab).
11. **Mobile (deferred, D10).** Not part of v0.1.0, which is desktop-only. Later: stamping a PDF already in the vault works on mobile with a PDF of at least 10 MB.
12. **Should items** shipped in v1 meet their own criteria in [IMPLEMENTATION-PLAN](IMPLEMENTATION-PLAN.md).

### 2.6 Non-goals (v1)

- Anything that needs a network, an account or a sync service.
- A drag-and-drop studio with full live preview.
- A Markdown renderer of our own.
- Page manipulation (reorder, delete, rotate), PDF templates, signing.
- Merging several notes or PDFs into one file (the "dossier"; feasible, see research Q11, planned later).
- Non-Latin scripts (Vietnamese, Cyrillic, Greek, CJK, Thai, Arabic, Indic) and custom font files in stamped text. The plugin is English-only for v0.1; both may come later.

### 2.7 Needs decision

D1 and D10 were decided by the owner on 2026-12-04, and D7 on 2026-12-05. For the other rows, the "v0.1.0 default" column is used to build v0.1.0 until the owner says otherwise; nothing else here is approved.

| # | Decision | Recommendation | v0.1.0 default | Why it matters |
| --- | --- | --- | --- | --- |
| D1 | Plugin name and id | `PDF Brand Kit` / `pdf-brand-kit` | Decided by owner 2026-12-04: `PDF Brand Kit` / `pdf-brand-kit` (final) | The id cannot be changed after release. |
| D2 | PDF library | `@cantoo/pdf-lib` | `@cantoo/pdf-lib` | Upstream `pdf-lib` is unmaintained since 2021. |
| D3 | Kit config format | `kit.md` with flat frontmatter | `kit.md` with flat frontmatter | Editable in Obsidian's Properties UI. |
| D4 | Single-file kit format (F8) | JSON with base64 assets, extension `.brandkit.json` | JSON, `.brandkit.json` | No extra dependency; a ZIP needs one. |
| D5 | Automatic export-then-stamp | Not in v1; public-API chain only | No internal API | Automation needs an internal API. |
| D6 | Bundled default font | Be Vietnam Pro (OFL 1.1) | N/A: standard fonts only (owner, 2026-12-04) | Dropped with Vietnamese support; see [ADR-0002](decisions/0002-english-only-standard-fonts.md). |
| D7 | License | MIT (initial recommendation) | Decided by owner 2026-12-05: `GPL-3.0-or-later` (final; see [ADR-0004](decisions/0004-license-gpl-3-or-later.md)) | Sets the terms for copies, modified versions and contributions. |
| D8 | Positioning vs the existing `letterhead` plugin (AGPL) | Reviewed 2026-12-04: it generates DIN business letters from frontmatter and renders its own PDF; it does not stamp PDFs or keep reusable kits. Little overlap; no change to this PRD. | Owner to confirm | It may change the value proposition. |
| D9 | Output file naming | `<name> (branded).pdf` | `<name> (branded).pdf` | Visible to every user. |
| D10 | Default for mobile (`isDesktopOnly`) | `false`; stamping vault PDFs works on mobile | Decided by owner 2026-12-04: `isDesktopOnly: true` for v0.1.0; mobile comes later after device testing (see [ADR-0003](decisions/0003-desktop-only-first-release.md)) | Affects reach and test effort. |

### 2.8 Success metrics

v1 is an experiment, so metrics are about learning, gathered without telemetry (the plugin collects none):

- Community directory downloads ≥ 1,000 in the first 8 weeks.
- At least 10 GitHub issues or discussions from users other than the maintainers within 8 weeks (signal of real use).
- Stamping a 20-page PDF takes < 2 s on a mid-range laptop.
- Zero reports of a lost or corrupted original PDF.

## 3. Evidence of demand

Upvote counts in these repositories are low; treat them as direction, not proof.

- Note properties in the PDF: Better Export PDF #336 (8 upvotes), Advanced PDF Export #44.
- Per-note config via YAML: Advanced PDF Export #49.
- Hide header and footer on page 1: Better Export PDF #195.
- TOC page: Advanced PDF Export #59.

Related plugins and their licenses: [research Q12](research/brand-kit-findings.md#q12-licenses).

## 4. Principles

- Fully local: no network, no account, no server.
- Works next to other plugins through files only. Never calls into another plugin's internals; never copies another plugin's code.
- No company or brand names in code, docs, README or plugin name.

## 5. Done when

- [x] Problem statement is clear and solution-agnostic.
- [x] Target users are defined.
- [ ] v1 scope and non-goals are agreed with no major open questions (see 2.7).
- [x] Success metrics are measurable.
- [x] Header `Status` is set to `Approved` with approver name and date.
