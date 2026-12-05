# ADR-0006: Release through GitHub Actions with build provenance attestation

- **Date:** 2026-12-05
- **Status:** Accepted

## Context

The Obsidian plugin directory's automated review of 0.1.2 reported a recommendation: missing GitHub artifact attestations for the release assets `main.js` and `styles.css`. Releases 0.1.0 to 0.1.2 were built on the owner's machine and uploaded with `gh release create`, so nothing ties the published files to the source commit. An attestation made by a workflow run does: users can check with `gh attestation verify` that an asset was built from this repository at the tagged commit.

## Decision

A release is made by pushing the tag. The workflow `.github/workflows/release.yml` runs on tags that match `X.Y.Z` (no `v` prefix, as the directory requires the tag to equal `version` in `manifest.json`). It runs lint, tests and build, fails if the tag differs from the versions in `manifest.json` and `package.json` or `versions.json` lacks the tag or maps it to a value other than `minAppVersion`, or if `CHANGELOG.md` has no matching section, then attests `main.js`, `manifest.json` and `styles.css` with `actions/attest-build-provenance` (pinned to the major tag `v4`) and publishes the GitHub release with `gh release create`, using the `CHANGELOG.md` section as notes. The job needs `contents: write`, `id-token: write` and `attestations: write`. The manual steps that remain are listed in [RELEASE.md](../RELEASE.md).

## Alternatives considered

1. **Keep manual releases and attest from a separate workflow:** the release stays under the owner's hands. Rejected: the attested files would not be the uploaded files unless a second step rebuilt and compared them, and two processes can drift apart.
2. **Build on the workflow but publish by hand:** the attestation exists, the release still needs a manual upload. Rejected: the manual upload re-opens the gap between the attested and the published files, and adds a step that can be forgotten.
3. **Pin the attestation action to a commit SHA:** stronger supply-chain protection. Not chosen for now: the repository's other workflows use major tags, and the action is maintained by GitHub. Revisit if the policy changes.

## Consequences

- **Positive:** every release asset is built from a clean checkout of the tag, has verifiable provenance, and the release notes come from `CHANGELOG.md`; the review recommendation is cleared.
- **Negative / Trade-offs:** a release depends on GitHub Actions being available and on the checks passing from a clean checkout. A tag pushed on a broken state produces no release; the fix is to delete the tag and push it again (see [RELEASE.md](../RELEASE.md)). Releases 0.1.0 to 0.1.2 have no attestations; the first workflow release is the first with one.
