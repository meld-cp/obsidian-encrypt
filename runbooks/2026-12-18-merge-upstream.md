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
