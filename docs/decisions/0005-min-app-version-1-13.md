# ADR-0005: Minimum Obsidian version 1.13.0

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

The Obsidian plugin directory's automated review of 0.1.2 reported a recommendation: `display` is deprecated since Obsidian 1.13.0, use `getSettingDefinitions` instead. The settings tab of 0.1.1 and 0.1.2 provided both: declarative definitions for 1.13 and later, and `display()` as the fallback for older versions, because `minAppVersion` was 1.8.7. The destructive confirm buttons had a similar split: `setDestructive()` (new in 1.13.0) behind a `requireApiVersion('1.13.0')` check, and the `mod-warning` class for older versions. Keeping the fallbacks means keeping a deprecated API, a second code path for the kits list and a style that no longer matches the app.

## Decision

Raise `minAppVersion` from 1.8.7 to 1.13.0 (owner decision, 2026-12-05). The settings tab is declarative only (`getSettingDefinitions()`, `setControlValue()` and render items) and has no `display()` method; `PluginSettingTab.display()` is not abstract in the Obsidian typings, so nothing needs to implement it. Destructive buttons call `setDestructive().setCta()` directly. No other compatibility shim for an API added between 1.8.7 and 1.13.0 existed in `src/`.

The version number and `versions.json` are not changed by this decision. The next release sets the plugin version and adds its `versions.json` entry, mapped to `1.13.0`.

## Alternatives considered

1. **Keep `minAppVersion` 1.8.7 with the fallbacks:** supports Obsidian before 1.13. Rejected: the review flags the deprecated `display()`, and the fallback path is code that only older installs run and nobody here tests.
2. **Raise `minAppVersion` to 1.13.0 but keep `display()` as a safety net:** smallest change. Rejected: Obsidian never calls it when `getSettingDefinitions()` returns items, so it would be dead code that still triggers the review finding.

## Consequences

- **Positive:** one settings code path, no deprecated API, no runtime version checks, and the review recommendation is cleared.
- **Negative / Trade-offs:** users on Obsidian before 1.13.0 cannot install or update to the first release that sets this minimum. Obsidian reads `versions.json` and offers them the newest release whose `minAppVersion` they satisfy, so they keep the last version that supports them (0.1.2, which requires 1.8.7) and get no later fixes.
