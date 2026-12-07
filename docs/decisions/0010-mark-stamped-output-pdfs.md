# ADR-0010: Mark stamped output PDFs

- **Date:** 2026-12-07
- **Status:** Accepted (2026-12-07)

## Context

The plugin cannot tell a PDF it has stamped from any other PDF: stamping a stamped file draws everything again and adds a second cover (README, Limitations; [TRD §5.11](../TRD.md#511-known-limits-020)). The dossier release (0.4.0, merge PDFs) needs to know which pages of its inputs are already stamped and which page is a cover the plugin added. The owner decided on 2026-12-07 that 0.2.x writes a mark, so that files stamped from then on can be recognized; 0.4.0 designs how the mark is used. The owner's conditions: no kit name, path or vault data in the mark; nothing in the Info fields that [PRD §2.4](../PRD.md#24-v1-scope) (F5) keeps unchanged; disclosed in the README Disclosures.

How the stamp writes a page today (checked at commit 9f81a2b, with the pinned `@cantoo/pdf-lib` 2.11.1 and `pdfjs-dist` 5.7.284):

- Every drawing of the stamp is wrapped in `/Artifact BMC … EMC` (`drawAsArtifact` in `src/core/artifact.ts`) and appended with `page.pushOperators`. On the first push, the library wraps the existing content in `q … Q` and appends one new content stream at the end of `/Contents` (`PDFPage.getContentStream`, `PDFPageLeaf.addContentStream` and `normalize`). This ADR calls it the stamp stream.
- Shrink puts its own wrapper inside that `q … Q` and inserts its closing stream before the last entry of `/Contents` (`applyShrink` in `src/core/shrink.ts`). A letterhead `under` is a separate stream at index 0; a letterhead `over` is drawn first in the stamp stream (`src/core/letterhead.ts`).
- The cover is a new page whose only content stream the stamp writes (`createCoverPage` in `src/core/cover.ts`); the dossier release will call the same function.
- The stamp loads and saves with `updateMetadata: false`, so Info and XMP stay as they were; a signed input is saved as an incremental update (`src/core/stamp.ts`).
- pdf.js ignores `MP` and `DP`, and from the property list of a `BDC` whose tag is not `/OC` it reads only `/MCID` (`pdf.worker.mjs`).
- A letterhead template is cleaned of every `BMC` and `BDC` sequence except optional content (`/OC`); `MP` and `DP` points are kept (`src/core/template-content.ts`).

## Decision

**Where.** In the page's own content: the first operators of the stamp stream, on every page the stamp processes, whatever the kit draws on that page, and the first operators of every cover page the plugin creates. Nowhere else: not in the catalog, Info, XMP, page-piece data, page dictionaries or annotations.

**What.** One empty artifact sequence with a private property list:

```text
/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC
EMC
```

On a cover, `/Role /Cover`. The operands are exactly these bytes, with single spaces, before compression, so the mark is the same in every file and easy to find and to test.

| Field | Value | Why it is there |
| --- | --- | --- |
| `/PDBK_Stamp` | dictionary | Its presence says "stamped with this plugin". `PDBK` is a four-letter developer prefix, which makes the key a second-class name (ISO 32000-1, Annex E) that cannot clash with standard keys or with other developers' keys. The owner decided on 2026-12-07 not to register the prefix in the public prefix registry (question 1); a later clash with another developer's `PDBK` key is possible but unlikely. |
| `/V` | whole number, `1` | Version of the mark's own format. It rises only when a field changes its meaning; new fields can be added without a rise, and readers ignore fields they do not know. |
| `/Role` | `/Page` or `/Cover` | `/Cover` is a page the plugin created; `/Page` is a page of the input. A merge must be able to drop or replace per-file covers. Page labels cannot tell: they belong to the document, are lost when pages are copied, and are not added when the input has a label tree ([TRD §5.5.9](../TRD.md#559-cover-page-f23)). |

Not in the mark: the kit's name or folder, or any hash of the kit; file names, paths, vault or device data; dates and times; the plugin version (a rough date and a tool fingerprint that detection does not need; question 2); random or per-stamp identifiers, which would let copies of a file be tracked; page numbers or counts. A reader learns two things: the page was stamped with this plugin, and whether it is the plugin's cover.

**Why an empty artifact.** A marked-content property list is a dictionary, and the PDF format reserves second-class names for private keys like this one; readers skip keys they do not know [inferred]. Every processor of tagged PDF already skips artifacts, so the mark adds nothing to the structure tree, the reading order or text extraction, and it draws nothing. The stamp's drawings keep their plain `/Artifact BMC`; the mark is the one deliberate empty pair (`drawAsArtifact` does not write empty pairs, on purpose).

**Implementation (0.2.1).**

- A new pure module, `src/core/stamp-mark.ts`, holds the key, the version, the two roles and `writeStampMark(page, role)`. The property list is a constant string operand, built only from those constants: the library's `PDFOperatorArg` has no dictionary type, and a string operand is written as it is (`src/core/operators/PDFOperator.ts` in the library). Nothing from the kit, the note or the file goes into it.
- `stampPdf` calls it for each page after `applyShrink` and after the letterhead `under` block, and before `drawLetterheadOver`. Not earlier: the first push creates the stamp stream at the end of `/Contents`, and `applyShrink` inserts its closing `Q` before the last entry, which must still be the library's own `Q`.
- `createCoverPage` calls it with `/Cover` right after it sets the page boxes, before the watermark.

Example: page 1 of a one-page PDF stamped with the default kit. Object numbers are invented; the stamp stream is shown decoded.

```text
3 0 obj
<< /Type /Page /Parent 1 0 R /MediaBox [0 0 595.28 841.89]
   /Contents [12 0 R 4 0 R 13 0 R 14 0 R]   % library q, original content, library Q, stamp stream
   /Resources << … >> >>
endobj

14 0 obj
<< /Length … /Filter /FlateDecode >>
stream
/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC
EMC
/Artifact BMC
… header text ({title}) …
EMC
/Artifact BMC
… header rule …
EMC
/Artifact BMC
… footer text (Page 1 of 1) …
EMC
endstream
endobj
```

**What happens to the mark.**

| Pipeline | Mark | Why |
| --- | --- | --- |
| Full rewrite (unsigned input) | kept | content streams are written as they are |
| Incremental update (signed or certified input) | kept | the stamp stream is a new object in the update |
| Protected output (the stamped copy is encrypted again) | kept, encrypted | stream data is encrypted as a whole; the mark holds no strings; reading it needs the password, like reading the page |
| Shrink | kept, at `q` depth 0 | the stamp stream comes after the shrink wrapper |
| Letterhead `under` or `over` | kept | `under` is a separate stream at index 0; `over` is drawn after the mark |
| Cover | own mark, `/Role /Cover` | written first on the cover |
| Pages copied into another document with the library (the dossier's merge) | kept | the page dictionary is copied with its `/Contents` (`PDFObjectCopier.copyPDFPage`) |
| Stamping again | one mark per stamp | each stamp appends its own stamp stream |
| The stamped PDF used as a letterhead template | removed, by design | the template cleaning removes every `BDC` sequence except `/OC` |
| Structure-preserving rewriters (for example qpdf: linearization, object streams, content normalization or merging) | kept [inferred] | they keep the content operators |
| Tools that render pages into a new PDF (print to PDF, optimizers that re-render every page) | usually lost [unverified] | marked content is rebuilt or dropped |
| "Remove hidden information" or sanitize commands of PDF editors | may be removed [unverified] | they target private data |
| Imposition or n-up tools that turn pages into form XObjects | present but not read, by design | a reader reads only the page's own content |

Losing the mark loses only the recognition, never data. A missing mark means "unknown", never "not stamped".

**PDF/A.** The mark does not touch XMP, so a PDF/A claim of the input stays as it is, as today. A stamped file is usually not PDF/A-conformant anyway: the standard fonts are not embedded ([ADR-0002](0002-english-only-standard-fonts.md)), and PDF/A-1 forbids the transparency of a watermark. No PDF/A rule is known to restrict keys in a marked-content property list, so the mark adds no new failure [unverified].

**Signatures.** For a signed or certified input, the mark goes into the incremental update with the rest of the stamp, so the signed revision stays an exact prefix. Validators already report the stamp as a change after signing; the mark adds no new kind of change [inferred]. Because every page gets the mark, pages that the kit draws nothing on are now part of the update too.

**Tagged PDF.** The mark has no `/MCID`, so it is outside the structure tree, and assistive technology skips artifacts. PDF/UA requires content to be tagged or marked as an artifact; the mark is an artifact and draws nothing.

**What detection needs.** 0.4.0 designs the use; the mark is designed so that these hold:

1. Read the page's own `/Contents` only (one stream or an array of streams), never form XObjects. Decode it with the bounded decoder that letterhead templates use (32 MB, at most 4 filters, [ADR-0008](0008-letterhead-pdf-asset-drawn-under-each-page.md)), because inputs are untrusted. The PDF library is enough; pdf.js is not needed.
2. Fast path: when this plugin stamped last, the mark is at offset 0 of the last content stream. Check there first, then scan the other streams.
3. A page is marked when a `BDC` has the operands `/Artifact` and an inline dictionary whose `/PDBK_Stamp` is a dictionary. The number of marks is the number of stamps. A malformed mark counts as no mark.
4. `/Role /Cover` is a page the plugin created. Any other role, or none, is a page of the document: a reader never drops or replaces it.
5. A `/V` above what the reader knows: the page is marked, the details are unknown, and the reader changes nothing because of the mark.
6. No mark means "not known to be stamped": files from 0.1.0 to 0.2.0 have none, and other tools may remove it.
7. A protected file is read after it is unlocked, as the stamp already does; without the password the answer is "unknown".

**README Disclosures** (added with the implementation):

> **A mark in stamped PDFs.** From 0.2.1, every page the plugin stamps, and the cover it adds, carries an invisible mark in the page content (`/PDBK_Stamp`), so that a later version can recognize pages it has already stamped. The mark only says that the page was stamped with this plugin and whether it is the cover. It contains no kit name, file name, folder, date, plugin version or anything else from your vault, and the PDF's document properties are not changed. Tools that rebuild a PDF may remove the mark.

**Tests (0.2.1).**

1. Every page of a stamped PDF holds exactly one mark: the first operator pair of the last content stream, at `q` depth 0, with `/Role /Page` and exactly the bytes above. A cover holds one with `/Role /Cover`.
2. A kit that draws nothing on a page still writes the mark. This replaces "does not open an empty artifact when nothing is drawn" in `test/stamp-artifact.test.ts`; "writes a plain /Artifact BMC, no property list" changes to "every other begin is `/Artifact BMC`", and the full-kit test counts ten artifact sequences per page instead of nine.
3. Survival: shrink on; letterhead `under` and `over`; a signed input (the mark is in the update, the signed bytes stay an exact prefix); a protected output (after unlocking with its password); pages copied into a new document; stamping twice (two marks per page; each cover has one).
4. Privacy: a stamp with kit "Sample Kit", file "Client A report" and note properties writes none of those values into any mark; Info and XMP stay unchanged (the existing preservation tests).
5. pdf.js text and positions do not change (the existing extraction and snapshot tests stay green).
6. A stamped PDF used as a letterhead template brings no mark into the form.
7. A file stamped by 0.2.1 goes into the release corpus of [ADR-0009](0009-data-compatibility-across-plugin-versions.md), for the 0.4.0 reader to be tested against.

## Alternatives considered

1. **A key in the document catalog:** one lookup, no stream decoding. But it describes the document, not its pages: it is lost when pages are copied into another document, which is exactly what the dossier's merge does; it cannot say which page is the cover; and it turns false when someone adds pages that were not stamped. Rejected.
2. **Page-piece data (`/PieceInfo`):** the standard place for an application's private data, and it survives copying at page level. But its data dictionary requires `/LastModified`, a date the mark should not carry, and sanitize commands remove page-piece data by design. Rejected.
3. **XMP metadata:** where provenance is usually looked for. But it belongs to the document (the problems of alternative 1), it would break the guarantee that XMP bytes stay unchanged ([TESTING-GUIDE §2.2](../TESTING-GUIDE.md#22-core-tests-in-detail)), and a PDF/A file needs an extension schema for every new property. Rejected.
4. **A private key in each page dictionary:** per page, survives copying, readable without decoding streams. But it lives apart from the drawing: a tool that removes or flattens the stamp keeps the key (a false "stamped"), a second stamp overwrites the first, and tools that rebuild pages may drop keys they do not know. The content mark lives and dies with the stamp's own stream and counts stamps. Rejected, narrowly; it stays the fallback if decoding page content proves too slow in 0.4.0.
5. **A marked-content point (`/PDBK_Stamp << … >> DP`):** semantically a point, no empty sequence. But its tag is not `/Artifact`, so accessibility checkers may report marked content that is neither tagged nor an artifact [unverified], and the template cleaning keeps points, so a stamped PDF used as a letterhead would carry the mark into the form. Rejected.
6. **A mark in the document and on each page:** two sources of truth that disagree after a merge, and more data disclosed. Rejected.
7. **Invisible text, the Info dictionary (`Producer`) or an optional-content layer:** text would show up in search, copy and screen readers; Info must stay unchanged (F5 and the owner's condition); a layer appears in the layer panel of viewers and changes the catalog. Rejected.
8. **A setting to turn the mark off:** the mark carries no user data, and an optional mark would make a missing mark say even less. Rejected for 0.2.x; an additive setting stays possible later.

## Consequences

- **Positive:** from 0.2.1, every stamped page and cover can be recognized page by page, through this plugin's merges, protection and incremental updates; nothing visible changes; the mark holds no user data; about 60 bytes per page before compression.
- **Negative / Trade-offs:** a new disclosure, and a recipient can tell that the plugin was used; tools that rebuild PDFs may drop the mark, so a missing mark proves nothing; files stamped by 0.1.0 to 0.2.0 stay unmarked; every page now gets a stamp stream and the library's `q … Q` wrap even when the kit draws nothing on it (on a signed input, such pages become part of the update); the prefix is not registered, so another developer could later use the same one; once released, the mark's bytes are part of the frozen surface of ADR-0009.

## Questions for the owner

Answered by the owner on 2026-12-07. The questions are numbered 1 to 3 here; in the owner's combined list with [ADR-0009](0009-data-compatibility-across-plugin-versions.md) they are 5 to 7.

1. **Register the developer prefix `PDBK`?** It was not in the public prefix registry on 2026-12-07. Registration is a public request that names an organization, a contact person and an email address. Recommendation: register it under the project's name before 0.2.1 ships (the registry also mentions private listings, if the contact should not be public [unverified]). If you decline: ship `PDBK_Stamp` unregistered rather than with the shared `XX` prefix, which Annex E reserves for files that stay inside one process. Whatever ships is frozen. **Answer: use `PDBK` without registering it in the public prefix registry (the owner's choice). The small risk of a later clash with another developer's `PDBK` key is accepted.**
2. **Put the plugin version in the mark?** Recommendation: no. It works as a rough date and a tool fingerprint, and detection does not need it. If support ever needs it, a `/Gen` field can be added without raising `/V`. **Answer: no plugin version in the mark.**
3. **Mark every page, or only pages the stamp draws on?** Recommendation: every page. The mark then means "this page went through the stamp", which is what a rule against stamping twice needs; the cost is the library's `q … Q` wrap on pages without drawing. **Answer: mark every page.**

## Follow-up doc changes

Approved by the owner on 2026-12-07 (these docs are `Approved`, so each edit is recorded in the doc's change log):

- **README, Disclosures:** add the bullet above. **README, Limitations** ("Stamping a stamped file adds another cover."): unchanged in 0.2.1, because the plugin only writes the mark; reword it when a release reads the mark.
- **TRD §2.4, "Stamping behaviour"** (l.225–231 at 9f81a2b): add "Every page the stamp processes, and the cover, starts its stamp stream with the stamp mark `/Artifact << /PDBK_Stamp << /V 1 /Role /Page >> >> BDC EMC` (`/Cover` on the cover) (ADR-0010)."
- **TRD §5.5.11** (l.656): after the first sentence, add "One empty sequence carries the stamp mark of ADR-0010; it is the only artifact with a property list."
- **TRD §5.5.9** (Reuse bullet, l.646): add "`createCoverPage` writes the stamp mark with `/Role /Cover`, so the dossier's cover is marked too."
- **TRD §5.8, "Security and privacy (0.2.0)"**, or a 0.2.1 section: "Stamp mark: holds only the key, `/V` and `/Role`; never kit, file, vault, date or version data (ADR-0010)."
- **TRD §5.11, "Stamping a stamped file"** (l.867): add "From 0.2.1 the stamp writes a mark that a later release can read (ADR-0010)."
- **PRD:** F5 is unchanged (Info and XMP are not touched); add the 0.2.1 requirement "Every stamped page and every cover carry the stamp mark of ADR-0010, disclosed in the README."
- **TESTING-GUIDE §2.2:** a "Mark check" paragraph with tests 1 to 6 above.
- **ADR-0009** lists the mark among the output guarantees (already applied).
