# Publish 3.1.1 fork release

## Objective
Publish the merged 3.1.1 plugin from `willjasen/obsidian-encrypt` as a GitHub release with `main.js` and `manifest.json` attached; include the project's standard ZIP and styles asset when verified.

## Initial state
- Branch `main` at merged fork commit `beb7087`, clean and synchronized with `origin/main`.
- `package.json`, `manifest.json`, and `versions.json` identify version 3.1.1.
- Local tag `3.1.1` points to upstream's release commit, while the fork has no 3.1.1 tag or GitHub release; fork's latest release is 2.4.6.
- Prior build output exists under ignored `dist/meld-encrypt-3.1.1/`; regenerate before publication.
- Release instructions are in `docs/dev-notes.md`.

## Actions
- Validate metadata and build fresh production assets.
- Verify ZIP integrity and exact contents, plus standalone asset correspondence.
- Create and push fork tag `3.1.1` at the merged fork commit.
- Create the GitHub release with the verified assets and verify the published release and asset list.

## Verification and final state
To be completed after publication.
