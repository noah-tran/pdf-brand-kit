Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-05

# Research findings — Brand Kit

2026-12-04 update: the owner dropped Vietnamese support from the plugin; Q2 findings remain as research for a possible later custom-font feature.

2026-12-04 live test (Obsidian 1.15.1, Windows, isolated test vault): desktop items previously marked UNVERIFIED for the built-in export are now verified (mobile is still untested) — see [Live test results](#live-test-results-obsidian-1151).

Answers to the 12 research questions for this project. Each answer gives sources. **UNVERIFIED** marks anything we could not confirm; nothing here is a guess presented as fact. "Tested" means we ran it ourselves, either in a throwaway stamping prototype or in a throwaway script during research.

Data was collected on 2026-12-04. Download counts and versions change; re-check before quoting them elsewhere.

## Summary

| # | Question | Short answer |
| --- | --- | --- |
| 1 | Stamping library | `pdf-lib` (MIT) works but is unmaintained since 2021. Use the maintained MIT fork `@cantoo/pdf-lib`. `mupdf` is AGPL (excluded). `pdfkit` cannot edit existing PDFs. |
| 2 | Vietnamese text | Works (tested) with an embedded static TTF and NFC normalization. Subsetting worked for Be Vietnam Pro; pdf-lib has open subsetting bugs for other fonts. |
| 3 | Getting a PDF from a note | No public export API. Built-in command id `workspace:export-pdf` is not officially documented. Export plugins use Electron `printToPDF` and are desktop-only. |
| 4 | Preview | Public `loadPdfJs()` in `obsidian.d.ts` returns Obsidian's bundled pdf.js. No need to bundle pdfjs-dist. |
| 5 | Kit config format | Recommend a Markdown note with **flat** YAML frontmatter, plus an integer schema version. |
| 6 | Rhino theme format | JSON `PdfTheme` objects stored in `.obsidian/rhino-pdf-themes.json`; plugin is **GPL-3.0**. Import by reading the format only. |
| 7 | Mobile | Stamping existing PDFs can run on mobile (pure JS + public binary vault APIs). The export step cannot, because exporters are desktop-only. Memory limits UNVERIFIED. |
| 8 | Name and id | `PDF Brand Kit` / `pdf-brand-kit` (recommended), `Brand Kit` / `brand-kit`, `PDF Stamp Kit` / `pdf-stamp-kit`. All free. `letterhead` is taken. |
| 9 | Can the id change? | No official statement. The id is the install folder and settings key; treat it as permanent. |
| 10 | Two-step chain | Stamping keeps bookmarks, links and metadata (tested). Header collisions are possible. Running another plugin's command needs an internal API; avoid it. |
| 11 | Dossier (merge PDFs) | No plugin merges existing PDFs with cover, TOC and continuous numbering. `pdf-lib` `copyPages` drops bookmarks; we would write our own outline merge. |
| 12 | Licenses | See the license table in Q12. Rhino PDF Export, Advanced PDF Export: GPL-3.0. Letterhead: AGPL-3.0. Others MIT or 0BSD. |

---

## Q1. Library to stamp header, footer, logo, watermark

Bundle sizes measured with esbuild `--minify --platform=browser` and `gzip -9` (tested).

| Library | Edits existing PDFs | Size (min / gzip) | Maintenance (2026-12-04) | License | Runs without Node APIs |
| --- | --- | --- | --- | --- | --- |
| `pdf-lib` 1.17.1 | Yes | 432 KB / 179 KB; with `@pdf-lib/fontkit` 1.37 MB / 548 KB | Last release 2021-11-06; 321 open issues. Effectively unmaintained. | MIT | Yes |
| `@cantoo/pdf-lib` 2.11.1 (fork) | Yes; adds encryption and decryption | with fontkit 1.58 MB / 636 KB | Active: 2.11.1 released 2026-09-15; 41 open issues | MIT | Yes (Capacitor UNVERIFIED) |
| `@libpdf/core` 0.5.3 | Yes; merge, split, forms, subsetting, encryption | 1.02 MB / 265 KB | Very active; README says "Beta Software" | MIT (bundled `fontbox` part Apache-2.0) | README claims browsers; Capacitor UNVERIFIED. No outline API found in its typings. |
| `pdfkit` 0.21.0 | **No**, creates new PDFs only | not measured | Active | MIT | Yes, but not useful |
| `mupdf` 1.28.6 (WASM) | Yes | WASM 10.4 MB / 4.7 MB gzip | Active | **AGPL-3.0-or-later** — excluded | Yes |
| `pdfjs-dist` | Render and parse only | 37.6 MB unpacked | Very active | Apache-2.0 | Yes |
| `@neslinesli93/qpdf-wasm` 0.3.1 | Structural only (merge, overlay whole pages, encrypt); no text drawing | WASM 1.33 MB / 443 KB gzip | Active | ISC (upstream qpdf Apache-2.0) | Yes |

**Recommendation.** `@cantoo/pdf-lib` + `@pdf-lib/fontkit`. Same API as `pdf-lib` (the prototype code ports with an import change), active maintenance, MIT, and it can open encrypted PDFs. Keep `@libpdf/core` as the fallback to re-evaluate when it leaves beta. Bundle size (~640 KB gzip) is acceptable for a plugin but is the largest part of it.

The prototype used upstream `pdf-lib` 1.17.1. The product code was then written and tested against `@cantoo/pdf-lib`; see [IMPLEMENTATION-PLAN.md](../IMPLEMENTATION-PLAN.md).

Sources: <https://www.npmjs.com/package/pdf-lib>, <https://github.com/Hopding/pdf-lib>, <https://www.npmjs.com/package/@cantoo/pdf-lib>, <https://github.com/cantoo-scribe/pdf-lib>, <https://www.npmjs.com/package/@libpdf/core>, <https://github.com/LibPDF-js/core>, <https://www.npmjs.com/package/pdfkit>, <https://www.npmjs.com/package/mupdf>, <https://github.com/ArtifexSoftware/mupdf.js>, <https://www.npmjs.com/package/pdfjs-dist>, <https://www.npmjs.com/package/@neslinesli93/qpdf-wasm>, <https://github.com/qpdf/qpdf>.

## Q2. Unicode and Vietnamese text

**Proven by a throwaway prototype (2026-12-04):** stamping a 3-page Chromium-exported PDF with a header, footer and watermark in Vietnamese (text with stacked diacritics) rendered correctly and extracted back as text, with both full embedding of Be Vietnam Pro (output 160 KB) and subsetting (output 58 KB). Page count, 4 outline items, 4 internal links and the Info fields (Title, Producer, Creator, CreationDate, ModDate) were unchanged. The prototype is not kept in the repository.

Findings:

- **Embedding.** `doc.registerFontkit(fontkit)` then `doc.embedFont(ttfBytes, { subset })`. Standard 14 fonts (Helvetica etc.) use WinAnsi encoding and cannot draw Vietnamese; an embedded font is mandatory.
- **NFC normalization is required.** Decomposed text (base letter + combining marks) renders with misplaced marks because pdf-lib does no GPOS mark positioning (tested). Vietnamese is fully representable in precomposed NFC form, so `text.normalize('NFC')` solves it. Property values can arrive decomposed (for example file names from macOS), so normalize every stamped string. The prototype passed an NFD property on purpose.
- **Subsetting.** Worked for Be Vietnam Pro (output 58 KB vs 160 KB). Open upstream issues report subsetting failures with other fonts and scripts: #1232 (missing CJK glyphs), #1396 (crash on a dash), #1169, #1010 (Thai spacing). Product rule: subset by default, fall back to full embedding on error, and test each bundled font. The replacement package `pdf-fontkit` is reported to fix #1232 (UNVERIFIED by us).
- **Scripts that need shaping** (Thai, Arabic, Indic) remain unreliable with pdf-lib. Out of scope for v1; document it.
- **Missing glyphs.** Check the font's cmap for every code point before drawing and warn instead of silently printing nothing.
- **Bundled font.** All three candidates are SIL OFL 1.1 with no Reserved Font Name and cover Vietnamese:

  | Font | Size (static Regular TTF unless noted) | Note |
  | --- | --- | --- |
  | Be Vietnam Pro | 133 KB | Designed for Vietnamese. Used by the prototype. |
  | Inter | 877 KB (variable TTF) | Static instances are smaller; variable-font embedding in fontkit UNVERIFIED. |
  | Noto Sans | 2.05 MB (variable TTF) | Too large to bundle. |

  OFL 1.1 allows bundling inside MIT or GPL software if the OFL text and copyright notice ship with the font and the font is not sold on its own. Subsetting at embed time creates the PDF's embedded copy, not a redistributed modified font.

- **WOFF/WOFF2 input** to fontkit: UNVERIFIED. Kits should take TTF or OTF.

Sources: <https://github.com/Hopding/pdf-lib/issues/1232>, <https://github.com/Hopding/pdf-lib/issues/1396>, <https://github.com/Hopding/pdf-lib/issues/1169>, <https://github.com/Hopding/pdf-lib/issues/1010>, <https://github.com/Hopding/fontkit/pull/5>, <https://www.npmjs.com/package/pdf-fontkit>, <https://github.com/google/fonts/tree/main/ofl/bevietnampro>, <https://openfontlicense.org/>.

## Q3. Getting a PDF from a note

- **No public export API.** `obsidian.d.ts` has no export-to-PDF or print function (searched the full file).
- **Built-in command id.** `workspace:export-pdf` appears in community usage (for example through an Advanced URI link) but is not in official docs. Treat as UNVERIFIED.
- **Built-in export behaviour** (options, margins, save dialog, outline, mobile availability): UNVERIFIED. The official help page could not be retrieved. Needs a manual test in the app; added to [TESTING-GUIDE.md](../TESTING-GUIDE.md).
- **Better Export PDF** (MIT): renders the note in an Electron webview, calls `webContents.printToPDF` with `displayHeaderFooter` and header/footer templates (default footer `pageNumber / totalPages`), then post-processes with `pdf-lib` to add page numbers, anchors and an outline. Uses a native save dialog. `isDesktopOnly: true`.
- **Advanced PDF Export** (GPL-3.0): README says desktop only because it uses Electron's print pipeline; native save dialog; header, footer, page-number placeholders, optional outline. Exact API (`printToPDF`) UNVERIFIED.
- **Batch PDF Export** (0BSD): one PDF per note or one combined PDF with title page, linked TOC and folder bookmarks; desktop only. Rendering mechanism UNVERIFIED.
- **Multi Note PDF Printer** (MIT): not inspected. UNVERIFIED.
- **Mobile.** Several community plugins claim PDF export on mobile (for example Mobile PDF Exporter); not inspected. Whether the built-in export exists on mobile: UNVERIFIED.

**Implication.** Brand Kit cannot produce the PDF itself without a renderer (out of scope). It stamps a PDF that already exists. See Q10 for how to connect the two steps.

Sources: <https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts>, <https://forum.obsidian.md/t/run-command-palette-commands-from-cli/82587>, <https://github.com/l1xnan/obsidian-better-export-pdf>, <https://github.com/ShrekBytes/advanced-pdf-export>, <https://github.com/dryd33n/obsidian-batch-pdf-export>, <https://community.obsidian.md/plugins/batch-pdf-export>, <https://community.obsidian.md/plugins/mobile-pdf-exporter>.

## Q4. Preview with Obsidian's pdf.js

- `obsidian.d.ts` declares a **public** function: `export function loadPdfJs(): Promise<any>;` ("Load PDF.js and return a promise to the global pdfjsLib object", marked `@public`).
- The return type is `any`. Add `pdfjs-dist` as a **dev-only** dependency for types; do not bundle it.
- The pdf.js version is whatever Obsidian ships; whether it is pinned or documented: UNVERIFIED. Code against the stable `getDocument` / `getPage` / `render` subset only.
- Preview plan for F10: stamp page 1 in memory (`PDFDocument.create` + `copyPages` of the first page, or stamp a one-page sample), render it with `loadPdfJs()` into a canvas in the export dialog.
- We found no written ban on internal APIs, but the plugin guidelines warn that undocumented globals may change. Using only `@public` APIs avoids the question.

Sources: <https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts>, <https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines>.

## Q5. Kit config format

Facts:

- Obsidian opens `.md`, `.base`, `.canvas`, images, audio, video and `.pdf` natively. `.json` is not opened natively; it is visible in the file explorer only when "Detect all file extensions" is on. Whether that setting is off by default: UNVERIFIED.
- The Properties UI does **not** support nested properties ("Nested properties" is listed under "Not supported"). Supported types: Text, List, Number, Checkbox, Date, Date & time, Tags.
- Sync and merge behaviour of either format: UNVERIFIED (not documented).

| | `kit.md` with YAML frontmatter | `kit.json` |
| --- | --- | --- |
| Visible and editable in Obsidian | Yes | Hidden unless a setting is on; no native editor |
| Properties UI | Yes, if keys are flat | No |
| Room for brand notes and content-block index | Note body | Separate file |
| Validation tooling | Plugin validates | `$schema` in external editors |

**Recommendation.** One `kit.md` per kit folder, with **flat** frontmatter keys (`header-left`, `footer-right`, `watermark-text`, …) so every field is editable in the Properties UI, and the note body free for brand guidance. The plugin's form (F3) is still the main editor. The first key is `brand-kit-schema: 1`, an integer. On load the plugin runs ordered migration functions (1 → 2 → …) and writes back only when the user saves. Unknown keys are kept, not dropped. JSON is used only for the single-file export (F8), where a `$schema`-style version field is also present. This is our judgement, not a documented Obsidian convention.

Sources: <https://obsidian.md/help/file-formats>, <https://obsidian.md/help/properties>, <https://forum.obsidian.md/t/how-to-hide-some-files-for-example-by-extension-or-filename/45250>.

## Q6. Rhino PDF Export theme format and license

- Repo: `degun-osint/obsidian-rhino-pdf-export`, plugin id `rhino-pdf-export`, 5,264 downloads.
- **License: GPL-3.0** (LICENSE file present, plus `THIRD_PARTY_NOTICES.md`). No code may be copied. Reading a data format the user owns is not copying code; F9 stays possible.
- Themes are stored in the vault at `.obsidian/rhino-pdf-themes.json`. Users can import and export themes as JSON files from Rhino's settings.
- `PdfTheme` fields, described from the README and type definitions (no sample theme file exists in the repo):
  - Identity: `id`, `name`, `builtin`.
  - Colors: `primaryColor`, `accentColor`.
  - Logo: `logoPath` (vault-relative); header logo `showHeaderLogo`, `headerLogoHeight` (CSS length such as `12mm`).
  - Header and footer: `headerText`, `footerText`, `showPagination`, `paginationFormat` (for example `{page} / {pages}`). Header shows from page 2.
  - Cover and TOC: `showCover`, `showToc`, `tocTitle`, `subtitle`, `coverInfoFields`.
  - Typography: `bodyFont`, `codeFont`, `bodyFontSize`, `customFonts[]` (`family`, `path`, `weight`, `style`).
  - Page: `pageSize`, `orientation`, `margins { top, right, bottom, left }`.
  - Watermark: `watermarkText`, `watermarkColor`, `watermarkOpacity` (0–1), `watermarkFontSize`, `watermarkRotation` (degrees).
  - Other: `urlDisplay`, `numberHeadings`, `showLegal`, `legalTitle`, `legalText`, `pageBreakBeforeH1..H3`, `includeMetadata`, `classificationText`, `classificationColor`.
  - Placeholders: `{title}`, `{filename}`, `{author}`, `{date}`, `{time}`, `{fm.KEY}`.
  - Per-note override: frontmatter key `rhino-pdf:` overrides any field except `id`, `name`, `builtin`.
  - No schema version field.
- **Mapping for F9.** Colors, logo, header/footer text, pagination format, watermark and margins map directly. Placeholders map `{fm.KEY}` → `{prop:KEY}`, `{filename}` → `{file}`. Cover, TOC, legal and typography-for-body fields have no counterpart (Brand Kit does not render content) and are reported as "not imported".

Sources: <https://github.com/degun-osint/obsidian-rhino-pdf-export> (README, `src/types.ts`, LICENSE).

## Q7. Mobile

- Node and Electron APIs are unavailable on mobile and can crash a plugin; plugins that use them must set `isDesktopOnly: true`.
- Public binary I/O exists on all platforms: `Vault.readBinary`, `Vault.createBinary`, `Vault.modifyBinary`, `DataAdapter.readBinary` / `writeBinary`. `Platform.isMobile` etc. are public.
- The stamping core is pure JS (pdf-lib has no Node dependency), so **stamping a PDF already in the vault can run on mobile**. Set `isDesktopOnly: false` and keep any desktop-only convenience (such as "stamp a PDF from outside the vault") behind `Platform.isDesktopApp`.
- The export step (Q3) is desktop-only for the plugins we checked, so the two-step chain is desktop-only.
- Regex lookbehind needs iOS 16.4+; avoid it.
- Memory limits for large PDFs on mobile: UNVERIFIED. pdf-lib holds the whole document in memory; plan a size warning and a manual test with a 50 MB PDF.
- WASM on mobile: UNVERIFIED, and not needed with the recommended library.

Sources: <https://docs.obsidian.md/Plugins/Getting+started/Mobile+development>, <https://docs.obsidian.md/Reference/Manifest>, <https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts>.

## Q8. Name and id

Rules (Manifest reference and submission requirements): id is lowercase letters and hyphens, cannot contain `obsidian`, cannot end with `plugin`; name is Basic Latin, cannot contain "Obsidian" (or "Obsi-" variants) or "Plugin", cannot be a core plugin name; description ≤ 250 characters ending with a period.

Checked against `community-plugins.json` (11,194 entries) and `community-plugins-removed.json`, case-insensitive, on 2026-12-04:

| Option | id free | name free | Near names | Assessment |
| --- | --- | --- | --- | --- |
| **PDF Brand Kit** / `pdf-brand-kit` | yes | yes | none | Recommended. Clear, searchable, matches the repo. Tied to PDF, which matches v1. |
| Brand Kit / `brand-kit` | yes | yes | `brand-icons`, `brand-widget` | Room to grow beyond PDF; more generic. |
| PDF Stamp Kit / `pdf-stamp-kit` | yes | yes | `place-stamp`, `pdfmark` | Free, but "stamp" undersells the kit. |
| ~~Letterhead~~ / `letterhead` | **taken** | **taken** | — | Existing plugin, AGPL-3.0, overlapping purpose. Do not use. |

Also free: `brandkit`, `stamp-kit`, `pdf-stamp`, `pdf-letterhead`, `brand-stamp`, `letterkit`.

**Prior art found during this check**: `letterhead` (AGPL-3.0, 1,779 downloads, overlapping purpose), `pdf-page-numbers` (MIT, adds page numbers to exported PDFs), `pdf-digital-signature` (MIT, stamps a footer and signs using pdf-lib). `letterhead` was reviewed for decision D8 in the PRD. We cannot read its code for reuse (AGPL).

Sources: <https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins.json>, <https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/community-plugins-removed.json>, <https://docs.obsidian.md/Reference/Manifest>, <https://github.com/obsidianmd/obsidian-developer-docs/blob/main/en/Community%20directory/Submission%20requirements%20for%20plugins.md>, <https://github.com/johannes-kaindl/obsidian-letterhead>.

## Q9. Can the plugin id change after release?

- No official document says. The Manifest reference and the `obsidian-releases` README are silent on renaming ids.
- Forum threads assume the id must stay the same when renaming a plugin, and show id ownership disputes with no staff answer.
- The id is the plugin's install folder (`.obsidian/plugins/<id>/`) and holds `data.json`. A changed id would look like a different plugin to existing users, who would lose their settings. (Folder behaviour is from community comments, not official docs.)
- **Conclusion:** treat the id as permanent. Whether staff would change one on request: UNVERIFIED.

Sources: <https://docs.obsidian.md/Reference/Manifest>, <https://raw.githubusercontent.com/obsidianmd/obsidian-releases/master/README.md>, <https://forum.obsidian.md/t/renaming-a-plugin-that-is-already-in-community-plugins/20087>, <https://forum.obsidian.md/t/plugin-id-conflict-infobox-was-registered-by-another-user-after-my-submission/114270>.

## Q10. Two-step chain with export plugins

**What their PDFs contain.**

| Exporter | Margins | Own header/footer | Outline (bookmarks) | Internal links |
| --- | --- | --- | --- | --- |
| Built-in export | User option (values UNVERIFIED) | UNVERIFIED | UNVERIFIED | UNVERIFIED |
| Better Export PDF | User option | Yes by default: title in header, `n / total` in footer | Yes, from headings | Yes (anchors) |
| Batch PDF Export | UNVERIFIED | UNVERIFIED | Yes (folder bookmarks) | Yes (linked TOC) |

**Does stamping keep bookmarks, links and metadata?** Yes (tested). On a Chromium-printed PDF with 4 outline items and 4 internal links, after stamping: outline 4 → 4, links 4 → 4, Title, Producer, Creator, CreationDate and ModDate unchanged, with `PDFDocument.load(bytes, { updateMetadata: false })`. Without that flag pdf-lib rewrites Producer and ModDate. The library research also tested an XMP stream: preserved. Encrypted inputs fail to load in upstream pdf-lib (issue #1326); the fork can decrypt.

**Does the stamp collide with content?** It can. The stamp draws in fixed bands measured from the page edge. If the exporter's margin is smaller than the band, or the exporter already prints its own header/footer (Better Export PDF does by default), text overlaps. Mitigations, in order: (1) a "stamp-ready" note in the README telling users to turn off the exporter's header/footer and keep ≥ 20 mm margins (margin advice superseded on 2026-12-04: the default bands are now 4 mm / 5 mm and fit the built-in export, see [Live test results](#live-test-results-obsidian-1151); the header/footer advice stands); (2) a pre-flight check that extracts text positions with pdf.js on the first pages and warns when content intrudes into the bands; (3) optional "shrink page content" (scale the existing page content into a smaller box) as a later feature.

**Can we run their command and continue automatically?** Not with public API. `app.commands.executeCommandById` is not in `obsidian.d.ts`; community typings list it as internal, and forum answers say it may change without notice. The exporters also save through native dialogs, so the output may land outside the vault, where the vault `create` event does not fire.

**Recommended chain (no internal API):**

1. The user exports as usual.
2. If the PDF lands in the vault, Brand Kit offers to stamp it: a vault `create` listener on `.pdf` files shows a notice "Stamp with <kit>?" (opt-in setting, off by default), and a file-menu entry "Stamp with brand kit" works at any time.
3. Desktop only: a command "Stamp a PDF from disk…" opens a file picker, so PDFs saved outside the vault work too.
4. Optional, behind a setting marked "experimental, uses an internal API": run the built-in export command, then stamp. Isolate in one module. Needs a decision (see [Needs decision](#needs-decision)).

Sources: <https://github.com/l1xnan/obsidian-better-export-pdf>, <https://forum.obsidian.md/t/is-using-app-commands-executecommandbyid-officially-supported/77454>, <https://fevol.github.io/obsidian-typings/api/namespaces/internals/interfaces/commands>, <https://github.com/Hopding/pdf-lib/issues/1326>, prototype results (see [Q2](#q2-unicode-and-vietnamese-text)).

## Q11. Dossier: merging several PDFs

- **No existing plugin** merges several existing PDFs into one with a cover, a TOC and continuous page numbers (searched `community-plugins.json` by keyword; plugins outside the keyword filter UNVERIFIED). Closest: `scan-stitch` (joins scanned pages), `papermark` (images to PDF with bookmarks), `batch-pdf-export` (merges **notes**, not PDFs).
- **pdf-lib `copyPages`** keeps page content and internal link annotations (tested in a 2-page case, links remapped to the new page refs) but does **not** copy the outline, Info or XMP (tested; upstream issues #218 and #1017, open). A link to a page that is not copied would dangle (not tested).
- **Workaround:** build the merged outline ourselves with low-level objects, remapping each `Dest` through an old-page → new-page map. Proven in a throwaway script during research; would be our own code (~150 lines).
- **qpdf** (Apache-2.0, WASM build available) documents outline handling when merging with `--pages`: UNVERIFIED by us. `mupdf` can, but is AGPL.
- Continuous page numbers come for free: stamp after merging, using the merged page count.

**Conclusion:** the dossier is feasible with the recommended library plus a custom outline merge. It stays out of v1 by project decision.

Sources: <https://github.com/Hopding/pdf-lib/issues/218>, <https://github.com/Hopding/pdf-lib/issues/1017>, <https://github.com/Hopding/pdf-lib/issues/1205>, <https://github.com/codingjinxx/scan-stitch>, <https://github.com/laginae/papermark>, <https://github.com/dryd33n/obsidian-batch-pdf-export>.

## Q12. Licenses

Read from each repository's LICENSE file on 2026-12-04. Downloads from `community-plugin-stats.json` (snapshot date not stated in the file).

| Plugin | id | License | Downloads |
| --- | --- | --- | --- |
| Better Export PDF | `better-export-pdf` | MIT | 398,134 |
| Batch PDF Export | `batch-pdf-export` | 0BSD | 1,716 |
| Advanced PDF Export | `advanced-pdf-export` | GPL-3.0 | 30,553 |
| Multi-Note PDF Printer | `multi-note-pdf-printer` | MIT | 79 |
| Rhino PDF Export | `rhino-pdf-export` | **GPL-3.0** | 5,264 |
| Report Exporter (PDF Report Exporter) | `pdf-report-exporter` | MIT | 252 |
| Print Studio | `print-studio` | MIT | 3,853 |
| Letterhead | `letterhead` | **AGPL-3.0** | 1,779 |

Project rule, confirmed: no code from Advanced PDF Export, Rhino PDF Export or Letterhead. Reading the file formats they write is allowed.

Update 2026-12-05: the owner decided that this project is licensed GPL-3.0-or-later (PRD D7, [ADR-0004](../decisions/0004-license-gpl-3-or-later.md)). That makes GPL-3.0 code legally compatible, but the working rule above stays: no code has been copied from these plugins, and copying any needs the owner's approval and a record in `THIRD-PARTY-NOTICES.md` (AGENTS.md rule 5). Letterhead (AGPL-3.0) and plugins without a license stay excluded.

---

## Live test results (Obsidian 1.15.1)

Run on 2026-12-04 in an isolated Obsidian 1.15.1 desktop instance (Windows) with a throwaway vault, driving the app through the Chromium debugging protocol. Internal APIs were used only by the test harness, never by the plugin.

**Built-in export (closes open items in Q3 and Q10)**

- The command id `workspace:export-pdf` exists and opens the "Export to PDF" dialog.
- Dialog options: "Include file name as title", page size (A3, A4, A5, Legal, Letter, Tabloid), landscape, margin (Default, Minimal, None), downscale percent.
- It then opens a **native save dialog** (default name `<note>.pdf`), so the output can land outside the vault. When saved inside the vault, the vault `create` event fires and the plugin's offer notice appears.
- Output with margin = Default on Letter: text starts about **10 mm** from the top edge and ends about **12 mm** from the bottom edge; left margin about 18 mm.
- **No outline (bookmarks)** and **no internal link annotations**, even though the note had headings and a heading link.
- Info: Title = note name, Creator "Chromium", Producer "Skia/PDF".
- Consequence: a header band 10 mm from the top collides with built-in exports. The default kit bands were moved closer to the page edge so the default kit fits (see TRD kit defaults), and the quick "Stamp" action now runs the overlap check.

**Plugin smoke test**

- Plugin loads; all 11 commands are registered.
- Stamp dialog on a PDF with a same-name note: kit preselected from the `brand` property, "1 override" shown, first-page preview rendered through `loadPdfJs()`, unsupported-character warning shown.
- Stamp writes `<name> (branded).pdf`; page count, outline and link annotations equal to the input; `{prop:client}` with "Zürich" renders; original untouched.
- New-PDF notice after a built-in export → Stamp → output written.

Still not tested live: mobile, Better Export PDF and Batch PDF Export outputs, kit editor form, kit export/import, Rhino import, content blocks.

**Letterhead plugin (decision D8)**

From its README: it generates business letters (DIN 5008 and a modern layout) from a note's frontmatter and renders its own PDF; the sender profile lives in plugin settings. It does not stamp existing PDFs, has no reusable kit files, and lists no header/footer, page-number or watermark feature. It is a letter writer, not a brand layer, so the overlap with this plugin is small: both put a logo on a document. License AGPL-3.0-or-later; no code may be reused. Source: <https://github.com/johannes-kaindl/obsidian-letterhead>.

**Rhino watermark rotation**

Its README does not state the sign convention of `watermarkRotation`. Still UNVERIFIED; the importer maps the value as-is.

## Needs decision

Collected in the PRD as well. Items here are research-driven.

1. **Plugin name and id.** Recommended `PDF Brand Kit` / `pdf-brand-kit`. The id is permanent (Q9).
2. **Library:** `@cantoo/pdf-lib` (recommended) vs upstream `pdf-lib` vs `@libpdf/core` (beta).
3. **Kit file format:** flat-frontmatter `kit.md` (recommended) vs `kit.json`.
4. **Single-file export format (F8):** JSON with base64 assets (recommended, no new dependency) vs a ZIP container (needs `fflate`, MIT).
5. **Automatic export-then-stamp (F6):** allow an opt-in, isolated use of the internal command API, or stay with the public-API chain only (recommended for v1).
6. **Bundled font:** Be Vietnam Pro (recommended, 133 KB per weight) vs Inter static instances.
7. **License:** MIT was drafted in `LICENSE`. Decided by the owner on 2026-12-05: GPL-3.0-or-later (ADR-0004).
8. **Positioning vs the existing `letterhead` plugin.** Reviewed: it is a letter generator, not a brand layer; little overlap (see live test results). Owner to confirm.
