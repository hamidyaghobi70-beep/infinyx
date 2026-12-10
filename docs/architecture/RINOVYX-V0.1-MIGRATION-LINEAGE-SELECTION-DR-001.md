# RINOVYX V0.1 — Migration Lineage Selection Decision Record

**ID:** RINOVYX-V0.1-MIGRATION-LINEAGE-SELECTION-DR-001  
**Date:** 2026-12-10  
**Status:** NO CANONICAL FEATURE BRANCH SELECTED — INTEGRATION BLOCKED  
**Branch:** `docs/rinovyx-ofg02-evidence-integrity-audit`

## 1. Decision

Do not select any of the four inspected feature branches as the canonical integration base at this time. Do not merge, rebase, cherry-pick, renumber or copy migrations between them as a shortcut.

The available evidence shows distinct migration namespace ownership and diverged Git ancestry. A safe integration base must be selected only after a reviewed reconstruction from a common baseline, with every retained source change mapped to a semantic dependency and tested against the exact resulting tree.

## 2. Exact pairwise Git comparisons

Comparisons were run with the GitHub compare API using the exact source commits from the migration inventory:

| Base snapshot | Head snapshot | Result | Ahead (head) | Behind (base) | Merge base |
|---|---|---:|---:|---:|---|
| Hybrid `c7f6ab093f926425d10f1df61841e370bb15dc75` | Buyer `4b42cd613c59662be856e33e2552d3b369a2d567` | diverged | 174 | 545 | `cbbdb7036ed232f5e79c533c3b2f6a1beec7e379` |
| Hybrid `c7f6ab093f926425d10f1df61841e370bb15dc75` | Media `5e43574f687e6316b242ee1476aa6a8e8df19432` | diverged | 261 | 545 | `cbbdb7036ed232f5e79c533c3b2f6a1beec7e379` |
| Buyer `4b42cd613c59662be856e33e2552d3b369a2d567` | Media `5e43574f687e6316b242ee1476aa6a8e8df19432` | diverged | 131 | 44 | `0c61a57bc3510816fc2f160342d2574193685806` |
| Hybrid `c7f6ab093f926425d10f1df61841e370bb15dc75` | Subscription `f2ba7e3360e1b822ac6e84df674579c3eabe4926` | diverged | 30 | 10 | `20308264fb8ca147a83486da6d25277b67d607c2` |

Interpretation: each row is directional. "Ahead (head)" is the number of commits reachable from the head but not the base; "Behind (base)" is the number reachable from the base but not the head. These are ancestry facts, not counts of migrations or unique business features.

## 3. Consequences

1. The media branch is not a safe fast-forward continuation of the buyer branch. Its migration files may look like a superset, but its history has 131 head-only and 44 base-only commits in the measured comparison.
2. The hybrid and buyer/media branches share one merge-base SHA in the pairwise comparisons, but each has substantial divergent history. Choosing one tip as the release base would not preserve the other tip's complete history.
3. Subscription has a different merge-base SHA against hybrid. Its billing migration cannot be treated as a trivial extension of the hybrid tip.
4. Migration prefix collisions remain independent blockers even if Git ancestry is resolved. Git mergeability does not prove database migration compatibility.
5. The prior inventory records the exact migration path/blob differences; this decision record does not authorize any file movement or migration renumbering.

## 4. Required reconstruction method

The next safe engineering artifact should be a source-to-target integration map, not a merge:

- Identify the agreed common baseline and confirm it against repository history.
- Enumerate every commit after that baseline for each workstream; classify it as required, superseded, duplicate, incompatible, or deferred.
- For each migration, record path, full blob SHA, source commit, semantic objects/functions/roles changed, prerequisites, and conflicts.
- Build a dependency DAG from schema objects and runtime call sites, not numeric prefixes.
- Select one owner for each migration namespace and one canonical definition for every shared function, trigger, table, role and grant.
- Preserve the exact approved product decisions and financial invariants, including the three-product Free limit and DEC-OFG-03-01 unknown-value rules.
- Exclude subscription billing from the first integration candidate until the verifier and entitlement privilege boundary is implemented and tested.
- Exclude buyer receipt acceptance and OFG financial receipt activation until independent bank evidence, trusted writer boundaries and the required PostgreSQL negative tests are implemented and pass.
- Produce a candidate integration tree only after this map is reviewed; then run migration and application tests in a disposable PostgreSQL environment.

## 5. Explicit non-actions

No branch was merged, rebased, reset or rewritten. No migration file was renamed, copied, edited or executed. No database was queried. No payment provider, bank feed, subscription entitlement or commission collection was activated. No deployment was performed.

## 6. Exit criteria for selecting an integration base

A candidate may be proposed only when:
- the common baseline and all included source commits are enumerated;
- no required change is silently omitted;
- every migration has one canonical owner and a reviewed dependency order;
- all conflicting object definitions, grants, triggers and RLS policies are resolved;
- exact migration runner ordering is verified for the candidate tree;
- the resulting schema is built and tested on disposable PostgreSQL;
- security, tenant isolation, replay, concurrency and rollback tests pass;
- the Founder has reviewed the proposed integration scope before any merge.

**Current disposition: BLOCKED. Continue audit and design work on isolated branches only.**
