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

## Verification and final state
- `npm run build` passed through npm 11.7.0 invoked with pnpm; package/manifest/versions metadata is consistent at 3.1.1 with minimum Obsidian 1.13.0.
- Release ZIP passed `unzip -t`; the release verifier confirmed the archive contains exactly `main.js`, `manifest.json`, and `styles.css`, and the packaged manifest and styles match their source files.
- `npm run release:check` passed metadata, prerequisites, recovery bundles, and typecheck, then stopped at tests because the downloaded Rolldown macOS native module could not be loaded under this machine's signed Node runtime. No release-check artifact report or checksums were produced for a passed run.
- GitHub release [3.1.1](https://github.com/willjasen/obsidian-encrypt/releases/tag/3.1.1) is published as a stable release at commit `4fdddfa`. Verified uploaded assets: `main.js`, `manifest.json`, `styles.css`, and `meld-encrypt-3.1.1.zip`; their GitHub SHA-256 digests match the locally verified files.
- The fork tag `3.1.1` points to `4fdddfa`; the previous upstream tag reference is retained locally as `upstream-3.1.1`.
