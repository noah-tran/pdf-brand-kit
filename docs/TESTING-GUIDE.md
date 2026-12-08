Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections); Project owner, 2026-12-08 (0.3.0 sections)
Last updated: 2026-12-09
Change log: 2026-12-05 added §3 "Release 0.2.0 additions", approved by the owner on 2026-12-05; §1 and §2 are the approved v0.1 strategy, unchanged. 2026-12-06 (owner-approved) §3.1, §3.3, §3.4 and S17 of §3.5 matched to the implemented performance tests (own Vitest project `perf`, per-test fixtures, median of 3 runs, measured numbers) and to the five canary tests. 2026-12-06 (owner-approved, later) §3.2 (band fit, asset cleanup and the result notice tests) and §3.5 (S18 to S20, L6, K6 to K8) updated for the `band-fit` warning, the kit editor's cleanup of unused file copies and the "(restrictions kept)" notice. 2026-12-07 added the compatibility tests, the mark check, the compat fixtures and the one-vault upgrade check U1 (§2.2 to §2.4) for ADR-0009 and ADR-0010, and updated check S19 and the kit editor assets tests (§3.2, §3.5) for the 0.2.1 UI fix, and named the corpus generator `npm run gen:compat` in the compatibility paragraph (§2.2), approved by the owner on 2026-12-07. 2026-12-08 added §4 "Release 0.3.0 additions (phones and tablets)" (device matrix, device checks M1 to M20, skew checks U2 and U3), replaced the deferred mobile items M1 to M4 of §2.4 with a pointer, and updated §2.1 and check W3 of §3.5 (D40); the former §4 "Done when" is now §5; approved by the owner on 2026-12-08. 2026-12-09 added the syntax guard `scripts/check-mobile-syntax.mjs` and `npm run check:mobile-syntax` to the Guard row of §2.1 (task 12.9, within the scope approved on 2026-12-08).

# Testing Guide — Brand Kit

## 1. Purpose

How we verify the stamping core (automated, outside Obsidian) and the plugin (manual, inside Obsidian). The commands below exist in the repo (`package.json`). Test files are named after what they cover, so `npm test -- <name>` runs one file (vitest matches the file name). A throwaway prototype validated the method before the product code was written.

## 2. Strategy

### 2.1 Layers and commands

| Layer | Covers | Command |
| --- | --- | --- |
| Unit (core) | placeholders, kit schema, kit merge, WinAnsi, overlap geometry, package (de)serialization, Rhino mapping | `npm test` (or `npm test -- placeholders kit-schema kit-merge winansi overlap kit-package rhino-theme color`) |
| Integration (core + real PDFs) | `stampPdf()` and `preflight()` on fixture PDFs: preservation checks, text extraction and positions with pdf.js, overlap check on real text boxes | `npm test -- stamp overlap` |
| Guard | Import guard: `src/core` and `src/importers` import neither `obsidian` nor Node (`test/purity.test.ts`). Network guard: the bundle contains no network calls (`scripts/check-no-network.mjs`, run by `npm run build`). Syntax guard: `main.js` contains no regex lookbehind, which older iOS versions cannot parse (`scripts/check-mobile-syntax.mjs`, run by `npm run build`) | `npm test -- purity`, `npm run check:no-network` and `npm run check:mobile-syntax` |
| Lint | Obsidian plugin review rules (`eslint-plugin-obsidianmd`) on `src/` and `test/`; the tooling is isolated in `tools/lint` (TypeScript 5 for `typescript-eslint`) | `npm run lint:install` once, then `npm run lint` |
| Manual (Obsidian) | UI, vault I/O, two-step chain; phones and tablets from 0.3.0 | checklist 2.4; devices §4 |

### 2.2 Core tests in detail

**Preservation check** (a throwaway verifier script was the prototype). For every fixture, parse input and output with the PDF library and assert equal:

- page count;
- outline item count and titles (walk `/Outlines` → `/First` / `/Next`);
- internal link annotations (`/Link` with `/Dest` or a `GoTo` action), and that each destination still points at the same page index;
- Info: Title, Author, Subject, Keywords, Creator, Producer, CreationDate, ModDate;
- XMP stream bytes, when present;
- the input file bytes are unchanged on disk (hash before and after).

**Text check.** Extract text with pdf.js; assert header, footer and watermark strings appear on the expected pages, and do not appear where first-page rules hide them.

**Position check.** From pdf.js text items, assert stamped text sits inside its band (top/bottom, left/center/right) on rotated and cropped fixtures.

**Visual check.** Not automated in v0.1.0 (the project has no canvas dependency). Glyph rendering and placement are checked by eye in the manual checklist (S1, P1).

**WinAnsi.** For each standard font (Helvetica, Times, Courier): stamp a string with the Western European accented letters (Windows-1252, both cases) and assert no warning and that the text extracts back unchanged. Stamp a string with characters outside WinAnsi (for example Cyrillic, CJK, Vietnamese tone marks) and assert each is replaced with `?` and listed in an `unsupported-characters` warning. Typographic characters (curly quotes, en dash, ellipsis) must map without a warning.

**Performance.** Not automated yet. Planned coarse guard: stamp a 20-page fixture in < 2 s and a 200-page fixture in < 15 s in Node (CI machine).

**Compatibility across versions** (0.2.1, [ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md) §4). `npm test` runs `test/schema-manifest.test.ts`, `test/compat-corpus.test.ts`, `test/compat-golden.test.ts`, `test/data-compat.test.ts` and `test/data-compat-writers.test.ts` in CI; the skew check is a release step.

- **Schema manifest.** A manifest per schema, `test/fixtures/compat/schema-<n>.json`, lists every key with its type, default, range, enum values, path extensions, and whether it is clearable and overridable. The test builds the manifest from the code and requires it to equal the file for `KIT_SCHEMA_VERSION`. It also requires each schema's manifest to extend the one before: no key removed, type and default unchanged, ranges only widened, enum values, extensions and overridable keys only added. A change without a schema bump fails here.
- **Release corpus.** `test/fixtures/compat/<version>/`, never edited after its release: the frontmatter that release's `serializeKit` writes for a sample kit with every key set away from its default, a hand-written frontmatter without a schema key, a package from that release's `packKit` with an asset and a block, and note properties with `brand` and `brand-*` overrides. HEAD reads every kit and package with no `FieldError` and the expected values and asset bytes, and applies the overrides. A release's folder is generated, not written by hand: `npm run gen:compat -- <rev> --version <x.y.z>` bundles `src/core` of the git revision `<rev>` (the release commit, or its tag), writes the corpus and records `golden.json` from that revision's own stamping code, and replaces `test/fixtures/compat/<version>/` only after every step succeeded; `npm run check:skew` follows it. 0.1.0, 0.1.1, 0.1.2 and 0.2.0 are backfilled from their tags (`npm run gen:compat -- <tag>`); a file stamped by 0.2.1 joins the corpus for the 0.4.0 reader.
- **Golden output.** For each release, the text and image positions of the fixture PDFs stamped with that release's corpus kit; HEAD matches within 0.5 pt (`test/compat-golden.test.ts`, against `test/fixtures/compat/<version>/golden.json`; `test/stamp-snapshot.test.ts` keeps the 0.1.2 snapshot).
- **Writers never default.** Duplicate, Export and Import of a kit with a newer schema and an unknown enum value keep the value as written, or refuse.
- **Skew check** at each release (`npm run check:skew`, which runs `scripts/check-skew.mjs`; listed in [RELEASE.md](RELEASE.md)): the `parseKit` of every earlier tag reads HEAD's newest corpus kit read-only when HEAD's schema is newer, and without errors when it is not.

**Mark check** (0.2.1, [ADR-0010](decisions/0010-mark-stamped-output-pdfs.md); `test/stamp-artifact.test.ts` and `test/stamp-mark.test.ts`, with `test/cover.test.ts` and `test/letterhead-marks.test.ts` adjusted).

1. Every page of a stamped PDF holds exactly one mark: the first operator pair of the last content stream, at `q` depth 0, with `/Role /Page` and exactly the bytes `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC` and `EMC`. A cover holds one with `/Role /Cover`.
2. A kit that draws nothing on a page still writes the mark. This replaces "does not open an empty artifact when nothing is drawn" in `test/stamp-artifact.test.ts`; "writes a plain /Artifact BMC, no property list" changes to "every other begin is `/Artifact BMC`", and the full-kit test counts ten artifact sequences per page instead of nine.
3. Survival: shrink on; letterhead `under` and `over`; a signed input (the mark is in the update, the signed bytes stay an exact prefix); a protected output (after unlocking with its password); pages copied into a new document; stamping twice (two marks per page; each cover has one).
4. Privacy: a stamp with kit "Sample Kit", file "Client A report" and note properties writes none of those values into any mark; Info and XMP stay unchanged (the preservation checks above).
5. pdf.js text and positions do not change (the text and position checks above and the snapshot tests stay green).
6. A stamped PDF used as a letterhead template brings no mark into the form.

### 2.3 Fixtures

Kept in `test/fixtures/`, small and license-clean (we generate them ourselves). All fixture text, sample kits and sample notes are English:

| Fixture | How it is made | Tests |
| --- | --- | --- |
| `chromium-outline.pdf` | Headless Chromium `--print-to-pdf --generate-pdf-document-outline` of an HTML page with headings and jump links | outline, links, metadata |
| `builtin-export.pdf` | Exported by Obsidian's built-in export from a fixture note (manual, committed) | real-world margins |
| `better-export.pdf` | Exported by Better Export PDF with its header/footer on and off | collision pre-flight |
| `xmp.pdf`, `encrypted.pdf`, `rotated-90.pdf`, `cropbox-offset.pdf`, `mixed-sizes.pdf`, `large-200p.pdf` | Generated by a script with the PDF library | edge cases |
| `test/fixtures/compat/schema-<n>.json` and `test/fixtures/compat/<version>/` (0.2.1) | The schema manifests, and per release the kit frontmatter, the package, the note properties and the golden positions that release wrote; never edited after the release | schema manifest, release corpus, golden output, skew check |

Tests write outputs to a temp directory that is deleted on teardown.

### 2.4 Manual checklist (Obsidian)

Set-up: a test vault with the plugin symlinked into `.obsidian/plugins/<id>/`, dev tools open on the Network tab.

**Stamping**

- [ ] S1 File menu on a PDF → Stamp → `<name> (branded).pdf` appears next to it; original opens unchanged.
- [x] S2 Bookmarks panel of the output shows the same entries as the input; internal links jump to the same places.
- [ ] S3 Password-protected PDF → clear message, nothing written.
- [ ] S4 Corrupt PDF (truncated file) → clear message, nothing written.
- [x] S5 PDF with a same-name note that has `brand: X` → kit X preselected.
- [x] S6 `{prop:client}` prints the note's value; a value with accents such as "Zürich" renders correctly; a value with non-Latin characters shows `?` and the dialog warning.
- [ ] S7 `brand-watermark: false` on the note → no watermark; dialog says "1 override".
- [x] S8 PDF with no same-name note but a Title in its metadata → `{title}` prints that Title; without a Title it prints the file name.
- [ ] S9 Overwrite original on: output replaces the PDF and no `.brandkit-backup` file is left behind.

**Kits**

- [ ] K1 Create kit → folder with `kit.md`, `assets/`, `blocks/`.
- [ ] K2 Every F3 field edits and persists after reopening Obsidian.
- [ ] K3 Invalid color / missing logo → inline error, cannot save.
- [ ] K4 Editing `kit.md` by hand (Properties UI) is reflected in the form.
- [ ] K5 Kits folder in a cloud-synced vault folder syncs to a second machine and stamps identically.

**Two-step chain**

- [x] C1 Built-in export into the vault → notice "Stamp with …?" (setting on) → output correct. Record: margins, whether the built-in export adds an outline and whether it shows a save dialog (open research items Q3/Q10).
- [ ] C2 Better Export PDF with its own header/footer on → overlap warning shown.
- [ ] C3 Batch PDF Export combined PDF → bookmarks and TOC links survive stamping.
- [ ] C4 Desktop "Stamp a PDF from disk…" with a PDF outside the vault.

**Sharing and blocks**

- [ ] X1 Export kit → `.brandkit.json`; import into a second vault → same output.
- [ ] X2 Import with an existing name → Replace / Keep both work.
- [x] X3 Malformed file → "Not a brand kit file."
- [ ] B1 Insert content block → embed renders in reading view.
- [ ] B2 Editing the block updates every embedding note.

**Preview**

- [ ] P1 Preview shows page 1 with the kit; switching kit updates it.
- [ ] P2 Preview failure does not block stamping.

**Mobile (iOS, iPadOS and Android)**

From 0.3.0, the device checks are in §4.3 (M1 to M20) and §4.4 (U2, U3). They replace the deferred items M1 to M4 of earlier versions: the 10 MB stamp is now M4, the absent desktop-only commands M2, and the memory record M5. The 50 MB warning is gone; PDFs over the device limits are refused instead (M6, M7).

**Compatibility (0.2.1)**

- [ ] U1 One-vault upgrade ([ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md) §4). A vault made with 0.1.2 (two kits, a default kit, notes with `brand` and overrides, an exported package) is opened with the release candidate. Everything stamps as before, and no kit file changes until Save. Run at every minor release and at 0.9.0.

**Policy**

- [ ] N1 No network request in dev tools during all of the above.

## 3. Release 0.2.0 additions

How 0.2.0 ([PRD §5](PRD.md#5-release-020), design in [TRD §5](TRD.md#5-release-020-design)) is verified. Everything in §2 still applies; the tasks that create each test are in [IMPLEMENTATION-PLAN §3](IMPLEMENTATION-PLAN.md#3-release-020).

### 3.1 Layers and commands (additions)

| Layer | Covers | Command |
| --- | --- | --- |
| Unit (core) | Schema v2 and migration, page plan, shrink math, annotation and destination updates, permission bits, signature walk, mirroring, cover layout and page labels, letterhead matrices, the overlap time-budget helper | `npm test -- kit-schema shrink encryption signatures letterhead cover overlap` |
| Integration (core + generated PDFs) | `stampPdf` with each new feature on rotated, cropped and mixed-size pages; unlock and protect round trips; incremental save of signed PDFs; preservation checks with a cover page | `npm test -- stamp shrink encryption letterhead cover` |
| Canary | The five library behaviours that the workarounds and the template content cap rely on ([TRD §5.1](TRD.md#51-library-feasibility) items 2, 3 and 11, the signature `/Contents` behaviour, and the stream decoders; the list is in [TRD §5.7](TRD.md#57-performance-budget-and-tests-f21)) | `npm test -- library-canary` |
| Performance | The budgets of [TRD §5.7](TRD.md#57-performance-budget-and-tests-f21); a separate Vitest project, `perf` (§3.4) | `npm test -- perf`, or `npx vitest run --project perf` for the timings alone |

All of these run in `npm test` and in CI.

### 3.2 New core tests

**Schema v2 and migration.** Every new key: default, type coercion, range or enum error, clearable keys, note overrides (allowed keys apply, file paths never). A v1 kit parses to the v2 defaults with no error; schema 3 opens read-only; packages with `kitSchema` 1 and 2 import and keep `formatVersion` 1.

**Regression snapshot.** Text positions of a v1 kit stamped by 0.1.2 on the existing fixtures are stored once; the 0.2.0 output must match them within 0.5 pt.

**Page geometry.** On `/Rotate` 0, 90, 180 and 270, an inherited `/Rotate`, `/Rotate 45` (counts as 0), a CropBox offset, a CropBox larger than the MediaBox and mixed A4, Letter and landscape pages: header, footer, text and image watermark, shrunk content, letterhead and cover land where pdf.js shows them (position check of §2.2, extended to each feature). `/UserUnit 2` gives a `user-unit` warning.

**Shrink.** Scale and offset match ADR-0007 for automatic and manual reserves; pdf.js positions after shrinking match `V(v)` within 0.5 pt; the stamp is not scaled; content outside the old crop stays hidden; a page with one unbalanced `q` still gets the stamp at the right place; a scale below 0.5 leaves the page unchanged with a warning. Annotations: each geometry key is updated, `RD` is only scaled, a shared annotation is updated once. Destinations: `/XYZ`, `/FitH`, `/FitBH`, `/FitV`, `/FitBV` and `/FitR` are updated in bookmarks, links, `/Dests`, the `/Names` tree (with `/Kids`) and `/OpenAction`; `null` values stay; on `chromium-outline.pdf` every bookmark lands on its heading within 2 pt.

**Overlap.** Bands follow the page plan (first page, mirrored even pages); boxes are mapped by the shrink map; warnings are grouped per band with compressed page lists; the time-budget helper stops between pages and reports `checked` and `total` (injected clock).

**Encryption.** `inspectEncryption` on each encrypted fixture (§3.3) reports support, password need and permissions. `unlockPdf`: user and owner passwords; wrong password; an owner-only file with `""`; metadata, bookmarks, links, named destinations and `/ID` kept; strict reload without a password; an invalid object that is not the cross-reference stream gives `damaged`. `protectPdf`: pdf.js opens the output only with the user password (or without one when it is empty) and reads Title, bookmark titles, link URIs and named destinations; the permission bits match the source; the library reloads it strictly; a forced self-check failure throws. Privacy: no error message and no console output contains the password (console spied).

**Signatures.** Signed, unsigned signature field, signature in `/Kids` with an inherited `/FT`, reference cycle, certified (`/Perms /DocMDP`), no AcroForm (the output must not gain one). Incremental save: the output starts with the exact input bytes; pdf.js reads the stamp; the preservation checks of §2.2 pass.

**Watermark and mirroring.** The image is centered with the set width, angle and opacity on every fixture page; a PNG keeps its alpha; `first-page-watermark: false` hides any watermark on page 1 only; a missing image gives a note and no watermark. With mirroring, even pages swap slots, logo and side bands.

**Band fit** (`test/band-fit.test.ts`). A long title in a header slot, a centered text past the edge of A5, a footer with its own wording, both bands in one run (header first), narrow pages (A6, a card) with short text, and a logo that meets a text each give one `band-fit` warning per band with the pages; the default kit on A4, with and without a logo, and on the real exports gives none. Mirrored even pages, a cover (pages are the input PDF's own), `/Rotate 90` and a CropBox are measured as drawn. Text is measured by its drawn width without kerning. `bandItemsCollide` ignores overlaps of 0.5 pt or less, needs the items to overlap in height too, and flags an item past any edge. The message splits into clickable page numbers.

**Kit editor assets** (`test/asset-cleanup.test.ts`, `test/kit-editor-assets.test.ts`). `assetsToRemove` lists a copy that no kept field refers to, never a path that was not copied this session, compares paths without regard to case, slash style or a leading `./`, and lists each file once. With the real editor and store over a stub vault: Cancel trashes this session's copy and keeps a file that was already in `assets/`; Save then close keeps the saved copy and trashes the replaced ones; a close while a copy or the write of `kit.md` is running removes only what the saved kit does not use; a rejected letterhead is dropped at once while another copy in flight stays tracked; a failed trash keeps the path tracked for the next pass; a partial copy after a failed write is removed; Save waits while a copy is written, and a second Save during a save does nothing. When a step after `kit.md` is written fails (making the kit the default kit, refreshing the list), Save is released, the user is told, and the written kit counts as saved for asset cleanup.

**Result notice** (`test/password-flow.test.ts`, `test/password-flow-integration.test.ts`). `copyProtection` says "password" only when the copy needs a password to open, "restrictions" for an owner-only source (even when the toggle says no, because the toggle is locked on a restricted source) and "none" when an unrestricted source drops protection; `resultNoticeText` adds the matching suffix.

**Letterhead.** One Form XObject per template in the output; `under` is the first stream of `/Contents`, `over` comes before the watermark; `fit` and `stretch` positions; a template with `/Rotate 90` and a CropBox comes out upright; the first-page template and `first-page-letterhead: false`; one `letterhead-size` warning on aspect mismatch; at stamp time, missing, protected, empty and unreadable templates are skipped with a note naming the reason, and `inspectLetterhead` reports the same errors for the editor.

**Cover.** Title wrapping and shrinking, placeholders and WinAnsi warnings on the cover; no header, footer, page number or letterhead on it; the watermark when on; page numbers and parity exclude it; page labels added, shifted, or left alone with a warning; bookmarks and links still resolve to the same page objects.

**Preservation with 0.2.0 features.** The checks of §2.2 run on outputs with shrink, letterhead, cover, image watermark and protection on. With a cover, the page count grows by exactly one and every destination still points at the page object it pointed at before.

### 3.3 Fixtures (0.2.0)

The edge-case fixtures of §2.3 (`encrypted.pdf`, `rotated-90.pdf` and so on) are generated in memory by `test/helpers/fixtures.ts`; they are not files in the repository. 0.2.0 keeps that approach. No fixture contains real customer data; all sample text is English.

| Fixture | How it is made | Tests |
| --- | --- | --- |
| Rotated pages: `/Rotate` 0, 90, 180, 270, inherited, 45 | `makePdf` page specs | geometry, shrink, watermark image, letterhead |
| CropBox offset; CropBox larger than the MediaBox | `makePdf` | effective box |
| Mixed sizes: A4, Letter, landscape page in a portrait document | `makePdf` | every per-page feature |
| Unbalanced graphics state (`q` without `Q`) | `makePdf` with `leakCtm` | shrink, stamp placement |
| Text 3 mm from the top edge (Minimal margins) | new helper | overlap, shrink |
| Encrypted: AES-256, AES-128, RC4-128, each with and without object streams; owner-only; modify denied; printing denied; a non-Standard security handler | new helper with correctly encrypted strings (task 8.2) | encryption, canary |
| Signed (placeholder `/ByteRange`, no real certificate), unsigned signature field, certified, no AcroForm | new helper | signatures, incremental save |
| Letterhead templates: A4 portrait; stored with `/Rotate 90` and a CropBox; two pages; empty page; protected | new helper | letterhead |
| Letterhead mismatch: A4 template on Letter and landscape pages | new helper | letterhead fit |
| Tagged export with outline and links | `chromium-outline.pdf` (committed) | destinations, artifacts, preservation |
| 20- and 200-page text documents (45 lines and one link per page, `/XYZ` or `/Fit` destinations, an outline entry for every tenth page), also signed and protected (AES-256, RC4-128) | perf helpers (`test/helpers/perf-fixtures.ts`), generated inside each test; only the two letterhead templates are built once in `beforeAll` | performance |
| PNG with alpha for the watermark | `test/helpers/png.ts` | watermark image |

### 3.4 Performance tests

The performance tests are as implemented in `test/perf.test.ts` (helpers in `test/helpers/perf-fixtures.ts`) and `vitest.config.ts`:

- **A separate Vitest project.** `vitest.config.ts` defines two projects: `unit` (every test file except `perf.test.ts`) and `perf`. `perf` has a later `groupOrder`, so it starts only after all unit tests have finished, and its files run one after another. Timings would otherwise compete with the other tests for CPU. Both run in `npm test` and in CI. To run only the timings: `npx vitest run --project perf` (about 90 s). `npm test -- perf` also selects it by file name.
- **Per-test fixtures.** Each test builds its own document in memory (45 lines of text and one link per page; signed and protected variants), not in `beforeAll`. Only the two letterhead templates are built once, in `beforeAll`.
- **Median of 3 runs.** Each case runs once without timing (a warm-up; on a 20-page version when the case is slow), then 3 timed runs with `performance.now()`. The **median** is checked against the budget, so one slow run does not fail the build, while a regression that moves every run does. Each case prints a `[perf]` line with the median, the maximum, the three runs and the budget. The kit has every 0.2.0 feature on: bands, logo, page numbers, image watermark, shrink, mirroring, two letterhead templates and a cover page.
- **Budgets** (in the test, and the design budget of [TRD §5.7](TRD.md#57-performance-budget-and-tests-f21) as the ceiling): 20 pages 1 s (design budget 2 s) and 200 pages 8 s (15 s) with every feature on; a signed 200-page PDF, incremental save, 15 s; unlock, stamp and protect of a 200-page protected PDF (AES-256 and RC4-128) 15 s; the overlap check on 200 pages (pdf.js text extraction and the band check) 5 s (the dialog's own limit is 10 s, `OVERLAP_BUDGET_MS`). Against the measured medians below, the test budgets are about 5 times for the overlap check, 13 times for 20 pages, 9 times for 200 pages and 3 times for the signed and protected cases (about 4 for RC4-128; these sit at the design budget), so CI noise does not fail them while a real regression (for example work that grows with pages × objects) does.
- **Measured** on a Windows developer machine with Node 22 on 2026-12-05 (median): 20 pages 78 ms; 200 pages 915 ms; signed 200 pages 4.8 s (`/XYZ`) and 4.6 s (`/Fit`); protected 200 pages 4.9 s (AES-256) and 3.4 s (RC4-128); overlap check on 200 pages 1.0 s.
- The time budget of the overlap check itself (10 s) is tested with an injected clock, not with real time (§3.2, Overlap).

### 3.5 Manual checklist additions (Obsidian)

Same set-up as §2.4. Use sample files only (D25 covers the owner's real files).

**Stamping (0.2.0)**

- [ ] S10 PDF with an open password → password step; a wrong password → inline error and retry; the right one → the branded copy opens with the same password.
- [ ] S11 "Keep password protection" off on a PDF without restrictions → the copy opens without a password.
- [ ] S12 PDF whose owner forbids changes → refusal message; nothing written.
- [ ] S13 Owner-only PDF with printing denied → no password asked; the protection toggle cannot be turned off; the copy keeps the restriction (viewer's document properties).
- [ ] S14 Signed PDF → warning, "Stamp anyway", overwrite disabled; open the copy in a viewer that checks signatures and record what it reports.
- [ ] S15 Export with Minimal margins → overlap warning; shrink on → the warning is gone; links and bookmarks still land on their headings.
- [ ] S16 Shrink on a document with a landscape (rotated) page → content scaled and centered on every page; stamp upright.
- [ ] S17 A 200-page PDF → progress "Checking pages for overlap… N of M" shows and Stamp stays disabled; the check ends within 10 s (`OVERLAP_BUDGET_MS`) or says "Checked N of M pages (time limit). Later pages were not checked."; **Skip check** ends it earlier with "Overlap check skipped after N of M pages."
- [ ] S18 A header slot with a very long title (for example 130 characters in `{title}`), or an A6 page with text in all three header slots → one warning "Header items overlap or run past the page edge on pages …" with the page numbers as links; a click shows that page in the preview; nothing is moved; Stamp still works. A footer slot gives "Footer items …".
- [ ] S19 The stamp dialog's **Output name** field uses the full width of its row. A long name scrolls inside the one-line field, and the complete file name (the name plus `.pdf`) is shown on a muted, wrapping line under it, updated as you type.
- [ ] S20 Owner-only PDF (restrictions, no open password) → the result notice reads "Stamped → … (restrictions kept)". A PDF with an open password → "(password-protected)". With protection turned off on a PDF without restrictions → no suffix.

**Watermark and pages**

- [ ] W1 Image watermark → centered, at the set width, rotation and opacity.
- [ ] W2 "Watermark on the first page" off → no watermark on page 1 only.
- [ ] W3 Watermark image file deleted → the dialog names it ("Watermark image: <path> (not in the vault on this device)") and **Stamp** stays off; nothing is written. Restore the file and press **Retry** → the stamp has the watermark. Delete it again, open the dialog again and press **Stamp without them** → the stamp goes on without a watermark, and the result notice says so (from 0.3.0, D40).
- [ ] O1 Mirroring on → on even pages the left and right texts, the logo and the side margins swap.

**Letterhead**

- [ ] L1 Pick a letterhead from the vault and from disk → each is copied into the kit's `assets/`; the editor shows size and page count.
- [ ] L2 First-page template and later-page template → page 1 and the other pages show the right design.
- [ ] L3 An A4 template on a Letter PDF → fits without distortion; Stretch fills the page.
- [ ] L4 A scanned PDF → "Under the content" is hidden by the scan; "Over the content" shows it.
- [ ] L5 Export the kit, import it into a second vault → same output.
- [ ] L6 A protected template that is already in the kit → inline error in the editor; Save disabled. Picking a protected template is covered by K8.

**Kit editor files**

- [ ] K6 Open a kit with a logo, letterhead and watermark image → each file row shows its description in full width, with the path field and buttons on the line below; the rows stay readable when the modal is narrow.
- [ ] K7 Pick a letterhead from disk, then press **Cancel** (or the close button) → no new file is left in the kit's `assets/` folder (the trash holds it, following Obsidian's **Deleted files** setting). Repeat with a letterhead that was already in `assets/` before the editor opened → that file stays. Pick two files in a row and **Save** → only the second stays.
- [ ] K8 Pick a password-protected PDF as the letterhead, from the vault or from disk → it disappears from `assets/` at once, the field is empty and a notice gives the reason ("This file cannot be used: it is password-protected. Save an unprotected copy of the letterhead first."); a file that was already in the kit and is protected is not removed. Save is disabled while a file is being copied.

**Cover**

- [ ] V1 Cover on → page 1 shows logo, title, subtitle and date; no header, footer or page number on it.
- [ ] V2 Footer numbering starts at 1 on the page after the cover; the viewer's page labels show "Cover, 1, 2, …".
- [ ] V3 Bookmarks and links still open the right pages.

**Preview**

- [ ] P3 The pager reaches every page; changing the kit keeps the current page.
- [ ] P4 A page number in an overlap warning shows that page in the preview.

**Performance, policy and real files**

- [ ] T1 A 20-page PDF stamps in < 2 s on a mid-range laptop, from the Stamp click to the result notice.
- [ ] N2 After S10 to S13, search `data.json`, the kit folders and the developer console for the typed password: no match.
- [ ] R1 The owner's real PDFs (D25) stamp with shrink on and off; problems are filed as tasks.

## 4. Release 0.3.0 additions (phones and tablets)

How 0.3.0 ([PRD §7](PRD.md#7-release-030-phones-and-tablets), design in [TRD §6](TRD.md#6-release-030-design-phones-and-tablets)) is verified. Everything in §2 and §3 still applies on desktop. The tasks are in [IMPLEMENTATION-PLAN §5](IMPLEMENTATION-PLAN.md#5-release-030).

### 4.1 Device matrix

| Device | Platform flags | Role |
| --- | --- | --- |
| iPhone | `isIosApp`, `isPhone` | Every "all" item; the iOS side of the limits |
| iPad | `isIosApp`, `isTablet` | Every "all" item |
| Android phone | `isAndroidApp`, `isPhone` | Every "all" item; the Android memory numbers |
| Android tablet | `isAndroidApp`, `isTablet` | Every "all" item |

- For each device, record the model, the OS version, the RAM, the Obsidian version and how the vault syncs.
- The weakest device is the one with the least RAM; the limits come from it (TRD §6.2).
- A device type that is not available is tested on a simulator or an emulator for the screen items only, and marked so. It then does not count as tested in the README.

Set-up: the test vault of §2.4 on a computer, with the release candidate installed and the plugin folder synced to every device (Obsidian Sync with community plugins on, or any sync of `.obsidian`). The fixtures and Sample Kit are those of TRD §6.2; they are not committed.

### 4.2 Automated tests (additions)

| Layer | Covers | Command |
| --- | --- | --- |
| Unit (core) | Device limits: the boundaries, the messages and the checks threshold (`test/mobile-limits.test.ts`) | `npm test -- mobile-limits` |
| Unit (Obsidian layer, `Platform` mocked) | The size refusal before reading, the page refusal before the password step, the checks-skipped and no-pdf.js paths, the watcher on a phone, the pause switch (`test/mobile-pause.test.ts` and the dialog tests) | `npm test` |
| Unit (kit files, every platform) | Each reason of TRD §6.10, from `prepareStamp` and from the stamp; nothing written in any of them; **Retry**; **Stamp without them** only off mobile; the quick stamp opens the dialog (`test/kit-files.test.ts` and the dialog tests) | `npm test -- kit-files` |
| Unit (synced settings and background) | No **Overwrite original** row on a phone; the two computer-only rows disabled; `onExternalSettingsChange` reloads; `hidden` stops the check and drops the preview, `visible` runs them again, a stamp in progress is untouched; no `Uint8Array` left in a closed dialog | `npm test` |
| Guard (Should) | No regex lookbehind in `main.js` (`scripts/check-mobile-syntax.mjs`, run by `npm run build`) | `npm run build` |

### 4.3 Device checklist

Each item says where it runs: **all** (every device of §4.1), **weakest** (the weakest device of each platform) or **one** (one device of each platform). One device takes about 30 minutes for the "all" items.

**Start and sync**

- [ ] M1 (all) Synced start. Before the update, the device's copy of the vault has the plugin folder with `isDesktopOnly: true`, and the plugin is not loaded. Install the release candidate on the computer, let the plugin folder sync, and restart Obsidian on the device: the plugin loads with no action on the device. Record whether the device asked anything.
- [ ] M2 (all) **Stamp a PDF from disk…** is not in the command palette. The kit editor has no **Import from disk…**, and kit and Rhino import offer no **Choose a file from disk…**.
- [ ] M3 (weakest) Start time: with the plugin, Obsidian starts within {P5} ms of its start without the plugin (the debug build of TRD §6.4, median of 3 starts each).

**Stamping**

- [ ] M4 (all) Stamp a 10 MB PDF from the vault with Sample Kit, from the file menu (long-press the PDF). The copy opens, the original is unchanged, and Obsidian does not reload.
- [ ] M5 (weakest) Record the measurements of TRD §6.2: paths A, B and C, 3 runs each; on Android, the peak memory of each step.
- [ ] M6 (one) A PDF just over {P1} MB → the size message with only **Close**; nothing is read or written.
- [ ] M7 (one) A protected PDF with {P2} + 1 pages → the page message, before the password step.
- [ ] M8 (weakest) A PDF at both limits ({P1} MB with {P2} pages) completes 3 runs of 3 on paths A, B and C.
- [ ] M9 (all) A protected PDF. The keyboard opens on the password field, and Go unlocks. A wrong password shows "Wrong password." and keeps the text for another try. The copy opens with the same password. Record whether the system offers to save the password. Then N2: on a computer, search the synced `data.json` and kit folders for the password: no match.
- [ ] M10 (one) A signed PDF → the signature warning and **Stamp anyway** (there is no **Overwrite original** row on a phone or tablet, D41); the copy starts with the signed bytes (as S14).
- [ ] M11 (all) Up to {P3} MB, the overlap check runs, then the preview, and the pager reaches the last page. Over {P3} MB, the checks-skipped note shows and **Stamp** is enabled at once. On a platform without pdf.js, the no-pdf.js note shows and the stamp works.
- [ ] M12 (one) Synced settings. On the computer, turn on **Offer to stamp new PDFs** and **Allow overwriting the original**. On the device:
  - a PDF that syncs in shows no notice, and **Stamp the latest PDF export…** opens it;
  - the stamp dialog has no **Overwrite original** row, and the stamp writes a new file;
  - both settings rows show the value, disabled, with their notes.

  Then change **Output name suffix** on the computer and, without restarting Obsidian on the device, stamp there: the copy has the new suffix. Afterwards `data.json` on the computer still has both settings on.
- [ ] M13 (one) During a stamp of a {P1} MB PDF, lock the screen for 30 s, then unlock. Record what happened: finished, finished after the unlock, or Obsidian reloaded. Expected: the original is unchanged, and there is a complete stamped copy or none. Record the size of any partial file.
- [ ] M14 (one) Same output. Stamp one PDF with one kit (no `{date}`, cover off) on the device and on a computer. The two copies look the same page by page. Record whether their SHA-256 hashes are equal.

**Screens**

- [ ] M15 (each phone) The kit editor: every section can be reached by scrolling, and a field stays visible above the keyboard while you type. A color field takes a hex value; a number field takes a negative angle and a decimal.
- [ ] M16 (all) The stamp dialog in portrait and in landscape, and rotated while it is open: every row is visible, every button can be tapped, and the output name field can be edited.

**Kit files, background, repeated stamps and sync**

- [ ] M17 (one) A kit file that has not synced. Make the kit's watermark image or letterhead unavailable on the device: turn off the sync of images or PDFs for the device during this check, or add a new image to the kit on the computer and stamp on the device before it arrives. Record which way was used and what the device's vault showed (no file, or an empty file). The dialog names the file and the reason, **Stamp** stays off, there is no **Stamp without them**, and nothing is written. Let the file sync and press **Retry**: the stamp has it. In a second run, **Cancel** closes the dialog with nothing written.
- [ ] M18 (one) Background for 30 s.
  - During the overlap check of a protected {P3} MB PDF, switch to another app for 30 s and come back. The check and the preview run again, the password is not asked again, and **Stamp** works.
  - Press **Stamp** on a {P1} MB PDF, switch to another app at once for 30 s, and come back. Record what happened (finished in the background, finished after the return, or Obsidian reloaded) and what is left (a complete copy, no copy, or a partial file and its size). The original is unchanged in every case.
  - Record whether `visibilitychange` fired both ways (the debug build of TRD §6.4 logs it).
- [ ] M19 (weakest) Repeated stamps. Without restarting Obsidian, stamp the same {P1} MB PDF twice in a row, with the overlap check and the preview (path C): the second stamp completes like the first. Go on to 5 stamps in all. On Android, record the PSS 30 s after each stamp: the fifth is at most {P1} MB above the first [inferred threshold]. On iOS, record pass or fail.
- [ ] M20 (weakest) Sync busy. On the computer, add about 200 MB of files to the vault, for example 50 PDFs of 4 MB. As soon as the device starts to download them, stamp a PDF at both limits ({P1} MB with {P2} pages) on path C. The stamp completes, and no notice shows for the PDFs that arrive. Record how long it took, compared with M5. Once sync is done, the computer has the stamped copy and no conflict file.

### 4.4 Version skew (two devices, two versions, one vault)

Plugin folder sync is off for these checks, so that each device keeps its own version.

- [ ] U2 A computer on 0.2.1 and a phone on 0.3.0. A kit created and edited on the phone opens, edits and stamps on the computer, and the other way round. No kit file changes without Save, and `data.json` keeps its keys on both devices.
- [ ] U3 A kit with `brand-kit-schema: 3`, written by hand on the computer, opens read-only on the phone with the newer-version warning and still stamps. **Duplicate** and **Export** copy it as written (ADR-0009).
- [ ] U1 (§2.4) is also run with the release candidate on one phone.

## 5. Done when

- [x] Unit, integration and guard commands exist and pass in CI.
- [ ] Manual checklist completed on Windows and macOS (phones and tablets: §4).
- [x] Header `Status` is set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [ ] 0.2.0: the canary, encryption and performance tests exist and pass in CI.
- [ ] 0.2.0: the manual additions of §3.5 are completed on Windows and macOS.
- [ ] 0.3.0: the automated additions of §4.2 exist and pass in CI.
- [ ] 0.3.0: the device checks of §4.3 and the skew checks of §4.4 pass on the device matrix of §4.1.
