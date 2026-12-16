# RINOVYX OFG-02 — Exact-Head Source and Compatibility Audit

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-SOURCE-AUDIT-001`
- Revision: `R0.1.0`
- Status: `READ-ONLY SOURCE AUDIT — DESIGN EVIDENCE — NOT APPROVED FOR DATABASE OR API EXECUTION`
- Audited branch: `feature/rinovyx-ofg-02-calculation-engine`
- Audited HEAD: `06a0bbfc4a8202df37eb44425d1097513aa042d4`
- Audit date: 2026-12-10

## 1. Scope and safety

This audit inspected repository source at the exact branch HEAD above. It performed no database connection, migration execution, RLS/grant mutation, API call against a running service, production access, backfill, payment, commission posting, merge, release or deployment. It does not approve any of those actions.

Primary inspected sources:
- `migrations/026_rinovyx_orders.cjs`
- `migrations/041_rinovyx_order_payment_receipts.cjs`
- `migrations/047_rinovyx_order_financial_snapshots.cjs`
- `src/api/rinovyx-order-router.ts`
- `src/api/rinovyx-commission-router.ts`
- OFG-02 calculation, input adapter, evidence ports, mapper and orchestrator modules
- OFG-02 persistence contract and compatibility plan

## 2. Verified existing database invariants

### Migration 026 — legacy order representation

1. `orders.subtotal_minor_units` and `orders.total_minor_units` are constrained to be equal.
2. A deferred constraint-trigger family verifies that order subtotal equals the sum of persisted `order_items.line_total_minor_units` and that total remains equal to subtotal at transaction end.
3. Order-item rows must match the order currency/exponent and may only be changed while the order is draft.
4. Confirmed orders are protected from edits to the commercial amount fields.
5. Therefore the legacy order columns currently mean merchandise subtotal-only; they cannot be repurposed as discounted customer payable without a separately reviewed compatibility redesign.

OFG-02 must preserve the gross merchandise/item reconciliation and leave these legacy columns unchanged during the initial additive phase. Migration 026 must not be edited in place.

### Migration 047 — immutable OFG-01 snapshot

1. One immutable snapshot is permitted per tenant/order.
2. The BEFORE INSERT validator checks tenant context, locks the order, requires draft status and matches currency/exponent.
3. Critically, the current validator compares snapshot merchandise subtotal to `orders.subtotal_minor_units` AND snapshot payable total to `orders.total_minor_units` for every calculation version.
4. Only after those comparisons does it apply the special `legacy-subtotal-only-v1` zero-component rule.
5. Consequently, a snapshot with a nonzero discount or payable tax/shipping/other amount cannot pass the current validator when its payable differs from the legacy subtotal. The new version-aware branch is mandatory; bypassing the trigger or weakening the legacy branch is prohibited.
6. Snapshot immutability and the confirmation guard must remain intact.

### Atomic child/header validation

The current snapshot header validator is an immediate BEFORE INSERT trigger. It cannot inspect child evidence that has not yet been inserted. A future schema must explicitly prove one of these mechanisms:
- child rows are inserted first and reference the not-yet-inserted header through a deliberately deferred composite FK, followed by the immutable header insert; or
- a deferred finalization/constraint-trigger mechanism validates the complete header-plus-children set at transaction end.

The selected mechanism must reject commit when any required child row is missing, orphaned, duplicated, cross-tenant, cross-order or unreconciled. A mutable post-insert “mark complete” update to an immutable snapshot is not acceptable. This remains a design decision, not executable DDL.

## 3. Verified consumer behavior and split-read risk

### Order API

- Current confirmation inserts only `legacy-subtotal-only-v1`, with discount/tax/shipping/other amounts zero.
- Current order GET/list reads the snapshot payable amount when a snapshot exists, otherwise falls back to `orders.subtotal_minor_units`.
- Therefore, if a future OFG-02 snapshot is introduced before the remaining consumers are version-aware, the order read API can display the OFG-02 payable amount while other consumers still use the legacy amount.

### Payment receipt

- Migration 041 validates receipt amount against `orders.total_minor_units`, plus the order currency/exponent.
- The receipt endpoint reads `orders.total_minor_units` and submits that amount.
- Thus the receipt path is not yet compatible with an OFG-02 payable amount that differs from legacy subtotal. No OFG-02 receipt may be implied or enabled until a separately approved receipt-consumer migration and exact reconciliation tests exist.

### Commission

- The current commission assessment reads `orders.total_minor_units` as its eligible amount.
- It separately requires fulfilled status, campaign attribution, a seller payment receipt and an effective rate rule.
- The OFG-02 calculation kernel deliberately returns net merchandise only as a calculation result; it does not prove receipt, fulfillment, campaign attribution or agreement eligibility.
- Commission must remain a separate downstream evidence decision. No commission reader may be redirected as part of this order-calculation work without its own approved work package and Founder authorization.

### Required compatibility disposition

Do not expose or activate an OFG-02 snapshot in the current confirmation route. Before a future cutover, order read, payment receipt and commission behavior must be reviewed together so that the user-facing payable, receipt amount and commission base cannot silently diverge. The existing legacy path must remain intact and usable.

## 4. Verified current OFG-02 implementation boundary

At the audited HEAD, OFG-02 includes:
- Pure integer-only calculation kernel.
- Tenant/order/currency validation in the pure input adapter.
- Explicit evaluation-result ports for discount and payable-component evidence.
- Pure evidence mapper that distinguishes evaluated-none from unavailable/conflicted and requires tax, shipping and other component kinds.
- Sequential evidence orchestrator that passes the same transaction handle to each injected port and checks returned order scope.
- Synthetic CALC-001..036, MAP-001..008 and ORCH-001..005 tests.

The orchestrator is an application boundary, not a PostgreSQL transaction manager. A structural TypeScript transaction object and reuse of the same object do not themselves prove that a concrete repository uses one live tenant-authorized database transaction. That guarantee must be established by the future adapter implementation and integration tests against the actual transaction wrapper.

No concrete PostgreSQL evidence repository, persistence writer, schema migration, API confirmation integration or order-status transition is implemented by OFG-02 at this point.

## 5. Source and policy gaps that remain blocking

1. **Discount evidence:** no approved authoritative discount repository/policy source has been wired to OFG-02. An evaluated-none result must be backed by an explicit successful policy evaluation record, not by an empty list inferred from absence.
2. **Tax:** jurisdiction, rate, inclusive/exclusive treatment, exemptions, source evidence and statutory treatment remain unresolved. No rate or zero-tax conclusion may be invented.
3. **Shipping:** no authoritative shipping amount/source or taxability policy has been approved and wired.
4. **Other charges:** no approved allow-list, source contract or applicability policy exists.
5. **Currency/display denomination:** code requires explicit ISO currency/exponent and rejects implicit conversion. Toman/IRR canonicalization, display snapshot and conversion-rule version remain a Founder/legal/accounting decision; no conversion is inferred by this work.
6. **Discount policy:** the kernel implements a deterministic largest-remainder allocation mechanism, but that does not itself approve discount stacking, eligibility, caps or commercial policy.
7. **Component cardinality:** whether multiple components of the same kind are allowed, and how identity, aggregation and precedence are governed, remains unresolved.
8. **Zero/fully discounted orders:** calculation behavior exists in tests, but acceptance for customer ordering, payment receipt and commission must be decided across the relevant domains.
9. **Persistence integrity:** exact child/header constraints, trigger timing, digest serialization, actor/correlation provenance and idempotent confirmation remain to be finalized.
10. **Access controls:** each new table's RLS, FORCE behavior, policies and least-privilege grants require separate Founder authorization. No existing-table RLS/grants may be altered.
11. **Consumers:** receipt, commission, billing, ledger and settlement consumers remain outside OFG-02 and must not silently switch.

## 6. Recommended next sequence

1. Finalize a policy-neutral logical persistence model and transaction-ordering proof, leaving unresolved business values explicitly blocked.
2. Complete a read-only inventory of every writer/reader and trigger that touches order amounts, receipts and commission.
3. Prepare a forward-only migration design with a versioned validator branch that preserves the existing legacy branch exactly.
4. Prepare the concrete PostgreSQL repository/persistence adapter design, including same-transaction tenant scope, idempotency and rollback behavior.
5. Present the precise new-table RLS/grant scope to the Founder before executable migration preparation or application.
6. After separate authorization, implement only the approved non-production scope; request a distinct test grant if the test scope exceeds the existing synthetic CI authorization.
7. Keep API confirmation, receipt/commission cutover, production, financial activation, merge and release independently gated.

## 7. Audit conclusion

**PASS — READ-ONLY SOURCE FACTS VERIFIED.** The existing legacy invariants and current consumer split are understood well enough to continue design. The OFG-02 calculation, mapper and orchestration layers are verified by their scoped synthetic CI run, but no persistent financial confirmation path exists.

**Disposition: DESIGN MAY CONTINUE; DATABASE/RLS/API/RECEIPT/COMMISSION EXECUTION AND CUTOVER NOT AUTHORIZED.**
