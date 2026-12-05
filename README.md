# PDF Brand Kit

PDF Brand Kit is an Obsidian plugin that stamps a reusable brand kit onto a PDF. A kit holds a logo, colors, a font choice, header and footer text, page numbers and an optional watermark. Kits are plain files in your vault. You export a note to PDF with the tool you already use, then run **Stamp with brand kit** on the PDF. The stamped copy is written next to the original, and the original's bookmarks, internal links and metadata are kept.

![The stamp dialog with a preview of the first page](docs/assets/stamp-dialog.png)

![The kit editor](docs/assets/kit-editor.png)

![A stamped page](docs/assets/stamped-page.png)

## Requirements

- Obsidian 1.13.0 or later.
- Desktop only for now. Mobile support may follow after testing on devices.

## Install

- **Community plugins:** once the plugin is listed in the community directory, open Settings, Community plugins, Browse, search for "PDF Brand Kit" and install it.
- **Manually:** download `main.js`, `manifest.json` and `styles.css` from the latest release and copy them into `<vault>/.obsidian/plugins/pdf-brand-kit/`. Reload Obsidian and enable **PDF Brand Kit** under Settings, Community plugins.

## Quick start

1. Open Settings, PDF Brand Kit, and choose **Create kit**. Enter a name and fill in the form that opens (logo, colors, header and footer text), then save. The first kit you create becomes the default kit.
2. Export a note to PDF with Obsidian's built-in **Export to PDF** or with your export plugin. Save the PDF inside the vault.
3. Run **Stamp with brand kit** on the PDF: right-click it in the file explorer and choose **Stamp with brand kit…**, or use the command palette. Check the preview and press **Stamp**.

The result is saved as `<name> (branded).pdf` in the same folder. You can turn on **Offer to stamp new PDFs** in the settings to get a notice with a Stamp button whenever a new PDF appears in the vault.

### Margins and overlap

The default kit (header 4 mm and footer 5 mm from the page edge) fits Obsidian's built-in export with Default margins. If you add a logo or use Minimal or None margins, increase the export margins or expect an overlap warning before stamping. If your export plugin prints its own header and footer, turn them off.

## Brand kits

Each kit is a folder under the kits root folder (default `Brand kits`):

```text
Brand kits/
  Client A/
    kit.md        # the settings, as note properties
    assets/       # logo and other files
    blocks/       # reusable text snippets
```

Because a kit is only files in the vault, it works in any synced folder (Google Drive, OneDrive, Dropbox, Box, git, and so on) and can be shared as a single file.

`kit.md` stores the kit in its properties. You can edit them in the kit editor or in Obsidian's Properties view. The text below the properties is free notes for people and is not stamped.

| Property | Default | Meaning |
| --- | --- | --- |
| `name` | `New kit` | Name shown in lists and dialogs. |
| `logo` | empty | PNG or JPG path inside the kit folder, for example `assets/logo.png`. |
| `logo-position` | `header-left` | `header-left`, `header-right`, `footer-left`, `footer-right` or `none`. |
| `logo-height-mm` | `8` | Logo height in millimeters (1 to 50). |
| `color-primary` | `#1F3A93` | Header text and the rule under the header. |
| `color-secondary` | `#555555` | Footer text. |
| `font` | `helvetica` | `helvetica`, `times` or `courier`. |
| `header-left`, `header-center`, `header-right` | empty, empty, `{title}` | Header text slots. Placeholders are allowed. |
| `header-size` | `9` | Header text size in points (4 to 200). |
| `header-rule` | `true` | Draw a rule under the header. |
| `footer-left`, `footer-center`, `footer-right` | empty, empty, `Page {page} of {pages}` | Footer text slots. Placeholders are allowed. |
| `footer-size` | `8` | Footer text size in points (4 to 200). |
| `page-numbers` | `true` | When off, any text slot that contains `{page}` or `{pages}` is removed. |
| `date-format` | `YYYY-MM-DD` | Moment.js format used for `{date}`. |
| `watermark` | `false` | Add a diagonal watermark. |
| `watermark-text` | `DRAFT` | Watermark text. Placeholders are allowed. |
| `watermark-opacity` | `0.1` | 0 to 1. |
| `watermark-angle` | `45` | Degrees, -360 to 360. |
| `watermark-size` | `72` | Text size in points (4 to 200). |
| `watermark-color` | `#999999` | Watermark color. |
| `band-top-mm`, `band-bottom-mm`, `band-left-mm`, `band-right-mm` | `4`, `5`, `18`, `18` | Distance from the page edge where the header, footer and logo are drawn (0 to 50 mm). |
| `first-page-header`, `first-page-footer`, `first-page-number` | `true` | Show the header, footer or page number on page 1. |
| `brand-kit-schema` | `1` | Format version. Leave it as it is. |

### Placeholders

Header, footer and watermark text can contain these placeholders. An unknown placeholder is printed as written, and the kit editor shows a warning.

| Placeholder | Value |
| --- | --- |
| `{title}` | The title of the matching note (its `title` property, else its file name), else the PDF's Title metadata, else the PDF file name. |
| `{date}` | Today's date, formatted with the kit's `date-format`. |
| `{file}` | The PDF file name without `.pdf`. |
| `{page}` | The current page number. |
| `{pages}` | The number of pages. |
| `{prop:key}` | The value of property `key` in the matching note. Empty when the property is missing. |

The matching note is the note with the same name in the same folder as the PDF, for example `Reports/Quarterly report.md` for `Reports/Quarterly report.pdf`.

### Per-note properties

Add these properties to the matching note to control the stamp for that PDF:

- `brand`: the kit to use, by kit name or folder name. Without it, the default kit is used.
- `brand-<key>`: overrides one kit value for this PDF. Supported keys are `header-left`, `header-center`, `header-right`, `footer-left`, `footer-center`, `footer-right`, `page-numbers`, `watermark`, `watermark-text`, `first-page-header`, `first-page-footer` and `first-page-number`. For example, `brand-watermark: false` turns the watermark off for this PDF, and `brand-header-right: Draft 2` changes the right header text. An empty text value clears that slot.

The stamp dialog shows which kit was chosen and how many overrides were applied.

## Commands

All commands appear in the command palette under "PDF Brand Kit".

| Command | What it does |
| --- | --- |
| Stamp current PDF with brand kit… | Opens the stamp dialog for the PDF you are viewing. |
| Stamp a PDF… | Choose a PDF from the vault, then open the stamp dialog. |
| Stamp a PDF from disk… | Choose a PDF anywhere on your computer; the stamped copy is saved in a vault folder you choose. |
| Stamp the latest PDF export… | Opens the stamp dialog for the most recent PDF created since Obsidian started. It does not stamp directly. |
| Create brand kit | Creates a kit folder with defaults and opens the editor. |
| Edit brand kit… | Opens the editor for a kit. |
| Set default brand kit… | Chooses the kit used when a PDF has no `brand` property. |
| Export brand kit to file… | Saves a kit as `<kit name>.brandkit.json` in the vault root. |
| Import brand kit from file… | Imports a `.brandkit.json` file. |
| Import Rhino PDF Export theme… | Converts themes from Rhino PDF Export into kits. |
| Insert content block… | Inserts a content block embed at the cursor. |

The file menu of a PDF also has **Stamp with brand kit…**.

## Content blocks

A content block is a Markdown note in a kit's `blocks/` folder, for example a disclaimer or a signature line. **Insert content block…** lists the blocks and inserts an embed such as `![[Brand kits/Client A/blocks/disclaimer]]` at the cursor. Choose **New block…** to create an empty block in the default kit. Blocks show in reading view, and editing a block updates every note that embeds it. Whether an export includes embedded content depends on the export tool.

## Sharing kits

**Export brand kit to file…** writes one file, `<kit name>.brandkit.json`, to the vault root. It holds the kit properties, the notes text, the files in `assets/` and the notes in `blocks/` (up to 20 MB). Send the file to someone else, or put it in another vault.

**Import brand kit from file…** reads a `.brandkit.json` file from the vault or from disk. If a kit with the same name already exists, you can **Replace** it or **Keep both**. Replacing keeps the existing kit's folder name, so a default kit or a `brand` property that points to it keeps working.

## Importing Rhino PDF Export themes

**Import Rhino PDF Export theme…** lists the themes in `.obsidian/rhino-pdf-themes.json` (when that file exists) and any JSON theme file in your vault, or lets you pick a file from disk. Each chosen theme becomes a kit. These fields are converted:

- colors (primary and accent become the primary and secondary colors),
- the logo, which is copied into the kit when the file exists in your vault, and the logo height,
- header and footer text, and the page number format,
- watermark text, color, opacity, size and rotation,
- placeholders: `{fm.KEY}` becomes `{prop:KEY}` and `{filename}` becomes `{file}`.

Fields without an equivalent, such as cover page, table of contents, body fonts and page margins, are not imported. A notice lists them after the import. Rhino PDF Export shows its header from page 2, so imported kits hide the header on page 1.

## Settings

- **Kits root folder:** the vault folder that holds the kits. Default `Brand kits`.
- **Default kit:** used when a PDF has no `brand` property.
- **Output name suffix:** added to the stamped file name. Default: a space and "(branded)".
- **Offer to stamp new PDFs:** show a notice with a Stamp button when a PDF is created in the vault.
- **Allow overwriting the original:** adds an **Overwrite original** switch to the stamp dialog. The original is replaced. A temporary `.brandkit-backup` copy of the original is kept only until the write has succeeded, then moved to the trash, following Obsidian's **Deleted files** setting.

## Limitations

- Text uses the standard PDF fonts (Helvetica, Times, Courier) with Western European characters (Windows-1252: Latin letters with accents, €, curly quotes, dashes). Any other character, such as Cyrillic, Greek, CJK, Thai, Arabic or Vietnamese letters outside that set, is replaced with `?`, and the stamp dialog shows a warning. Custom fonts are not supported.
- The plugin stamps existing PDFs. It does not render Markdown itself.
- Encrypted PDFs are not supported. This includes PDFs encrypted only to restrict editing, even when they open without a password.
- Damaged or truncated PDFs are rejected with a message, and nothing is written.
- The preview is skipped for PDFs larger than 10 MB. Stamping still works.
- The stamp is drawn over the page. If the PDF already has text in the header or footer area, the dialog warns about the overlap and you can stamp anyway.
- Desktop only for now.

## Disclosures

- **No network use.** The plugin makes no network requests, has no account, no telemetry and no self-update. `npm run build` fails if the bundle contains a network API.
- **Files outside the vault (desktop only).** **Stamp a PDF from disk…** reads a PDF that you pick with a file picker from anywhere on your computer, and the stamped copy is written into a vault folder you choose. The same picker is used to import a logo, a Rhino theme file or a kit file from disk. Nothing outside the vault is written or changed.
- **Files inside the vault.** Stamping writes a new PDF next to the original. With **Allow overwriting the original** on, the original is replaced and a temporary `.brandkit-backup` copy of the original is kept only until the write has succeeded, then moved to the trash, following Obsidian's **Deleted files** setting. Kit export writes a `.brandkit.json` file to the vault root.
- **Hidden vault files.** The Rhino theme import reads `.obsidian/rhino-pdf-themes.json` in your own vault if it exists. It can also read a theme file that you pick from disk.

## Third-party software

PDF Brand Kit bundles these libraries in `main.js`. Each is under the MIT License. The copyright notices and the license text are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

| Package | License | Copyright |
| --- | --- | --- |
| [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) | MIT | 2019 Andrew Dillon |
| `culori` | MIT | 2018 Dan Burzo |
| `fflate` | MIT | 2026 Arjun Barrett |
| `node-html-better-parser` | MIT | 2019 Tao Qiufeng |
| `html-entities` | MIT | 2021 Dulin Marat |

The last four are dependencies of `@cantoo/pdf-lib`. The preview and the overlap check use the copy of pdf.js that ships with Obsidian.

## Development

Requires Node 22 and Obsidian 1.13.0 or later.

```bash
npm install          # CI: npm ci
npm run dev          # esbuild watch: writes main.js with inline source maps
npm test             # Vitest (core, importers, guards)
npm run build        # tsc --noEmit, esbuild production, then check:no-network
npm run typecheck
npm run lint:install  # once: installs the isolated lint tooling in tools/lint
npm run lint         # eslint-plugin-obsidianmd, the rules of the Obsidian plugin review
```

To try the plugin in a test vault, build it, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/pdf-brand-kit/`, and enable it. The project documents are in [docs/](docs/00-START-HERE.md): the product requirements ([PRD](docs/PRD.md)), flows ([APP-FLOW](docs/APP-FLOW.md)), architecture ([TRD](docs/TRD.md)), plan ([IMPLEMENTATION-PLAN](docs/IMPLEMENTATION-PLAN.md)), tests ([TESTING-GUIDE](docs/TESTING-GUIDE.md)) and decisions ([docs/decisions](docs/decisions/README.md)). The folder map is in [docs/00-START-HERE.md](docs/00-START-HERE.md#folder-map). Coding agents follow [AGENTS.md](AGENTS.md).

## License

Copyright (C) 2026 Noah Tran

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file (GNU GPL version 3) for details.

The libraries bundled in `main.js` keep their own licenses (MIT; the small tslib helpers are 0BSD and need no notice); see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
