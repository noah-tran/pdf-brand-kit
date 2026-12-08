// A small fake of the parts of `obsidian` that the stamp dialog and the stamp service use, with a fake DOM
// element, so a test can open the real `StampModal` and read what it shows. Used by test files through
// `vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state))`.
// Plain objects only: nothing here imports `obsidian`.

interface ElOptions {
  text?: string;
  cls?: string;
  attr?: Record<string, string>;
}

/** The part of an HTMLElement that the dialog uses. */
export class FakeEl {
  readonly children: FakeEl[] = [];
  readonly classes = new Set<string>();
  readonly attrs: Record<string, string> = {};
  private readonly listeners = new Map<string, Array<() => void>>();
  text = '';
  disabled = false;
  value = '';

  constructor(readonly tag = 'div') {}

  createEl(tag: string, options: ElOptions = {}): FakeEl {
    const el = new FakeEl(tag);
    if (options.text !== undefined) el.text = options.text;
    if (options.cls) for (const c of options.cls.split(/\s+/)) el.classes.add(c);
    if (options.attr) Object.assign(el.attrs, options.attr);
    this.children.push(el);
    return el;
  }

  createDiv(options: ElOptions = {}): FakeEl {
    return this.createEl('div', options);
  }

  createSpan(options: ElOptions = {}): FakeEl {
    return this.createEl('span', options);
  }

  setText(text: string): this {
    this.children.length = 0;
    this.text = text;
    return this;
  }

  appendText(text: string): void {
    this.text += text;
  }

  empty(): void {
    this.children.length = 0;
    this.text = '';
  }

  addClass(...names: string[]): void {
    for (const n of names) this.classes.add(n);
  }

  removeClass(...names: string[]): void {
    for (const n of names) this.classes.delete(n);
  }

  hasClass(name: string): boolean {
    return this.classes.has(name);
  }

  toggleClass(name: string, on: boolean): void {
    if (on) this.classes.add(name);
    else this.classes.delete(name);
  }

  addEventListener(type: string, fn: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }

  click(): void {
    for (const fn of this.listeners.get('click') ?? []) fn();
  }

  scrollIntoView(): void {}
  focus(): void {}
  select(): void {}

  querySelector(): null {
    return null;
  }

  /** This element and everything under it, in document order. */
  all(): FakeEl[] {
    return [this, ...this.children.flatMap((c) => c.all())];
  }

  /** The text of this element and of everything under it, one line per element that has text. */
  allText(): string[] {
    return this.all()
      .map((e) => e.text)
      .filter((t) => t !== '');
  }
}

export class FakeButton {
  text = '';
  disabled = false;
  private handler: (() => void) | null = null;

  setButtonText(text: string): this {
    this.text = text;
    return this;
  }

  setCta(): this {
    return this;
  }

  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    return this;
  }

  onClick(fn: () => void): this {
    this.handler = fn;
    return this;
  }

  /** A click as the user makes it: a disabled button does nothing. */
  click(): void {
    if (!this.disabled) this.handler?.();
  }

  /** The handler, even when the button is disabled (a guard inside the dialog must hold on its own). */
  clickAnyway(): void {
    this.handler?.();
  }
}

/** What a test shares with the mock: the platform flags, the notices that were shown, the buttons that were built. */
export interface ObsidianState {
  platform: { isDesktopApp: boolean; isMobile: boolean; isMobileApp: boolean };
  notices: Array<{ messageEl: FakeEl }>;
  buttons: FakeButton[];
}

export function noticeTexts(state: ObsidianState): string[] {
  return state.notices.flatMap((n) => n.messageEl.allText());
}

export function makeObsidianMock(state: ObsidianState) {
  class TAbstractFile {
    path = '';
  }
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {}

  class Modal {
    readonly contentEl = new FakeEl();
    private opened = false;
    constructor(readonly app: unknown) {}
    onOpen(): void {}
    onClose(): void {}
    setTitle(): void {}
    open(): void {
      this.opened = true;
      this.onOpen();
    }
    close(): void {
      if (!this.opened) return;
      this.opened = false;
      this.onClose();
    }
  }

  class Notice {
    readonly messageEl = new FakeEl();
    constructor(message?: string) {
      if (message) this.messageEl.text = message;
      state.notices.push(this);
    }
    setMessage(message: string): void {
      this.messageEl.text = message;
    }
    hide(): void {}
  }

  class Setting {
    readonly settingEl: FakeEl;
    constructor(parent: FakeEl) {
      this.settingEl = parent.createDiv({ cls: 'setting-item' });
    }
    setName(): this {
      return this;
    }
    setDesc(): this {
      return this;
    }
    addDropdown(cb: (dd: unknown) => void): this {
      const dd = {
        addOption: () => dd,
        setValue: () => dd,
        onChange: () => dd,
      };
      cb(dd);
      return this;
    }
    addText(cb: (t: unknown) => void): this {
      const t = {
        inputEl: new FakeEl('input'),
        setValue: () => t,
        onChange: () => t,
      };
      cb(t);
      return this;
    }
    addToggle(cb: (t: unknown) => void): this {
      const t = {
        setValue: () => t,
        setDisabled: () => t,
        onChange: () => t,
      };
      cb(t);
      return this;
    }
    addButton(cb: (b: FakeButton) => void): this {
      const b = new FakeButton();
      state.buttons.push(b);
      cb(b);
      return this;
    }
  }

  const debounce = (fn: (...args: unknown[]) => void) => Object.assign((...args: unknown[]) => fn(...args), { cancel: () => undefined });

  const info = (raw: string) => {
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw);
    return m ? { exists: true, frontmatter: m[1] ?? '', contentStart: m[0].length } : { exists: false, frontmatter: '', contentStart: 0 };
  };

  return {
    Modal,
    Notice,
    Setting,
    FuzzySuggestModal: class {},
    Platform: state.platform,
    TAbstractFile,
    TFile,
    TFolder,
    debounce,
    setIcon: () => undefined,
    normalizePath: (p: string) => p,
    moment: () => ({ format: () => '2026-12-08' }),
    // The frontmatter of these test notes is JSON, which is YAML.
    getFrontMatterInfo: info,
    parseYaml: (s: string) => JSON.parse(s) as unknown,
    stringifyYaml: (o: unknown) => `${JSON.stringify(o)}\n`,
    loadPdfJs: () => Promise.reject(new Error('not available')),
  };
}
