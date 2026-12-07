# Mobile spike (throwaway, never merged)

A measurement build for ROADMAP 0.3.0. It answers, with numbers from a real phone and tablet, whether PDF Brand Kit can
support mobile. It is not product code.

It is a separate plugin (id `pdf-brand-kit-spike`, name "PDF Brand Kit (mobile spike)", version `0.3.0-spike.1`), so it
cannot collide with the real plugin. It contains the whole real plugin code (core, stamp service, pdf.js preview, kit
editor, stamp dialog) but starts with only three commands, and runs probes on demand.

## Use a test vault, not your real vault

- Make a new empty vault just for this. The spike creates files in it: the folder `spike-pdfs/` (about 200 MB at the
  end: test PDFs and their stamped copies), the folder `Brand kits/Spike Kit/`, and the note
  `PDF Brand Kit spike results.md` at the vault root.
- If that vault syncs (Obsidian Sync, iCloud, another service), those files sync too. Turn sync off for it, or delete
  `spike-pdfs/` afterwards (the command "Delete the spike test PDFs" does it).
- The spike does not touch any other file in the vault and makes no network request.

## Get the plugin into the vault

The build output is the folder `dist-spike/` with three files: `main.js`, `manifest.json`, `styles.css`.
To build it again on the computer: `npm ci`, then `npm run build:spike`.

Copy those three files into this folder of the test vault, creating it if needed:

```text
<vault>/.obsidian/plugins/pdf-brand-kit-spike/
```

`.obsidian` is a hidden folder, which is the awkward part on a phone. Ways that work without root or a developer tool:

- **iPhone or iPad.** Create the test vault in Obsidian on the device with "Store in iCloud", or on a Mac or Windows PC
  with iCloud Drive and let it sync to the device. Copy the three files into `.obsidian/plugins/pdf-brand-kit-spike/`
  on the computer (a Mac shows hidden folders with Cmd+Shift+.). iCloud brings them to the device. The Files app does not
  show `.obsidian`, so do the copy on the computer. Obsidian Sync also works: turn on "Installed community plugins" in
  Sync settings on both devices.
- **Android.** Create the test vault on the device (internal storage, for example under `Documents`), then copy the three
  files with a USB cable from a computer (the device shows up as a drive and shows hidden folders), or with a file manager
  that can show hidden files, or with any sync tool you already use (Syncthing, a cloud drive) between a computer vault
  folder and the device folder.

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
   **Run mobile spike**. A notice at the top shows the step that is running.
3. It asks three things of you, early on:
   - **File input dialog.** Tap "Choose a PDF", pick any PDF from the device (Files, iCloud Drive, Downloads), then tap
     "Close". If nothing happens, or the picker does not open, tap "Close" anyway. That is a result too.
   - **Kit editor.** Look at it: can you read everything, scroll to the end, reach the Save and Cancel buttons, is any
     text cut off? Then close it with the X or Cancel.
   - **Stamp dialog.** The same: is the preview visible, can you reach the "Stamp" button? Then close it with Cancel.
4. After the dialogs the rest runs by itself, from small to large files (10, 100 and 500 pages; 1, 5, 10, 25 and 50 MB).
   It may take several minutes on a phone. The notice ends with "Spike finished".

If the app freezes, restarts or is closed by the system, open it again and read the results note: every step writes a
`STARTED` line before it runs and a result line after it. The last `STARTED` line without a result line is the step that
crashed. Then run **Run mobile spike (skip test files over 10 MB)** to get the remaining numbers without the big files.
(Each run adds a new `## Run` section to the note; nothing is overwritten.)

When you are done, run **Delete the spike test PDFs (spike-pdfs folder)**, then disable and delete the plugin.

## Send the results back

Open the note `PDF Brand Kit spike results.md` at the vault root, select all, copy, and paste the text into your message
(or share the file with the share button, or copy it over with the same route you used for the plugin). Also tell me:

- the device model and OS version, and how much memory it has;
- whether the app was killed, restarted or froze at any point, and at which step;
- a screenshot of the kit editor and one of the stamp dialog, or a line about what looked wrong (cut off text, buttons
  out of reach, preview missing);
- optional: how long the app takes to start with the plugin enabled compared with disabled (a stopwatch is enough).

## What the note contains

Each line is `status | step | duration | JS heap before -> after (peak sampled) | detail`.

- `a1 environment` and `a2`: platform flags, Obsidian version, user agent, screen size, whether Web Crypto works
  (needed for password protection), memory APIs, startup time of the plugin (`main.js` evaluation and `onload`), and the
  largest canvas the device can draw.
- `b`: pdf.js through Obsidian's `loadPdfJs()`: load time, rendering page 1 at the preview scale (with a check that the
  canvas is not blank), and the text extraction of the overlap check on 100 pages.
- `d`: whether a file arrived from `<input type="file">`, with its name and size.
- `e`: whether the kit editor and the stamp dialog opened without an error, and their size against the screen.
- `c`: the stamp pipeline for each test file: read, preflight, prepare kit, stamp (includes the pdf-lib load and save),
  write to the vault, overlap check, preview, and for the 10 MB file the password protection. The duration of the
  `d` and `e` steps includes the time you took.

Memory: the JS heap lines use `performance.memory` where it exists (Android, desktop). On iOS it does not, and the line
says "not available"; then the useful signal is whether a step finished or the app was killed.
