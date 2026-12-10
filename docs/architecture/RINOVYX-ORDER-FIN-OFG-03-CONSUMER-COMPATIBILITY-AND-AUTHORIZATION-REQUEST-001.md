# RINOVYX OFG-03 — Consumer Compatibility and Founder Authorization Request

- ID: RINOVYX-ORDER-FIN-OFG-03-CONSUMER-AUTH-001
- Revision: R0.1.0
- Date: 2026-12-10
- Status: SOURCE AUDIT COMPLETE — DESIGN DRAFT — NOT FOUNDER-APPROVED
- Scope: read-only source review and proposed next authorization boundary
- Parent: OFG-02 persistence verified on disposable PostgreSQL 16

## 1. Executive finding

OFG-02 persistence is verified, but the application still creates only `legacy-subtotal-only-v1` snapshots during order confirmation. The existing read API already prefers a snapshot's payable amount, while payment receipts and commission assessment still consume the legacy `orders.total_minor_units`. An OFG-02 snapshot with discounts or payable tax/shipping/other charges can therefore create inconsistent amounts unless the confirmation, receipt, and commission consumers are coordinated.

**Do not connect OFG-02 snapshots to live order confirmation until the consumer contract and unresolved financial inputs below are approved and implemented together.**

## 2. Exact repository evidence

### 2.1 Order confirmation

Source: `src/api/rinovyx-order-router.ts`

- `POST /store/orders/:orderId/confirm` locks the draft order and verifies it has items.
- It inserts a snapshot with calculation version `legacy-subtotal-only-v1`, zero discount/tax/shipping/other charges, and payable total copied from `orders.total_minor_units`.
- It then transitions the order to confirmed in the same tenant transaction.
- It does not call the OFG-02 adapter, evidence orchestrator, or child evidence repositories.

### 2.2 Order read/list

Source: `src/api/rinovyx-order-router.ts`

- Both `GET /store/orders/:orderId` and `GET /store/orders` LEFT JOIN the financial snapshot.
- The API serializes `payable_total_minor_units` when a snapshot exists; otherwise it falls back to `orders.subtotal_minor_units`.
- This consumer is already snapshot-aware, but it must retain legacy fallback and must not infer commission eligibility from the customer payable amount.

### 2.3 Seller payment receipt

Sources: `src/api/rinovyx-order-router.ts`, `migrations/041_rinovyx_order_payment_receipts.cjs`

- `POST /store/orders/:orderId/payment-receipt` reads `orders.total_minor_units` and records that value as the seller's full-payment assertion.
- Migration 041's receipt validator also requires receipt amount to equal `orders.total_minor_units` and match the order currency.
- The receipt due time remains database-owned as `received_at + 24 hours`; the route creates a dormant outbox row and does not activate a worker.
- For an OFG-02 order whose payable amount differs from the legacy gross subtotal, both the route and validator would use the wrong amount unless upgraded together.

### 2.4 Commission assessment

Sources: `src/api/rinovyx-commission-router.ts`, `migrations/030_rinovyx_daily_settlement_ledger.cjs`

- Assessment requires a fulfilled order, a campaign attribution, a seller payment receipt, and an effective versioned commission rate.
- The current assessment reads `orders.total_minor_units` and uses it as `eligible_net_minor_units`.
- DEC-FIN-01/02 require fulfilled, campaign-attributed sales and a net-merchandise basis actually collected, excluding separately identified tax/shipping and subtracting discounts.
- Therefore commission cannot use either the legacy gross total or OFG-02 customer payable. It must use the verified net-merchandise evidence, with a receipt and the applicable snapshot as provenance.
- The route currently fails closed when no effective approved rate exists. No rate is approved by this work.

## 3. Compatibility rules to preserve

1. Existing OFG-01 snapshots remain immutable and keep their legacy meaning.
2. New OFG-02 snapshots are created only for new draft orders, with all required evidence loaded in one authenticated tenant transaction.
3. Keep `orders.subtotal_minor_units` and `orders.total_minor_units` consistent with migration 026; do not repurpose legacy columns to carry discounted payable.
4. Confirmation, evidence insertion, immutable header creation and status transition must be atomic.
5. The receipt amount for an OFG-02 order must match snapshot customer payable, while the commission basis must be net merchandise, not customer payable.
6. Commission remains gated by fulfilled status, auditable campaign attribution, a full-payment receipt and an approved effective rate.
7. Existing receipts, assessments and ledger entries are never rewritten or deleted. No backfill.
8. The 24-hour receipt clock remains based on database-owned `received_at`; the outbox remains dormant unless separately authorized.
9. Preserve tenant isolation, idempotency, append-only evidence and fail-closed behavior.
10. Do not change tax rates, discount stacking, currency denomination or legal/accounting treatment by inference.

## 4. Founder policy decisions still needed before integration

The approved commission basis does not by itself provide the source evidence needed to calculate every order's customer payable amount. Before implementation, the following V0.1 inputs must be decided or explicitly kept unsupported:

- Discount capability: whether V0.1 has no discounts (with an authoritative `evaluated_none` evidence record) or supports defined discount types and eligibility.
- Discount policy: approved stacking order, eligibility, allocation policy/version and whether fully discounted/zero-payable orders can be confirmed.
- Tax: whether tax is unsupported in V0.1 or which authoritative tax evidence/policy applies. No rate or taxability rule is assumed here.
- Shipping and other charges: whether they are unsupported, non-applicable, or sourced as payable components. Do not label a component NOT_APPLICABLE without an authoritative policy/evidence source.
- Currency: canonical stored currency and exponent remain explicit; toman/rial denomination conversion remains unresolved and must not be inferred.

Until the above are resolved, an order with UNKNOWN or CONFLICTED financial inputs must not receive an OFG-02 COMPLETE snapshot. The legacy path may continue only within its current subtotal-only meaning.

## 5. Proposed next implementation package — requires separate Founder authorization

If the Founder approves the policy inputs and implementation boundary, the next bounded package would include:

A. Order confirmation integration:
- Use the trusted OFG-02 adapter/orchestrator and concrete PostgreSQL evidence repositories.
- Load order items, discount evidence, component evidence and policy versions through the same authenticated tenant transaction.
- Insert child evidence first, then the immutable OFG-02 header, then confirm the order in the same transaction.
- Preserve a strictly separate legacy path for orders without approved OFG-02 evidence; never silently downgrade UNKNOWN inputs to zero.

B. Receipt compatibility:
- Add a forward-only migration 049 to extend receipt provenance with the financial snapshot reference/version for new OFG-02 receipts.
- Replace the receipt validator forward-only: legacy receipts continue to compare against legacy order totals; OFG-02 receipts compare against the snapshot customer payable.
- Update the receipt route to store the snapshot payable for OFG-02 orders and legacy total for legacy orders.
- Preserve the 24-hour database timestamp and dormant outbox behavior.

C. Commission compatibility:
- Add immutable snapshot/calculation provenance to new commission assessments, without rewriting old assessments.
- For OFG-02 orders, derive eligible net merchandise from reconciled OFG-02 item allocation evidence, not from `orders.total_minor_units` or customer payable.
- Require the existing fulfilled/campaign/receipt gates and a valid effective rate. No rate provisioning or financial activation is included.

D. Verification:
- Synthetic end-to-end tests for legacy and OFG-02 orders, discount/no-discount evidence, payable vs net merchandise, receipt idempotency, tenant isolation, fulfilled/campaign gating, commission-rate fail-closed behavior, transaction rollback and retry.
- Disposable PostgreSQL tests for migration 049, existing receipt/assessment compatibility and immutable provenance.
- No production data, payment provider, worker activation, ledger posting in production, merge, release or deployment.

## 6. Explicit exclusions

This document does not authorize any API/consumer code changes, migration 049, receipt/commission schema changes, database operations, provider connections, payment, financial posting, worker activation, production cutover, merge, release or deployment. It is a source-grounded design and authorization request only.

## 7. Requested Founder decision

Please decide the V0.1 discount, tax, shipping/other-charge and currency input policies in Section 4, then separately authorize or decline the implementation package in Section 5. A general approval of the OFG-02 persistence layer does not grant this next scope.
