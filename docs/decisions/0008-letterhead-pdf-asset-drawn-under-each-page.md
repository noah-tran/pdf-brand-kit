# ADR-0008: Letterhead as a PDF asset drawn under each page

- **Date:** 2026-12-05
- **Status:** Accepted
- **Revised:** 2026-12-06 (owner-approved) to match the shipped code

## Context

Users want their documents to look printed on their organization's letterhead: a page designed elsewhere (logo, address bar, footer art, sometimes a colored side band), often with a different design for the first page ([PRD §5](../PRD.md#5-release-020), F22). The kit must store the template so it syncs and is shared like the logo, and the stamp must draw it on every page of PDFs of any size and rotation.

Constraints:

- Kit files stay plain files in the vault; `.brandkit.json` keeps `formatVersion` 1.
- Pure core and `@cantoo/pdf-lib` only; no new dependency.
- Our own text still uses the standard PDF fonts ([ADR-0002](0002-english-only-standard-fonts.md)). A template brings its own embedded fonts; they are drawn as they are, which is fine.
- The output must not grow by one copy of the template per page.

Evidence: an experiment on 2026-12-05 ([TRD §5.1](../TRD.md#51-library-feasibility), item 9) drew a template stored with `/Rotate 90` and a CropBox under an A4 page, a Letter page (size mismatch) and two rotated pages (`/Rotate 90` and `270`). pdf.js showed the template upright at the expected positions on all four pages.

## Decision

**Storage.**

- Kit key `letterhead` holds the template for later pages, and for page 1 when no first-page template is set. Kit key `letterhead-first` holds the template for page 1. Both are paths, relative to the kit folder, to a PDF file; `""` means none. `first-page-letterhead: false` removes the letterhead from page 1.
- The kit editor copies a picked file into the kit's `assets/` folder, as it does for the logo. A path must be a safe relative path that ends in `.pdf`.
- Only the first page of a template file is used.
- The template file must open without a password, and its first page must have content. The editor checks both and shows an inline error.
- `.brandkit.json` already carries every file under `assets/`, so templates travel without a format change: `formatVersion` stays 1 (the package's `kitSchema` becomes 2).

**Drawing.**

- Per stamp, each template is loaded once (strictly: a damaged file is not repaired into a template that lost content) and turned into one Form XObject that every page references. The stamp builds the form by hand (`embedLetterhead` in `src/core/letterhead.ts`); it does not call the library's `embedPage`. The form's box is the template page's effective box, CropBox ∩ MediaBox, moved to the origin.
- The form is made from sanitized content, not from a copy of the template page:
  - Only page 1's content and resources are kept. Its other entries (annotations, thumbnails, structure entries) are dropped before anything is copied, so nothing of the template's page tree reaches the stamped file.
  - The content streams are decoded and joined, then cleaned by `cleanTemplateContent` (`src/core/template-content.ts`): every structure mark (`BMC` or `BDC` with its `EMC`) is removed except optional content (`/OC … BDC`), and `q`/`Q` and marked content are balanced. A tagged template (most office exports are) would otherwise bring marked-content ids that clash with the page's own, and tagged content inside our `/Artifact`. A template that draws nothing after the cleaning counts as empty.
  - Only the resources are copied into the stamped document, and the cleaned content is compressed into the form's own stream. The template's own content stream does not stay in the output.
- For each target page, one matrix chains four steps: form space → template user space (undo the XObject's offset) → template visual space (undo the template's `/Rotate`, which embedding ignores) → fit into the target's visible page → target user space (`toUser`, which honors the target's CropBox and `/Rotate`).
- Fit mode `letterhead-fit`:
  - `fit` (default) scales uniformly and centers, so nothing is distorted. An A4 template on a Letter page is scaled to about 94 % and leaves narrow side gaps.
  - `stretch` fills the page exactly and distorts the aspect slightly.
  - When the aspect ratios differ by more than 1 %, the stamp reports it once.
- Layer `letterhead-layer`:
  - `under` (default) inserts `q`, the matrix as `cm`, the XObject (`Do`) and `Q` as a new stream at index 0 of `/Contents`, before everything else on the page.
  - `over` draws the same operators first in the stamp, on top of the page content but under the watermark, header and footer. This is for PDFs that paint an opaque page background, such as scans.
- The letterhead drawing is marked as an artifact (`/Artifact BMC … EMC`), so screen readers skip it in tagged PDFs. The template's own structure marks were removed when its content was cleaned (see above).
- Content shrink ([ADR-0007](0007-shrink-content-with-a-wrapped-transform.md)) does not scale the letterhead. The manual shrink reserves are how users keep body text clear of the template's header and footer art.
- The generated cover page never gets a letterhead.

**Limits on a template (it is untrusted input).** A compressed stream can inflate a thousandfold, so a small file can ask for gigabytes. Reading a template is bounded and fails closed:

- **32 MB of decoded content** (`MAX_TEMPLATE_CONTENT`), as one budget for the whole page. It counts what the page's content streams decode to, in every stage of every filter chain. The decoders of a chain share the budget, so what one stage has been given counts against the others. The limit is enforced where a decoder asks for its output buffer, so the memory is refused before it is allocated (a buffer is a power of two, so memory use can reach twice the budget).
- **At most 4 filters** in the chain of one content stream (`MAX_FILTERS`). Real files use one or two.
- **Each content stream is charged 1 KB** on top of its bytes (`CONTENT_STREAM_COST`), so a page that lists one small stream many times cannot cost more than the budget: the cap allows at most 32768 streams (32 MB / 1 KB).
- **Fail closed.** A template over any limit, a content entry that is not a stream, and a filter chain that cannot be limited (a library whose decoders are no longer built the way the cap expects; canary 5 in `test/library-canary.test.ts` pins this) are all skipped as unreadable, like any other template that cannot be used. The kit editor refuses to save such a template, and the stamp skips it with a warning.
- The limit counts the page's own drawing instructions only. Images and drawings nested in the template (Form XObjects) are copied as they are and are not counted; the preview (pdf.js) decodes them without this limit.

**Accepted limits.** Links and form fields inside the template are not carried over (the form takes only the page's content and resources). Only page 1 of a template is used. Structure marks inside forms nested in the template are not removed (the cleaning reads the page's own content only). Optional-content layers of a template are kept as they are; the stamped PDF does not declare them, so a viewer shows them. A kit whose files exceed the 20 MB package limit cannot be exported.

## Alternatives considered

1. **Store the letterhead as an image (PNG):** simple to draw, but blurry when printed, large at print resolution, and its text is no longer text. Rejected.
2. **Store the template inside `kit.md` (base64 in the frontmatter):** one file to sync, but it breaks the Properties UI and makes every kit diff unreadable. Rejected.
3. **Copy the template's content stream into every page:** no XObject, but the output grows with every page and resource names can clash. Rejected.
4. **The library's `embedPdf(bytes)` and `embedPage` shortcuts:** `embedPdf` loads with default options (a protected template fails with a generic error) and always uses the MediaBox. `embedPage` with the effective box fixes that, but it copies the whole template page: the template's content stream stays in the output next to the form's own copy, annotations and structure entries come along, the template's tags clash with the page's own, and nothing limits how far a stream inflates. Rejected in favor of loading the template ourselves, sanitizing its content and building the Form XObject by hand.
5. **Make the template the base page and draw the content page on top of it as a Form XObject:** natural layering, but it rebuilds every page and breaks the links, form fields and tagged structure of the content. Rejected.
6. **One template file with two pages (page 1 for the first page, page 2 for later pages):** one key fewer, but less discoverable, and awkward when the two designs come as separate files. Rejected for 0.2.0; it can be added later as a convenience.

## Consequences

- **Positive:** letterheads stay vector-sharp; templates travel with the kit and its package without a format change; the output grows by one copy of each template, not one per page; rotated, cropped and mixed-size pages work.
- **Negative / Trade-offs:** `under` is invisible on PDFs that paint an opaque full-page background (scans), so users must choose `over` there; a size mismatch gives side gaps (`fit`) or a slight distortion (`stretch`); links inside the template are lost; a template over the limits is refused even when a viewer could open it; the plugin maintains its own content cleaning and form building instead of using the library's `embedPage`, and a library update must pass canary 5.
