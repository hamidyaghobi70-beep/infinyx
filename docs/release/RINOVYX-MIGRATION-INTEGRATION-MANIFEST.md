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

Last verified: 2026-12-12.

## 1. Current integration boundary

The V1.0 pilot-capacity feature line is separate from the unresolved payment/finance migration line.

| Pull request | Head branch | Observed head SHA | State at verification | Notes |
|---|---|---|---|---|
| #187 | `feature/rinovyx-demo-improvements-v1` | `88fa12b827bf65abb8c3221f8058746a34bd361f` (merge commit) | Merged | Demo product management and security improvements; merged into the private demo base |
| #189 | `feat/rinovyx-v1-pilot-product-entitlement` | `6a044a949f36372ac820e72ffac2f69573fb5f8f` | Open, draft; exact-head CI success (9/9 jobs; run `48880562290`) | Reconciled with the #187 merge commit; 9 commits ahead, 0 behind; 47 migration files, unchanged from the prior shared-base snapshot |
| #190 | `docs/rinovyx-payment-evidence-separation` | `1b239b1e53da4e4d92d872537af94d8d816b439f` | Open, draft (last observed) | Documentation-only payment-evidence boundaries |
| #191 | `docs/rinovyx-migration-integration-manifest` | Current branch head is tracked by the live PR metadata; last verified reconciliation commit before this refresh: `6c24879d50a5763b4d3f1afa41257c194108c9d4` | Open, draft | This PR; documentation-only refresh. Base: merged private-demo commit `88fa12b827bf65abb8c3221f8058746a34bd361f`; branch was reconciled using a two-parent merge commit and compared as 12 ahead / 0 behind before this refresh |
| #194 | `build/rinovyx-migration-check-on-pilot-v2` | `950e7b93e137e40cb4c063dce80f27344eb264fe` | Open, draft; exact-head CI success (9/9 jobs; run `48881039339`) | Reconciled with #189 head `6a044a9`; 7 commits ahead, 0 behind; validation guard only |

PR #187 was merged at `88fa12b827bf65abb8c3221f8058746a34bd361f`. PR #189 was then reconciled with that merged base using merge commit `6a044a949f36372ac820e72ffac2f69573fb5f8f`; its tree preserves the pilot-capacity implementation and the branch compares as 9 commits ahead, 0 behind its updated base. The reconciliation did not change the migration directory: the merged #187 base, reconciled #189 head and reconciled #194 head each contain the same 47 migration filenames as the historical OFG/PR189 snapshot. This establishes source-tree continuity, not merge approval.

PR #189's exact-head CI run `48880562290` completed successfully across all nine jobs. PR #194 was reconciled with #189 using merge commit `950e7b93e137e40cb4c063dce80f27344eb264fe`; its exact-head CI run `48881039339` also completed successfully across all nine jobs, including PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, dependency security audit, and the Windows/macOS/Ubuntu Node 22/24 matrix. CI success does not prove migration-ledger reconciliation or production readiness.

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

The duplicate-prefix validator is a repository policy guard. The current PR #194 checker permits only the exact two known prefix-030 files with their pinned Git blob fingerprints; it rejects any other duplicate numeric prefix, any change to either pinned file, unexpected migration-directory entries, malformed names and syntax errors. This narrow exception does not establish that the migration runner's execution order is safe, nor does it reconcile any database ledger. The full integration candidate still requires an explicit reviewed order and authoritative migration-ledger reconciliation.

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
- The PR #183 checker being present on that audit branch did not mean it protected PR #189. The current validation guard is separately implemented in PR #194 and is tested on its reconciled exact head.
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
- Base: PR #189 reconciled head `6a044a949f36372ac820e72ffac2f69573fb5f8f`
- Head: `950e7b93e137e40cb4c063dce80f27344eb264fe`
- Reconciliation commit: `950e7b93e137e40cb4c063dce80f27344eb264fe` (two-parent merge-based reconciliation; implementation tree preserved; not a linear rebase)
- Changed paths: `.github/workflows/ci.yml`, `package.json`, `scripts/check-migrations.mjs`.
- The validator enumerates every entry in `migrations/`, rejects unexpected non-`.cjs` entries and malformed names, syntax-checks each migration file, and permits only the exact pinned prefix-030 collision pair. Any other duplicate prefix or a content change to either pinned file fails closed.
- Exact-head GitHub Actions run `48881039339` completed successfully: all 9 jobs passed, including PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, dependency security audit, and Windows/macOS/Ubuntu on Node 22/24.
- PR #194 is validation-only. It does not change migration files, execute migrations, or resolve the migration graph.

The successful CI validates the checker and application test matrix at this exact source commit; it does not validate any target database's applied migration ledger or authorize migration execution.



### PR #191 — documentation branch refresh and CI observation

- The documentation branch was reconciled with the merged private-demo base `88fa12b827bf65abb8c3221f8058746a34bd361f` using two-parent merge commit `6c24879d50a5763b4d3f1afa41257c194108c9d4`; the pre-refresh comparison was 12 commits ahead and 0 behind, with only the two documentation files changed.
- GitHub Actions run `48882735235` for documentation refresh commit `14f6999e322305cb29226340c25e5701caa6185a` completed successfully: all 9/9 jobs passed, including PostgreSQL RLS integration, Keycloak OIDC/PostgreSQL BFF interoperability, dependency security audit, and the Windows/macOS/Ubuntu Node 22/24 matrix. This result applies to that exact commit; any subsequent documentation commit requires its own exact-head CI check.
- This manifest's PR #191 row intentionally points readers to live PR metadata for the current branch head, avoiding a self-stale commit SHA whenever this documentation file is updated.
