# RINOVYX Core Order Draft Capability Plan 001

Status: implementation boundary approved for staged engineering; not a production activation plan.

## 1. Objective

Move only seller-panel draft-order persistence into a lifecycle-managed Core capability. Keep the existing authenticated HTTP routes, request validation, permission checks, tenant transaction creation, response mapping, and security-audit ownership in the API host.

The first implementation slice is limited to:
- creating a draft order and its immutable-at-confirmation item snapshots;
- updating a draft order's customer, notes, and/or item snapshots.

It does not include confirmation, fulfillment, cancellation, payment receipt, commission, settlement, or ledger operations.

## 2. Existing boundary

The current `POST /store/orders` route:
1. extracts the authenticated principal and tenant selector;
2. validates strict request fields, customer UUID, notes, and 1–50 unique product items;
3. enters `runAuthorizedTenantOperation` with `order.create`;
4. reads store currency, optionally resolves the active customer and its campaign attribution, and resolves active products within the tenant;
5. calculates each line and subtotal using integer minor units and a bounded BigInt calculation;
6. inserts the draft order and product-name/SKU/price/quantity/currency snapshots;
7. records a security audit event in the same transaction.

The current `PATCH /store/orders/:orderId` route:
1. performs the same host-owned authentication, strict input validation, and `order.update` authorization;
2. locks the tenant-scoped order row with `FOR UPDATE`;
3. permits changes only while status is `draft`;
4. resolves a changed customer and its campaign attribution;
5. when items are supplied, resolves currently active products and rebuilds the exact item snapshots and total;
6. updates the order and replaces item rows in the same transaction;
7. records the successful security audit event in that transaction.

## 3. Database invariants to preserve

- Every query is tenant-scoped and uses the caller's already-authorized live `TenantTransaction`.
- Core derives tenant and actor context only through `getTenantTransactionContext(transaction, principal)`; it must not accept a tenant ID or actor ID from request data.
- The API host remains responsible for `order.create` / `order.update` authorization before calling Core.
- Draft updates lock the order row and reject missing or non-draft orders.
- Product snapshots capture the product name, SKU, unit price, quantity, line total, and store currency at draft-write time.
- Amount calculations remain integer-only; no floating-point arithmetic is introduced.
- Product IDs remain unique per request; the existing 1–50 item and quantity limits remain enforced at the HTTP boundary.
- Order and item writes stay in one existing tenant transaction. The database's deferred consistency triggers require the final sum of item line totals to equal the order subtotal and total at commit.
- Customer-to-campaign attribution is resolved from the active tenant-owned customer record; clients cannot supply campaign attribution.
- Security audit events remain host-owned and are written after a successful Core result, before the existing transaction commits.

## 4. Explicit exclusions

- Do not reserve or decrement stock when creating or editing a draft. Existing behavior reserves tracked stock only during confirmation.
- Do not move or alter the confirmation transition. It locks products, validates stock, writes inventory events and stock reservations, and creates the financial snapshot (and, for storefront orders, financial item allocations).
- Do not touch financial snapshots, financial evidence, payment receipts, commissions, settlement, or ledger persistence.
- Do not alter authentication, authorization policy, tenant-transaction implementation, RLS, migrations, secrets, deployment, or Product Image Engine.
- Do not introduce a new transaction, background job, outbox, or schema migration.

## 5. Core capability contract

The proposed port should expose narrow operations such as:
- `createDraftOrder(transaction, principal, orderId, input)`
- `updateDraftOrder(transaction, principal, orderId, input)`

Both operations must:
- reject inactive lifecycle state;
- validate the opaque transaction capability and matching principal before SQL;
- derive tenant ID from the transaction context;
- perform only the existing draft-order SQL behavior;
- return explicit domain outcomes (created/updated, currency required, customer missing, products unavailable, order missing, order not draft);
- allow unexpected persistence failures to propagate so the host's existing error mapping and transaction rollback remain authoritative.

The capability must not perform authorization itself and must not accept a caller-constructed identity or tenant context.

## 6. Required verification before route delegation

- Capability unit tests for active lifecycle, expired transaction, mismatched principal, tenant derivation, and no SQL before capability checks.
- Create tests for missing store currency, missing customer, inactive/missing product, campaign attribution, line/subtotal boundaries, and atomic order-plus-item persistence.
- Update tests for missing order, non-draft order, customer clear/change, notes-only update, item replacement, unavailable products, and total recalculation.
- API tests proving the existing authorization check happens before Core invocation, denied membership/permission performs no draft writes, and audit events are recorded only for successful writes in the same transaction.
- Preserve the existing HTTP status codes and response payloads.
- Run the full CI matrix, PostgreSQL/RLS integration, historical migration upgrade, and browser E2E for the exact resulting commit before considering the slice complete.

## 7. Rollout posture

This is a code-ownership refactor only. No migration or database activation is required. The PR remains draft and unmerged. Production behavior must remain unchanged, and confirmation/financial paths stay outside this slice.
