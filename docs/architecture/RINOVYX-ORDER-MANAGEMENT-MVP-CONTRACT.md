# RINOVYX Order Management — MVP Contract

## Scope
The private MVP supports manual Store order capture and lifecycle tracking. It does not collect payments, calculate tax/shipping/discounts, send customer messages, or claim collected revenue.

## Routes
All routes require the authenticated API boundary and a tenant selector. Tenant membership, operation permission, tenant-scoped transaction, forced RLS and privacy-minimized audit are checked by the router.

- `GET /store/orders?tenantId=...` — list at most 100 orders; optional status filter.
- `GET /store/orders/:orderId?tenantId=...` — read one Order and its immutable/current item snapshots.
- `POST /store/orders?tenantId=...` — create a draft from 1–50 distinct active product IDs and positive whole-number quantities; optional active customer and notes.
- `PATCH /store/orders/:orderId?tenantId=...` — edit a draft's customer, notes, and/or complete item set.
- `POST /store/orders/:orderId/confirm` — confirm a non-empty draft and freeze its item snapshots and totals.
- `POST /store/orders/:orderId/fulfill` — fulfill a confirmed order.
- `POST /store/orders/:orderId/cancel` — cancel a draft or confirmed order. Terminal orders cannot transition again.\n- `POST /store/orders/:orderId/seller-direct-balance/received` — after fulfilment, record the seller's confirmation that the remaining balance was received directly. The response and event are explicitly `seller_reported`, not bank-verified; the operation is idempotent and tenant-authorized.

## Snapshot and amount rules
- The Store's selected currency code and minor-unit exponent are copied into each Order.
- Every item snapshots product ID, name, optional SKU, unit price in integer minor units, quantity, line total and currency.
- Quantity is a positive integer. Fractional/measured quantities are deferred.
- Line total is exact integer multiplication; Order subtotal and total are the exact sum of line totals.
- No rounding, floating-point arithmetic, discounts, tax, shipping, fees, tips, price overrides or currency conversion.
- Amounts are limited to 15 integer digits before the decimal point and PostgreSQL BIGINT bounds. Overflow is rejected.
- An Order must contain at least one item before confirmation.
- Draft item replacement uses current active Product prices. Confirmation freezes snapshots; later Product edits do not change historical Order items.
- Products referenced by any Order cannot be permanently deleted because the item foreign key preserves history. Archiving remains allowed.

## Lifecycle
- `draft -> confirmed -> fulfilled`
- `draft -> cancelled`
- `confirmed -> cancelled`
- Fulfilled and cancelled are terminal.
- Confirmed Order business fields and item snapshots are immutable. Cancellation preserves the record and its snapshots.

## Permissions
- Read: `order.read`
- Create: `order.create`
- Draft edits: `order.update`
- Fulfilment: `order.update`
- Cancellation: `order.cancel`
The existing role matrix remains default-deny; viewer can read, manager can manage, editor can create/update but cannot cancel unless separately granted by policy.

## Explicit non-goals and operational limits
- No payment credentials, gateway, refunds, commission, payout, settlement, inventory deduction, automated notifications, or external integrations.
- Reports may describe recorded Order totals only; they must not call them collected revenue or profit.
- Migration 026 is source-only until separately approved and applied to a database.
- The router is not mounted in the default runtime. No public deployment or customer-data use is implied by this contract.


## Finance integration boundary — Founder-confirmed R0.6

The order-management MVP remains payment-neutral and does not implement checkout or deposit collection. The separately approved commercial design is recorded in:
- `docs/product/RINOVYX-BUYER-DEPOSIT-AND-SELLER-DIRECT-BALANCE-POLICY-R0.6.md`
- `docs/architecture/RINOVYX-DEPOSIT-COMMISSION-ASSIGNMENT-INTEGRATION-DESIGN-R0.1.md`

The future buyer flow shows «بیعانه» without exposing the private seller-to-RINOVYX commission agreement. The deposit is the seller's order deposit under buyer-seller terms; a separate seller agreement authorizes collection and assignment/setoff against the seller's RINOVYX commission obligation, subject to legal/tax/accounting approval. The buyer pays the remaining balance directly to the seller at delivery.

No payment, commission, settlement or bank-verification behavior is added by this MVP contract. The R0.6 integration design is not implemented in the current router/schema. Do not reuse the campaign-based legacy daily-settlement flow as a substitute. Production financial execution remains disabled.


## Seller-direct balance receipt record

The seller may report receipt of the remaining balance only after the order is fulfilled. The finance event uses the immutable order finance snapshot amount and currency, records the authenticated seller actor, and is append-only. It does not verify a bank transaction, collect money for RINOVYX, or create platform revenue, custody, payable or payout. Buyer payment of the remainder remains directly between buyer and seller.

The separate deposit/commission integration design governs the buyer deposit, manual bank verification and seller commission assignment/setoff. The current order router still does not create finance snapshots or expose a buyer checkout.
