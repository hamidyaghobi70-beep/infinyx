# RINOVYX OFG-00 — Exact-Head Inventory Execution Report

**Artifact ID:** RINOVYX-ORDER-FIN-OFG-00-EXEC-001  
**Revision:** R0.1.0  
**Status:** READ-ONLY EXECUTION COMPLETE — IMPLEMENTATION HOLD  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**PR:** #177 — Open / Draft / Not Merged  
**Exact HEAD:** `20d47d5eb6842ee7e2d4dce3fe6fa688e5c6cae9`  
**Base SHA:** `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`  
**Tree:** 404 entries; recursive response not truncated.  
**Related specification:** `RINOVYX-ORDER-FIN-GAP-CLOSURE-001` R0.1.0 and `RINOVYX-ORDER-FIN-OFG-00-001` R0.1.0.

> This report records repository-source inspection and existing exact-SHA CI evidence only. No source code, SQL, migration, test, database record, role, grant, RLS policy, provider, worker, scheduler, customer or financial operation was changed or executed by this review. CI jobs described below are existing GitHub Actions runs, not tests run manually by this review.

## 1. Executive disposition

**OFG-00: READ-ONLY INVENTORY EXECUTED.** The primary order creation/update/confirmation, seller receipt, commission assessment, currency, tenant transaction, migration and CI paths were inspected at one exact SHA.

**Implementation disposition: HOLD.** The source confirms that the order financial representation still cannot distinguish merchandise subtotal from full customer payable, discounts, tax, shipping or other charges. Receipt and commission consumers both rely on the legacy total. The repository's existing tests prove order lifecycle and selected tenant-security behavior, but do not provide a dedicated end-to-end receipt-to-commission acceptance path. The commission agreement acceptance workflow required by DEC-FIN-04 is not established by the inspected runtime.

This report is not a release approval, implementation approval or evidence of financial readiness.

## 2. Exact-head and CI evidence

At the time of inspection:
- PR #177 state: `open`.
- Draft: `true`.
- Merged: `false`.
- Base SHA: `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`.
- Head SHA: `20d47d5eb6842ee7e2d4dce3fe6fa688e5c6cae9`.
- Recursive Git tree: 404 entries, `truncated=false`.
- Migration files matching `migrations/*.cjs`: 46.

Exact-head workflows:
- CI run [#48442443685](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48442443685): **success** on the exact HEAD.
- RINOVYX Browser E2E run [#48442443690](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/48442443690): **success** on the exact HEAD.
- CI included successful OS/Node verification jobs, PostgreSQL RLS integration, dependency security audit, and Keycloak/PostgreSQL interoperability. The PostgreSQL integration job applied migrations to its disposable PostgreSQL service and completed successfully.

These results validate the CI jobs that ran on this SHA; they do not establish financial acceptance, production readiness, provider integration, customer billing readiness or correctness of untested financial paths.

## 3. Order write and lifecycle map

### 3.1 Main source paths

- `src/api/rinovyx-order-router.ts` — blob `77239e8d580ecefc72247311a700d81994e2c464`.
  - `serialize`: lines 76–85.
  - Create order: lines 190 onward.
  - Update draft order: lines 283 onward.
  - Seller payment receipt: lines 405 onward.
  - Confirm/fulfill/cancel transition: lines 524–573.
- `migrations/026_rinovyx_orders.cjs` — blob `13d297fbbf7f3ad932e2162936f38343c8a76a8d`.
  - `orders` table: lines 7 onward.
  - Subtotal/total columns: lines 14–15.
  - Amount equality constraint: lines 25–28.
  - `order_items`: lines 38 onward.
  - Tenant RLS policies: lines 186 onward.

### 3.2 Observed behavior

1. Order creation reads the store currency and product prices from tenant-scoped rows, calculates line totals with integer arithmetic, and inserts `subtotal_minor_units` and `total_minor_units` with the same value.
2. Draft update recalculates the merchandise amount and writes that same value to both columns.
3. Migration 026 enforces `total_minor_units = subtotal_minor_units`. The database cannot currently represent a distinct customer payable amount.
4. The API serializer emits `total` by formatting `subtotal_minor_units`; it does not read a separately persisted total.
5. The request schema does not accept discount, tax, shipping or other charge components.
6. Confirmation changes lifecycle state and timestamp; the API blocks later draft edits. Existing item snapshots are retained.

### 3.3 Consequence

The current order model is coherent only for the narrow case where payable equals undiscounted merchandise subtotal. It does not implement the financial snapshot required by DEC-FIN-02 for cases involving discounts or separately identified tax/shipping. The target must preserve both:
- full payable amount for customer receipt evidence; and
- net merchandise amount actually collected as the commission basis.

These amounts must not be represented by one overloaded total field.

## 4. Receipt path map

- API: `src/api/rinovyx-order-router.ts`, receipt route begins at line 405.
- Schema/guards: `migrations/041_rinovyx_order_payment_receipts.cjs`, blob `e453b09f14a434cdba927cb790a2f63ab58e357c`.
  - Receipt table: lines 5–24.
  - Validation trigger: lines 27–56.
  - Immutable update/delete trigger: lines 59–68.
  - RLS and grants: lines 71–82.

Observed:
1. The route accepts only an idempotency key; the seller cannot supply an amount or payment-confirmed flag.
2. It accepts confirmed or fulfilled orders and reads `orders.total_minor_units`.
3. The database owns `received_at` via `clock_timestamp()`.
4. The receipt trigger verifies amount, currency and exponent against the order total.
5. The receipt is explicitly a seller assertion (`seller_full_payment`), not independent bank/provider verification.
6. Receipt records are immutable and tenant-scoped.
7. A receipt creates a durable outbox item due at `received_at + 24 hours`; inserting it does not start a worker.

Consequence: receipt amount currently means the legacy order total, which is forced equal to merchandise subtotal. Once the order has shipping/tax/discount components, the receipt must use the full payable snapshot, not the commission-eligible net merchandise amount.

## 5. Commission path map

- API: `src/api/rinovyx-commission-router.ts`, blob `9109b1218f0267b4a09c7f87b470d916d1e95d51`.
  - Assessment route: line 126 onward.
  - Order query reads `total_minor_units`: lines 145–153.
  - Eligibility checks: lines 155–157.
  - Receipt requirement: lines 170–178.
  - Rate rule selection and commission base: lines 180–188.
- Rate rules: `migrations/034_rinovyx_store_commission_rate_rules.cjs`, blob `859e6ec25f2a551c3aa70f84810b3afb33ed0046`.
- Assessment/settlement ledger: `migrations/030_rinovyx_daily_settlement_ledger.cjs`.

Observed:
1. Assessment requires a fulfilled order, a fulfillment timestamp and campaign attribution.
2. Assessment requires a persisted seller receipt event.
3. It selects the effective tenant rate rule and fails closed if none exists.
4. It derives `eligible_net_minor_units` from `orders.total_minor_units`.
5. A unique tenant/order assessment prevents a second assessment row for the same order.
6. Merchant self-service rate mutation is disabled; the API returns `commission_rate_operation_not_available`.
7. Rate rules are versioned and protected from mutation, but the inspected runtime does not demonstrate the complete DEC-FIN-04 lifecycle of a versioned agreement, authorized approval and store acceptance.

Consequence: commission basis is currently the legacy total. It cannot safely remain the basis after full payable begins to include non-commissionable shipping/tax or discounts. The future commission consumer must read the immutable net-merchandise snapshot and bind the assessment to the effective, accepted agreement version.

## 6. Outbox and suspension boundary

Relevant source:
- `migrations/042_rinovyx_commission_suspension_outbox.cjs` through `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs`.
- `src/api/rinovyx-suspension-router.ts`, blob `47c7648f3a1788deb18408ef50687323d4dfb534`.
- `test/security/postgres-rls.integration.test.ts`, blob `c8ff38a728a055b2cc5d673ad0738ea926b0b3d8`.

Observed:
1. The suspension router describes manual owner-authorized operations and explicitly states that it does not start a scheduler or background worker.
2. The source tree contains the order, commission and suspension API routers, but no commission outbox worker/scheduler source module or package script was identified.
3. PostgreSQL RLS integration asserts that `infinyx_app` can INSERT into the suspension outbox but cannot SELECT, UPDATE or DELETE it.
4. The same integration verifies forced RLS and tenant-scoped policy expressions for the outbox.
5. The database contains guarded claim/recovery functions, but database functions alone are not an active worker and the app role is not granted outbox lifecycle access.

This is consistent with DEC-FIN-09: automatic suspension remains prohibited for V0.1. The outbox remains dormant; no worker activation is authorized.

## 7. Tenant security and money representation

### Tenant transaction
- `src/persistence/tenant-transaction.ts`, blob `c00886cb8dfc7be118afa501e39bd8a38524758c`.
- Transaction setup binds `app.tenant_id` with transaction-local `set_config`, verifies active membership, commits/rolls back and releases the pooled client.
- `migrations/026` enables and forces RLS for orders and applies tenant-scoped policies.
- Exact-head CI's PostgreSQL RLS job passed using a disposable PostgreSQL service and a provisioned least-privilege runtime role.

This is meaningful non-production evidence for the tested tenant-security paths. It does not prove every new financial table, future snapshot table or production grant configuration before those are added and tested.

### Currency
- `src/money/iso4217.ts`, blob `fed4c0c2acac5b4e7295bd34b255b67f267c56d9`.
- Currency metadata and minor-unit exponents are resolved through Node ICU/CLDR; mismatched exponents fail closed.
- The inspected module does not define a dedicated IRR↔toman conversion rule or immutable 10:1 denomination snapshot.
- The order schema persists currency code and exponent, but a full toman display/canonical conversion contract remains open for financial acceptance.

## 8. Test and CI coverage map

### Existing relevant tests
- `test/api/rinovyx-order-router.test.ts`, blob `85c8213eb2a0e269a0e7e57fc84dafb628bfabdb`: three API-boundary/create-attribution tests using a fake pool.
- `test/security/postgres-rls.integration.test.ts`, blob `c8ff38a728a055b2cc5d673ad0738ea926b0b3d8`: real PostgreSQL tenant-isolated order lifecycle test (around lines 904–1008), plus outbox RLS/grant checks.
- `test/api/rinovyx-commission-router.test.ts`, blob `9b8129698e6f40659f83656d2108ea5f86ef5420`: boundary tests; no positive PostgreSQL commission-assessment flow.
- `test/core/rinovyx-commission-policy.test.ts`: pure commission arithmetic/policy tests.
- Test tree has no dedicated order-payment-receipt test file or dedicated end-to-end receipt→commission assessment integration test.

### CI caveat
- `package.json` blob `ff038b0bc38d98f9fb1d5b8ed5b1e5c1e33412de`, script `db:migrate:check` at line 17, explicitly enumerates migration files and omits `migrations/030_rinovyx_lead_conversion_tracking.cjs`.
- The exact-head PostgreSQL CI job did run `npm run db:migrate:up` against its disposable PostgreSQL database and passed. Thus the CI run provides evidence that the migration runner applied the migration set in that environment, while the separate explicit syntax-check script still does not enumerate every migration file.
- A passing CI run does not close missing receipt/commission business-flow tests or establish production readiness.

## 9. Findings and work-package mapping

| ID | Finding | Severity | Work package |
|---|---|---|---|
| OFG-F01 | Subtotal and total are constrained and written equal; no typed discount/tax/shipping/other charge snapshot | Critical | OFG-01, OFG-02 |
| OFG-F02 | API serializer exposes total from subtotal; no independent payable field | High | OFG-01, OFG-02 |
| OFG-F03 | Receipt route/trigger use legacy total as full-payment amount | Critical | OFG-03, OFG-06 |
| OFG-F04 | Commission assessment uses legacy total as net-merchandise basis | Critical | OFG-04, OFG-06 |
| OFG-F05 | Effective rate rules exist, but accepted versioned store agreement workflow is not evidenced | High | OFG-04 |
| OFG-F06 | No dedicated receipt→commission PostgreSQL acceptance flow is present in the inspected test tree | High | OFG-03, OFG-04, OFG-06 |
| OFG-F07 | Outbox has database claim/recovery guards but no worker module/script; app role cannot read or transition jobs | Informational / expected HOLD | Separate future authorization; V0.1 auto-suspension prohibited |
| OFG-F08 | IRR/toman conversion snapshot is not closed in the inspected money module | High | OFG-01, OFG-02 |
| OFG-F09 | Migration syntax-check script omits the second `030_` migration, though exact-head disposable PostgreSQL migration application passed | Medium | OFG-00 follow-up / CI hygiene |

## 10. OFG-00 deliverable status

| Deliverable | Status |
|---|---|
| Exact PR/base/head freeze | Complete |
| Complete recursive tree record | Complete |
| Primary order writer/lifecycle map | Complete |
| Receipt route/schema/trigger map | Complete |
| Commission assessment/rate/ledger map | Complete |
| Outbox/suspension boundary map | Complete |
| Tenant transaction and tested RLS evidence | Complete for inspected paths |
| Currency and IRR/toman gap map | Complete for inspected module |
| Migration inventory and duplicate-prefix review | Complete |
| Test-to-requirement gap map | Complete for inspected tests |
| Exact-SHA CI evidence | Complete |
| Exhaustive repository-wide mapping of every possible read-only report/export consumer | Not proven; re-run exact search when implementation baseline is authorized |

Because the last item is not proven exhaustive, OFG-00 is recorded as **EXECUTED WITH A BOUNDED INVENTORY**, not as an unconditional implementation-ready pass.

## 11. Required next sequence

1. Keep PR #177 Open / Draft / Not Merged.
2. Before any code change, refresh the exact PR head and rerun the consumer search against that exact SHA.
3. Founder authorization is required for OFG-01 implementation. The initial bounded scope should be limited to the additive immutable order financial snapshot schema and its write/confirmation path in a non-production environment with synthetic fixtures.
4. Receipt shadow (OFG-03) and commission shadow (OFG-04) must remain side-effect-free and separate from cutover.
5. No historical backfill, production data access, provider/payment action, commission rate activation, outbox worker activation, auto-suspension, financial cutover, publication, merge, release or deployment is included in OFG-01 authorization.
6. Receipt and commission cutovers remain separate, independently gated Founder decisions after exact-head acceptance evidence.

## 12. Final status

- OFG-00: **READ-ONLY EXECUTION COMPLETE — BOUNDED INVENTORY**.
- Implementation readiness: **HOLD**.
- OFG-01..OFG-06: **NOT EXECUTED**.
- CI: **SUCCESS** on exact HEAD.
- Browser E2E: **SUCCESS** on exact HEAD.
- Production data/database access: **NOT PERFORMED**.
- Manual test/migration execution by this review: **NONE**.
- PR #177: **OPEN / DRAFT / NOT MERGED**.

**Final disposition:** ORDER FINANCIAL SNAPSHOT GAP REMAINS OPEN — NOT READY FOR CUSTOMER BILLING OR FINANCIAL ACTIVATION.
