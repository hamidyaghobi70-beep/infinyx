# RINOVYX Migration Integration Manifest

Status: integration planning only. This document records observed branch snapshots and migration filename collisions. It does not authorize migration execution, database changes, branch retargeting, merge, deployment, or financial activation.

Last verified: 2026-12-11.

## 1. Current integration boundary

The V1.0 pilot-capacity feature line is separate from the unresolved payment/finance migration line.

| Pull request | Head branch | Observed head SHA | State at verification | Notes |
|---|---|---|---|---|
| #187 | `feature/rinovyx-demo-improvements-v1` | `3a15d3ac4b12cb7e4a470aace5f282adf259d012` | Open, draft; exact-head CI success (9/9 jobs) | Demo product management and security improvements |
| #189 | `feat/rinovyx-v1-pilot-product-entitlement` | `883df350df4e2b9dc2d6025447e85c156dfa09e6` | Open, draft; exact-head CI success (9/9 jobs) | Seven commits ahead of #187; #187 head is the merge base |
| #190 | `docs/rinovyx-payment-evidence-separation` | `1b239b1e53da4e4d92d872537af94d8d816b439f` | Open, draft | Documentation-only payment-evidence boundaries |

A direct comparison of #187 head to #189 head returned `ahead`, seven commits ahead, zero behind, with #187 head as merge base. The comparison reported six incremental paths in #189: the pilot entitlement document, demo UI, store router, product-capacity module, PostgreSQL RLS integration test, and focused product-capacity tests. This establishes ancestry, not merge approval.

PR #187's latest exact-head CI run completed successfully across all nine jobs, including PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, and dependency security audit. PR #189's exact-head CI also previously completed successfully across nine jobs. CI success does not prove migration-lineage safety or production readiness.

## 2. Observed migration inventory

The following inventory was observed on the named feature snapshots. It is a filename inventory, not evidence that any migration has been applied to a database.

| Snapshot / feature line | Migration files observed | Filename-prefix finding |
|---|---:|---|
| PR #174 buyer checkout/payments, head `4b42cd6` | 42 | No duplicate prefixes observed; ends at buyer capability 047 |
| PR #175 product image / buyer receipt, head `67f89ca` | 46 | No duplicate prefixes observed on this snapshot; includes 048–051 |
| PR #177 hybrid revenue, head `c7f6ab0` | 44 | Duplicate prefix 030 |
| PR #180 Zarinpal subscription adapter | 45 | Duplicate prefix 030; adds 047 subscription billing foundation |
| OFG-02 calculation engine | 47 | Duplicate prefix 030; adds 047–049 financial snapshot/evidence/provenance |
| PR #183 audit branch | 45 | No duplicate prefixes observed on this snapshot; generated checker exists on that branch |
| PR #189 / its shared migration-bearing base | 47 | Duplicate prefix 030; includes OFG 047–049 |

### Known filename-prefix collisions

| Prefix | Conflicting migration purposes | Observed location |
|---|---|---|
| 030 | Daily settlement ledger vs. lead conversion tracking | Shared migration-bearing base / hybrid revenue line |
| 047 | Buyer capability vs. subscription billing vs. order financial snapshots | PR #174/#175, PR #180, OFG-02 / PR #189 lineages |
| 048 | Product images vs. order financial evidence | PR #175 vs. OFG-02 |
| 049 | Buyer receipt upload vs. financial consumer provenance | PR #175 vs. OFG-02 |

The duplicate 030 collision is already present in the shared migration-bearing base used by PR #189; PR #189 did not introduce it. The manually enumerated `db:migrate:check` script on that line checks `030_rinovyx_daily_settlement_ledger.cjs` but omits `030_rinovyx_lead_conversion_tracking.cjs`. The generated full-directory checker observed on PR #183 is not present in the PR #189 line. Therefore, passing CI on PR #189 does not establish that every migration is covered or that numeric prefixes are unique.

## 3. Observed branch ancestry constraints

- PR #175 base `0c61a57` was observed 44 commits behind PR #174 head `4b42cd6`.
- PR #183 base `07dac10` was observed four commits behind PR #175 head `67f89ca`.
- PR #180 base `2030826` was observed ten commits behind PR #177 head `c7f6ab0`.
- PR #174 head `4b42cd6` and PR #177 base `4bdc889` were observed as diverged, with merge base `cbbdb70`; the comparison reported 208 commits ahead and 174 behind.

These are point-in-time observations. Re-fetch branch and PR SHAs before any future integration operation. Do not infer a safe linear order from the largest migration number or from PR creation order.

## 4. Required integration procedure

1. Freeze the intended predecessor graph and record the exact branch head/base SHAs for every migration-bearing PR.
2. Identify the authoritative migration ledger for every database environment that may have received migrations. A filename inventory cannot answer this.
3. Build the candidate integration branch from the agreed graph and inventory the complete migration directory, including every filename and checksum.
4. Resolve collisions against the authoritative applied ledger. Never rename or renumber an already-applied migration. If a conflicting migration has been applied, use a reviewed forward-only corrective migration; do not rewrite history.
5. Add the generated full-directory checker to the actual integration candidate. It must fail on duplicate numeric prefixes, untracked/uncovered migration files, malformed names, and syntax errors.
6. Run the full migration-up sequence on a fresh disposable PostgreSQL database, then run migration status/idempotency checks.
7. Run PostgreSQL role/RLS tests and all required application tests against the same candidate SHA.
8. Re-fetch and record exact-head CI results for that same candidate SHA before proposing integration.

## 5. Explicit safety boundary

Until the procedure above is completed and separately approved:

- Do not run migrations against production or any shared environment.
- Do not rename or renumber migration files.
- Do not merge payment, checkout, subscription, hybrid-revenue, or OFG-02 migration branches based only on CI status.
- Do not activate live payment, commission accrual, seller settlement, or subscription billing.
- Keep the pilot-capacity feature line isolated from payment/finance schema integration.

## 6. Evidence limitations

- The inventory above reports filenames and observed branch relationships; it does not prove which migrations have been applied anywhere.
- The PR #183 checker being present on that audit branch does not mean it protects PR #189 or another integration candidate.
- A successful test suite may skip environment-dependent tests when required secrets or database URLs are absent. Always inspect exact-head job logs and test-environment evidence before treating an integration test as executed.
- This manifest is a planning aid. It is not a migration plan approval or a production change request.

## 7. Validation-guard candidate added after this inventory

A separate draft PR #192 was created from the exact shared base snapshot `800764693450ff7743c718b7a609af6d77f52a77`:

- PR: https://github.com/hamidyaghobi70-beep/infinyx/pull/192
- Branch: `build/rinovyx-complete-migration-check`
- Head: `f27f9f7f98709ad45d3d928316f8090266afff49`
- Changes: add `scripts/check-migrations.mjs` and replace the manually enumerated `db:migrate:check` command with `node scripts/check-migrations.mjs`.
- The checker enumerates all `.cjs` files in `migrations/`, validates numbered filenames and JavaScript syntax, and fails when a three-digit numeric prefix is duplicated.
- The two conflicting prefix-030 files were both confirmed present on the candidate branch: `030_rinovyx_daily_settlement_ledger.cjs` and `030_rinovyx_lead_conversion_tracking.cjs`.
- At the time of this update, no GitHub Actions workflow run or commit status had been returned for the PR #192 head. The checker has been committed and the duplicate inputs are confirmed, but its execution result is not yet verified.

This candidate is validation-only. Its expected duplicate-prefix failure must be treated as a release blocker, not bypassed. The candidate does not establish the authoritative applied migration ledger and does not resolve any collision.
