// Limits in the stamp dialog (task 12.3, TRD §6.3, APP-FLOW Flow 12 steps 2 and 3): on a phone or tablet
// (`Platform.isMobileApp` true in the fake `obsidian`) a PDF over the size limit is refused before it is read,
// and one over the page limit is refused after `preflight` and before the password step. Both show their
// message with only Close. Desktop does not change. The numbers are the constants of core/mobile-limits.ts, so
// a change of the provisional values changes no test.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_MAX_BYTES,
  MOBILE_MAX_PAGES,
  mobileRefusal,
  mobileRefusalMessage,
} from '../src/core';
import { A4, makeEncryptedPdf, makePdf } from './helpers/fixtures';
import { noticeTexts } from './helpers/obsidian-dom';
import type { FakeEl, ObsidianState } from './helpers/obsidian-dom';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);
/** What the fake `preflight` reports as the page count of an encrypted file and of a plain one (null: the real count). */
const pages = vi.hoisted(() => ({ encrypted: null as number | null, plain: null as number | null }));

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/core', async (original) => {
  const core = await original<typeof import('../src/core')>();
  return {
    ...core,
    // A protected file may not give its page count before it is unlocked: the test sets what each side reports.
    preflight: async (input: Uint8Array) => {
      const real = await core.preflight(input);
      const fake = real.encrypted ? pages.encrypted : pages.plain;
      return fake === null ? real : { ...real, pageCount: fake };
    },
  };
});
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

const { makeVault, padPdf } = await import('./helpers/stamp-vault');
const { StampModal } = await import('../src/obsidian/stamp-modal');
const { quickStamp } = await import('../src/obsidian/stamp-service');

const sizeMessage = (bytes: number) => mobileRefusalMessage(mobileRefusal(bytes)!);
const pageMessage = (count: number) => mobileRefusalMessage(mobileRefusal(0, count)!);

function find(root: FakeEl, cls: string): FakeEl | undefined {
  return root.all().find((e) => e.hasClass(cls));
}

async function open(v: ReturnType<typeof makeVault>, bytes?: Uint8Array) {
  const pdf = await v.addPdf(bytes);
  const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
  modal.open();
  const content = (modal as unknown as { contentEl: FakeEl }).contentEl;
  const buttonTexts = () => state.buttons.map((b) => b.text);
  return { modal, pdf, content, buttonTexts };
}

beforeEach(() => {
  state.notices.length = 0;
  state.buttons.length = 0;
  state.platform.isDesktopApp = false;
  state.platform.isMobile = true;
  state.platform.isMobileApp = true;
  pages.encrypted = null;
  pages.plain = null;
});

describe('the size limit', () => {
  it('refuses a PDF one byte over the limit before it is read, with only Close', async () => {
    const v = makeVault();
    v.addKit();
    const size = MOBILE_MAX_BYTES + 1;
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), size));
    // Nothing needs to be awaited: the refusal comes from the size the vault reports, before any read.
    expect(v.reads).toEqual([]);
    expect(d.content.allText()).toContain(sizeMessage(size));
    expect(d.content.allText()[1]).toMatch(/^This PDF is too large to stamp on a phone or tablet: \d+\.\d MB, and the limit is \d+ MB\. Stamp it on a computer\.$/);
    expect(find(d.content, 'pdf-brand-kit-error')?.text).toBe(sizeMessage(size));
    expect(d.buttonTexts()).toEqual(['Close']);
    expect(d.content.allText()).not.toContain('Checking the PDF…');
  });

  it('allows a PDF exactly at the limit', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), MOBILE_MAX_BYTES));
    await vi.waitFor(() => expect(d.buttonTexts()).toEqual(['Cancel', 'Stamp']));
    expect(v.reads).toEqual(['Docs/sample.pdf']);
    expect(d.content.allText().some((t) => t.startsWith('This PDF is too large'))).toBe(false);
  });

  it('the refusal needs no kit and writes nothing', async () => {
    const v = makeVault(); // no kit at all
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), MOBILE_MAX_BYTES + 1));
    expect(d.buttonTexts()).toEqual(['Close']);
    expect(v.writes).toEqual([]);
    expect(v.reads).toEqual([]);
  });

  it('desktop does not change: a PDF over the mobile limit is read and stamped as before', async () => {
    state.platform.isDesktopApp = true;
    state.platform.isMobile = false;
    state.platform.isMobileApp = false;
    const v = makeVault();
    v.addKit();
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), MOBILE_MAX_BYTES + 1));
    await vi.waitFor(() => expect(d.buttonTexts()).toEqual(['Cancel', 'Stamp']));
    expect(v.reads).toEqual(['Docs/sample.pdf']);
    expect(d.content.allText().some((t) => t.includes('phone or tablet'))).toBe(false);
  });

  it('the old "Large PDF" question is gone: a PDF of 60 MB is refused, not asked about', async () => {
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf(padPdf(await makePdf([{ size: A4 }]), 60 * 1024 * 1024));
    const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
    modal.open();
    expect(state.buttons.map((b) => b.text)).toEqual(['Close']);
  });
});

describe('the page limit', () => {
  it('refuses a PDF one page over the limit after preflight, with only Close', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makePdf(Array.from({ length: MOBILE_MAX_PAGES + 1 }, () => ({ size: A4 }))));
    await vi.waitFor(() => expect(d.content.allText()).toContain(pageMessage(MOBILE_MAX_PAGES + 1)));
    expect(d.content.allText()[1]).toBe(`This PDF has ${MOBILE_MAX_PAGES + 1} pages. A phone or tablet can stamp up to ${MOBILE_MAX_PAGES} pages. Stamp it on a computer.`);
    expect(find(d.content, 'pdf-brand-kit-error')?.text).toBe(pageMessage(MOBILE_MAX_PAGES + 1));
    expect(d.buttonTexts()).toEqual(['Close']);
    expect(v.reads).toEqual(['Docs/sample.pdf']); // the file was read: the pages are counted from it
    expect(v.writes).toEqual([]);
  });

  it('allows a PDF with exactly the limit of pages', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makePdf(Array.from({ length: MOBILE_MAX_PAGES }, () => ({ size: A4 }))));
    await vi.waitFor(() => expect(d.buttonTexts()).toEqual(['Cancel', 'Stamp']));
    expect(d.content.allText().some((t) => t.startsWith('This PDF has'))).toBe(false);
  });

  it('a protected PDF with too many pages is refused before the password step', async () => {
    pages.encrypted = MOBILE_MAX_PAGES + 1; // the page tree of this file can be read without the password
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makeEncryptedPdf());
    await vi.waitFor(() => expect(d.content.allText()).toContain(pageMessage(MOBILE_MAX_PAGES + 1)));
    expect(d.buttonTexts()).toEqual(['Close']); // no Unlock, no Continue
    expect(d.content.all().some((e) => e.tag === 'input')).toBe(false);
  });

  it('a protected PDF whose page count only shows after unlocking is refused then', async () => {
    pages.encrypted = 0; // the pages cannot be counted before the password
    pages.plain = MOBILE_MAX_PAGES + 1;
    const v = makeVault();
    v.addKit();
    // An owner-only file unlocks at once (no password step), so the unlocked copy is what shows the count.
    const { makeProtectedPdf } = await import('./helpers/fixtures');
    const d = await open(v, await makeProtectedPdf({ userPassword: '' }));
    await vi.waitFor(() => expect(d.content.allText()).toContain(pageMessage(MOBILE_MAX_PAGES + 1)));
    expect(d.buttonTexts()).toEqual(['Close']);
  });

  it('desktop does not change: any number of pages is read and stamped as before', async () => {
    state.platform.isDesktopApp = true;
    state.platform.isMobile = false;
    state.platform.isMobileApp = false;
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makePdf(Array.from({ length: MOBILE_MAX_PAGES + 1 }, () => ({ size: A4 }))));
    await vi.waitFor(() => expect(d.buttonTexts()).toEqual(['Cancel', 'Stamp']));
  });
});

describe('the quick stamp keeps off a PDF that a phone or tablet refuses', () => {
  it('shows the size message and reads nothing', async () => {
    const v = makeVault();
    v.addKit();
    const size = MOBILE_MAX_BYTES + 1;
    const pdf = await v.addPdf(padPdf(await makePdf([{ size: A4 }]), size));
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    expect(noticeTexts(state)).toEqual([sizeMessage(size)]);
    expect(v.reads).toEqual([]);
    expect(v.writes).toEqual([]);
  });
});
