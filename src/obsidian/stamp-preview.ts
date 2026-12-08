import { setIcon } from 'obsidian';
import { clampPage, pagerState, previewPageForInputPage, stepPage } from '../core';
import { openPreviewDocument, releaseCanvases } from './pdf-preview';
import type { PreviewDocument } from './pdf-preview';

/**
 * The stamp dialog's preview area (F10, F24): the page image with a pager under it. It owns the
 * `PreviewDocument`, so the dialog only says when to show a result, when to drop it, and which page the
 * user asked for. The dialog's `gen` / stale checks stay in the dialog; they reach this class as `isStale`.
 */
export class StampPreview {
  private readonly frameEl: HTMLElement;
  private readonly pagerEl: HTMLElement;
  private readonly labelEl: HTMLElement;
  private readonly previousEl: HTMLButtonElement;
  private readonly nextEl: HTMLButtonElement;
  private doc: PreviewDocument | null = null;
  /** The page the user is on (1-based). It survives a new result, so a refresh keeps the page when it still exists. */
  private page = 1;
  /** Pages the stamp put in front of the input (a cover page); shifts page numbers from the overlap check. */
  private coverPages = 0;
  /** Counts page renders; only the newest one may draw. */
  private renderSeq = 0;

  constructor(parent: HTMLElement) {
    const area = parent.createDiv({ cls: 'pdf-brand-kit-preview-area' });
    this.frameEl = area.createDiv({ cls: 'pdf-brand-kit-preview' });
    this.pagerEl = area.createDiv({ cls: 'pdf-brand-kit-pager pdf-brand-kit-hidden' });
    this.previousEl = this.pagerEl.createEl('button', {
      cls: 'clickable-icon',
      attr: { type: 'button', 'aria-label': 'Previous page' },
    });
    setIcon(this.previousEl, 'chevron-left');
    this.labelEl = this.pagerEl.createSpan({ cls: 'pdf-brand-kit-pager-label', attr: { 'aria-live': 'polite' } });
    this.nextEl = this.pagerEl.createEl('button', {
      cls: 'clickable-icon',
      attr: { type: 'button', 'aria-label': 'Next page' },
    });
    setIcon(this.nextEl, 'chevron-right');
    this.previousEl.addEventListener('click', () => this.step(-1));
    this.nextEl.addEventListener('click', () => this.step(1));
  }

  /** True while a document is open, so a page number can be shown. */
  get active(): boolean {
    return this.doc !== null;
  }

  /** Drops the open document (a stale result must never draw) and shows `message`, or nothing. */
  reset(message?: string): void {
    this.destroyDoc();
    this.pagerEl.addClass('pdf-brand-kit-hidden');
    this.frameEl.removeClass('pdf-brand-kit-preview-busy');
    releaseCanvases(this.frameEl); // the page image goes now, with its bitmap (TRD §6.3)
    this.frameEl.empty();
    if (message) this.frameEl.createDiv({ text: message, cls: 'pdf-brand-kit-muted' });
  }

  /** Closes the dialog's preview: destroys the document and any render in flight, and gives the canvas back. */
  dispose(): void {
    this.destroyDoc();
    releaseCanvases(this.frameEl);
  }

  /**
   * Opens the stamped bytes once and draws the current page (page 1 on the first result). Never rejects:
   * a failure shows "Preview unavailable" and the dialog carries on. `isStale` is true once a newer
   * result or the close of the dialog made this one obsolete; the document is then destroyed unused.
   */
  async show(bytes: Uint8Array, coverPages: number, isStale: () => boolean): Promise<void> {
    this.destroyDoc();
    this.coverPages = coverPages;
    let doc: PreviewDocument;
    try {
      doc = await openPreviewDocument(bytes, isStale);
    } catch {
      if (!isStale()) this.reset('Preview unavailable');
      return;
    }
    if (isStale()) {
      doc.destroy();
      return;
    }
    if (doc.pageCount < 1) {
      doc.destroy();
      this.reset('Preview unavailable');
      return;
    }
    this.doc = doc;
    this.page = clampPage(this.page, doc.pageCount);
    this.pagerEl.removeClass('pdf-brand-kit-hidden');
    await this.renderCurrent(isStale);
  }

  /** Shows the page of the stamped PDF that holds page `inputPage` of the input (an overlap warning's number). */
  showInputPage(inputPage: number): void {
    if (!this.doc) return;
    this.goTo(previewPageForInputPage(inputPage, this.coverPages, this.doc.pageCount));
    this.frameEl.scrollIntoView({ block: 'nearest' });
  }

  private step(delta: number): void {
    if (this.doc) this.goTo(stepPage(this.page, this.doc.pageCount, delta));
  }

  private goTo(page: number): void {
    if (!this.doc) return;
    const target = clampPage(page, this.doc.pageCount);
    if (target === this.page) return;
    this.page = target;
    void this.renderCurrent(() => false);
  }

  private updatePager(): void {
    const state = pagerState(this.page, this.doc?.pageCount ?? 1);
    this.labelEl.setText(state.label);
    // A button that gets disabled while it has focus would drop the focus: hand it to the other one first.
    const focused = this.pagerEl.ownerDocument.activeElement;
    // Enable first (a disabled button cannot take focus), then move the focus, then disable.
    if (state.canPrevious) this.previousEl.disabled = false;
    if (state.canNext) this.nextEl.disabled = false;
    if (!state.canPrevious && focused === this.previousEl && state.canNext) this.nextEl.focus();
    if (!state.canNext && focused === this.nextEl && state.canPrevious) this.previousEl.focus();
    if (!state.canPrevious) this.previousEl.disabled = true;
    if (!state.canNext) this.nextEl.disabled = true;
  }

  private async renderCurrent(isStale: () => boolean): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    const seq = ++this.renderSeq;
    const dropped = () => isStale() || seq !== this.renderSeq || this.doc !== doc;
    this.updatePager();
    this.frameEl.addClass('pdf-brand-kit-preview-busy');
    try {
      await doc.render(this.page - 1, this.frameEl, dropped);
      if (!dropped() && this.frameEl.querySelector('canvas') === null) this.showUnavailable();
    } catch {
      if (!dropped()) this.showUnavailable();
    } finally {
      if (!dropped()) this.frameEl.removeClass('pdf-brand-kit-preview-busy');
    }
  }

  /** This page could not be drawn: say so, keep the pager so another page can be tried. */
  private showUnavailable(): void {
    releaseCanvases(this.frameEl);
    this.frameEl.empty();
    this.frameEl.createDiv({ text: 'Preview unavailable', cls: 'pdf-brand-kit-muted' });
  }

  private destroyDoc(): void {
    this.renderSeq++;
    this.doc?.destroy();
    this.doc = null;
  }
}
