// Small screens and the on-screen keyboard (task 12.7, TRD §6.5): the kit editor's fixed size applies only off phones,
// the pager buttons and the page numbers of a warning are at least 44 x 44 CSS px on a phone, and the password fields
// ask for the Go key. The style rules are read from styles.css (there is no browser here; the real layout is checked
// on the devices, TESTING-GUIDE M15 and M16); the password fields come from the real dialog with a fake `obsidian`.
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { makeProtectedPdf } from './helpers/fixtures';
import type { FakeEl, ObsidianState } from './helpers/obsidian-dom';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/obsidian/pdf-preview', () => ({
  PREVIEW_MAX_BYTES: 10 * 1024 * 1024,
  extractTextBoxes: () => Promise.resolve(null),
  pdfJsAvailable: () => Promise.resolve(true),
}));
vi.mock('../src/obsidian/stamp-preview', () => ({
  StampPreview: class {
    reset(): void {}
    show(): Promise<void> {
      return Promise.resolve();
    }
    dispose(): void {}
    showInputPage(): void {}
  },
}));

const { makeVault } = await import('./helpers/stamp-vault');
const { StampModal } = await import('../src/obsidian/stamp-modal');

const css = readFileSync('styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The declarations of the first rule whose selector list contains `selector` exactly, or null. */
function ruleFor(selector: string): string | null {
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((s) => s.trim().replace(/\s+/g, ' '));
    if (selectors.includes(selector)) return match[2]!;
  }
  return null;
}

describe('styles', () => {
  it('the kit editor has its fixed size only off phones', () => {
    expect(ruleFor('.pdf-brand-kit-editor-modal')).toBeNull(); // no rule without the phone exception
    const rule = ruleFor('body:not(.is-phone) .pdf-brand-kit-editor-modal');
    expect(rule).toMatch(/width:\s*640px/);
    expect(rule).toMatch(/max-width:\s*95vw/);
    expect(rule).toMatch(/max-height:\s*85vh/);
  });

  it('on phones the pager buttons and the page links of a warning are at least 44 x 44 px', () => {
    for (const selector of [
      'body.is-phone .pdf-brand-kit-pager button',
      'body.is-phone .pdf-brand-kit-warnings button.pdf-brand-kit-page-link',
      'body.is-phone .pdf-brand-kit-warnings button.pdf-brand-kit-page-link:hover',
    ]) {
      const rule = ruleFor(selector);
      expect(rule, selector).toMatch(/min-width:\s*44px/);
      expect(rule, selector).toMatch(/min-height:\s*44px/);
    }
  });

  it('nothing else sets a fixed size on those buttons off phones', () => {
    // The 44 px rules sit behind `body.is-phone`, so a computer keeps its compact pager.
    expect(css).not.toMatch(/(^|\n)\.pdf-brand-kit-pager button[^{]*\{[^}]*44px/);
  });
});

describe('the password fields', () => {
  async function openDialog() {
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf(await makeProtectedPdf());
    const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
    modal.open();
    return modal as unknown as {
      step: { kind: string; input: FakeEl } | null;
      showSecretStep(kind: 'password' | 'new-password', error: string | null): void;
    };
  }

  it('the password step has enterkeyhint="go" and keeps its other attributes', async () => {
    const dialog = await openDialog();
    await vi.waitFor(() => expect(dialog.step?.kind).toBe('password'));
    const input = dialog.step!.input as unknown as { type: string; autocomplete: string; spellcheck: boolean; attrs: Record<string, string> };
    expect(input.attrs['enterkeyhint']).toBe('go');
    expect(input.type).toBe('password');
    expect(input.autocomplete).toBe('off');
    expect(input.spellcheck).toBe(false);
  });

  it('the new open password step has enterkeyhint="go" too', async () => {
    const dialog = await openDialog();
    await vi.waitFor(() => expect(dialog.step?.kind).toBe('password'));
    dialog.showSecretStep('new-password', null);
    expect(dialog.step?.kind).toBe('new-password');
    const input = dialog.step!.input as unknown as { type: string; attrs: Record<string, string> };
    expect(input.attrs['enterkeyhint']).toBe('go');
    expect(input.type).toBe('password');
  });
});
