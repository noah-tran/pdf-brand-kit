// User-facing text about data from another plugin version (ADR-0009). PURE.

/** Shown when a kit, or a kit package, was made with a newer version of the plugin than this one. */
export const NEWER_KIT_MESSAGE = 'This kit was made with a newer version of the plugin.';

/**
 * The notice at the top of the kit editor for the values of `kit.md` that `parseKit` replaced by defaults.
 * A kit of this plugin's own schema is saved with the defaults, so the notice says so. A read-only kit is
 * never saved (its newer values stay in `kit.md` as written), so it must not invite a save.
 */
export function parseIssueNotice(keys: readonly string[], readOnly: boolean): string {
  const list = keys.join(', ');
  return readOnly
    ? `Some values in kit.md are not valid for this version of the plugin: ${list}. They are kept in kit.md as written; this version cannot save the kit.`
    : `Some values in kit.md were invalid and were replaced by defaults: ${list}. Save to write the corrected values.`;
}

/**
 * The one line of the stamp dialog that names the `brand-*` note properties this version does not use
 * (an override of a newer version, or one with a value of the wrong type), or null when there is none.
 */
export function ignoredPropertiesLine(ignored: readonly string[]): string | null {
  return ignored.length === 0 ? null : `Ignored note properties: ${ignored.join(', ')}.`;
}
