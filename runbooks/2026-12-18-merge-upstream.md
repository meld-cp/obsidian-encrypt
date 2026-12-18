# Merge upstream into fork

## Objective
Merge `upstream/main` into the fork while preserving the fork's Markdown preview/edit mode for partial decryptions and retaining its two original commits in history.

## Initial state
The checkout was clean on `main` at `df3ac8d`. `origin/main` pointed to the fork tip; `upstream/main` was fetched at 3.1.1 (`cb17ad9`), 79 commits ahead and 2 commits behind. No project-specific `AGENTS.md` or prior runbooks were present.

## Actions
- Reviewed upstream development notes, current decrypt modal, tests, and the two fork commits.
- Merge upstream into `main`; resolve any conflicts while preserving upstream behavior and carrying forward the preview/edit feature.
- Validate the resulting tree and build/test state where dependencies permit.

## Verification and final state
To be completed after merge.

## Verification and final state
- Resolved the three metadata/dependency conflicts using upstream's 3.1.1 versions and tooling; resolved the modal conflict by retaining upstream's `readOnly` semantics and adding the fork's preview/edit toggle and Markdown preview.
- Updated the modal test mock for the UI and ran the focused modal suite: 6 tests passed.
- Production build (`pnpm run build`) passed, including TypeScript checking.
- Full suite: 416 passed, 5 failed. Four smoke harness cases require Linux and were run on macOS. One release-check test expected exit status 1 but got 0; not resolved as part of this merge.
- Dependency installation used pnpm with `--lockfile=false`; the tracked npm lockfile was not regenerated.
- Merge commit and final Git state to be recorded after commit.
- Merge commit: `d0bbecf` on `main`. The two original fork commits remain ancestors of the merge. The working tree is clean; `main` is 81 commits ahead of `origin/main` because it includes upstream history and task commits. No push was made because the outgoing history includes pre-existing fork commits.
