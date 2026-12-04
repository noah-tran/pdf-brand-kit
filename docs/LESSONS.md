# Lessons Learned — Brand Kit

A running try-and-fail log recorded during development and **Stage 7 (Post-release)** so we do not repeat the same mistakes.

## Entry format

```markdown
### YYYY-MM-DD — Short title
- **What we tried:** ...
- **What happened:** ...
- **What we do now:** ...
```

---

## Entries

<!-- Add newest entries at the top -->

### 2026-12-04 — Rendering PDFs with pdf.js in Node for tests

- **What we tried:** `pdfjs-dist` 4 with our own `@napi-rs/canvas` canvas, then pdfjs 5 with globals (`Path2D`, `DOMMatrix`) copied from `@napi-rs/canvas`.
- **What happened:** v4 failed inside `fill()` (Path2D from a different implementation); v5 with hand-made canvases hung silently.
- **What we do now:** use pdfjs-dist 5 and its own `pdf.canvasFactory.create(w, h)`, pass both `canvasContext` and `canvas` to `page.render()`.

### 2026-12-04 — Test against a real export before fixing defaults

- **What we tried:** default header/footer bands of 10 mm / 9 mm, chosen from a headless-Chromium fixture with 25 mm margins.
- **What happened:** a live test showed Obsidian's built-in export leaves only about 10 mm at the top, so the default kit collided with every built-in export.
- **What we do now:** keep a real built-in export as a test fixture (`test/fixtures/builtin-export.pdf`) and assert the default kit does not overlap it. When driving Obsidian through the debugging protocol, read the last `.modal` in the DOM; stale dialogs stay behind.
