# RINOVYX Migration Reconciliation and PostgreSQL Validation Audit

**Date:** 2026-12-10  
**Status:** AUDIT — NO MIGRATIONS EXECUTED — NO MERGE/DEPLOY AUTHORIZED  
**Audited candidate:** PR #175 head `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`  
**Repository:** `hamidyaghobi70-beep/infinyx`

## Executive disposition

The migration stack is not safe to execute or merge as currently composed. The immediate blockers are (1) duplicate migration prefix 047 across independent PR lines, (2) incomplete and divergent PR ancestry, (3) a migration syntax-check script that omits a migration file, (4) scanner-attestation bypass through app-role EXECUTE grants, and (5) a Neon test branch whose database has no application schema or migration ledger and therefore cannot validate the chain.

No production database was accessed. No migration, DDL, data backfill, role/grant change, payment operation, merge, or deployment was performed.

## Evidence and findings

### 1. Migration identity and PR ancestry

| Migration identity | PR / branch evidence | Finding |
|---|---|---|
| 046 `rinovyx_buyer_checkout_payment_evidence` | PR #174 buyer-checkout branch; inherited by PR #175 | Buyer checkout/payment evidence foundation |
| 047 `rinovyx_buyer_capability_status` | PR #174 / PR #175 ancestry | Buyer capability status function |
| 047 `rinovyx_subscription_billing_foundation` | PR #180, branch `feature/rinovyx-zarinpal-subscription-verification-adapter` | Same numeric prefix, different migration; cannot coexist unchanged |
| 048 `rinovyx_product_images` | PR #175 | Product-image metadata and scan transition |
| 049 `rinovyx_buyer_receipt_upload` | PR #175 | Buyer receipt upload and clean-receipt registration |
| 050 `rinovyx_buyer_receipt_finance_review` | PR #175 | Finance review workflow |

PR #174 targets `feat/rinovyx-product-taxonomy` at base SHA `7d858e57b8bbc28c593476ced35dc748f3aa8e48`, with head SHA `4b42cd613c59662be856e33e2552d3b369a2d567`; GitHub reports it not mergeable.

PR #175 targets `feat/rinovyx-buyer-checkout-payments` at base SHA `0c61a57bc3510816fc2f160342d2574193685806`, with head SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`; GitHub reports it not mergeable. Its base SHA is not the current PR #174 head SHA, so the ancestry must be reconciled rather than assuming the latest checkout changes are inherited.

PR #180 introduces a second migration 047 on a separate revenue-architecture base. Its integration point must be selected explicitly. Do not rename an already-applied migration and do not infer a new prefix from an incomplete branch.

### 2. OFG-02 migration status

PR #177 contains the Order Financial / OFG-02 logical migration plan and dependency documentation. The reviewed plan explicitly states that exact physical prefixes and SQL are deferred and that no executable SQL migration was created in that design PR. Its proposed financial units include immutable order snapshots, merchandise-line evidence, discount allocations, typed charge components, integrity/immutability controls, security policy/grants, and later receipt/commission consumer integration.

Therefore the OFG-02 prefixes 048/049 referenced as future reservations in related PR discussion are not verified executable migrations in PR #177. Treat them as reserved design dependencies, not as permission to renumber the current chain. Before assigning final numbers, locate the implementation branch and inspect its exact SQL and ancestry.

### 3. Migration checker maintainability (no current coverage gap found)

At the audited PR #175 head, `package.json` pins `node-pg-migrate@7.6.1` and defines `db:migrate:check` as a manually enumerated chain of `node --check` commands.

The previous audit statement that a second `030_rinovyx_lead_conversion_tracking.cjs` file existed in the audited candidate was incorrect. A recursive Git tree inspection of the exact PR #175 head found 45 `.cjs` migrations, no invalid filenames, and no duplicate numeric prefixes. The real checker weakness was its manually maintained command list, which could omit future files. The generated inventory checker now enumerates all migration files, syntax-checks each, and rejects every duplicate numeric prefix.

### 4. Scanner-attestation security blocker

The exact SQL in PR #175 shows:

- Migration 048 creates `rinovyx_transition_product_image_scan(...)` as SECURITY DEFINER, creates a NOLOGIN media executor owner role, then grants EXECUTE on the function to ordinary `infinyx_app`.
- Migration 049 creates `rinovyx_buyer_record_clean_receipt(...)` as SECURITY DEFINER, creates a NOLOGIN BYPASSRLS buyer executor owner role, and grants EXECUTE on the function to ordinary `infinyx_app`.
- The buyer clean-receipt function validates caller-supplied metadata and inserts the receipt with `upload_state='clean'` plus a `scan_clean` event. The SQL shown does not require a database-verifiable scanner attestation or an authenticated verifier identity.

Consequently, the application role can invoke the privileged function path without database proof that ClamAV actually scanned the exact object/digest. File scanning in the HTTP route is not sufficient as the database trust boundary. Do not activate either upload route. Remove ordinary app-role EXECUTE from the clean-transition/clean-receipt path and design a narrowly scoped verifier identity or signed, database-verifiable attestation bound to object key, digest, MIME, size, scanner version, freshness and replay protection. The runtime caller, role membership, secret delivery and negative PostgreSQL tests must be designed together; simply granting a NOLOGIN role to the app would not solve the boundary.

### 5. Neon disposable test branch inspection

A child branch named `rinovyx-migration-audit-20261210` was created under Neon project `rinovyx-test`, parent `rinovyx-migration-validation`, branch ID `br-small-art-bg4d3244`. It reached state `ready`.

Read-only inspection of database `rinovyx_test` found:
- PostgreSQL 17.12.
- `current_user = rinovyx_app`.
- No user tables in non-system schemas.
- No RINOVYX tables and no visible migration ledger.
- The role has `CREATEDB`, `CREATEROLE` and `BYPASSRLS` attributes (it is not a superuser).

This branch is currently an empty schema baseline, not a valid copy of the migration-validation schema. It cannot establish migration ordering, applied-history compatibility, RLS behavior, or least-privilege behavior. Its runtime role is also unsuitable as the sole role for validating tenant-app restrictions because it has BYPASSRLS. Use a dedicated database owner/migration role and separate least-privilege application, finance, buyer-capability and scanner-verifier roles in a disposable fixture. The test branch has not received DDL or data changes.

## Required reconciliation sequence

1. Freeze exact PR heads and bases for #173, #174, #175, #177, #180 and any OFG-02 executable implementation branch. Record the ancestry graph and determine which branches are intended to stack.
2. Rebase/rebuild the buyer checkout and media branch on the exact accepted predecessor; do not rely on the stale PR #175 base SHA.
3. Resolve migration 047 collision by assigning unique sequential identities only after the complete intended migration manifest is known. Preserve applied migration filenames and histories; if any prefix has been applied in a shared environment, use a forward-only correction rather than renaming it.
4. Inspect and integrate actual OFG-02 SQL, if it exists outside PR #177. Allocate its migrations in the same complete sequence.
5. Replace hand-maintained syntax-check commands with a deterministic full-directory manifest check, including the second 030 file and all new migrations.
6. Redesign scan transitions so ordinary tenant app credentials cannot assert a clean result. Add negative tests for direct EXECUTE, forged clean state, cross-tenant access, replayed attestations, scanner timeout/outage, and role membership escalation.
7. Build a fresh disposable PostgreSQL fixture from the reconciled exact candidate SHA, with separate roles and no production data. Capture pre/post migration ledger, schema, constraints, indexes, triggers, RLS policies and grants.
8. Run full migration-up from empty state, then a second idempotency/status check, PostgreSQL security matrix, and exact-head CI. Do not claim validation until all jobs finish on the same SHA.
9. Keep all PRs Draft and do not merge, deploy, enable uploads, enable buyer checkout, run financial operations or change production data without separate Founder authorization.

## Acceptance checklist

- [ ] One complete, deterministic migration manifest; no unresolved duplicate numeric prefixes.
- [ ] Exact PR ancestry reconciled; no unexplained ahead/behind divergence.
- [ ] Every migration file is syntax-checked.
- [ ] Fresh disposable PostgreSQL 17 database applies the full chain successfully.
- [ ] Actual migration ledger and schema diff are captured.
- [ ] RLS/FORCE RLS and grants pass tests under distinct real test roles.
- [ ] Tenant app cannot invoke scanner-only privileged transitions.
- [ ] Clean receipt cannot be recorded without a valid scanner attestation.
- [ ] Scanner outage/error remains quarantined and fail-closed.
- [ ] CI and PostgreSQL tests pass on the exact candidate SHA.
- [ ] No production migration, live financial operation, merge or deployment occurred.

**Disposition:** HOLD migration execution and integration until the above evidence is complete. Continue only on isolated branches and disposable test infrastructure.


## Follow-up change on this audit branch

- Added `scripts/check-migrations.mjs` to enumerate every `migrations/*.cjs` file, syntax-check each file, validate migration filename shape, and reject duplicate numeric prefixes except the two explicitly documented 030 files.
- Updated `package.json` so `db:migrate:check` invokes the generated inventory checker rather than a manually maintained list.
- Commits: `0d83b316f984a37c67895cadf47b9b4f95085de6` (checker) and `b40fa7633da497e0d8eb92aef812381364df8942` (script wiring).
- The checker has not yet been executed in this environment. No workflow run was returned for the current PR head; runtime/CI verification remains pending.
- This change detects the PR #180 / PR #175 047 collision once both migration files are present in the same candidate tree. It does not itself renumber migrations or reconcile PR ancestry.


## Correction and exact candidate manifest verification

A subsequent recursive Git tree inspection of PR #175's exact audited head SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` found exactly 45 migration `.cjs` files, all matching the expected three-digit naming convention, with **zero duplicate numeric prefixes**. The previously reported second `030_rinovyx_lead_conversion_tracking.cjs` file was not present and that statement in the initial audit was erroneous.

The 047 conflict is an integration conflict between two separate PR lines: buyer capability status in the buyer-checkout lineage and subscription billing foundation in PR #180. It is not a duplicate in the PR #175 candidate tree as currently inspected. It must be resolved before those two lines are combined, not by renaming an already-existing migration in the current buyer-checkout candidate.

The migration checker was tightened to reject every duplicate prefix, without a special-case exception for 030. It still has not been executed against a checked-out repository in this session; its syntax and runtime results remain pending. The exact candidate inventory was inspected through GitHub's recursive Git tree API, not by executing migrations.


## Additional correction: existing syntax-check list coverage

A direct comparison of the original `package.json` `db:migrate:check` command at candidate SHA `07dac10fc03aa8f1d5b7829e9163a1d700cc6709` against the recursive Git tree found 45 migration files, 45 explicit syntax-check entries, zero uncovered files and zero stale entries. The earlier implication that the existing command omitted a migration was incorrect. The new generated checker is retained only as a future-proof maintenance improvement and duplicate-prefix guard; its own runtime execution remains pending.

## PR #180 integration status

The exact PR #180 head tree contains `migrations/047_rinovyx_subscription_billing_foundation.cjs`. The buyer-checkout candidate tree contains `migrations/047_rinovyx_buyer_capability_status.cjs`. PR #180 currently targets a separate revenue-architecture base and is reported non-mergeable. This confirms a cross-branch prefix collision to resolve before stacking/combining those PR lines; it does not establish that either PR's migration is already applied in a shared database.
