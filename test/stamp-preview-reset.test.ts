// The stamp dialog's preview area when its document is dropped and opened again (task 12.14, TRD §6.3 and §6.11): a reset
// destroys the document and sets the width and height of its canvas to 0, and the next document opens on the page the user
// was on. pdf.js is a fake that draws a canvas; the real one is checked on the devices (TESTING-GUIDE M18, M19).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeEl } from './helpers/obsidian-dom';
import type { ObsidianState } from './helpers/obsidian-dom';

const state = vi.hoisted(
  (): ObsidianState => ({
    platform: { isDesktopApp: false, isMobile: true, isMobileApp: true },
    notices: [],
    buttons: [],
  }),
);
const docs = vi.hoisted(() => ({
  /** The page indexes each opened document was asked to draw, one list per document. */
  renders: [] as number[][],
  destroyed: 0,
  pageCount: 5,
  /** Makes the next render throw. */
  failRender: false,
}));

vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state));
vi.mock('../src/obsidian/pdf-preview', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/obsidian/pdf-preview')>();
  return {
    ...real,
    openPreviewDocument: () => {
      const mine: number[] = [];
      docs.renders.push(mine);
      let destroyed = false;
      return Promise.resolve({
        pageCount: docs.pageCount,
        render: (index: number, host: FakeEl) => {
          mine.push(index);
          if (docs.failRender) return Promise.reject(new Error('no canvas'));
          // What the real drawPage does when the new page is ready: the canvas it replaces gives its bitmap back.
          real.releaseCanvases(host as unknown as HTMLElement);
          host.empty();
          const canvas = host.createEl('canvas');
          canvas.width = 380;
          canvas.height = 540;
          return Promise.resolve();
        },
        destroy: () => {
          if (destroyed) return;
          destroyed = true;
          docs.destroyed++;
        },
      });
    },
  };
});

const { StampPreview } = await import('../src/obsidian/stamp-preview');

const settle = () => new Promise((r) => setTimeout(r, 0));

function make() {
  const root = new FakeEl();
  const preview = new StampPreview(root as unknown as HTMLElement);
  const area = root.children[0]!;
  const frame = area.children[0]!;
  const pager = area.children[1]!;
  const label = () => pager.children.find((c) => c.hasClass('pdf-brand-kit-pager-label'))!.text;
  const press = (name: string) => pager.children.find((c) => c.attrs['aria-label'] === name)!.click();
  const canvas = () => frame.querySelector('canvas');
  return { preview, frame, pager, label, press, canvas };
}

const stale = () => false;

beforeEach(() => {
  docs.renders = [];
  docs.destroyed = 0;
  docs.pageCount = 5;
  docs.failRender = false;
});

describe('reset', () => {
  it('destroys the document, sets the canvas to width and height 0 and empties the frame', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    const canvas = p.canvas()!;
    expect(canvas.width).toBe(380);
    expect(canvas.height).toBe(540);
    p.preview.reset();
    expect(docs.destroyed).toBe(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
    expect(p.canvas()).toBeNull();
    expect(p.pager.hasClass('pdf-brand-kit-hidden')).toBe(true);
  });

  it('with a message, shows it where the page was', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    p.preview.reset('Rendering preview…');
    expect(p.frame.allText()).toEqual(['Rendering preview…']);
  });

  it('opens the next document on the page the user was on', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    p.press('Next page');
    p.press('Next page');
    await settle();
    expect(docs.renders[0]).toEqual([0, 1, 2]);
    expect(p.label()).toBe('Page 3 of 5');

    p.preview.reset(); // the app went to the background
    await p.preview.show(new Uint8Array([1]), 0, stale); // and came back
    expect(docs.renders[1]).toEqual([2]);
    expect(p.label()).toBe('Page 3 of 5');
    expect(docs.destroyed).toBe(1);
  });

  it('a page that no longer exists falls back to the last one', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    p.press('Next page');
    p.press('Next page');
    p.press('Next page');
    p.press('Next page');
    await settle();
    p.preview.reset();
    docs.pageCount = 2;
    await p.preview.show(new Uint8Array([1]), 0, stale);
    expect(docs.renders[1]).toEqual([1]);
    expect(p.label()).toBe('Page 2 of 2');
  });
});

describe('paging', () => {
  it('a page that replaces another gives the other canvas back (width and height 0)', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    const first = p.canvas()!;
    p.press('Next page');
    await settle();
    const second = p.canvas()!;
    expect(second).not.toBe(first);
    expect(first.width).toBe(0);
    expect(first.height).toBe(0);
    expect(second.width).toBe(380);
  });
});

describe('dispose and a page that cannot be drawn', () => {
  it('dispose destroys the document and sets the canvas to 0 by 0', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    const canvas = p.canvas()!;
    p.preview.dispose();
    expect(docs.destroyed).toBe(1);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('"Preview unavailable" replaces a canvas that was there, and gives its bitmap back', async () => {
    const p = make();
    await p.preview.show(new Uint8Array([1]), 0, stale);
    const canvas = p.canvas()!;
    docs.failRender = true;
    p.press('Next page');
    await settle();
    expect(p.frame.allText()).toEqual(['Preview unavailable']);
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });
});
