// PreviewDocument lifecycle (task 9.5) against a fake pdf.js: open once, render any page, destroy on
// request, and a stale or superseded render never draws. The real pdf.js and the live dialog are
// checked by hand (TESTING-GUIDE P1 to P4).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeTask {
  promise: Promise<void>;
  cancel: () => void;
  finish: () => void;
}

const state = vi.hoisted(() => ({
  opened: 0,
  destroyed: 0,
  renders: [] as { page: number; cancelled: boolean; finish: () => void }[],
  numPages: 3,
  failOpen: false,
}));

vi.mock('obsidian', () => ({
  loadPdfJs: async () => ({
    getDocument: () => {
      state.opened++;
      return {
        promise: state.failOpen
          ? Promise.reject(new Error('bad pdf'))
          : Promise.resolve({
              numPages: state.numPages,
              getPage: async (pageNumber: number) => ({
                getViewport: () => ({ width: 600, height: 800, transform: [1, 0, 0, 1, 0, 0] }),
                getTextContent: async () => ({ items: [] }),
                cleanup: () => undefined,
                render: (): FakeTask => {
                  let finish = () => undefined as void;
                  let reject: (e: Error) => void = () => undefined;
                  const promise = new Promise<void>((resolve, rej) => {
                    finish = resolve;
                    reject = rej;
                  });
                  const entry = { page: pageNumber, cancelled: false, finish };
                  state.renders.push(entry);
                  return {
                    promise,
                    finish,
                    cancel: () => {
                      entry.cancelled = true;
                      reject(new Error('RenderingCancelledException'));
                    },
                  };
                },
              }),
              destroy: () => undefined,
            }),
        destroy: () => {
          state.destroyed++;
        },
      };
    },
  }),
}));

const { openPreviewDocument } = await import('../src/obsidian/pdf-preview');

/** The few DOM members the preview code touches. */
function fakeHost() {
  const children: unknown[] = [];
  const host = {
    win: { devicePixelRatio: 1, innerHeight: 900 },
    children,
    empty: () => {
      children.length = 0;
    },
    appendChild: (child: unknown) => children.push(child),
  };
  return host as unknown as HTMLElement & { children: unknown[] };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  state.opened = 0;
  state.destroyed = 0;
  state.renders = [];
  state.numPages = 3;
  state.failOpen = false;
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('createEl', () => ({
    width: 0,
    height: 0,
    setCssProps: () => undefined,
    getContext: () => ({}),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('PreviewDocument', () => {
  it('opens the bytes once and renders any page on request', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1, 2, 3]));
    expect(doc.pageCount).toBe(3);
    const host = fakeHost();

    const first = doc.render(0, host);
    await flush();
    state.renders[0]!.finish();
    await first;
    expect(host.children).toHaveLength(1);

    const third = doc.render(2, host);
    await flush();
    expect(state.renders[1]!.page).toBe(3);
    state.renders[1]!.finish();
    await third;
    expect(host.children).toHaveLength(1);
    expect(state.opened).toBe(1);
    doc.destroy();
  });

  it('keeps the shown page until the next one is ready', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const one = doc.render(0, host);
    await flush();
    state.renders[0]!.finish();
    await one;
    const shown = host.children[0];

    const two = doc.render(1, host);
    await flush();
    expect(host.children[0]).toBe(shown);
    state.renders[1]!.finish();
    await two;
    expect(host.children[0]).not.toBe(shown);
    doc.destroy();
  });

  it('a render superseded by a newer one is cancelled and never draws', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const old = doc.render(0, host);
    await flush();
    const newer = doc.render(1, host);
    await flush();
    expect(state.renders[0]!.cancelled).toBe(true);
    await expect(old).resolves.toBeUndefined();
    state.renders[1]!.finish();
    await newer;
    expect(host.children).toHaveLength(1);
    doc.destroy();
  });

  it('a stale render does not draw', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    let stale = false;
    const pending = doc.render(0, host, () => stale);
    await flush();
    stale = true;
    state.renders[0]!.finish();
    await pending;
    expect(host.children).toHaveLength(0);
    doc.destroy();
  });

  it('destroy ends the pdf.js document once, cancels a running render and refuses new ones', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const pending = doc.render(0, host);
    await flush();
    doc.destroy();
    doc.destroy();
    expect(state.destroyed).toBe(1);
    expect(state.renders[0]!.cancelled).toBe(true);
    await expect(pending).resolves.toBeUndefined();
    expect(host.children).toHaveLength(0);
    await expect(doc.render(0, host)).rejects.toThrow('closed');
  });

  it('rejects a page that does not exist', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    await expect(doc.render(3, fakeHost())).rejects.toThrow(RangeError);
    await expect(doc.render(-1, fakeHost())).rejects.toThrow(RangeError);
    doc.destroy();
  });

  it('rejects when pdf.js cannot open the bytes', async () => {
    state.failOpen = true;
    await expect(openPreviewDocument(new Uint8Array([1]))).rejects.toThrow('bad pdf');
  });
});
