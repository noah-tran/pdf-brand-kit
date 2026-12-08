// The computer-only settings and synced data.json on phones and tablets (task 12.5, TRD §6.4, §6.6, §6.7, APP-FLOW §2.7):
// a new PDF is only remembered, never read or offered; no Overwrite original row and a new file on a phone; the two
// settings rows show the synced value, disabled, with the notes of APP-FLOW; `onExternalSettingsChange` reloads the
// settings on every platform and the next save writes the reloaded values; a computer behaves as in 0.2.1. `obsidian`,
// pdf.js and the preview are fakes; sync itself is checked on the devices (TESTING-GUIDE M12).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from './helpers/obsidian-dom';
import type { FakeToggle, ObsidianState } from './helpers/obsidian-dom';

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

const obsidian = await import('obsidian');
const { makeVault } = await import('./helpers/stamp-vault');
const { NewPdfWatcher } = await import('../src/obsidian/new-pdf-watcher');
const { StampModal } = await import('../src/obsidian/stamp-modal');
const { BrandKitSettingTab } = await import('../src/obsidian/settings-tab');
const { default: BrandKitPlugin } = await import('../src/obsidian/main');
type Vault = ReturnType<typeof makeVault>;

// The two descriptions of APP-FLOW §2.7, spelled out here so that a change of the text shows up.
const OFFER_DESC_MOBILE =
  'When a PDF is created in the vault, show a notice that offers to stamp it. Computer only: on phones and tablets it has no effect and cannot be changed here.';
const OVERWRITE_DESC_MOBILE =
  'Adds an "Overwrite original" switch to the stamp dialog. Computer only: on phones and tablets the stamp always writes a new file, so this setting has no effect and cannot be changed here.';
// And the two of 0.2.1, which a computer keeps.
const OFFER_DESC_DESKTOP = 'When a PDF is created in the vault, show a notice that offers to stamp it.';
const OVERWRITE_DESC_DESKTOP =
  'Adds an "Overwrite original" switch to the stamp dialog. The original PDF is replaced and cannot be restored by this plugin.';

function setPlatform(kind: 'phone' | 'computer') {
  state.platform.isDesktopApp = kind === 'computer';
  state.platform.isMobile = kind === 'phone';
  state.platform.isMobileApp = kind === 'phone';
}

beforeEach(() => {
  state.notices.length = 0;
  state.buttons.length = 0;
  setPlatform('phone');
});

describe('the new-PDF watcher', () => {
  async function watcherFor(v: Vault, offer: boolean) {
    Object.assign(v.plugin.settings, { offerToStampNewPdfs: offer });
    const watcher = new NewPdfWatcher(v.plugin);
    const offerWhenReady = vi.spyOn(watcher as unknown as { offerWhenReady(f: unknown): Promise<void> }, 'offerWhenReady');
    const create = (file: unknown) => (watcher as unknown as { onCreate(f: unknown): void }).onCreate(file);
    return { watcher, offerWhenReady, create };
  }

  it('a phone or tablet with the setting on: the new PDF becomes the latest PDF, and nothing is read or offered', async () => {
    const v = makeVault();
    v.addKit();
    const { watcher, offerWhenReady, create } = await watcherFor(v, true);
    const pdf = await v.addPdf();
    create(pdf);
    expect(watcher.lastPdf).toBe(pdf);
    expect(offerWhenReady).not.toHaveBeenCalled();
    // The offer would start with a read of the file; give it every chance to show up.
    await new Promise((r) => setTimeout(r, 20));
    expect(v.reads).toEqual([]);
    expect(state.notices).toEqual([]);
  });

  it('the same on a phone or tablet with the setting off', async () => {
    const v = makeVault();
    const { watcher, offerWhenReady, create } = await watcherFor(v, false);
    const pdf = await v.addPdf();
    create(pdf);
    expect(watcher.lastPdf).toBe(pdf);
    expect(offerWhenReady).not.toHaveBeenCalled();
  });

  it('a computer with the setting on starts the offer, as in 0.2.1', async () => {
    setPlatform('computer');
    const v = makeVault();
    const { watcher, offerWhenReady, create } = await watcherFor(v, true);
    offerWhenReady.mockResolvedValue(undefined);
    const pdf = await v.addPdf();
    create(pdf);
    expect(watcher.lastPdf).toBe(pdf);
    expect(offerWhenReady).toHaveBeenCalledTimes(1);
    expect(offerWhenReady).toHaveBeenCalledWith(pdf);
  });

  it('a computer with the setting off only remembers the PDF', async () => {
    setPlatform('computer');
    const v = makeVault();
    const { watcher, offerWhenReady, create } = await watcherFor(v, false);
    const pdf = await v.addPdf();
    create(pdf);
    expect(watcher.lastPdf).toBe(pdf);
    expect(offerWhenReady).not.toHaveBeenCalled();
  });

  it('the filters still apply on a phone: a stamped output or a kit file is not the latest PDF', async () => {
    const v = makeVault();
    const { watcher, create } = await watcherFor(v, true);
    const stamped = v.put('Docs/report (branded).pdf', new Uint8Array([1]));
    create(stamped);
    expect(watcher.lastPdf).toBeNull();
  });
});

describe('the Overwrite original row of the stamp dialog', () => {
  async function openDialog(v: Vault) {
    const pdf = await v.addPdf();
    const modal = new StampModal(v.plugin, { kind: 'vault', file: pdf });
    modal.open();
    const content = (modal as unknown as { contentEl: FakeEl }).contentEl;
    const stampButton = () => {
      const b = [...state.buttons].reverse().find((x) => x.text === 'Stamp' || x.text === 'Stamp anyway');
      if (!b) throw new Error('no Stamp button');
      return b;
    };
    return { content, stampButton };
  }

  it('a phone or tablet has none, whatever the synced setting says, and the stamp writes a new file', async () => {
    const v = makeVault();
    v.addKit();
    Object.assign(v.plugin.settings, { allowOverwrite: true });
    const d = await openDialog(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.content.allText().some((t) => t.includes('Overwrite original'))).toBe(false);
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
  });

  it('a computer with the setting on has it, as in 0.2.1', async () => {
    setPlatform('computer');
    const v = makeVault();
    v.addKit();
    Object.assign(v.plugin.settings, { allowOverwrite: true });
    const d = await openDialog(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.content.allText()).toContain('Overwrite original');
  });

  it('a computer with the setting off has none', async () => {
    setPlatform('computer');
    const v = makeVault();
    v.addKit();
    Object.assign(v.plugin.settings, { allowOverwrite: false });
    const d = await openDialog(v);
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.content.allText().some((t) => t.includes('Overwrite original'))).toBe(false);
  });
});

describe('the settings tab', () => {
  type Item = { name?: string; desc?: string; control?: { type: string; key: string }; render?: (s: unknown, g: unknown) => unknown };

  function tabFor(settings: Record<string, unknown>) {
    const v = makeVault();
    Object.assign(v.plugin.settings, settings);
    const save = vi.fn(() => Promise.resolve());
    Object.assign(v.plugin, { saveSettings: save });
    const tab = new BrandKitSettingTab(v.app, v.plugin);
    const defs = tab.getSettingDefinitions() as unknown as Array<{ type?: string; heading?: string; items?: Item[] }>;
    const behavior = defs.find((d) => d.type === 'group' && d.heading === 'Behavior');
    const row = (name: string) => behavior?.items?.find((i) => i.name === name);
    return { v, tab, row, behavior, save };
  }

  /** Renders a `render` row into a fresh Setting and returns it. */
  function renderRow(item: Item) {
    const setting = new obsidian.Setting(new FakeEl() as never) as unknown as {
      name: string;
      desc: string;
      toggles: FakeToggle[];
    };
    item.render?.(setting, {});
    return setting;
  }

  for (const [name, key, desc] of [
    ['Offer to stamp new PDFs', 'offerToStampNewPdfs', OFFER_DESC_MOBILE],
    ['Allow overwriting the original', 'allowOverwrite', OVERWRITE_DESC_MOBILE],
  ] as const) {
    for (const synced of [true, false]) {
      it(`${name} on a phone or tablet: shows the synced value (${synced}), disabled, with the note of APP-FLOW`, () => {
        const { row } = tabFor({ [key]: synced });
        const item = row(name);
        expect(item?.control).toBeUndefined(); // a render row: the declarative control has no disabled state
        expect(item?.desc).toBe(desc);
        const setting = renderRow(item!);
        expect(setting.name).toBe(name);
        expect(setting.desc).toBe(desc);
        expect(setting.toggles).toHaveLength(1);
        expect(setting.toggles[0]!.value).toBe(synced);
        expect(setting.toggles[0]!.disabled).toBe(true);
        setting.toggles[0]!.flip(!synced); // a tap on a disabled switch does nothing
        expect(setting.toggles[0]!.value).toBe(synced);
      });
    }
  }

  it('nothing on a phone or tablet changes either setting: not the tab, not a direct write', async () => {
    const { v, tab, save } = tabFor({ offerToStampNewPdfs: true, allowOverwrite: false });
    await tab.setControlValue('offerToStampNewPdfs', false);
    await tab.setControlValue('allowOverwrite', true);
    expect(v.plugin.settings).toMatchObject({ offerToStampNewPdfs: true, allowOverwrite: false });
    expect(save).not.toHaveBeenCalled();
  });

  it('the other settings still change and save on a phone or tablet', async () => {
    const { v, tab, save } = tabFor({});
    await tab.setControlValue('outputSuffix', ' (client)');
    expect(v.plugin.settings.outputSuffix).toBe(' (client)');
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('a computer has the rows of 0.2.1: toggles with their keys and descriptions, and they change and save', async () => {
    setPlatform('computer');
    const { v, tab, row, save } = tabFor({ offerToStampNewPdfs: false, allowOverwrite: false });
    expect(row('Offer to stamp new PDFs')).toEqual({
      name: 'Offer to stamp new PDFs',
      desc: OFFER_DESC_DESKTOP,
      control: { type: 'toggle', key: 'offerToStampNewPdfs' },
    });
    expect(row('Allow overwriting the original')).toEqual({
      name: 'Allow overwriting the original',
      desc: OVERWRITE_DESC_DESKTOP,
      control: { type: 'toggle', key: 'allowOverwrite' },
    });
    await tab.setControlValue('offerToStampNewPdfs', true);
    await tab.setControlValue('allowOverwrite', true);
    expect(v.plugin.settings).toMatchObject({ offerToStampNewPdfs: true, allowOverwrite: true });
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe('onExternalSettingsChange', () => {
  /** A plugin object with the real settings methods; `disk` is what data.json holds. */
  function pluginWith(disk: { current: unknown }, settings: Record<string, unknown>) {
    const saved: unknown[] = [];
    const plugin = Object.assign(Object.create(BrandKitPlugin.prototype) as InstanceType<typeof BrandKitPlugin>, {
      settings,
      loadData: vi.fn(() => Promise.resolve(disk.current)),
      saveData: vi.fn((data: unknown) => {
        saved.push(JSON.parse(JSON.stringify(data)));
        disk.current = data;
        return Promise.resolve();
      }),
    }) as InstanceType<typeof BrandKitPlugin> & { loadData: ReturnType<typeof vi.fn>; saveData: ReturnType<typeof vi.fn> };
    return { plugin, saved };
  }

  const held = () => ({
    kitsRoot: 'Brand kits',
    defaultKit: 'Old Kit',
    offerToStampNewPdfs: false,
    outputSuffix: ' (branded)',
    allowOverwrite: false,
    tipDismissed: false,
  });

  for (const kind of ['phone', 'computer'] as const) {
    it(`reloads the settings on a ${kind}, and the next save writes the reloaded values, not the old ones`, async () => {
      setPlatform(kind);
      const disk = {
        current: {
          kitsRoot: 'Studio kits',
          defaultKit: 'New Kit',
          offerToStampNewPdfs: true,
          outputSuffix: ' (client)',
          allowOverwrite: true,
          tipDismissed: true,
          'a-key-of-a-newer-version': { nested: [1, 2] },
        },
      };
      const { plugin, saved } = pluginWith(disk, held());
      await plugin.onExternalSettingsChange();
      expect(plugin.settings).toMatchObject({
        kitsRoot: 'Studio kits',
        defaultKit: 'New Kit',
        offerToStampNewPdfs: true,
        outputSuffix: ' (client)',
        allowOverwrite: true,
        tipDismissed: true,
      });
      // A change by the user on this device writes the whole object: the synced values and the unknown key stay.
      plugin.settings.defaultKit = 'Third Kit';
      await plugin.saveSettings();
      expect(saved).toEqual([
        {
          kitsRoot: 'Studio kits',
          defaultKit: 'Third Kit',
          offerToStampNewPdfs: true,
          outputSuffix: ' (client)',
          allowOverwrite: true,
          tipDismissed: true,
          'a-key-of-a-newer-version': { nested: [1, 2] },
        },
      ]);
    });
  }

  it('a key that sync removed comes back as its default, and an empty data.json gives the defaults', async () => {
    const disk = { current: { defaultKit: 'Only Kit' } as unknown };
    const { plugin } = pluginWith(disk, { ...held(), offerToStampNewPdfs: true, allowOverwrite: true });
    await plugin.onExternalSettingsChange();
    expect(plugin.settings).toMatchObject({ defaultKit: 'Only Kit', kitsRoot: 'Brand kits', offerToStampNewPdfs: false, allowOverwrite: false });
    disk.current = null;
    await plugin.onExternalSettingsChange();
    expect(plugin.settings.defaultKit).toBe('');
  });

  it('a data.json that cannot be read leaves the settings as they are and does not throw', async () => {
    const disk = { current: null as unknown };
    const { plugin } = pluginWith(disk, held());
    plugin.loadData.mockRejectedValueOnce(new Error('disk'));
    await expect(plugin.onExternalSettingsChange()).resolves.toBeUndefined();
    expect(plugin.settings).toEqual(held());
  });
});
