# Mobile spike (throwaway, never merged)

A measurement build for ROADMAP 0.3.0. It answers, with numbers from a real phone and tablet, whether PDF Brand Kit can
support mobile. It is not product code.

It is a separate plugin (id `pdf-brand-kit-spike`, name "PDF Brand Kit (mobile spike)", version `0.3.0-spike.1`), so it
cannot collide with the real plugin. It contains the whole real plugin code (core, stamp service, pdf.js preview, kit
editor, stamp dialog) but starts with only three commands, and runs probes on demand.

## Use a test vault, not your real vault

- Make a new empty vault just for this, and use **one device at a time**, or a separate test vault per device. Two
  devices writing the same results note and `spike-pdfs/` folder through sync will mix their results.
- The spike creates files in it. Everything except the results note lives in the folder `spike-pdfs/` (about 200 MB at
  the end: test PDFs, their stamped copies and the sample kit under `spike-pdfs/Brand kits/Spike Kit/`). The results
  note is `PDF Brand Kit spike results.md` at the vault root.
- **If the vault is in iCloud, the sync cannot be turned off, and a full run uploads about 200 MB.** Run the variant
  **Run mobile spike (skip test files over 10 MB)** first; it makes about 40 MB of files. Run the full one afterwards
  if you want the 25 and 50 MB results.
- The spike does not touch any other file in the vault and makes no network request.
- To clean up completely: delete the test vault. (The command "Permanently delete the spike test files" deletes only
  the `spike-pdfs/` folder, permanently, without going through the trash. The results note stays.)

## Get the plugin into the vault

The build output is the folder `dist-spike/` with three files: `main.js`, `manifest.json`, `styles.css`.
To build it again on the computer: `npm ci`, then `npm run build:spike`.

Copy those three files into this folder of the test vault, creating it if needed:

```text
<vault>/.obsidian/plugins/pdf-brand-kit-spike/
```

`.obsidian` is a hidden folder, which is the awkward part on a phone. Ways that work without root or a developer tool:

- **iPhone or iPad.** Create the test vault in Obsidian on the device with "Store in iCloud", or on a computer inside
  iCloud Drive, and let it sync to the device. On a computer the vault is here:
  - Mac: Finder, iCloud Drive, Obsidian, `<vault>` (Cmd+Shift+. shows hidden folders such as `.obsidian`);
  - Windows: `iCloudDrive\iCloud~md~obsidian\<vault>` in your user folder (turn on "show hidden items" in Explorer).

  Copy the three files into `.obsidian/plugins/pdf-brand-kit-spike/` there. iCloud brings them to the device. The Files
  app does not show `.obsidian`, so do the copy on the computer. Obsidian Sync also works: turn on "Installed community
  plugins" in Sync settings on both devices.
- **Android.** Create the test vault on the device (internal storage, for example under `Documents`), then copy the
  three files into `.obsidian/plugins/pdf-brand-kit-spike/` inside it. From a Windows PC: with a USB cable (the device
  shows up as a drive and shows hidden folders). From a Mac: with a file-transfer app for Android, since the Mac does
  not mount the device by itself. From either: with any sync tool you already use between a computer folder and the
  device folder, or a file manager on the device that can show hidden files.

(These routes are the usual ones; they were not tried on your devices.)

## Turn it on

1. In the test vault: Settings, Community plugins. If "Restricted mode" is on, choose "Turn on community plugins".
2. If the list does not show "PDF Brand Kit (mobile spike)", close Obsidian completely and open it again (or use the
   reload button next to "Installed plugins").
3. Switch on "PDF Brand Kit (mobile spike)".

## Run it

1. Plug the device in, set the screen to stay on (iOS: Settings, Display and Brightness, Auto-Lock, Never; Android:
   screen timeout long enough), close other apps, and keep Obsidian in the foreground until it finishes. Do not
   switch apps while it runs.
2. Open the command palette (on a phone: swipe down on the note; on a tablet: the command icon or the menu) and run
   **Run mobile spike (skip test files over 10 MB)** first, or **Run mobile spike** for everything. A notice at the top
   shows the step that is running.
3. It asks three things of you, early on:
   - **File input dialog.** Tap "Choose a PDF" and pick **a small PDF (a few MB) with nothing private in it** from the
     device (Files, iCloud Drive, Downloads), then tap "Close". If nothing happens, or the picker does not open, tap
     "Close" anyway. That is a result too. The note records only the length of the file name, whether it ends in
     `.pdf`, the size and type; not the name. A file above 20 MB is not read.
   - **Kit editor.** Look at it: can you read everything, scroll to the end, reach the Save and Cancel buttons, is any
     text cut off? Then close it with the X or Cancel.
   - **Stamp dialog.** The same: is the preview visible, can you reach the "Stamp" button? Then close it with Cancel.
4. After the dialogs the rest runs by itself, from small to large files (10, 100 and 500 pages; 1, 5, 10, 25 and 50 MB).
   It may take several minutes on a phone. The notice ends with "Spike finished". The last steps (rendering the large
   stamped files that the real dialog would not preview, and two very large canvases) are not product steps; they run
   last on purpose, because they can use a lot of memory.

If the app freezes, restarts or is closed by the system, open it again and read the results note: every step writes a
`STARTED` line before it runs and a result line after it. The last `STARTED` line without a result line is the step that
crashed. Then run the "skip test files over 10 MB" variant to get the remaining numbers without the big files.
(Each run adds a new `## Run` section to the note; nothing is overwritten.)

When you are done, delete the test vault (or run **Permanently delete the spike test files (spike-pdfs folder)**, then
disable and delete the plugin).

## Send the results back

Open the note `PDF Brand Kit spike results.md` at the vault root, select all, copy, and paste the text into your message
(or share the file with the share button, or copy it over with the same route you used for the plugin). Also tell me:

- the device model and OS version, and how much memory it has;
- whether the app was killed, restarted or froze at any point, and at which step;
- a screenshot of the kit editor and one of the stamp dialog, or a line about what looked wrong (cut off text, buttons
  out of reach, preview missing);
- optional: how long the app takes to start with the plugin enabled compared with disabled (a stopwatch is enough).

## What the note contains

Each line is `status | step | duration | JS heap before -> after (peak sampled) | detail`. The `## Run` header carries the
platform flags (`isIosApp`, `isAndroidApp`, `isPhone`, `isTablet`).

- `a1 environment`, `a2`: platform flags, Obsidian version, user agent, screen size, whether Web Crypto works (needed
  for password protection), memory APIs, startup numbers, and the largest canvas the device can draw.
- `b`: pdf.js through Obsidian's `loadPdfJs()`: load time, rendering the first two pages at the preview scale (with a
  check that the canvas is not blank), and the text extraction of the overlap check on 100 pages. (The spike calls
  `loadPdfJs()` directly in b1, a deliberate spike-only exception to the project rule that pdf.js is used only through
  `pdf-preview.ts`.)
- `d`: whether a file arrived from `<input type="file">`, with the facts listed above.
- `e`: whether the kit editor and the stamp dialog opened without an error, how long until they had loaded (the buttons
  existed; the preview canvas or an error text appeared; at most 30 s), and their size against the screen. The duration
  of an `e` step is the opening plus that wait, not the time you spend looking at the dialog. The duration of the `d`
  step does include your tapping.
- `c`: the stamp pipeline for each test file: read, preflight, prepare kit, stamp (includes the pdf-lib load and save),
  write to the vault, overlap check, preview of the first two pages (only when the result is within the dialog's own
  10 MB limit), and for the 10 MB file the password protection. The sample kit has every feature on, including shrink
  content and a cover page.
- `x`: not product steps, at the very end: a preview render of the stamped files above 10 MB, and the 8192 and 11000
  pixel canvases.

### How far to trust the numbers

- **The test PDFs are a best case.** They are generated: uncompressed streams, PDF 1.4, no embedded fonts, sample text
  only, noise images that are never decoded by the stamp. Real documents (many objects, embedded fonts, compressed
  streams, scans) cost more. Treat every time and every size as a lower bound.
- **Memory.** `performance.memory` exists on Chromium (Android, desktop) and not on iOS (the line says "not available";
  then the useful signal is whether a step finished or the app was killed). Where it exists:
  - it covers only the main-thread JS heap: not the pdf.js worker, not canvas bitmaps, and possibly not ArrayBuffers;
  - without site isolation Chromium rounds the values and refreshes them rarely, which is likely in Android WebView;
    a1 has a freeze check that prints "performance.memory looks frozen" when it does not move;
  - the 20 ms sampler misses peaks inside synchronous pdf-lib work.
  Use heap numbers as indications, and "did it finish" as the hard result.
- **Startup.** "Module evaluation" is the time from the first line of `main.js` to the end of its imports; it excludes
  reading, parsing and compiling the file. The `onload` number is the spike's own three-command `onload`, not the real
  plugin's (which also loads settings, builds the kit store, starts a watcher and registers the commands and settings
  tab). A stopwatch comparison of app start with the plugin on and off is the better number.
