> **TECHNICAL ORDER-MANAGEMENT CONTRACT ONLY.** This document describes a manual order-capture/lifecycle capability and explicitly does not implement payment collection. It is not the authority for V1 buyer deposit, commission, delivery confirmation or refund semantics. Those are governed only by `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and the canonical decision register. Do not infer direct-settlement or financial behavior from this document.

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
- `POST /store/orders/:orderId/cancel` — cancel a draft or confirmed order. Terminal orders cannot transition again.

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
- Confirmation reserves tracked Product stock atomically with the lifecycle transition. A tracked product's stock is reduced once and recorded in the tenant-scoped reservation and inventory-event ledgers.
- Cancellation of a draft or confirmed Order releases any active tracked-stock reservations exactly once in the same tenant transaction. The release restores quantities and appends inventory evidence; repeated cancellation cannot duplicate restoration.
- Products with `stock_quantity = NULL` retain the existing untracked/unlimited-stock behavior and do not create stock reservations. Archived or inactive products remain unavailable after a reservation is released.

## Permissions
- Read: `order.read`
- Create: `order.create`
- Draft edits: `order.update`
- Fulfilment: `order.update`
- Cancellation: `order.cancel`
The existing role matrix remains default-deny; viewer can read, manager can manage, editor can create/update but cannot cancel unless separately granted by policy.

## Explicit non-goals and operational limits
- No payment credentials, gateway, refunds, commission, payout, settlement, automated notifications, or external integrations. Stock reservation is limited to the tracked inventory lifecycle described above.
- Reports may describe recorded Order totals only; they must not call them collected revenue or profit.
- Migration 026 is source-only until separately approved and applied to a database.
- The router is not mounted in the default runtime. No public deployment or customer-data use is implied by this contract.
