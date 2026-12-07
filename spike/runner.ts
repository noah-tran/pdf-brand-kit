// Result note, memory readings and the probe runner. Every probe writes a STARTED line before it runs
// and a result line after it, so a crash (the OS killing the app) still leaves everything up to the crash.
import { Notice } from 'obsidian';
import type { App } from 'obsidian';

export const RESULTS_PATH = 'PDF Brand Kit spike results.md';

const MB = 1024 * 1024;

export interface MemSnap {
  used: number | null;
  total: number | null;
  limit: number | null;
}

interface ChromiumMemory {
  usedJSHeapSize: number;
  totalJSHeapSize: number;
  jsHeapSizeLimit: number;
}

export function memAvailable(): boolean {
  return Boolean((performance as unknown as { memory?: ChromiumMemory }).memory);
}

export function memSnap(): MemSnap {
  const m = (performance as unknown as { memory?: ChromiumMemory }).memory;
  if (!m) return { used: null, total: null, limit: null };
  return { used: m.usedJSHeapSize, total: m.totalJSHeapSize, limit: m.jsHeapSizeLimit };
}

export const mb = (bytes: number): string => (bytes / MB).toFixed(1);

/** Samples used JS heap while a probe runs (only as often as the event loop gets a turn). */
class PeakSampler {
  peak = 0;
  private timer = 0;
  start(): void {
    this.peak = memSnap().used ?? 0;
    if (!memAvailable()) return;
    this.timer = window.setInterval(() => {
      const used = memSnap().used ?? 0;
      if (used > this.peak) this.peak = used;
    }, 20);
  }
  stop(): number | null {
    window.clearInterval(this.timer);
    const used = memSnap().used ?? 0;
    if (used > this.peak) this.peak = used;
    return memAvailable() ? this.peak : null;
  }
}

function memText(before: MemSnap, after: MemSnap, peak: number | null): string {
  if (before.used === null || after.used === null) return 'not available';
  const limit = after.limit !== null ? `, limit ${mb(after.limit)}` : '';
  return `heap ${mb(before.used)} -> ${mb(after.used)} MB (peak sampled ${peak !== null ? mb(peak) : '?'}${limit})`;
}

export type ProbeOut = void | string | { detail?: string; lines?: string[] };

const oneLine = (s: string): string => s.replace(/\s*\r?\n\s*/g, ' / ').replace(/\|/g, '/');

/** Writes the results note and runs probes. */
export class SpikeRun {
  private notice: Notice | null = null;
  private writeFailed = false;
  readonly started = performance.now();
  /** Errors from outside the awaited call chain (a dialog's own async code), collected while a probe runs. */
  private stray: string[] = [];
  private readonly onError = (e: ErrorEvent) => this.stray.push(`error event: ${e.message}`);
  private readonly onRejection = (e: PromiseRejectionEvent) => {
    const r: unknown = e.reason;
    this.stray.push(`unhandled rejection: ${r instanceof Error ? `${r.name}: ${r.message}` : String(r)}`);
  };

  constructor(readonly app: App) {}

  async append(text: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    try {
      if (!(await adapter.exists(RESULTS_PATH))) await adapter.write(RESULTS_PATH, '# PDF Brand Kit spike results\n\n');
      await adapter.append(RESULTS_PATH, text.endsWith('\n') ? text : `${text}\n`);
    } catch (e) {
      console.error('spike: could not write the results note', e);
      if (!this.writeFailed) {
        this.writeFailed = true;
        new Notice(`Spike: could not write ${RESULTS_PATH}: ${String(e)}`, 0);
      }
    }
  }

  progress(message: string): void {
    if (!this.notice) this.notice = new Notice(message, 0);
    else this.notice.setMessage(message);
  }

  hideProgress(): void {
    this.notice?.hide();
    this.notice = null;
  }

  finish(message: string): void {
    this.hideProgress();
    new Notice(message, 15000);
  }

  /** Runs one probe: STARTED line, the work, then one result line (plus optional sub-lines). Never throws. */
  async probe(name: string, fn: () => Promise<ProbeOut>, opts: { quiet?: boolean } = {}): Promise<boolean> {
    // A dialog probe keeps the progress notice off the screen: it would sit on the dialog's close button.
    if (opts.quiet) this.hideProgress();
    else this.progress(`Spike: ${name}`);
    await this.append(`- STARTED | ${oneLine(name)}`);
    this.stray = [];
    window.addEventListener('error', this.onError);
    window.addEventListener('unhandledrejection', this.onRejection);
    const sampler = new PeakSampler();
    const before = memSnap();
    sampler.start();
    const t0 = performance.now();
    let status = 'ok';
    let detail = '';
    let lines: string[] = [];
    try {
      const out = await fn();
      if (typeof out === 'string') detail = out;
      else if (out) {
        detail = out.detail ?? '';
        lines = out.lines ?? [];
      }
    } catch (e) {
      status = 'ERROR';
      const err = e instanceof Error ? e : new Error(String(e));
      const stack = (err.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()).join(' ; ');
      detail = `${err.name}: ${err.message}${stack ? ` [${stack}]` : ''}`;
    }
    const ms = performance.now() - t0;
    const peak = sampler.stop();
    const after = memSnap();
    window.removeEventListener('error', this.onError);
    window.removeEventListener('unhandledrejection', this.onRejection);
    if (this.stray.length > 0) {
      detail += `${detail ? ' ; ' : ''}stray errors: ${this.stray.slice(0, 3).join(' ; ')}`;
      if (status === 'ok') status = 'ok (stray errors)';
    }
    const text = [`- ${status} | ${oneLine(name)} | ${ms.toFixed(0)} ms | ${memText(before, after, peak)} | ${oneLine(detail)}`];
    for (const line of lines) text.push(`  - ${oneLine(line)}`);
    await this.append(text.join('\n'));
    // Give the UI a turn so the notice and the next dialog can paint.
    await new Promise((resolve) => window.setTimeout(resolve, 30));
    return status.startsWith('ok');
  }
}
