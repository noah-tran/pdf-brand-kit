# ADR-0003: Desktop-only first release

- **Date:** 2026-12-04
- **Status:** Superseded by [ADR-0011](0011-mobile-support-from-0-3-0.md) (from 0.3.0)

## Context

Decision D10 asked whether v0.1.0 should set `isDesktopOnly` to `false` (stamping vault PDFs on mobile) or `true`. The plugin core has no Node API and the code already guards desktop-only features (file pickers outside the vault) with `Platform.isDesktopApp`, so mobile should work in principle. It has not been tested on a phone or tablet: large PDFs may exhaust memory, and Obsidian's `loadPdfJs()` and the Modal UI behave differently on mobile. A release that claims mobile support without a device test risks bad reviews and support load, and `isDesktopOnly` can be changed to `false` in a later release but a mobile-first promise is harder to take back.

## Decision

Version 0.1.0 ships with `isDesktopOnly: true` (owner decision, 2026-12-04). Mobile support comes in a later release after testing on real iOS and Android devices. The code keeps its `Platform` guards and the 50 MB mobile warning; none of it is removed. Mobile items in the PRD acceptance criteria and the testing guide are marked as deferred until mobile support.

## Alternatives considered

1. **`isDesktopOnly: false` from the first release:** wider reach and a simpler manifest. Rejected for v0.1.0: no device testing has been done, so the claim would be unverified.
2. **Remove the mobile-safe code paths:** less code. Rejected: the guards cost little and keep a later mobile release cheap.

## Consequences

- **Positive:** the release only claims what has been tested; no mobile support burden at launch.
- **Negative / Trade-offs:** mobile users cannot install the plugin until a later release; PRD criterion 11 and the testing guide's mobile checklist stay open until then.
