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

### 2026-12-05 — Checking a protected output by reading it back with the same library

- **What we tried:** after `protectPdf` seals every string, reload the output with the library and the password and compare a per-object fingerprint (strings and stream sizes) with the plain input.
- **What happened:** two library quirks made the first comparison fail or hide problems. The decrypting parse also "decrypts" a signature's `/Contents`, which the standard never encrypts, so an unencrypted one comes back garbled. A plain input saved with object streams keeps its object stream containers and its cross-reference stream in the context, and the writer silently drops them. And a reader that skipped a string's decryption would make the reload look identical while the bytes held plaintext.
- **What we do now:** the output seals every string, signature `/Contents` included (a dictionary that merely looks like a signature must not carry plaintext or move a ciphertext out of the file, and a full rewrite voids a real signature anyway). The containers are deleted before sealing, and a second check reads the output without decrypting: it needs `/Encrypt` to be V 5 R 6 with the requested permissions and every string except the `/Encrypt` object's to be AES-shaped (at least 32 bytes, whole blocks). Both checks have a forced-failure test, and each was mutation-checked.

### 2026-12-04 — Rendering PDFs with pdf.js in Node for tests

- **What we tried:** `pdfjs-dist` 4 with our own `@napi-rs/canvas` canvas, then pdfjs 5 with globals (`Path2D`, `DOMMatrix`) copied from `@napi-rs/canvas`.
- **What happened:** v4 failed inside `fill()` (Path2D from a different implementation); v5 with hand-made canvases hung silently.
- **What we do now:** use pdfjs-dist 5 and its own `pdf.canvasFactory.create(w, h)`, pass both `canvasContext` and `canvas` to `page.render()`.

### 2026-12-04 — Test against a real export before fixing defaults

- **What we tried:** default header/footer bands of 10 mm / 9 mm, chosen from a headless-Chromium fixture with 25 mm margins.
- **What happened:** a live test showed Obsidian's built-in export leaves only about 10 mm at the top, so the default kit collided with every built-in export.
- **What we do now:** keep a real built-in export as a test fixture (`test/fixtures/builtin-export.pdf`) and assert the default kit does not overlap it. When driving Obsidian through the debugging protocol, read the last `.modal` in the DOM; stale dialogs stay behind.
