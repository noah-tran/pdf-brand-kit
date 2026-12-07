import { Modal } from 'obsidian';
import type { App } from 'obsidian';

/** Resolves when the modal is closed (by the user or by code). Call before `open()`. */
export function whenClosed(modal: Modal): Promise<void> {
  return new Promise((resolve) => {
    const original = modal.onClose.bind(modal);
    modal.onClose = () => {
      try {
        original();
      } finally {
        resolve();
      }
    };
  });
}

/** Files above this size are not read into memory by the probe. */
const MAX_READ_BYTES = 20 * 1024 * 1024;

/** What is known about a picked file. The name is deliberately not kept: a device file name can hold private data. */
export interface FilePick {
  outcome: 'file' | 'cancelled' | 'nothing-chosen';
  nameLength?: number;
  endsWithPdf?: boolean;
  size?: number;
  type?: string;
  /** Time to read the picked file into memory, in ms (the bytes themselves are not kept or reported). */
  readMs?: number;
  readError?: string;
  /** Above 20 MB: the file was not read. */
  tooLarge?: boolean;
}

/** Probe d: a button that opens `<input type=file accept="application/pdf">` and reports whether a file arrived. */
export class FileProbeModal extends Modal {
  pick: FilePick = { outcome: 'nothing-chosen' };
  private resultEl!: HTMLElement;

  constructor(app: App) {
    super(app);
  }

  override onOpen(): void {
    this.setTitle('Spike: file input');
    this.contentEl.createEl('p', {
      text: 'Tap "Choose a PDF" and pick a small PDF (a few MB) with nothing private in it, from your device (Files, iCloud, Downloads). Then close this dialog. If nothing happens or the app misbehaves, close this dialog and the spike goes on.',
    });
    const input = this.contentEl.createEl('input', { type: 'file', attr: { accept: 'application/pdf', hidden: 'hidden' } });
    this.resultEl = this.contentEl.createEl('p', { text: 'No file yet.' });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        this.pick = { outcome: 'cancelled' };
        this.resultEl.setText('The picker closed without a file.');
        return;
      }
      this.pick = {
        outcome: 'file',
        nameLength: file.name.length,
        endsWithPdf: file.name.toLowerCase().endsWith('.pdf'),
        size: file.size,
        type: file.type,
      };
      this.resultEl.setText(`A file arrived (${file.size} bytes).`);
      if (file.size > MAX_READ_BYTES) {
        this.pick = { ...this.pick, tooLarge: true };
        this.resultEl.setText(`A file arrived (${file.size} bytes): too large, not read.`);
        return;
      }
      void this.timeRead(file);
    });
    input.addEventListener('cancel', () => {
      this.pick = { outcome: 'cancelled' };
      this.resultEl.setText('The picker was cancelled.');
    });
    const row = this.contentEl.createDiv();
    row.createEl('button', { text: 'Choose a PDF', cls: 'mod-cta' }).addEventListener('click', () => input.click());
    row.createEl('button', { text: 'Close' }).addEventListener('click', () => this.close());
  }

  private async timeRead(file: File): Promise<void> {
    const t0 = performance.now();
    try {
      const buffer = await file.arrayBuffer();
      this.pick = { ...this.pick, readMs: performance.now() - t0 };
      this.resultEl.setText(`A file arrived (${file.size} bytes, read ${buffer.byteLength} bytes in ${this.pick.readMs?.toFixed(0)} ms).`);
    } catch (e) {
      this.pick = { ...this.pick, readError: e instanceof Error ? e.message : String(e) };
    }
  }

  override onClose(): void {
    this.contentEl.empty();
  }
}
