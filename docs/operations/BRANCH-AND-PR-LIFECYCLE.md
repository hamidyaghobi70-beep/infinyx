# Branch and pull-request inventory — 2026-12-15

## Snapshot

This is a read-only inventory of GitHub metadata captured on 2026-12-15. It is not a deletion or merge plan.

| Measure | Observed |
|---|---:|
| Branch references | 348 |
| Open pull requests | 187 |
| Open issues (excluding PRs) | 11 |
| Branches not used as the head of an open PR | 161 |
| Branches with the `docs/` prefix | 103 |

The 161 branches without an open PR are **unassociated**, not automatically stale. They may contain unique work, migration history, release candidates, or dependencies used by other branches.

### Branch prefixes

| Prefix | Count |
|---|---:|
| `docs/` | 103 |
| `fix/` | 80 |
| `feat/` | 64 |
| `feature/` | 27 |
| `integration/` | 14 |
| `chore/` | 10 |
| `test/` | 7 |
| `security/` | 5 |
| `work/` | 4 |
| Other prefixes | 34 |

### Open pull-request age

| Age at snapshot | Count |
|---|---:|
| Under 7 days | 78 |
| 7–30 days | 88 |
| 30–60 days | 21 |
| Over 60 days | 0 |

### Pull-request target distribution

The open PRs are spread across many target branches rather than one integration target. The largest groups are:

| Base branch | Open PRs |
|---|---:|
| `main` | 24 |
| `integration/infinyx-core-runtime-v1` | 23 |
| `feat/rinovyx-v1-complete-pilot-20261212` | 13 |
| `integration/rinovyx-v1-staging-complete-20261214` | 9 |
| `integration/rinovyx-v1-technical-candidate-20261213` | 9 |
| `feature/rinovyx-private-demo-panel-v0-1` | 6 |

This is a branch-model problem, not a reason to bulk-retarget PRs. Each target may represent a separate dependency chain.

## Branch protection

The repository has one active ruleset in the inspected snapshot. It applies to `~DEFAULT_BRANCH` only and enforces:

- pull requests before updates;
- signed commits;
- linear history;
- protection against branch deletion and non-fast-forward updates.

The same ruleset currently requires **zero approving reviews** and does not specify required CI status checks or required deployment environments. No equivalent active ruleset was observed for the active RINOVYX development branch.

A human-approval requirement is not proposed here. The engineering gap is that required automated checks are not enforced by the ruleset.

## Safe cleanup policy

Do not delete or rename a branch solely because it has no open PR.

Before archiving any branch, record and verify:

1. whether any open PR, release, deployment, workflow, issue, or documented integration depends on it;
2. whether it contains commits absent from the chosen canonical integration branch;
3. whether it contains unique migrations, schema history, security fixes, or release evidence;
4. whether another branch descends from it;
5. whether a recoverable tag or archive reference has been created and verified.

Only after those checks should a branch be classified as archive-ready. Branch deletion is a separate, explicit action and is not authorized by this inventory.

## Recommended sequence

1. Select one canonical RINOVYX integration branch for ongoing feature work without rewriting `main` or existing PR bases.
2. Keep feature PRs targeted to their actual dependency parent; avoid bulk retargeting.
3. Stabilize the exact CI job names and then require those automated checks on the canonical integration branch and release branch.
4. Label open PRs by stream and dependency; close only true duplicates or superseded PRs after their changes are reconciled.
5. Review the 161 unassociated branches in small batches, preserving unique work before archiving.
6. Re-run the inventory after each batch and retain the before/after record.

## Actions taken

- Inventory only; no branches were deleted, renamed, force-pushed, or bulk-retargeted.
- No PRs or issues were closed.
- The active branch ruleset was inspected but not changed because the available GitHub connection does not expose a ruleset-write operation.
