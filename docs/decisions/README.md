# Architecture Decision Records (ADRs)

This folder captures significant technical and product decisions made during the project, including stack choices in [TRD.md](../TRD.md) and post-release changes in **Stage 7**.

## When to write an ADR

Write an ADR whenever you make a decision that is:

- Hard or expensive to reverse (e.g. database, auth provider, hosting platform, API protocol).
- A meaningful trade-off between two or more viable options.
- Non-obvious to a future contributor or agent reading the codebase.

## Numbering and naming

- Files are numbered sequentially with 4 digits and a `kebab-case` title:
  `0001-choose-database.md`, `0002-session-auth.md`, etc.
- Copy [0000-template.md](0000-template.md) to create a new record.
- Never delete or overwrite an accepted ADR; if a decision changes, add a new ADR that supersedes it.

## Index

| ADR | Title | Status |
| --- | --- | --- |
| [0001](0001-stamp-pdfs-not-render-notes.md) | Stamp existing PDFs instead of rendering notes | Accepted |
| [0002](0002-english-only-standard-fonts.md) | English-only plugin with standard PDF fonts | Accepted |
| [0003](0003-desktop-only-first-release.md) | Desktop-only first release | Superseded by [0011](0011-mobile-support-from-0-3-0.md) |
| [0004](0004-license-gpl-3-or-later.md) | License GPL-3.0-or-later | Accepted |
| [0005](0005-min-app-version-1-13.md) | Minimum Obsidian version 1.13.0 | Accepted |
| [0006](0006-release-via-github-actions.md) | Release through GitHub Actions with build provenance attestation | Accepted |
| [0007](0007-shrink-content-with-a-wrapped-transform.md) | Shrink page content with a wrapped transform (release 0.2.0) | Accepted |
| [0008](0008-letterhead-pdf-asset-drawn-under-each-page.md) | Letterhead as a PDF asset drawn under each page (release 0.2.0) | Accepted |
| [0009](0009-data-compatibility-across-plugin-versions.md) | Data compatibility across plugin versions (from release 0.2.1) | Accepted (2026-12-07) |
| [0010](0010-mark-stamped-output-pdfs.md) | Mark stamped output PDFs (release 0.2.1) | Accepted (2026-12-07) |
| [0011](0011-mobile-support-from-0-3-0.md) | Mobile support from release 0.3.0 | Accepted (2026-12-08) |
