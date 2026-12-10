# PDF Brand Kit

PDF Brand Kit is an Obsidian plugin that stamps a reusable brand kit onto a PDF. A kit holds a logo, colors, a font choice, header and footer text, page numbers and an optional text or image watermark. It can also hold a letterhead (a PDF page drawn under or over every page) and a cover page. Kits are plain files in your vault. You export a note to PDF with the tool you already use, then run **Stamp with brand kit** on the PDF. The stamped copy is written next to the original, and the original's bookmarks, internal links and metadata are kept. Password-protected and digitally signed PDFs are supported, with the limits described below.

![The stamp dialog with the preview pager showing page 1 of 7, the cover page that the kit adds](docs/assets/stamp-dialog-cover-preview.png)

![The kit editor](docs/assets/kit-editor.png)

![A stamped page](docs/assets/stamped-page.png)

## Requirements

- Obsidian 1.13.0 or later.
- Obsidian on a computer, and from 0.3.0 on iPhone, iPad and Android phones and tablets. On phones and tablets the plugin stamps PDFs that are already in the vault, within the limits under [Phones and tablets](#phones-and-tablets).

## Install

- **Community plugins:** once the plugin is listed in the community directory, open Settings, Community plugins, Browse, search for "PDF Brand Kit" and install it.
- **Manually:** download `main.js`, `manifest.json` and `styles.css` from the latest release and copy them into `<vault>/.obsidian/plugins/pdf-brand-kit/`. Reload Obsidian and enable **PDF Brand Kit** under Settings, Community plugins.

### Verify a release

A GitHub Actions workflow builds each new release and attests `main.js`, `manifest.json` and `styles.css` with a build provenance attestation (a signed record, kept by GitHub, of which repository and workflow built the file). To check a downloaded file with the [GitHub CLI](https://cli.github.com/), sign in once with `gh auth login`, then run this in the folder that holds the file:

```bash
gh attestation verify main.js -R noah-tran/pdf-brand-kit
```

The check succeeds only when the file was built from this repository by the release workflow. Releases 0.1.0 to 0.1.2 were published before this workflow existed and have no attestation, so the check fails for them. See [ADR-0006](docs/decisions/0006-release-via-github-actions.md).

## Quick start

1. Open Settings, PDF Brand Kit, and choose **Create kit**. Enter a name and fill in the form that opens (logo, colors, header and footer text), then save. The first kit you create becomes the default kit.
2. Export a note to PDF with Obsidian's built-in **Export to PDF** or with your export plugin. Save the PDF inside the vault.
3. Run **Stamp with brand kit** on the PDF: right-click it in the file explorer and choose **Stamp with brand kit…**, or use the command palette. Check the preview and press **Stamp**.

The result is saved as `<name> (branded).pdf` in the same folder. On a computer, you can turn on **Offer to stamp new PDFs** in the settings to get a notice with a Stamp button whenever a new PDF appears in the vault.

### Margins and overlap

The default kit (header 4 mm and footer 5 mm from the page edge) fits Obsidian's built-in export with Default margins. If you add a logo or use Minimal or None margins, increase the export margins, turn on [Shrink content to make room](#making-room-content-shrink), or expect an overlap warning before stamping. If your export plugin prints its own header and footer, turn them off.

## Brand kits

Each kit is a folder under the kits root folder (default `Brand kits`):

```text
Brand kits/
  Client A/
    kit.md        # the settings, as note properties
    assets/       # logo, watermark image, letterhead PDFs and other files
    blocks/       # reusable text snippets
```

Because a kit is only files in the vault, it works in any synced folder (a cloud drive, a git repository and so on) and can be shared as a single file.

`kit.md` stores the kit in its properties. You can edit them in the kit editor or in Obsidian's Properties view. The text below the properties is free notes for people and is not stamped.

The kit editor has these sections: Identity, Logo, Colors, Font, Header, Footer, Page numbers, Watermark, Bands, First page, Pages, Make room, Letterhead and Cover. Each feature is described below.

**Kit format.** 0.2.0 writes kits as schema 2 (`brand-kit-schema: 2`), which adds 16 keys. A kit from 0.1.x (schema 1) opens as it is, with every new key at its default, which gives the 0.1 result. It is written as schema 2 the next time you save it in the kit editor. Plugin versions before 0.2.0 open a schema 2 `kit.md` read-only and refuse a schema 2 kit package. See the [kit schema](docs/TRD.md#53-kit-schema-v2).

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
| `watermark` | `false` | Add a watermark: diagonal text, or an image when `watermark-image` is set. |
| `watermark-text` | `DRAFT` | Watermark text. Placeholders are allowed. |
| `watermark-opacity` | `0.1` | 0 to 1. Applies to the text and to the image. |
| `watermark-angle` | `45` | Degrees, -360 to 360. Applies to the text and to the image. |
| `watermark-size` | `72` | Text size in points (4 to 200). Text only. |
| `watermark-color` | `#999999` | Watermark text color. Text only. |
| `watermark-image` | empty | PNG or JPG path inside the kit folder, normally under `assets/`, for example `assets/watermark.png`. When set, it replaces the text watermark. |
| `watermark-image-width-pct` | `50` | Image width as a percent of the visible page width (5 to 100). |
| `first-page-watermark` | `true` | Show the watermark (text or image) on page 1. |
| `band-top-mm`, `band-bottom-mm`, `band-left-mm`, `band-right-mm` | `4`, `5`, `18`, `18` | Distance from the page edge where the header, footer and logo are drawn (0 to 50 mm). |
| `first-page-header`, `first-page-footer`, `first-page-number` | `true` | Show the header, footer or page number on page 1. |
| `mirror-even-pages` | `false` | On even pages, swap the left and right text slots, the logo side and the side bands. |
| `shrink-content` | `false` | Scale the page content down so the header and footer bands stay free. |
| `shrink-top-mm`, `shrink-bottom-mm` | `0`, `0` | Space kept free at the top and at the bottom, measured from the page edge, in millimeters (0 to 100). `0` means automatic. |
| `letterhead` | empty | PDF path inside the kit folder, normally under `assets/`. Page 1 of that file is drawn on every page, and on page 1 too unless `letterhead-first` is set. |
| `letterhead-first` | empty | PDF path of a different letterhead for page 1. |
| `first-page-letterhead` | `true` | Draw a letterhead on page 1. |
| `letterhead-fit` | `fit` | `fit` or `stretch`: what to do when the template and the page differ in size. |
| `letterhead-layer` | `under` | `under` or `over`: draw the letterhead under or over the page content. |
| `cover` | `false` | Add a cover page before page 1. |
| `cover-title` | `{title}` | Cover title. Placeholders are allowed. |
| `cover-subtitle` | empty | Cover subtitle. Placeholders are allowed. |
| `cover-date` | `{date}` | Cover date text. Placeholders are allowed. |
| `brand-kit-schema` | `2` | Format version. Leave it as it is. |

### Placeholders

Header, footer, watermark and cover text can contain these placeholders. An unknown placeholder is printed as written, and the kit editor shows a warning.

| Placeholder | Value |
| --- | --- |
| `{title}` | The title of the matching note (its `title` property, else its file name), else the PDF's Title metadata, else the PDF file name. |
| `{date}` | Today's date, formatted with the kit's `date-format`. |
| `{file}` | The PDF file name without `.pdf`. |
| `{page}` | The current page number. Empty on the cover. |
| `{pages}` | The number of pages. |
| `{prop:key}` | The value of property `key` in the matching note. Empty when the property is missing. |

The matching note is the note with the same name in the same folder as the PDF, for example `Reports/Quarterly report.md` for `Reports/Quarterly report.pdf`.

With a cover page, `{page}`, `{pages}` and the page numbering count the pages of the PDF itself and leave out the cover.

### Per-note properties

Add these properties to the matching note to control the stamp for that PDF:

- `brand`: the kit to use, by kit name or folder name. Without it, the default kit is used.
- `brand-<key>`: overrides one kit value for this PDF. For example, `brand-watermark: false` turns the watermark off for this PDF, and `brand-header-right: Draft 2` changes the right header text. An empty text value clears that slot. A `brand-` property that is not in the table below, or whose value has the wrong type, is ignored.

These keys can be overridden:

| Property | Value | Overrides |
| --- | --- | --- |
| `brand-header-left`, `brand-header-center`, `brand-header-right` | text | The header slots. |
| `brand-footer-left`, `brand-footer-center`, `brand-footer-right` | text | The footer slots. |
| `brand-page-numbers` | `true` or `false` | Page numbers. |
| `brand-watermark` | `true` or `false` | The watermark. |
| `brand-watermark-text` | text | The watermark text. |
| `brand-first-page-header`, `brand-first-page-footer`, `brand-first-page-number` | `true` or `false` | The header, footer and page number on page 1. |
| `brand-first-page-watermark` | `true` or `false` | The watermark on page 1. |
| `brand-first-page-letterhead` | `true` or `false` | The letterhead on page 1. |
| `brand-shrink-content` | `true` or `false` | Shrink content to make room. |
| `brand-cover` | `true` or `false` | Add a cover page. |
| `brand-cover-title`, `brand-cover-subtitle`, `brand-cover-date` | text | The cover title, subtitle and date. |

File paths (the logo, the watermark image and the letterhead PDFs) and all other kit values cannot be overridden from a note.

The stamp dialog shows which kit was chosen and how many overrides were applied. It also lists any `brand-` properties of the note that this version does not use.

## Making room (content shrink)

When existing text sits where the header or footer goes, you can scale the page content down instead of stamping over it. In the kit editor, **Make room** has **Shrink page content**, **Space at the top (mm)** and **Space at the bottom (mm)**. The stamp dialog has a **Shrink content to make room** switch for the current stamp only. Its starting value is the kit's `shrink-content`, with the note property `brand-shrink-content` applied when the note has one.

- The whole page content is scaled down by one factor per page and centered, so it starts below the header band and ends above the footer band. The stamp itself (header, footer, logo, watermark) keeps its full size, and so does a letterhead.
- The page keeps its size. Nothing is reflowed: text only gets smaller. A typical factor is 0.88 to 0.95.
- Space at the top and bottom is automatic when it is `0`: room for the header or footer row the kit really draws, with a little clearance. A band the kit does not draw reserves nothing. A number of millimeters replaces the automatic space. It is measured from the page edge, so a value smaller than the automatic space lets the content run into the header or footer again. Use it, for example, to keep body text clear of a letterhead's artwork.
- Content that was hidden outside the original visible area stays hidden.
- Links and other annotations move with the content. Bookmarks, link targets and named destinations (names that links and bookmarks use to jump to a place in the PDF) point at the moved content.
- A page that would shrink below 50 % is left unchanged, with a warning that names the page.
- The overlap check takes shrink into account, so content that shrink moves clear of the bands no longer warns.

See [ADR-0007](docs/decisions/0007-shrink-content-with-a-wrapped-transform.md) for the details.

## Watermark

The kit editor's Watermark section has a text watermark and an optional image watermark.

- **Text:** a diagonal watermark with the kit's text, size, color, opacity and angle. Placeholders are allowed.
- **Image:** a PNG or JPG in the kit's `assets/` folder replaces the text. It is drawn at the center of the visible page, at the watermark angle and opacity, with a width of **Image width (% of page)** (5 to 100) of the visible page width. A PNG keeps its transparency. Choose **Choose from vault…** or, on a computer, **Import from disk…**: the image is copied into `assets/`. An image path outside `assets/` shows a warning, because a kit export would leave that file out. If the image is missing or cannot be read, the dialog names it and does not stamp (see [Missing kit files](#missing-kit-files)).
- **Watermark on the first page:** turn it off to hide the watermark (text or image) on page 1 only. A note can do the same with `brand-first-page-watermark`.

A kit without an image keeps the 0.1 text watermark unchanged. The watermark is drawn over the letterhead and the page content, and the cover page gets it too when the watermark is on.

## Odd and even pages

For printing on both sides of the paper, turn on **Mirror left and right on even pages** in the Pages section (`mirror-even-pages`). On even pages the left and right header and footer slots swap, the logo moves to the other side and the left and right side bands swap. Center text does not change. Odd and even follow the PDF's own page numbers, so a cover page does not shift them.

## Letterhead

A letterhead is a page of a PDF, such as a design with a logo, an address bar and footer artwork, that is drawn on every page of the stamped PDF. It stays vector-sharp and is embedded once per template, so the file does not grow with every page.

![A stamped page with a letterhead: a blue banner with the studio name at the top and an address line at the bottom, drawn behind the page text](docs/assets/letterhead-stamped-page.png)

In the kit editor's **Letterhead** section:

- **Letterhead PDF:** the template for every page. Pick a PDF from the vault or, on a computer, from disk; it is copied into the kit's `assets/` folder. Only page 1 of the file is used. The editor shows the template's size and page count, for example "A4 portrait (210 × 297 mm), 1 page".
- **First-page letterhead PDF:** an optional second template for page 1. Without it, page 1 uses **Letterhead PDF**.
- **Letterhead on the first page:** turn it off for no letterhead on page 1. A note can do the same with `brand-first-page-letterhead`.
- **When sizes differ:** **Fit** (the default) scales the template to fit the page and centers it, without distortion. **Stretch** fills the visible page. Either way the template's own rotation and crop box (the visible area the PDF defines for the page) are honored.
- **Layer:** **Under the content** (the default) draws the letterhead before the page content. Choose **Over the content** for scans and for PDFs with an opaque page background, which would hide a letterhead drawn under them. An "over" letterhead is still drawn under the watermark, header and footer.

Rules and limits:

- The editor refuses to save a template that is missing, password-protected, empty on its first page, or unreadable, and shows the reason next to the picker. A template that becomes unusable later (for example a file changed outside the editor) stops the stamp, and the dialog names it and the reason (see [Missing kit files](#missing-kit-files)). A template you just picked that cannot be used is removed from `assets/` at once, the field is cleared and a notice gives the reason; a file already in the kit keeps its error next to the picker.
- If the template's proportions differ from the page, one warning names the affected pages.
- Content shrink does not scale the letterhead. To keep body text clear of the letterhead's art, turn on Make room and set the space at the top and bottom.
- The cover page never gets a letterhead.
- The letterhead is marked as an artifact (see [Tagged PDFs](#tagged-pdfs)), and the template's own structure tags are removed, so screen readers and the PDF's tags are not affected by it.
- Links and form fields inside a template are not kept.
- Signed and password-protected PDFs work with a letterhead.
- Kit export and import carry the letterhead PDFs.

See [ADR-0008](docs/decisions/0008-letterhead-pdf-asset-drawn-under-each-page.md) for the details.

## Cover page

Turn on **Add a cover page** in the kit editor's **Cover** section (`cover`) to add one page before page 1. A note can turn it on or off with `brand-cover`.

- **Contents:** the kit's logo (unless its position is **No logo**), a title, a subtitle and a date. The title (default `{title}`) is large and bold, wraps over several lines and shrinks to fit; a title that is still too long is cut with an ellipsis. The subtitle is optional. The date (default `{date}`) sits near the bottom. All three accept placeholders; a note can set them with `brand-cover-title`, `brand-cover-subtitle` and `brand-cover-date`.
- **Size:** the cover has the visible size of the PDF's first page.
- **No header, footer, page number or letterhead.** It gets the watermark when the watermark is on.
- **Numbering:** page numbers, `{pages}` and even-page mirroring count the PDF's own pages, so the first original page is still page 1. The "first page" options (`first-page-header` and the others) mean the PDF's own first page.
- **Page labels:** a PDF viewer shows "Cover" for the new page, then the PDF's own labels (1, 2, 3, …). If the PDF has page labels in a nested form, they are left alone and the dialog warns about it.
- Bookmarks, links and named destinations (names that links and bookmarks use to jump to a place in the PDF) keep their targets.
- The stamp dialog says "Adds a cover page" when the cover will be added. The preview counts the cover: the cover is page 1 of the preview and the PDF's first page is page 2. Warnings keep the PDF's own page numbers, and a page link in an overlap warning still shows the right page.
- A signed PDF keeps its original bytes (see [Signed PDFs](#signed-pdfs)). A protected PDF whose owner does not allow inserting pages is stamped without the cover, and the dialog says so.

See the [cover page design](docs/TRD.md#559-cover-page-f23).

## Checking the result

### Preview pager

The stamp dialog previews the stamped PDF, any page of it. Use the arrow buttons under the preview (Previous page and Next page, with "Page 2 of 41" between them). The page numbers in overlap warnings are links that show that page. Changing the kit or the shrink switch stamps again and keeps the current page when it still exists. Note properties are read when the dialog opens, so close and reopen it after you change them.

The preview is skipped for PDFs larger than 10 MB (on phones and tablets, see [Phones and tablets](#phones-and-tablets)). If the preview cannot be drawn, the dialog shows "Preview unavailable" and you can still stamp.

### Overlap check

Before you stamp, the plugin looks for existing text where the header, footer or logo will be drawn. It reads every page, within a time budget of 10 seconds.

![The stamp dialog warning that existing text overlaps the header band on pages 1 to 4 and the footer band on pages 1, 2 and 4, with the Stamp anyway button](docs/assets/overlap-warning-dialog.png)

- The dialog shows progress ("Checking pages for overlap… 12 of 40") and a **Skip check** link. **Stamp** stays disabled until the check ends.
- If the time runs out, the dialog shows "Checked 85 of 300 pages (time limit). Later pages were not checked." If you press **Skip check**, it shows "Overlap check skipped after 12 of 40 pages." Either way, the pages that were read are still checked.
- Warnings are grouped per band with a page list, for example "Existing text overlaps the header band on pages 1–3, 9." You can stamp anyway.
- The check follows your settings: the first-page options, mirrored even pages and content shrink. A kit that draws no header or footer skips the check.
- **Stamp** on the new-PDF notice runs the same check and opens the dialog when there is an overlap.

### Header and footer fit

The stamp also checks its own header and footer. If the items of a row (the left, center and right text, and the logo) overlap each other or run past the page edge, for example because of a long `{title}` or `{file}` or on a narrow page such as A6, the dialog shows one warning per band with a page list: "Header items overlap or run past the page edge on pages 1–4. Shorten the text or use a smaller font size." The page numbers are links that show that page. Nothing is moved or shortened. Text width is measured as it is drawn, without kerning. For a PDF whose preview is skipped (over 10 MB on a computer; on phones and tablets, see [Phones and tablets](#phones-and-tablets)), and for **Stamp** on the new-PDF notice when it stamps without opening the dialog, the warning appears only in the result notice.

### Missing kit files

If a file the kit uses (the logo, the watermark image or a letterhead) is not in the vault, is empty, or cannot be read, the dialog names it, says why, and does not stamp. This often means that sync has not brought the file to this device yet: wait, then press **Retry**. Otherwise, press **Edit kit…** to pick the file again or clear the field. On a computer you can also press **Stamp without them** to stamp without those files, as earlier versions did; the result notice lists them.

## Password-protected PDFs

The stamp dialog can stamp a PDF that needs a password to open.

![The password step of the stamp dialog, with a password field, the message Wrong password and an Unlock button](docs/assets/password-step-dialog.png)

1. The dialog asks for the password ("This PDF is password-protected. Enter its password to stamp a copy. The password is used for this stamp only and is never saved.") and shows only that step until you press **Unlock**. A wrong password shows "Wrong password." and you can try again.
2. The PDF is unlocked in memory and stamped like any other. The password and the decrypted content are used for this stamp only. They are never saved and are forgotten when the dialog closes. The preview and the overlap check read the unlocked copy, so Obsidian's PDF viewer never receives the password.
3. A PDF that opens without a password but has restrictions, for example on printing or copying (an owner password only), skips the password step.

**Keep password protection** is on by default. The branded copy is then saved with AES-256 encryption, the same open password and the same restrictions as the source. The result notice says "(password-protected)" when the copy needs a password to open. A PDF with owner restrictions only has no open password, so its protected copy says "(restrictions kept)" instead.

- **Owner password rule.** If the password you typed is the PDF's owner password and the PDF also has an open password, the dialog asks you to choose a new open password for the branded copy, so the owner password is not handed on to the people who receive the copy. The new password may not equal the owner password or look the same to the PDF's own password check (which reads only the first characters of a long password). Every protected copy gets a random owner password that is never stored or shown.
- **Restrictions stay.** A PDF that restricts printing, copying or other uses always stays protected: the switch cannot be turned off, and the dialog says why. You can turn protection off only for a PDF that restricts nothing.
- **Permissions per feature.** Each feature respects its own permission. Stamping needs the "modify" permission: a PDF whose owner forbids changing content is refused before any password is asked ("The owner of this PDF does not allow changes, so it cannot be stamped."). Content shrink also needs the "annotate" permission, because it moves annotations; without it, shrink is off and the dialog says so. The cover also needs the "assemble" permission, because it inserts a page; without it, the PDF is stamped without a cover and the dialog says so.
- **Unsupported encryption.** A PDF that uses an encryption method the plugin cannot open (for example certificate-based encryption) is refused with a message, and nothing is written.
- **Nothing is written if protection fails.** If the branded copy cannot be protected, or the check of the protected file fails, the plugin writes nothing and says "Could not protect the branded copy, so nothing was written."
- **Always a new file.** A protected PDF is never overwritten, so the protected original stays as it was.
- The new-PDF notice skips protected PDFs.

See the [design notes](docs/TRD.md#554-password-protected-pdfs-f17).

## Signed PDFs

The stamp dialog detects digital signatures and certification, without changing the file.

- **The warning.** "This PDF is digitally signed. The stamp is added as a change after signing, so signature checks will report that the document was modified after it was signed. The original file is not changed." A certified PDF says "This PDF is certified. Stamping breaks the certification." The warning cannot be dismissed.
- **Stamp anyway.** The Stamp button reads **Stamp anyway**. Stamping a signed PDF is always your choice: the signatures are not removed or edited.
- **A new file only.** A signed PDF is stamped to a new file and never overwrites the original, so the signed original is kept. **Overwrite original** is disabled for it. Stamp on the new-PDF notice opens the dialog instead of stamping right away.
- **An incremental update.** The stamp is saved as an incremental update: the output starts with the original file byte for byte and the stamp is appended after it. The signed revision stays intact, and signature tools report the document as modified after signing. A cover page and a letterhead also work with signed PDFs.
- A PDF that is both signed and password-protected is rewritten as a whole, so its signature is no longer valid ("Stamping makes the signature invalid.").
- Unsigned PDFs are rewritten as before.

See the [design notes](docs/TRD.md#555-signed-pdfs-f20).

## Tagged PDFs

The stamp's own drawing (header, footer, page numbers, logo, rule, watermark and letterhead) is marked as an artifact. Screen readers and tagged-PDF tools skip it, and a tagged PDF keeps its structure tree. The text of a generated cover page is not tagged (see Limitations).

## Phones and tablets

From 0.3.0, PDF Brand Kit works in Obsidian on iPhone, iPad and Android. You stamp a PDF that is already in the vault, with a kit in the vault: long-press the PDF in the file explorer and choose **Stamp with brand kit…**, or use a stamp command. Password-protected and signed PDFs, the letterhead, the cover and every other kit setting work as on a computer, and so do the kit editor, kit export and import, and content blocks.

- **Limits.** A phone has less memory than a computer, and a stamp that runs out of memory makes the app reload. So on phones and tablets, a PDF larger than 10 MB or with more than 200 pages is not stamped. <!-- device numbers: set without device measurement for 0.3.0; revisit after task 12.1 --> The dialog says so before it reads the file (for the page count, before it asks for a password). Stamp such a PDF on a computer.
- **Preview and overlap check.** For PDFs larger than 5 MB, the dialog skips the preview and the overlap check and says so. Check the stamped file before you send it. On a device where the plugin cannot use Obsidian's PDF reader, the dialog says that the preview and the overlap check are not available, and you can still stamp. <!-- device numbers: set without device measurement for 0.3.0; revisit after task 12.1 -->
- **On a computer only:** **Stamp a PDF from disk…**, picking a logo, image, letterhead or kit file from outside the vault, and the settings **Offer to stamp new PDFs** and **Allow overwriting the original**. On a phone or tablet those two settings have no effect and cannot be changed: a PDF that sync brings in does not show a notice there, and the stamp always writes a new file. On your computer they keep working.
- **Kit files and sync.** If a kit's logo, watermark image or letterhead has not reached the device yet, the dialog names it and does not stamp. Wait for sync, then press **Retry**.
- **Switching apps.** If you switch to another app while the dialog checks the PDF, the check and the preview stop to save memory and start again when you come back. A stamp that has started goes on, but keep Obsidian open until it is done: if the system closes Obsidian meanwhile, the stamp is lost. The original is never changed on a phone or tablet.
- **Synced vaults.** If your vault syncs its plugin folder (`.obsidian/plugins`), updating the plugin on a computer also turns it on on your phones and tablets at their next start. Use the same plugin version on every device (see [Compatibility](#compatibility)). The plugin's settings sync too, and a change made on one device is used on the others without a restart.
- **Starting Obsidian.** The plugin reads no file when Obsidian starts. It works only when you run a command.

## Commands

All commands appear in the command palette under "PDF Brand Kit".

| Command | What it does |
| --- | --- |
| Stamp current PDF with brand kit… | Opens the stamp dialog for the PDF you are viewing. |
| Stamp a PDF… | Choose a PDF from the vault, then open the stamp dialog. |
| Stamp a PDF from disk… | Choose a PDF anywhere on your computer; the stamped copy is saved in a vault folder you choose. Computer only. |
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

A content block is a Markdown note in a kit's `blocks/` folder, for example a disclaimer or a signature line. **Insert content block…** lists the blocks and inserts an embed such as `![[Brand kits/Client A/blocks/disclaimer]]` at the cursor. Choose **New block…** to create a block note with placeholder text in the default kit (or, without one, the first kit). Blocks show in reading view, and editing a block updates every note that embeds it. Whether an export includes embedded content depends on the export tool.

## Sharing kits

**Export brand kit to file…** writes one file, `<kit name>.brandkit.json`, to the vault root. It holds the kit properties, the notes text, the files in `assets/` (the logo, the watermark image and the letterhead PDFs) and the notes in `blocks/` (up to 20 MB). Send the file to someone else, or put it in another vault. A kit over 20 MB, or with a file name the importer would refuse, is not exported. The export notice names files that were left out because they are missing or outside the `assets/` folder.

**Import brand kit from file…** reads a `.brandkit.json` file from the vault or, on a computer, from disk. If a kit with the same name already exists, you can **Replace** it or **Keep both**. Replacing keeps the existing kit's folder name, so a default kit or a `brand` property that points to it keeps working.

A package from 0.2.0 carries kit schema 2. Plugin versions before 0.2.0 refuse it.

## Importing Rhino PDF Export themes

**Import Rhino PDF Export theme…** lists the themes in `.obsidian/rhino-pdf-themes.json` (when that file exists) and any JSON theme file in your vault, or, on a computer, lets you pick a file from disk. Each chosen theme becomes a kit. These fields are converted:

- colors (primary and accent become the primary and secondary colors),
- the logo, which is copied into the kit when the file exists in your vault, and the logo height,
- header and footer text, and the page number format,
- watermark text, color, opacity, size and rotation,
- placeholders: `{fm.KEY}` becomes `{prop:KEY}` and `{filename}` becomes `{file}`.

Fields the importer does not convert, such as cover page, table of contents, body fonts and page margins, are not imported. A notice lists them after the import. Rhino PDF Export shows its header from page 2, so imported kits hide the header on page 1.

## Settings

- **Kits root folder:** the vault folder that holds the kits. Default `Brand kits`.
- **Default kit:** used when a PDF has no `brand` property.
- **Output name suffix:** added to the stamped file name. Default: a space and "(branded)".
- **Offer to stamp new PDFs:** show a notice with a Stamp button when a PDF is created in the vault. Computer only: on phones and tablets this setting has no effect.
- **Allow overwriting the original:** adds an **Overwrite original** switch to the stamp dialog. Computer only: on phones and tablets this setting has no effect, and the stamp always writes a new file. The original is replaced. A temporary `.brandkit-backup` copy of the original is kept only until the write has succeeded, then moved to the trash, following Obsidian's **Deleted files** setting. The switch is disabled for signed and password-protected PDFs, which are always stamped to a new file.

## Compatibility

Kits, `.brandkit.json` packages and note properties written by any released version are read by later versions and migrated in memory; nothing is written back until you save.

- A version of the plugin opens a kit made with a newer version read-only, and can still stamp with it. Update the plugin on every device that uses the vault, so that you can edit such a kit.
- **Duplicate** and **Export** keep every value of a kit made with a newer version, including settings this version does not know (the YAML quoting, list style and comments may change). **Import** refuses a kit package made with a newer version.
- Older versions ignore `brand-*` properties they do not know. New overridable properties are always named `brand-` followed by the kit key.
- Phones and tablets (from 0.3.0) read and write the same kits as computers. A phone on 0.3.0 and a computer on 0.2.x can share a vault.

## Limitations

- **No Unicode fonts.** Text uses the standard PDF fonts (Helvetica, Times, Courier) with Western European characters (Windows-1252, "WinAnsi": Latin letters with accents, €, curly quotes, dashes). Any other character, such as Cyrillic, Greek, CJK, Thai, Arabic or Vietnamese letters outside that set, is replaced with `?`, and the stamp dialog shows a warning. Custom fonts are not supported. This applies to the cover page too.
- **One logo.** A kit has one logo. The header, the footer and the cover page use the same image. With **Logo position** set to **No logo**, the cover has no logo either.
- **Template links are not kept.** Links and form fields inside a letterhead template are not carried over; only its drawing is.
- **Very large letterhead templates are refused.** A template page whose unpacked drawing instructions are over 32 MB counts as unreadable: the kit editor refuses such a template, and the stamp stops and names it (see [Missing kit files](#missing-kit-files)); on a computer, **Stamp without them** stamps without it. The same applies to a page whose drawing instructions use more than 4 filters (packing steps) in one stream, or are split into more than 32,768 streams. The limit counts those instructions only, not images and not the file size. A normal letterhead is a few hundred KB.
- **The preview has no memory limit on a template's images and nested drawings.** The 32 MB limit does not cover images or drawings nested inside the template. The preview of the stamped PDF decodes them as they are, so a very large or malicious template can use a lot of memory there.
- **Structure tags in nested drawings of a letterhead template are not removed.** The plugin removes the structure tags of the template's own page content. Tags inside drawings nested in the template (form objects) are left as they are.
- **Layers of a letterhead template always show.** A template can have optional-content layers (parts that can be switched on and off). The plugin keeps them but does not add them to the stamped PDF's layer list, so a viewer shows them.
- **A letterhead under the content can be hidden.** A page with an opaque background, such as a scan, covers a letterhead drawn **Under the content**. Choose **Over the content** for such PDFs.
- **The overlap check has a time limit.** It reads pages for up to 10 seconds. After that, the later pages are not checked and the dialog says how many pages were checked. **Skip check** ends it earlier. A long PDF can therefore still have overlapping text on pages that were not checked.
- **Signed PDFs no longer validate as unmodified.** The stamp is an added change after signing, so a signed PDF no longer passes signature validation as unmodified. Viewers report that the document was changed after it was signed (for a signed and password-protected PDF, the signature is invalid). The signature itself is not removed, and the signed original is always kept.
- **Some protected PDFs cannot be stamped.** A PDF whose owner forbids changing content, or that uses an unsupported encryption (for example certificate-based), is refused and nothing is written.
- **Content shrink does not reflow.** The page content gets smaller, down to 50 %; a page that would need more is left unchanged with a warning.
- **The cover is not tagged.** The generated cover page's text is not marked up for screen readers.
- **Very small pages and the cover.** The cover's sizes are fixed (a 25 mm logo, a 28 pt title, a 14 pt subtitle). On a very small page (A6 landscape and smaller), a long subtitle can reach the date.
- **Page placeholders on the cover.** A watermark or a cover subtitle that uses `{page}` or `{pages}` is printed on the cover too: `{page}` is empty there and `{pages}` is the PDF's own page count, so "Page {page} of {pages}" reads "Page of 12".
- **Header and footer keep their size on very large pages.** The text size is in points and the margins are in millimeters, so on a very large page (A0) the header and footer are small compared with the page.
- **Stamping a stamped file adds another cover.** The plugin does not recognize a PDF it has stamped before. Stamping it again adds a second cover (and draws the header, footer and watermark again).
- **Some characters in passwords of older files.** For protected PDFs that use RC4 or AES-128 encryption, a password with characters outside Latin-1 (for example €, curly quotes, dashes, Cyrillic or CJK) may not be accepted: the dialog shows "Wrong password." AES-256 files written by current tools are not affected.
- The plugin stamps existing PDFs. It does not render Markdown itself.
- Damaged or truncated PDFs are rejected with a message, and nothing is written.
- On a computer, the preview is skipped for PDFs larger than 10 MB, and stamping still works. Phones and tablets have lower limits (see below).
- The stamp is drawn over the page (a letterhead under the page content, unless you choose **Over the content**). If the PDF already has text in the header or footer area, the dialog warns about the overlap and you can stamp anyway or shrink the content.
- **Phones and tablets.** PDFs over 10 MB or 200 pages cannot be stamped there, and above 5 MB there is no preview or overlap check. Files from outside the vault, the new-PDF notice and **Overwrite original** are for computers only. If the system ends Obsidian during a stamp, for example for lack of memory or while it is in the background, the stamp is lost and the original is unchanged. A kit file that sync delivered only in part may not be caught before the stamp. See [Phones and tablets](#phones-and-tablets). <!-- device numbers: set without device measurement for 0.3.0; revisit after task 12.1 -->
- Obsidian 1.13.0 or later (`minAppVersion` 1.13.0). Older Obsidian versions keep the last release that supports them.

## Disclosures

- **No network use.** The plugin makes no network requests, has no account, no telemetry and no self-update. `npm run build` fails if the bundle contains a network API.
- **Files outside the vault (desktop only).** **Stamp a PDF from disk…** reads a PDF that you pick with a file picker from anywhere on your computer, and the stamped copy is written into a vault folder you choose. The same picker is used to import a logo, a watermark image, a letterhead PDF, a Rhino theme file or a kit file from disk. Nothing outside the vault is written or changed.
- **Files inside the vault.** Stamping writes a new PDF next to the original. On a computer, with **Allow overwriting the original** on, the original is replaced and a temporary `.brandkit-backup` copy of the original is kept only until the write has succeeded, then moved to the trash, following Obsidian's **Deleted files** setting. Kit export writes a `.brandkit.json` file to the vault root. Picking a logo, watermark image or letterhead copies it into the kit's `assets/` folder. When the kit editor closes, a copy that the saved kit does not use (the editor was cancelled, or another file was picked) is moved to the trash, following Obsidian's **Deleted files** setting; so is a letterhead pick that was rejected, at once. A file that was already in `assets/` is never removed.
- **Passwords.** The password of a protected PDF is used in memory for one stamp. It is not saved and not written to any file, and it is forgotten when the stamp dialog closes. The unlocked copy of the PDF is also kept only in memory.
- **A mark in stamped PDFs.** From 0.2.1, every page the plugin stamps, and the cover it adds, carries an invisible mark in the page content (`/PDBK_Stamp`), so that a later version can recognize pages it has already stamped. The mark only says that the page was stamped with this plugin and whether it is the cover. It contains no kit name, file name, folder, date, plugin version or anything else from your vault, and the PDF's document properties are not changed. Tools that rebuild a PDF may remove the mark.
- **Hidden vault files.** The Rhino theme import reads `.obsidian/rhino-pdf-themes.json` in your own vault if it exists. On a computer, it can also read a theme file that you pick from disk.

## Third-party software

PDF Brand Kit bundles these libraries in `main.js`. Each is under the MIT License. The copyright notices and the license text are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

| Package | License | Copyright |
| --- | --- | --- |
| [`@cantoo/pdf-lib`](https://github.com/cantoo-scribe/pdf-lib) | MIT | 2019 Andrew Dillon |
| `culori` | MIT | 2018 Dan Burzo |
| `fflate` | MIT | 2026 Arjun Barrett |
| `node-html-better-parser` | MIT | 2019 Tao Qiufeng |
| `html-entities` | MIT | 2021 Dulin Marat |

The last four are dependencies of `@cantoo/pdf-lib`. `@cantoo/pdf-lib` also contains code under the Apache License 2.0 (parts ported from pdf.js and XPDF) and an sRGB color profile; their notices are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) too. The preview and the overlap check use the copy of pdf.js that ships with Obsidian.

## Development

Requires Node 22 and Obsidian 1.13.0 or later.

```bash
npm install          # CI: npm ci
npm run dev          # esbuild watch: writes main.js with inline source maps
npm test             # Vitest (core, importers, guards, then performance tests)
npm run build        # tsc --noEmit, esbuild production, then check:no-network and check:mobile-syntax
npm run typecheck
npm run lint:install  # once: installs the isolated lint tooling in tools/lint
npm run lint         # eslint-plugin-obsidianmd, the rules of the Obsidian plugin review
npm run gen:compat -- <rev> --version <x.y.z>   # release step: writes test/fixtures/compat/<version>/ from a git revision
npm run check:skew    # release step, after gen:compat: every earlier release reads the newest compatibility corpus kit
```

To try the plugin in a test vault, build it, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/pdf-brand-kit/`, and enable it. The project documents are in [docs/](docs/00-START-HERE.md): the product requirements ([PRD](docs/PRD.md)), flows ([APP-FLOW](docs/APP-FLOW.md)), architecture ([TRD](docs/TRD.md)), plan ([IMPLEMENTATION-PLAN](docs/IMPLEMENTATION-PLAN.md)), tests ([TESTING-GUIDE](docs/TESTING-GUIDE.md)) and decisions ([docs/decisions](docs/decisions/README.md)). The folder map is in [docs/00-START-HERE.md](docs/00-START-HERE.md#folder-map). Coding agents follow [AGENTS.md](AGENTS.md).

## License

Copyright (C) 2026 Noah Tran

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the [LICENSE](LICENSE) file (GNU GPL version 3) for details.

The libraries bundled in `main.js` keep their own licenses (MIT, plus the Apache-2.0 code and the sRGB profile inside `@cantoo/pdf-lib`; the small tslib helpers are 0BSD and need no notice); see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
