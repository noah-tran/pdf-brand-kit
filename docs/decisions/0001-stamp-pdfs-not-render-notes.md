# ADR-0001: Stamp existing PDFs instead of rendering notes

- **Date:** 2026-12-04
- **Status:** Proposed

## Context

Several export plugins already turn notes (and whole folders) into PDFs well. None of them treats a brand as a reusable asset that lives in the vault. Building our own Markdown renderer would duplicate their work, and Obsidian has no public API to export a note to PDF (research Q3).

## Decision

Brand Kit does not render Markdown. It stamps a kit (header, footer, logo, page numbers, watermark) onto a PDF that already exists, whoever produced it. Exporting a note is a two-step chain: the user exports with their usual tool, then Brand Kit stamps the result. The stamping core is pure JavaScript, so the same code runs on desktop and mobile.

## Alternatives considered

1. **Own renderer (Electron `printToPDF`):** full control of margins, but desktop-only, duplicates existing plugins, and was ruled out of scope for this project.
2. **Call export plugins' commands and chain automatically:** smoother UX, but needs the internal `app.commands` API and the exporters often save outside the vault through a native dialog (research Q10). Kept as a possible opt-in later (decision D5).

## Consequences

- **Positive:** works with every exporter and with PDFs not made from notes; small scope; mobile-capable; bookmarks, links and metadata are preserved (confirmed by a throwaway prototype).
- **Negative / Trade-offs:** the kit's header and footer can overlap the exporter's content or its own header/footer; we mitigate with a pre-flight check and guidance. Two steps instead of one.
