# RINOVYX Open Pull Request Dependency Register

**Snapshot:** 2026-12-13  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Purpose:** Make the active RINOVYX delivery path understandable without treating every open PR as one merge queue.

This register records relationships visible in GitHub metadata at the snapshot date. It is not a merge plan and does not authorize closing, deleting, retargeting, rebasing, or merging any PR. Refresh head/base SHAs and CI before acting.

## 1. Active V1 delivery line

The current V1 implementation branch observed in the repository is `feat/rinovyx-v1-complete-pilot-20261212`. PR #212 is the main integration proposal from that branch into `integration/rinovyx-v1-pilot-product-and-agent-20261212`. The integration branch itself is PR #201, based on the earlier `feature/rinovyx-private-demo-panel-v0-1` line.

This creates a meaningful ancestry chain, not three interchangeable targets:

```text
feature/rinovyx-private-demo-panel-v0-1
  └─ PR #201 → integration/rinovyx-v1-pilot-product-and-agent-20261212
       └─ PR #212 ← feat/rinovyx-v1-complete-pilot-20261212
```

Do not retarget #212 to `main` as a cleanup shortcut. The intended integration boundary and the default branch serve different purposes. Before any integration, compare the exact current heads, confirm required commits are present, and run the full validation suite on the resulting candidate.

## 2. Focused V1 remediation and documentation PRs

The following open PRs were observed targeting `feat/rinovyx-v1-complete-pilot-20261212`:

| PR | Scope | Head branch | Review state at snapshot |
|---|---|---|---|
| #220 | V1 public API and CI validation remediation | `fix/rinovyx-engineering-remediation-20261213` | Draft |
| #221 | Buyer contact PII access and cache controls | `fix/rinovyx-buyer-contact-access-controls-20261213` | Draft |
| #222 | Private runtime environment template and operations guide | `fix/rinovyx-staging-env-template-20261213` | Draft |
| #223 | Browser E2E workflow and mobile UI correction | `fix/rinovyx-browser-e2e-v1-triggers-20261213` | Draft |
| #224 | RINOVYX engineering README and documentation index | `docs/rinovyx-v1-engineering-readme-20261213` | Draft |
| #225 | npm package and lockfile identity | `chore/rinovyx-package-identity-v1-20261213` | Draft |
| #226 | Contribution and security reporting standards | `chore/rinovyx-repository-governance-20261213` | Draft |
| #227 | Repository branch and PR lifecycle standard | `docs/rinovyx-repository-lifecycle-20261213` | Draft |

These are isolated proposals. Several have exact-head CI evidence recorded in their PR descriptions or the repository audit, but this register does not independently revalidate those runs. PR #227 was created after the initial audit; its CI had not yet appeared in the connector's workflow-run query at this snapshot.

Suggested review order (not merge authorization):
1. #220 security/API remediation — inspect its exact changed files and tests first.
2. #221 PII access controls — review security behavior and migration compatibility.
3. #222 operations configuration — verify no secret values or unsafe defaults.
4. #223 browser E2E — confirm both push and pull-request filters on the intended V1 line.
5. #224 README and docs index — ensure links and claims match the current implementation.
6. #225 package identity — verify package manifest and lockfile consistency.
7. #226 contribution/security policy — legal license decision remains separate and owner-controlled.
8. #227 repository lifecycle — use as the governance standard after review.

Do not merge these independently if one PR's assumptions or tests depend on another. Recompute the dependency order from changed files and exact SHAs at review time.

## 3. Other RINOVYX PR groups that must not be silently discarded

### Older V1 / private-demo product chain

- #178 — private multilingual demo panel; based on the OFG calculation-engine line.
- #163 — V0.1 product completion; based on the integrated security foundation.
- #164–#177 — a sequence of suspension, growth, AI, revenue, taxonomy, checkout, image-upload, mobile, and product-capacity proposals. Many form a base chain rather than independent branches.
- #188–#195 — pilot plan, payment-evidence separation, migration manifest, capacity, migration validation and migration-ledger test proposals.
- #197–#199 — referral attribution, agent-governance pilot and repository hygiene proposals.
- #202 and #209 — mediated-commerce contract and commission policy documentation, both based on the V1 integration branch.

These branches may contain unique product decisions or implementation not yet carried into the active V1 tree. Treat them as **dependency or owner-confirmation-required** until a commit/tree comparison proves otherwise.

### Core Engine / security line

PR #143 and its related Core Engine PRs target a separate release/integration history. They are not part of the RINOVYX V1 product PR chain simply because the repository contains both projects' history. Keep their review, tests and integration boundaries distinct. Do not close or merge Core Engine PRs as part of RINOVYX cleanup.

### Main-targeted governance and architecture proposals

PRs #200 and #215 target `main`; several older architecture/governance PRs also target `main` or earlier documentation branches. Their base is not the active V1 branch. Review them for whether their documents are current, superseded, or intentionally historical; do not merge them into V1 by default.

## 4. Branch inventory interpretation

The repository branch search returned a large inventory (the repository audit recorded 281 branches on 2026-12-13). Prefixes such as `docs/`, `fix/`, `feat/`, `integration/`, `release/`, `audit/`, and `test/` are useful hints, not lifecycle proof.

A branch can be deleted only after all of the following are verified:
- no open PR uses it as head or base;
- no other branch or PR depends on its commits;
- its unique commits are either preserved in an accepted target or explicitly abandoned by the owner;
- no audit, release, rollback, or review handoff relies on it;
- the repository owner explicitly approves deletion.

The large branch count is a maintainability problem, but deleting history without ancestry and dependency analysis is a greater engineering risk.

## 5. Required next maintenance actions

1. Fetch all open PR pages and current branch heads; this document is a snapshot, not a live dashboard.
2. For each open PR, capture head SHA, base SHA, changed paths, unique commits, merge-base, CI checks and downstream dependencies.
3. Identify PR chains that are already merged or whose unique commits are present in the intended target.
4. Mark superseded candidates only after comparing commit ancestry and file trees.
5. Produce a separate owner-decision list for closure/deletion candidates.
6. Keep active V1, Core Engine, old private-demo, and main-targeted documentation lines distinct until a deliberate integration decision is recorded.

## 6. Non-claims

This register does not claim that all open PRs are useful, all are obsolete, or all have been fully reviewed. It does not certify the repository as production-ready. It does not authorize any destructive repository action. The purpose is traceability: preserve valuable work, make the current delivery path explicit, and ensure every cleanup decision has evidence.
