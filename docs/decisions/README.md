# Architecture Decision Records (ADRs)

This folder captures significant technical and product decisions made during the project, including stack choices in [TRD.md](../TRD.md) and post-release changes in **Stage 7**.

## When to write an ADR

Write an ADR whenever you make a decision that is:

- Hard or expensive to reverse (e.g. database, auth provider, hosting platform, API protocol).
- A meaningful trade-off between two or more viable options.
- Non-obvious to a future contributor or agent reading the codebase.

## Numbering and naming

- Files are numbered sequentially with 4 digits and a `kebab-case` title:
  `0001-choose-database.md`, `0002-session-auth.md`, etc.
- Copy [0000-template.md](0000-template.md) to create a new record.
- Never delete or overwrite an accepted ADR; if a decision changes, add a new ADR that supersedes it.
