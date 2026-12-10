# RINOVYX OFG-02 — Compatibility and Atomic Confirmation Plan

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001`
- Revision: `R0.2.0`
- Status: `IMPLEMENTATION PLAN — NOT A DATABASE MIGRATION`
- Branch: `feature/rinovyx-ofg-02-calculation-engine`

## 1. Purpose and hard boundaries

This plan defines how OFG-02 can evolve the OFG-01 financial snapshot without weakening existing database guarantees. It is not executable SQL and does not authorize database operations, RLS/grant changes, test execution, production data access, backfill, financial posting, cutover, merge or release.

Existing protections remain in force:
- Migration 026 requires `orders.total_minor_units = orders.subtotal_minor_units`.
- Migration 047 accepts the `legacy-subtotal-only-v1` format only when all additional components are zero and payable equals merchandise subtotal.
- OFG-01 snapshots are immutable.
- Existing order, receipt and commission consumers remain unchanged until a separately approved cutover.

## 2. Compatibility strategy

Do not reinterpret legacy columns. Keep `orders.subtotal_minor_units` and `orders.total_minor_units` as the legacy subtotal-only compatibility representation for the period in which existing code depends on their equality.

The OFG-02 financial snapshot becomes authoritative only for orders created and confirmed through the new versioned path after the compatibility migration is reviewed and deployed. This does not retroactively change existing snapshots or historical orders.

A new snapshot version must be distinguishable from `legacy-subtotal-only-v1`. A proposed version label is `ofg-02-deterministic-v1`, subject to the final schema/version decision.

## 3. Proposed forward-only migration sequence

### Migration A — additive evidence schema

Create new OFG-02 child structures:
- item allocations: one row per order item, linked to tenant/order/snapshot;
- typed charge components: explicit type, amount, currency/exponent, payable state, evidence and policy version;
- calculation audit evidence: calculation version, policy versions, input/output digests, actor/correlation and timestamp.

Add only additive header metadata required to distinguish completeness, calculation algorithm and policy provenance. Use composite tenant/order/snapshot references and exact reconciliation constraints.

RLS and grants for each new table are intentionally omitted from this implementation package. They require separate explicit authorization before any executable migration is prepared or run.

### Migration B — validator evolution

Replace the validator behavior through a reviewed forward-only migration; do not edit migration 047 in place.

The replacement must:
1. Preserve the existing legacy-only validation branch byte-for-byte in behavior.
2. Accept the OFG-02 version only when header, item allocations and charge components reconcile exactly.
3. Require a complete, evidence-backed state for tax, shipping and other charges.
4. Enforce currency/exponent agreement across order, header, allocations and components.
5. Require snapshot creation while the order is draft.
6. Retain immutability and confirmation guard semantics.
7. Reject unknown versions and malformed/mixed legacy/OFG-02 snapshots.

### Migration C — legacy order constraint compatibility

Do not simply drop the migration 026 equality check. First inventory every writer, reader, trigger and test fixture that relies on equality.

Preferred safe transition:
- Keep legacy order columns equal and unchanged for compatibility.
- Store the non-legacy payable amount only in the OFG-02 immutable snapshot.
- Update only the new confirmation path to use the snapshot as financial authority.
- Preserve the old constraint unless a later reviewed migration proves a necessary, bounded change.
- If a schema-level change is unavoidable, add a narrowly scoped version-aware constraint that still enforces nonnegative bounded legacy values and never permits a confirmed order without a valid snapshot.

No compatibility migration may weaken tenant isolation, immutable snapshot guarantees or confirmation gating.

## 4. Atomic application transaction

The future server path should execute the following sequence inside the existing authorized tenant transaction:

1. Lock the order row and require `draft`.
2. Load order items and authoritative product-price snapshots under the same tenant.
3. Load explicit, effective, versioned discount instructions; reject ambiguous stacking.
4. Load explicit tax/shipping/other component evidence; never infer zero.
5. Call the pure OFG-02 calculation kernel with canonical integer minor-unit values.
6. Validate exact line, discount, component and payable totals.
7. Persist the versioned snapshot header and all child evidence.
8. Execute the existing order status transition only after snapshot validation succeeds.
9. Append required security audit evidence in the same transaction.
10. Commit; any failure rolls back all writes.

Concurrency:
- Locking the order serializes confirmation attempts.
- The database unique key for tenant/order prevents duplicate snapshots.
- A retry after a committed confirmation reads the existing immutable snapshot; it must not create another one.
- Idempotency key design remains a separate reviewed requirement before API exposure.

## 5. Consumer compatibility

OFG-02 does not update receipt or commission consumers. Existing commission eligibility remains governed by the approved commission policy and existing attribution evidence. The OFG-02 commission-eligible merchandise amount is calculation output only; it does not itself post, accrue, settle or collect commission.

A separate consumer migration and Founder authorization are required before any receipt, commission, billing, ledger or settlement behavior reads OFG-02 values.

## 6. Rollback and recovery

All proposed schema evolution is forward-only where immutable financial evidence is involved. Do not drop or rewrite snapshots to roll back application code.

Before enabling the new path:
- deploy schema and validators first;
- deploy application code in a disabled state;
- verify with separately authorized synthetic non-production tests;
- keep legacy path available;
- enable only after separate cutover authorization.

If any calculation or persistence step fails, leave the order draft and do not retain partial financial evidence. Do not repair by editing immutable rows; use separately authorized append-only correction evidence if ever required.

## 7. Acceptance checklist

- [ ] All migration 026/047 dependencies inventoried.
- [ ] Legacy validator behavior regression-mapped.
- [ ] OFG-02 header/child exact reconciliation defined.
- [ ] New-table RLS/grants separately approved and tested with actual application role.
- [ ] Atomic confirmation and concurrent retry semantics reviewed.
- [ ] Receipt/commission consumers proven unchanged.
- [ ] Synthetic PostgreSQL tests separately authorized and passed.
- [ ] Independent audit completed against exact commit.
- [ ] Founder cutover approval recorded separately.

**Disposition: DESIGN PLAN ONLY. No SQL migration, database operation or cutover is included in this document.**


## 8. Repository inspection — current integration blockers

A read-only inspection of the current order API confirms the following existing behavior:

- `POST /store/orders` and draft updates maintain both legacy `subtotal_minor_units` and `total_minor_units` as the same merchandise subtotal.
- `POST /store/orders/:orderId/confirm` locks the draft order and inserts a `legacy-subtotal-only-v1` row into `rinovyx_order_financial_snapshots`, with discount, tax, shipping and other charges all set to zero.
- Migration 047's trigger independently rejects a snapshot whose payable total or merchandise subtotal differs from the legacy order values, and rejects non-zero additional components for the legacy version.
- Payment receipt recording subsequently reads `orders.total_minor_units`, not an OFG-02 snapshot amount.
- Order read models already prefer the snapshot payable amount when one exists, with a legacy subtotal fallback.

Consequently, simply importing the OFG-02 kernel into the current confirmation handler would be incorrect: the current API has no trusted source for versioned discount instructions or evidence-backed tax/shipping/other components, and the current database validator cannot accept a non-legacy snapshot. The receipt path would also remain tied to the legacy total. No such partial integration has been made.

## 9. Required implementation sequence

1. Complete the schema and validator design, including exact header/child reconciliation and an explicit, additive version branch that preserves legacy behavior.
2. Obtain separate Founder authorization for RLS and least-privilege grants on every new OFG-02 table before preparing an executable migration that could be applied.
3. After the authorization gate, implement the forward-only migration and the server-side trusted-input adapter.
4. Keep the new confirmation path disabled until separately authorized synthetic tests and independent review are complete.
5. Treat payment receipt and commission consumers as a separate compatibility/cutover workstream; do not silently redirect them to the new snapshot.

This inspection is not a test run and does not verify runtime behavior. No migration was executed and no database was accessed.
