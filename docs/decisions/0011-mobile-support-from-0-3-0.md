# ADR-0011: Mobile support from release 0.3.0

- **Date:** 2026-12-08
- **Status:** Proposed. When accepted, it supersedes [ADR-0003](0003-desktop-only-first-release.md).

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

What is not known yet. A throwaway spike build running in parallel measures these on the owner's devices:

- Whether `loadPdfJs()` works on iOS and Android, and with a worker [unverified].
- Peak memory per step, and the largest file and page count that the weakest device can stamp [unverified]. When the app's web view runs out of memory, the system ends it and the app reloads. The plugin cannot catch this, and the dialog is gone [inferred].
- Whether `<input type=file>` works on mobile, and whether it fires `cancel` [unverified].
- Whether a vault that syncs its plugin folder starts the plugin on a phone at the next start once `isDesktopOnly` is `false`, and does not start it while it is `true` [unverified].
- Whether `crypto.subtle` is available in the mobile app's web view [unverified].

`isDesktopOnly: false` is hard to take back (Decision 2.5). It also brings the plugin, through sync, onto the phones of people who never chose to use it there. [ADR-0009](0009-data-compatibility-across-plugin-versions.md) makes version skew between devices normal.

## Decision

### 1. Scope

Release 0.3.0 sets `isDesktopOnly: false`. On iOS, iPadOS and Android (`Platform.isMobileApp`), everything that stamps a vault PDF on desktop also works:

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
  - **Path B:** an unprotected PDF with **Overwrite original** on.
  - **Path C:** path A with the overlap check and the preview, one after the other.
  - A size or page count *completes* when 3 runs of 3 finish without an app reload, each run after a fresh app start.
  - `P1` = half the largest image-heavy size that completes on paths A and B, rounded down to a multiple of 5 MB.
  - `P2` = half the largest text-heavy page count that completes on paths A and C, rounded down to a multiple of 50. It is lowered further if stamping that many pages on path A takes more than 60 s.
  - `P3` = half the largest size that completes on path C, rounded down to a whole MB, capped at 10 MB and at `P1`.
  - A PDF at both limits at once (`P1` MB with `P2` pages) must complete on all three paths. If it does not, both limits come down one step.
  - Android adds the peak memory per step (read, preflight, unlock, overlap check, pre-stamp, preview, protect, write) from `adb shell dumpsys meminfo`. The web view on iOS has no memory API, so iOS results are pass or fail.
- If half the largest size that completes is below 10 MB, the floor cannot hold with this margin. The owner decides (question 2).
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
- Everything else works on phones and tablets, including **Overwrite original** and **Stamp the latest PDF export…**.

#### 2.5 Rollback

- `src/obsidian/mobile.ts` holds the constant `MOBILE_STAMPING_ENABLED` (`true`). Every stamp entry checks it when it is invoked. When it is `false` on a phone or tablet, the entry shows this notice and reads nothing: "Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected." Kits, settings and the kit editor keep working. The switch is a constant in the code, not a remote flag: the plugin stays local only.
- A problem found on phones after the release gets a patch release: a fix, or the switch set to `false`. A patch reaches only users who update, because the plugin has no network and no self-update.
- `isDesktopOnly` goes back to `true` only if the plugin cannot load on mobile at all. The result is silent and unverified. A phone may not be offered the update and stay on the faulty version [unverified]. With plugin sync, a phone may receive the new manifest and stop loading the plugin without a message [unverified]. Either way kits are vault files, so no kit is lost.

#### 2.6 Beta channel

- There is no public beta through BRAT for 0.3.0. The owner installs the release candidate in a vault that syncs its plugin folder to every test device, and uses it there for at least 7 days before the tag.
- A BRAT beta would need the release workflow to publish pre-release tags. Today it runs only on `X.Y.Z` tags, so a tag such as `0.3.0-beta.1` would not match [inferred]. 0.2.0 had few downloads, so a beta would add few testers (question 3).

### 3. Data and compatibility

- The kit schema stays 2. 0.3.0 adds no `data.json` key: the limits are constants, not settings. A later mobile-only setting would be an additive key (ADR-0009).
- Version skew, such as a phone on 0.3.0 and a computer on 0.2.x in one vault, needs nothing new: both read and write schema 2. It is checked by hand (U2, U3).
- The same code stamps on every platform, so the same input and kit give the same layout, within 0.5 pt (ADR-0009). Identical bytes are not promised across platforms. JavaScript engines may round functions such as `Math.cos` differently in the last digit, which can change a number in a rotated watermark [inferred].

### 4. Which platform flag decides what

- Device decisions use `Platform.isMobileApp`: the limits, the pdf.js flags, the pause switch, the watcher and the settings note. A desktop that emulates the mobile UI gets no limits.
- Layout uses CSS on Obsidian's body class for phones. The class is assumed to be `is-phone` [inferred] and is confirmed on a device.
- Files from outside the vault keep `Platform.isDesktopApp`.

### 5. Numbers that wait for the spike

`P1` to `P5` and the spike checks are listed in [§3 of the 0.3.0 proposal](../proposals/0.3.0-mobile.md#3-numbers-and-checks-from-the-spike). The numbers are filled in before implementation (task 12.1 there). This ADR can be accepted with the rules alone.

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

## Consequences

- **Positive:**
  - Phones and tablets can stamp vault PDFs with the same kits and the same layout as a computer.
  - The limits come from measurements, not a guess.
  - Kits, packages, note properties and settings do not change.
  - A patch release can pause stamping on phones in one explicit step.
- **Negative / Trade-offs:**
  - Large PDFs cannot be stamped on phones and tablets, even on a device that could handle them.
  - On a platform without pdf.js there is no preview and no overlap check.
  - A phone that syncs the plugin folder loads the plugin without the user choosing it.
  - The four-device checklist becomes part of every minor release.
  - `isDesktopOnly: false` cannot be taken back cleanly.
  - The limits rest on the owner's test devices.

## Questions for the owner

1. **Above the limit: refuse or warn?** Recommendation: refuse, with **Close** only, for both size and pages. Trade-off: a strong tablet cannot stamp a file it could handle. In return, a weak phone never reloads halfway through a stamp after a question the user could not judge. A warning band can be added later.
2. **The numbers.** Recommendation: approve the rule of Decision 2.2 now; the numbers follow the spike. If the weakest device cannot complete 20 MB, `P1` would fall below the 10 MB floor. Then set `P1` = 10 MB as long as that device completes at least 15 MB (a margin of 1.5). Below 15 MB, take that device off the supported list and say so in the README. Trade-off: a thinner safety margin versus fewer supported devices.
3. **A beta first?** Recommendation: no public BRAT beta. The owner runs the release candidate in a synced vault on every test device for at least 7 days. Trade-off: more devices and users versus a release workflow change, a second channel to maintain, and few testers.
4. **Files from outside the vault on phones and tablets in 0.3.0?** Recommendation: no, even if the spike shows that `<input type=file>` works. Revisit in 0.3.x. Trade-off: the convenience of stamping a PDF from Files or Downloads versus a new test surface: the `cancel` event, cloud files, and an unbounded read before the size check.
5. **Offer to stamp new PDFs on phones and tablets?** Recommendation: desktop only. Trade-off: no notice on the phone versus notices for every PDF that sync brings in, reads while the app starts, and duplicate stamps from two devices.
6. **Rollback.** Recommendation: the pause switch in a patch release. Set `isDesktopOnly` back to `true` only if the plugin cannot load on mobile at all. Trade-off: one constant and one check in the code versus a plugin that disappears from phones silently, or a faulty version that stays on them.

## Follow-up doc changes

The exact edits to the PRD, APP-FLOW, TRD, IMPLEMENTATION-PLAN, TESTING-GUIDE, RELEASE.md and README are in [docs/proposals/0.3.0-mobile.md](../proposals/0.3.0-mobile.md). Those docs are `Approved`, so the edits wait for the owner's approval (AGENTS.md rule 4). When this ADR is accepted, three more changes follow:

- ADR-0003's status becomes "Superseded by ADR-0011 (from 0.3.0)".
- Both index rows in [README.md](README.md) change.
- The project facts line in AGENTS.md names this ADR.
