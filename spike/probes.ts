// The spike probes. They call the real functions of the plugin (core, stamp service, pdf-preview, dialogs).
// Deliberate, spike-only exception to project rule 7 (pdf.js only via src/obsidian/pdf-preview.ts): probe b1 calls
// Obsidian's loadPdfJs() directly, to time it and read the pdf.js version. Product code must not do this.
import { Notice, Platform, apiVersion, loadPdfJs } from 'obsidian';
import type { App, Modal, TFile } from 'obsidian';
import {
  DEFAULT_KIT,
  findBandOverlaps,
  inspectEncryption,
  preflight,
  protectPdf,
  unlockPdf,
} from '../src/core';
import type { Kit, PreflightResult } from '../src/core';
import type BrandKitPlugin from '../src/obsidian/main';
import { KitEditorModal } from '../src/obsidian/kit-editor-modal';
import { PREVIEW_MAX_BYTES, extractTextBoxes, openPreviewDocument } from '../src/obsidian/pdf-preview';
import { StampModal } from '../src/obsidian/stamp-modal';
import {
  needsOverlapCheck,
  overlapWarnings,
  prepareStamp,
  readPdf,
  runStamp,
  scanNote,
  writeNewOutput,
} from '../src/obsidian/stamp-service';
import type { PreparedStamp } from '../src/obsidian/stamp-service';
import { ensureFolder, toArrayBuffer } from '../src/obsidian/vault-utils';
import { FileProbeModal, whenClosed } from './modals';
import { generatePdf } from './pdfgen';
import { mb, memAvailable, memSnap } from './runner';
import type { ProbeOut, SpikeRun } from './runner';
import { TIMING } from './timing';

export const SPIKE_KIT_ID = 'Spike Kit';
export const SPIKE_FOLDER = 'spike-pdfs';
const TEST_PASSWORD = 'spike-test-password';
const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export interface SpikeCtx {
  plugin: BrandKitPlugin;
  run: SpikeRun;
  /** Largest test file to stamp, in MB (Infinity = all). */
  maxMB: number;
  manifestDir: string;
  manifestVersion: string;
}

// ------------------------------------------------------------------------------------------ sample kit

/** A sample kit that switches every drawing feature on: header, footer, page numbers, logo, watermark, cover, shrink. */
function spikeKit(): Kit {
  return {
    ...DEFAULT_KIT,
    name: 'Spike Kit',
    logo: 'assets/logo.png',
    'logo-position': 'header-left',
    'header-left': 'Sample Kit',
    'header-center': '{title}',
    'header-right': '{date}',
    'footer-left': '{file}',
    'footer-center': 'Page {page} of {pages}',
    'footer-right': 'Confidential',
    'page-numbers': true,
    watermark: true,
    'watermark-text': 'DRAFT',
    cover: true,
    'cover-title': '{title}',
    'cover-subtitle': 'Sample cover page',
    'cover-date': '{date}',
    'shrink-content': true,
  };
}

async function makeLogoPng(): Promise<Uint8Array | null> {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 80;
    const g = canvas.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#2F5BEA';
    g.fillRect(0, 0, 240, 80);
    g.fillStyle = '#ffffff';
    g.font = 'bold 36px sans-serif';
    g.fillText('SAMPLE', 24, 54);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Creates the sample kit through the real kit store (folder, kit.md, logo). */
export async function ensureSpikeKit(plugin: BrandKitPlugin): Promise<string> {
  const store = plugin.store;
  if (!store.listIdsSync().includes(SPIKE_KIT_ID)) await store.create('Spike Kit');
  const logo = await makeLogoPng();
  const kit = spikeKit();
  if (logo) await store.writeAsset(SPIKE_KIT_ID, 'assets/logo.png', logo);
  else {
    kit.logo = '';
    kit['logo-position'] = 'none';
  }
  await store.save(SPIKE_KIT_ID, kit);
  plugin.settings.defaultKit = SPIKE_KIT_ID;
  return SPIKE_KIT_ID;
}

// -------------------------------------------------------------------------------------------- vault io

export async function writeVault(app: App, path: string, bytes: Uint8Array): Promise<TFile> {
  const existing = app.vault.getFileByPath(path);
  if (existing) {
    await app.vault.modifyBinary(existing, toArrayBuffer(bytes));
    return existing;
  }
  return app.vault.createBinary(path, toArrayBuffer(bytes));
}

/** Deletes a file through the vault API, so the vault index stays in step (no false "File already exists"). */
async function removeIfExists(app: App, path: string): Promise<void> {
  const file = app.vault.getFileByPath(path);
  if (file) await app.vault.delete(file, true);
  // A file the index does not know yet (just synced) is removed on disk.
  else if (await app.vault.adapter.exists(path)) await app.vault.adapter.remove(path);
}

// --------------------------------------------------------------------------------------- a: environment

type Loose = Record<string, unknown>;

async function environment(ctx: SpikeCtx): Promise<ProbeOut> {
  const nav = navigator as unknown as Loose;
  const perf = performance as unknown as Loose;
  const lines: string[] = [];
  const add = (k: string, v: unknown) => lines.push(`${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);

  add('Obsidian apiVersion', apiVersion);
  add('plugin', `${ctx.manifestVersion} (dir ${ctx.manifestDir})`);
  add('Platform', {
    isMobile: Platform.isMobile,
    isMobileApp: Platform.isMobileApp,
    isDesktopApp: Platform.isDesktopApp,
    isIosApp: Platform.isIosApp,
    isAndroidApp: Platform.isAndroidApp,
    isPhone: Platform.isPhone,
    isTablet: Platform.isTablet,
    isMacOS: Platform.isMacOS,
    isWin: Platform.isWin,
    isLinux: Platform.isLinux,
    isSafari: Platform.isSafari,
  });
  add('userAgent', navigator.userAgent);
  add('navigator.platform', String(nav['platform']));
  add('hardwareConcurrency', navigator.hardwareConcurrency);
  add('deviceMemory (GB, capped at 8)', nav['deviceMemory'] ?? 'not available');
  add('screen', `${screen.width}x${screen.height}, avail ${screen.availWidth}x${screen.availHeight}`);
  add('window inner', `${window.innerWidth}x${window.innerHeight}`);
  add('visualViewport', window.visualViewport ? `${window.visualViewport.width}x${window.visualViewport.height}` : 'not available');
  add('devicePixelRatio', window.devicePixelRatio);
  add('orientation', screen.orientation ? screen.orientation.type : 'not available');

  // Where the code runs: decides whether Web Crypto (encryption) and workers (pdf.js) are there.
  add('origin', `${location.protocol}//${location.host}`);
  add('isSecureContext', window.isSecureContext);
  add('crossOriginIsolated', window.crossOriginIsolated);
  add('crypto.subtle', typeof crypto !== 'undefined' && crypto.subtle ? 'present' : 'MISSING');
  try {
    const digest = await crypto.subtle.digest('SHA-256', new Uint8Array([1, 2, 3]));
    const key = await crypto.subtle.importKey('raw', new Uint8Array(32), 'AES-CBC', false, ['encrypt']);
    await crypto.subtle.encrypt({ name: 'AES-CBC', iv: new Uint8Array(16) }, key, new Uint8Array(16));
    add('crypto.subtle works', `SHA-256 and AES-CBC ok (digest ${digest.byteLength} bytes)`);
  } catch (e) {
    add('crypto.subtle works', `FAILED: ${e instanceof Error ? e.message : String(e)}`);
  }
  add('Worker', typeof Worker);
  add('OffscreenCanvas', typeof OffscreenCanvas);
  add('WebAssembly', typeof WebAssembly);
  add('structuredClone', typeof structuredClone);
  add('File.arrayBuffer', typeof File !== 'undefined' && typeof File.prototype.arrayBuffer === 'function');

  // Memory.
  const m = memSnap();
  add('performance.memory', memAvailable() ? `used ${mb(m.used ?? 0)} MB, total ${mb(m.total ?? 0)} MB, limit ${mb(m.limit ?? 0)} MB` : 'not available');
  add(
    'heap numbers: limits',
    'performance.memory covers only the main-thread JS heap (not the pdf.js worker, canvas bitmaps, and possibly not ArrayBuffers). Without site isolation Chromium rounds the values and refreshes them rarely (likely in Android WebView). The 20 ms sampler misses peaks inside synchronous pdf-lib work. Treat heap numbers as indications only.',
  );
  if (memAvailable()) {
    // Freeze check: allocate about 20 MB of JS objects and see whether the reading moves.
    const before = memSnap().used ?? 0;
    const junk: { n: number; s: string }[] = [];
    for (let i = 0; i < 250_000; i++) junk.push({ n: i, s: `item ${i}` });
    await sleep(50);
    const after = memSnap().used ?? 0;
    add(
      'performance.memory freeze check',
      after === before
        ? `performance.memory looks frozen (${mb(before)} MB before and after allocating about 20 MB of objects, ${junk.length} items)`
        : `changes with allocation (${mb(before)} -> ${mb(after)} MB after allocating about 20 MB of objects, ${junk.length} items)`,
    );
  }
  const measure = perf['measureUserAgentSpecificMemory'];
  if (typeof measure !== 'function') add('measureUserAgentSpecificMemory', 'not available');
  else if (!window.crossOriginIsolated) add('measureUserAgentSpecificMemory', 'API exists but is not allowed (page is not cross-origin isolated)');
  else {
    try {
      const r = (await (measure as () => Promise<{ bytes: number }>).call(performance)) as { bytes: number };
      add('measureUserAgentSpecificMemory', `${mb(r.bytes)} MB`);
    } catch (e) {
      add('measureUserAgentSpecificMemory', `failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  try {
    const est = await navigator.storage.estimate();
    add('storage.estimate', `usage ${mb(est.usage ?? 0)} MB of quota ${mb(est.quota ?? 0)} MB`);
  } catch {
    add('storage.estimate', 'not available');
  }

  // Startup.
  let bundle = 'unknown';
  try {
    const stat = await ctx.plugin.app.vault.adapter.stat(`${ctx.manifestDir}/main.js`);
    if (stat) bundle = `${(stat.size / 1024).toFixed(0)} KB`;
  } catch {
    // Stat is optional.
  }
  add('main.js size', bundle);
  const t0 = TIMING.t0;
  add(
    'startup: module evaluation of the whole real bundle (first line of main.js to end of imports; EXCLUDES reading, parsing and compiling main.js)',
    t0 !== undefined ? `${(TIMING.evalEnd - t0).toFixed(1)} ms` : 'not measured',
  );
  add(
    "startup: the spike's own onload() (3 addCommand calls only; NOT the real plugin's onload, which also loads settings, builds the kit store, starts a vault watcher and registers about 10 commands and a settings tab)",
    `${(TIMING.onloadEnd - TIMING.onloadStart).toFixed(2)} ms`,
  );
  add('startup: performance.now() at bundle start / onload start / onload end', `${t0?.toFixed(0)} / ${TIMING.onloadStart.toFixed(0)} / ${TIMING.onloadEnd.toFixed(0)} ms since page load`);

  const bad = lines.filter((l) => l.includes('MISSING') || l.includes('FAILED'));
  return { detail: bad.length > 0 ? `PROBLEMS: ${bad.join(' ; ')}` : 'see the lines below', lines };
}

/** Squares of these sides are drawn. The small ones run early; the big ones run last (they can kill a low-memory phone). */
const CANVAS_SIDES_EARLY = [2048, 3000, 4096, 5000];
const CANVAS_SIDES_LATE = [8192, 11000];

function canvasLimits(sides: number[]): ProbeOut {
  const out: string[] = [];
  for (const side of sides) {
    const canvas = document.createElement('canvas');
    try {
      canvas.width = side;
      canvas.height = side;
      const g = canvas.getContext('2d');
      if (!g) {
        out.push(`${side}x${side}: no context`);
        continue;
      }
      g.fillStyle = '#f00';
      g.fillRect(0, 0, 4, 4);
      out.push(`${side}x${side}: ${g.getImageData(1, 1, 1, 1).data[0] === 255 ? 'ok' : 'BLANK'}`);
    } catch (e) {
      out.push(`${side}x${side}: ${e instanceof Error ? e.message : 'failed'}`);
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }
  return out.join(', ');
}

// ------------------------------------------------------------------------------------------ b: pdf.js

/** Renders page index 0 (the cover of a stamped file) and page index 1 (an image page) and reports each. */
async function renderFirstPage(bytes: Uint8Array): Promise<string> {
  const doc = await openPreviewDocument(bytes);
  try {
    const host = document.body.createDiv();
    host.hide();
    try {
      const parts: string[] = [`${doc.pageCount} pages`];
      for (const index of [0, 1]) {
        if (index >= doc.pageCount) break;
        const t0 = performance.now();
        await doc.render(index, host);
        const ms = performance.now() - t0;
        const canvas = host.querySelector('canvas');
        if (!canvas) {
          parts.push(`page index ${index}: NO canvas was drawn`);
          continue;
        }
        const g = canvas.getContext('2d');
        let dark = 0;
        let samples = 0;
        if (g) {
          // Sample the bitmap: a page that came out all white would still "succeed" with a broken pdf.js.
          const data = g.getImageData(0, 0, canvas.width, canvas.height).data;
          for (let i = 0; i < data.length; i += 4 * 97) {
            samples++;
            if ((data[i] ?? 255) < 200) dark++;
          }
        }
        parts.push(`page index ${index}: canvas ${canvas.width}x${canvas.height}, ${ms.toFixed(0)} ms, dark samples ${dark}/${samples}${dark === 0 ? ' (BLANK?)' : ''}`);
      }
      return parts.join('; ');
    } finally {
      host.remove();
    }
  } finally {
    doc.destroy();
  }
}

// ----------------------------------------------------------------------------------- test files

interface Case {
  label: string;
  pages: number;
  /** Target file size in MB (0 = text only). */
  mb: number;
  images: number;
  /** Also protect the stamped copy with a password. */
  encrypt?: boolean;
}

const CASES: Case[] = [
  { label: '10 pages', pages: 10, mb: 0, images: 0 },
  { label: '100 pages', pages: 100, mb: 0, images: 0 },
  { label: '500 pages', pages: 500, mb: 0, images: 0 },
  { label: '1 MB', pages: 10, mb: 1, images: 10 },
  { label: '5 MB', pages: 10, mb: 5, images: 10 },
  { label: '10 MB', pages: 10, mb: 10, images: 10, encrypt: true },
  { label: '25 MB', pages: 10, mb: 25, images: 10 },
  { label: '50 MB', pages: 10, mb: 50, images: 10 },
];

const slug = (label: string) => label.toLowerCase().replace(/\s+/g, '-');
const inputPath = (label: string) => `${SPIKE_FOLDER}/in-${slug(label)}.pdf`;

async function generateInput(app: App, c: Case): Promise<string> {
  await ensureFolder(app, SPIKE_FOLDER);
  const bytes = generatePdf({ pages: c.pages, imageBytes: Math.round(c.mb * 1024 * 1024), images: c.images, title: `Sample ${c.label}` });
  await writeVault(app, inputPath(c.label), bytes);
  return `${mb(bytes.length)} MB, ${c.pages} pages`;
}

async function prepare(ctx: SpikeCtx, file: TFile, pre: PreflightResult): Promise<PreparedStamp> {
  return prepareStamp(ctx.plugin, SPIKE_KIT_ID, { note: null, properties: {}, title: null }, file.basename, pre.title);
}

// ------------------------------------------------------------------------------- c: stamp pipeline

interface Held {
  file?: TFile;
  input?: Uint8Array;
  pre?: PreflightResult;
  prepared?: PreparedStamp;
  output?: Uint8Array;
}

async function runCase(ctx: SpikeCtx, c: Case): Promise<void> {
  const { app } = ctx.plugin;
  const { run } = ctx;
  const tag = `c ${c.label}`;
  const held: Held = {};

  if (!(await run.probe(`${tag}: generate and write input`, () => generateInput(app, c)))) return;
  held.file = app.vault.getFileByPath(inputPath(c.label)) ?? undefined;
  if (!held.file) return;
  const file = held.file;

  const read = await run.probe(`${tag}: read`, async () => {
    held.input = await readPdf(app, file);
    return `${mb(held.input.length)} MB`;
  });
  if (!read || !held.input) return;
  const input = held.input;

  await run.probe(`${tag}: preflight`, async () => {
    held.pre = await preflight(input);
    return `pages ${held.pre.pageCount}, encrypted ${held.pre.encrypted}, error ${held.pre.error ?? 'none'}`;
  });
  if (!held.pre) return;
  const pre = held.pre;

  await run.probe(`${tag}: prepare kit`, async () => {
    held.prepared = await prepare(ctx, file, pre);
    return `errors ${held.prepared.errors.length}, notes ${held.prepared.notes.length}, logo ${held.prepared.assets.logo ? held.prepared.assets.logo.length + ' bytes' : 'none'}`;
  });
  const prepared = held.prepared;
  if (!prepared) return;

  const stamped = await run.probe(`${tag}: stamp (stampPdf, includes the pdf-lib load and save)`, async () => {
    const result = await runStamp(input, prepared);
    held.output = result.bytes;
    const codes = [...new Set(result.warnings.map((w) => w.code))].join(',') || 'none';
    return `in ${mb(input.length)} MB, out ${mb(result.bytes.length)} MB, warnings ${result.warnings.length} (${codes})`;
  });
  if (!stamped || !held.output) return;
  const output = held.output;

  const outPath = `${SPIKE_FOLDER}/out-${slug(c.label)} (branded).pdf`;
  await removeIfExists(app, outPath);
  await run.probe(`${tag}: write output to the vault`, async () => {
    const f = await writeNewOutput(ctx.plugin, outPath, output);
    return `${f.path}, ${mb(f.stat.size)} MB`;
  });

  // The overlap check the stamp dialog runs (pdf.js text boxes + the core band check), 10 s budget as in the dialog.
  await run.probe(`${tag}: overlap check (pdf.js text, real budget)`, async () => {
    if (!needsOverlapCheck(prepared, pre.pageCount)) return 'not needed';
    // extractTextBoxes directly (not readTextBoxes, which swallows the error): a pdf.js failure is recorded.
    const scan = await extractTextBoxes(input);
    const warnings = overlapWarnings(prepared, scan);
    return `checked ${scan.checked} of ${scan.total} pages, stopped by ${scan.stoppedBy}, warnings ${warnings.length}${scanNote(scan) ? ` (${scanNote(scan)})` : ''}`;
  });

  // The dialog previews the stamped result unless it is above PREVIEW_MAX_BYTES. A larger result is rendered only
  // in the forced pass after every case (`forcedPreviews`), so a crash there cannot hide the later cases.
  if (output.length > PREVIEW_MAX_BYTES) {
    await run.append(`- SKIPPED | ${tag}: preview | above the dialog's limit of ${mb(PREVIEW_MAX_BYTES)} MB; see the forced pass at the end`);
  } else {
    await run.probe(`${tag}: preview of the stamped result (pdf.js render, page indexes 0 and 1)`, () => renderFirstPage(output));
  }

  if (c.encrypt) {
    const holder: { protectedBytes?: Uint8Array } = {};
    await run.probe(`${tag}: encrypt the stamped copy (protectPdf AES-256, test password)`, async () => {
      holder.protectedBytes = await protectPdf(output, {
        userPassword: TEST_PASSWORD,
        permissions: { print: 'high', modify: true, copy: true, annotate: true, fillForms: true, accessibility: true, assemble: true },
      });
      return `out ${mb(holder.protectedBytes.length)} MB`;
    });
    const encrypted = holder.protectedBytes;
    if (encrypted) {
      await run.probe(`${tag}: open the encrypted copy again (inspectEncryption + unlockPdf)`, async () => {
        const info = await inspectEncryption(encrypted);
        const unlocked = await unlockPdf(encrypted, TEST_PASSWORD);
        return `needsPassword ${info?.needsPassword}, unlock ${unlocked.ok ? 'ok' : `failed (${unlocked.reason})`}`;
      });
    }
  }
  await sleep(300); // let the garbage collector see the dropped buffers before the next, larger case
}

/** Not a product step: renders the stamped results the dialog would not preview (above its size limit), largest last. */
async function forcedPreviews(ctx: SpikeCtx, ran: Case[]): Promise<void> {
  const { app } = ctx.plugin;
  for (const c of ran) {
    const path = `${SPIKE_FOLDER}/out-${slug(c.label)} (branded).pdf`;
    const file = app.vault.getFileByPath(path);
    if (!file || file.stat.size <= PREVIEW_MAX_BYTES) continue;
    await ctx.run.probe(
      `x forced preview of ${c.label} output (NOT A PRODUCT STEP: the dialog skips files above ${mb(PREVIEW_MAX_BYTES)} MB; pdf.js render of page indexes 0 and 1)`,
      async () => renderFirstPage(await readPdf(app, file)),
    );
  }
}

// -------------------------------------------------------------------------------------------- the run

function describeModal(modal: Modal): string {
  const r = modal.modalEl.getBoundingClientRect();
  const content = modal.contentEl;
  const overflowX = content.scrollWidth > content.clientWidth + 1;
  const errors = [...content.querySelectorAll('.pdf-brand-kit-error')].map((e) => (e as HTMLElement).innerText.trim()).filter(Boolean);
  return [
    `modal ${Math.round(r.width)}x${Math.round(r.height)} in a ${window.innerWidth}x${window.innerHeight} window`,
    `horizontal overflow ${overflowX}`,
    `canvas ${content.querySelector('canvas') ? 'present' : 'none'}`,
    `buttons ${[...content.querySelectorAll('button')].map((b) => (b as HTMLElement).innerText.trim()).filter(Boolean).slice(0, 8).join(' / ')}`,
    `error text ${errors.length > 0 ? errors.join(' ; ') : 'none'}`,
  ].join(', ');
}

const READY_TIMEOUT_MS = 30_000;

/** Polls every 100 ms until `ready()` is true or the timeout passes. */
async function waitUntil(ready: () => boolean): Promise<{ ok: boolean; ms: number }> {
  const t0 = performance.now();
  while (!ready()) {
    if (performance.now() - t0 > READY_TIMEOUT_MS) return { ok: false, ms: performance.now() - t0 };
    await sleep(100);
  }
  return { ok: true, ms: performance.now() - t0 };
}

/**
 * Opens a dialog, waits until `ready` says it has loaded (polled every 100 ms, at most 30 s), records, then waits
 * for the owner to close it. The probe's duration is the open plus the wait, not the time the owner looks at it.
 */
async function dialogProbe(ctx: SpikeCtx, name: string, make: () => Modal, ready: (modal: Modal) => boolean, readyWhat: string): Promise<void> {
  let closed: Promise<void> | null = null;
  await ctx.run.probe(
    name,
    async () => {
      const t0 = performance.now();
      const modal = make();
      closed = whenClosed(modal);
      modal.open();
      const openMs = performance.now() - t0;
      const waited = await waitUntil(() => ready(modal));
      await sleep(300); // one more beat for the layout to settle before it is measured
      return `open() took ${openMs.toFixed(0)} ms and did not throw; ${readyWhat} ${waited.ok ? `after ${waited.ms.toFixed(0)} ms` : `NOT reached within ${READY_TIMEOUT_MS} ms (TIMED OUT)`}; ${describeModal(modal)}`;
    },
    { quiet: true },
  );
  if (closed) {
    new Notice('Spike: look at the dialog, then close it to go on.', 5000);
    await closed;
  }
}

export async function runAll(ctx: SpikeCtx): Promise<void> {
  const { run, plugin } = ctx;
  const app = plugin.app;

  await run.probe('a1 environment', () => environment(ctx));
  await run.probe('a2 canvas size limits (small squares; the big ones run at the end)', async () => canvasLimits(CANVAS_SIDES_EARLY));

  // Kit and a small test PDF the dialogs need.
  const kitOk = await run.probe('setup: create the sample kit through the real kit store', async () => {
    await ensureSpikeKit(plugin);
    return `kit "${SPIKE_KIT_ID}" in "${plugin.settings.kitsRoot}"`;
  });
  const testCase: Case = { label: 'test', pages: 10, mb: 1, images: 10 };
  await run.probe('setup: generate the small test PDF (10 pages, about 1 MB)', () => generateInput(app, testCase));
  const testFile = app.vault.getFileByPath(inputPath(testCase.label));

  // b: pdf.js
  await run.probe('b1 loadPdfJs()', async () => {
    const lib = (await loadPdfJs()) as { version?: string; getDocument?: unknown } | undefined;
    return `loaded ${lib ? 'yes' : 'NO'}, getDocument ${typeof lib?.getDocument}, version ${lib?.version ?? 'unknown'}`;
  });
  if (testFile) {
    await run.probe('b2 pdf.js: open test PDF and render page 1 at the stamp preview scale (real openPreviewDocument)', async () =>
      renderFirstPage(await readPdf(app, testFile)),
    );
  }
  const hundred = CASES.find((c) => c.label === '100 pages')!;
  if (await run.probe('b3 setup: generate the 100-page text PDF', () => generateInput(app, hundred))) {
    const file = app.vault.getFileByPath(inputPath(hundred.label));
    if (file && kitOk) {
      await run.probe('b3 pdf.js: overlap-check text extraction on 100 pages (real extractTextBoxes + findBandOverlaps)', async () => {
        const bytes = await readPdf(app, file);
        const pre = await preflight(bytes);
        const prepared = await prepare(ctx, file, pre);
        // extractTextBoxes directly (not readTextBoxes, which swallows the error): a pdf.js failure is recorded.
        const scan = await extractTextBoxes(bytes);
        const items = scan.pages.reduce((n, p) => n + p.items.length, 0);
        const direct = findBandOverlaps(prepared.kit, scan.pages, { totalPages: scan.total });
        return `checked ${scan.checked} of ${scan.total} pages, stopped by ${scan.stoppedBy}, ${items} text boxes, overlap warnings ${direct.length}`;
      });
    }
  }

  // d: file input
  await run.probe(
    'd file input: <input type=file accept=application/pdf> (needs your tap; the time includes your tapping)',
    async () => {
      const modal = new FileProbeModal(app);
      const closed = whenClosed(modal);
      modal.open();
      await closed;
      const p = modal.pick;
      if (p.outcome === 'file') {
        // Only facts about the file, never its name (a device file name can hold private data).
        const read = p.tooLarge ? ', too large, not read' : p.readMs !== undefined ? `, read into memory in ${p.readMs.toFixed(0)} ms` : '';
        return `FILE ARRIVED: name length ${p.nameLength}, ends in .pdf ${p.endsWithPdf}, ${p.size} bytes, type "${p.type}"${read}${p.readError ? `, read failed: ${p.readError}` : ''}`;
      }
      return p.outcome === 'cancelled' ? 'NO FILE: the picker was cancelled' : 'NO FILE: nothing was chosen before the dialog was closed';
    },
    { quiet: true },
  );

  // e: dialogs on a small screen (the owner looks at them by eye)
  if (kitOk) {
    await dialogProbe(
      ctx,
      'e1 kit editor opens (screen size: look at it, then close it)',
      () => new KitEditorModal(plugin, SPIKE_KIT_ID),
      (modal) => modal.contentEl.querySelectorAll('button').length > 0,
      'its buttons existed',
    );
    if (testFile) {
      await dialogProbe(
        ctx,
        'e2 stamp dialog opens on the test PDF (look at it, then close it)',
        () => new StampModal(plugin, { kind: 'vault', file: testFile }),
        (modal) => modal.contentEl.querySelector('canvas, .pdf-brand-kit-error') !== null,
        'a preview canvas or an error text appeared',
      );
    }
  }

  // c: the stamp pipeline, smallest first, largest last
  const ran: Case[] = [];
  for (const c of CASES) {
    if (c.mb > ctx.maxMB) {
      await run.append(`- SKIPPED | c ${c.label} | above the ${ctx.maxMB} MB limit of this run`);
      continue;
    }
    if (!kitOk) {
      await run.append(`- SKIPPED | c ${c.label} | the sample kit could not be created`);
      continue;
    }
    await runCase(ctx, c);
    ran.push(c);
  }

  // Not product steps, last on purpose: they can use a lot of memory and kill a low-memory device.
  await forcedPreviews(ctx, ran);
  if (Number.isFinite(ctx.maxMB)) {
    await run.append('- SKIPPED | a2 canvas size limits, big squares (8192, 11000) | not run in the "skip over 10 MB" variant');
  } else {
    await run.probe('a2 canvas size limits, big squares (NOT A PRODUCT STEP; last on purpose)', async () => canvasLimits(CANVAS_SIDES_LATE));
  }
}

/** Deletes the whole spike-pdfs folder (test PDFs, outputs and the sample kit) through the vault API, permanently. */
export async function deleteSpikeFiles(app: App): Promise<number> {
  const folder = app.vault.getFolderByPath(SPIKE_FOLDER);
  if (!folder) {
    // Not in the index (for example just synced): remove it on disk.
    if (!(await app.vault.adapter.exists(SPIKE_FOLDER))) return 0;
    const listing = await app.vault.adapter.list(SPIKE_FOLDER);
    await app.vault.adapter.rmdir(SPIKE_FOLDER, true);
    return listing.files.length;
  }
  const count = app.vault.getFiles().filter((f) => f.path.startsWith(`${SPIKE_FOLDER}/`)).length;
  await app.vault.delete(folder, true);
  return count;
}
