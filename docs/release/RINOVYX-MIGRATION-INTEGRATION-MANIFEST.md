## 3. Observed branch ancestry constraints

- PR #175 base `0c61a57` and PR #174 head `4b42cd6` share merge base `0c61a57`; PR #175 head is 137 commits ahead of that base, while PR #174 head is 44 commits ahead of it. Comparing the two heads reports a diverged history: 137 commits ahead, 44 behind.
- PR #183 base `07dac10` is four commits behind PR #175 head `67f89ca`.
- PR #180 base `2030826` and PR #177 head `c7f6ab0` share merge base `2030826`; PR #180 head is 34 commits ahead of that base, while PR #177 head is 10 commits ahead of it. Comparing the two heads reports a diverged history: 34 commits ahead, 10 behind.
- PR #174 head `4b42cd6` and PR #177 head `c7f6ab0` are diverged, with merge base `cbbdb70`; the head-to-head comparison reports 545 commits ahead and 174 behind.
- PR #174 head `4b42cd6` and PR #177 base `4bdc889` were separately observed as diverged, with merge base `cbbdb70`; that comparison reports 208 commits ahead and 174 behind.
- PR #187/#189 pilot-capacity line remains separate from these payment/finance migration branches. PR #189 is seven commits ahead of #187, with #187 head as merge base.

These are point-in-time observations. Re-fetch branch and PR SHAs before any future integration operation. Do not infer a safe linear order from the largest migration number or from PR creation order.

# RINOVYX Migration Integration Manifest

Status: integration planning only. This document records observed branch snapshots and migration filename collisions. It does not authorize migration execution, database changes, branch retargeting, merge, deployment, or financial activation.

Last verified: 2026-12-11.

## 1. Current integration boundary

The V1.0 pilot-capacity feature line is separate from the unresolved payment/finance migration line.

| Pull request | Head branch | Observed head SHA | State at verification | Notes |
|---|---|---|---|---|
| #187 | `feature/rinovyx-demo-improvements-v1` | `3a15d3ac4b12cb7e4a470aace5f282adf259d012` | Open, draft; exact-head CI success (9/9 jobs) | Demo product management and security improvements |
| #189 | `feat/rinovyx-v1-pilot-product-entitlement` | `2e328c4929e0c326cfbc8ae88cb900ca2a83d465` | Open, draft; latest exact-head CI success (9/9 jobs) | Seven commits ahead of #187 plus demo plan-capacity label correction; #187 head is the merge base |
| #190 | `docs/rinovyx-payment-evidence-separation` | `1b239b1e53da4e4d92d872537af94d8d816b439f` | Open, draft | Documentation-only payment-evidence boundaries |

A direct comparison of #187 head to #189 head returned `ahead`, seven commits ahead, zero behind, with #187 head as merge base. The comparison reported six incremental paths in #189: the pilot entitlement document, demo UI, store router, product-capacity module, PostgreSQL RLS integration test, and focused product-capacity tests. This establishes ancestry, not merge approval.

PR #187's latest exact-head CI run completed successfully across all nine jobs, including PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, and dependency security audit. PR #189's exact-head CI also previously completed successfully across nine jobs. CI success does not prove migration-lineage safety or production readiness.

## 2. Observed migration inventory

The following inventory was obtained directly from the GitHub migration directories at the exact snapshots listed below. It is a filename inventory, not evidence that any migration has been applied to a database. The complete per-file Git blob fingerprint register is in [RINOVYX Migration File Inventory 001](RINOVYX-MIGRATION-FILE-INVENTORY-001.md), covering 59 unique filenames across six snapshots.

| Snapshot / feature line | Migration files observed | Important contents |
|---|---:|---|
| PR #174 buyer checkout/payments, head `4b42cd6` | 42 | Buyer-line migrations 042–047, including capacity, taxonomy, category commission policy, buyer checkout evidence and buyer capability |
| PR #175 product image / buyer receipt, head `67f89ca` | 46 | Inherits buyer-line 042–047; adds product images 048, buyer receipt upload 049, finance review 050 and scanner privilege revocation 051 |
| PR #177 hybrid revenue, head `c7f6ab0` | 44 | Contains both 030 files and hybrid-revenue migrations 040–046, including seller full-payment assertion 041 and settlement outbox |
| PR #180 Zarinpal subscription adapter, head `2708f35` | 45 | Hybrid-revenue line plus 047 subscription billing foundation |
| OFG-02 / PR #189 shared base, head `8007646` | 47 | Hybrid-revenue line plus 047–049 order financial snapshot/evidence/provenance |
| PR #183 audit branch, head `868d92a` | 45 | Generated checker exists on this audit branch; it is not present in the PR #189 base |

### Complete known filename-prefix collisions across divergent feature lines

| Prefix | Buyer checkout / upload line (#174/#175) | Hybrid / subscription / OFG line (#177/#180/OFG-02) |
|---|---|---|
| 030 | `030_rinovyx_daily_settlement_ledger.cjs` | Both `030_rinovyx_daily_settlement_ledger.cjs` and `030_rinovyx_lead_conversion_tracking.cjs` |
| 042 | `042_rinovyx_free_active_product_capacity.cjs` | `042_rinovyx_commission_suspension_outbox.cjs` |
| 043 | `043_rinovyx_product_taxonomy.cjs` | `043_rinovyx_commission_suspension_outbox_guards.cjs` |
| 044 | `044_rinovyx_category_commission_policy.cjs` | `044_rinovyx_commission_suspension_outbox_claim_guards.cjs` |
| 045 | `045_rinovyx_net_merchandise_commission_basis.cjs` | `045_rinovyx_commission_suspension_outbox_lease_tokens.cjs` |
| 046 | `046_rinovyx_buyer_checkout_payment_evidence.cjs` | `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs` |
| 047 | `047_rinovyx_buyer_capability_status.cjs` | `047_rinovyx_subscription_billing_foundation.cjs` or `047_rinovyx_order_financial_snapshots.cjs` |
| 048 | `048_rinovyx_product_images.cjs` | `048_rinovyx_order_financial_evidence.cjs` |
| 049 | `049_rinovyx_buyer_receipt_upload.cjs` | `049_rinovyx_order_financial_consumer_provenance.cjs` |

The 042–047 collisions are not merely number reuse in unrelated files: the two feature lines implement different domain capabilities under the same migration prefixes. A combined candidate containing both lines would fail the unique-prefix validator for every conflicting prefix. Prefix 030 is additionally duplicated inside the hybrid/OFG line itself.

The buyer-line commission basis migration 045 also changed meaning during development. The older PR #175 base snapshot contains `045_rinovyx_pre_discount_commission_basis.cjs`; PR #174 head and PR #175 head contain `045_rinovyx_net_merchandise_commission_basis.cjs`. The newer version defines commissionable merchandise after store-funded discounts, whereas the older version describes the pre-discount basis. Do not treat those blobs as interchangeable or silently select one without the approved commission policy and applied-ledger evidence.

### Separate payment-evidence models

- Buyer checkout line (#174/#175): migration 046 creates seller payment instructions, buyer checkout capability and buyer-submitted receipt evidence; migrations 049/050 add upload and finance-review records. Migration 051 revokes ordinary-app execution on trusted scan transitions until a separately authenticated scanner identity exists.
- Hybrid-revenue line (#177 and descendants): migration 041 creates an immutable `seller_full_payment` assertion with database-owned `received_at`. It is not the buyer's uploaded receipt and is not independent proof that the buyer paid.
- PR #175 includes `RINOVYX-BUYER-RECEIPT-SELLER-RECEIPT-TIMESTAMP-BRIDGE-001.md`, explicitly marked integration design only. It states that buyer upload `submitted_at`, scan completion, and finance review `occurred_at` cannot start the seller's 24-hour settlement clock; a separately approved bridge to the seller receipt event is still required.

These are distinct data models and lifecycle events. A successful buyer finance review does not automatically create the seller receipt required by the current 24-hour commission settlement clock. Do not merge these paths by assuming equivalent timestamps or equivalent evidence.

The unique-prefix checker is a repository policy guard. Duplicate prefixes indicate an ambiguous/inconsistent migration lineage for this project; this document does not claim that the migration runner itself necessarily rejects duplicate numeric prefixes. Regardless of runner behavior, the full integration candidate must have an explicit, reviewed order and authoritative migration-ledger reconciliation.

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

## 7. Validation-guard candidates and CI findings

### PR #192 — direct shared-base diagnostic

- PR: https://github.com/hamidyaghobi70-beep/infinyx/pull/192
- Base snapshot: `800764693450ff7743c718b7a609af6d77f52a77`
- Latest tested head: `9cd3ac8d4deeb923a9765ec4d95d277ba6f173ff`
- The full-directory checker ran in GitHub Actions run 48868505856. Both Ubuntu matrix jobs passed install, typecheck and build, then failed at `db:migrate:check` on duplicate prefix 030, as intended.
- The direct shared-base run also exposed two PostgreSQL RLS integration test failures (`Commission assessment tenant context mismatch`) and one Keycloak integration assertion failure (expected 204, received 401). These occurred on the older shared-base snapshot. The current PR #189 exact-head CI subsequently passed PostgreSQL RLS and Keycloak jobs, so the pilot-line candidate is the appropriate test baseline for the validator.
- This PR is a diagnostic snapshot, not the preferred integration PR.

### PR #193 — first stacked pilot candidate

- PR: https://github.com/hamidyaghobi70-beep/infinyx/pull/193
- It was stacked on the prior PR #189 head `883df350df4e2b9dc2d6025447e85c156dfa09e6`.
- Its CI run 48868838097 passed PostgreSQL RLS, Keycloak and dependency security audit, while platform matrix jobs failed at the duplicate-prefix check 030.
- PR #189 advanced after this candidate was created, so PR #193 was superseded by PR #194.

### PR #194 — current stacked pilot validation candidate

- PR: https://github.com/hamidyaghobi70-beep/infinyx/pull/194
- Base: PR #189 latest head `2e328c4929e0c326cfbc8ae88cb900ca2a83d465`
- Head: `aad3ffb644704f11e45dc9c6d471cbe2ad7081af`
- Changed paths: `.github/workflows/ci.yml`, `package.json`, `scripts/check-migrations.mjs`.
- The latest validator enumerates every entry in `migrations/`, rejects unexpected non-`.cjs` entries and malformed names, syntax-checks each migration file, and fails on duplicate three-digit prefixes.
- The exact-head GitHub Actions run is 48869250783. PostgreSQL RLS integration passed (7 test files, 59 tests), Keycloak interoperability passed, and dependency security audit passed. Ubuntu Node 22/24 and Windows Node 22/24 jobs passed install, typecheck and build, then failed exactly on duplicate prefix 030. The two macOS matrix jobs were still running/queued at the time of this update; terminal results are pending.
- The PR is validation-only. It does not change migration files, execute migrations, or resolve the migration graph.

Isolated local fixture tests passed for duplicate-prefix rejection, malformed-name rejection, unexpected-extension rejection and a valid single-file directory. The current candidate's expected duplicate-prefix failure must be treated as a release blocker, not bypassed.

