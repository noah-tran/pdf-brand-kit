import { FuzzySuggestModal, Modal, Setting } from 'obsidian';
import type { App, ButtonComponent } from 'obsidian';
import { trackModal, untrackModal } from './modal-registry';

/**
 * Styles a button as destructive. `setDestructive()` exists from Obsidian 1.13.0; there the deprecated
 * `setWarning()` equals `setDestructive().setCta()`, so both are called to keep the solid red look.
 * Older versions style such a button with the `mod-warning` class.
 */
function markDestructive(button: ButtonComponent): void {
  const optional: Partial<Pick<ButtonComponent, 'setDestructive'>> = button;
  if (typeof optional.setDestructive === 'function') optional.setDestructive().setCta();
  else button.buttonEl.addClass('mod-warning');
}

class ListPickerModal<T> extends FuzzySuggestModal<T> {
  private chosen = false;

  constructor(
    app: App,
    private readonly items: T[],
    private readonly labelOf: (item: T) => string,
    placeholder: string,
    emptyText: string | undefined,
    private readonly onDone: (item: T | null) => void,
  ) {
    super(app);
    trackModal(this);
    this.setPlaceholder(placeholder);
    if (emptyText) this.emptyStateText = emptyText;
  }

  getItems(): T[] {
    return this.items;
  }

  getItemText(item: T): string {
    return this.labelOf(item);
  }

  onChooseItem(item: T): void {
    this.chosen = true;
    this.onDone(item);
  }

  override onClose(): void {
    super.onClose();
    untrackModal(this);
    // onChooseItem runs after close(); defer so a choice wins over "cancelled".
    window.setTimeout(() => {
      if (!this.chosen) this.onDone(null);
    }, 0);
  }
}

/** Shows a fuzzy list and resolves to the chosen item, or null when dismissed. */
export function pickOne<T>(
  app: App,
  items: T[],
  labelOf: (item: T) => string,
  placeholder: string,
  emptyText?: string,
): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (item: T | null) => {
      if (settled) return;
      settled = true;
      resolve(item);
    };
    new ListPickerModal(app, items, labelOf, placeholder, emptyText, done).open();
  });
}

/** Small text prompt. Resolves to the trimmed text, or null when cancelled. */
export class TextPromptModal extends Modal {
  private value: string;
  private submitted = false;

  constructor(
    app: App,
    private readonly title: string,
    private readonly label: string,
    private readonly confirmLabel: string,
    initial: string,
    private readonly onDone: (value: string | null) => void,
  ) {
    super(app);
    trackModal(this);
    this.value = initial;
  }

  override onOpen(): void {
    this.setTitle(this.title);
    const submit = () => {
      const v = this.value.trim();
      if (v === '') return;
      this.submitted = true;
      this.close();
      this.onDone(v);
    };
    new Setting(this.contentEl).setName(this.label).addText((text) => {
      text.setValue(this.value).onChange((v) => {
        this.value = v;
      });
      text.inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submit();
        }
      });
      window.setTimeout(() => text.inputEl.focus(), 0);
    });
    new Setting(this.contentEl)
      .addButton((b) => b.setButtonText('Cancel').onClick(() => this.close()))
      .addButton((b) => b.setButtonText(this.confirmLabel).setCta().onClick(submit));
  }

  override onClose(): void {
    untrackModal(this);
    this.contentEl.empty();
    if (!this.submitted) this.onDone(null);
  }
}

export function promptText(
  app: App,
  title: string,
  label: string,
  confirmLabel: string,
  initial = '',
): Promise<string | null> {
  return new Promise((resolve) => {
    new TextPromptModal(app, title, label, confirmLabel, initial, resolve).open();
  });
}

export interface ChoiceButton<T> {
  label: string;
  value: T;
  cta?: boolean;
  warning?: boolean;
}

class ChoiceModal<T> extends Modal {
  private decided = false;

  constructor(
    app: App,
    private readonly title: string,
    private readonly message: string,
    private readonly buttons: ChoiceButton<T>[],
    private readonly cancelValue: T,
    private readonly onDone: (value: T) => void,
  ) {
    super(app);
    trackModal(this);
  }

  override onOpen(): void {
    this.setTitle(this.title);
    this.contentEl.createEl('p', { text: this.message });
    const row = new Setting(this.contentEl);
    for (const btn of this.buttons) {
      row.addButton((b) => {
        b.setButtonText(btn.label).onClick(() => {
          this.decided = true;
          this.close();
          this.onDone(btn.value);
        });
        if (btn.cta) b.setCta();
        if (btn.warning) markDestructive(b);
      });
    }
  }

  override onClose(): void {
    untrackModal(this);
    this.contentEl.empty();
    if (!this.decided) this.onDone(this.cancelValue);
  }
}

/** Shows a message with several buttons. Dismissing the dialog returns `cancelValue`. */
export function askChoice<T>(
  app: App,
  title: string,
  message: string,
  buttons: ChoiceButton<T>[],
  cancelValue: T,
): Promise<T> {
  return new Promise((resolve) => {
    new ChoiceModal(app, title, message, buttons, cancelValue, resolve).open();
  });
}

export function confirm(
  app: App,
  title: string,
  message: string,
  confirmLabel: string,
  destructive = false,
): Promise<boolean> {
  return askChoice<boolean>(
    app,
    title,
    message,
    [
      { label: 'Cancel', value: false },
      { label: confirmLabel, value: true, cta: !destructive, warning: destructive },
    ],
    false,
  );
}
