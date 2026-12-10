Status: Approved
Owner: Project owner
Approved by / date: Project owner, 2026-12-04; Project owner, 2026-12-08 (0.3.0 items); Project owner, 2026-12-10 (0.3.0 waiver)
Last updated: 2026-12-10
Change log: 2026-12-07 added a pre-release checklist item for the release corpus, the golden output and the skew script (ADR-0009), naming the generator command `npm run gen:compat -- <rev> --version <x.y.z>`, approved by the owner on 2026-12-07. 2026-12-08 added the phone and tablet items to §2.1, §2.5 and §2.6 (ADR-0011), approved by the owner on 2026-12-08. 2026-12-10 noted on the 0.3.0 item of §2.1 that the owner waived it for 0.3.0 itself (ADR-0011); approved by the owner on 2026-12-10.

# Release Runbook — PDF Brand Kit

## 1. Purpose

This document defines the **release, submission, smoke test, and rollback** procedure for **Stage 6**. It is completed after [TESTING-GUIDE.md](TESTING-GUIDE.md) is `Approved` and all tests pass. PDF Brand Kit is an Obsidian community plugin, so a release is a GitHub release with three assets, followed by a submission to the Obsidian plugin directory. There is no server to deploy. Pushing the version tag starts a GitHub Actions workflow that builds the plugin, attests the three assets and publishes the release ([ADR-0006](decisions/0006-release-via-github-actions.md)).

## 2. Procedure

### 2.1 Pre-release checklist

- [ ] All tasks for the target milestone in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) are complete.
- [ ] All checks in [TESTING-GUIDE.md](TESTING-GUIDE.md) pass on the release branch.
- [x] Target version decided per SemVer (`MAJOR.MINOR.PATCH`). The first release is `0.1.0`.
- [x] `npm run typecheck`, `npm test`, `npm run build` and `npx -y markdownlint-cli2 "**/*.md"` pass.
- [ ] From 0.2.1, for data compatibility ([ADR-0009](decisions/0009-data-compatibility-across-plugin-versions.md) §4): add the release's corpus (`test/fixtures/compat/<version>/`, with its golden output `golden.json`) with `npm run gen:compat -- <rev> --version <x.y.z>` (`<rev>` is the release commit, or the tag once it exists; the folder is written by the code of `<rev>` and then never edited), then run `npm run check:skew` (`scripts/check-skew.mjs`), which checks every earlier tag. At 0.9.0, freeze the formats.
- [ ] From 0.3.0, for phones and tablets ([ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)): the device checks and the skew checks of [TESTING-GUIDE §4](TESTING-GUIDE.md#4-release-030-additions-phones-and-tablets) pass with the release candidate, after at least 7 days of use on the test devices. For 0.3.0 itself, no `{P` placeholder is left in `docs/*.md` or the README, and the limits in `src/core/mobile-limits.ts` match TRD §6.2. **For 0.3.0 the owner waived this item on 2026-12-10 ([ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)): the checks, the 7-day run and the measured limits move to after the release.**
- [ ] Run `npm run lint` with the latest `eslint-plugin-obsidianmd`: install the tooling once with `npm run lint:install`, update the rules with `npm install --prefix tools/lint eslint-plugin-obsidianmd@latest`, then run `npm run lint` and fix every error. The directory's automated review runs the latest rules on every new version, and a version that fails is hidden from search within 24 hours.
- [x] `LICENSE` is the GNU GPL version 3 text, and `package.json` (`license`), the README license section and the `main.js` banner all state GPL version 3 or later (decision D7 in [PRD.md](PRD.md), [ADR-0004](decisions/0004-license-gpl-3-or-later.md)). `THIRD-PARTY-NOTICES.md` lists every bundled MIT dependency (the bundled tslib helpers are 0BSD, which needs no notice; compare with the dependency table in TRD.md).

### 2.2 Version bump & changelog

1. Edit the version by hand in all three files so they match (the release workflow fails if they differ from the tag):
   - `manifest.json`: `version` (and `minAppVersion` if it changed; it is `1.13.0`, see [ADR-0005](decisions/0005-min-app-version-1-13.md)).
   - `package.json`: `version`.
   - `versions.json`: add `"<version>": "<minAppVersion>"`.
2. Move entries from `## [Unreleased]` in [CHANGELOG.md](../CHANGELOG.md) into `## [<version>] - <release date>`.
3. Commit the release prep: `chore(release): prepare <version>`.
4. Run `npm run build` locally. It runs the type check, writes `main.js` and runs the no-network check. The release workflow runs it again from a clean checkout.

### 2.3 Tag & publish the GitHub release

The tag must be **exactly the version, with no `v` prefix** (for example `0.2.0`). The Obsidian plugin directory requires the release tag to equal `version` in `manifest.json`. This is the one exception to the `vX.Y.Z` rule that other projects use (see [CONVENTIONS.md](CONVENTIONS.md#3-versioning--tags)).

The release is made by pushing the tag; do not create it by hand with `gh release create`. The workflow `.github/workflows/release.yml` runs on every tag that matches `X.Y.Z`:

1. It installs the dependencies and runs `npm run lint`, `npm test` and `npm run build`.
2. It fails if the tag, the `version` in `manifest.json` and the `version` in `package.json` differ, if `versions.json` has no entry for the tag or maps it to a value other than `minAppVersion` in `manifest.json`, or if `CHANGELOG.md` has no non-empty `## [X.Y.Z]` section.
3. It creates a build provenance attestation for `main.js`, `manifest.json` and `styles.css` (`actions/attest-build-provenance`). The Obsidian directory's automated review expects these attestations.
4. It publishes the GitHub release named exactly the tag, with those three files as assets and the `CHANGELOG.md` section as the release notes.

Manual steps:

1. Finish the version bump, `versions.json` and `CHANGELOG.md` as in section 2.2, and get the commit onto `main`: `git push origin main`.
2. Create and push the tag: `git tag 0.2.0` then `git push origin 0.2.0`.
3. Watch the **Release** run on the repository's Actions tab until it is green. If it fails before the release exists, fix the cause, delete the tag (`git push origin :refs/tags/0.2.0` and `git tag -d 0.2.0`) and push it again on the fixed commit.
4. Open the release page and check that the tag is `0.2.0` and that the three files are attached.
5. Verify the attestation of a downloaded asset:

   ```bash
   gh attestation verify main.js -R noah-tran/pdf-brand-kit
   ```

6. Open the Obsidian dashboard and press **Check for new releases**, so the directory picks up the version and runs its automated review.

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
  - [ ] From 0.3.0: on one phone, update the plugin (from Community plugins, or let the synced plugin folder update), then stamp one vault PDF; the stamped copy opens.

### 2.6 Rollback procedure

A published release cannot be un-shipped: users who already updated keep that version.

1. Before submission: delete the release and its tag (`gh release delete 0.1.0 --cleanup-tag`), fix the problem and push the tag again so the workflow publishes it.
2. After submission or after users installed it: fix the problem and publish a new patch release (for example `0.1.1`) following sections 2.2 and 2.3 (pushing the tag publishes it).
3. A problem that only phones and tablets have ([ADR-0011](decisions/0011-mobile-support-from-0-3-0.md)): publish a patch release with the fix. When no fix is ready, publish one with `MOBILE_STAMPING_ENABLED` set to `false` in `src/obsidian/mobile.ts`; stamping on phones and tablets then stops with a message. Do not set `isDesktopOnly` back to `true` unless the plugin cannot load on mobile at all: phones would then stop loading it, or keep the faulty version, without telling the user.
4. Verify the new release with the smoke test in section 2.5.

### 2.7 Post-release

- [ ] Record any release issues or surprises in [LESSONS.md](LESSONS.md).
- [ ] Record any architectural changes in [decisions/](decisions/README.md).

## 3. Done when

- [ ] Pre-release checklist is complete.
- [x] `CHANGELOG.md` updated and the version tag (no `v` prefix) pushed.
- [ ] The release workflow is green and `gh attestation verify main.js -R noah-tran/pdf-brand-kit` succeeds.
- [ ] The GitHub release has `main.js`, `manifest.json` and `styles.css`, and the smoke test passes.
- [ ] The plugin is submitted to the Obsidian directory (first release).
- [ ] Post-release lessons/decisions recorded if applicable.
- [x] Header `Status` is set to `Approved` with approver name and date.
