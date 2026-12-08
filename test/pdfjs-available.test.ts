// pdfJsAvailable (task 12.4, TRD §6.3, {P4}): false at once on a platform marked as without pdf.js, otherwise one
// load per session whose failure (an error or the 30 s timeout) is remembered. Each test gets a fresh module, so the
// remembered answer of one test does not reach the next.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const probe = vi.hoisted(
  (): {
    loads: number;
    mode: 'ok' | 'error' | 'empty' | 'hang';
    platform: { isIosApp: boolean; isAndroidApp: boolean };
  } => ({
    loads: 0,
    mode: 'ok',
    platform: { isIosApp: false, isAndroidApp: false },
  }),
);

async function freshModule() {
  vi.resetModules();
  vi.doMock('obsidian', () => ({
    Platform: probe.platform,
    loadPdfJs: () => {
      probe.loads++;
      if (probe.mode === 'error') return Promise.reject(new Error('no worker'));
      if (probe.mode === 'hang') return new Promise(() => undefined);
      if (probe.mode === 'empty') return Promise.resolve(undefined);
      return Promise.resolve({ getDocument: () => ({}) });
    },
  }));
  return import('../src/obsidian/pdf-preview');
}

beforeEach(() => {
  probe.loads = 0;
  probe.mode = 'ok';
  probe.platform.isIosApp = false;
  probe.platform.isAndroidApp = false;
  vi.stubGlobal('window', globalThis);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.doUnmock('obsidian');
});

describe('pdfJsFlagFor: one flag per platform', () => {
  it('reads the flag of the platform: iOS and iPadOS, Android, or a computer', async () => {
    const { pdfJsFlagFor } = await freshModule();
    const flags = { desktop: true, ios: false, android: true };
    expect(pdfJsFlagFor({ isIosApp: true }, flags)).toBe(false);
    expect(pdfJsFlagFor({ isAndroidApp: true }, flags)).toBe(true);
    expect(pdfJsFlagFor({}, flags)).toBe(true);
    expect(pdfJsFlagFor({ isAndroidApp: true }, { desktop: true, ios: true, android: false })).toBe(false);
    expect(pdfJsFlagFor({}, { desktop: false, ios: true, android: true })).toBe(false);
  });

  it('every platform is tried until the device results mark one (provisional values)', async () => {
    const { pdfJsFlagFor } = await freshModule();
    expect(pdfJsFlagFor({ isIosApp: true })).toBe(true);
    expect(pdfJsFlagFor({ isAndroidApp: true })).toBe(true);
    expect(pdfJsFlagFor({})).toBe(true);
  });
});

describe('pdfJsAvailable', () => {
  it('is false at once, with no load, on a platform marked as without pdf.js', async () => {
    probe.platform.isIosApp = true;
    const { pdfJsAvailable } = await freshModule();
    expect(await pdfJsAvailable({ desktop: true, ios: false, android: true })).toBe(false);
    expect(probe.loads).toBe(0);
  });

  it('is true when pdf.js loads, and loads it once per session', async () => {
    const { pdfJsAvailable } = await freshModule();
    expect(await pdfJsAvailable()).toBe(true);
    expect(await pdfJsAvailable()).toBe(true);
    expect(probe.loads).toBe(1);
  });

  it('remembers a load that failed: false, and no second attempt for the rest of the session', async () => {
    probe.mode = 'error';
    const { pdfJsAvailable } = await freshModule();
    expect(await pdfJsAvailable()).toBe(false);
    probe.mode = 'ok'; // the device would work now; the answer of the session stays
    expect(await pdfJsAvailable()).toBe(false);
    expect(probe.loads).toBe(1);
  });

  it('a load that gives no usable pdf.js is a failure', async () => {
    probe.mode = 'empty';
    const { pdfJsAvailable } = await freshModule();
    expect(await pdfJsAvailable()).toBe(false);
  });

  it('a load that never finishes is a failure after the 30 s timeout, and is remembered', async () => {
    vi.useFakeTimers();
    probe.mode = 'hang';
    const { pdfJsAvailable } = await freshModule();
    const answer = pdfJsAvailable();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await answer).toBe(false);
    expect(await pdfJsAvailable()).toBe(false);
    expect(probe.loads).toBe(1);
  });

  it('concurrent callers share the one load', async () => {
    const { pdfJsAvailable } = await freshModule();
    const answers = await Promise.all([pdfJsAvailable(), pdfJsAvailable(), pdfJsAvailable()]);
    expect(answers).toEqual([true, true, true]);
    expect(probe.loads).toBe(1);
  });
});
