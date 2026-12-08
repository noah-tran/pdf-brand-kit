import { Platform } from 'obsidian';

/**
 * The pause switch for phones and tablets (task 12.6, F32, TRD §6.9). It is `true` in 0.3.0. If a problem is found
 * only on devices, a patch release sets it to `false`: every stamp entry then shows the paused notice on a phone or
 * tablet and reads nothing, while a computer is not affected (RELEASE.md §2.6).
 */
export const MOBILE_STAMPING_ENABLED = true;

/** The notice of a version that pauses stamping on phones and tablets (APP-FLOW §2.7). */
export const STAMPING_PAUSED_MESSAGE =
  'Stamping on phones and tablets is paused in this version of PDF Brand Kit. Stamp on a computer. Your kits are not affected.';

/** True only on a phone or tablet with the switch off. The parameters are for tests; the defaults are the real values. */
export function stampingPaused(isMobileApp = Platform.isMobileApp, enabled = MOBILE_STAMPING_ENABLED): boolean {
  return isMobileApp && !enabled;
}
