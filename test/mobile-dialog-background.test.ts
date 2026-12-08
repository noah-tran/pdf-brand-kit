// Background, return and repeated stamps in the stamp dialog (task 12.14, TRD §6.11, APP-FLOW Flow 12 step 8): on a phone
// or tablet `hidden` stops the overlap check and drops its partial result, drops the pre-stamp result and destroys the
// preview; `visible` runs the dialog's refresh again; a stamp in progress is not touched; the listener lives from `onOpen`
// to `onClose`, and a closed dialog holds no byte array. Also the two review notes of 12.13 about a kit file problem that
// the stamp finds while the overlap check runs. `obsidian`, pdf.js and the preview are fakes; the real app switch and
// the memory are checked on the devices (TESTING-GUIDE M18, M19).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { kitFilesMessage } from '../src/core';
import { makeProtectedPdf } from './helpers/fixtures';
import { fakeDocument, noticeTexts } from './helpers/obsidian-dom';
import type { FakeEl, ObsidianState } from './helpers/obsidian-dom';
import { makePng } from './helpers/png';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);

interface ScanCall {
  /** Ends the check with every page read. */
  finish: () => void;
  /** The check was told to stop (it answers with the pages read so far, as the real one does). */
  stopped: boolean;
  /** The check was abandoned by its caller (it rejects, as the real one does). */
  abandoned: boolean;
  ended: boolean;
}
const probes = vi.hoisted(() => ({
  previewShown: 0,
  previewResets: 0,
  previewDisposed: 0,
  scans: 0,
  active: 0,
  maxActive: 0,
  calls: [] as unknown[],
  /** The core's `stampPdf` fails with this message (a failure that is not a kit file problem). */
  stampFails: null as string | null,
}));
const scanCalls = () => probes.calls as ScanCall[];

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/core', async (original) => {
  const core = await original<typeof import('../src/core')>();
  return {
    ...core,
    stampPdf: (...args: Parameters<typeof core.stampPdf>) =>
      probes.stampFails === null ? core.stampPdf(...args) : Promise.reject(new Error(probes.stampFails)),
  };
});
vi.mock('../src/obsidian/pdf-preview', () => ({
  PREVIEW_MAX_BYTES: 10 * 1024 * 1024,
  pdfJsAvailable: () => Promise.resolve(true),
  extractTextBoxes: (_bytes: Uint8Array, options: { isStale?: () => boolean; shouldStop?: () => boolean } = {}) => {
    probes.scans++;
    probes.active++;
    probes.maxActive = Math.max(probes.maxActive, probes.active);
    return new Promise((resolve, reject) => {
      const call: ScanCall = { finish: () => undefined, stopped: false, abandoned: false, ended: false };
      const end = (settle: () => void) => {
        if (call.ended) return;
        call.ended = true;
        clearInterval(timer);
        probes.active--;
        settle();
      };
      call.finish = () => end(() => resolve({ pages: [], checked: 2, total: 2, stoppedBy: 'complete' }));
      // The real extractor polls the same two callbacks while it works.
      const timer = setInterval(() => {
        if (options.isStale?.()) {
          call.abandoned = true;
          end(() => reject(new Error('pdf.js job is no longer needed')));
        } else if (options.shouldStop?.()) {
          call.stopped = true;
          end(() => resolve({ pages: [], checked: 1, total: 2, stoppedBy: 'skipped' }));
        }
      }, 5);
      probes.calls.push(call);
    });
  },
}));
vi.mock('../src/obsidian/stamp-preview', () => ({
  StampPreview: class {
    reset(): void {
      probes.previewResets++;
    }
    show(): Promise<void> {
      probes.previewShown++;
      return Promise.resolve();
    }
    dispose(): void {
      probes.previewDisposed++;
    }
    showInputPage(): void {}
  },
}));

const { makeVault } = await import('./helpers/stamp-vault');
const { StampModal } = await import('../src/obsidian/stamp-modal');
type Vault = ReturnType<typeof makeVault>;

const LOGO_KIT = { logo: 'assets/logo.png', 'logo-position': 'header-left' as const };
const BAD_PNG = makePng(40, 20).slice(0, 30);
const HEAD = kitFilesMessage([{ key: 'logo', path: 'assets/logo.png', reason: 'missing' }])[0]!;
const later = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
  const status = () => find(content, 'pdf-brand-kit-check-status');
  const stampButton = () => {
    const b = [...state.buttons].reverse().find((x) => x.text === 'Stamp' || x.text === 'Stamp anyway');
    if (!b) throw new Error('no Stamp button');
    return b;
  };
  const press = (text: string) => {
    const b = find(content, 'pdf-brand-kit-warnings').all().find((e) => e.tag === 'button' && e.text === text);
    if (!b) throw new Error(`no ${text} button`);
    b.click();
  };
  const fields = modal as unknown as Record<string, unknown>;
  return { modal, pdf, content, lines, status, stampButton, press, fields };
}

/** The dialog is up and its first overlap check is running (held open until the test ends it). */
async function openChecking(v: Vault, bytes?: Uint8Array) {
  const d = await open(v, bytes);
  await vi.waitFor(() => expect(probes.scans).toBe(1));
  return d;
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
  fakeDocument.reset();
  probes.previewShown = 0;
  probes.previewResets = 0;
  probes.previewDisposed = 0;
  probes.scans = 0;
  probes.active = 0;
  probes.maxActive = 0;
  probes.calls = [];
  probes.stampFails = null;
});

describe('the listener', () => {
  it('is added in onOpen on a phone or tablet and removed in onClose', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(1);
    d.modal.close();
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(0);
  });

  it('is removed also when the dialog is closed with the check still running, and a later event does nothing', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    d.modal.close();
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(0);
    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('visible');
    await later(30);
    expect(probes.scans).toBe(1);
  });

  it('is not added on a computer, and an event does nothing there', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    expect(fakeDocument.listenerCount('visibilitychange')).toBe(0);
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('visible');
    await later(30);
    expect(probes.scans).toBe(1);
    expect(scanCalls()[0]!.stopped).toBe(false);
    d.modal.close();
  });
});

describe('hidden', () => {
  it('stops the overlap check and drops its partial result, then visible runs it again in full', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    expect(d.status().hasClass('pdf-brand-kit-hidden')).toBe(false);

    fakeDocument.setVisibility('hidden');
    await vi.waitFor(() => expect(scanCalls()[0]!.ended).toBe(true));
    expect(scanCalls()[0]!.stopped || scanCalls()[0]!.abandoned).toBe(true);
    expect(d.stampButton().disabled).toBe(true);
    expect(probes.scans).toBe(1); // nothing starts while the app is in the background
    await later(30);
    expect(probes.scans).toBe(1);
    expect(probes.previewShown).toBe(0);

    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(2)); // in full, from the first page
    scanCalls()[1]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    // The partial result of the stopped check is not used: no "Checked 1 of 2 pages" note.
    expect(d.lines().some((t) => t.includes('Checked'))).toBe(false);
    expect(probes.previewShown).toBe(1);
  });

  it('drops a finished check and the pre-stamp result too, and destroys the preview', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.previewShown).toBe(1);
    const resets = probes.previewResets;

    fakeDocument.setVisibility('hidden');
    expect(probes.previewResets).toBeGreaterThan(resets); // the preview document goes now
    expect(d.stampButton().disabled).toBe(true); // the pre-stamp result is gone, so there is nothing to write
    const dialog = d.fields as { stamped: unknown; prepared: unknown };
    expect(dialog.stamped).toBeNull();
    expect(dialog.prepared).toBeNull();

    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(2)); // "the checks run again, as on opening"
    scanCalls()[1]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.previewShown).toBe(2);
    expect(dialog.stamped).not.toBeNull();
  });

  it('keeps the PDF bytes, the kit choice, the output name and the toggles', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    const dialog = d.fields as { bytes: Uint8Array; kitId: string; outputName: string; shrinkChoice: boolean | null; keepProtection: boolean };
    dialog.outputName = 'My own name';
    dialog.shrinkChoice = true;
    const bytes = dialog.bytes;
    const kitId = dialog.kitId;

    fakeDocument.setVisibility('hidden');
    expect(dialog.bytes).toBe(bytes);
    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(2));
    scanCalls()[1]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(dialog.bytes).toBe(bytes);
    expect(dialog.kitId).toBe(kitId);
    expect(dialog.outputName).toBe('My own name');
    expect(dialog.shrinkChoice).toBe(true);
    // And the choices reach the file.
    d.stampButton().click();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/My own name.pdf']));
  });

  it('a visible event without a hidden one changes nothing', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    fakeDocument.setVisibility('visible');
    await later(30);
    expect(probes.scans).toBe(1);
    expect(scanCalls()[0]!.stopped).toBe(false);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
  });

  it('a second hidden does not stop anything twice, and a quick hidden then visible starts one check at a time', async () => {
    const v = makeVault();
    v.addKit();
    await openChecking(v);
    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('visible'); // before the stopped check has ended
    await vi.waitFor(() => expect(probes.scans).toBe(2));
    expect(scanCalls()[0]!.ended).toBe(true); // the new one began only after the old one let go
    expect(probes.maxActive).toBe(1);
  });

  it('while a protected PDF waits for its password, nothing runs; when the unlock ends in the background it waits for visible', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makeProtectedPdf({ userPassword: 'user-secret' }));
    await vi.waitFor(() => expect([...state.buttons].some((b) => b.text === 'Unlock')).toBe(true));
    fakeDocument.setVisibility('hidden');
    const step = (d.fields as { step: { input: { value: string } } }).step;
    step.input.value = 'user-secret';
    [...state.buttons].reverse().find((b) => b.text === 'Unlock')!.click();
    await vi.waitFor(() => expect((d.fields as { ready: boolean }).ready).toBe(true));
    await later(30);
    expect(probes.scans).toBe(0); // the form is up, but nothing optional runs in the background
    expect(probes.previewShown).toBe(0);
    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
  });

  it('the unlocked bytes and the password are kept: the password is not asked again', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makeProtectedPdf({ userPassword: 'user-secret' }));
    await vi.waitFor(() => expect([...state.buttons].some((b) => b.text === 'Unlock')).toBe(true));
    (d.fields as { step: { input: { value: string } } }).step.input.value = 'user-secret';
    [...state.buttons].reverse().find((b) => b.text === 'Unlock')!.click();
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    const unlocked = (d.fields as { bytes: Uint8Array }).bytes;
    const buttons = state.buttons.length;

    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(2));
    scanCalls()[1]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect((d.fields as { bytes: Uint8Array }).bytes).toBe(unlocked);
    expect((d.fields as { step: unknown }).step).toBeNull(); // no password step again
    expect((d.fields as { protectedSource: unknown }).protectedSource).not.toBeNull();
    expect(state.buttons.length).toBe(buttons); // no dialog was rebuilt
  });
});

describe('a stamp in progress is not touched', () => {
  it('hidden and visible during the write leave the stamp alone; it finishes and writes the file', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));

    // Hold the write open: the stamp is in progress until the test lets it go.
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const vault = v.app.vault as unknown as { createBinary: (p: string, b: ArrayBuffer) => Promise<unknown> };
    const create = vault.createBinary.bind(vault);
    vault.createBinary = async (p, b) => {
      await held;
      return create(p, b);
    };
    d.stampButton().click();
    await vi.waitFor(() => expect(noticeTexts(state)).toContain('Stamping… Keep Obsidian open until it is done.'));
    const resets = probes.previewResets;
    const scans = probes.scans;
    const dialog = d.fields as { stamped: unknown; prepared: unknown; busy: boolean };
    expect(dialog.busy).toBe(true);

    fakeDocument.setVisibility('hidden');
    expect(probes.previewResets).toBe(resets);
    expect(dialog.stamped).not.toBeNull();
    expect(dialog.prepared).not.toBeNull();
    fakeDocument.setVisibility('visible');
    await later(30);
    expect(probes.scans).toBe(scans); // no refresh
    expect(probes.previewShown).toBe(1);

    release();
    await vi.waitFor(() => expect(v.writes).toEqual(['Docs/sample (branded).pdf']));
  });

  it('a stamp that started with the checks stopped is not possible: Stamp is off while the app is hidden', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    fakeDocument.setVisibility('hidden');
    d.stampButton().click(); // a disabled button does nothing
    await later(30);
    expect(v.writes).toEqual([]);
  });
});

describe('the kit files message while the app is in the background', () => {
  it('visible acts as Retry: the files are read again', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, {});
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
    fakeDocument.setVisibility('hidden');
    v.put('Kits/Sample Kit/assets/logo.png', makePng(40, 20)); // sync delivered the file meanwhile
    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    expect(d.lines()).not.toContain(HEAD);
  });
});

describe('after onClose no field of the dialog holds a byte array', () => {
  /** The path to the first Uint8Array reachable from `root` through its own fields, or null. */
  function findBytes(root: object): string | null {
    const seen = new Set<object>();
    const walk = (value: unknown, path: string): string | null => {
      if (value instanceof Uint8Array || value instanceof ArrayBuffer) return path;
      if (typeof value !== 'object' || value === null || seen.has(value)) return null;
      seen.add(value);
      for (const [key, child] of Object.entries(value)) {
        // The plugin and the app belong to Obsidian and outlive the dialog; they hold the vault, not the dialog's bytes.
        if (path === 'modal' && (key === 'plugin' || key === 'app')) continue;
        const hit = walk(child, `${path}.${key}`);
        if (hit) return hit;
      }
      return null;
    };
    return walk(root, 'modal');
  }

  it('after the checks and the pre-stamp, on a phone or tablet', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(findBytes(d.modal)).not.toBeNull(); // control: the walk does find the bytes while the dialog is open
    d.modal.close();
    expect(findBytes(d.modal)).toBeNull();
  });

  it('after a hidden period', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    fakeDocument.setVisibility('hidden');
    fakeDocument.setVisibility('visible');
    await vi.waitFor(() => expect(probes.scans).toBe(2));
    d.modal.close();
    expect(findBytes(d.modal)).toBeNull();
  });

  it('after a protected PDF was unlocked, with its unlocked copy and the stamped result', async () => {
    const v = makeVault();
    v.addKit();
    const d = await open(v, await makeProtectedPdf({ userPassword: 'user-secret' }));
    await vi.waitFor(() => expect([...state.buttons].some((b) => b.text === 'Unlock')).toBe(true));
    (d.fields as { step: { input: { value: string } } }).step.input.value = 'user-secret';
    [...state.buttons].reverse().find((b) => b.text === 'Unlock')!.click();
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.modal.close();
    expect(findBytes(d.modal)).toBeNull();
  });

  it('after a stamp that wrote its file', async () => {
    const v = makeVault();
    v.addKit();
    const d = await openChecking(v);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.stampButton().click(); // the dialog closes itself after the write
    await vi.waitFor(() => expect(v.writes).toHaveLength(1));
    await vi.waitFor(() => expect(fakeDocument.listenerCount('visibilitychange')).toBe(0));
    expect(findBytes(d.modal)).toBeNull();
    expect(probes.previewDisposed).toBe(1);
  });

  it('after a dialog that is closed without a stamp, on desktop too (no byte array is held)', async () => {
    desktop();
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(probes.scans).toBe(1));
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    d.modal.close();
    expect(findBytes(d.modal)).toBeNull();
  });
});

describe('a kit file problem found by the stamp while the overlap check runs (review note of 12.13; a computer)', () => {
  beforeEach(desktop);

  it('stops the check, hides its progress line and Skip check, and shows the message', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
    expect(probes.scans).toBe(1); // the check began beside the stamp, which found the logo that cannot be embedded
    await vi.waitFor(() => expect(scanCalls()[0]!.ended).toBe(true)); // and it was stopped, not left to run
    expect(scanCalls()[0]!.abandoned).toBe(true);
    expect(d.status().allText()).toEqual([]); // no "Checking pages for overlap…", no Skip check
    expect(d.status().hasClass('pdf-brand-kit-hidden')).toBe(true);
    expect(d.stampButton().disabled).toBe(true);
    expect(probes.previewShown).toBe(0);
  });

  it('Retry runs the check again, in full, once the file is usable', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
    await vi.waitFor(() => expect(scanCalls()[0]!.ended).toBe(true));
    v.put('Kits/Sample Kit/assets/logo.png', makePng(40, 20));
    d.press('Retry');
    await vi.waitFor(() => expect(probes.scans).toBe(2));
    expect(d.status().hasClass('pdf-brand-kit-hidden')).toBe(false);
    scanCalls()[1]!.finish();
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(d.lines()).not.toContain(HEAD);
    expect(probes.maxActive).toBe(1);
  });
});

describe('a stamp error that is not a kit file problem (a computer, as in 0.2.1; review note N1 of 12.5)', () => {
  it('keeps the overlap check running, with its progress line, and shows the error', async () => {
    desktop();
    probes.stampFails = 'boom';
    const v = makeVault();
    v.addKit();
    const d = await open(v);
    await vi.waitFor(() => expect(d.lines()).toContain('Could not stamp this PDF: boom'));
    expect(probes.scans).toBe(1);
    await later(60); // several polls of the fake check: a check that was stopped would have ended by now
    expect(scanCalls()[0]!.ended).toBe(false);
    expect(scanCalls()[0]!.abandoned).toBe(false);
    expect(d.status().hasClass('pdf-brand-kit-hidden')).toBe(false);
    expect(d.status().allText()).toContain('Checking pages for overlap…');
    expect(d.stampButton().disabled).toBe(true);
    scanCalls()[0]!.finish();
    await vi.waitFor(() => expect(d.status().allText()).toEqual([]));
  });
});

describe('a kit file problem found by the stamp after the overlap check ended (a phone or tablet)', () => {
  it('the finished check is kept: Retry does not read the pages again', async () => {
    const v = makeVault();
    v.addKit(LOGO_KIT, { 'assets/logo.png': BAD_PNG });
    const d = await openChecking(v);
    scanCalls()[0]!.finish(); // on a phone or tablet the check ends before the pre-stamp starts
    await vi.waitFor(() => expect(d.lines()).toContain(HEAD));
    expect(d.status().allText()).toEqual([]);
    v.put('Kits/Sample Kit/assets/logo.png', makePng(40, 20));
    d.press('Retry');
    await vi.waitFor(() => expect(d.stampButton().disabled).toBe(false));
    expect(probes.scans).toBe(1);
    expect(d.lines()).not.toContain(HEAD);
  });
});
