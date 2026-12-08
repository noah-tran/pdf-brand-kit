// A small fake of the parts of `obsidian` that the stamp dialog and the stamp service use, with a fake DOM
// element, so a test can open the real `StampModal` and read what it shows. Used by test files through
// `vi.mock('obsidian', async () => (await import('./helpers/obsidian-dom')).makeObsidianMock(state))`.
// Plain objects only: nothing here imports `obsidian`.

interface ElOptions {
  text?: string;
  cls?: string;
  attr?: Record<string, string>;
}

/**
 * The part of a Document that the stamp dialog uses on a phone or tablet: `visibilityState` and the
 * `visibilitychange` listeners (TRD §6.11). `setVisibility` does what the app does on a switch to another app, on
 * a screen lock and on the return: it sets the state and fires the event.
 */
export class FakeDocument {
  visibilityState: 'visible' | 'hidden' = 'visible';
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, fn: () => void): void {
    const set = this.listeners.get(type) ?? new Set();
    set.add(fn);
    this.listeners.set(type, set);
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn);
  }

  /** How many listeners of this type are on the document: a closed dialog must leave none. */
  listenerCount(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }

  setVisibility(state: 'visible' | 'hidden'): void {
    this.visibilityState = state;
    for (const fn of [...(this.listeners.get('visibilitychange') ?? [])]) fn();
  }

  /** Back to a visible document with no listener (call it in `beforeEach`). */
  reset(): void {
    this.visibilityState = 'visible';
    this.listeners.clear();
  }
}

/** The one document of every fake element, as `Node.doc` is in Obsidian. */
export const fakeDocument = new FakeDocument();

/** The part of an HTMLElement that the dialog uses. */
export class FakeEl {
  readonly children: FakeEl[] = [];
  readonly classes = new Set<string>();
  readonly attrs: Record<string, string> = {};
  private readonly listeners = new Map<string, Array<() => void>>();
  text = '';
  disabled = false;
  value = '';
  /** A canvas has a bitmap size. */
  width = 0;
  height = 0;
  readonly doc = fakeDocument;
  readonly ownerDocument = { activeElement: null as FakeEl | null };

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

  setAttribute(name: string, value: string): void {
    this.attrs[name] = value;
  }

  scrollIntoView(): void {}
  focus(): void {}
  select(): void {}

  /** A tag name only (for example `canvas`): the first element under this one with that tag, or null. */
  querySelector(tag: string): FakeEl | null {
    return this.children.flatMap((c) => c.all()).find((e) => e.tag === tag) ?? null;
  }

  /** A tag name only: every element under this one with that tag, in document order. */
  querySelectorAll(tag: string): FakeEl[] {
    return this.children.flatMap((c) => c.all()).filter((e) => e.tag === tag);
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

/** The part of a ToggleComponent that the settings tab and the stamp dialog use. */
export class FakeToggle {
  value = false;
  disabled = false;
  private handler: ((value: boolean) => void) | null = null;

  setValue(value: boolean): this {
    this.value = value;
    return this;
  }

  setDisabled(disabled: boolean): this {
    this.disabled = disabled;
    return this;
  }

  onChange(fn: (value: boolean) => void): this {
    this.handler = fn;
    return this;
  }

  /** The user flips the switch: a disabled one does nothing. */
  flip(value: boolean): void {
    if (this.disabled) return;
    this.value = value;
    this.handler?.(value);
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
    hide(): void {
      this.hidden = true;
    }
    /** `hide()` was called: the notice is off the screen. */
    hidden = false;
  }

  class Setting {
    readonly settingEl: FakeEl;
    /** What `setName` and `setDesc` were given (also written into the element, so `allText()` shows them). */
    name = '';
    desc = '';
    readonly toggles: FakeToggle[] = [];
    constructor(parent: FakeEl) {
      this.settingEl = parent.createDiv({ cls: 'setting-item' });
    }
    setName(name: string): this {
      this.name = name;
      if (name !== '') this.settingEl.createDiv({ cls: 'setting-item-name', text: name });
      return this;
    }
    setDesc(desc: string): this {
      this.desc = desc;
      if (desc !== '') this.settingEl.createDiv({ cls: 'setting-item-description', text: desc });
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
        inputEl: this.settingEl.createEl('input'),
        setValue: () => t,
        onChange: () => t,
      };
      cb(t);
      return this;
    }
    addToggle(cb: (t: FakeToggle) => void): this {
      const t = new FakeToggle();
      this.toggles.push(t);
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

  /** Only what a class that `extends` them needs at load time; the tests call the methods on plain objects. */
  class Plugin {
    constructor(readonly app?: unknown) {}
  }
  class PluginSettingTab {
    readonly containerEl = new FakeEl();
    constructor(
      readonly app: unknown,
      readonly plugin: unknown,
    ) {}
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
    Plugin,
    PluginSettingTab,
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
