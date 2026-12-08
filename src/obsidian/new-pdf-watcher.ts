import { Notice, Platform, TAbstractFile, TFile } from 'obsidian';
import { preflight } from '../core';
import type { PreflightResult } from '../core';
import type BrandKitPlugin from './main';
import { findNoteForPdf, getNoteInfo, pickInitialKit } from './note-context';
import { quickStamp, readPdf } from './stamp-service';
import { isPdf } from './vault-utils';

/** How many times a new PDF is checked for being complete (each retry follows a vault 'modify'). */
const MAX_PARSE_ATTEMPTS = 5;
/** Longest wait for the next 'modify' of a PDF that does not parse yet. */
const MODIFY_WAIT_MS = 10_000;
/** Longest wait for the metadata cache to index the matching note. */
const CACHE_WAIT_MS = 5_000;
/** How long the offer notice stays on screen. */
const OFFER_NOTICE_MS = 20_000;

interface Wait {
  /** Resolves true when the event arrived, false on timeout or cancel. */
  promise: Promise<boolean>;
  cancel: () => void;
}

/** Watches for new PDFs in the vault (F6): remembers the latest one and optionally offers to stamp it. */
export class NewPdfWatcher {
  private latest: TFile | null = null;
  private disposed = false;
  private readonly ownPaths = new Set<string>();
  private readonly modifyWaiters = new Map<string, Set<() => void>>();
  private readonly cacheWaiters = new Map<string, Set<() => void>>();

  constructor(private readonly plugin: BrandKitPlugin) {}

  /** Starts listening once the workspace is ready, so files loaded at startup are ignored. */
  start(): void {
    this.plugin.register(() => {
      this.disposed = true;
    });
    this.plugin.app.workspace.onLayoutReady(() => {
      const { vault, metadataCache } = this.plugin.app;
      this.plugin.registerEvent(vault.on('create', (file) => this.onCreate(file)));
      this.plugin.registerEvent(vault.on('modify', (file) => this.notify(this.modifyWaiters, file.path)));
      this.plugin.registerEvent(metadataCache.on('changed', (file) => this.notify(this.cacheWaiters, file.path)));
    });
  }

  /** Marks a path as written by this plugin so it is never offered for stamping. */
  markOwn(path: string): void {
    this.ownPaths.add(path);
  }

  /** Undoes `markOwn` when the write failed, so a later file at that path is not skipped. */
  unmarkOwn(path: string): void {
    this.ownPaths.delete(path);
  }

  /** The most recently created PDF that still exists, or null. */
  get lastPdf(): TFile | null {
    const file = this.latest;
    if (!file) return null;
    return this.current(file);
  }

  private current(file: TFile): TFile | null {
    const found = this.plugin.app.vault.getAbstractFileByPath(file.path);
    return found instanceof TFile ? found : null;
  }

  private onCreate(file: TAbstractFile): void {
    if (!isPdf(this.plugin.app, file)) return;
    if (this.ownPaths.delete(file.path)) return;
    const kitsRoot = this.plugin.store.root;
    if (kitsRoot !== '' && (file.path === kitsRoot || file.path.startsWith(`${kitsRoot}/`))) return;
    const suffix = this.plugin.settings.outputSuffix;
    if (suffix !== '' && file.basename.endsWith(suffix)) return;
    this.latest = file;
    // A phone or tablet never offers (D38, TRD §6.4): the PDF is only remembered for "Stamp the latest PDF export…".
    // Nothing is read here, so a PDF that sync brings in costs no memory, whatever the synced setting says.
    if (Platform.isMobileApp) return;
    if (!this.plugin.settings.offerToStampNewPdfs) return;
    void this.offerWhenReady(file);
  }

  /** Waits until the PDF can be read and its note is indexed, then shows the offer. Never throws. */
  private async offerWhenReady(file: TFile): Promise<void> {
    try {
      if (!(await this.waitUntilReadable(file))) return;
      await this.waitForNoteCache(file);
      if (this.disposed) return;
      this.offer(file);
    } catch {
      // A new-file offer is a convenience; never let it surface an error.
    }
  }

  /**
   * The exporter may still be writing. Check that the file parses; if not, wait for the next
   * vault 'modify' of that path and check again, up to a few attempts.
   */
  private async waitUntilReadable(file: TFile): Promise<boolean> {
    for (let attempt = 1; attempt <= MAX_PARSE_ATTEMPTS; attempt++) {
      if (!this.current(file)) return false;
      // Arm before reading so a 'modify' that arrives while parsing is not missed.
      const nextWrite = this.arm(this.modifyWaiters, file.path, MODIFY_WAIT_MS);
      const pre = await this.tryPreflight(file);
      if (pre?.encrypted) {
        // A password-protected PDF is stamped only through the dialog's password step (it cannot be
        // stamped unattended), so the new-PDF notice does not offer it.
        nextWrite.cancel();
        return false;
      }
      if (pre !== null && pre.error === null) {
        nextWrite.cancel();
        return true;
      }
      if (attempt === MAX_PARSE_ATTEMPTS) {
        nextWrite.cancel();
        break;
      }
      if (!(await nextWrite.promise)) return false; // nobody is writing it any more
    }
    return false;
  }

  private async tryPreflight(file: TFile): Promise<PreflightResult | null> {
    try {
      return await preflight(await readPdf(this.plugin.app, file));
    } catch {
      return null;
    }
  }

  /** If the PDF's note exists but the metadata cache has not indexed it yet, wait (bounded) for it. */
  private async waitForNoteCache(file: TFile): Promise<void> {
    const app = this.plugin.app;
    const note = findNoteForPdf(app, file);
    if (!note) return;
    const wait = this.arm(this.cacheWaiters, note.path, CACHE_WAIT_MS);
    if (app.metadataCache.getFileCache(note) !== null) {
      wait.cancel();
      return;
    }
    await wait.promise;
  }

  /**
   * Waits for one event on a path. The timeout is registered with the plugin, so it is cleared
   * when the plugin unloads.
   */
  private arm(waiters: Map<string, Set<() => void>>, path: string, timeoutMs: number): Wait {
    let finish: (arrived: boolean) => void = () => undefined;
    const promise = new Promise<boolean>((resolve) => {
      let done = false;
      const onEvent = () => finish(true);
      const timer = this.plugin.registerInterval(window.setTimeout(() => finish(false), timeoutMs));
      finish = (arrived) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        const set = waiters.get(path);
        set?.delete(onEvent);
        if (set && set.size === 0) waiters.delete(path);
        resolve(arrived);
      };
      const set = waiters.get(path) ?? new Set<() => void>();
      set.add(onEvent);
      waiters.set(path, set);
    });
    return { promise, cancel: () => finish(false) };
  }

  private notify(waiters: Map<string, Set<() => void>>, path: string): void {
    const set = waiters.get(path);
    if (!set) return;
    for (const listener of [...set]) listener();
  }

  private offer(file: TFile): void {
    const app = this.plugin.app;
    if (this.disposed || !this.current(file)) return;
    void this.plugin.store.list().then((kits) => {
      if (this.disposed || kits.length === 0) return;
      const info = getNoteInfo(app, file);
      const pick = pickInitialKit(kits, info.properties, this.plugin.settings.defaultKit);
      const kit = kits.find((k) => k.id === pick.id);
      if (!kit) return;

      // The notice hides itself (Obsidian's own timer), so there is no timer of ours to clean up.
      const notice = new Notice('', OFFER_NOTICE_MS);
      const box = notice.messageEl;
      box.empty();
      box.createDiv({ text: `Stamp '${file.name}' with '${kit.name}'?` });
      const row = box.createDiv({ cls: 'pdf-brand-kit-notice-actions' });
      row.createEl('button', { text: 'Stamp', cls: 'mod-cta' }).addEventListener('click', () => {
        notice.hide();
        void quickStamp(this.plugin, file, kit.id);
      });
      row.createEl('button', { text: 'Choose kit…' }).addEventListener('click', () => {
        notice.hide();
        this.plugin.stampPdfFile(file);
      });
      row.createEl('button', { text: 'Dismiss' }).addEventListener('click', () => notice.hide());
    });
  }
}
