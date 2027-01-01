> **JANUARY 2027 SUPERSESSION NOTICE — RECEIPT/COMMISSION COMPATIBILITY.** This December OFG-02 compatibility design preserves existing receipt and commission consumers. The current approved model requires seller commission assessment at seller acceptance, independent of buyer-to-seller payment receipt. Migration 049's receipt prerequisite must therefore be replaced through a separately reviewed, versioned cutover; do not treat this plan's unchanged-consumer boundary as current authorization. Preserve its immutable snapshot, tenant isolation and migration-safety ideas only after review. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX OFG-02 — Compatibility and Atomic Confirmation Plan

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001`
- Revision: `R0.4.0`
- Status: `IMPLEMENTATION DESIGN — NOT A DATABASE MIGRATION — NOT APPROVED FOR EXECUTION`
- Branch: `feature/rinovyx-ofg-02-calculation-engine`

## 1. Purpose and hard boundaries

This plan defines how OFG-02 can evolve OFG-01 without weakening existing database guarantees. It is design documentation only. It does not authorize SQL execution, database operations, RLS/grant changes, test execution, production data access, backfill, financial posting, cutover, merge or release.

Existing protections remain in force:
- Migration 026 requires `orders.total_minor_units = orders.subtotal_minor_units`.
- Migration 047 accepts `legacy-subtotal-only-v1` only when additional components are zero and payable equals merchandise subtotal.
- OFG-01 snapshots are immutable.
- Existing order, receipt and commission consumers remain unchanged until a separately approved cutover.

## 2. Compatibility strategy

Do not reinterpret legacy columns. Keep `orders.subtotal_minor_units` and `orders.total_minor_units` as the legacy subtotal-only representation while existing code depends on their equality.

The OFG-02 financial snapshot may become authoritative only for orders created and confirmed through the new versioned path after a reviewed compatibility migration and separately authorized cutover. Historical snapshots are not rewritten or backfilled.

Proposed version label: `ofg-02-deterministic-v1`, pending final schema/version approval. Unknown versions and mixed legacy/OFG-02 representations must fail closed.

## 3. Forward-only schema sequence

### Migration A — additive evidence schema

Proposed child evidence structures:
- Item allocations: one row per order item, linked by tenant/order/snapshot.
- Charge components: typed component, explicit state, amount/payable classification, currency/exponent, evidence and policy version.
- Calculation audit evidence: calculation and policy versions, input/output digests, actor/correlation and timestamp.

Add only the header metadata needed to identify completeness, algorithm and policy provenance. Use composite tenant/order/snapshot relationships and exact reconciliation constraints. Preserve one snapshot per tenant/order.

RLS and grants for every new OFG-02 table remain excluded. They require separate explicit Founder authorization before executable migration preparation or application. Existing-table RLS/grants must not be altered.

### Migration B — versioned validator evolution

Use a reviewed forward-only migration. Do not edit migration 047 in place. The migration must preserve the existing trigger/immutability/confirmation guarantees and install a version-aware validator.

**Legacy branch — `legacy-subtotal-only-v1`:**
- Preserve the existing checks and outcomes unchanged.
- Require draft order, tenant match, currency/exponent match, snapshot merchandise subtotal equal to legacy order subtotal, payable equal to legacy order total, all additional components zero, and the existing equality assumptions.
- Do not relax legacy behavior to accommodate OFG-02.

**OFG-02 branch — `ofg-02-deterministic-v1`:**
- Require the same tenant/order identity, draft-state and currency/exponent protections.
- Do not compare OFG-02 gross merchandise or customer payable directly to legacy `orders.subtotal_minor_units` / `orders.total_minor_units`; those columns remain the legacy subtotal-only compatibility representation.
- Require exact reconciliation between the snapshot header, every item-allocation row and every charge-component row.
- Require the sum of item gross amounts, discounts and net merchandise to reconcile exactly.
- Require customer payable to reconcile from net merchandise plus payable tax, shipping and other components, under the explicit component-state rules.
- Require all required component classifications to be complete and evidence-backed. UNKNOWN, CONFLICTED, absent-required or unsupported states reject confirmation; never infer zero.
- Require currency and exponent equality across order, header, allocations and components.
- Reject duplicate, orphaned, cross-tenant, cross-order, mixed-version or malformed evidence.
- Reject unknown calculation versions and policy versions.
- Retain snapshot immutability, one-snapshot-per-order uniqueness, draft-only creation and confirmation gating.

**Atomic validation timing:** child evidence must be present when the versioned header is validated. The implementation design must choose and prove one transaction-safe ordering: either create child rows first with appropriately deferred parent references and insert the header last, or use a transaction-deferred finalization validator. A normal immediate header INSERT trigger cannot validate child rows that have not yet been inserted. Do not introduce a mutable “complete” update to the immutable OFG-01 snapshot row. The final mechanism must reject commit if any required child evidence is missing.

**Trigger replacement caution:** determine from migration 047 whether the existing trigger can safely retain its binding while its function is replaced, or whether a forward-only drop/recreate is required. Preserve trigger timing, event coverage, security-definer behavior, fixed search path, tenant-context checks, row locking, exception behavior and all confirmation guards. This is a design decision for code review, not an instruction to execute DDL.

### Migration C — legacy order constraint compatibility

Do not drop migration 026's equality check as a shortcut. Keep legacy order columns equal and unchanged for existing writers/readers. Store the OFG-02 payable amount in the immutable versioned snapshot only.

Before considering any change to migration 026, inventory every order writer, reader, trigger, receipt path, commission consumer and test fixture that relies on equality. If a schema-level change is later proven unavoidable, propose a narrowly scoped version-aware constraint in a separate review. It must retain bounded/nonnegative legacy values and prevent confirmation without a valid snapshot. No such change is currently approved.

## 4. Atomic confirmation transaction

The future server path must:
1. Lock the tenant-scoped order and require `draft`.
2. Load order items and trusted price snapshots under the same tenant.
3. Load explicit, effective, versioned discount instructions; reject ambiguous stacking.
4. Load explicit tax/shipping/other evidence; never infer zero.
5. Call the pure OFG-02 kernel with canonical integer minor-unit values.
6. Verify exact item, discount, component and payable reconciliation.
7. Persist all child evidence and the versioned snapshot header in the validator-compatible order.
8. Allow the database validator to verify the complete evidence set within the same transaction.
9. Perform the order status transition only after successful snapshot validation.
10. Append required security audit evidence in the same transaction and commit.

Any failure must roll back all writes and leave the order draft. Concurrent confirmations must serialize on the order lock. The unique tenant/order snapshot key prevents duplicate snapshots. A retry after commit must return the existing immutable snapshot and must not calculate or persist a second one. Idempotency-key design remains a separate requirement before API exposure.

## 5. Consumer compatibility

The current order read model prefers snapshot payable where present, with legacy subtotal fallback. The current confirmation route still creates only a legacy snapshot. The receipt path reads `orders.total_minor_units`, not the OFG-02 snapshot.

OFG-02 implementation must not silently redirect receipt, commission, billing, ledger, payment or settlement consumers. OFG-02 commission-eligible merchandise is calculation output only; it does not post, accrue, settle or collect commission. Each consumer migration requires its own compatibility review and Founder authorization.

## 6. Rollback and recovery

Schema evolution is forward-only where immutable financial evidence is involved. Never delete or rewrite snapshots to roll back application code. Deploy schema/validator before application code; keep the new path disabled until separately authorized synthetic tests and independent review pass. Retain the legacy path.

If calculation or persistence fails, retain no partial financial evidence and leave the order draft. Do not repair immutable rows; any correction must use separately approved append-only evidence.

## 7. Acceptance checklist

- [ ] All migration 026/047 dependencies inventoried.
- [ ] Legacy validator behavior regression-mapped and preserved.
- [ ] Versioned OFG-02 header/child reconciliation formally specified.
- [ ] Validator timing/order proves child evidence is complete at commit.
- [ ] Trigger security, tenant context, locking and confirmation behavior preserved.
- [ ] New-table RLS/grants separately approved and tested with the actual app role.
- [ ] Atomic confirmation and concurrent retry semantics reviewed.
- [ ] Receipt/commission consumers proven unchanged.
- [ ] Synthetic PostgreSQL tests separately authorized and passed.
- [ ] Independent audit completed against exact commit.
- [ ] Founder cutover approval recorded separately.

## 8. Repository inspection — current blockers

Read-only inspection confirms:
- Order creation and draft updates maintain legacy `subtotal_minor_units` and `total_minor_units` as the same merchandise subtotal.
- Current confirmation locks the draft order and inserts `legacy-subtotal-only-v1` with discount, tax, shipping and other charges zero.
- Migration 047 checks snapshot payable and merchandise subtotal against legacy order columns before its legacy-version special case.
- Receipt recording reads `orders.total_minor_units`.
- Order read models already prefer snapshot payable when a snapshot exists.

Therefore the current validator rejects a non-legacy OFG-02 snapshot with discounts or payable charges. Importing the kernel into the current confirmation handler without schema/validator evolution and trusted inputs would be incorrect. No such partial integration has been made.

## 9. Required sequence and authorization gates

1. Complete the additive schema/validator design and review it against the exact migration 026/047 source.
2. Obtain separate Founder authorization for RLS and least-privilege grants on each new OFG-02 table before preparing an executable migration that includes those controls.
3. Implement the forward-only migration and trusted-input adapter only within the existing non-production implementation authorization; do not apply it to any database.
4. Keep confirmation disabled until tests are separately authorized and pass, and independent review is complete.
5. Treat receipt/commission consumers and cutover as separate workstreams with separate authorization.

**Disposition: DESIGN ONLY. No SQL migration, database operation, access-control change or cutover is included.**


## 10. Exact-head consumer split and source-audit addendum — 2026-12-10

The exact-head read-only audit is recorded in `RINOVYX-ORDER-FIN-OFG-02-SOURCE-AUDIT-001.md`.

A critical read/write mismatch must be treated as a hard cutover blocker:

- Order GET/list serialization selects snapshot `payable_total_minor_units` when a snapshot exists.
- The confirmation route currently writes only `legacy-subtotal-only-v1`.
- The payment-receipt route and migration 041 validate against `orders.total_minor_units`.
- The commission assessment route reads `orders.total_minor_units` as its eligible base, subject to fulfillment, campaign, receipt and rate checks.

If an OFG-02 snapshot with a payable amount different from the legacy subtotal is inserted before the consumers are migrated, the read API could show one payable amount while receipt and commission continue using another. The new snapshot must therefore remain unreachable from order confirmation until a coordinated API/receipt/commission compatibility design is separately reviewed and approved. Do not “fix” this by mutating legacy order columns or silently changing commission basis.

Migration 026's deferred order/item consistency triggers can remain compatible with an additive snapshot only if legacy subtotal/total continue to equal the gross sum of item lines. This is the selected initial compatibility posture; it preserves existing order-item integrity without claiming that the legacy columns represent OFG-02 customer payable.

The transaction-ordering decision remains open. Any child-before-header approach must use intentionally deferred parent references and commit-time completeness checks; otherwise use a deferred finalization validator. An immediate header trigger alone is insufficient. The selected mechanism must preserve snapshot immutability and must not make an incomplete evidence set committable.

**Disposition update:** design may proceed, but the confirmation route, order read model's new-version behavior, receipt path and commission path must be reviewed as one compatibility boundary before any cutover. No runtime consumer has been changed.
