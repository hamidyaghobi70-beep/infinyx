> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX Order Financial Snapshot Schema Design
**ID:** RINOVYX-ORDER-FIN-SCHEMA-DESIGN-001  
**Revision:** R0.1.0  
**Status:** DRAFT — SCHEMA DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Baseline inspected:** eae0b5c3dc27dfaeec08649f63cdaf269ae73b39  
**Parent:** RINOVYX-ORDER-FIN-DATA-001 / RINOVYX-FIN-MIGRATION-MAP-001

> This document is a logical schema proposal only. It creates no SQL migration, code change, RLS/grant change, backfill, runtime behavior or authorization. PR #177 remains Open/Draft/Not Merged.

## 1. Decision summary

The existing Order model cannot represent DEC-FIN-02 correctly when discounts, tax, shipping or other payable components exist. Migration 026 requires `total_minor_units = subtotal_minor_units`; the order API writes both from merchandise line sum; the receipt trigger in migration 041 compares seller receipt against that legacy total; and commission assessment currently reads that total as eligible net merchandise.

**Recommended design:** introduce one immutable, tenant-scoped financial snapshot per confirmed order, with separate item-level merchandise discount allocations and typed order charges. Keep the existing order columns as legacy compatibility fields during a controlled transition. New financial consumers must read the immutable snapshot, not infer financial meaning from the old `total_minor_units`.

This is safer than changing the meaning of an established column in place. A later, separately approved contract migration may retire legacy readers after exact-head acceptance.

## 2. Verified current code/schema behavior

- Migration 026 creates `orders` and `order_items`; the order check requires subtotal and total to be equal, and a deferred trigger requires subtotal to equal the sum of item line totals.
- Confirmed orders are immutable except lifecycle transitions; item writes are draft-only.
- `src/api/rinovyx-order-router.ts` writes both subtotal and total from the sum of merchandise item lines.
- The order API response serializes total from subtotal.
- Migration 041 accepts one immutable seller full-payment receipt per order and requires its amount to equal `orders.total_minor_units`.
- `src/api/rinovyx-commission-router.ts` reads `order.total_minor_units`, converts it to the commission eligible amount and posts the assessment and commission-ledger entry.
- No current schema component separately represents discount, tax, shipping or other charges.

These facts establish a design mismatch, not a claim that existing customer orders are already incorrect under the current no-component implementation.

## 3. Proposed logical entities

Names are descriptive proposals, not final physical table names.

### 3.1 Order financial snapshot (one per confirmed order)

Proposed `order_financial_snapshots` responsibility:
- tenant + order identity, unique per order;
- snapshot ID and schema/calculation-rule version;
- currency code, ISO minor-unit exponent, original display denomination and conversion-rule version;
- merchandise subtotal before discount;
- merchandise discount total;
- net merchandise amount;
- tax total;
- shipping total;
- other payable charges total;
- full customer payable total;
- capture timestamp and source/actor/correlation evidence.

Snapshot is created atomically with order confirmation and is immutable thereafter. It must reference the same tenant/order and currency/exponent as the order. Do not make a mutable “current total” the financial authority.

### 3.2 Item-level merchandise allocation

Proposed `order_item_financial_allocations` responsibility:
- tenant + order + order-item reference;
- immutable quantity and unit-price/line-gross snapshot;
- allocated merchandise discount;
- net merchandise line amount;
- allocation algorithm/version and deterministic tie-break evidence.

For every order:
- each order item has exactly one allocation row;
- gross line amount equals unit price × quantity using checked integer arithmetic;
- allocated discount is non-negative and cannot exceed line gross;
- net line amount = gross line amount − allocated discount;
- sum of gross line amounts = snapshot merchandise subtotal;
- sum of allocated discounts = snapshot merchandise discount;
- sum of net line amounts = snapshot net merchandise amount.

Use deterministic largest-remainder allocation or another explicitly versioned integer-only rule. Define stable tie-break order (e.g. immutable order-item ID) and test exact sum preservation. Never use floating point.

### 3.3 Typed order charge components

Proposed `order_financial_charge_components` responsibility:
- tenant + order + snapshot reference;
- type: tax, shipping, or other;
- amount in the snapshot currency/exponent;
- source and evidence reference;
- calculation/tax-rule version where applicable;
- whether amount is included in customer payable;
- immutable component identity.

Tax, shipping and other charges remain separate facts. A missing component is not silently treated as a confirmed zero. Snapshot completeness must distinguish:
- **COMPLETE:** every required component is known, including explicit zero values;
- **LEGACY_UNRECONSTRUCTABLE:** source evidence is insufficient to establish historical components;
- **DRAFT/INCOMPLETE:** not eligible for confirmation or financial downstream use.

If multiple tax rates or charge categories are needed, retain component-level lines and aggregate totals in the snapshot header.

## 4. Required arithmetic and invariants

All amounts use one canonical currency and exponent per order snapshot.

1. Merchandise subtotal = sum of gross merchandise item lines.
2. Merchandise discount = sum of allocated line discounts.
3. Net merchandise = merchandise subtotal − merchandise discount.
4. Tax total = sum of tax components.
5. Shipping total = sum of shipping components.
6. Other payable total = sum of payable other-charge components.
7. Customer payable = net merchandise + tax + shipping + other payable total.
8. Seller payment receipt = customer payable, for the approved V0.1 full-payment assertion.
9. Commission eligible base = net merchandise only, and only when fulfillment, campaign attribution, valid seller receipt and effective accepted commission agreement all pass.

All totals are non-negative, within BIGINT bounds, and checked using numeric/integer arithmetic. Reject overflow, currency/exponent mismatch, incomplete snapshots, and negative net merchandise. The receipt and commission paths consume different fields from the same immutable snapshot; neither may substitute the other.

## 5. Lifecycle and transaction design

### Draft
- Existing order and item editing remains draft-only.
- Any discount/charge quote is recalculated from server-authoritative product/order inputs.
- Draft data is not commission-eligible and does not create a payment receipt.

### Confirmation
Within one tenant-scoped database transaction:
1. Authenticate actor and active membership; derive tenant from server-side principal.
2. Lock the order aggregate and validate it is draft.
3. Revalidate product/order inputs and campaign attribution.
4. Calculate line gross, discount allocation, net merchandise, tax, shipping, other charges and customer payable.
5. Insert immutable financial snapshot, item allocations and typed charges.
6. Validate all sums and currency invariants.
7. Transition order to confirmed.
8. Append security/audit evidence.
9. Commit atomically.

Any failure aborts the whole transaction. No confirmed order may exist without exactly one COMPLETE financial snapshot. Do not create a snapshot from client-supplied totals.

### Payment receipt
The receipt trigger/service must compare seller attested amount and currency/exponent with the snapshot's full customer payable, not the legacy order total. `received_at` remains database-owned. One receipt per order remains the current V0.1 policy unless a separate Founder decision changes it.

### Commission assessment
Commission assessment must read snapshot net merchandise amount. The assessment must also retain the snapshot ID/version, order/campaign/fulfillment evidence, receipt reference and accepted commission agreement version/rate snapshot. No assessment is posted if the snapshot is absent/incomplete or the agreement is not effective and accepted.

## 6. Historical data and backfill policy

- Existing confirmed orders and receipts must not be rewritten to invent discount/tax/shipping facts.
- If existing source data proves merchandise line sums and no separate charges/discounts applied, a backfill may classify the record only after deterministic evidence review and reconciliation.
- If the original transaction source does not establish component values, mark it LEGACY_UNRECONSTRUCTABLE; do not infer zero tax or shipping from absence of columns.
- Existing assessments and commission ledger entries remain immutable. Any correction requires linked, separately authorized adjustment/reversal records under the financial policy.
- New net-merchandise commission processing must fail closed for historical orders without a complete/evidence-backed snapshot.
- Backfill is idempotent, checkpointed, dry-run first, and reports counts by tenant/currency/status plus every mismatch. No customer-facing cutover until discrepancies are resolved.

## 7. Compatibility and rollout

1. **Inventory:** verify all order writers/readers, receipt consumers, commission assessment, statements, exports and tests at exact candidate SHA.
2. **Expand:** add snapshot/allocation/component structures additively. Do not drop or reinterpret legacy order columns.
3. **Shadow compute:** calculate proposed snapshot values for new draft/confirmed test orders without financial posting; compare with existing totals.
4. **Dual-read validation:** compare legacy total and snapshot payable only for cases where evidence proves they should match; report expected differences where discounts/tax/shipping exist.
5. **Receipt cutover:** only after trigger/API changes are separately authorized and tested, validate receipt against snapshot customer payable.
6. **Commission shadow:** compute net merchandise base without posting; compare with current total-based calculation and explain every variance.
7. **Commission cutover:** separately authorized, after exact-HEAD acceptance; post only from complete snapshot and accepted agreement.
8. **Contract:** retire legacy reads only after the compatibility window, audit, backup/restore and explicit approval.

Rollback disables new reads/writes or restores the old route only where doing so cannot misstate financial outcomes. Never delete snapshots, allocations, receipts, assessments or ledger entries. If a financial event has posted, correct through a linked immutable adjustment, not rollback deletion.

## 8. Security and database constraints

- Tenant-scoped primary/foreign keys and unique order snapshot key.
- ENABLE and FORCE RLS on every tenant-owned relation using transaction-scoped `app.tenant_id`.
- Explicit tenant predicates in all repository queries.
- Least-privilege grants for insert-on-confirm, read for order/finance, and no update/delete on immutable snapshots, allocations and charge evidence.
- Restrict snapshot insertion to the trusted confirmation transaction/service; prevent a tenant client from forging a completed snapshot.
- Composite FK ensures snapshot/order/item/charge tenant and order identity match.
- Constraints/triggers enforce snapshot immutability and component arithmetic. Avoid relying solely on application validation.
- Test cross-tenant FK attempts, pooled connection context reset, direct SQL mutation, duplicate snapshot creation and race conditions.
- Audit append failure aborts confirmation.

## 9. Acceptance matrix

| Area | Required test |
|---|---|
| Arithmetic | Zero/partial/full discount, multiple items, tax, shipping, other charges, exact payable sum |
| Allocation | Remainder allocation, deterministic ties, repeated calculation, discount sum exact |
| Currency | IRR exponent zero, toman display conversion 10:1, currency mismatch and overflow rejection |
| Completeness | Explicit zero component accepted; absent/unverified component not treated as zero |
| Lifecycle | Draft mutation; atomic confirmation; no snapshotless confirmed order |
| Immutability | Snapshot/allocation/charge update/delete rejected |
| Receipt | Full payable accepted; merchandise-only/gross subtotal/wrong currency rejected |
| Commission | Net merchandise used; tax/shipping excluded; discount reduces basis; all eligibility gates required |
| Idempotency/concurrency | Double confirmation, duplicate receipt, duplicate assessment and concurrent confirmation |
| Tenant security | Cross-tenant read/write/FK and pooled-connection negative tests under actual runtime role |
| Legacy | Unreconstructable records excluded; no fabricated backfill; existing ledger remains unchanged |
| Recovery | Crash/rollback before commit leaves no partial snapshot; post-commit replay is idempotent |

## 10. Open decisions and blockers

- Tax treatment and required component evidence must be determined by written Iran-specific legal/accounting review; this design does not determine VAT applicability.
- Discount categories and whether store-funded shipping/promotion is included in commission basis require explicit commercial policy if not already defined by DEC-FIN-02.
- Exact physical table/column names, indexes, partitioning, retention and grants require implementation-stage review.
- Historical reconstruction feasibility is unknown until source data is audited.
- Numeric commission rate remains a separate Founder input.
- No partial customer payment is supported in V0.1 under the current approved full-payment receipt policy.

## 11. Status and authorization

**DRAFT — SCHEMA DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION.** This document authorizes no code, migration, database role/grant/RLS change, backfill, provider, paid test, worker, payment receipt enforcement change, commission posting change, financial activation, publication, merge, release or deployment. Each requires separate explicit authorization. PR #177 must remain Open/Draft/Not Merged.
