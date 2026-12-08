// The pause switch for phones and tablets (task 12.6, F32, TRD §6.9, APP-FLOW Flow 12 step 10): MOBILE_STAMPING_ENABLED is
// true; with it off on a phone or tablet `stampPdfFile`, `quickStamp` and the "Stamp a PDF…" command show the paused
// notice and read no file; on a computer nothing changes. The real `stampingPaused` runs; only the constant is replaced,
// because a test cannot edit it. `obsidian` is a fake.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { noticeTexts } from './helpers/obsidian-dom';
import type { ObsidianState } from './helpers/obsidian-dom';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);
const probes = vi.hoisted(() => ({ enabled: true, modals: 0, opened: 0, picked: 0 }));

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/obsidian/mobile', async (original) => {
  const real = await original<typeof import('../src/obsidian/mobile')>();
  return {
    ...real,
    // The real rule, with the switch of this test and the platform of the fake `obsidian`.
    stampingPaused: (isMobileApp = state.platform.isMobileApp, enabled = probes.enabled) => real.stampingPaused(isMobileApp, enabled),
  };
});
vi.mock('../src/obsidian/stamp-modal', () => ({
  StampModal: class {
    constructor() {
      probes.modals++;
    }
    open(): void {
      probes.opened++;
    }
  },
}));
vi.mock('../src/obsidian/pickers', () => ({
  pickOne: () => {
    probes.picked++;
    return Promise.resolve(null);
  },
  promptText: () => Promise.resolve(null),
}));

const { MOBILE_STAMPING_ENABLED, STAMPING_PAUSED_MESSAGE, stampingPaused } = await import('../src/obsidian/mobile');
const { default: BrandKitPlugin } = await import('../src/obsidian/main');
const { quickStamp } = await import('../src/obsidian/stamp-service');
const { makeVault } = await import('./helpers/stamp-vault');
type Vault = ReturnType<typeof makeVault>;

// The text of APP-FLOW §2.7, spelled out here so that a change of the constant shows up.
const PAUSED = 'Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected.';

function computer() {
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
  probes.enabled = true;
  probes.modals = 0;
  probes.opened = 0;
  probes.picked = 0;
});

/** `BrandKitPlugin` methods on a plain object that has what they use (the class is not constructed: it needs a real app). */
function pluginOf(v: Vault) {
  return Object.assign(Object.create(BrandKitPlugin.prototype) as InstanceType<typeof BrandKitPlugin>, {
    app: v.app,
    settings: v.plugin.settings,
  });
}

describe('the switch', () => {
  it('is on in this release', () => {
    expect(MOBILE_STAMPING_ENABLED).toBe(true);
    expect(stampingPaused()).toBe(false); // the wrapper above: the real rule, with the mocked platform (a phone) and the mocked switch (on by default)
  });

  it('pauses only a phone or tablet with the switch off', () => {
    expect(stampingPaused(true, false)).toBe(true);
    expect(stampingPaused(true, true)).toBe(false);
    expect(stampingPaused(false, false)).toBe(false);
    expect(stampingPaused(false, true)).toBe(false);
  });

  it('has the notice text of APP-FLOW §2.7', () => {
    expect(STAMPING_PAUSED_MESSAGE).toBe(PAUSED);
  });
});

describe('with the switch off on a phone or tablet', () => {
  beforeEach(() => {
    probes.enabled = false;
  });

  it('stampPdfFile shows the paused notice, opens no dialog and reads no file', async () => {
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf();
    pluginOf(v).stampPdfFile(pdf);
    expect(noticeTexts(state)).toEqual([PAUSED]);
    expect(probes.modals).toBe(0);
    expect(probes.opened).toBe(0);
    expect(v.reads).toEqual([]);
  });

  it('quickStamp shows the paused notice, reads no file and writes none', async () => {
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf();
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    expect(noticeTexts(state)).toEqual([PAUSED]);
    expect(v.reads).toEqual([]); // not the PDF, not the kit
    expect(v.writes).toEqual([]);
    expect(v.stampPdfFile).not.toHaveBeenCalled();
  });

  it('"Stamp a PDF…" shows the notice before it offers a list of PDFs', async () => {
    const v = makeVault();
    await v.addPdf();
    await (pluginOf(v) as unknown as { stampPickedPdf(): Promise<void> }).stampPickedPdf();
    expect(noticeTexts(state)).toEqual([PAUSED]);
    expect(probes.picked).toBe(0);
    expect(probes.modals).toBe(0);
  });
});

describe('with the switch on, or on a computer', () => {
  it('a phone or tablet with the switch on opens the dialog and stamps', async () => {
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf();
    pluginOf(v).stampPdfFile(pdf);
    expect(probes.opened).toBe(1);
    expect(noticeTexts(state)).toEqual([]);
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
    expect(noticeTexts(state)).not.toContain(PAUSED);
  });

  it('a computer is not affected, whatever the switch says', async () => {
    computer();
    probes.enabled = false;
    const v = makeVault();
    v.addKit();
    const pdf = await v.addPdf();
    pluginOf(v).stampPdfFile(pdf);
    expect(probes.opened).toBe(1);
    await quickStamp(v.plugin, pdf, 'Sample Kit');
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
    expect(noticeTexts(state)).not.toContain(PAUSED);
    await (pluginOf(v) as unknown as { stampPickedPdf(): Promise<void> }).stampPickedPdf();
    expect(probes.picked).toBe(1);
  });
});
