# Conventions — Brand Kit

Project-wide naming, commit, versioning, and cross-platform standards.

## 1. Naming

| Target | Convention | Example |
|---|---|---|
| Repository & project slug | `kebab-case` | `pdf-brand-kit` |
| Docs & generic files | `kebab-case` (or `UPPER-CASE.md` for top-level docs) | `kit-schema.ts`, `PRD.md` |
| UI components / classes | `PascalCase` | `KitEditorModal` |
| Variables & functions | `camelCase` (or `snake_case` if stack idiomatic, documented in `TRD.md`) | `packKit` |
| Git branches | `type/short-slug` | `feat/kit-export`, `fix/logo-validation` |

### Allowed branch types

`feat`, `fix`, `docs`, `chore`, `refactor`, `test`, `ci`, `perf`, `build`

## 2. Commits

Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/):

```text
<type>[optional scope]: <short imperative description>
```

Allowed types:

- `feat`: A new feature
- `fix`: A bug fix
- `docs`: Documentation only changes
- `style`: Formatting, whitespace, missing semicolons (no logic change)
- `refactor`: Code change that neither fixes a bug nor adds a feature
- `perf`: Performance improvement
- `test`: Adding or updating tests
- `build`: Build system or dependency changes
- `ci`: CI configuration and scripts
- `chore`: Maintenance tasks that do not modify app or test code

## 3. Versioning & Tags

- Follow [Semantic Versioning (SemVer)](https://semver.org/): `MAJOR.MINOR.PATCH` (`X.Y.Z`).
- Git release tags use a leading `v`: `vX.Y.Z` (e.g. `v1.0.0`). **Exception, this project:** the tag is exactly the version with no `v` (e.g. `0.1.0`), because the Obsidian plugin directory requires the release tag to equal `version` in `manifest.json`. See [RELEASE.md](RELEASE.md).
- Update [CHANGELOG.md](../CHANGELOG.md) under `[Unreleased]` for every task; move entries into `[X.Y.Z] - YYYY-MM-DD` during release.

## 4. Line endings & cross-platform notes (Windows + macOS)

- **Line endings:** `.gitattributes` normalizes all text files to `LF` (`\n`), except PowerShell scripts (`*.ps1`) which use `CRLF` (`\r\n`).
- **EditorConfig:** `.editorconfig` enforces UTF-8, `LF` (CRLF for `.ps1`), final newline, and 2-space indentation.
- **Paths & scripts:**
  - Never hardcode OS-specific path separators (`\` or `/`) in application code.
  - Any helper script must run on both macOS/Linux and Windows (prefer a Node `.mjs` script, like `scripts/check-no-network.mjs`).
  - On Windows, set `git config core.autocrlf false` so `.gitattributes` controls line endings predictably.
