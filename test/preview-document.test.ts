// PreviewDocument lifecycle (task 9.5) against a fake pdf.js: open once, render any page, destroy on
// request, no leaked loading task, and a stale or superseded render never draws. The real pdf.js and the
// live dialog are checked by hand (TESTING-GUIDE P1 to P4).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface FakeTask {
  promise: Promise<void>;
  cancel: () => void;
  finish: () => void;
}

const state = vi.hoisted(() => ({
  /** Loading tasks created. */
  opened: 0,
  /** Loading tasks destroyed (every call counts). */
  destroyed: 0,
  renders: [] as { page: number; cancelled: boolean; finish: () => void; fail: (message: string) => void }[],
  numPages: 3,
  failOpen: false,
  /** Never finishes opening. */
  hangOpen: false,
  /** getPage never answers. */
  hangPage: false,
  /** Holds loadPdfJs() until released. */
  loadGate: null as Promise<void> | null,
  /** Holds the document open until released. */
  openGate: null as Promise<void> | null,
}));

function fakeDocument() {
  return {
    numPages: state.numPages,
    getPage: (pageNumber: number) =>
      state.hangPage
        ? new Promise<never>(() => undefined)
        : Promise.resolve({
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
              const entry = { page: pageNumber, cancelled: false, finish, fail: (message: string) => reject(new Error(message)) };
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
  };
}

vi.mock('obsidian', () => ({
  loadPdfJs: async () => {
    if (state.loadGate) await state.loadGate;
    return {
      getDocument: () => {
        state.opened++;
        let promise: Promise<unknown>;
        if (state.failOpen) promise = Promise.reject(new Error('bad pdf'));
        else if (state.hangOpen) promise = new Promise(() => undefined);
        else if (state.openGate) promise = state.openGate.then(() => fakeDocument());
        else promise = Promise.resolve(fakeDocument());
        return {
          promise,
          destroy: () => {
            state.destroyed++;
          },
        };
      },
    };
  },
}));

const { openPreviewDocument } = await import('../src/obsidian/pdf-preview');

/** Loading tasks that were created and not destroyed. */
const liveTasks = () => state.opened - state.destroyed;

/** The few DOM members the preview code touches. */
function fakeHost() {
  const children: unknown[] = [];
  const host = {
    win: { devicePixelRatio: 1, innerHeight: 900 },
    children,
    // Every child here is a canvas (see the `createEl` stub below).
    querySelectorAll: () => [...children],
    empty: () => {
      children.length = 0;
    },
    appendChild: (child: unknown) => children.push(child),
  };
  return host as unknown as HTMLElement & { children: unknown[] };
}

/** Every canvas that createEl('canvas') made in the current test, in order. */
const made: { width: number; height: number }[] = [];

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** A promise to release by hand. */
function gate() {
  let open = () => undefined as void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

beforeEach(() => {
  state.opened = 0;
  state.destroyed = 0;
  state.renders = [];
  state.numPages = 3;
  state.failOpen = false;
  state.hangOpen = false;
  state.hangPage = false;
  state.loadGate = null;
  state.openGate = null;
  vi.stubGlobal('window', globalThis);
  made.length = 0;
  vi.stubGlobal('createEl', () => {
    const canvas = { width: 0, height: 0, setCssProps: () => undefined, getContext: () => ({}) };
    made.push(canvas);
    return canvas;
  });
});

afterEach(() => {
  vi.useRealTimers();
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

  it('a replaced canvas has width and height 0, and the one that replaces it keeps its size (TRD §6.3)', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const one = doc.render(0, host);
    await flush();
    state.renders[0]!.finish();
    await one;
    const first = host.children[0] as unknown as { width: number; height: number };
    expect(first.width).toBeGreaterThan(0); // drawn at the size of the page
    expect(first.height).toBeGreaterThan(0);

    const two = doc.render(1, host);
    await flush();
    expect(first.width).toBeGreaterThan(0); // still shown while the next page draws
    state.renders[1]!.finish();
    await two;
    const second = host.children[0] as unknown as { width: number; height: number };
    expect(second).not.toBe(first);
    expect(first.width).toBe(0);
    expect(first.height).toBe(0);
    expect(second.width).toBeGreaterThan(0);
    expect(second.height).toBeGreaterThan(0);
    doc.destroy();
  });

  it('the canvas of a superseded or stale render is given back too: width and height 0 (TRD §6.3)', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const old = doc.render(0, host);
    await flush();
    const newer = doc.render(1, host);
    await flush();
    expect(made).toHaveLength(2);
    state.renders[0]!.finish(); // too late: the newer render has replaced it
    await old;
    expect(made[0]!.width).toBe(0);
    expect(made[0]!.height).toBe(0);
    expect(made[1]!.width).toBeGreaterThan(0); // the newer one is still drawing
    state.renders[1]!.finish();
    await newer;
    expect(host.children).toEqual([made[1]]);

    let stale = false;
    const third = doc.render(2, host, () => stale);
    await flush();
    stale = true;
    state.renders[2]!.finish();
    await third;
    expect(made[2]!.width).toBe(0);
    expect(made[2]!.height).toBe(0);
    doc.destroy();
  });

  it('the canvas of a render that failed is given back: width and height 0', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    const host = fakeHost();
    const pending = doc.render(0, host);
    const rejected = expect(pending).rejects.toThrow('render failed');
    await flush();
    expect(made).toHaveLength(1);
    expect(made[0]!.width).toBeGreaterThan(0);
    state.renders[0]!.fail('render failed');
    await rejected;
    expect(made[0]!.width).toBe(0);
    expect(made[0]!.height).toBe(0);
    expect(host.children).toHaveLength(0);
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

  it('a page that pdf.js never delivers fails after the timeout instead of hanging', async () => {
    const doc = await openPreviewDocument(new Uint8Array([1]));
    state.hangPage = true;
    vi.useFakeTimers();
    const pending = expect(doc.render(0, fakeHost())).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    doc.destroy();
  });
});

describe('openPreviewDocument: no leaked loading task', () => {
  it('a failed open destroys its loading task exactly once', async () => {
    state.failOpen = true;
    await expect(openPreviewDocument(new Uint8Array([1]))).rejects.toThrow('bad pdf');
    expect(state.opened).toBe(1);
    expect(state.destroyed).toBe(1);
  });

  it('a stale flag set while loadPdfJs is pending leaves no loading task behind', async () => {
    const loading = gate();
    state.loadGate = loading.promise;
    let stale = false;
    const opening = openPreviewDocument(new Uint8Array([1]), () => stale);
    const rejected = expect(opening).rejects.toThrow('no longer needed');
    await flush();
    stale = true;
    loading.open();
    await rejected;
    expect(liveTasks()).toBe(0);
  });

  it('a stale flag set while the document opens destroys the loading task once', async () => {
    const opening = gate();
    state.openGate = opening.promise;
    let stale = false;
    const pending = openPreviewDocument(new Uint8Array([1]), () => stale);
    const rejected = expect(pending).rejects.toThrow('no longer needed');
    await flush();
    expect(state.opened).toBe(1);
    stale = true;
    opening.open();
    await rejected;
    expect(state.destroyed).toBe(1);
  });

  it('a timeout before the open finishes destroys the loading task once', async () => {
    state.hangOpen = true;
    vi.useFakeTimers();
    const pending = expect(openPreviewDocument(new Uint8Array([1]))).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    expect(state.opened).toBe(1);
    expect(state.destroyed).toBe(1);
  });

  it('a timeout while loadPdfJs is pending creates no loading task once it finishes', async () => {
    const loading = gate();
    state.loadGate = loading.promise;
    vi.useFakeTimers();
    const pending = expect(openPreviewDocument(new Uint8Array([1]))).rejects.toThrow('in time');
    await vi.advanceTimersByTimeAsync(30_000);
    await pending;
    loading.open();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.opened).toBe(0);
    expect(liveTasks()).toBe(0);
  });
});
