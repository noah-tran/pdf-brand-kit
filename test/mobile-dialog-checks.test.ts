// The checks of the stamp dialog on a phone or tablet (task 12.4, TRD §6.2 and §6.3, APP-FLOW Flow 12 steps 6 and 7):
// above the check limit no pre-stamp, no preview and no overlap check, and a note; without pdf.js a note, the pre-stamp
// still runs and Stamp is on without waiting; up to the limit the overlap check ends before the pre-stamp starts; and
// the "Stamping…" notice shows for every stamp. Desktop keeps its rules. `obsidian`, pdf.js and the preview are fakes;
// the real pdf.js is checked on the devices (TESTING-GUIDE M2 to M4, M11).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOBILE_CHECK_MAX_BYTES, PDFJS_UNAVAILABLE_NOTE, checksSkippedNote, kitFilesMessage } from '../src/core';
import { A4, makePdf } from './helpers/fixtures';
import { noticeTexts } from './helpers/obsidian-dom';
import type { FakeEl, ObsidianState } from './helpers/obsidian-dom';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);
const probes = vi.hoisted(() => ({
  previewShown: 0,
  scans: 0,
  /** Times the dialog asked whether pdf.js is available. */
  asked: 0,
  pdfJs: true,
  /** When set, the overlap check does not finish until it is released. */
  scanGate: null as Promise<null> | null,
  /** Calls of the core's stampPdf: the pre-stamp of the dialog (and the stamp itself). */
  stamps: 0,
}));

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/core', async (original) => {
  const core = await original<typeof import('../src/core')>();
  return {
    ...core,
    stampPdf: (...args: Parameters<typeof core.stampPdf>) => {
      probes.stamps++;
      return core.stampPdf(...args);
    },
  };
});
vi.mock('../src/obsidian/pdf-preview', () => ({
  PREVIEW_MAX_BYTES: 10 * 1024 * 1024,
  extractTextBoxes: () => {
    probes.scans++;
    return probes.scanGate ?? Promise.resolve(null);
  },
  pdfJsAvailable: () => {
    probes.asked++;
    return Promise.resolve(probes.pdfJs);
  },
}));
vi.mock('../src/obsidian/stamp-preview', () => ({
  StampPreview: class {
    reset(): void {}
    show(): Promise<void> {
      probes.previewShown++;
      return Promise.resolve();
    }
    dispose(): void {}
    showInputPage(): void {}
  },
}));

const { makeVault, padPdf } = await import('./helpers/stamp-vault');
const { StampModal } = await import('../src/obsidian/stamp-modal');
type Vault = ReturnType<typeof makeVault>;

const MOBILE_NOTICE = 'Stamping… Keep Obsidian open until it is done.';
const LOGO_KIT = { logo: 'assets/logo.png', 'logo-position': 'header-left' as const };
/** A header whose items run into each other: the pre-stamp reports a band-fit warning for it. */
const CROWDED_KIT = { 'header-left': 'Client A', 'header-center': 'X'.repeat(130), 'header-right': 'Draft' };

function gate() {
  let open = () => undefined as void;
  const promise = new Promise<null>((resolve) => {
    open = () => resolve(null);
  });
  return { promise, open };
}

function find(root: FakeEl, cls: string): FakeEl {
  const el = root.all().find((e) => e.hasClass(cls));
  if (!el) throw new Error(`no element with class ${cls}`);
  return el;
}

async function open(v: Vault, bytes?: Uint8Array) {
  const pdf = await v.addPdf(bytes);
  const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
  modal.open();
  const content = (modal as unknown as { contentEl: FakeEl }).contentEl;
  const lines = () => find(content, 'pdf-brand-kit-warnings').allText();
  const stampButton = () => {
    const b = [...state.buttons].reverse().find((x) => x.text === 'Stamp' || x.text === 'Stamp anyway');
    if (!b) throw new Error('no Stamp button');
    return b;
  };
  const statusHidden = () => find(content, 'pdf-brand-kit-check-status').hasClass('pdf-brand-kit-hidden');
  return { modal, pdf, content, lines, stampButton, statusHidden };
}

function desktop() {
  state.platform.isDesktopApp = true;
  state.platform.isMobile = false;
  state.platform.isMobileApp = false;
}

beforeEach(() => {
  state.notices.length = 0;
  state.buttons.length = 0;
  state.platform.isDesktopApp = false;
  state.platform.isMobile = true;
  state.platform.isMobileApp = true;
  probes.previewShown = 0;
  probes.scans = 0;
  probes.asked = 0;
  probes.pdfJs = true;
  probes.scanGate = null;
  probes.stamps = 0;
});

describe('above the check limit', () => {
  const big = async () => padPdf(await makePdf([{ size: A4 }, { size: A4 }]), MOBILE_CHECK_MAX_BYTES + 1);

  it('no pre-stamp, no preview, no overlap check, and the checks-skipped note; Stamp is on at once', async () => {
    const v = makeVault();
    v.addKit(CROWDED_KIT);
    const d = await open(v, await big());
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.lines()).toEqual([checksSkippedNote()]); // no fit warning either: nothing was stamped ahead
    expect(d.lines()[0]).toBe(
      `Preview and overlap check are skipped on phones and tablets for PDFs over ${Math.round(MOBILE_CHECK_MAX_BYTES / 1024 / 1024)} MB. Check the stamped file before you send it.`,
    );
    expect(probes.scans).toBe(0);
    expect(probes.previewShown).toBe(0);
    expect(probes.asked).toBe(0); // nothing to ask pdf.js for
    expect(d.statusHidden()).toBe(true);
    expect(v.writes).toEqual([]);
  });

  it('Stamp then stamps and writes a new file', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await big());
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
  });

  it('a PDF exactly at the check limit still gets the checks', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, padPdf(await makePdf([{ size: A4 }, { size: A4 }]), MOBILE_CHECK_MAX_BYTES));
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.lines().includes(checksSkippedNote())).toBe(false);
    expect(probes.previewShown).toBe(1);
    expect(probes.scans).toBe(1);
  });

  it('a kit file problem that only the stamp finds shows when Stamp is pressed, and nothing is written', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': new Uint8Array([1, 2, 3, 4]) }); // not an image
    const d = await open(v, await big());
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(d.lines()).toContain(kitFilesMessage([{ key: 'logo', path: 'assets/logo.png', reason: 'not-decodable' }])[0]));
    expect(v.writes).toEqual([]);
    expect(d.stampButton().disabled).toBe(true);
  });

  it('desktop does not change: the same PDF is checked and previewed (the limit is 10 MB there)', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v, await big());
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.lines().includes(checksSkippedNote())).toBe(false);
    expect(probes.previewShown).toBe(1);
    expect(probes.scans).toBe(1);
    expect(probes.asked).toBe(0);
  });
});

describe('without pdf.js', () => {
  beforeEach(() => {
    probes.pdfJs = false;
  });

  it('shows the no-pdf.js note, runs the pre-stamp for the fit warnings, has no preview and no overlap check, and Stamp is on', async () => {
    const v = makeVault();
    v.addKit(CROWDED_KIT);
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(PDFJS_UNAVAILABLE_NOTE).toBe(
      'Preview and overlap check are not available on this device. Stamping works as usual; check the stamped file before you send it.',
    );
    expect(d.lines()[0]).toBe(PDFJS_UNAVAILABLE_NOTE);
    // The pre-stamp ran: its header fit warning shows.
    expect(d.lines().some((t) => t.startsWith('Header items overlap or run past the page edge'))).toBe(true);
    expect(probes.scans).toBe(0);
    expect(probes.previewShown).toBe(0);
    expect(d.statusHidden()).toBe(true);
  });

  it('Stamp writes a new file, and the kit files check of the pre-stamp still stops a bad logo', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));

    const w = makeVault();
    w.addKit(LOGO_KIT, { 'assets/logo.png': new Uint8Array([1, 2, 3, 4]) });
    state.buttons.length = 0;
    const e = await open(w);
    await vi.waitFor(() => expect(e.lines().some((t) => t.startsWith('Some files this kit uses'))).toBe(true));
    expect(e.stampButton().disabled).toBe(true);
  });

  it('desktop does not ask pdf.js whether it is there: the preview is tried as before', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.asked).toBe(0);
    expect(d.lines().includes(PDFJS_UNAVAILABLE_NOTE)).toBe(false);
    expect(probes.previewShown).toBe(1);
  });
});

describe('up to the check limit: one pdf.js document at a time', () => {
  it('the overlap check ends before the pre-stamp starts, then the preview opens', async () => {
    const scan = gate();
    probes.scanGate = scan.promise;
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    // The check is open, so the pre-stamp has not been called: no pdf.js document is open beside the check's.
    expect(probes.stamps).toBe(0);
    expect(probes.previewShown).toBe(0);
    expect(d.stampButton().disabled).toBe(true);
    expect(d.lines()).toEqual([]);
    scan.open();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.stamps).toBe(1); // the pre-stamp ran once the check had ended
    expect(probes.previewShown).toBe(1);
    expect(probes.scans).toBe(1);
  });

  it('desktop keeps the two side by side: the pre-stamp and the preview do not wait for the check', async () => {
    desktop();
    const scan = gate();
    probes.scanGate = scan.promise;
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(probes.previewShown).toBe(1));
    expect(d.stampButton().disabled).toBe(true); // Stamp waits for the check, as in 0.2.1
    scan.open();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
  });

  it('another kit or the shrink switch runs the pre-stamp and the preview again, not the check', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.scans).toBe(1);
    // The same call a change of kit makes, through the debounce of the dialog.
    await (d.modal as unknown as { refresh(): Promise<void> }).refresh();
    expect(probes.previewShown).toBe(2);
    expect(probes.scans).toBe(1);
  });
});

describe('the "Stamping…" notice', () => {
  const stampingNotices = () => noticeTexts(state).filter((t) => t.startsWith('Stamping'));

  it('shows for every stamp on a phone or tablet, even a small PDF, with the text of APP-FLOW §2.7', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
    expect(stampingNotices()).toEqual([MOBILE_NOTICE]);
  });

  it('shows for a stamp above the check limit too', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), MOBILE_CHECK_MAX_BYTES + 1));
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toHaveLength(1));
    expect(stampingNotices()).toEqual([MOBILE_NOTICE]);
  });

  it('desktop keeps the 5 MB rule and its text: none for a small PDF', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toHaveLength(1));
    expect(stampingNotices()).toEqual([]);
  });

  it('desktop: "Stamping…" above 5 MB', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v, padPdf(await makePdf([{ size: A4 }]), 5 * 1024 * 1024 + 1));
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toHaveLength(1));
    expect(stampingNotices()).toEqual(['Stamping…']);
  });
});

describe('a kit with validation errors and a kit file problem at once (review note of 12.13)', () => {
  const ERROR_LINE = 'color-primary: Must be a hex color like #1F3A93.';

  async function invalidKitWithMissingLogo(v: Vault) {
    v.addKit(LOGO_KIT, {});
    const load = v.store.load.bind(v.store);
    vi.spyOn(v.store, 'load').mockImplementation(async (id: string) => {
      const loaded = await load(id);
      return { ...loaded, kit: { ...loaded.kit, 'color-primary': 'red' } };
    });
  }

  it('shows the error and the kit files message, with Retry and Edit kit… once each', async () => {
    const v = makeVault();
    await invalidKitWithMissingLogo(v);
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain(ERROR_LINE));
    expect(d.lines()).toEqual([
      ERROR_LINE,
      ...kitFilesMessage([{ key: 'logo', path: 'assets/logo.png', reason: 'missing' }]),
      'Retry',
      'Edit kit…',
    ]);
    expect(d.stampButton().disabled).toBe(true);
    expect(probes.scans).toBe(0);
    expect(probes.previewShown).toBe(0);
  });

  it('with errors alone the dialog is as before: the errors and one Edit kit… button', async () => {
    const v = makeVault();
    v.addKit();
    const load = v.store.load.bind(v.store);
    vi.spyOn(v.store, 'load').mockImplementation(async (id: string) => {
      const loaded = await load(id);
      return { ...loaded, kit: { ...loaded.kit, 'color-primary': 'red' } };
    });
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain(ERROR_LINE));
    expect(d.lines()).toEqual([ERROR_LINE, 'Edit kit…']);
  });
});
