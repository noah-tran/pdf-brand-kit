Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-04

# Application Flow — Brand Kit

## 1. Purpose

Information architecture, user flows, screens and their empty, loading and error states. Follows [PRD.md](PRD.md); must be `Approved` before [TRD.md](TRD.md) is approved.

## 2. Flows and screens

### 2.1 Information architecture

The plugin adds no view or sidebar. It lives in five places:

```text
Settings → Brand Kit (plugin settings tab)
├── Kits root folder           (default: "Brand kits")
├── Default kit                (dropdown)
├── Kit list                   (one row per kit: Edit · Duplicate · Export · Delete)
│   └── Kit editor             (modal form, F3)
├── New kit · Import kit…      (buttons)
└── Behaviour                  (output naming, offer to stamp new PDFs, overwrite policy)

Command palette                (every action, F11)
File menu on a .pdf file       ("Stamp with brand kit…")
Stamp dialog                   (modal: kit picker, options, first-page preview F10)
Vault files                    (kit folders the user can browse, edit and sync)
```

Kit folder layout in the vault (details in [TRD §2.3](TRD.md#23-data-model)):

```text
Brand kits/
├── Client A/
│   ├── kit.md            # config in frontmatter, brand notes in the body
│   ├── assets/
│   │   └── logo.png
│   └── blocks/           # content blocks (F7)
│       ├── signature.md
│       └── legal-footer.md
└── Personal/
    └── …
```

### 2.2 Commands

| Command name | What it does | Available when |
| --- | --- | --- |
| Stamp current PDF with brand kit… | Opens the stamp dialog for the active PDF | A PDF is the active file |
| Stamp a PDF… | Picks a vault PDF, then the stamp dialog | Always |
| Stamp a PDF from disk… | Native file picker, writes the result into the vault | Desktop only |
| Stamp the latest PDF export… | Stamp dialog for the most recently created PDF in the vault | A PDF was created this session |
| Create brand kit | New kit folder + editor | Always |
| Edit brand kit… | Pick a kit, open the editor | At least one kit |
| Set default brand kit… | Pick the default | At least one kit |
| Export brand kit to file… | Writes `<kit>.brandkit.json` | At least one kit |
| Import brand kit from file… | Reads a `.brandkit.json` | Always |
| Import Rhino PDF Export theme… (F9) | Reads Rhino's theme JSON | Always |
| Insert content block… (F7) | Inserts `![[…/blocks/x]]` at the cursor | Markdown editor active |

Command ids do not include the plugin id (submission rule).

### 2.3 Core user flows

#### Flow 1 — Create a kit (F1, F3)

1. User runs **Create brand kit** (or **New kit** in settings).
2. Plugin asks for a name, creates `<root>/<name>/kit.md` with defaults and `assets/`, `blocks/` folders.
3. Kit editor opens. User picks a logo (vault file picker, or desktop file picker which copies the file into `assets/`), colors, font, header and footer texts with placeholders, page numbers, watermark, band offsets, first-page options.
4. Save writes `kit.md`. If it is the only kit it becomes the default.
5. Notice: "Kit 'Client A' saved." The kit folder is visible in the file explorer and can also be edited by hand.

#### Flow 2 — Stamp an existing PDF (F5, F2, F10, F12, F13)

1. User right-clicks `report.pdf` → **Stamp with brand kit…** (or runs a stamp command).
2. Stamp dialog opens with the kit pre-selected by this rule: the `brand` property of the note with the same base name in the same folder, if any → otherwise the default kit.
3. Dialog shows: kit dropdown, output name (`report (branded).pdf`), "Overwrite original" checkbox (off, with a warning when on), and the first-page preview.
4. User clicks **Stamp**. A progress notice shows for files over 5 MB.
5. Output is written next to the input. Notice: "Stamped → report (branded).pdf" with an **Open** action.
6. Placeholder values (`{title}`, `{prop:x}`) come from the matching note when one exists; otherwise `{title}` is the PDF's Title metadata or its file name.

#### Flow 3 — Export a note, then stamp (two-step chain)

1. User exports the note with the built-in export or an export plugin, saving the PDF inside the vault.
2. If **Offer to stamp new PDFs** is on (off by default), a notice appears when a PDF is created in the vault: "Stamp with 'Client A'?" with **Stamp** and **Choose kit…** buttons. The kit is resolved from the note with the same base name.
3. If the setting is off, the user runs **Stamp the latest PDF export…** or uses the file menu.
4. Continues as Flow 2 from step 3.
5. If the PDF was saved outside the vault (desktop), the user runs **Stamp a PDF from disk…**; the output is written into the vault folder of their choice.

Tip shown once in the dialog: the default kit fits Obsidian's built-in export with Default margins; if you add a logo or use Minimal/None margins, increase the export margins or expect an overlap warning. If your export plugin prints its own header and footer, turn them off.

#### Flow 4 — Pick a kit per note (F2, F13)

1. User adds `brand: Client A` to a note's properties.
2. Optional overrides with flat keys: `brand-watermark: false`, `brand-header-right: "Draft for {prop:client}"`.
3. Stamping a PDF linked to that note (Flow 2 rule) uses the kit and the overrides. The dialog shows "Using 'Client A' from note properties (2 overrides)".

#### Flow 5 — Export and import a kit (F8, F9)

Export:

1. **Export brand kit to file…** → pick kit → the file is written to the vault root as `<kit>.brandkit.json` on all platforms (a number is added to the name when it is taken).
2. The file contains the config, all assets (base64) and content blocks.

Import:

1. **Import brand kit from file…** → pick a `.brandkit.json` (vault or disk).
2. If a kit with that name exists: **Replace**, **Keep both** (adds " (2)") or **Cancel**.
3. Kit folder is created; notice lists the imported assets.

Rhino theme import (F9): pick Rhino's theme JSON (`.obsidian/rhino-pdf-themes.json` or an exported theme file) → choose theme(s) → each becomes a kit. A summary lists fields not imported (cover, TOC, legal text, body typography).

#### Flow 6 — Content blocks (F7)

1. User creates `Brand kits/Client A/blocks/signature.md` (or **Insert content block…** offers "New block…").
2. In a note, **Insert content block…** → pick a block → inserts `![[Brand kits/Client A/blocks/signature]]`.
3. The embed renders in reading view and in any export that renders embeds. Editing the block updates every note that embeds it.

### 2.4 Screen list

| Screen | Entry | Primary action | Key data shown |
| --- | --- | --- | --- |
| Settings tab | Settings → Brand Kit | Manage kits | Root folder, default kit, kit list, behaviour options |
| Kit editor (modal) | Create / Edit kit | Save | All F3 fields grouped: Identity, Colors, Font, Header, Footer, Page numbers, Watermark, Margins, First page |
| Stamp dialog (modal) | Stamp commands, file menu, notice | Stamp | Kit picker, kit source (default / note property), overrides, output name, overwrite toggle, preview |
| Kit picker (suggest modal) | Commands that need a kit | Choose | Kit names, default marked |
| Import conflict (modal) | Import when name exists | Replace / Keep both | Existing vs incoming kit name |
| Notices | After actions | Open file / Stamp | Result and output path |

### 2.5 State matrix

| Screen | Empty | Loading | Error |
| --- | --- | --- | --- |
| Settings tab | "No brand kits yet." + **Create your first kit** | — (kit list reads front matter only; fast) | Root folder missing → "Folder not found. Create it?"; a kit with invalid `kit.md` shows a warning row with **Open file** |
| Kit editor | New kit shows defaults (Helvetica, no logo, footer "Page {page} of {pages}") | — | Inline errors that disable Save: invalid hex color, logo file missing from the kit folder or not PNG/JPG. Unknown placeholder is a warning only |
| Stamp dialog | No kits → message + **Create kit** button; Stamp disabled | Preview spinner; "Stamping…" notice for files over 5 MB | Encrypted PDF → "This PDF is password-protected." Corrupt or truncated PDF → "Could not read this PDF. Try re-saving or printing it to a new PDF, then stamp that file." Unsupported characters (outside Western European characters, Windows-1252) replaced with '?' → warning "<slot>: characters the standard PDF fonts cannot draw were replaced with "?": …" (<slot> is the header, footer or watermark field) (stamp still allowed). Content overlap detected on the first pages of the input → warning with "Stamp anyway" (the check is skipped when pdf.js cannot read the file). PDF over 50 MB on mobile → warning before any work starts, with Continue and Cancel. Write failure → error notice that says what happened to the original ("not changed" only when true; an overwrite keeps a backup until the new file is written) |
| Kit picker | "No kits" | — | — |
| Import | — | "Importing…" | Invalid file → "Not a brand kit file." Newer schema → "This kit was made with a newer version of the plugin." |

## 3. Done when

- [x] Every v1 scope item in `PRD.md` maps to a flow and a screen.
- [x] All screens have empty, loading and error states.
- [x] Navigation is unambiguous.
- [x] Header `Status` is set to `Approved` with approver name and date.
