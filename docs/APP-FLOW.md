Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04 (v0.1 content); Project owner, 2026-12-05 (0.2.0 sections); Project owner, 2026-12-08 (0.3.0 sections)
Last updated: 2026-12-08
Change log: 2026-12-05 added §2.6 "Release 0.2.0 flows and states", approved by the owner on 2026-12-05; sections 2.1 to 2.5 are the approved v0.1 flows, unchanged. 2026-12-05 Flow 7 updated for owner decisions D28 (new open password) and D29 (shrink and cover permissions). 2026-12-06 (owner-approved) Flow 7 and the Flow 7 state-matrix row matched to the code (refused files are refused before the password step; "Unlocking…" shown under the field, or on the message line for an owner-only file), Flow 11 step 3 (the dialog cannot change note overrides), and a new "Messages in 0.2.0" list with the exact user-facing strings of the password dialog, the letterhead and watermark image notes, the cover and shrink warnings, the kit editor letterhead pickers and the kit export and import notices. 2026-12-06 (owner-approved, later) the result notice suffixes ("(password-protected)" only for a copy that needs a password, "(restrictions kept)"), the `band-fit` warning, the kit editor cleanup of unused file copies (Flow 10 step 9) and its two notices matched to the code. 2026-12-07 Flow 1 (the failure path after saving), Flow 2 step 3, Flow 4 step 3 (ignored `brand-*` properties), Flow 5 (kits made with a newer version), the stamp dialog layout, the §2.4 and §2.5 rows, the notices table and the messages list (the newer-version message for packages, the kit editor save notices, and a new "Data from another plugin version (0.2.1)" table with the ignored-properties line and the kit editor notices for invalid values) updated for ADR-0009 and the 0.2.1 UI fix (full-width Output name with the full file name under it), approved by the owner on 2026-12-07. 2026-12-08 added §2.7 "Release 0.3.0 flows and states (phones and tablets)" and updated §2.2, Flow 3, Flow 5, the stamp dialog row of §2.5 (the 50 MB warning is replaced by the device limits) and the lead of the letterhead and watermark image messages in §2.6 (D40) for ADR-0011, approved by the owner on 2026-12-08.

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

Command ids do not include the plugin id (submission rule). On a phone or tablet (from 0.3.0), every command except **Stamp a PDF from disk…** is available (§2.7).

### 2.3 Core user flows

#### Flow 1 — Create a kit (F1, F3)

1. User runs **Create brand kit** (or **New kit** in settings).
2. Plugin asks for a name, creates `<root>/<name>/kit.md` with defaults and `assets/`, `blocks/` folders.
3. Kit editor opens. User picks a logo (vault file picker, or desktop file picker which copies the file into `assets/`), colors, font, header and footer texts with placeholders, page numbers, watermark, band offsets, first-page options.
4. Save writes `kit.md`. If it is the only kit it becomes the default.
5. Notice: "Kit 'Client A' saved." The kit folder is visible in the file explorer and can also be edited by hand.
6. Failure path: once `kit.md` is written, the kit counts as saved. If making it the default kit fails, or a later step after saving fails, the editor stays open instead of closing, with the notice "Kit 'Client A' was saved, but setting it up as the default failed: <reason>" (or "Kit 'Client A' was saved, but a step after saving failed: <reason>"), and **Save** works again.

#### Flow 2 — Stamp an existing PDF (F5, F2, F10, F12, F13)

1. User right-clicks `report.pdf` → **Stamp with brand kit…** (or runs a stamp command).
2. Stamp dialog opens with the kit pre-selected by this rule: the `brand` property of the note with the same base name in the same folder, if any → otherwise the default kit.
3. Dialog shows: kit dropdown, output name (`report (branded).pdf`; the field uses the full width of its row, a long name scrolls inside the one-line field, and the complete file name, name plus `.pdf`, is shown on a muted, wrapping line under it, updated as you type), "Overwrite original" checkbox (off, with a warning when on), and the first-page preview.
4. User clicks **Stamp**. A progress notice shows for files over 5 MB.
5. Output is written next to the input. Notice: "Stamped → report (branded).pdf" with an **Open** action.
6. Placeholder values (`{title}`, `{prop:x}`) come from the matching note when one exists; otherwise `{title}` is the PDF's Title metadata or its file name.

#### Flow 3 — Export a note, then stamp (two-step chain)

1. User exports the note with the built-in export or an export plugin, saving the PDF inside the vault.
2. If **Offer to stamp new PDFs** is on (off by default), a notice appears when a PDF is created in the vault: "Stamp with 'Client A'?" with **Stamp** and **Choose kit…** buttons. The kit is resolved from the note with the same base name. On a phone or tablet the notice is never shown (§2.7).
3. If the setting is off, the user runs **Stamp the latest PDF export…** or uses the file menu.
4. Continues as Flow 2 from step 3.
5. If the PDF was saved outside the vault (desktop), the user runs **Stamp a PDF from disk…**; the output is written into the vault folder of their choice.

Tip shown once in the dialog: the default kit fits Obsidian's built-in export with Default margins; if you add a logo or use Minimal/None margins, increase the export margins or expect an overlap warning. If your export plugin prints its own header and footer, turn them off.

#### Flow 4 — Pick a kit per note (F2, F13)

1. User adds `brand: Client A` to a note's properties.
2. Optional overrides with flat keys: `brand-watermark: false`, `brand-header-right: "Draft for {prop:client}"`.
3. Stamping a PDF linked to that note (Flow 2 rule) uses the kit and the overrides. The dialog shows "Using 'Client A' from note properties (2 overrides)". When the note has `brand-*` properties that this version of the plugin does not use (a key it does not know, a key that cannot be overridden, or a value of the wrong type), one more muted line names them: "Ignored note properties: brand-foo, brand-bar." (ADR-0009: an older version ignores `brand-*` properties it does not know, so the user learns that a newer override was skipped.)

#### Flow 5 — Export and import a kit (F8, F9)

Export:

1. **Export brand kit to file…** → pick kit → the file is written to the vault root as `<kit>.brandkit.json` on all platforms (a number is added to the name when it is taken).
2. The file contains the config, all assets (base64) and content blocks.

Import:

1. **Import brand kit from file…** → pick a `.brandkit.json` (vault, or disk on desktop).
2. If a kit with that name exists: **Replace**, **Keep both** (adds " (2)") or **Cancel**.
3. Kit folder is created; notice lists the imported assets.

Kits made with a newer version (ADR-0009): a kit whose `brand-kit-schema` is higher than the plugin's opens read-only in the kit editor and can still be used to stamp. **Duplicate** and **Export** copy it as written, so values this version does not know are not replaced by defaults. **Import** refuses a package whose `formatVersion`, `kitSchema` or kit `brand-kit-schema` is newer, with "This kit was made with a newer version of the plugin."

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
| Stamp dialog (modal) | Stamp commands, file menu, notice | Stamp | Kit picker, kit source (default / note property), overrides, output name (full-width field, with the complete file name on a line under it), overwrite toggle, preview |
| Kit picker (suggest modal) | Commands that need a kit | Choose | Kit names, default marked |
| Import conflict (modal) | Import when name exists | Replace / Keep both | Existing vs incoming kit name |
| Notices | After actions | Open file / Stamp | Result and output path |

### 2.5 State matrix

| Screen | Empty | Loading | Error |
| --- | --- | --- | --- |
| Settings tab | "No brand kits yet." + **Create your first kit** | — (kit list reads front matter only; fast) | Root folder missing → "Folder not found. Create it?"; a kit with invalid `kit.md` shows a warning row with **Open file** |
| Kit editor | New kit shows defaults (Helvetica, no logo, footer "Page {page} of {pages}") | — | Inline errors that disable Save: invalid hex color, logo file missing from the kit folder or not PNG/JPG. Unknown placeholder is a warning only |
| Stamp dialog | No kits → message + **Create kit** button; Stamp disabled | Preview spinner; "Stamping…" notice for files over 5 MB | Encrypted PDF → "This PDF is password-protected." Corrupt or truncated PDF → "Could not read this PDF. Try re-saving or printing it to a new PDF, then stamp that file." Unsupported characters (outside Western European characters, Windows-1252) replaced with '?' → warning "<slot>: characters the standard PDF fonts cannot draw were replaced with "?": …" (<slot> is the header, footer or watermark field) (stamp still allowed). Content overlap detected on the first pages of the input → warning with "Stamp anyway" (the check is skipped when pdf.js cannot read the file). On a phone or tablet, a PDF over the size or page limit → refused before any work starts, with only **Close** (§2.7). Write failure → error notice that says what happened to the original ("not changed" only when true; an overwrite keeps a backup until the new file is written) |
| Kit picker | "No kits" | — | — |
| Import | — | "Importing…" | Invalid file → "Not a brand kit file." Newer schema, newer `formatVersion` or a package whose kit has a newer schema → "This kit was made with a newer version of the plugin." |

### 2.6 Release 0.2.0 flows and states

This section adds the 0.2.0 scope ([PRD §5](PRD.md#5-release-020), F14 to F24) to the flows above. The technical design is in [TRD §5](TRD.md#5-release-020-design). There is no new view, sidebar or command: everything happens in the kit editor and the stamp dialog, and every v0.1 flow keeps working as described above.

#### What changes where

```text
Kit editor (modal)
├── Watermark          + Image (PNG/JPG, replaces the text) · Image width (% of page) · Watermark on the first page
├── Pages (new)        Mirror left and right on even pages
├── Make room (new)    Shrink page content · Space at the top (mm, 0 = automatic) · Space at the bottom (mm, 0 = automatic)
├── Letterhead (new)   Letterhead PDF · First-page letterhead PDF · Letterhead on the first page
│                      · When sizes differ: Fit / Stretch · Layer: Under / Over the content
└── Cover (new)        Add a cover page · Title · Subtitle · Date

Stamp dialog (modal)
├── Password step      only for PDFs that need a password to open
├── Protection row     only for protected PDFs
├── Signature warning  only for signed PDFs
├── Options            Shrink content to make room (this stamp) · Overwrite original (disabled for protected and signed PDFs)
├── Warnings           overlap on every page, with progress and page numbers
└── Preview            any page, with a pager
```

Kit folder in 0.2.0 (all new files are optional and live in `assets/`, so a kit export carries them):

```text
Brand kits/
└── Client A/
    ├── kit.md                     # brand-kit-schema: 2
    ├── assets/
    │   ├── logo.png
    │   ├── watermark.png          # image watermark (F18)
    │   ├── letterhead-first.pdf   # letterhead for page 1 (F22)
    │   └── letterhead.pdf         # letterhead for later pages (F22)
    └── blocks/
```

Stamp dialog layout in 0.2.0, with the 0.2.1 changes (rows appear only when they apply):

```text
Stamp "report.pdf"
  [Password step: shown alone until the PDF is unlocked]
Kit          [Client A ▾]   Using 'Client A' from note properties (2 overrides)
             Ignored note properties: brand-foo.
Output name
             [report (branded)                          ]
             report (branded).pdf
Options      [x] Shrink content to make room    [ ] Overwrite original
Protection   [x] Keep password protection (the copy opens with the same password)
Warnings     ! This PDF is digitally signed. …
             ! Existing text overlaps the header band on pages 1–3, 9.
Preview      [ page image ]
             ‹  Page 2 of 41  ›
                                              [Cancel]  [Stamp anyway]
```

#### Flow 7 — Stamp a password-protected PDF (F17)

1. The user starts a stamp as in Flow 2 (file menu, a stamp command, or **Stamp a PDF from disk…**).
2. The dialog checks the file ("Checking the PDF…"). Refused files (step 4) are refused here, before any password is asked. Otherwise, if the PDF needs a password to open, the dialog shows only the password step: "This PDF is password-protected. Enter its password to stamp a copy. The password is used for this stamp only and is never saved." It has a masked field, **Cancel** and **Unlock**. An empty field shows "Enter the password." and nothing is tried. (Without any brand kit, the dialog says "No brand kits yet. Create a kit first, then stamp this PDF." and never asks for a password.)
3. **Unlock** shows "Unlocking…" under the field, then:
   - wrong password → inline "Wrong password."; the field keeps its text, selected, for another try; there is no limit on tries;
   - an encryption the plugin finds it cannot open only while unlocking (for example an AES-256 file whose permission data cannot be checked) → "This PDF uses an encryption method the plugin cannot open." with only **Close**;
   - a damaged file, or an AES-256 file whose permission data does not match its permissions → "Could not read this PDF. Try re-saving or printing it to a new PDF, then stamp that file." with only **Close**.

   A PDF that has only an owner password (it opens without a password but has restrictions) has no password step. The dialog opens it with an empty password and shows "Unlocking…" on its message line as a waiting line; if that fails, it shows the unreadable-file message above or the unsupported-encryption message.
4. Two kinds of file are refused at the start (step 2), with or without an open password, because the plugin can tell from the file without any password. The dialog shows only the message and **Close**, and nothing is written:
   - the owner forbids changes: "The owner of this PDF does not allow changes, so it cannot be stamped.";
   - an encryption the plugin cannot open (for example certificate-based): "This PDF uses an encryption method the plugin cannot open."
5. If the password entered is the PDF's owner password and the PDF also has an open password (D28), the dialog asks for a new one: "You entered the owner password. Choose an open password for the branded copy, so the owner password is not shared." It has a masked field ("New open password"), **Cancel** and **Continue**. An empty field shows "Enter a new password." The owner password itself is refused: "Use a different password from the owner password." So is a password that the PDF's own check cannot tell apart from it (the check reads only the first characters of a long password), for example the owner password with more characters added at the end.
6. Then the normal dialog appears (Flow 2, step 3) with a **Protection** row: "Keep password protection", on by default, with "The branded copy opens with the password you entered and keeps this PDF's restrictions." (with a new open password from step 5: "The branded copy opens with the new password you chose and keeps this PDF's restrictions.") If the PDF restricts anything (printing, copying, …), the toggle cannot be turned off and says why. A protected PDF that opens without a password (owner restrictions only) skips the password step and step 5; it shows "The branded copy opens without a password and keeps this PDF's restrictions." If the PDF restricts anything, the toggle's note reads "It cannot be turned off because this PDF restricts printing, copying or other uses." When the PDF's owner does not allow changing annotations, **Shrink content to make room** is off and disabled: "This PDF's owner does not allow moving annotations, so content shrink is off." When the owner does not allow inserting pages, a kit cover is skipped: "This PDF's owner does not allow inserting pages, so the cover is left out." (D29)
7. "Overwrite original" is off and disabled: "Protected PDFs are always stamped to a new file."
8. **Stamp** writes `report (branded).pdf`. Notice: "Stamped → report (branded).pdf (password-protected)", with **Open**. The suffix says what the copy needs: "(password-protected)" only when it needs a password to open; "(restrictions kept)" for a copy that keeps the source's restrictions but has no open password (a source with an owner password only); nothing when protection is not kept.
9. Closing the dialog forgets the password and the unlocked copy. Stamping the same file again asks again.

The new-PDF notice (Flow 3) still skips protected PDFs.

#### Flow 8 — Stamp a signed PDF (F20)

1. The dialog checks the file and finds a digital signature.
2. A warning that cannot be dismissed: "This PDF is digitally signed. The stamp is added as a change after signing, so signature checks will report that the document was modified after it was signed. The original file is not changed." A certified PDF says instead: "This PDF is certified. Stamping breaks the certification." A signed and password-protected PDF says: "Stamping makes the signature invalid." (The first message assumes decision D14, the incremental save; without it, every signed PDF gets the last message.)
3. "Overwrite original" is off and disabled: "Signed PDFs are always stamped to a new file, so the signed original is kept."
4. The Stamp button reads **Stamp anyway**.
5. **Stamp** on the new-PDF notice opens this dialog for a signed PDF instead of stamping right away.

#### Flow 9 — Make room for the stamp (F14, F15)

1. The dialog checks every page for text in the bands the kit will draw: "Checking pages for overlap… 12 of 40". Stamp is disabled during the check; **Skip check** ends it.
2. Overlaps are listed per band with page numbers: "Existing text overlaps the header band on pages 1–3, 9." Each page number shows that page in the preview. Separately, when the stamp's own header or footer items overlap each other or run past the page edge (a long `{title}` or `{file}`, a narrow page), the Warnings area also shows "Header items overlap or run past the page edge on pages 1–4. Shorten the text or use a smaller font size." (or "Footer items…"), with page numbers that show the page. Nothing is moved or shortened; the width of the stamp's text is measured as drawn, without kerning. For a PDF over 10 MB, and for **Stamp** on the new-PDF notice when it stamps without opening the dialog, the warning appears only in the result notice.
3. The user turns on **Shrink content to make room** (or the kit has it on). The preview updates: the page content is scaled down and centered so it starts below the header band and ends above the footer band; header, footer, watermark and letterhead keep their size. The overlap list is recomputed for the shrunk pages without reading the PDF again.
4. If the check hit its time limit: "Checked 85 of 300 pages (time limit). Later pages were not checked."
5. Shrink is set per kit in the editor (**Make room**) or per note (`brand-shrink-content: true`); the dialog toggle applies to this stamp only.

#### Flow 10 — Set up a letterhead and a cover (F22, F23, F18, F19)

1. Kit editor → **Letterhead** → **Letterhead PDF**: pick a vault PDF or a file from disk. The file is copied into the kit's `assets/` folder. The editor shows the template's size and page count, for example "A4 portrait, 1 page" (only the first page is used).
2. Optional: **First-page letterhead PDF** (same picker), and "Letterhead on the first page" off.
3. **When sizes differ**: Fit (default; scaled to fit and centered, never distorted) or Stretch (fills the page). **Layer**: Under the content (default) or Over the content (for scans and PDFs with an opaque background).
4. A hint under the section: "To keep body text clear of the letterhead's art, turn on Make room and set the space at the top and bottom."
5. **Cover**: "Add a cover page", Title (default `{title}`), Subtitle, Date (default `{date}`).
6. **Watermark**: an optional image (copied into `assets/`), its width in percent of the page, and "Watermark on the first page".
7. **Pages**: "Mirror left and right on even pages".
8. **Save** writes `kit.md` with `brand-kit-schema: 2`. Exporting the kit (Flow 5) carries the letterhead PDFs and the images in the `.brandkit.json` file.
9. Files copied into `assets/` by a picker (logo, watermark image or letterhead; the logo picker, which 0.1.x already had, does the same) are cleaned up when the editor closes, whether by **Cancel**, the close button or after **Save**. Each copy that the kit on disk does not use (the saved kit, or the kit as loaded when nothing was saved) is moved to the trash, following Obsidian's **Deleted files** setting. A file that was already in `assets/` before the editor opened is never removed, and neither is a file picked from under the kit's own `assets/` folder, which is used in place. A letterhead pick that cannot be used (for example a password-protected PDF) is removed at once, its field is cleared and a notice gives the reason (see Messages in 0.2.0). If a file cannot be moved to the trash, a notice says so: "Could not remove the unused file "<path>": <reason>". **Save** is disabled while a file is being copied or read and while the kit is being saved, so a file that may still be rejected is never written into `kit.md`.

#### Flow 11 — Preview pages (F24)

1. The preview shows page 1 of the stamped result (the cover, when one is added).
2. A pager sits under it: **‹** "Page 2 of 41" **›**. Each page renders when it is shown.
3. Changing the kit or the shrink toggle stamps again and keeps the current page number when it still exists. The dialog cannot change note overrides: they are read from the note's properties when the dialog opens, so after editing them the user closes and reopens the dialog.

#### Screens in 0.2.0

| Screen | Change | Key data shown |
| --- | --- | --- |
| Kit editor (modal) | New sections Pages, Make room, Letterhead and Cover; Watermark gains an image and a first-page option | Template size and page count; inline errors for files |
| Stamp dialog (modal) | Password step; Protection row; signature warning; shrink toggle; overlap progress and page lists; pager | Protection and signature state; pages checked; current page |
| Notices | The result notice adds "(password-protected)" when the copy needs a password to open, or "(restrictions kept)" when it keeps restrictions only | Result and output path |
| Notices | The kit editor tells about a rejected letterhead pick, about an unused file it could not remove, and about a step after saving that failed (the kit is saved, the editor stays open) | Reason, or the file path |

#### State matrix in 0.2.0

| Screen | Empty | Loading | Error |
| --- | --- | --- | --- |
| Stamp dialog: password step | Empty field → **Unlock** says "Enter the password." | "Unlocking…" under the field; for an owner-only file (no password step), "Unlocking…" on the dialog's message line | Wrong password → inline "Wrong password." (retry). Unsupported encryption and owner forbids changes → refused before the password step, with only **Close** ("This PDF uses an encryption method the plugin cannot open." and "The owner of this PDF does not allow changes, so it cannot be stamped."); unsupported encryption found only while unlocking → the same message. Damaged file → the v0.1 message for unreadable PDFs. New open password step: empty field → "Enter a new password."; the owner password or one that reads the same → "Use a different password from the owner password." |
| Stamp dialog: overlap check | The kit draws no band → no check, no message | "Checking pages for overlap… N of M" (Stamp disabled, **Skip check**) | The check fails → skipped silently, as in v0.1. Time limit → "Checked N of M pages (time limit)" |
| Stamp dialog: signature | — | — | Signed, certified, or signed and protected → the warnings of Flow 8 |
| Stamp dialog: preview | — | A spinner while a page renders | "Preview unavailable" (never blocks Stamp); over 10 MB → the v0.1 message |
| Stamp dialog: stamping | — | "Stamping…" notice for files over 5 MB | Header or footer items overlap or run past the page edge → a `band-fit` warning per band with the pages, and the stamp is still written. Shrink left a page unchanged → warning with the page number. A letterhead or the watermark image is missing → a note, and the stamp goes on without it. Protecting the copy failed → "Could not protect the branded copy, so nothing was written." |
| Kit editor: Letterhead | "No letterhead" | "Reading the letterhead…" (Save disabled) | File missing; not a PDF; password-protected ("Save an unprotected copy of the letterhead first."); first page empty. More than one page → info "Only the first page is used." A file the editor has just copied in that is rejected is removed at once with a notice, and the field is cleared. |
| Kit editor: Watermark image | "No image: the text watermark is used" | — | File missing; not PNG or JPG |
| Kit editor: Make room | "0 = automatic" | — | Outside 0–100 mm → inline error, Save disabled |
| Kit editor: Cover | Cover off | — | An unknown placeholder is a warning only, as in header slots |

#### Messages in 0.2.0

The exact texts that the code shows. `<path>` is the file's path relative to the kit folder; `<pages>` is a page list such as "page 3" or "pages 1–3, 9". Some texts that earlier flows already give (such as "Enter the password.", "Not a brand kit file." and "This kit was made with a newer version of the plugin.") are listed here again. The list is not complete on its own: the other prompts and messages of Flow 7 (for example "Wrong password." and the shrink note) and the warnings of Flow 8 are given only in those flows.

**Stamp dialog: password flow** (`src/core/password-flow.ts`): the prompts and messages of Flow 7, plus these:

| Where | Text |
| --- | --- |
| Password step, empty field | "Enter the password." |
| New open password step, empty field | "Enter a new password." |
| Protection row, source with owner restrictions only | "The branded copy opens without a password and keeps this PDF's restrictions." |
| Protection row, toggle locked | "It cannot be turned off because this PDF restricts printing, copying or other uses." |
| Result notice | "Stamped → <file name>", with " (password-protected)" added when the copy needs a password to open and " (restrictions kept)" when it keeps restrictions but has no open password |
| Protecting the copy failed | "Could not protect the branded copy, so nothing was written." For a PDF that claims PDF/A conformance, this is followed by "This PDF claims PDF/A conformance, which forbids encryption." |

**Stamp dialog: letterhead and watermark image** (warnings and notes in the Warnings area; none has a "Page N:" prefix). A letterhead that is not there or is not a PDF is noted before stamping; one that cannot be used is reported by the stamp. From 0.3.0, a letterhead or watermark image that is missing, of the wrong type or cannot be used stops the stamp first, and the dialog names it (D40, Flow 13 in §2.7). The texts of those cases below then appear only in the result notice of **Stamp without them**, on a computer. The proportions warning is unchanged:

| Case | Text |
| --- | --- |
| Letterhead file missing | "Letterhead file not found, so it was skipped: <path>" (first-page template: "First-page letterhead file not found, so it was skipped: <path>") |
| Letterhead path is not a PDF | "Letterhead is not a PDF file, so it was skipped: <path>" (first-page template: "First-page letterhead is not a PDF file, so it was skipped: <path>") |
| Template cannot be used | "The letterhead was skipped because <reason>: <path>" (first-page template: "The first-page letterhead was skipped because <reason>: <path>"). The reason is "it is password-protected", "its first page is empty", "it has no pages" or "it could not be read as a PDF"; the last also covers a template over the size limits |
| Proportions differ by more than 1 % | "The letterhead has different proportions from <pages>. It is scaled to fit and centered, so there are gaps at the sides or at the top and bottom." With **Stretch**: "…It is stretched to fill the page, so it looks slightly distorted." |
| Watermark image missing | "Watermark image file not found, so no watermark was drawn: <path>" |
| Watermark image is not PNG or JPG | "The watermark image is not a PNG or JPG file, so no watermark was drawn: <path>" |
| Watermark image cannot be read | "The watermark image could not be read as a PNG or JPG file, so no watermark was drawn: <path>" |

**Stamp dialog: cover, shrink and other stamp warnings**

| Case | Text |
| --- | --- |
| The stamp adds a cover | "Adds a cover page" |
| Owner forbids inserting pages | "This PDF's owner does not allow inserting pages, so the cover is left out." |
| Page labels in a nested form | "The page labels of this PDF are in a form the plugin does not update, so a viewer may show them one page off after the cover. The cover itself was added." |
| Unknown placeholder on the cover | "Unknown placeholder <placeholder> in cover-title; it is printed as written." (also `cover-subtitle`, `cover-date`, `watermark-text`) |
| Unsupported characters on the cover | "cover-title: characters the standard PDF fonts cannot draw were replaced with "?": <characters>" (also `cover-subtitle`, `cover-date`, `watermark-text`) |
| Shrink left pages unchanged | "The content of <pages> was not shrunk: it would have to be scaled to <percent>, below the limit of 50 %. Reduce the shrink space or the header and footer size." |
| Shrink scaled pages below 80 % | "The content of <pages> was scaled down to <percent>, below 80 %. Small text may be hard to read." |
| Page scale is not 1 | "The page scale (/UserUnit) is not 1 on <pages>. The stamp is sized in normal units, so it may look larger or smaller in viewers that apply the scale." |
| Unreadable annotation list | "<Pages>: an unreadable annotation list was removed." (first letter capitalized) |
| Overlap check | "Checking pages for overlap… N of M"; "Checked N of M pages (time limit). Later pages were not checked."; "Overlap check skipped after N of M pages."; "Overlap check skipped."; "Existing text overlaps the header band on <pages>." |
| Header or footer items do not fit | "Header items overlap or run past the page edge on <pages>. Shorten the text or use a smaller font size." (footer: "Footer items overlap or run past the page edge on <pages>. Shorten the text or use a smaller font size."). One warning per band, none when no page is affected |

**Kit editor: letterhead pickers** (`src/core/letterhead-field.ts`):

| State | Text |
| --- | --- |
| Empty, Letterhead PDF | "No letterhead" |
| Empty, first-page picker | "No first-page letterhead"; or "No first-page letterhead: the letterhead is used on page 1." when a letterhead is set; or "No first-page letterhead. Page 1 has no letterhead ("Letterhead on the first page" is off)." when that toggle is off |
| Reading | "Reading the letterhead…" / "Reading the first-page letterhead…" |
| File not found | "Letterhead file not found in the kit folder." / "First-page letterhead file not found in the kit folder." |
| File cannot be used | "This file cannot be used: <reason>." with the reasons above; a password-protected file adds " Save an unprotected copy of the letterhead first." |
| File is fine | The size and page count, for example "A4 portrait (210 × 297 mm), 1 page"; with more pages, "…, 3 pages. Only the first page is used." |

**Data from another plugin version (0.2.1)** (`src/core/kit-notices.ts`):

| Case | Text |
| --- | --- |
| Stamp dialog: the note has `brand-*` properties this version does not use | A muted line: "Ignored note properties: <names, separated by commas>." |
| Kit editor: a read-only kit (made with a newer version) has values this version cannot read | "Some values in kit.md are not valid for this version of the plugin: <keys>. They are kept in kit.md as written; this version cannot save the kit." |
| Kit editor: a kit this version can save (its own or an older schema) has invalid values (unchanged) | "Some values in kit.md were invalid and were replaced by defaults: <keys>. Save to write the corrected values." |

**Kit editor: files copied into `assets/`** (`src/obsidian/kit-editor-modal.ts`):

| Case | Text |
| --- | --- |
| A letterhead pick that cannot be used is removed at once and the field is cleared | A notice (10 seconds) with the field's error text: "This file cannot be used: <reason>." with the reasons above; a password-protected file adds " Save an unprotected copy of the letterhead first." |
| A file the editor copied in could not be moved to the trash | "Could not remove the unused file "<path>": <reason>" |

**Kit editor: saving** (`src/obsidian/kit-editor-modal.ts`). Once `kit.md` is written, the kit counts as saved. If a step after the write fails, the editor stays open and **Save** works again:

| Case | Text |
| --- | --- |
| Saved | "Kit '<kit name>' saved." |
| `kit.md` could not be written | "Could not save the kit: <reason>" |
| Making the kit the default failed | "Kit '<kit name>' was saved, but setting it up as the default failed: <reason>" |
| Another step after saving failed | "Kit '<kit name>' was saved, but a step after saving failed: <reason>" |

**Kit export and import notices** (`src/obsidian/kit-sharing.ts`, `src/core/kit-package.ts`):

| Case | Text |
| --- | --- |
| Export done | "Exported '<kit name>' → <file name> (N files)." ("1 file" for one) |
| Export, files outside `assets/` | Adds " Not included, because it is not in the assets folder: <paths>." ("they are" for several) |
| Export, files missing from the kit folder | Adds " Not found in the kit folder, so not included: <paths>." |
| Export too large | "This kit is too large to export (limit 20 MB)." |
| Export refused for another reason | "This kit cannot be exported: <reason>" |
| Import, not a kit file | "Not a brand kit file." |
| Import, package too large | "Kit package is too large (limit 20 MB)." |
| Import, unsafe or duplicate path, bad data | "Unsafe file path "<path>": <problem>.", "Duplicate file path "<path>".", "File "<path>" has invalid base64 data." |
| Import, newer schema (the package's `kitSchema`, its `formatVersion`, or the kit's own `brand-kit-schema`) | "This kit was made with a newer version of the plugin." |
| Import done | "Imported kit '<name>' with N files: <up to 5 paths, then …and N more>." |
| Import skipped files outside `assets/` and `blocks/` | Adds " Skipped N files outside the assets and blocks folders." |
| Import, the package lacks a file the kit names | Adds " The package does not contain: <paths>." |

### 2.7 Release 0.3.0 flows and states (phones and tablets)

This section adds the 0.3.0 scope ([PRD §7](PRD.md#7-release-030-phones-and-tablets), F27 to F35) to the flows above. The design is in [TRD §6](TRD.md#6-release-030-design-phones-and-tablets) and [ADR-0011](decisions/0011-mobile-support-from-0-3-0.md). "Phone or tablet" means the Obsidian app on iOS, iPadOS or Android. There is no new command, view or setting. Every desktop flow keeps working as described above, except that a kit file that is missing or cannot be used now stops the stamp on every platform (Flow 13).

#### What changes where

```text
On a phone or tablet
├── Commands        all of §2.2 except "Stamp a PDF from disk…"
├── File menu       "Stamp with brand kit…" (long-press a PDF in the file explorer)
├── Stamp dialog    size and page limits · preview and overlap check skipped above {P3} MB,
│                   with a note · a note when pdf.js is not available · "Stamping…" for every stamp ·
│                   no "Overwrite original" · the checks stop in the background and run again on
│                   return · a missing kit file stops the stamp, without "Stamp without them"
├── Kit editor      vault pickers only (no "Import from disk…")
├── Kit and Rhino   vault files only (no "Choose a file from disk…")
│   import
└── Settings        "Offer to stamp new PDFs" and "Allow overwriting the original" have no effect;
                    their rows show the synced value, disabled, with a note
```

#### Flow 12 — Stamp a vault PDF on a phone or tablet (F27 to F29, F33 to F35)

1. The user opens the stamp dialog for a PDF in the vault: **Stamp with brand kit…** in the file menu (long-press the PDF), **Stamp current PDF with brand kit…**, **Stamp a PDF…** or **Stamp the latest PDF export…**.
2. A PDF larger than {P1} MB is refused at once, before the file is read: "This PDF is too large to stamp on a phone or tablet: <size> MB, and the limit is <limit> MB. Stamp it on a computer." The dialog has only **Close**.
3. Otherwise the dialog checks the file ("Checking the PDF…"). A PDF with more than {P2} pages is refused before any password is asked: "This PDF has <pages> pages. A phone or tablet can stamp up to <limit> pages. Stamp it on a computer." The dialog has only **Close**.
4. A protected PDF continues as in Flow 7. The password field opens the on-screen keyboard, and its Go key presses **Unlock**, like Enter.
5. The dialog loads the kit and reads the files it uses. A file that is missing or cannot be used stops the stamp as in Flow 13. A phone or tablet has no **Stamp without them**.
6. The dialog continues as in Flow 2, step 3, with four differences:
   - Up to {P3} MB, when pdf.js is available: the overlap check runs first, then the preview.
   - Above {P3} MB: no preview and no overlap check. A note says: "Preview and overlap check are skipped on phones and tablets for PDFs over <limit> MB. Check the stamped file before you send it." **Stamp** is enabled at once.
   - Without pdf.js on the device: a note says: "Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it." The header and footer fit warnings still show.
   - There is no **Overwrite original** switch, whatever the synced setting says (D41). The stamp always writes a new file.
7. **Stamp** shows "Stamping… Keep Obsidian open until it is done." for every PDF, then the result notice as in Flow 2.
8. If the user switches to another app or locks the screen while the dialog is open, the overlap check and the preview stop and let go of their memory. When the user comes back, they run again. The dialog keeps the unlocked PDF, so the password is not asked again, and it keeps the kit and the choices. A stamp that has started (step 7) is not stopped.
9. If Obsidian is closed or reloads during a stamp, for example because the system ends it for lack of memory, the stamp is lost. The original is unchanged, because the stamp always writes a new file. TESTING-GUIDE M13 and M18 check what is left.
10. In a version that pauses stamping on phones and tablets (F32), every stamp entry shows "Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected." Nothing is read.

Flow 3 on a phone or tablet: the new-PDF notice is never shown, whatever the setting. **Stamp the latest PDF export…** opens the newest PDF that appeared in the vault since Obsidian started, including one that sync brought in.

#### Flow 13 — Kit files that are missing or cannot be used (every platform, F33)

1. The dialog loads the kit (Flow 2, step 3) and reads the files the stamp would use: the logo, the watermark image, the letterhead and the first-page letterhead.
2. If one of them is not in the vault on this device, cannot be read, is empty, or has a name that is not PNG or JPG (images) or PDF (templates), the dialog shows the kit files message, with one line per file, and keeps **Stamp** off. Nothing else runs, and nothing is written.
3. If the files are there but the stamp cannot use one (an image that cannot be decoded, or a template that is password-protected, has no usable first page or cannot be read as a PDF), the dialog shows the same message as soon as the stamp finds it. When the dialog stamps ahead (for the preview, or for the fit warnings without pdf.js), that is before **Stamp** is pressed. Otherwise (above 10 MB on a computer, above {P3} MB on a phone or tablet), it is when **Stamp** is pressed, and nothing is written.
4. **Retry** reads the kit and its files again. When they are all usable, the dialog goes on as usual. **Edit kit…** closes the dialog and opens the kit editor. **Cancel** closes the dialog.
5. On a computer only, **Stamp without them** stamps without those files, as 0.2.x did. The result notice lists them with the texts of §2.6.
6. On a computer, the new-PDF notice's **Stamp** opens the dialog when a kit file is missing or cannot be used, as it does for a protected PDF.

#### Screens in 0.3.0

| Screen | Change on a phone or tablet | Key data shown |
| --- | --- | --- |
| Stamp dialog (modal) | Refusal for size and pages; the checks-skipped note and the no-pdf.js note; no **Overwrite original**; the kit files message (every platform, Flow 13) | The limit; the note; the files and their reasons |
| Kit editor (modal) | Vault pickers only; fits a phone screen | As on desktop |
| Settings tab | The "Offer to stamp new PDFs" and "Allow overwriting the original" rows show the synced value, disabled, with a note | The synced values |
| Notices | "Stamping… Keep Obsidian open until it is done." for every stamp; the paused notice | — |

#### State matrix in 0.3.0

| Screen | Empty | Loading | Error |
| --- | --- | --- | --- |
| Stamp dialog: start | — | "Checking the PDF…" (not shown for a PDF over the size limit) | Over {P1} MB → the size refusal, only **Close**, nothing read. Over {P2} pages → the page refusal, only **Close**, before the password step. Paused version → the paused notice and no dialog |
| Stamp dialog: kit files (every platform) | — | "Checking the PDF…", then the kit is read | A kit file missing or unusable → the kit files message, **Stamp** off, **Retry**, **Edit kit…** and **Cancel**; on a computer also **Stamp without them** |
| Stamp dialog: checks | The kit draws no band → no overlap check, as on desktop | "Checking pages for overlap… N of M", then the preview spinner, one after the other | Over {P3} MB → the checks-skipped note. pdf.js not available → the no-pdf.js note. **Stamp** is enabled in both cases |
| Stamp dialog: back from the background | — | The overlap check and the preview run again, as on opening | As on opening |
| Stamp dialog: stamping | — | "Stamping… Keep Obsidian open until it is done." notice for every stamp | As in 0.2.0 |

#### Messages in 0.3.0

`<size>` is the file size in MB with one decimal; `<limit>` is the limit as a whole number.

| Case | Text |
| --- | --- |
| Over the size limit | "This PDF is too large to stamp on a phone or tablet: <size> MB, and the limit is <limit> MB. Stamp it on a computer." |
| Over the page limit | "This PDF has <pages> pages. A phone or tablet can stamp up to <limit> pages. Stamp it on a computer." |
| Checks skipped | "Preview and overlap check are skipped on phones and tablets for PDFs over <limit> MB. Check the stamped file before you send it." |
| pdf.js not available | "Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it." |
| Paused | "Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected." |
| Stamping notice on a phone or tablet | "Stamping… Keep Obsidian open until it is done." |
| Kit files missing or unusable (every platform) | "Some files this kit uses are missing or cannot be used, so nothing can be stamped yet:", then one line per file, "<label>: <path> (<reason>)", then "If the vault is still syncing, wait and press Retry. Otherwise, press Edit kit… to fix the kit." `<label>` is "Logo", "Watermark image", "Letterhead" or "First-page letterhead". `<reason>` is "not in the vault on this device", "it could not be read", "the file is empty", "not a PNG or JPG file", "not a PDF file" or "it could not be read as a PNG or JPG file"; for a template that cannot be used, it is the reason of §2.6 ("it is password-protected", "its first page is empty", "it has no pages" or "it could not be read as a PDF") |
| Settings row "Offer to stamp new PDFs" on a phone or tablet | "When a PDF is created in the vault, show a notice that offers to stamp it. Computer only: on phones and tablets it has no effect and cannot be changed here." |
| Settings row "Allow overwriting the original" on a phone or tablet | "Adds an "Overwrite original" switch to the stamp dialog. Computer only: on phones and tablets the stamp always writes a new file, so this setting has no effect and cannot be changed here." |
| AES-256 file on a platform without Web Crypto (only if the spike finds one) | "This PDF's encryption needs a feature this device does not offer. Stamp it on a computer." |

## 3. Done when

- [x] Every v1 scope item in `PRD.md` maps to a flow and a screen.
- [x] All screens have empty, loading and error states.
- [x] Navigation is unambiguous.
- [x] Header `Status` is set to `Approved` with approver name and date (0.2.0 sections approved 2026-12-05).
- [x] 0.2.0: every user-facing scope item (F14, F15, F17 to F20, F22 to F24) maps to a flow (7 to 11) and a screen, with empty, loading and error states (§2.6). F16 (page geometry) and F21 (performance tests) have no flow of their own.
- [x] 0.2.0: §2.6 approved by the owner.
- [x] 0.3.0: every user-facing scope item (F27 to F30, F32 to F35) maps to Flow 12 or Flow 13 and a screen, with empty, loading and error states (§2.7). F31 (start-up) has no flow of its own.
- [x] 0.3.0: §2.7 approved by the owner (approved 2026-12-08).
