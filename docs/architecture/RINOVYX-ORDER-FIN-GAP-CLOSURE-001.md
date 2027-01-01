> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX Order Financial Gap Closure — Implementation Specification

**Artifact ID:** RINOVYX-ORDER-FIN-GAP-CLOSURE-001  
**Revision:** R0.1.0  
**Status:** DRAFT — IMPLEMENTATION SPECIFICATION ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Repository baseline:** `hamidyaghobi70-beep/infinyx`  
**Reviewed PR head:** `c4df84ab9cfd252f328fe22edb2b97f4fb8b6772`  
**Parent contracts:** `RINOVYX-ORDER-FIN-DATA-001`, `RINOVYX-ORDER-FIN-SCHEMA-DESIGN-001`, `RINOVYX-ORDER-FIN-MIGRATION-PLAN-001`, `RINOVYX-ORDER-FIN-PG-TEST-SPEC-001`  
**Related decisions:** DEC-FIN-01, DEC-FIN-02, DEC-FIN-03, DEC-FIN-04, DEC-FIN-08, DEC-FIN-09, DEC-FIN-10, DEC-SEC-01.

> This document is a task-level implementation specification. It contains no executable SQL or code and grants no implementation, database, security, financial, provider, worker, publication, merge, release or deployment permission. PR #177 must remain Open/Draft/Not Merged.

## 1. Objective

Close the exact-head defect where order financial meaning is collapsed into `subtotal_minor_units = total_minor_units`, while payment receipt and commission consumers interpret that same total differently.

The target must represent, independently and immutably:

1. Merchandise subtotal before discounts.
2. Merchandise discount and deterministic line allocations.
3. Net merchandise amount.
4. Tax, shipping and other typed payable components.
5. Full customer payable amount.
6. Currency, minor-unit exponent, display denomination and conversion-rule snapshot.
7. Evidence completeness and calculation-rule version.

The two downstream amounts must never be conflated:

- **Receipt basis:** full customer payable.
- **Commission basis:** net merchandise only, after DEC-FIN-01 eligibility and DEC-FIN-04 accepted agreement checks.

## 2. Exact-head evidence baseline

The following source locations were inspected at the reviewed SHA:

| Source | Current behavior | Required target |
|---|---|---|
| `migrations/026_rinovyx_orders.cjs` | Order check requires total equal subtotal; deferred consistency check compares item sum to subtotal | Preserve legacy columns; add an independent immutable financial snapshot and its own constraints |
| `src/api/rinovyx-order-router.ts` | Order creation derives subtotal from product line totals and inserts the same value into total; draft update recalculates legacy subtotal | Confirmation transaction must create snapshot from server-authoritative order data and typed component evidence |
| `migrations/041_rinovyx_order_payment_receipts.cjs` | Receipt trigger matches amount to `orders.total_minor_units` | Receipt trigger must validate against COMPLETE snapshot customer payable |
| `src/api/rinovyx-order-router.ts` receipt route | Authenticated tenant operation inserts seller full-payment attestation; database owns `received_at`; outbox is dormant | Keep seller-attestation semantics and DB-owned time; change the authoritative amount source only after separately approved cutover |
| `src/api/rinovyx-commission-router.ts` | Assessment reads `orders.total_minor_units` into `eligible_net_minor_units`; requires fulfilled, campaign and receipt; obtains effective rate rule | Shadow-read snapshot net merchandise; later cutover only with accepted versioned agreement and separate authorization |
| `migrations/034_rinovyx_store_commission_rate_rules.cjs` | Versioned rate rules exist | Do not treat a rate row as proof of store agreement acceptance |

No historical customer order, receipt, assessment or ledger record may be rewritten to manufacture missing components.

## 3. Implementation work packages

### OFG-00 — Freeze exact-head inventory

**Purpose:** establish the actual change surface before coding.

Tasks:
- Re-read current PR head/base/status; stop if the head differs from this specification's baseline until this document is reconciled.
- Enumerate every order writer, confirmation transition, item mutation, receipt writer/trigger, commission reader, statement/export/admin consumer and related test.
- Enumerate all migrations and verify the exact runner/configuration/lockfile version.
- Inspect migration history and schema only in an explicitly authorized non-production environment.
- Confirm every migration file is included in syntax checks; close the manually enumerated migration-check omission for the second `030_` file.
- Confirm duplicate `030_` ordering using the pinned runner; do not rename existing migrations.

**Exit evidence:** exact-head source map, migration manifest, runner version, non-production schema inventory and consumer dependency graph. No production access.

### OFG-01 — Additive snapshot persistence

**Purpose:** add the financial authority without reinterpreting existing order columns.

Logical structures:
- One snapshot header per confirmed order.
- Item-level gross/discount/net allocation rows.
- Typed charge component rows for tax, shipping and other payable charges.
- Explicit completeness state and schema/calculation-rule version.
- Currency/exponent and display-denomination/conversion-rule snapshot.

Required constraints:
- Tenant/order composite identity and one-snapshot-per-order uniqueness.
- Tenant-consistent foreign keys to order and order items.
- Every confirmed new order has exactly one COMPLETE snapshot.
- No floating point; checked integer arithmetic only.
- Child component sums reconcile exactly to header totals.
- Explicit zero is evidence-backed and distinct from missing.
- Confirmed snapshots and child evidence are immutable.
- RLS ENABLE + FORCE and least-privilege grants, subject to separate security/database authorization.

**Exit evidence:** additive migration applies in a disposable PostgreSQL database; catalog/constraints/triggers/grants are inspected; rollback/forward-recovery strategy is proven without deleting legacy financial evidence.

### OFG-02 — Deterministic calculation and confirmation transaction

**Purpose:** ensure snapshot truth is server-owned and atomic.

Required transaction sequence:
1. Authenticate actor and active membership; derive tenant from server context.
2. Lock draft order and authoritative product/order inputs.
3. Validate all quantities, prices, currencies and policy versions.
4. Calculate gross merchandise lines using checked integer arithmetic.
5. Allocate merchandise discount deterministically, using a versioned algorithm and stable tie-break key.
6. Calculate net merchandise, typed charges and full customer payable.
7. Insert snapshot header, allocations and typed charge evidence.
8. Validate every equation and completeness condition.
9. Transition order to confirmed and append audit evidence in the same transaction.
10. Commit atomically.

A failure at any step must leave no confirmed order with a missing/partial snapshot. Client-supplied totals must not be authoritative.

**Exit evidence:** PostgreSQL transaction tests demonstrate all-or-nothing behavior, deterministic allocation and duplicate/concurrent confirmation safety.

### OFG-03 — Receipt shadow compatibility

**Purpose:** establish the future full-payable comparison without changing receipt behavior prematurely.

Tasks:
- Compare current receipt validation against the proposed snapshot payable in a side-effect-free shadow path.
- Require a COMPLETE snapshot and exact currency/exponent match for the proposed new path.
- Preserve one full-payment seller attestation per order under current V0.1 policy.
- Preserve database-owned `received_at`, idempotency and immutable receipt evidence.
- Report every variance; do not accept, reject, rewrite or post a financial event based only on shadow results.

**Exit evidence:** synthetic cases prove payable includes net merchandise + tax + shipping + other payable charges; no shadow receipt is inserted and no current receipt history is changed.

### OFG-04 — Commission shadow basis

**Purpose:** prove DEC-FIN-02 before changing commission posting.

Tasks:
- Read only COMPLETE snapshot net merchandise amount.
- Preserve fulfilled status, auditable campaign attribution and full receipt requirements.
- Require effective accepted versioned store agreement; a rate rule alone is insufficient.
- Preserve commission rate snapshot, snapshot ID/version, receipt reference, attribution and fulfillment evidence in the assessment provenance.
- Compare shadow commission against current total-based calculation and explain differences by discount, tax, shipping, other charges or incomplete evidence.
- Do not create assessments, ledger entries or settlement rows in shadow mode.

**Exit evidence:** zero unexplained variance in synthetic/approved non-production cases; tax/shipping/other charges are excluded, merchandise discount reduces the base, and all eligibility gates fail closed.

### OFG-05 — Historical classification and reconciliation

**Purpose:** protect legacy financial history.

Tasks:
- Use the approved source hierarchy and reconciliation protocol.
- Classify historical records as COMPLETE, RECONSTRUCTABLE_WITH_REVIEW, LEGACY_UNRECONSTRUCTABLE, CONFLICTED, NON_FINANCIAL_OR_DRAFT or DUPLICATE_OR_SUPERSEDED as applicable.
- Never infer zero from missing columns, apply current prices/tax/rates retroactively, or relabel legacy total as net merchandise.
- Produce deterministic dry-run evidence with source provenance and tenant/currency control totals.
- Keep backfill separately gated and additive/idempotent.

**Exit evidence:** every proposed complete record is source-traceable; all exceptions are explicitly classified; no unexplained variance; dry-run has zero financial side effects. This work package does not authorize production reads or backfill.

### OFG-06 — Independent consumer cutovers

Receipt and commission are separate operational gates.

**Receipt cutover:** only after OFG-00..03 acceptance and separate Founder authorization. New receipt validation uses snapshot customer payable. Historical receipt evidence remains immutable.

**Commission cutover:** only after OFG-00..05 acceptance and separate Founder authorization. New assessments use snapshot net merchandise plus accepted agreement evidence. Historical assessments/ledger entries remain immutable; corrections use linked append-only adjustments.

No combined flag or implicit coupling is permitted.

## 4. Acceptance matrix

| ID | Scenario | Required outcome |
|---|---|---|
| OFG-ACC-01 | No discount, no additional charges | Net merchandise equals subtotal; payable equals net |
| OFG-ACC-02 | Partial/full merchandise discount | Allocations sum exactly; net cannot be negative |
| OFG-ACC-03 | Discount remainder across multiple lines | Stable deterministic tie-break and exact sum |
| OFG-ACC-04 | Tax and shipping present | Included in payable, excluded from commission base |
| OFG-ACC-05 | Other typed payable charge | Included in payable only under explicit component rule |
| OFG-ACC-06 | Missing tax/shipping evidence | Snapshot incomplete; no silent zero |
| OFG-ACC-07 | Explicit verified zero component | Accepted as known zero |
| OFG-ACC-08 | Wrong currency/exponent | Rejected before confirmation |
| OFG-ACC-09 | IRR exponent zero / toman display | Exact integer 10:1 conversion; no float |
| OFG-ACC-10 | Integer overflow | Transaction rejected; no partial snapshot |
| OFG-ACC-11 | Receipt equals full payable | Accepted only on authorized receipt path |
| OFG-ACC-12 | Receipt equals merchandise-only amount when charges exist | Rejected |
| OFG-ACC-13 | Commission after fulfillment and campaign attribution | Base equals net merchandise only |
| OFG-ACC-14 | Organic/unattributed or unfulfilled order | No commission assessment |
| OFG-ACC-15 | Missing/inactive/unaccepted agreement | Fail closed |
| OFG-ACC-16 | Duplicate confirmation/receipt/assessment | No duplicate financial effect |
| OFG-ACC-17 | Cross-tenant snapshot/child reference | Rejected under actual non-production role |
| OFG-ACC-18 | Direct update/delete of confirmed snapshot | Rejected |
| OFG-ACC-19 | Legacy aggregate-only order | No invented components; classify unreconstructable |
| OFG-ACC-20 | Crash before confirmation commit | No confirmed order or partial snapshot |
| OFG-ACC-21 | Shadow execution | No receipt, assessment, ledger or statement write |
| OFG-ACC-22 | Restore/replay | Immutable evidence and links preserved |

All tests must use synthetic fixtures or explicitly authorized non-production data. No tests are run by this specification.

## 5. Critical dependency order

`OFG-00 → OFG-01 → OFG-02 → OFG-03 → OFG-04 → OFG-05 → independent receipt/commission cutover gates`

OFG-03 and OFG-04 may be developed as isolated read-only shadow consumers only after the snapshot contract and synthetic test fixtures are stable. They must not write financial effects.

## 6. Stop conditions

Stop the affected work package and return for review if:
- exact PR head/base changes and the specification has not been reconciled;
- any source record cannot prove a component value or currency;
- a confirmed order lacks a COMPLETE snapshot;
- snapshot arithmetic, allocation or currency invariants fail;
- migration history differs from repository manifest;
- RLS/grants or tenant transaction context cannot be proven under actual roles;
- receipt/commission consumer has an untracked reader/writer;
- a shadow path creates a financial side effect;
- a proposed correction requires editing/deleting posted history;
- legal/accounting component treatment is unresolved.

## 7. Authorization boundaries

This specification grants no permission to:
- modify source code, SQL, migrations, schema, constraints, triggers or tests;
- execute tests, migrations, database queries, backfills or production data reads;
- change roles, grants, RLS, security policies or secrets;
- alter receipt acceptance, commission assessment/posting, agreements or rates;
- connect/select providers, collect/refund/transfer money or perform paid tests;
- activate workers/schedulers/outbox consumers or automatic suspension;
- publish prices/terms, onboard customers, mark PR ready, merge, release or deploy.

Each activity requires its own explicit Founder authorization, exact scope, environment, evidence and rollback/recovery plan. DEC-FIN-01..10 and DEC-SEC-01 remain policy/design approvals, not implementation permission.

## 8. Final disposition

**DRAFT — IMPLEMENTATION SPECIFICATION ONLY — NOT APPROVED FOR IMPLEMENTATION.**

The existing schema design, data contract, migration plan, PostgreSQL test specification and reconciliation protocol remain the governing parent documents. This artifact only translates their requirements and the exact-head source findings into a traceable task plan. Financial readiness remains NOT ESTABLISHED / RELEASE HOLD. PR #177 must remain Open/Draft/Not Merged.


## OFG-02 design decomposition addendum (R0.2.0)

The detailed OFG-02 architecture, acceptance matrix and implementation work package are registered as:
- `RINOVYX-ORDER-FIN-OFG-02-DESIGN-001`
- `RINOVYX-ORDER-FIN-OFG-02-TEST-SPEC-001`
- `RINOVYX-ORDER-FIN-OFG-02-WORK-PACKAGE-001`

The detailed design specifies checked integer arithmetic, deterministic discount allocation using a proposed largest-remainder method with immutable order-item ID tie-break, explicit evidence states for tax/shipping/other components, full payable vs net-merchandise separation, and all-or-nothing order confirmation. It defines 36 synthetic acceptance cases and property-based invariants.

Implementation prerequisites are not closed: migration 026's subtotal=total constraint, migration 047's legacy-only validator, canonical currency and IRR/toman denomination, discount stacking and rounding, tax legal treatment, shipping evidence and other-charge policy. These must be resolved before implementation. No code, migration, tests, database operations or financial consumer changes are authorized by this addendum.

**Disposition:** DRAFT — DESIGN DECOMPOSITION ONLY — NOT APPROVED FOR IMPLEMENTATION. PR #177 remains Open/Draft/Not Merged.
