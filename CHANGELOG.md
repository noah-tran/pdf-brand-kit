# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

### Added

- Plugin source for v0.1.0 (not released yet):
  - Brand kits as plain vault files (`kit.md`, `assets/`, `blocks/`) with a form editor, a default kit and per-note `brand` and `brand-*` overrides.
  - Stamp a vault PDF (file menu, command, or a notice for new PDFs) or, on desktop, a PDF from disk: logo, header, footer, page numbers, watermark, first-page options and placeholders. Bookmarks, internal links and metadata are kept; the dialog shows a first-page preview.
  - Overlap warning when existing text sits in the header or footer band (with "Stamp anyway"), a mobile warning above 50 MB, and an overwrite option that keeps a backup until the write succeeds.
  - Kit export and import as `.brandkit.json`, Rhino PDF Export theme import (logo copied into the kit), and content blocks.
  - Guards: `test/purity.test.ts` (core stays free of Obsidian and Node imports) and `npm run check:no-network` (run by `npm run build`).
- Initial repository structure.
- PRD, APP-FLOW, TRD, IMPLEMENTATION-PLAN and TESTING-GUIDE for the Brand Kit plugin.
- Research findings for the 12 research questions (`docs/research/brand-kit-findings.md`).
- ADR-0001: stamp existing PDFs instead of rendering notes.
