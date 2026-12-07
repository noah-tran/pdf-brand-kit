import { Notice, Platform } from 'obsidian';
import BrandKitPlugin from '../src/obsidian/main';
import { NewPdfWatcher } from '../src/obsidian/new-pdf-watcher';
import { VaultKitStore } from '../src/obsidian/vault-kit-store';
import { SPIKE_FOLDER, deleteSpikeFiles, runAll } from './probes';
import { SpikeRun } from './runner';
import { TIMING } from './timing';

// Every import above has been evaluated here (esbuild runs dependencies first).
TIMING.evalEnd = performance.now();

/**
 * The mobile spike. It extends the real plugin so the dialogs get the object they expect, but replaces
 * `onload` with a minimal one: three commands and nothing else. The real services are created only
 * when a probe needs them. The whole real bundle is still loaded, so the size and evaluation cost are realistic.
 */
export default class SpikePlugin extends BrandKitPlugin {
  private running = false;

  override async onload(): Promise<void> {
    TIMING.onloadStart = performance.now();
    this.addCommand({ id: 'run-mobile-spike', name: 'Run mobile spike', callback: () => void this.runSpike(Infinity) });
    this.addCommand({
      id: 'run-mobile-spike-small',
      name: 'Run mobile spike (skip test files over 10 MB)',
      callback: () => void this.runSpike(10),
    });
    this.addCommand({
      id: 'delete-spike-files',
      name: 'Permanently delete the spike test files (spike-pdfs folder)',
      callback: () => void this.deleteFiles(),
    });
    TIMING.onloadEnd = performance.now();
  }

  private async runSpike(maxMB: number): Promise<void> {
    if (this.running) {
      new Notice('The spike is already running.');
      return;
    }
    this.running = true;
    const run = new SpikeRun(this.app);
    try {
      const flags = (['isIosApp', 'isAndroidApp', 'isPhone', 'isTablet'] as const).map((k) => `${k}=${Platform[k]}`).join(' ');
      await run.append(
        `\n## Run ${new Date().toISOString()} (spike ${this.manifest.version}, limit ${Number.isFinite(maxMB) ? `${maxMB} MB` : 'none'}; ${flags})\n`,
      );
      // The real services, created on demand (the real onload does this at every start).
      await this.loadSettings();
      // In memory only (saveSettings is a no-op below): the sample kit lives inside spike-pdfs/, so deleting that
      // folder removes everything except the results note.
      this.settings.kitsRoot = `${SPIKE_FOLDER}/Brand kits`;
      this.store = new VaultKitStore(this.app, () => this.settings.kitsRoot);
      this.watcher = new NewPdfWatcher(this); // never started: it would watch the vault
      await runAll({ plugin: this, run, maxMB, manifestDir: this.manifest.dir ?? '', manifestVersion: this.manifest.version });
      await run.append(`- DONE | all probes finished | ${(performance.now() - run.started).toFixed(0)} ms in total`);
      run.finish('Spike finished. Results are in "PDF Brand Kit spike results.md".');
    } catch (e) {
      await run.append(`- ERROR | the run itself failed | ${e instanceof Error ? e.message : String(e)}`);
      run.finish(`Spike failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.running = false;
    }
  }

  /** The spike never writes settings: the kits root above is an in-memory override. */
  override async saveSettings(): Promise<void> {
    // Intentionally empty.
  }

  private async deleteFiles(): Promise<void> {
    try {
      const n = await deleteSpikeFiles(this.app);
      new Notice(`Permanently deleted the spike-pdfs folder (${n} files).`);
    } catch (e) {
      new Notice(`Could not delete spike-pdfs: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}
