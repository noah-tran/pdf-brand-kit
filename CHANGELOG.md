# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-10

### Added

- Phones and tablets: stamp a PDF that is already in the vault on iPhone, iPad and Android ([ADR-0011](docs/decisions/0011-mobile-support-from-0-3-0.md)); the manifest no longer says desktop only. PDFs over 10 MB or 200 pages are refused there with a message, and above 5 MB the preview and the overlap check are skipped with a note. <!-- device numbers: set without device measurement for 0.3.0; revisit after task 12.1 --> Files from outside the vault (**Stamp a PDF from disk…** and the pickers that read from disk) stay computer only. See the README section "Phones and tablets".
- On phones and tablets, the overlap check and the preview stop when Obsidian goes to the background, and run again on return.
- For developers: a pause switch (`MOBILE_STAMPING_ENABLED` in `src/obsidian/mobile.ts`) lets a patch release pause stamping on phones and tablets without touching computers.
- For developers: `npm run build` now also runs `npm run check:mobile-syntax` (`scripts/check-mobile-syntax.mjs`), which fails the build when `main.js` contains a regex lookbehind, because older iOS versions cannot parse one and the whole plugin would not load.

### Changed

- A kit file that is missing or cannot be used (the logo, the watermark image or a letterhead) now stops the stamp on every platform, and the dialog names it and the reason, with **Retry** and **Edit kit…**. Before, a missing or empty logo, and a watermark image or letterhead that could not be used, were left out and the stamp went ahead (mostly with a warning), and a logo that could not be read as an image made the whole stamp fail. On a computer, **Stamp without them** leaves such files out and stamps, and the result notice lists them (an empty logo or watermark image is left out without a note).
- On phones and tablets, the "Large PDF" question above 50 MB is replaced by the limits above.
- The limits of 10 MB, 200 pages and 5 MB were set without measurement on real devices; measured values replace them in a later patch ([ADR-0011](docs/decisions/0011-mobile-support-from-0-3-0.md), note of 2026-12-10).
- **Offer to stamp new PDFs** and **Allow overwriting the original** have no effect on phones and tablets; the stamp always writes a new file there. The settings tab shows their synced values, disabled.
- Docs: the 0.3.0 mobile design is approved ([ADR-0011](docs/decisions/0011-mobile-support-from-0-3-0.md), decisions D33 to D41) and applied to the PRD, APP-FLOW, TRD, IMPLEMENTATION-PLAN, TESTING-GUIDE and RELEASE docs. ADR-0003 is superseded.

### Fixed

- Settings that sync changes are reloaded (`onExternalSettingsChange`), so a device no longer writes its old values back over a change made on another device.

## [0.2.1] - 2026-12-07

Patch release: data compatibility across versions (a kit made with a newer version stays read-only and is never overwritten), a small invisible mark on stamped pages, ignored note properties listed in the stamp dialog, a full-width output name, and a fix for Save in the kit editor. No kit-schema change (kit schema 2). Desktop only, Obsidian 1.13.0 or later.

### Added

- Stamped PDFs carry a small fixed mark: every page the plugin stamps, and the cover it adds, starts its stamp with an invisible mark (`/PDBK_Stamp`), so that a later version can recognize pages it has already stamped. The mark holds no kit name, path, date or plugin version, and it does not change how the page looks. See the README Disclosures and [ADR-0010](docs/decisions/0010-mark-stamped-output-pdfs.md).
- The stamp dialog lists, on one line, every `brand-*` note property that this version does not use (an unknown or misspelled name, a property of a newer version, a key a note cannot override, or a value of the wrong type): "Ignored note properties: …".
- For developers: a schema manifest test (`test/fixtures/compat/schema-<n>.json`), a compatibility corpus and golden output for every release since 0.1.0 (`test/fixtures/compat/<version>/`), tests that no writer puts defaults over a newer kit, `npm run check:skew` (earlier tags read the newest corpus kit) and `npm run gen:compat` (generates a release's corpus and golden output from a git revision). See [ADR-0009](docs/decisions/0009-data-compatibility-across-plugin-versions.md).

### Changed

- A kit made with a newer version of the plugin stays read-only and is never overwritten with defaults. **Duplicate** and **Export** keep every value it holds, including settings this version does not know (a duplicate only gets its new name; the YAML quoting, list style and comments may change), and **Import** refuses a newer kit or package with "This kit was made with a newer version of the plugin." and writes nothing. A package with a newer `formatVersion` now gets the same message instead of "Not a brand kit file."
- The kit editor notice for a read-only kit whose values this version cannot read no longer invites you to save.
- The stamp dialog's **Output name** field uses the whole row, and a line under it shows the complete file name, so a long name is never cut off.
- The README screenshots show the 0.2.0 stamp dialog with a cover, a letterhead page, the overlap warning and the password step.
- CI runs the unit tests on Windows and macOS as well as Linux. The bug report form lists iOS, iPadOS and Android.

### Fixed

- In the kit editor, **Save** no longer stays disabled when a step after saving fails (for example making the kit the default). The editor shows what failed and Save works again.

## [0.2.0] - 2026-12-06

Minor release: content shrink, password-protected PDFs, signed PDFs, image watermark, letterhead, cover page, multi-page preview and a full overlap check. Kit schema 2; schema 1 kits are migrated. Desktop only, Obsidian 1.13.0 or later.

### Added

- Multi-page preview: the stamp dialog previews any page of the stamped PDF with Previous and Next buttons and "Page N of M". Page numbers in overlap warnings are links that show that page. The stamped file is opened once per result and closed when the result changes or the dialog closes; a preview failure shows "Preview unavailable" and never blocks Stamp.
- Image watermark (kit keys `watermark-image` and `watermark-image-width-pct`): a PNG or JPEG from the kit's `assets/` folder replaces the text watermark, drawn centered at the watermark angle and opacity, sized as a percent of the visible page width. "Choose from vault…" copies an image from outside the kit into `assets/`; an image path outside `assets/` gets a warning, because a kit export would leave it out. `first-page-watermark` turns the watermark off on page 1. Kits without an image keep the 0.1 text watermark unchanged.
- The overlap check reads every page instead of the first three, within a 10 s budget. The stamp dialog shows progress ("Checking pages for overlap… N of M") and a Skip check link, keeps Stamp disabled until the check ends, and says how many pages were checked when time runs out ("Checked N of M pages (time limit). Later pages were not checked."). The quick stamp runs the same check. Overlap warnings are grouped per band with a page list. Kits that draw no header or footer skip the check.
- Content shrink (kit key `shrink-content`, with `shrink-top-mm` and `shrink-bottom-mm`): the existing page content is scaled down uniformly and centered so the header and footer bands stay free, while the stamp is drawn at full size. Content outside the original visible area stays hidden, links and other annotations move with the content, bookmarks, link targets and named destinations point at the moved content, and a page that would shrink below 50 % is left unchanged with a warning. See [ADR-0007](docs/decisions/0007-shrink-content-with-a-wrapped-transform.md). The stamp dialog has a "Shrink content to make room" toggle (default from the kit and the `brand-shrink-content` note property), the kit editor has a Make room section, and the overlap check takes shrink into account, so content that shrink moves clear of the bands no longer warns.
- Signed PDFs: the stamp dialog detects digital signatures and certification (without changing the file) and warns that stamping changes a signed document: signature tools then report it as modified after signing (or invalid, for a signed PDF that is also password-protected). The button reads "Stamp anyway", a signed PDF is always stamped to a new file and never overwrites the original, and the quick stamp opens the dialog for signed PDFs. The stamp is saved as an incremental update: the output starts with the original file byte for byte, so the signed revision stays intact and signature tools report the document as modified after signing. Unsigned PDFs are still rewritten as before. See [TRD §5.5.5](docs/TRD.md#555-signed-pdfs-f20).
- Password-protected PDFs: the stamp dialog asks for the password, unlocks the PDF in memory and stamps it. "Keep password protection" (on by default) saves the branded copy with AES-256 encryption, the same open password and the source's restrictions; when the owner password was typed, the dialog asks for a new open password so the owner password is not shared, and a PDF that restricts printing, copying or other uses always stays protected. A PDF whose owner forbids changing content, or that uses an unsupported encryption, is refused before any password is asked. Content shrink is turned off when the owner forbids moving annotations, and the cover is left out when the owner forbids inserting pages. If protection fails, nothing is written. Passwords and decrypted content are kept only while the dialog is open. Text strings of the unlocked PDF keep their exact bytes, so a crafted string cannot change the document's structure. An AES-256 PDF whose permission flags were edited, so they no longer match the sealed copy in the file, is refused as damaged. A new open password that the PDF reader would read the same as the owner password is refused. See [TRD §5.5.4](docs/TRD.md#554-password-protected-pdfs-f17).
- Stamped content (header, footer, page numbers, logo, rule and watermark) is marked as an artifact (`/Artifact BMC … EMC`), so screen readers and tagged-PDF tools skip it, and a tagged PDF keeps its structure tree.
- Mirror left and right on even pages (kit editor, new Pages section; key `mirror-even-pages`): even pages swap the left and right header and footer slots, the logo side and the side bands, for printing on both sides. Parity follows the PDF's own page numbers.
- Release workflow (`.github/workflows/release.yml`): pushing a tag that equals the version (for example `0.2.0`) runs lint, tests and build, checks the tag against `manifest.json`, `package.json`, `versions.json` and `CHANGELOG.md`, attests `main.js`, `manifest.json` and `styles.css` with a build provenance attestation, and publishes the GitHub release with the changelog section as notes. Verify an asset with `gh attestation verify main.js -R noah-tran/pdf-brand-kit`. See [ADR-0006](docs/decisions/0006-release-via-github-actions.md).
- Letterhead (kit keys `letterhead`, `letterhead-first`, `first-page-letterhead`, `letterhead-fit` and `letterhead-layer`): page 1 of a PDF from the kit's `assets/` folder is drawn under the page content (default) or over it, before the watermark, on every page, with an optional separate template for page 1. It is scaled to fit (centered) or stretched to the visible page, honors the template's rotation and crop, is not scaled by content shrink, is embedded once per template whatever the page count, and is marked as an artifact; the template's own structure tags are removed so screen readers and the PDF's tags are unaffected. A template whose proportions differ from the page gives one `letterhead-size` warning naming the pages. A template that is missing, password-protected, empty or unreadable is skipped with a warning naming the reason; a template page with more than 32 MB of unpacked drawing content, more than 4 compression steps or more than 32768 content streams counts as unreadable, so a crafted template cannot exhaust memory. Signed and protected PDFs work with a letterhead, and the cover never gets one. The kit editor has a Letterhead section with pickers for the letterhead and the first-page letterhead (from the vault or from disk, copied into `assets/`), the template's size and page count, inline errors that block Save, and the first-page, fit and layer choices. Kit export and import carry the letterhead PDFs. See [ADR-0008](docs/decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md) and [TRD §5.5.8](docs/TRD.md#558-letterhead-f22).
- Cover page (kit keys `cover`, `cover-title`, `cover-subtitle` and `cover-date`): a page with the kit's logo (none when the logo position is "No logo"), a title that wraps and shrinks to fit, a subtitle and a date is added before page 1, at the size of the PDF's first page. The cover has no header, footer or page number and has the watermark when it is on; page numbers and even-page mirroring count the PDF's own pages. Bookmarks, links and named destinations keep their targets. Page labels show "Cover" for the new page and keep the PDF's own labels after it; labels in a nested form are left alone with a `page-labels` warning. Signed PDFs keep their original bytes, and a protected PDF whose owner forbids inserting pages is stamped without the cover. The kit editor has a Cover section, the stamp dialog says "Adds a cover page" when the cover will be added and its preview counts the cover while warnings keep the PDF's own page numbers (a page link still shows the right page), and a note can turn the cover on or off with `brand-cover` and set its text with `brand-cover-title`, `brand-cover-subtitle` and `brand-cover-date`. See [TRD §5.5.9](docs/TRD.md#559-cover-page-f23).
- Kit schema 2 adds 16 keys (content shrink, image watermark, first-page watermark, even-page mirroring, letterhead, cover); their defaults keep the 0.1 behavior. A schema 1 kit is migrated in memory and written as schema 2 the next time it is saved in the kit editor. Notes gain seven overrides: `brand-shrink-content`, `brand-first-page-watermark`, `brand-first-page-letterhead`, `brand-cover`, `brand-cover-title`, `brand-cover-subtitle` and `brand-cover-date`. `.brandkit.json` keeps `formatVersion` 1 but carries `kitSchema` 2, so 0.1.x refuses these packages and opens a schema 2 `kit.md` read-only. See [TRD §5.3](docs/TRD.md#53-kit-schema-v2).

### Changed

- `@cantoo/pdf-lib` is pinned to exactly 2.11.1. Five canary tests fail the build if an update changes a library behavior that 0.2.0 works around or relies on: strings left unencrypted on save, trailer `/Info` lost when unlocking a file with cross-reference streams, a signature `/Contents` decrypted by a password load, decrypted literal strings left unescaped, and the decoder chain the letterhead content cap wraps.
- `minAppVersion` is now 1.13.0 (was 1.8.7). The settings tab is declarative only: the deprecated `display()` fallback is removed, and the tab works through `getSettingDefinitions()` and its render items. Destructive confirm buttons call `setDestructive()` and `setCta()` directly. Settings, labels, order and behavior are unchanged for Obsidian 1.13 and later; older versions keep the last release that supports them. The version number and `versions.json` change with the next release. See [ADR-0005](docs/decisions/0005-min-app-version-1-13.md).
- `npm test` now also runs performance tests, in their own Vitest project after the unit tests. They time stamping 20 and 200 pages with every 0.2.0 feature on, the overlap check on 200 pages, signed PDFs and password-protected PDFs, against fixed time budgets (median of three runs), and check that each output is correct. `npm test -- <filter>` still runs only the matching files.
- Kit export runs the importer's own checks first: a kit over the 20 MB package limit, or with a file name the importer would refuse, is not exported (0.1.x wrote such packages, which then failed to import). The export notice names files left out because they are outside the `assets/` folder or missing. Exported note blocks keep a leading byte-order mark.
- README Limitations list the 0.2.0 limits (very small pages and the cover, letterhead layers and scans, template limits, passwords outside Latin-1 for RC4 and AES-128 files), and the design docs match the shipped code.

### Fixed

- Header and footer items that overlap each other or run past the page edge (a long `{title}` or `{file}`, or a narrow page such as A6) now give one `band-fit` warning per band, with the pages: "Header items overlap or run past the page edge on pages 1–4. Shorten the text or use a smaller font size." Nothing is moved; the page numbers in the stamp dialog are links, as in overlap warnings.
- The overlap check measures header and footer rows by the font's ascent, as the stamp draws them, instead of the full text size. Text that only comes close to a band, but does not reach into it, no longer warns.
- Page geometry now matches what PDF viewers show: the visible area is the CropBox intersected with the MediaBox, a `/Rotate` that is not a multiple of 90 or not a number counts as 0, `/Rotate` is inherited from the page tree, a page with an unusable MediaBox is treated as US Letter instead of failing, and a page with `/UserUnit` other than 1 gives a `user-unit` warning. Header, footer and the overlap check now share one page plan; stamps on ordinary pages are unchanged from 0.1.2.
- A page whose annotation list is not a list (a damaged `/Annots` entry) no longer makes stamping fail with "Expected instance of PDFArray…". The entry is removed, and one `annots` warning names the pages.
- A signed PDF with more than 1 KB of data after its end marker now gets an incremental update in the same cross-reference form as the file; when the form cannot be told, a classic table is used.
- A PDF that is cut off before its last trailer (an incomplete download or copy) is refused with "Could not read this PDF…" instead of being stamped with pages or objects silently missing. This also covers protected PDFs whose password protection would otherwise be lost.
- The result notice says "(password-protected)" only when the branded copy needs a password to open. A copy that keeps the restrictions of an owner-only PDF, which has no open password, says "(restrictions kept)".
- The kit editor no longer leaves file copies behind in `assets/`. A picker copies its file in at once, so a cancelled editor, a replaced pick or a rejected file used to leave an unused copy. When the editor closes, each copy it made that the saved kit does not use is moved to the trash, following Obsidian's **Deleted files** setting. A letterhead pick that cannot be used (password-protected, no pages or an empty first page, or unreadable) is removed at once and its field is cleared, with the reason in a notice. A file that was already in `assets/` is never removed, and a failed removal shows "Could not remove the unused file …". **Save** is disabled while a file is being copied or read and while the kit is being saved. This also applies to the logo picker, which 0.1.x already had.
- The stamp dialog's **Output name** field uses the width of its row, and the file rows of the kit editor (logo, letterheads, watermark image) keep their description readable, with the path field and buttons on the line below.

## [0.1.2] - 2026-12-05

Patch release: fixes the findings of the Obsidian plugin directory's automated review of 0.1.1; no new features, no kit-schema change.

### Fixed

- Destructive confirm buttons check the Obsidian version with `requireApiVersion('1.13.0')` before calling `setDestructive()`, instead of checking that the method exists. The review flagged the old check as an API newer than `minAppVersion` (1.8.7). The buttons look the same as in 0.1.1.
- The stamp dialog preview canvas and the hidden file input of the logo and kit import pickers are created with Obsidian's `createEl` helpers instead of `document.createElement`.

## [0.1.1] - 2026-12-05

Patch release: housekeeping for the Obsidian plugin review and documentation; no new features, no kit-schema change.

### Added

- `npm run lint`: lints the plugin with `eslint-plugin-obsidianmd` (the rules the Obsidian plugin directory's automated review runs). The lint tooling is isolated in `tools/lint` with its own lockfile and TypeScript 5, because `typescript-eslint` cannot use the TypeScript 7 compiler of the build; the build is unchanged. CI runs the lint step.
- GitHub issue forms for bug reports (plugin and Obsidian version, OS, PDF source, encryption or signature, header and footer text) and feature requests, replacing the Markdown templates for both.

### Changed

- The stamp dialog preview reads the device pixel ratio, window height and canvas document from its own element (`win`, `doc`) instead of the active window, so it is correct in a pop-out window.
- The settings tab now also provides declarative setting definitions (Obsidian 1.13 and later), so its settings can be found with the search in Settings. The settings, labels, order and behavior are the same; the kits section (default kit, per-kit buttons, empty states) is drawn by render items. `display()` stays as the fallback for Obsidian before 1.13.
- Destructive confirm buttons use `setDestructive()` when Obsidian provides it (1.13.0 and later) together with `setCta()`, instead of the deprecated `setWarning()`, so they look as before; older versions get the `mod-warning` style. `minAppVersion` stays 1.8.7: every API the plugin requires is in 1.8.7, and the 1.13 APIs (declarative settings, `setDestructive`) are used only when Obsidian provides them.
- Two lint findings in the tests fixed (an unnecessary type assertion and an unsafe `any` assignment).
- Documentation: ADR-0001 is Accepted, the implementation plan, testing guide and release checklist are ticked where evidence exists, and RELEASE.md has a pre-release lint step.

### Fixed

- The TRD example kit showed `first-page-number: false`; the default in the code and README is `true`. The "(pending D4)" note on the single-file kit format now reads "D4 default".

## [0.1.0] - 2026-12-05

### Added

- Plugin source for v0.1.0:
  - Brand kits as plain vault files (`kit.md`, `assets/`, `blocks/`) with a form editor, a default kit and per-note `brand` and `brand-*` overrides.
  - Stamp a vault PDF (file menu, command, or a notice for new PDFs) or, on desktop, a PDF from disk: logo, header, footer, page numbers, watermark, first-page options and placeholders. Bookmarks, internal links and metadata are kept; the dialog shows a first-page preview.
  - Overlap warning when existing text sits in the header or footer band (with "Stamp anyway"), a mobile warning above 50 MB, and an overwrite option that keeps a backup until the write succeeds.
  - Kit export and import as `.brandkit.json`, Rhino PDF Export theme import (logo copied into the kit), and content blocks.
  - Guards: `test/purity.test.ts` (core stays free of Obsidian and Node imports) and `npm run check:no-network` (run by `npm run build`).
- Initial repository structure.
- PRD, APP-FLOW, TRD, IMPLEMENTATION-PLAN and TESTING-GUIDE for the Brand Kit plugin.
- Research findings for the 12 research questions (`docs/research/brand-kit-findings.md`).
- ADR-0001: stamp existing PDFs instead of rendering notes.

### Changed

- `THIRD-PARTY-NOTICES.md` and the `main.js` banner now credit the Apache-2.0 code (from pdf.js and XPDF) that `@cantoo/pdf-lib` contains, with the license text.
- The project license is GPL-3.0-or-later (owner decision 2026-12-05, ADR-0004). `LICENSE` holds the GNU GPL version 3 text, the README carries the copyright and license notice, and the `main.js` banner names the license. The bundled libraries keep their own licenses (MIT, and 0BSD for tslib).
- v0.1.0 is desktop-only (`isDesktopOnly: true`); mobile support is deferred until it has been tested on devices (ADR-0003). The code keeps its `Platform` guards. The manifest now names the author, and the description starts with a verb.
- Added `THIRD-PARTY-NOTICES.md` (MIT notices of the bundled libraries) and a short license banner at the top of `main.js`. The README no longer lists tslib (0BSD). "Latin-1" in the UI and docs now reads "Western European characters (Windows-1252)", which is what the encoding supports.
- The stamp dialog's pdf.js loading task is now destroyed when the 30 s timeout fires or the dialog closes. The preview canvas keeps its aspect ratio in narrow dialogs.
- README rewritten as a user guide (quick start, kit properties, placeholders, commands, sharing, Rhino import, limitations, disclosures, third-party notice) with screenshots in `docs/assets/`.
- The stamp dialog preview is sized in CSS (it was too large on high-DPI screens) and is at most 45% of the window height, so the Stamp button stays on screen. A preview or overlap check that pdf.js never finishes now ends after 30 s with "Preview unavailable".
- Import: a kit is now matched by its display name as well as its folder name, and **Replace** keeps the existing kit's folder, so a default kit or `brand` reference stays valid.
- Removed the `builtin-modules` dev dependency (esbuild config uses `node:module`). Brought the code in line with the Obsidian plugin lint rules: typed pdf.js access, `cause` on rethrown errors, files and folders removed through the user's trash setting, no undescribed lint directives.
- Default kit bands are now 4 mm (top) and 5 mm (bottom) so a kit without a logo fits Obsidian's built-in export with Default margins (text from about 10 mm top to about 12 mm bottom); the stamp dialog tip says so. The quick "Stamp" action on the new-PDF notice now runs the same overlap check and opens the stamp dialog when there are warnings. Zero-width text items are ignored by the overlap check.
- English-only plugin: kits use the standard PDF fonts (Helvetica, Times, Courier) with WinAnsi encoding; no bundled font and no fontkit. Characters outside WinAnsi are replaced with `?` and reported as a warning (ADR-0002).

### Fixed

- A truncated or damaged PDF is rejected ("Could not read this PDF. Try re-saving or printing it to a new PDF, then stamp that file.") instead of being repaired into a stamped file with missing page content. Encrypted PDFs that contain text are still reported as password-protected.
- Importing a Rhino PDF Export theme no longer adds the default kit's `{title}` to the right header next to the theme's own header text.
- Dialogs of the plugin are closed when the plugin is disabled. A new PDF that is password-protected is no longer offered for stamping.
