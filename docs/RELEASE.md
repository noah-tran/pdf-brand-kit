Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04
Last updated: 2026-12-05

# Release Runbook — PDF Brand Kit

## 1. Purpose

This document defines the **release, submission, smoke test, and rollback** procedure for **Stage 6**. It is completed after [TESTING-GUIDE.md](TESTING-GUIDE.md) is `Approved` and all tests pass. PDF Brand Kit is an Obsidian community plugin, so a release is a GitHub release with three assets, followed by a submission to the Obsidian plugin directory. There is no server to deploy.

## 2. Procedure

### 2.1 Pre-release checklist

- [ ] All tasks for the target milestone in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) are complete.
- [ ] All checks in [TESTING-GUIDE.md](TESTING-GUIDE.md) pass on the release branch.
- [x] Target version decided per SemVer (`MAJOR.MINOR.PATCH`). The first release is `0.1.0`.
- [x] `npm run typecheck`, `npm test`, `npm run build` and `npx -y markdownlint-cli2 "**/*.md"` pass.
- [ ] Run `npm run lint` with the latest `eslint-plugin-obsidianmd`: install the tooling once with `npm run lint:install`, update the rules with `npm install --prefix tools/lint eslint-plugin-obsidianmd@latest`, then run `npm run lint` and fix every error. The directory's automated review runs the latest rules on every new version, and a version that fails is hidden from search within 24 hours.
- [x] `LICENSE` is the GNU GPL version 3 text, and `package.json` (`license`), the README license section and the `main.js` banner all state GPL version 3 or later (decision D7 in [PRD.md](PRD.md), [ADR-0004](decisions/0004-license-gpl-3-or-later.md)). `THIRD-PARTY-NOTICES.md` lists every bundled MIT dependency (the bundled tslib helpers are 0BSD, which needs no notice; compare with the dependency table in TRD.md).

### 2.2 Version bump & changelog

1. Edit the version by hand in all three files so they match:
   - `manifest.json`: `version` (and `minAppVersion` if it changed).
   - `package.json`: `version`.
   - `versions.json`: add `"<version>": "<minAppVersion>"`.
2. Move entries from `## [Unreleased]` in [CHANGELOG.md](../CHANGELOG.md) into `## [<version>] - <release date>`.
3. Commit the release prep: `chore(release): prepare <version>`.
4. Run `npm run build`. It runs the type check, writes `main.js` and runs the no-network check.

### 2.3 Tag & publish the GitHub release

The tag must be **exactly the version, with no `v` prefix** (for example `0.1.0`). The Obsidian plugin directory requires the release tag to equal `version` in `manifest.json`. This is the one exception to the `vX.Y.Z` rule that other projects use (see [CONVENTIONS.md](CONVENTIONS.md#3-versioning--tags)).

1. Push the branch: `git push origin main`.
2. Create the release with the three assets that `npm run build` produced, `main.js`, `manifest.json` and `styles.css`. `gh` creates the tag from the default branch if it does not exist:

   ```bash
   gh release create 0.1.0 main.js manifest.json styles.css --title "0.1.0" --notes-file <notes>
   ```

   `<notes>` is a file with the release's section of `CHANGELOG.md`.
3. Open the release page and check that the tag is `0.1.0` and that the three files are attached.

### 2.4 Submit to the Obsidian directory (first release only)

Submission is a web form. Later versions need no submission: Obsidian reads new releases from the repository.

1. Go to community.obsidian.md and sign in with an Obsidian account.
2. Connect your GitHub account.
3. Open **Plugins**, then **New plugin**.
4. Enter the repository URL and the owner.
5. Agree to the Developer policies.
6. Press **Submit**. An automated review follows; fix anything it reports, publish a new release and ask for a re-check.

### 2.5 Smoke test

- **Target:** a clean test vault with only the three release files installed.
- **Checks:**
  - [ ] Download `main.js`, `manifest.json` and `styles.css` from the GitHub release into `<vault>/.obsidian/plugins/pdf-brand-kit/`, reload Obsidian and enable **PDF Brand Kit**.
  - [ ] Create a kit, then stamp one PDF with **Stamp with brand kit…**; the stamped copy opens and shows the header, footer and page numbers.
  - [ ] The original PDF is unchanged and the developer console shows no errors.

### 2.6 Rollback procedure

A published release cannot be un-shipped: users who already updated keep that version.

1. Before submission: delete the release and its tag (`gh release delete 0.1.0 --cleanup-tag`), fix the problem and publish again.
2. After submission or after users installed it: fix the problem and publish a new patch release (for example `0.1.1`) following sections 2.2 and 2.3.
3. Verify the new release with the smoke test in section 2.5.

### 2.7 Post-release

- [ ] Record any release issues or surprises in [LESSONS.md](LESSONS.md).
- [ ] Record any architectural changes in [decisions/](decisions/README.md).

## 3. Done when

- [ ] Pre-release checklist is complete.
- [x] `CHANGELOG.md` updated and the version tag (no `v` prefix) pushed.
- [ ] The GitHub release has `main.js`, `manifest.json` and `styles.css`, and the smoke test passes.
- [ ] The plugin is submitted to the Obsidian directory (first release).
- [ ] Post-release lessons/decisions recorded if applicable.
- [x] Header `Status` is set to `Approved` with approver name and date.
