Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections); Project owner, 2026-12-07 (0.2.1 sections); Project owner, 2026-12-08 (0.3.0 sections); Project owner, 2026-12-10 (note on D36)
Last updated: 2026-12-10
Change log: 2026-12-05 added §5 "Release 0.2.0", approved by the owner on 2026-12-05; sections 1 to 4 are the approved v0.1 content, unchanged. 2026-12-05 added decisions D27 to D29, made by the owner after the 8.14 security review. 2026-12-07 added §6 "Release 0.2.1 and the road to 1.0.0" (decisions D30 to D32, requirements F25 and F26); the former §6 "Done when" is now §7; approved by the owner on 2026-12-07. 2026-12-08 added §7 "Release 0.3.0: phones and tablets" (decisions D33 to D41, requirements F27 to F35) and updated the §2.5 lead and item 11 and row D10 of §2.7 for ADR-0011; the former §7 "Done when" is now §8; approved by the owner on 2026-12-08. 2026-12-10 added a note under the §7.1 decisions table: the owner released 0.3.0 without the D36 release-candidate run; approved by the owner on 2026-12-10.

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

A v1 build is accepted when all of these hold on desktop (Windows and macOS). Mobile criteria come with release 0.3.0 (D10, §7):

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
11. **Mobile (D10, from 0.3.0).** Not part of v0.1.0 to 0.2.x, which are desktop-only. From 0.3.0 (§7, [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)): stamping a PDF already in the vault works on iOS, iPadOS and Android with a PDF of at least 10 MB.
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
| D10 | Default for mobile (`isDesktopOnly`) | `false`; stamping vault PDFs works on mobile | Decided by owner 2026-12-04: `isDesktopOnly: true` for v0.1.0; mobile comes later after device testing (see [ADR-0003](decisions/0003-desktop-only-first-release.md)). From 0.3.0: `false` (D33, [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)) | Affects reach and test effort. |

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

## 5. Release 0.2.0

The owner decided the scope of 0.2.0 on 2026-12-05. No 0.2.0 code is written before this section, the 0.2.0 sections of [APP-FLOW](APP-FLOW.md#26-release-020-flows-and-states), [TRD](TRD.md#5-release-020-design), [IMPLEMENTATION-PLAN](IMPLEMENTATION-PLAN.md#3-release-020) and [TESTING-GUIDE](TESTING-GUIDE.md#3-release-020-additions), and the decisions in §5.6 are approved (AGENTS.md rule 3).

### 5.1 Problem statement

v0.1 stamps clean exports well, but real PDFs break it in predictable ways:

- When an export has small margins, or an exporter prints its own header, the stamp collides with the page content. v0.1 warns but offers no fix, and it checks only the first 3 pages.
- Password-protected PDFs are refused.
- A digitally signed PDF is stamped without a word, although the change makes its signature fail verification.
- The watermark can only be text, and it always appears on page 1.
- Documents printed double-sided need the outer elements (page number, logo) to alternate between the right and the left edge.

The most requested kind of branding is not covered at all: putting a document on the organization's letterhead (a designed page with logo, address and footer art) and giving it a simple cover page.

### 5.2 Target users

The users of §2.2, with two sharper cases:

- People who must send documents on an official letterhead (small offices, consultants, associations) and today paste their text into a word-processor template to do so.
- People who receive protected or signed PDFs and need a branded copy, for example a quote signed by Client A that goes into their own project folder.

### 5.3 Scope

Milestone A (robust stamping on real PDFs) is built before milestone B (letterhead). Both ship together as 0.2.0. Levels as in §2.4.

| ID | Requirement | Level |
| --- | --- | --- |
| F14 | Optional shrink of the page content so it clears the header and footer bands: a kit setting, a note override and a per-stamp toggle in the stamp dialog. Links, bookmarks and form fields move with the content. | Must |
| F15 | The overlap check covers every page, within a time limit; pages left unchecked are reported. | Must |
| F16 | Rotated pages, cropped pages (CropBox) and mixed page sizes work with every feature: header, footer, watermark, shrink, letterhead, cover and preview. | Must |
| F17 | Password-protected PDFs: ask for the password, and ask whether the branded copy keeps the protection. The password is never stored or logged. PDFs whose owner forbids changes are refused. | Must |
| F18 | Image watermark (PNG or JPG). The watermark gets a first-page option, like header, footer and page number. | Must |
| F19 | Odd and even pages: on even pages, the left and right slots, the logo and the side bands swap. | Must |
| F20 | A warning before a digitally signed PDF is stamped; the signed original is always kept. | Must |
| F21 | Automated performance tests: 20 pages in < 2 s, 200 pages in < 15 s. | Must |
| F22 | Letterhead: a page of a PDF drawn under every page, with a separate template for the first page; size mismatches handled; templates kept in the kit's `assets/` folder and carried by `.brandkit.json`. | Must |
| F23 | A simple cover page generated from the kit (logo, title, subtitle, date), built so the later dossier release can reuse it. | Must |
| F24 | Preview of any page in the stamp dialog (a pager, not a studio). | Must |

Kit schema: every new key of both milestones arrives in one bump of `brand-kit-schema` from 1 to 2, with an automatic migration that keeps existing kits working as before ([TRD §5.3](TRD.md#53-kit-schema-v2)). `.brandkit.json` keeps `formatVersion` 1. Constraints that still hold: local only, pure core, standard PDF fonts only, desktop-only (`minAppVersion` 1.13.0 is set by another branch and assumed here).

### 5.4 Acceptance criteria for 0.2.0

A 0.2.0 build is accepted when all of these hold on desktop (Windows and macOS):

1. **F14.** A PDF exported with Minimal margins shows an overlap warning; with shrink on, the warning is gone, the page content is scaled uniformly (one factor for all pages of one size) and centered, and header, footer, watermark and letterhead keep their size. Link areas and bookmark targets still land on the same text. With shrink off, the layout is the same as in 0.1.2.
2. **F15.** The overlap check reads every page of a 200-page PDF. If the 10-second limit stops it, the dialog says "Checked N of M pages". Overlaps are listed per band with page numbers.
3. **F16.** On fixtures with `/Rotate` 0, 90, 180 and 270, a CropBox offset, a CropBox larger than the MediaBox and mixed A4, Letter and landscape pages, every stamped item lands where pdf.js shows it, on every page.
4. **F17.** A PDF with an open password asks for it; a wrong password shows an inline error and allows a retry; the right one stamps. With "Keep password protection" on, the copy opens with the same password and has the same restrictions. A PDF whose owner forbids changes is refused with a clear message and nothing is written. The password never appears in settings, kit files, notes, logs, the console, notices, file names or the output (checked by a test and by hand).
5. **F18.** An image watermark is centered, sized as a percentage of the page width, rotated and transparent as set. `first-page-watermark: false` hides any watermark on page 1 only; existing kits keep the watermark on page 1.
6. **F19.** With mirroring on, even pages show the left slot's text at the right edge (and the reverse), and the logo and side bands swap; odd pages are unchanged.
7. **F20.** A signed PDF shows a warning and a "Stamp anyway" button; "Overwrite original" is disabled. With D14 as recommended, the output starts with the exact bytes of the signed original.
8. **F21.** `npm test` includes performance tests that fail above the budgets of [TRD §5.7](TRD.md#57-performance-budget-and-tests-f21).
9. **F22.** The letterhead appears under the content of every page, the first-page template on page 1. An A4 template on a Letter page fits without distortion by default. A template stored rotated or cropped appears upright. Exporting the kit and importing it in another vault gives the same output. A protected or empty template shows an inline error in the kit editor.
10. **F23.** The cover is page 1 of the output, with logo, title, subtitle and date. It never has a header, footer, page number or letterhead. Page numbers in footers count the PDF's own pages. Bookmarks and links still open the same pages.
11. **F24.** A pager shows any page of the stamped result; page 1 appears within 1 s for a 20-page PDF.
12. **Regression.** Every v0.1 criterion of §2.5 still holds. A v1 kit migrates to schema 2 with no user action and stamps the same as in 0.1.2.
13. **Local only.** No network request at any time (unchanged).

### 5.5 Non-goals for 0.2.0

- **Several logos per kit, and SVG logos.** Dropped on 2026-12-05. A kit has one logo (PNG or JPG); a letterhead template can carry several logos.
- **Unicode fonts and non-Latin scripts in stamped text.** Dropped on 2026-12-05. [ADR-0002](decisions/0002-english-only-standard-fonts.md) stays: text outside Windows-1252 becomes `?` with a warning.
- A drag-and-drop studio or editing on the preview; the multi-page preview is a pager.
- Mobile: 0.2.0 stays desktop-only ([ADR-0003](decisions/0003-desktop-only-first-release.md)); mobile is planned for 0.3.0.
- Merging several notes or PDFs (the dossier); planned for a later release, which will reuse the cover page.
- Removing a PDF owner's restrictions, recovering passwords, or stamping PDFs whose owner forbids changes.
- Creating, repairing or re-applying digital signatures.
- Reflowing content: shrink is a uniform scale, not a new layout.
- Page manipulation other than adding the generated cover page (reorder, delete and rotate stay non-goals).
- Network, accounts, telemetry (unchanged).

For 0.2.0 this section replaces two v1 non-goals of §2.6: "PDF templates" (now the letterhead, F22) and, for the single generated cover page, "page manipulation".

### 5.6 Decisions (0.2.0)

The owner approved every recommendation below on 2026-12-05; the design documents follow them.

| # | Decision | Decision (approved 2026-12-05) | Details |
| --- | --- | --- | --- |
| D11 | Protected output ("Keep password protection") needs our own string encryption, because the library's is broken. Build it in 0.2.0, or write only unprotected copies for now? | Build it: verified with pdf.js and the library, about 60 lines, guarded by an exact version pin and canary tests. | [TRD §5.5.4](TRD.md#554-password-protected-pdfs-f17) |
| D12 | Permission policy | Refuse when the owner forbids changes; when protection is kept, keep every restriction; allow removing protection only when the source has no restriction. | TRD §5.5.4 |
| D13 | Protection default and overwrite | "Keep password protection" on by default; protected and signed PDFs are always stamped to a new file. | TRD §5.5.4 |
| D14 | Signed PDFs | Warn and require "Stamp anyway"; save as an incremental update so the signed revision stays intact (unprotected inputs); never remove signatures. | [TRD §5.5.5](TRD.md#555-signed-pdfs-f20) |
| D15 | Shrink model | Uniform whole-page scale; automatic room from the bands, with manual millimetre values; note override for `shrink-content`; per-stamp toggle in the dialog. | [ADR-0007](decisions/0007-shrink-content-with-a-wrapped-transform.md) |
| D16 | Letterhead options | Two template keys (first page, later pages) plus `first-page-letterhead`; mismatch default `fit` (option `stretch`); layer default `under` (option `over`); links inside templates are not kept. | [ADR-0008](decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md) |
| D17 | Cover rules | First-page options keep meaning the PDF's own first page; the cover gets the watermark when it is on, never header, footer, page number or letterhead; page numbers exclude the cover; viewers show "Cover, 1, 2, …". | [TRD §5.5.9](TRD.md#559-cover-page-f23) |
| D18 | Odd and even pages | One mirror toggle (left and right swap on even pages, parity by the PDF's own page number), not separate even-page slots. | TRD §5.5.7 |
| D19 | Image and text watermark together | The image replaces the text when set. | TRD §5.5.6 |
| D20 | Overlap time limit | 10 s; Stamp waits with progress and a "Skip check" link. | TRD §5.5.3 |
| D21 | Where performance tests run | In `npm test` on every CI run, with budgets far above the baseline. | TRD §5.7 |
| D22 | Release shape | One release, 0.2.0, with both milestones and one schema bump; no separate public beta unless the owner wants early feedback on milestone A. | [IMPLEMENTATION-PLAN §3](IMPLEMENTATION-PLAN.md#3-release-020) |
| D23 | Library version | Pin `@cantoo/pdf-lib` to exactly 2.11.1; upgrades only through the canary tests. | [TRD §5.9](TRD.md#59-dependencies-020) |
| D24 | Accessibility of stamped content | Mark all stamped drawing as artifacts so tagged PDFs keep clean tags. | TRD §5.5.11 |
| D25 | Real-world test files | The owner provides a few anonymized real PDFs (scanned, protected, signed, rotated, mixed sizes) for manual checks; they stay outside the repository unless they are license-clean. | [TESTING-GUIDE §3](TESTING-GUIDE.md#3-release-020-additions) |
| D26 | Library bugs | The owner may report the two library bugs upstream with a minimal reproduction (no project data). Optional; it does not block 0.2.0. | TRD §5.1 |
| D27 | Signature data in a protected copy (decided 2026-12-05, after the 8.14 security review) | Encrypt every string, including the `/Contents` of signature dictionaries. Keeping the ISO exemption let a tampered source leak plain text into the protected copy. The signature is already invalid after stamping; strict validators may report it as damaged rather than modified. | TRD §5.5.4 |
| D28 | Owner password typed to unlock (decided 2026-12-05) | Detect it. When the typed password is the source's owner password and the source has an open password, ask for a new open password for the protected copy, so recipients never learn the owner password. | TRD §5.5.4 |
| D29 | Permissions per feature (decided 2026-12-05) | Each feature respects its own permission: stamping needs "modify", shrink also needs "annotate" (it moves annotations), and the cover also needs "assemble" (it inserts a page). A denied feature is skipped with a note. | TRD §5.5.4 |

### 5.7 Success metrics for 0.2.0

- The performance budgets (F21) pass in CI on every commit.
- Zero reports of a lost or corrupted original PDF, and zero reports of a password being stored or shown.
- At least 3 GitHub issues or discussions about the letterhead or the cover within 8 weeks of the release (gathered without telemetry, as in §2.8).
- The owner's real-world PDFs (D25) stamp without errors, with shrink on and off.

## 6. Release 0.2.1 and the road to 1.0.0

The owner decided on 2026-12-07 and approved [ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md) and [ADR-0010](decisions/0010-mark-stamped-output-pdfs.md) the same day. This section records those decisions and the scope of 0.2.1. 0.2.1 changes no kit schema: its code changes make older and newer versions safe against each other, and it starts writing the stamp mark.

### 6.1 Decisions (0.2.1)

| # | Decision | Decision (approved 2026-12-07) | Details |
| --- | --- | --- | --- |
| D30 | Road to 1.0.0 | 0.2.x, then 0.3.0 (mobile), 0.4.0 (dossier: merge PDFs), 0.9.0 (release candidate: format freeze and a four-week soak), then 1.0.0. | This section |
| D31 | Data-compatibility promise | Release 1.0.0 promises that kits, `.brandkit.json` packages and note properties written by any released version keep working in every later version, migrated automatically, forever. The rules apply from 0.2.1, so the promise also covers what 0.1.0 to 0.2.0 wrote. A major version would protect nobody, because Obsidian installs the newest release that fits the user's Obsidian version. Answers to the ADR questions: a new placeholder may ship without a schema bump; the stamp dialog lists ignored `brand-*` properties from 0.2.1 (one line); Duplicate and Export of a read-only kit copy it as written; the 0.4.0 dossier note format is versioned and migrated like kits from its first release (no "experimental" exemption). | [ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md), [TRD §2.7](TRD.md#27-compatibility-across-versions) |
| D32 | Stamp mark | From 0.2.1, every stamped page and every cover the plugin adds carries an invisible mark in the page content, so that a later release (0.4.0) can recognize stamped pages. It holds no kit name, path, vault data, date or plugin version, and the Info fields of F5 are unchanged. Answers to the ADR questions: use the developer prefix `PDBK` without registering it in the public prefix registry (a later clash with another developer is a small, accepted risk); no plugin version in the mark; mark every page. | [ADR-0010](decisions/0010-mark-stamped-output-pdfs.md), [TRD §5.5.11](TRD.md#5511-stamped-content-marked-as-artifacts-d24) |

### 6.2 Scope of 0.2.1

| ID | Requirement | Level |
| --- | --- | --- |
| F25 | Every stamped page and every cover carry the stamp mark of ADR-0010, disclosed in the README Disclosures. F5 is unchanged: Info and XMP are not touched. | Must |
| F26 | The code changes of [ADR-0009 §5](decisions/0009-data-compatibility-across-plugin-versions.md#5-code-changes-for-021): the schema manifest export, Duplicate and Export of a read-only kit copy it as written, Import refuses a kit or package that is newer, the newer-version message for a newer `formatVersion`, the kit editor notice for a read-only kit, the ignored `brand-*` line in the stamp dialog, and the compatibility tests (schema manifest, release corpus, golden output, skew check) with the one-vault upgrade check. | Must |

Acceptance: the tests listed in ADR-0010 ("Tests (0.2.1)") and ADR-0009 §4 pass, and the one-vault upgrade check of [TESTING-GUIDE §2.4](TESTING-GUIDE.md#24-manual-checklist-obsidian) passes with a vault made with 0.1.2.

## 7. Release 0.3.0: phones and tablets

Approved by the owner on 2026-12-08 with [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md), which supersedes [ADR-0003](decisions/0003-desktop-only-first-release.md). Goal: stamp a PDF that is already in the vault on iOS, iPadOS and Android, with an existing kit. 0.3.0 changes no kit schema and adds no setting. "Phone or tablet" means the Obsidian app on iOS, iPadOS or Android.

### 7.1 Decisions (0.3.0)

| # | Decision | Decision (approved 2026-12-08) | Details |
| --- | --- | --- | --- |
| D33 | Mobile support | `isDesktopOnly: false` from 0.3.0. Every stamping feature of 0.2.x except overwriting the original (D41) works on a vault PDF on a phone or tablet. | ADR-0011 §1 |
| D34 | A PDF over the limits on a phone or tablet | Refused before any work, with **Close** only (no **Continue**). This replaces the 50 MB warning. | ADR-0011 §2.2 |
| D35 | How the limits are set | One set for phones and tablets: half of what completes on the weakest test device on the worst paths, and never below 10 MB. | ADR-0011 §2.2, [TRD §6.2](TRD.md#62-device-limits) |
| D36 | Beta channel | No public beta. The owner runs the release candidate on every test device for at least 7 days. | ADR-0011 §2.6 |
| D37 | Files from outside the vault on phones and tablets | Not in 0.3.0. | ADR-0011 §2.4 |
| D38 | Offer to stamp new PDFs on phones and tablets | Desktop only. On phones and tablets the setting has no effect, and its row says so. | ADR-0011 §2.4 |
| D39 | Rollback for phones and tablets | A pause switch in the code, shipped in a patch release. `isDesktopOnly` goes back to `true` only if the plugin cannot load on mobile at all. | ADR-0011 §2.5 |
| D40 | Kit files that are missing or cannot be used | On every platform, the stamp stops before anything is written. The dialog names each file and why, with **Retry**, **Edit kit…** and **Cancel**; on a computer also **Stamp without them**, which stamps as 0.2.x did. | ADR-0011 §2.7, [TRD §6.10](TRD.md#610-missing-or-unusable-kit-files) |
| D41 | **Overwrite original** on phones and tablets | Not offered there: the stamp always writes a new file, whatever the synced setting says. The setting keeps its value and its meaning on computers. | ADR-0011 §2.4 and §3 |

Note on D36 (2026-12-10): the owner released 0.3.0 without the 7-day release-candidate run, by a decision of that day ([ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)). The device checks run after the release.

### 7.2 Scope of 0.3.0

| ID | Requirement | Level |
| --- | --- | --- |
| F27 | On iOS, iPadOS and Android, a PDF in the vault can be stamped with an existing kit, with every stamping feature of 0.2.x except overwriting the original (F34): password-protected and signed PDFs, shrink, letterhead, cover, image watermark and mirrored pages. The kit editor (with vault pickers), kit export, kit and Rhino theme import from the vault, content blocks and the settings work too. | Must |
| F28 | Device limits on phones and tablets. A PDF over {P1} MB, or with more than {P2} pages, is refused before any work, with a message that says to stamp it on a computer. Above {P3} MB, the preview and the overlap check are skipped, with a visible note. | Must |
| F29 | Where pdf.js is not available on a device, the stamp dialog says that the preview and the overlap check are not available, and stamping works. | Must |
| F30 | The stamp dialog, the password step with the on-screen keyboard, and the kit editor can be used on a phone, in portrait and in landscape. | Must |
| F31 | Starting the plugin on a phone or tablet reads no PDF, kit or note and writes nothing. It adds at most {P5} ms to Obsidian's start on the weakest test phone. A PDF that sync brings in is not read. | Must |
| F32 | A pause switch: a patch release can stop stamping on phones and tablets by changing one constant. Every stamp entry then shows a message and reads nothing. | Must |
| F33 | On every platform, a kit file that the stamp would use (logo, watermark image, letterhead) and that is missing, empty, of the wrong type or cannot be decoded stops the stamp before anything is written. The dialog names each file and why, with **Retry**, **Edit kit…** and **Cancel**. On a computer it also offers **Stamp without them**. The new-PDF notice's **Stamp** opens the dialog in that case. | Must |
| F34 | Synced settings on phones and tablets: **Offer to stamp new PDFs** and **Allow overwriting the original** have no effect there, their rows show the synced value, disabled, with a note, and the stamp always writes a new file. On every platform, settings that sync changes are reloaded without a restart. | Must |
| F35 | On a phone or tablet, when Obsidian goes to the background while the stamp dialog is open, the overlap check and the preview stop and let go of their memory; when Obsidian comes back, they run again. A stamp that has started goes on. Repeated stamps do not add up in memory. | Must |

Acceptance:

1. **F27.** On each test device ([TESTING-GUIDE §4.1](TESTING-GUIDE.md#41-device-matrix)), a 10 MB PDF in the vault is stamped with a kit that uses every feature, and the copy opens. A protected PDF and a signed PDF stamp as on desktop. The same input and kit give the same pages as on a computer (check M14).
2. **F28.** A PDF just over {P1} MB, and a PDF with {P2} + 1 pages, are refused with the messages of [APP-FLOW §2.7](APP-FLOW.md#27-release-030-flows-and-states-phones-and-tablets): the first before the file is read, the second before any password is asked. A PDF over {P3} MB shows the note and stamps. A stamp at both limits completes while sync is busy (M20).
3. **F29.** On a platform without pdf.js, or with pdf.js turned off in a test build, the note shows, **Stamp** is enabled without waiting, and the stamp works.
4. **F30.** Checks M9, M15 and M16 pass on a phone and a tablet of each platform.
5. **F31.** The synced start (M1) passes on each device, and the start-time check (M3) on the weakest phone.
6. **F32.** A unit test: with the switch off on a phone or tablet, every stamp entry shows the paused message and reads no file.
7. **F33.** Unit tests cover each reason, and that nothing is written in any of them. On a phone, a kit file that has not synced yet is named and nothing is written; after sync, **Retry** stamps with it (M17). On a computer, check W3 passes, and **Stamp without them** gives the 0.2.x result with its notes.
8. **F34.** With both settings on in the synced `data.json`, a phone shows no **Overwrite original** switch, writes a new file, shows no notice for a synced PDF, and shows both rows disabled with their notes (M12). A setting changed on a computer is used on the phone without a restart (a unit test of `onExternalSettingsChange`, and M12).
9. **F35.** Checks M13, M18 and M19 pass on the devices they name.
10. **Regression.** The desktop checklists of TESTING-GUIDE §2.4 and §3.5 still pass, with W3 as changed for D40. The one-vault upgrade U1 passes, and so do the skew checks U2 and U3 with a phone.
11. **Local only.** No network request on any platform (the network guard on the bundle, and N1).
12. **Data.** Kit schema 2 and `data.json` are unchanged: the schema manifest test of ADR-0009 passes without a new manifest.

Non-goals for 0.3.0:

- Exporting notes to PDF on a phone. The export stays with the user's tools.
- Files from outside the vault on phones and tablets (D37).
- The new-PDF notice on phones and tablets (D38).
- Overwriting the original on phones and tablets (D41).
- Limits per device, or a setting that raises them.
- Any new kit key or `data.json` key.
- A copy of pdf.js bundled with the plugin.
- Stamping in the background or while Obsidian is closed.

Success metrics for 0.3.0 (gathered without telemetry, as in §2.8):

- Zero reports of a lost or damaged original or kit from a phone or tablet in the 8 weeks after the release.
- No report of a branded PDF that lacks its logo, watermark image or letterhead without the dialog having said so.
- No report that the plugin slows Obsidian's start on a phone.
- Every report of an app reload while stamping a PDF within the limits gets a patch within a week: a fix, lower limits or the pause switch.
- At least 3 GitHub issues or discussions that mention a phone or tablet within 8 weeks.

## 8. Done when

- [x] Problem statement is clear and solution-agnostic.
- [x] Target users are defined.
- [ ] v1 scope and non-goals are agreed with no major open questions (see 2.7).
- [x] Success metrics are measurable.
- [x] Header `Status` is set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [x] 0.2.0 scope, non-goals and decisions D11 to D29 are agreed (§5).
- [x] 0.2.1 scope and decisions D30 to D32 are agreed (§6, approved 2026-12-07).
- [x] 0.3.0 scope and decisions D33 to D41 are agreed (§7, with ADR-0011; approved 2026-12-08).
