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

### 2026-12-05 — A template's marked content and graphics state travel into the form unchanged

- **What we tried:** embed the template page and wrap the form's `Do` in our own `/Artifact BMC … EMC` and `q … Q`.
- **What happened:** the form's content runs inside our sequence. A tagged template (office exports are tagged) puts `/P <</MCID n>> BDC` sequences inside our artifact; pdf.js gives them the page's own ids, so ids repeat and the page's structure tree resolves to the letterhead's hidden spans. A template that leaves a `BDC` open makes our `EMC` close the template's sequence, so our `/Artifact` stays open over the page's text. A stray `Q` in the form pops the state we pushed; an open `q` leaks a transform. pdf.js hides the last two (it restores state after a form), so a position test cannot see them: those need a check on the form's own operators.
- **What we do now:** `template-content.ts` rewrites the template's content before embedding: it drops every BMC/BDC and its EMC (except `/OC … BDC`, optional content), drops an EMC and a `Q` that have no opener, and closes what is left open. The scan skips strings, hex strings, dictionaries, arrays, comments and inline image data (skipping starts only at `BI … ID`; the end is found as pdf.js's `findDefaultInlineStreamEnd` finds it: `EI` needs no whitespace before it and one whitespace byte after it, the 15 bytes after must be text (one NUL byte is let through, a run of them is not), the next token must be a known operator, and with no `EI` that passes, the last `EI` followed by whitespace ends it), so an "EMC" in any of them is not taken for an operator. Tests compare the form's operators with the template's, minus the marked-content operators. The `/OC` tag is read as the operand just before the property list (a stray operand in front of it does not hide it) with `#xx` name escapes decoded. A template that is empty once cleaned (only marks, only `q Q`) is skipped as empty. Known limit: forms nested inside the template (`Do` of a form with its own marks) are not cleaned; their content stays as it is. Pitfalls found on the way: the first version kept the page content with the library's `q … Q` wrapper and counted it in the tests, and an optional-content group that the stamped document's catalog does not list is shown always, which is the accepted limit.

### 2026-12-05 — Embedding a template page copies everything the page points to, and fails late

- **What we tried:** `embedPage(templatePage, box)` for the letterhead, the way the library's documentation shows it.
- **What happened:** the library copies every entry of the page dictionary with all objects behind it. A template with a link annotation (its `/Dest` leads to the template's own page tree) would carry the whole template into the output, and unused entries (thumbnails, structure) travel too. Worse, the form is only built when the document is saved: a template with `/Annots` that is not an array, or a `/Font` that is a name, throws inside `save()`, after the stamp already succeeded, so one bad template would crash the whole stamp.
- **What we do now:** `letterhead.ts` strips the template page to `/Contents` and `/Resources` (inherited ones resolved first) before embedding, checks the content decodes and is not blank, and runs the library's own `normalize()` on the page, so everything the embedder reads is validated up front and a bad template is skipped with a warning. The form itself is then built by hand (`PDFObjectCopier` copies only the resources; `flateStream` holds the cleaned content with `BBox` and `Matrix`), not by `embedPage`: `embedPage` left the original `/Contents` stream in the output next to the form's copy, and the first version stored the cleaned content uncompressed, so a template of 250000 `q Q` pairs added 1 MB to every stamp (now 1.6 KB; a million unclosed `q` went from 4 MB to 4.5 KB). A test fails when a stream over 1 KB has no filter, or when the content is held twice. There is no limit on what a compressed template may inflate to; the plugin reads the user's own templates. Two quirks for tests: pdf.js sometimes cuts one text string into two items depending on the page matrix, so join fragments before comparing; and a letterhead has to go in after the shrink, because the shrink expects the library's `q` wrapper at index 0 of `/Contents`.

### 2026-12-05 — Replacing an existing object with `PDFContext.assign` is lost in an incremental save

- **What we tried:** the cover page shifts a flat, indirect `/PageLabels` list by building a new dictionary and calling `context.assign(ref, newDict)` on the existing reference.
- **What happened:** with a plain full save it worked, so the first tests passed. On a signed input (loaded with `forIncrementalUpdate`) the increment did not contain the new object: `assign` does not register the change with the snapshot, and `IncrementalDocumentSnapshot` only writes new objects and the ones it was told changed. pdf.js then showed `I, II, III, IV` instead of `Cover, I, II, III`, with no error and no warning, for classic tables and xref streams alike. A test that only reads the full-save output cannot see it.
- **What we do now:** change an existing indirect object through its own dictionary or array (`dict.set(...)`, which registers the change), never by `assign` on its ref. Creating a new object (`register`) and `catalog.set` are tracked. Any new feature that edits an existing object gets a signed-input test (classic xref and xref stream) that reads the result back with pdf.js and checks the original bytes stay a prefix. `src/core/encryption.ts` also calls `assign` on existing refs (restoring the metadata stream, hex-encoding bare strings, sealing strings), but only in the unlock and protect paths, which always load and save without `forIncrementalUpdate`, so they are not affected.

### 2026-12-05 — /Perms of an AES-256 file is never checked by the library

- **What we tried:** trust the permissions that the password load reports for a revision 6 file, because the password is right and the file opens.
- **What happened:** an AES-256 file carries its permission flags twice: in `/P` (plain) and sealed in `/Perms` (one AES block under the file key, flags in bytes 0 to 3, the marker "adb" in bytes 9 to 11). The library only reads `/P`, so an edit of `/P` (granting modify, say) was believed, even though the standard says a reader must compare the two. Neither password nor structure reveals the edit.
- **What we do now:** `unlockPdf` decrypts `/Perms` with the file key (Web Crypto, AES-CBC with a zero IV, one block) and refuses the file as `damaged` when bytes 0 to 3 differ from `/P` (little-endian, signed) or the marker is wrong. Revision 6 only; a missing, short or unreadable `/Perms` also counts as damaged. Tests cover a tampered `/P` in both directions, a changed, removed and short block, each marker byte on its own, an untouched file with either password, and our own `protectPdf` output. Wrong markers in tests must differ from "adb" in a single byte each, or a dropped byte check survives. Revision 5 (the withdrawn draft) is not checked. If Web Crypto is missing or throws, the file is refused as `unsupported`: the library derives revision 6 keys without Web Crypto, so such a file can unlock where the check cannot run, and skipping the check there would believe an edited `/P` again (a first version failed open, and a catch-all also hid a length-check mutant). The length checks come before any Web Crypto call, so a bad block is `damaged` everywhere. Do not let a security check degrade silently: refuse when it cannot run.

### 2026-12-05 — The dictionary of a cross-reference stream is decrypted too (workaround A, second half)

- **What we tried:** workaround A restored the trailer's `/ID` and `/Info` from the raw pass only when the decrypting parse had dropped them, which is what happens when the cross-reference stream is compressed and its payload no longer decodes.
- **What happened:** an uncompressed cross-reference stream decodes fine after the library "decrypts" it, so the trailer entries were kept. The library decrypts the strings of that dictionary too, so `/ID` came out garbled and a direct `/Info` came out as decrypted plaintext, which was written back raw. A crafted literal (`x)]/Root N 0 R/Foo[(y`) closed the string and added trailer keys, and a `/Root` override pointed the unlocked file at a decoy catalog. A test with a compressed stream cannot see this.
- **What we do now:** `/ID` always comes from the raw pass, and so does a direct `/Info` dictionary (a reference stays, its dictionary is the decrypted object). The test builds the uncompressed stream by hand, seals its payload with the stream's own key, and compares the unlocked trailer with the raw one for a literal `/ID`, a plain direct `/Info`, a crafted direct `/Info` and a hex control, with RC4-128 and AES-256. Rule of thumb: whatever the standard leaves unencrypted, read from the raw pass.

### 2026-12-05 — Decrypted literal strings are not escaped (workaround C)

- **What we tried:** unlock a protected PDF with the library's password load, take the document, strip `/Encrypt` and save it, trusting that what the load returns for a string is a valid PDF string.
- **What happened:** for a literal string (parentheses) in a top-level object, the load stores the decrypted bytes in a string that is supposed to hold the escaped form, so on save they were read as PDF syntax. "Smile :)" and a single CJK character broke the file (`damaged`), a Windows path gained a TAB and a line feed, UTF-16 titles came out garbled, and a crafted value such as `en)/PageMode/UseOutlines/Injected(yes` added keys to the unlocked catalog (shown for RC4-128 and AES-256). Every earlier test used hex strings or plain ASCII, and a round trip through the same library cannot see the bug, because it reads back what it wrote.
- **What we do now:** `repairDecryptedLiterals` (workaround C) turns each such string into a hex string of its raw bytes: in nested values, stream dictionaries and bare string objects, but not in objects that came out of an object stream (those are never decrypted one by one, so they are right). An object number that exists at top level and in a stream is compared with the stream's own copy, since the later one wins. Fixtures write literals with octal escapes of the ciphertext (the valid form for every byte) and check exact bytes, against pdf.js, with an injection case and an unlock, stamp, protect round trip. Canary 4 fails when the library starts escaping, and the workaround is then removed. Test strings with `(`, `)`, a backslash, every byte value and UTF-16 text, not only words.

### 2026-12-05 — Checking a protected output by reading it back with the same library

- **What we tried:** after `protectPdf` seals every string, reload the output with the library and the password and compare a per-object fingerprint (strings and stream sizes) with the plain input.
- **What happened:** two library quirks and one weakness of the check itself made the first comparison fail or hide problems. The decrypting parse also "decrypts" a signature's `/Contents`, which the standard never encrypts, so an unencrypted one comes back garbled. A plain input saved with object streams keeps its object stream containers and its cross-reference stream in the context, and the writer silently drops them. The weakness: a reader that skipped a string's decryption would make the reload look identical while the bytes held plaintext.
- **What we do now:** the output seals every string, signature `/Contents` included (a dictionary that merely looks like a signature must not carry plaintext or move a ciphertext out of the file, and a full rewrite voids a real signature anyway). The containers are deleted before sealing, and a second check reads the output without decrypting: it needs `/Encrypt` to be V 5 R 6 with the requested permissions and every string except the `/Encrypt` object's to be AES-shaped (at least 32 bytes, whole blocks). Both checks have a forced-failure test, and each was mutation-checked.

### 2026-12-04 — Rendering PDFs with pdf.js in Node for tests

- **What we tried:** `pdfjs-dist` 4 with our own `@napi-rs/canvas` canvas, then pdfjs 5 with globals (`Path2D`, `DOMMatrix`) copied from `@napi-rs/canvas`.
- **What happened:** v4 failed inside `fill()` (Path2D from a different implementation); v5 with hand-made canvases hung silently.
- **What we do now:** use pdfjs-dist 5 and its own `pdf.canvasFactory.create(w, h)`, pass both `canvasContext` and `canvas` to `page.render()`.

### 2026-12-04 — Test against a real export before fixing defaults

- **What we tried:** default header/footer bands of 10 mm / 9 mm, chosen from a headless-Chromium fixture with 25 mm margins.
- **What happened:** a live test showed Obsidian's built-in export leaves only about 10 mm at the top, so the default kit collided with every built-in export.
- **What we do now:** keep a real built-in export as a test fixture (`test/fixtures/builtin-export.pdf`) and assert the default kit does not overlap it. When driving Obsidian through the debugging protocol, read the last `.modal` in the DOM; stale dialogs stay behind.
