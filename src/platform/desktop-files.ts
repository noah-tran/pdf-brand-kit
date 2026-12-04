import { Platform } from 'obsidian';

export interface DiskFile {
  name: string;
  bytes: Uint8Array;
}

/**
 * Opens the system file picker (desktop only) and returns the chosen file's
 * name and bytes. Resolves to null when the user cancels or on mobile.
 * Uses a hidden file input; no Node or Electron API.
 */
export function pickFileFromDisk(accept: string): Promise<DiskFile | null> {
  if (!Platform.isDesktopApp) return Promise.resolve(null);
  return new Promise((resolve) => {
    const input = activeDocument.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.addClass('pdf-brand-kit-hidden');
    let done = false;
    const finish = (value: DiskFile | null) => {
      if (done) return;
      done = true;
      input.remove();
      resolve(value);
    };
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (!file) {
        finish(null);
        return;
      }
      file
        .arrayBuffer()
        .then((buf) => finish({ name: file.name, bytes: new Uint8Array(buf) }))
        .catch(() => finish(null));
    });
    input.addEventListener('cancel', () => finish(null));
    activeDocument.body.appendChild(input);
    input.click();
  });
}
