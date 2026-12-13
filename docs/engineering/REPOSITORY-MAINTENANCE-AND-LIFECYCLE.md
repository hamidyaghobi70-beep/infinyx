# RINOVYX Repository Maintenance and Branch Lifecycle

**Status:** Maintainer operating standard — proposed for review  
**Snapshot date:** 2026-12-13  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Active V1 implementation line:** `feat/rinovyx-v1-complete-pilot-20261212`  
**Observed V1 base SHA for this document:** `0788cd2839c76b714aacf04c12aa6af0c1d2f48f`

This document defines a safe, repeatable way to make the repository reviewable without destroying useful history or confusing independent work streams. It is a maintenance policy and inventory starting point, not authorization to merge, close, delete, rebase, deploy, or alter production resources.

## 1. Repository truth and branch roles

The GitHub repository slug remains `infinyx` for continuity. The current product identity is RINOVYX. The default branch is `main`, but the active V1 implementation is currently developed on the named feature branch above and is integrated through PR #212. A green check on one branch or pull request is not evidence for another branch.

Use these roles:

| Role | Current reference | Rule |
|---|---|---|
| Default repository branch | `main` | Repository default; not assumed to be the current V1 release candidate |
| Active V1 implementation | `feat/rinovyx-v1-complete-pilot-20261212` | Current V1 source line; changes require exact-head checks |
| V1 integration candidate | PR #212 | Draft integration boundary; not a release approval |
| V1 engineering audit | PR #217 | Evidence and findings; refresh against current source before acting |
| V1 focused remediations | PRs #221–#226 | Separate proposals; validate each exact head and reconcile dependencies before integration |
| Earlier private-demo line | `feature/rinovyx-private-demo-panel-v0-1` | Historical/ancestor product line; do not treat as current V1 |
| Core Engine security line | PR #143 / `feature/security-foundation-v1-integrated` | Separate core/security work stream; not interchangeable with the V1 product branch |

The references above are a point-in-time map. Before acting, fetch current branch heads and PR metadata again.

## 2. Branch classification

Every branch must receive exactly one lifecycle classification:

- **active** — receives planned work and has a named current PR or release purpose;
- **dependency** — required as a base or prerequisite by an active PR;
- **review** — isolated work awaiting review or integration;
- **historical** — retained for provenance, rollback investigation, or completed work;
- **superseded-candidate** — appears replaced, but needs diff and dependency comparison;
- **owner-confirmation-required** — purpose or ownership is unclear.

A branch name, age, lack of recent commits, or open PR status alone is never enough to classify a branch as disposable. Branch ancestry, unique commits, open PR references, CI evidence, tags/releases, and links from other branches must be checked first.

## 3. Pull-request lifecycle

Each open PR must be tracked with:

1. number, title, head branch and exact head SHA;
2. base branch and exact base SHA;
3. draft/ready state and mergeability;
4. changed-file scope and unique commits;
5. required CI and browser E2E results for that exact head;
6. dependencies, conflicts, and whether another PR supersedes it;
7. implementation status: proposed, validated, integrated, rejected, or parked;
8. explicit owner decision where closing or replacing would discard work.

Do not use a generic green badge as a substitute for exact-SHA validation. Do not convert a PR to ready merely because its checks pass. A PR can be technically green and still require product, security, legal, or founder review.

## 4. Safe cleanup sequence

Cleanup must proceed in this order:

1. Refresh the full branch and PR inventories, including all pagination pages.
2. Build a branch-to-PR dependency graph and identify branches that are bases for other open PRs.
3. Compare candidate duplicate branches by merge-base, unique commits, and tree/file differences.
4. Reconcile each candidate with the canonical active line without force-pushing shared work.
5. Require the relevant tests on the exact resulting head.
6. Mark clearly completed work as integrated only after confirming the merge commit and target branch.
7. Propose closures/deletions in a separate owner-decision list; do not perform them automatically.
8. Delete a branch only after its PR is merged or explicitly closed, it is not a dependency, its unique commits are preserved elsewhere or intentionally abandoned, and the repository owner approves.

Never bulk-delete branches, bulk-close draft PRs, rewrite shared history, or retarget a PR merely to reduce visible counts.

## 5. Review and integration gates

Before any PR is considered integration-ready:

- the base branch is the intended active line;
- the branch is current with its intended base or has an explicitly documented divergence;
- changed files match the PR's stated scope;
- package manifest and lockfile remain consistent when either changes;
- typecheck, build, unit/API tests, migration validation and security tests pass;
- PostgreSQL integration and historical migration upgrade pass where database behavior changes;
- browser E2E passes for user-visible flows and responsive layouts;
- secrets, live provider credentials, production database changes and external side effects are absent from ordinary CI;
- limitations and unimplemented capabilities are stated plainly.

A successful CI run does not authorize a merge, release, deployment, migration, financial action, or public activation.

## 6. Documentation and evidence quality

- Keep one root README that explains the current product and points to the documentation index.
- Keep domain documentation under `docs/` with clear ownership/status and links to implementation and tests.
- Record decisions with date, scope, rationale, alternatives, consequences, and superseding decision.
- Distinguish implemented, tested, configured, deployed, and operational states. These are different claims.
- Pin audit conclusions to exact source SHAs and label later observations as deltas.
- Do not add a license, security contact, CODEOWNERS owner, provider credential, or operational promise without verified authority.

## 7. Immediate maintenance queue

| Priority | Work | Acceptance evidence |
|---|---|---|
| P1 | Reconcile the active V1 integration path and focused remediation PRs | Explicit dependency map; exact-head CI; independent review |
| P1 | Resolve the old main-targeted brand migration path separately | Current-main comparison; Cloudflare failure disposition; no accidental cross-line merge |
| P2 | Complete governance files in PR #226 | CONTRIBUTING, SECURITY and PR template reviewed; legal license decision remains owner-only |
| P2 | Establish the authoritative documentation register | Each canonical doc has status, scope, owner/approver and implementation link |
| P2 | Introduce branch/PR lifecycle inventory | All pages collected; dependencies and unique commits classified |
| P2 | Define branch protection for supported long-lived lines | Required checks and review policy agreed; no blanket rule on historical branches |
| P3 | Establish lint and coverage baselines | Baseline measured first; thresholds justified and enforced in CI |

## 8. Explicit non-actions

This maintenance standard does not authorize:
- merging any PR, including PRs #212 and #221–#226;
- closing or deleting any branch or PR;
- force-pushing or rewriting shared history;
- applying migrations to a persistent or production database;
- changing Render, Cloudflare, banking, payment, Meta, or other external services;
- publishing marketing messages or activating real financial/customer flows.

The goal is a repository that an independent engineering team can understand, verify, and maintain: one visible active line, traceable decisions, exact-head evidence, and preserved history.
