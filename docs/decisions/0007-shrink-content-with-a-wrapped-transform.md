# ADR-0007: Shrink page content with a wrapped transform

- **Date:** 2026-12-05
- **Status:** Proposed

## Context

Stamps collide with page content when an export has small margins, when a logo is taller than its band, or when a letterhead has its own header art. v0.1 can only warn (the overlap check). Release 0.2.0 adds an optional shrink: the existing page content is scaled down so the header and footer bands (or the space a letterhead needs) stay free, while the stamp itself is drawn at full size ([PRD §5](../PRD.md#5-release-020-draft-for-approval), F14).

Constraints:

- Only the page's own content shrinks. The stamp, the watermark and the letterhead keep their designed size.
- Links, bookmarks, named destinations and form fields must still point at the same text.
- Pages can be rotated (`/Rotate`), cropped (a CropBox with an offset) and of mixed sizes. Some exporters leave the graphics state unbalanced at the end of a page.
- Tagged PDFs (Chromium exports are tagged) must keep their structure.
- Pure core and `@cantoo/pdf-lib` only; no new dependency.

Evidence: a prototype run on 2026-12-05 ([TRD §5.1](../TRD.md#51-library-feasibility), items 7 and 8) placed text exactly where the math below predicts. It was read back with pdf.js on an A4 page, a `/Rotate 90` page, a CropBox-offset page and a page that leaks graphics state. The header stayed unscaled and a link rectangle moved with its text.

## Decision

**Model.** One uniform scale per page maps the whole visible page into the space between a top reserve `T` and a bottom reserve `B`, centered horizontally:

- the visible page `W × H` is the effective box (CropBox ∩ MediaBox) after `/Rotate`;
- `s = (H − T − B) / H`;
- the visual map is `V(v) = s·v + d` with `d = ((1 − s)·W / 2, B)`.

The reserves come from the kit. `shrink-top-mm` and `shrink-bottom-mm` are used as given when greater than 0. At 0 (the default) the reserve is automatic: the depth the kit's header (or footer) row really needs (band offset + row height + rule + 2 mm clearance), or 0 when the kit draws nothing in that band on any page. The same reserves apply to every page, so pages of one size share one scale. A page where `s` would be below 0.5 is left unchanged with a warning; a scale below 0.8 adds an informational warning.

**Transform in user space.** `V` becomes a user-space matrix `U = [s 0 0 s e f]` with `(e, f) = toUser(d) − s·toUser(0, 0)`, where `toUser` is the existing visual-to-user mapping in `core/layout.ts`. `U` has no rotation part, even on rotated pages. So x and y coordinates transform independently, which keeps the updates of annotations and destinations simple.

**Content wrap.** After `PDFPageLeaf.normalize()` (which wraps the existing content in one `q … Q` pair), insert two new content streams:

- at index 1 of `/Contents`: `q`, `U cm`, then the old effective box (pre-transform coordinates) as a clip (`re W n`), so content that was hidden outside the old crop stays hidden;
- just before the final `Q` stream of the pair: `Q`.

The stamp (watermark, header, footer, logo, and a letterhead drawn "over") is appended after the normalize pair, so it is drawn with the identity matrix. A letterhead drawn "under" sits before the normalize pair ([ADR-0008](0008-letterhead-pdf-asset-drawn-under-each-page.md)) and is not scaled either.

**Annotations.** Every annotation in the page's `/Annots` is updated once per document (tracked by reference, because some PDFs share one annotation between pages). `Rect`, `QuadPoints`, `L`, `Vertices`, `CL`, `InkList` and `Path` take `U`. `RD` (rectangle differences) takes the scale `s` only. Appearance streams need nothing: viewers map an appearance onto its moved `Rect`.

**Destinations.** Explicit destinations that point at a shrunk page take `U` on their coordinates: `/XYZ` left and top, `/FitH` and `/FitBH` top, `/FitV` and `/FitBV` left, `/FitR` all four. A `null` coordinate stays `null`. Sources: bookmarks (`/Dest` and GoTo `/A`), link annotations, the catalog `/Dests` dictionary, the `/Names /Dests` tree and `/OpenAction`. Each destination array is updated once. Without this step, a bookmark to a heading in the lower part of a page lands about one line too far down, with the heading just above the window. This step is its own task and can be cut from 0.2.0 if time runs short.

**Overlap check.** Text boxes from pdf.js are mapped with `V` before they are compared with the bands, so the dialog reports overlaps of the shrunk result.

**Accepted limits.**

- No reflow: text gets smaller (a typical `s` is 0.88 to 0.95).
- Page boxes (MediaBox, CropBox, BleedBox, TrimBox, ArtBox) do not change: the page keeps its size.
- One unbalanced `q` in the original content is absorbed by the extra `Q`. More than one can still misplace the stamp, as in v0.1.
- Annotations flagged NoZoom keep their size; only their position moves.
- The structure tree of a tagged PDF does not change and its marked-content references stay valid. Layout attributes (`/BBox` in structure elements), if any, are not updated.

## Alternatives considered

1. **The library's `scaleContent`, `translateContent` and `scaleAnnotations`:** one call each, but they also wrap the content stream the stamp is later drawn into, so the stamp would shrink too, and annotation scaling multiplies coordinates without translating them. Rejected.
2. **Move the page content into a Form XObject and draw it scaled:** full isolation from an unbalanced graphics state, but it breaks the marked-content references of tagged PDFs, needs resource copying and moves the content into a different object. Rejected.
3. **Content-aware fit (find the content's real bounds and move only as much as needed):** less shrinking, but text boxes miss images and vector art, the scale would differ from page to page, and pdf.js would enter the stamping path. Rejected for 0.2.0.
4. **Move the content without scaling it:** text keeps its size, but content at the bottom is pushed off the page. Rejected.
5. **Grow the page instead (a larger MediaBox):** content stays at 100 %, but the page leaves its paper size (for example A4 plus 2 cm), which breaks printing. Rejected; it could come back later as an option for screen-only PDFs.

## Consequences

- **Positive:** one predictable rule; the stamp and the letterhead stay at their designed size; links and bookmarks keep working; rotated, cropped and mixed-size pages work; no new dependency; the overlap check confirms the result before stamping.
- **Negative / Trade-offs:** page text gets smaller; documents with almost no margin need a visible scale; destinations need a walk over the whole document; for signed PDFs saved as an incremental update, the library tracks every changed annotation by scanning all objects, which is slow on very large files ([TRD §5.1](../TRD.md#51-library-feasibility), item 5).
