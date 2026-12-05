# ADR-0008: Letterhead as a PDF asset drawn under each page

- **Date:** 2026-12-05
- **Status:** Proposed

## Context

Users want their documents to look printed on their organization's letterhead: a page designed elsewhere (logo, address bar, footer art, sometimes a colored side band), often with a different design for the first page ([PRD §5](../PRD.md#5-release-020-draft-for-approval), F22). The kit must store the template so it syncs and is shared like the logo, and the stamp must draw it on every page of PDFs of any size and rotation.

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

- Per stamp, each template is loaded once and embedded once with `embedPage(templatePage, effectiveBox)`, where the effective box is the template page's CropBox ∩ MediaBox. This creates one Form XObject that every page references.
- For each target page, one matrix chains four steps: form space → template user space (undo the XObject's offset) → template visual space (undo the template's `/Rotate`, which embedding ignores) → fit into the target's visible page → target user space (`toUser`, which honors the target's CropBox and `/Rotate`).
- Fit mode `letterhead-fit`:
  - `fit` (default) scales uniformly and centers, so nothing is distorted. An A4 template on a Letter page is scaled to about 94 % and leaves narrow side gaps.
  - `stretch` fills the page exactly and distorts the aspect slightly.
  - When the aspect ratios differ by more than 1 %, the stamp reports it once.
- Layer `letterhead-layer`:
  - `under` (default) inserts `q`, the matrix as `cm`, the XObject (`Do`) and `Q` as a new stream at index 0 of `/Contents`, before everything else on the page.
  - `over` draws the same operators first in the stamp, on top of the page content but under the watermark, header and footer. This is for PDFs that paint an opaque page background, such as scans.
- The letterhead drawing is marked as an artifact (`/Artifact BMC … EMC`), so screen readers skip it in tagged PDFs.
- Content shrink ([ADR-0007](0007-shrink-content-with-a-wrapped-transform.md)) does not scale the letterhead. The manual shrink reserves are how users keep body text clear of the template's header and footer art.
- The generated cover page never gets a letterhead.

**Accepted limits.** Links and form fields inside the template are not carried over (embedding takes only its content and resources). Only page 1 of a template is used. A kit whose files exceed the 20 MB package limit cannot be exported.

## Alternatives considered

1. **Store the letterhead as an image (PNG):** simple to draw, but blurry when printed, large at print resolution, and its text is no longer text. Rejected.
2. **Store the template inside `kit.md` (base64 in the frontmatter):** one file to sync, but it breaks the Properties UI and makes every kit diff unreadable. Rejected.
3. **Copy the template's content stream into every page:** no XObject, but the output grows with every page and resource names can clash. Rejected.
4. **The library's `embedPdf(bytes)` shortcut:** it loads with default options (a protected template fails with a generic error) and always uses the MediaBox. Rejected in favor of loading the template ourselves and calling `embedPage` with the effective box.
5. **Make the template the base page and draw the content page on top of it as a Form XObject:** natural layering, but it rebuilds every page and breaks the links, form fields and tagged structure of the content. Rejected.
6. **One template file with two pages (page 1 for the first page, page 2 for later pages):** one key fewer, but less discoverable, and awkward when the two designs come as separate files. Rejected for 0.2.0; it can be added later as a convenience.

## Consequences

- **Positive:** letterheads stay vector-sharp; templates travel with the kit and its package without a format change; the output grows by one copy of each template, not one per page; rotated, cropped and mixed-size pages work.
- **Negative / Trade-offs:** `under` is invisible on PDFs that paint an opaque full-page background (scans), so users must choose `over` there; a size mismatch gives side gaps (`fit`) or a slight distortion (`stretch`); links inside the template are lost.
