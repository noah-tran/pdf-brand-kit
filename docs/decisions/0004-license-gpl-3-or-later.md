# ADR-0004: License GPL-3.0-or-later

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

Decision D7 asked which license the plugin uses. MIT was drafted in `LICENSE` as a placeholder. The plugin bundles MIT-licensed libraries (see `THIRD-PARTY-NOTICES.md`) and is written by a single author.

## Decision

PDF Brand Kit is licensed under GPL-3.0-or-later (owner decision, 2026-12-05). `LICENSE` holds the GNU GPL version 3 text, `package.json` sets `license` to `GPL-3.0-or-later`, the README carries the copyright and license notice, and the `main.js` banner names the license. The copyright holder is Noah Tran, 2026.

Reason: modified versions that are distributed stay open, and the license is compatible with the MIT dependencies. While the copyright holder is the sole author, the holder can still relicense later.

## Alternatives considered

1. **MIT:** the most permissive and the original draft. Rejected: distributed modified versions could become closed.
2. **Apache-2.0:** permissive with an explicit patent grant. Rejected for the same reason as MIT.
3. **GPL-3.0-only:** same copyleft but without the "or later" option. Rejected: it gives up the option to move to a later GPL version.

## Consequences

- **Positive:** distributed modified versions must stay open under the same terms; bundled MIT libraries remain compatible.
- **Negative / Trade-offs:** contributions from other people need an explicit agreement before they are merged if relicensing must stay possible. Code copied from other plugins must be GPL-3.0-compatible and recorded in `THIRD-PARTY-NOTICES.md` (AGENTS.md rule 5); none has been copied.
