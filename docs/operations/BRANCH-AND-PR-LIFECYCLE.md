# Branch and pull-request inventory — 2026-12-15

## Snapshot

This is a read-only inventory of GitHub metadata captured on 2026-12-15 at 14:08 UTC. It is not a deletion or merge plan.

| Measure | Observed |
|---|---:|
| Branch references | 352 |
| Open pull requests | 191 |
| Branches not used as the head of an open PR | 161 |
| Branches used as neither head nor base of an open PR | 149 |
| Exact duplicate branch-tip groups | 9 groups (18 refs) |
| Branches with the `docs/` prefix | 103 |

The 161 branches without an open PR as their head are **unassociated**, not automatically stale. Of these, 12 are still used as a base by at least one open PR. The remaining 149 are neither an open PR head nor base, but may still be referenced by workflows, releases, issues, deployment configuration, or descendant branches. They may contain unique work, migration history, or release evidence.

### Branch prefixes

| Prefix | Count |
|---|---:|
| `docs/` | 103 |
| `fix/` | 80 |
| `feat/` | 67 |
| `feature/` | 27 |
| `integration/` | 14 |
| `remediation/` | 12 |
| `chore/` | 11 |
| `test/` | 7 |
| `security/` | 5 |
| `work/` | 4 |
| `audit/` | 3 |
| `build/` | 3 |
| `release/` | 2 |
| Single-branch prefixes | 13 |
| No prefix | 1 |

### Open pull-request age

| Age at snapshot | Count |
|---|---:|
| Under 7 days | 85 |
| 7–30 days | 94 |
| 30–60 days | 12 |
| Over 60 days | 0 |

### Pull-request activity and dependency topology

| Measure | Observed |
|---|---:|
| Draft PRs | 171 |
| Ready-for-review PRs | 20 |
| PRs not updated for more than 14 days | 89 |
| PRs not updated for more than 30 days | 12 |
| PRs whose base branch is another open PR's head branch | 141 |
| Open PR head branches used as the base of another open PR | 66 |

A large portion of the open PR set is deliberately or accidentally stacked. The 141 dependent PRs and 66 upstream PRs demonstrate why inactivity alone is not a safe closure criterion. In particular, the historical Stage 4/Core Engine PRs include multi-level base/head chains. Review these as dependency graphs and reconcile source changes before closing or retargeting any item.

### Pull-request target distribution

The open PRs are spread across many target branches rather than one integration target. The largest groups are:

| Base branch | Open PRs |
|---|---:|
| `main` | 24 |
| `integration/infinyx-core-runtime-v1` | 23 |
| `feat/rinovyx-v1-complete-pilot-20261212` | 13 |
| `integration/rinovyx-v1-staging-complete-20261214` | 11 |
| `integration/rinovyx-v1-technical-candidate-20261213` | 9 |
| `feature/rinovyx-private-demo-panel-v0-1` | 6 |

This is a branch-model problem, not a reason to bulk-retarget PRs. Each target may represent a separate dependency chain.

## Branch protection

The active ruleset `26853226` is named `هانیه پروانه` and applies only to `~DEFAULT_BRANCH` (currently `main`). The ruleset is active and includes:

- pull requests before updates;
- signed commits;
- linear history;
- protection against branch deletion, creation, and non-fast-forward updates;
- a required-deployments rule with an empty environment list (therefore no named deployment gate);
- **zero required approving reviews**;
- no required CI status-check contexts.

Nine bypass actors are configured with `always` bypass mode, including repository roles, integrations, and a deploy key. This substantially weakens the practical enforcement of the ruleset and must be reviewed by a repository administrator.

No equivalent active ruleset was observed for the active RINOVYX development branch. The current ruleset therefore does not enforce required CI or review gates on the staging integration branch.

### Candidate required CI contexts

The current workflow files and exact successful job names observed on PR validation runs identify the following candidate contexts for a future ruleset. A repository administrator must confirm the exact context strings GitHub exposes before enabling them; do not copy this list blindly into a ruleset.

- `verify (ubuntu-latest, 22)`
- `verify (ubuntu-latest, 24)`
- `verify (macos-latest, 22)`
- `verify (macos-latest, 24)`
- `verify (windows-latest, 22)`
- `verify (windows-latest, 24)`
- `PostgreSQL RLS Integration`
- `PostgreSQL Historical Migration Upgrade`
- `Dependency Security Audit`
- `Keycloak OIDC and PostgreSQL BFF Interoperability`
- `RINOVYX RTL Browser E2E`

These contexts are candidates for the canonical RINOVYX integration/release policy. The marketing-agent quality workflow is specialized and should be required only on the relevant marketing stream, not indiscriminately on every repository PR.

## Duplicate branch tips

Nine groups of branch refs currently point to identical commit SHAs (18 refs total). This is evidence of duplicate pointers, not by itself authorization to delete either name.

| Shared commit | Branch refs |
|---|---|
| `7a8ababf933a8014040ecc8e49caa6d6223cee66` | `chore/rinovyx-package-identity-v1-20261213`, `remediation/rinovyx-package-identity-v1-20261213` |
| `5afdd9dceb57f44e1517146921fdba203f4cf9db` | `docs/charter-consolidated-human-review`, `docs/infinyx-engineering-execution-charter-2026-11-16` |
| `e878e14859a68d24318882d2ecc8a06d604d5fe5` | `docs/consolidate-human-review-gates`, `docs/global-quality-roadmap` |
| `7e037497891902f59e5b38797e3ccce2d53b79b3` | `docs/rinovyx-v1-engineering-readme-20261213`, `remediation/rinovyx-v1-engineering-readme-20261213` |
| `5efd0308b5e43e68ce212e34fc3c12b98a8372eb` | `feat/infinyx-public-site-shell`, `feat/site-accessibility-seo-hardening` |
| `4bdc889671ea50de7f52c44bdd6e1557e67e37e3` | `feature/rinovyx-v0.1-product-completion`, `integration/rinovyx-v0.1-product-unification-20261211` |
| `54eb8d8b2c027da26eb3246b2aa7e634e8a0f250` | `fix/rinovyx-browser-e2e-v1-triggers-20261213`, `remediation/rinovyx-browser-e2e-v1-triggers-20261213` |
| `a7b3bd3ae47eafbcb59860211ad06515090e1f00` | `infra/qwen3-runpod-serverless-20261214`, `main` |
| `32e7792223809f5e4607412ccdc116c0dcbe3420` | `remediation/rinovyx-repo-governance-final-20261213`, `remediation/rinovyx-repo-governance-validate-20261213` |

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
