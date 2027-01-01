# RINOVYX Dual-Wallet Reducer — Static Review Findings

**Review date:** 2027-01-01  
**Reviewed branch:** `feat/rinovyx-dual-wallet-ledger-core-20270101`  
**Reviewed head:** `f8ed51e4dd93d937df7484f5d5a41b3ddd669426`  
**Files:** `src/core/rinovyx-dual-wallet.ts`, `test/core/rinovyx-dual-wallet.test.ts`  
**Review type:** Static source review only. No runtime execution, database persistence, migration, API, RLS, or production test was performed.

## Executive result

The reducer is a useful deterministic projection prototype and its CI run completed successfully. It is not safe to treat it as an authoritative ledger projection yet. The review found gaps in order/tenant binding, commission uniqueness, reversal attribution, and event-stream ordering. These should be fixed and covered by adversarial tests before the reducer becomes a shared domain primitive.

## Findings

### WALLET-REDUCER-001 — Reservation is not bound to seller tenant
**Severity:** High  
**Evidence:** The `reservations` map is keyed only by `orderId`. `buyer_credit_reserved`, `buyer_credit_redeemed` and `buyer_credit_released` carry `sellerTenantId`, but the reducer does not retain or compare that tenant when consuming the reservation.

**Risk:** A redemption or release carrying the same order ID but a different seller tenant can consume a reservation created for another tenant in the buyer projection. Even if order IDs are UUIDs, tenant binding is an explicit security/accounting invariant and should not be implicit.

**Required correction:** Key reservations by a composite buyer + seller tenant + order identity, or persist reservation identity and verify all three fields on redemption/release. Reject mismatches. Add cross-tenant mismatch tests.

### WALLET-REDUCER-002 — Duplicate seller commission assessments can be counted for one order
**Severity:** High  
**Evidence:** `seller_commission_assessed` stores each assessment by event ID and increments commission debt. There is no uniqueness check for seller tenant + order ID.

**Risk:** Two events with different event IDs and idempotency keys can assess commission twice for the same order, contrary to the approved once-only seller-acceptance assessment rule.

**Required correction:** Track the unique assessment identity per seller tenant + order, reject a second original assessment, and test replay/concurrent duplicate representations at the persistence layer.

### WALLET-REDUCER-003 — Commission reversal is not checked against the original order
**Severity:** High  
**Evidence:** The assessment map stores only the amount. A reversal checks the original event ID and amount but does not verify that the reversal's `sellerTenantId` and `orderId` match the original assessment.

**Risk:** A valid assessment could be reversed with a mismatched order identifier, corrupting order-level audit and reconciliation even if aggregate debt arithmetic remains non-negative.

**Required correction:** Store original seller tenant, order ID, currency and amount; require exact identity match on reversal. Add mismatch tests.

### WALLET-REDUCER-004 — Seller projection can accept a redemption without proving its reservation
**Severity:** High  
**Evidence:** Reservation state is updated only when `belongsToBuyer` is true. In a seller-only projection, a `buyer_credit_redeemed` event for that seller increments `redemptionReceivable` without the reducer proving a matching buyer reservation/redeem lifecycle.

**Risk:** A malformed or orphan redemption event can create a seller receivable in the seller projection without an internally consistent reservation lifecycle. The database journal must independently prevent this, but the projection should not silently present an unvalidated receivable.

**Required correction:** Validate cross-party redemption lifecycle in a shared event fold, or make the projection consume a trusted canonical redemption event whose reservation reference and buyer/seller/order tuple are immutable and verified. Add seller-only projection tests with orphan/mismatched redemption events.

### WALLET-REDUCER-005 — Event chronology is not enforced
**Severity:** Medium  
**Evidence:** `occurredAt` is checked only for parseability. Events are applied in caller-provided array order; timestamps are neither compared nor used to detect out-of-order input.

**Risk:** A delayed or reordered event batch can produce a different snapshot or reject a valid sequence based on transport order rather than canonical ledger order.

**Required correction:** Define an authoritative monotonic ledger sequence (preferred) and rebuild strictly by sequence. If timestamp ordering is used as a secondary check, define deterministic tie-breaking and reject impossible transitions. Do not rely on client timestamps as ledger order.

### WALLET-REDUCER-006 — Event-level idempotency is not a substitute for domain idempotency
**Severity:** Medium  
**Evidence:** Duplicate event IDs and idempotency keys are rejected within the supplied array, but the reducer does not enforce domain uniqueness such as one commission assessment per order or one redemption settlement reference per settlement operation.

**Risk:** Different keys can still encode duplicate business actions. Persistent storage needs scoped unique constraints and atomic idempotent replay behavior.

**Required correction:** Add domain-level uniqueness rules to the reducer where meaningful and mandatory database unique constraints for every financial operation.

## Existing strengths

- Uses integer minor units and `BigInt`, avoiding floating-point money arithmetic.
- Separates buyer-global credit from seller-tenant commission debt and redemption receivable.
- Does not automatically net seller commission debt against redemption receivable.
- Requires an explicit credit application amount when buyer debt is assessed.
- Includes basic over-reservation, over-redemption, duplicate-key and reversal-amount tests.
- Clearly documents that persistence must enforce balanced double-entry postings, transactionality, RLS, authorization and idempotency.

## Not yet implemented by this reducer

- Balanced double-entry journal postings or account-level accounting.
- Durable database persistence, migration, append-only ledger controls or concurrency locks.
- Verified buyer identity, guest checkout linking or immutable order-to-buyer binding.
- Seller acceptance event integration and approved 7% discounted-merchandise commission calculation.
- Refund/reversal lifecycle for mixed cash and credit tender.
- Source attribution beyond the currently hard-coded RINOVYX-funded grant.
- Seller redemption settlement policy; no settlement method or timing is approved.
- RLS, API authorization, staff review, or user-facing wallet APIs.

## Acceptance before reuse

1. Fix WALLET-REDUCER-001 through 006 or document a narrowly justified design change with equivalent guarantees.
2. Add adversarial tests for cross-tenant reservation/redeem/release, duplicate commission assessment, cross-order reversal, seller-only orphan redemption and out-of-order events.
3. Make canonical ledger sequence and domain idempotency explicit.
4. Prove balanced journal postings and transactional atomicity in PostgreSQL integration tests.
5. Re-review exact branch head and rerun all CI checks after changes.

**Disposition:** Keep PR #428 Draft. Do not merge, connect to live orders, or treat this reducer as a financial source of truth until the above findings are resolved and the full persistence/identity/commission acceptance gates pass.
