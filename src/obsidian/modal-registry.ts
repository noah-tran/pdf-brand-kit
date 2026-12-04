import type { Modal } from 'obsidian';

/** Dialogs of this plugin that are currently open, so unloading the plugin can close them. */
const openModals = new Set<Modal>();

/** Call from a dialog's constructor. */
export function trackModal(modal: Modal): void {
  openModals.add(modal);
}

/** Call from a dialog's `onClose`. */
export function untrackModal(modal: Modal): void {
  openModals.delete(modal);
}

/** Closes every dialog of this plugin that is still open (called when the plugin unloads). */
export function closeTrackedModals(): void {
  for (const modal of [...openModals]) modal.close();
  openModals.clear();
}
