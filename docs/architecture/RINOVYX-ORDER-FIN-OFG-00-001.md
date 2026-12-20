> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX OFG-00 — Exact-Head Inventory and Execution Readiness Pack

**Artifact ID:** RINOVYX-ORDER-FIN-OFG-00-001  
**Revision:** R0.1.0  
**Status:** DRAFT — READ-ONLY PREPARATION — NOT APPROVED FOR IMPLEMENTATION  
**PR:** #177 — Open / Draft / Not Merged  
**Head at preparation:** `6184bf499d1df48fec7de5d1392c1c3b889b1b79`  
**Base:** `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`  
**Related specification:** `RINOVYX-ORDER-FIN-GAP-CLOSURE-001` R0.1.0.

> OFG-00 is a pre-implementation inventory and evidence gate. It does not authorize code changes, tests, database queries, migrations, role/grant/RLS changes, production access, backfill, runtime changes, provider operations, worker activation, merge, release or deployment. No tests or migrations were run while preparing this document.

## 1. Objective

Before any implementation is proposed, freeze the exact repository state and establish a complete source-to-consumer map for the order financial snapshot change. This prevents editing only the obvious order route while missing receipt, commission, exports, background consumers, tests, migration validation or tenant-security boundaries.

The exact-head tree at preparation contained 403 entries and 46 `.cjs` migration files. This is a repository-tree count, not a claim that migrations have been applied to any database.

## 2. Exact-head freeze protocol

At the start of any future authorized OFG-00 session:

1. Fetch PR #177 and record state, draft flag, merged flag, base ref/SHA and head ref/SHA.
2. Confirm PR is Open, Draft and Not Merged. Stop if not.
3. Fetch recursive tree pinned to the exact head; record tree SHA and truncation flag.
4. Fetch every source, test, migration, package/config and workflow file listed below pinned to that same SHA.
5. Compute the source inventory manifest and compare it with the previous baseline. Any changed file, added writer/reader or changed dependency resets the relevant review.
6. Record all workflow run IDs for that exact SHA. Do not inherit green results from a parent or prior SHA.
7. Do not execute a test, migration, script, database query or deployment during this inventory-only gate.

Current preparation head `6184bf499d1df48fec7de5d1392c1c3b889b1b79` is a documentation head. The earlier gap-closure specification was authored against `c4df84ab9cfd252f328fe22edb2b97f4fb8b6772`; before implementation, its source findings must be revalidated against the then-current head. Do not assume that a documentation-only head is still the correct code baseline.

## 3. Required source inventory

### 3.1 Order write and confirmation paths

Mandatory inspection:
- `src/api/rinovyx-order-router.ts`
- `migrations/026_rinovyx_orders.cjs`
- `src/api/rinovyx-authenticated-router.ts`
- Any product/price source consumed by order creation.
- Every caller that creates, updates, confirms, fulfills or cancels an order.

Questions to resolve:
- What exact event freezes an order?
- Can item price or quantity change after confirmation?
- Are all monetary inputs server-authoritative?
- Are there alternate order writers outside the main router?
- Are order state transition and financial snapshot creation able to share one database transaction?
- Which existing columns/check constraints must remain compatible?
- Is a legacy order ever updated by a current write path?

### 3.2 Receipt path

Mandatory inspection:
- `src/api/rinovyx-order-router.ts` — receipt route and all helper functions.
- `migrations/041_rinovyx_order_payment_receipts.cjs`
- `migrations/042_rinovyx_commission_suspension_outbox.cjs`
- `migrations/043_rinovyx_commission_suspension_outbox_guards.cjs`
- `migrations/044_rinovyx_commission_suspension_outbox_claim_guards.cjs`
- `migrations/045_rinovyx_commission_suspension_outbox_lease_tokens.cjs`
- `migrations/046_rinovyx_commission_suspension_outbox_claim_recovery.cjs`

Questions:
- Does receipt amount compare against full customer payable or legacy total?
- Is currency/exponent compared as well as amount?
- Is receipt seller attestation or independently verified provider evidence?
- Is `received_at` database-owned?
- Are receipt rows immutable and idempotent?
- Which outbox rows are produced and who consumes them?
- Is there any active worker/scheduler entrypoint? Do not activate it.

### 3.3 Commission and downstream consumers

Mandatory inspection:
- `src/api/rinovyx-commission-router.ts`
- `src/core/rinovyx-commission-policy.ts`
- `migrations/030_rinovyx_daily_settlement_ledger.cjs`
- `migrations/031_rinovyx_settlement_idempotency_guards.cjs`
- `migrations/032_rinovyx_commission_disputes.cjs`
- `migrations/033_rinovyx_financial_adjustments.cjs`
- `migrations/034_rinovyx_store_commission_rate_rules.cjs`
- `migrations/036_rinovyx_disputed_statement_amounts.cjs`
- `migrations/037_rinovyx_payment_submitter_separation.cjs`
- `src/api/rinovyx-dispute-router.ts`
- `src/api/rinovyx-adjustment-router.ts`
- Every statement/export/admin/read-model consumer of order total or commission base.

Questions:
- Is the commission amount derived from net merchandise only?
- Are discount allocations, tax and shipping excluded/included correctly?
- Is campaign attribution and fulfilled status enforced in the same transaction?
- Is there accepted versioned agreement evidence, not only a rate rule?
- Which data is snapshotted into assessment and ledger provenance?
- Are historical statements immutable?
- Does any read path silently reinterpret legacy total as net merchandise?

### 3.4 Money and tenant boundaries

Mandatory inspection:
- `src/money/iso4217.ts`
- `src/persistence/tenant-transaction.ts`
- Relevant tenant-authentication and membership services.
- Relevant migration RLS policies, grants, triggers and composite foreign keys.
- PostgreSQL integration-test setup and role provisioning.

Questions:
- Is IRR canonical storage and toman display conversion defined exactly?
- Are exponent, denomination and conversion-rule versions snapshotted?
- Is arithmetic integer-only and overflow checked?
- Are tenant IDs derived from authenticated context?
- Are RLS and grants effective under the actual non-owner runtime role?
- Does pooled connection transaction context clear on commit/rollback?
- Are cross-tenant child references impossible?

### 3.5 Tests and CI configuration

Mandatory inspection:
- `test/api/rinovyx-order-router.test.ts`
- `test/api/rinovyx-commission-router.test.ts`
- `test/core/rinovyx-commission-policy.test.ts`
- `test/security/postgres-foundation-migrations.test.ts`
- All other tests found by repository-wide search for order totals, receipts, commission basis, migration ordering and financial ledger.
- `package.json`, lockfile, migration runner configuration and `.github/workflows/*`.

Questions:
- Which tests use fake repositories versus real PostgreSQL?
- Are migrations actually applied in a disposable PostgreSQL CI job?
- Are assertions made using the actual runtime role rather than table owner/superuser?
- Are all migrations included in syntax checks?
- Are duplicate migration prefixes handled deterministically by the pinned runner?
- Are workflow runs green on the exact target SHA?

## 4. Migration inventory control

The tree at preparation contained 46 migration files. Two files share prefix `030_`:
- `migrations/030_rinovyx_daily_settlement_ledger.cjs`
- `migrations/030_rinovyx_lead_conversion_tracking.cjs`

The inventory must not rename or reorder already-applied migrations. Before any migration is authored, verify the pinned node-pg-migrate version, migration filename sorting behavior, migration ledger semantics and existing applied migration history in an authorized disposable/non-production database. The earlier audit identified a manually enumerated syntax-check script that omitted one of these `030_` files; this must be checked against the current head and closed with an automatically discovered migration-file list or equivalent complete proof.

No production migration history or database schema was read during preparation.

## 5. OFG-00 deliverables

The gate is complete only when all of the following are produced and reviewed:

1. Exact PR state/base/head record.
2. Recursive tree manifest pinned to head.
3. Complete order writer/reader/consumer map.
4. Receipt route, trigger and outbox producer/consumer map.
5. Commission assessment/ledger/statement consumer map.
6. Tenant identity, transaction and RLS/grant source map.
7. Money/currency representation map including IRR/toman open questions.
8. Migration inventory with duplicate-prefix and runner findings.
9. Test-to-requirement traceability matrix.
10. Exact-SHA workflow evidence table.
11. Changed-since-baseline report and unresolved questions register.
12. Explicit recommendation: READY FOR IMPLEMENTATION REVIEW or HOLD.

A READY recommendation only means OFG-00 inventory is complete. It is not implementation authorization.

## 6. Required evidence format

For every finding record:
- Exact repository path.
- Exact line/range or symbol.
- Reviewed commit SHA.
- Current behavior (observed source fact).
- Required behavior.
- Gap/risk.
- Affected work package (OFG-01..06).
- Test/verification evidence required.
- Whether evidence is source-only, synthetic test, disposable PostgreSQL or authorized environment evidence.

Do not report a behavior as implemented based only on a test name, design document, TODO, comment or interface declaration. Distinguish implementation from tests that merely mock it.

## 7. Stop conditions

OFG-00 must return HOLD if:
- PR is merged, closed, non-draft or its base/head is not the approved target;
- exact tree cannot be fetched completely;
- any order writer/reader remains unaccounted for;
- migration runner order or duplicate-prefix semantics are unknown;
- a financial amount has ambiguous currency or denomination;
- any RLS/grant claim lacks source and actual-role test evidence;
- CI results are not tied to the exact SHA;
- the inventory would require production access or unapproved execution.

## 8. Authorization gates after OFG-00

OFG-00 completion does not authorize OFG-01. Before the first implementation change, Founder must explicitly authorize a bounded package specifying:
- exact PR/head and target branch;
- files and migration IDs allowed to change;
- non-production environment and synthetic fixture scope;
- permitted test commands and database role;
- forbidden actions and financial side effects;
- rollback/recovery plan;
- expected evidence and stop conditions.

Database role/grant/RLS changes, production access, historical reconciliation/backfill, receipt/commission cutover, provider operations, worker activation and release each require separate authorization. Approval of a specification is not approval of implementation.

## 9. Current status

- OFG-00: **PREPARED, NOT EXECUTED**.
- OFG-01..OFG-06: **NOT STARTED**.
- Production data access: **NOT PERFORMED**.
- Tests/migrations executed by this preparation: **NONE**.
- PR #177: **Open / Draft / Not Merged** at preparation check.
- Financial activation: **NOT READY — RELEASE HOLD**.

**Final disposition:** DRAFT — READ-ONLY PREPARATION — NOT APPROVED FOR IMPLEMENTATION.
