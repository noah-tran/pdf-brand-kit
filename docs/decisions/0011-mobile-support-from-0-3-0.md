# ADR-0011: Mobile support from release 0.3.0

- **Date:** 2026-12-08
- **Status:** Accepted (2026-12-08, by the owner). It supersedes [ADR-0003](0003-desktop-only-first-release.md).
- **Owner decisions:** answered on 2026-12-08, all as recommended (D33 to D41; see "Questions for the owner"). The owner approved this ADR, the 0.3.0 proposal and the edits to the Approved docs on 2026-12-08, and the edits are applied. The device numbers `P1` to `P5` are not measured yet. They stay as named placeholders and are filled from the owner's device results before the release candidate (task 12.11 in the plan).

## Context

[ADR-0003](0003-desktop-only-first-release.md) kept v0.1.0 desktop-only until the plugin was tested on real devices. The road to 1.0.0 that the owner approved on 2026-12-07 (PRD D30) makes 0.3.0 the mobile release. Its goal: stamp a PDF that is already in the vault on iOS, iPadOS and Android, with an existing kit. The floor is [PRD §2.5](../PRD.md#25-acceptance-criteria-for-v1) item 11: a vault PDF of at least 10 MB stamps on each tested device.

What the code does today (checked at 63b2e72, release 0.2.1):

- `src/core/` and `src/importers/` use no Node or Electron API (`test/purity.test.ts`). Files are read and written through the vault (`readBinary`, `createBinary`).
- Files from outside the vault are already desktop-only, each behind `Platform.isDesktopApp`:
  - the `stamp-pdf-from-disk` command, whose `checkCallback` returns false off desktop (`src/obsidian/main.ts`);
  - the kit editor's **Import from disk…** (`kit-editor-modal.ts`);
  - **Choose a file from disk…** in kit and Rhino import (`kit-sharing.ts`);
  - `pickFileFromDisk` (`src/platform/desktop-files.ts`), a hidden `<input type=file>` that returns null off desktop.
- `confirmLargeOnMobile` (`stamp-service.ts`) asks "Continue?" above 50 MB when `Platform.isMobile`. It runs before the file is read, both in the stamp dialog and in the new-PDF notice's quick stamp. The 50 MB figure was never measured.
- The stamp dialog runs the overlap check (pdf.js on the input) at the same time as the pre-stamp and the preview (pdf.js on the stamped bytes). Two pdf.js documents can therefore be open at once, each with its own copy of the bytes. Above 10 MB the preview is skipped, but the overlap check still runs.
- `onload` reads `data.json` and registers 11 commands, the settings tab and a file-menu item. It also starts the new-PDF watcher, which listens to vault events after layout-ready. No PDF, kit or note is read at load. With **Offer to stamp new PDFs** on, every PDF created in the vault is read and parsed (`preflight`) before the notice is offered. That includes PDFs that sync brings in.
- The AES-256 password check and the `/Perms` check use `crypto.subtle`. Without it, the `/Perms` check returns `unsupported` and the file is refused as an unsupported encryption: it fails closed. Protecting a copy needs only `crypto.getRandomValues`.
- pdf.js is reached only through Obsidian's public `loadPdfJs()` (`src/obsidian/pdf-preview.ts`). A failure shows "Preview unavailable" and skips the overlap check without saying so.
- The Obsidian typings (`obsidian` 1.16.0) have `Platform.isMobileApp`, `isIosApp`, `isAndroidApp`, `isPhone`, `isTablet` and `isMobile`. `isMobile` means the mobile UI, which a desktop can emulate.
- Kit files. `prepareStamp` (`stamp-service.ts`) reads the logo, the watermark image and the letterhead templates through the vault adapter. A file that is not there, or whose name is not PNG, JPG or PDF, becomes a note in the dialog, and the stamp goes on without it. A watermark image or a template that cannot be decoded is skipped by the stamp with a warning; a logo that cannot be decoded makes the stamp fail. The new-PDF notice's quick stamp writes the file and shows the notes only in its result notice.
- Settings. `data.json` lives in the plugin folder, so it syncs with it. The settings are read once at load and written as a whole (`saveSettings`). The plugin does not implement `onExternalSettingsChange`, so a device keeps the values it loaded until Obsidian restarts, and its next save writes them back over a change that sync brought in.
- Overwrite. With **Overwrite original** on, `overwriteOutput` reads the original again, writes `<name>.pdf.brandkit-backup`, modifies the original, then moves the backup to the trash.
- Background. The stamp dialog does nothing when the app goes to the background. The overlap check and the preview keep their pdf.js documents until the dialog closes. Closing it stops the check, destroys the preview document, and drops the bytes, the stamped result and the kit (`onClose`, `dropSecrets`).

What is not known yet. A throwaway spike build running in parallel measures these on the owner's devices:

- Whether `loadPdfJs()` works on iOS and Android, and with a worker [unverified].
- Peak memory per step, and the largest file and page count that the weakest device can stamp [unverified]. When the app's web view runs out of memory, the system ends it and the app reloads. The plugin cannot catch this, and the dialog is gone [inferred].
- Whether `<input type=file>` works on mobile, and whether it fires `cancel` [unverified].
- Whether a vault that syncs its plugin folder starts the plugin on a phone at the next start once `isDesktopOnly` is `false`, and does not start it while it is `true` [unverified].
- Whether `crypto.subtle` is available in the mobile app's web view [unverified].
- What iOS and Android do with a stamp while the app is in the background for 30 s: let it finish, pause it until the app returns, or end the app [unverified]. Whether `visibilitychange` fires on an app switch and on a screen lock [unverified].
- Whether memory returns to its earlier level after each stamp, so that the fifth stamp in a row behaves like the first [unverified].
- How each sync method delivers a file: only once it is complete, or first empty or partial [unverified]. How much memory sync uses while it downloads [unverified].

`isDesktopOnly: false` is hard to take back (Decision 2.5). It also brings the plugin, through sync, onto the phones of people who never chose to use it there. [ADR-0009](0009-data-compatibility-across-plugin-versions.md) makes version skew between devices normal.

## Decision

### 1. Scope

Release 0.3.0 sets `isDesktopOnly: false`. On iOS, iPadOS and Android (`Platform.isMobileApp`), everything that stamps a vault PDF on desktop also works, except overwriting the original (2.4):

- password-protected and signed PDFs, shrink, letterhead, cover, image watermark and mirrored pages;
- the kit editor with its vault pickers;
- kit export, and kit and Rhino import from the vault;
- content blocks and the settings.

`minAppVersion` stays 1.13.0 unless the spike finds that mobile needs a newer Obsidian.

### 2. Guardrails

#### 2.1 Start-up cost

- `onload` stays as it is. It reads no PDF, kit or note, loads no pdf.js and writes nothing: neither `data.json` nor a vault file. The new code adds nothing to `onload`: the limits, the pdf.js check and the pause switch run when a stamp starts.
- On a phone or tablet, the new-PDF watcher keeps the latest PDF for **Stamp the latest PDF export…**. It never reads a file there and never offers to stamp (2.4).
- Budget: the plugin adds at most `P5` to Obsidian's start on the weakest test phone (a placeholder; see Decision 5). If it goes over, the core is evaluated on the first stamp through a dynamic `import()`. esbuild keeps that code inside the one `main.js`, and the bundle is still parsed at load [inferred].
- The exact path is tested: a vault that syncs its plugin folder is updated on a computer, then opened on each phone (TESTING-GUIDE checks M1 and M3 in the proposal).

#### 2.2 Size and page limits

- Phones and tablets have hard limits, set in a pure module, `src/core/mobile-limits.ts`:
  - `MOBILE_MAX_BYTES` (`P1`) is checked against `TFile.stat.size` before the file is read. It is never below 10 MB.
  - `MOBILE_MAX_PAGES` (`P2`) is checked after the preflight and before any password is asked.
  - `MOBILE_CHECK_MAX_BYTES` (`P3`) is at most `P1` and at most 10 MB. Above it, the preview and the overlap check are skipped, with a visible note.
- Above `P1` or `P2`, the dialog refuses with a message and **Close** only; there is no **Continue**. This replaces the 50 MB question (`confirmLargeOnMobile`) and changes a state in the approved APP-FLOW §2.5.
- One set of numbers covers phones and tablets. It is measured on the weakest device the owner tests, with a kit that has every feature on and about 3 MB of images:
  - **Path A:** an AES-256 protected PDF, unlocked; no preview and no overlap check; protection kept; written to a new file.
  - **Path B:** an unprotected PDF; no preview and no overlap check; written to a new file. It sets the limits alone on a platform where path A cannot run (no `crypto.subtle`). Question 8 was answered "not offered on phones and tablets", so path B never overwrites.
  - **Path C:** path A with the overlap check and the preview, one after the other.
  - A size or page count *completes* when 3 runs of 3 finish without an app reload, each run after a fresh app start.
  - The limits must also hold while sync downloads a large batch (2.8).
  - `P1` = half the largest image-heavy size that completes on paths A and B, rounded down to a multiple of 5 MB.
  - `P2` = half the largest text-heavy page count that completes on paths A and C, rounded down to a multiple of 50. It is lowered further if stamping that many pages on path A takes more than 60 s.
  - `P3` = half the largest size that completes on path C, rounded down to a whole MB, capped at 10 MB and at `P1`.
  - A PDF at both limits at once (`P1` MB with `P2` pages) must complete on all three paths. If it does not, both limits come down one step.
  - Android adds the peak memory per step (read, preflight, unlock, overlap check, pre-stamp, preview, protect, write) from `adb shell dumpsys meminfo`. The web view on iOS has no memory API, so iOS results are pass or fail.
- If half the largest size that completes is below 10 MB, the floor cannot hold with this margin. Question 2 (answered 2026-12-08) sets the rule: `P1` = 10 MB if the weakest device completes at least 15 MB; below 15 MB, that device is taken off the supported list.
- These are device limits, not format limits. The frozen surface of ADR-0009 is unchanged, and speed and memory use are outside it, so a later release may raise or lower them. A 20 MB kit package (the ADR-0009 cap) is measured too. If its import or export fails on the weakest device, the README lists that as a known limit; the format does not change.

#### 2.3 Degraded features

- pdf.js on mobile (`P4`): `pdf-preview.ts` has a flag per platform, set from the spike. Where pdf.js should work, the first failure to load it in a session (an error, or the 30 s timeout) is remembered, and pdf.js counts as unavailable for the rest of that session.
- Without pdf.js, or above `P3`, the dialog shows a note and enables **Stamp** without waiting:
  - "Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it."
  - "Preview and overlap check are skipped on phones and tablets for PDFs over <limit> MB. Check the stamped file before you send it."
- Up to `P3`, the pre-stamp runs even without pdf.js. The header and footer fit warnings come from the core, so they still show.
- On a phone or tablet only one pdf.js document is open at a time: the overlap check finishes before the pre-stamp and the preview start.
- The "Stamping…" notice shows for every stamp on a phone or tablet, not only above 5 MB.
- If the spike finds no `crypto.subtle` on a platform, AES-256 files there fail closed as today, but with a message about the device: "This PDF's encryption needs a feature this device does not offer. Stamp it on a computer." The message does not ship if the spike finds `crypto.subtle` on both platforms.
- An out-of-memory reload cannot be caught. The limits are the only defense, so they must hold on the weakest device.

#### 2.4 What stays desktop-only

- These stay desktop-only, with their guards unchanged: **Stamp a PDF from disk…**, the kit editor's **Import from disk…**, and **Choose a file from disk…** in kit and Rhino import. A plain `<input type=file>` may work on mobile, but there the whole file is read before any size check, a cloud file may have to download first, and the `cancel` event may not fire [unverified] (question 4).
- **Offer to stamp new PDFs**: on a phone or tablet the setting has no effect, and its settings row says so. Sync brings in PDFs that were made elsewhere. Offering would read and parse each one, often while the app is starting and syncing, and two devices could each stamp the same new PDF. The export step that the offer serves is desktop-only anyway ([research Q7](../research/brand-kit-findings.md#q7-mobile)).
- **Overwrite original** (question 8): on a phone or tablet the dialog has no **Overwrite original** switch, and the stamp always writes a new file, whatever the synced **Allow overwriting the original** says. An overwrite there has three risks that a new file does not have:
  - It is the heaviest write. The original is read again, and the backup and the stamped file are written while the input and the stamped bytes are still in memory. So it is the step where the system is most likely to end the app, and the step where that does the most harm [inferred].
  - Two devices may overwrite the same synced file. Sync then keeps one version or makes a conflict copy [inferred].
  - A device may stamp a file that another device has already overwritten, so the stamp is drawn twice.

  The setting keeps its value and its meaning on computers, and a phone never changes it (Decision 3).
- Everything else works on phones and tablets, including **Stamp the latest PDF export…**.

#### 2.5 Rollback

- `src/obsidian/mobile.ts` holds the constant `MOBILE_STAMPING_ENABLED` (`true`). Every stamp entry checks it when it is invoked. When it is `false` on a phone or tablet, the entry shows this notice and reads nothing: "Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected." Kits, settings and the kit editor keep working. The switch is a constant in the code, not a remote flag: the plugin stays local only.
- A problem found on phones after the release gets a patch release: a fix, or the switch set to `false`. A patch reaches only users who update, because the plugin has no network and no self-update.
- `isDesktopOnly` goes back to `true` only if the plugin cannot load on mobile at all. The result is silent and unverified. A phone may not be offered the update and stay on the faulty version [unverified]. With plugin sync, a phone may receive the new manifest and stop loading the plugin without a message [unverified]. Either way kits are vault files, so no kit is lost.

#### 2.6 Beta channel

- There is no public beta through BRAT for 0.3.0. The owner installs the release candidate in a vault that syncs its plugin folder to every test device, and uses it there for at least 7 days before the tag.
- A BRAT beta would need the release workflow to publish pre-release tags. Today it runs only on `X.Y.Z` tags, so a tag such as `0.3.0-beta.1` would not match [inferred]. 0.2.0 had few downloads, so a beta would add few testers (question 3).

#### 2.7 Kit files that are missing or cannot be used (every platform)

On a phone, the kit note may arrive before its logo, watermark image or letterhead, because sync is partial or still running. Today such a file is skipped with a note, and the stamp still writes. The result is a branded PDF without its letterhead or logo that looks finished. From 0.3.0, a kit file that cannot be used stops the stamp before anything is written (question 7).

- **Which files:** those the stamp would use, by the 0.2.1 rules, after the note overrides:
  - the logo, unless `logo-position` is `none`;
  - the watermark image, when the watermark is on;
  - the letterhead;
  - the first-page letterhead, when `first-page-letterhead` is on and it is a different file.
- **How they are detected:**
  - In `prepareStamp`, before any stamp work. The file is not in the vault on this device (no file at the path), the read fails, the file has 0 bytes, or its name is not PNG or JPG (images) or PDF (templates).
  - By the stamp, before the write. An image cannot be decoded, or a template is password-protected, has no usable first page, or cannot be read as a PDF. The core already reports these, as the warnings `watermark-image` and `letterhead`, and as an error for the logo. The Obsidian layer now treats them as a stop. When the dialog stamps for the preview, they show before **Stamp** is pressed. Otherwise they show when it is pressed (a phone above `P3`, the quick stamp), and nothing is written.
- **What the user sees:** the dialog names each file and the reason, and keeps **Stamp** off. It offers **Retry**, which reads the kit and its files again, **Edit kit…** and **Cancel**. On a computer it also offers **Stamp without them**, which stamps as 0.2.1 did and lists the same notes in the result notice. On a computer, a missing file is more often a deliberate change than an unfinished sync. The new-PDF notice's **Stamp** opens the dialog instead of stamping.
- **What it does not catch:** a file that is complete but older than on another device, and a partly written JPEG or PDF that still parses. pdf-lib embeds a JPEG without decoding it [inferred]. Sync tools that write a file only once it is complete make a missing file the common case [inferred].

#### 2.8 Background, return and repeated stamps (phones and tablets)

- **Background.** When the app goes to the background while the dialog is open (`visibilitychange` to `hidden`), the dialog stops the optional work and lets go of its memory:
  - the overlap check stops, and its partial result is dropped;
  - the stamped result of the preview is dropped;
  - the preview document is destroyed and its canvas released.

  The dialog keeps the PDF bytes (for a protected PDF, the unlocked bytes, so the password is not asked again) and the user's choices.
- **Return.** When the app comes back (`visible`) with the dialog still open, the check, the stamp for the preview and the preview run again. On a computer nothing changes.
- **A stamp in progress.** A stamp that has started (after **Stamp**) is not stopped, because a half-done write is worse than a finished one. If the system pauses it, it goes on when the app returns. If the system ends the app, the stamp is lost and the original is unchanged, because phones never overwrite (2.4). Whether such an end leaves a partial new file is recorded on the devices. If it does, the write goes to a temporary name first. On a phone or tablet, the "Stamping…" notice says to keep Obsidian open.
- **Repeated stamps.** Closing the dialog already drops the bytes, the stamped result and the kit, and destroys the preview document (Context). 0.3.0 adds the canvas release and a test that a closed dialog holds no bytes. The device checks stamp the same PDF 5 times in a row and track memory.
- **Sync.** Sync running during a stamp uses memory in the same app [inferred]. The limits are checked on the weakest device while sync downloads a large batch. If a stamp at the limits does not complete then, both limits come down one step.

### 3. Data and compatibility

- The kit schema stays 2. 0.3.0 adds no `data.json` key: the limits are constants, not settings. A later mobile-only setting would be an additive key (ADR-0009).
- **Synced settings.** `data.json` syncs with the plugin folder, so a phone gets the computer's settings.
  - A phone uses `kitsRoot`, `defaultKit`, `outputSuffix` and `tipDismissed` as a computer does.
  - `offerToStampNewPdfs` (2.4, question 5) and `allowOverwrite` (2.4, question 8) have no effect there. Their rows show the synced value, disabled, with a note, so a phone never changes them.
  - No key is added, removed, renamed or given a new type. Both keys keep their meaning on computers, where they act as before (ADR-0009). Unknown keys from a newer version are still kept.
- **Settings changed by sync.** The plugin implements `onExternalSettingsChange` (Obsidian 1.5.7, within `minAppVersion`). It reloads `data.json` when sync changes it, on every platform, so a device does not write stale values back on its next save. Two devices that change settings at the same moment still race: the last write of the whole file wins [inferred].
- Version skew, such as a phone on 0.3.0 and a computer on 0.2.x in one vault, needs nothing new: both read and write schema 2. It is checked by hand (U2, U3).
- The same code stamps on every platform, so the same input and kit give the same layout, within 0.5 pt (ADR-0009). Identical bytes are not promised across platforms. JavaScript engines may round functions such as `Math.cos` differently in the last digit, which can change a number in a rotated watermark [inferred].

### 4. Which platform flag decides what

- Device decisions use `Platform.isMobileApp`: the limits, the pdf.js flags, the pause switch, the watcher, the overwrite switch, **Stamp without them**, the background handling and the settings notes. A desktop that emulates the mobile UI behaves as a desktop.
- Layout uses CSS on Obsidian's body class for phones. The class is assumed to be `is-phone` [inferred] and is confirmed on a device.
- Files from outside the vault keep `Platform.isDesktopApp`.

### 5. Numbers that wait for the spike

`P1` to `P5` and the spike checks are listed in [§3 of the 0.3.0 proposal](../proposals/0.3.0-mobile.md#3-numbers-and-checks-from-the-spike). The owner answered the rules on 2026-12-08 and accepted this ADR the same day. The numbers are filled in from the owner's device results before the release candidate (task 12.11 there); until then they stay as named placeholders (see Status).

## Alternatives considered

1. **Stay desktop-only in 0.3.0:** no memory risk and nothing new to test. But it drops the release goal the owner set (D30). Rejected.
2. **Flip `isDesktopOnly` and keep the 50 MB question:** the least work. But 50 MB was never measured, an out-of-memory reload cannot be caught or explained afterwards, and "Continue?" asks a question users cannot answer. Rejected.
3. **Warn instead of refusing above the limit (Continue and Cancel):** strong tablets could still stamp large files. But users cannot judge memory, and an app reload halfway through a stamp is worse than a clear refusal. Rejected for 0.3.0 (question 1). A warning band between the limit and twice the limit can come later without a data change.
4. **Limits per device class, or from the device's memory:** more reach on strong devices. But WebKit has no `navigator.deviceMemory` and Android reports it only coarsely [inferred], and every class doubles the measurements. Rejected: one set, from the weakest device.
5. **A setting to raise or turn off the limits:** power users could stamp larger files. But a wrong value makes the app reload, and the setting can be added later as an additive key. Rejected for 0.3.0.
6. **Bundle pdf.js for devices where `loadPdfJs()` fails:** a preview everywhere. But AGENTS.md rule 7 allows pdf.js only through `loadPdfJs()`, and a second copy would make `main.js` much larger [inferred]. Rejected.
7. **Roll back by setting `isDesktopOnly` back to `true`:** no code needed. But the effect is silent and unverified: phones keep the faulty version, or stop loading the plugin without a word. Rejected as the plan; it stays the last resort for a plugin that cannot load on mobile at all.
8. **A separate plugin id for mobile:** isolates the risk. But the id is final (D1), and users would have two plugins with two sets of settings. Rejected.
9. **A public beta through BRAT:** more devices. But it needs pre-release tags in the release workflow and a second channel, for few testers. Rejected for 0.3.0 (question 3).
10. **Files from outside the vault on phones and tablets in 0.3.0:** convenient. But the pickers are untested, cloud files may download first, and the whole file is read before any size check. Deferred (question 4).
11. **Skip a missing kit file with a note, as in 0.2.1:** no change. But on a phone an unfinished sync makes it common, and the result looks finished. Rejected (question 7).
12. **Stop for missing kit files on phones and tablets only:** no desktop change. But the same kit would then stamp differently on a computer, and the desktop quick stamp writes such a PDF with the note only in its result notice. Rejected (question 7).
13. **Honor Overwrite original on phones and tablets:** the same behavior everywhere. But it is the heaviest write, two devices can overwrite one synced file, and a stamp can be drawn twice. Rejected (question 8).
14. **A setting that allows overwriting on this device only:** for example kept in Obsidian's local storage, which does not sync. But it is a new setting with its own screen and tests. Rejected for 0.3.0.
15. **Stop the stamp itself when the app goes to the background:** frees the most memory. But a stamp takes seconds, the user may only glance at another app, and stopping during the write is worse than finishing it. Rejected.

## Consequences

- **Positive:**
  - Phones and tablets can stamp vault PDFs with the same kits and the same layout as a computer.
  - The limits come from measurements, not a guess.
  - Kits, packages, note properties and settings do not change.
  - A patch release can pause stamping on phones in one explicit step.
  - On every platform, a kit file that has not synced yet can no longer be left out of a branded PDF without the user knowing.
  - A device reloads settings that sync changed, so it does not write stale values back.
- **Negative / Trade-offs:**
  - Large PDFs cannot be stamped on phones and tablets, even on a device that could handle them.
  - On a platform without pdf.js there is no preview and no overlap check.
  - A phone that syncs the plugin folder loads the plugin without the user choosing it.
  - The four-device checklist becomes part of every minor release.
  - `isDesktopOnly: false` cannot be taken back cleanly.
  - The limits rest on the owner's test devices.
  - On a computer, a kit that names a missing file needs **Stamp without them** or a kit fix: one step more than in 0.2.x (question 7).
  - Phones and tablets cannot overwrite the original.
  - Switching to another app during the checks makes them run again on return.

## Questions for the owner

All answered by the owner on 2026-12-08, each as recommended. The decision numbers of the [proposal](../proposals/0.3.0-mobile.md#2-decisions-for-the-owner) are D33 (accept this ADR: **yes**) and D34 to D41 for questions 1 to 8, in order.

1. **Above the limit: refuse or warn? (D34)** Answered: refuse, with **Close** only, for both size and pages. Trade-off: a strong tablet cannot stamp a file it could handle. In return, a weak phone never reloads halfway through a stamp after a question the user could not judge. A warning band can be added later.
2. **The numbers. (D35)** Answered: the rule of Decision 2.2 is approved; the numbers follow the spike. If the weakest device cannot complete 20 MB, `P1` would fall below the 10 MB floor. Then `P1` = 10 MB as long as that device completes at least 15 MB (a margin of 1.5). Below 15 MB, that device is taken off the supported list and the README says so. Trade-off: a thinner safety margin versus fewer supported devices.
3. **A beta first? (D36)** Answered: no beta. The owner runs a release candidate on 4 devices, in a synced vault, for at least 7 days before 0.3.0 ships. Trade-off: more devices and users versus a release workflow change, a second channel to maintain, and few testers. Not chosen: an opt-in beta (Alternative 9).
4. **Files from outside the vault on phones and tablets in 0.3.0? (D37)** Answered: no, even if the spike shows that `<input type=file>` works. Revisit in 0.3.x. Trade-off: the convenience of stamping a PDF from Files or Downloads versus a new test surface: the `cancel` event, cloud files, and an unbounded read before the size check.
5. **Offer to stamp new PDFs on phones and tablets? (D38)** Answered: desktop only. Trade-off: no notice on the phone versus notices for every PDF that sync brings in, reads while the app starts, and duplicate stamps from two devices.
6. **Rollback. (D39)** Answered: the pause switch in a patch release (F32). `isDesktopOnly` goes back to `true` only if the plugin cannot load on mobile at all. Trade-off: one constant and one check in the code versus a plugin that disappears from phones silently, or a faulty version that stays on them. Not chosen: a desktop-only patch (Alternative 7).
7. **Kit files that are missing or cannot be used: stop on every platform? (D40)** Answered: yes (2.7). The stamp stops on every platform. The dialog names each file and why, keeps **Stamp** off, and offers **Retry**, **Edit kit…** and **Cancel**; on a computer only, it also offers **Stamp without them**. This changes approved desktop behavior: the lead of the letterhead and watermark messages in APP-FLOW §2.6, TRD §5.5.6 and §5.5.8, check W3 and two README paragraphs. Trade-off: one more step on a computer when a file was left out on purpose, versus a branded PDF without its letterhead or logo that looks finished. Not chosen: stopping on phones and tablets only (no desktop change, but the same kit would then stamp differently on a computer), and no **Stamp without them** anywhere (the strictest; a computer user would have to fix the kit first).
8. **Overwrite original on phones and tablets? (D41)** Answered: not offered there; the stamp always writes a new file, whatever the synced setting says (2.4). Trade-off: someone who overwrites on a computer gets a new file on a phone and tidies up by hand, versus an overwrite that the system may end halfway through, two devices that overwrite one synced file, and a stamp drawn twice.

## Follow-up doc changes

The exact edits to the PRD, APP-FLOW, TRD, IMPLEMENTATION-PLAN, TESTING-GUIDE, RELEASE.md and README are in [docs/proposals/0.3.0-mobile.md](../proposals/0.3.0-mobile.md). Those docs are `Approved`, so the edits needed the owner's approval (AGENTS.md rule 4). The owner approved them on 2026-12-08 and they were applied that day, each recorded in the change log of its doc. The exceptions are the README edits (proposal §11) and the issue-template and CHANGELOG items of §12, which come with task 12.10. With the acceptance, three more changes were made:

- ADR-0003's status becomes "Superseded by ADR-0011 (from 0.3.0)".
- Both index rows in [README.md](README.md) change.
- The project facts line in AGENTS.md names this ADR.

## Note of 2026-12-10: 0.3.0 released without the device run

On 2026-12-10 the owner decided in chat to release 0.3.0 now. This overrides two things: decision D36 (the release candidate runs for at least 7 days on every test device, §2.6 above) and the 0.3.0 item of [RELEASE.md §2.1](../RELEASE.md#21-pre-release-checklist) (the device checks and the skew checks of TESTING-GUIDE §4, and no {P placeholder left in the docs). The status stays Accepted.

- **Shipped values.** The five values are the provisional constants of the code, set without device measurement: P1 = 10 MB (MOBILE_MAX_BYTES), P2 = 200 pages (MOBILE_MAX_PAGES), P3 = 5 MB (MOBILE_CHECK_MAX_BYTES), P4 = pdf.js is tried on every platform (PDFJS_PLATFORM_FLAGS, all true), P5 = start-time budget not measured. They are listed in [TRD §6.2](../TRD.md#62-device-limits), and the {P1} to {P5} symbols in the docs keep defining the derivation rules.
- **Follow-up.** The measurements of task 12.1, the TESTING-GUIDE §4 device checks and the release-candidate run (task 12.11) move to after the release. If they find a problem, the fix is a patch release. For a serious problem, the pause switch of 2.5 (D39) ships in 0.3.1. The measured values replace the shipped ones in a later patch once task 12.1 is done.
