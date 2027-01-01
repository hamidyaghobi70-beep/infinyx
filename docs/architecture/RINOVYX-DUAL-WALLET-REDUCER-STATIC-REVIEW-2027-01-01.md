# RINOVYX Dual-Wallet Reducer — Revalidated Static Review

**Review date:** 2027-01-01  
**Reviewed branch:** `feat/rinovyx-dual-wallet-ledger-core-20270101`  
**Reviewed head:** `f8ed51e4dd93d937df7484f5d5a41b3ddd669426`  
**Files:** `src/core/rinovyx-dual-wallet.ts`, `test/core/rinovyx-dual-wallet.test.ts`  
**Review type:** Static source review only. No local runtime execution or database persistence test was performed in this review.

## Executive result

The reducer is a useful deterministic projection prototype and the PR #428 CI run completed successfully across all nine jobs. It is still not an authoritative financial ledger or a production-ready wallet.

**Correction to the earlier static-review draft:** several earlier findings no longer match the source at the reviewed SHA. The current reducer already uses a composite buyer/seller/order reservation key, rejects duplicate seller commission assessments per seller/order, checks reversal tenant/order identity against the original assessment, and rejects decreasing event timestamps. Those four findings are closed in this revalidation and should not be carried forward as open defects.

The remaining issues are primarily domain idempotency, exact reservation identity, authoritative event ordering, grant-source separation, and the missing persistence/identity/order/commission integration.

## Findings still open

### WALLET-REDUCER-007 — Financial source operations lack domain-level idempotency
**Severity:** High

**Evidence:**
- `buyer_credit_granted` contains only `source: "rinovyx"`; there is no immutable source reference or uniqueness set for the originating grant/case/decision. Two grants with different event IDs and idempotency keys can increase credit twice.
- `buyer_debt_assessed` carries `caseId`, but the reducer does not reject a second assessment for the same buyer/case with a new event ID and idempotency key.
- `buyer_debt_settled` carries `settlementReference`, but that reference is not deduplicated.
- `seller_redemption_settled` carries `settlementReference`, but that reference is not deduplicated. Reusing the same external/manual settlement reference with a different event ID can reduce the receivable again while the remaining aggregate permits it.

**Risk:** Event-level uniqueness does not prevent two different events from representing the same underlying financial action. This can duplicate credit, buyer debt, debt settlement or seller settlement.

**Required correction:** Add immutable source/decision references and domain-scoped uniqueness for grants, debt cases, debt settlements and seller redemption settlements. Mirror every invariant with database unique constraints and transaction-safe idempotent replay behavior.

### WALLET-REDUCER-008 — Reservation identity is aggregated by buyer/seller/order, not a unique reservation
**Severity:** High

**Evidence:** The reducer now correctly keys reservation totals by the composite buyer + seller tenant + order tuple. However, the event contract has no `reservationId`; multiple reserve events for the same tuple are accumulated into one amount, and release/redemption consumes that aggregate.

**Risk:** The reducer cannot prove which reservation lifecycle a release or redemption resolves. It can accept a release/redemption against an aggregate created by several distinct reservation events. If the intended invariant is one reservation per order, that uniqueness is not expressed as a hard rule; if multiple reservations are allowed, each needs an identity.

**Required correction:** Introduce a durable reservation ID and bind reserve, redeem and release to it, or formally enforce one immutable reservation per buyer/seller/order with explicit aggregate semantics and adversarial tests.

### WALLET-REDUCER-009 — Grant source separation is incomplete
**Severity:** Medium

**Evidence:** The event union currently permits only `source: "rinovyx"`. It does not carry a source account, source reference or source category that can distinguish a RINOVYX-funded grant from a future seller-funded benefit.

**Risk:** A future seller-funded discount/credit could be represented as RINOVYX-funded credit or become indistinguishable in accounting and reporting.

**Required correction:** Model grant source as an immutable discriminated source with a required source reference and ownership/accounting scope. Keep seller-funded benefits in a separate source/account domain. Do not add seller-funded credit as a casual enum extension without accounting and product review.

### WALLET-REDUCER-010 — Event order has no authoritative ledger sequence
**Severity:** Medium

**Evidence:** The reducer rejects decreasing `occurredAt` timestamps, which is an improvement over the earlier version. It still consumes caller-provided array order, accepts equal timestamps without a deterministic tie-break, and has no persisted monotonic sequence or canonical event cursor.

**Risk:** Rebuild results can depend on transport ordering when events share a timestamp or when timestamps are not a trusted database ordering primitive. Client/event timestamps must not be the financial ledger's canonical sequence.

**Required correction:** Add a database-assigned monotonic ledger sequence (or another immutable total-order key) and rebuild by that sequence. Keep occurred-at timestamps as business evidence, not the ordering authority. Test equal timestamps and reordered transport batches.

### WALLET-REDUCER-011 — Commission amount and trigger are trusted inputs, not enforced by the reducer
**Severity:** High integration gate

**Evidence:** `seller_commission_assessed` accepts any positive `amountMinorUnits`; the reducer does not derive 7% from the immutable discounted merchandise total, exclude tax/shipping, verify the applicable policy version, or prove that seller acceptance triggered the assessment.

**Risk:** A structurally valid event can create the wrong commission amount or be assessed at the wrong lifecycle point. The current main-branch commission route still has a fulfillment/receipt trigger and legacy amount-basis conflicts; the old public checkout still uses buyer-paid deposit semantics.

**Required correction:** The authoritative order/commission service must calculate the approved 7% on discounted merchandise net (excluding tax and shipping), persist the versioned basis, and assess exactly once at seller acceptance in the same transaction as its ledger posting. The reducer must consume only trusted, validated canonical assessment events.

### WALLET-REDUCER-012 — Buyer debt case uniqueness and independent review are not represented
**Severity:** High integration gate

**Evidence:** The reducer accepts `caseId` but does not track case uniqueness or reviewer/decision provenance. It can add debt repeatedly for the same case if event IDs and idempotency keys differ.

**Risk:** Duplicate or seller-originated debt events could inflate buyer debt unless the persistence/service layer independently rejects them. The approved rule requires RINOVYX to independently investigate and establish buyer responsibility; a seller must not be able to create buyer debt.

**Required correction:** Persist a unique buyer/case debt assessment with immutable platform-review decision, evidence reference, reviewer identity, policy version and idempotency key. Enforce that only the authorized RINOVYX service can create it. Keep seller APIs unable to assess debt.

## Existing strengths confirmed in the current source

- Uses integer minor units and `BigInt`, avoiding floating-point money arithmetic.
- Separates buyer-global credit from seller-tenant commission debt and redemption receivable in the projection.
- Does not automatically net seller commission debt against seller redemption receivable.
- Uses a composite buyer/seller/order key for reservation totals.
- Rejects duplicate seller commission assessments for the same seller tenant/order within the projection.
- Checks reversal amount and requires reversal seller tenant/order to match the original assessment.
- Rejects decreasing `occurredAt` timestamps.
- Uses event ID and idempotency-key duplicate checks within the supplied event stream.

## Not implemented by this reducer

- Balanced double-entry journal postings, durable database persistence, migrations, append-only database controls or concurrency locks.
- Verified buyer identity, buyer-owned mobile verification, secure guest checkout linking or immutable order-to-buyer binding.
- Seller acceptance event integration and the approved 7% discounted-merchandise commission calculation.
- Complete source attribution and seller-funded benefit separation.
- Refund/reversal lifecycle for mixed cash and credit tender.
- Approved seller redemption settlement method or timing; no payout automation or commission netting is authorized.
- RLS, API authorization, staff review, monitoring, reconciliation or production wallet operations.

## Required adversarial tests before reuse

1. Same buyer/case debt assessment replayed under a different event ID and idempotency key.
2. Same grant source/decision replayed with a different key.
3. Same debt settlement reference replayed with a different key.
4. Same seller redemption settlement reference replayed with a different key.
5. Multiple reservations for one buyer/seller/order and cross-release/cross-redemption attempts.
6. Equal-timestamp event ordering and reordered transport batches.
7. Seller-funded versus RINOVYX-funded source separation.
8. Seller commission event with wrong amount, wrong basis or no seller-acceptance provenance rejected by the authoritative integration.
9. Seller-originated or duplicate buyer-debt assessment rejected by the platform service and database constraints.

## Acceptance before reuse

1. Resolve WALLET-REDUCER-007 through 012 or document a narrowly justified alternative with equivalent guarantees.
2. Add the adversarial unit tests above.
3. Implement persistent balanced journal postings, atomic transactions, database idempotency and concurrency protection.
4. Implement verified buyer identity and guest-order linking before wallet ownership or debt enforcement.
5. Cut over the active legacy buyer-paid deposit checkout and commission path to the approved seller-paid model before wallet integration.
6. Re-review the exact branch head and rerun all CI checks after code changes.

**Disposition:** Keep PR #428 Draft. Do not merge, connect to live orders, or treat this reducer as a financial source of truth until the remaining findings and full persistence/identity/commission acceptance gates pass.


## Follow-up implementation status — exact-head refresh

A corrective pass was committed to PR #428 after the initial review. The current PR #428 head is `924b48bb39b8b9f1468f2010c1ec0098d7980122`.

- Added composite reservation identity binding across buyer, seller tenant and order, using collision-safe JSON tuple keys.
- Added seller/order uniqueness for commission assessment.
- Added exact seller/order matching between commission reversals and their original assessment.
- Required a matching reservation before redemption is accepted, including seller-side projection processing for buyers outside the selected buyer view.
- Added a defensive rejection for decreasing event timestamps.
- Added adversarial tests for tenant mismatch, duplicate commission assessment, cross-order reversal, orphan redemption and out-of-order timestamps.

This pass addresses the earlier static-review items corresponding to reservation tenant binding, duplicate commission assessment, reversal attribution and orphan seller redemption. It does **not** close the remaining domain idempotency, reservation-ID, grant-source, authoritative ledger sequence, trusted commission event, or independently reviewed buyer-debt requirements listed above.

**Validation status:** No GitHub Actions run was visible for exact head `924b48bb39b8b9f1468f2010c1ec0098d7980122` at the time of this update. The previous run `53155596453` succeeded on the earlier head `f8ed51e4dd93d937df7484f5d5a41b3ddd669426`; it does not validate these latest changes. Do not mark the new tests or corrective pass as passing until exact-head CI completes.


## 13. Re-review of the later PR #428 head

**Re-reviewed head:** `ecdb5493aae7bdbba26066571f72b9210f42a61e`  
**Source blob:** `a0850fb4ccbb4a743cc6e1d596c5ac1521e983cd`  
**Test blob:** `f8b5d37d02aafe0fdd778d377f0e094dad561c41`  
**Review type:** Static review of the exact GitHub branch content; runtime validation is delegated to the exact-head CI run.

The reducer has since closed several findings from the earlier review:

- **WALLET-REDUCER-007 — Partially closed at reducer level:** grants now carry `sourceReference` and reject duplicate buyer/source/reference tuples; debt cases and buyer/seller settlement references also have duplicate guards. Database-level unique constraints and transaction-safe idempotency remain open.
- **WALLET-REDUCER-008 — Closed in the pure reducer:** reserve, redeem and release now carry an explicit `reservationId`; each reservation stores buyer, seller tenant and order identity and cannot be cross-consumed. Persistent reservation state, concurrency locks and database uniqueness remain unimplemented.
- **WALLET-REDUCER-009 — Partially closed:** RINOVYX grants now require an immutable source reference and only the `rinovyx` source is accepted. Seller-funded benefit accounts/events are intentionally not implemented; they must remain a separately designed source/account domain.
- **WALLET-REDUCER-010 — Open:** decreasing timestamps are rejected, but there is still no database-assigned total-order sequence. Equal timestamps and transport reordering cannot be made authoritative by the reducer.
- **WALLET-REDUCER-011 — Open integration gate:** commission amount, 7% basis, policy version and seller-acceptance provenance are not derived or verified by this pure reducer.
- **WALLET-REDUCER-012 — Partially closed at reducer level:** duplicate buyer/case assessment is rejected. Independent RINOVYX review, reviewer/evidence provenance, service authorization and DB enforcement are not implemented.

New adversarial tests cover duplicate grant source, duplicate buyer debt case, duplicate buyer/seller settlement reference, multiple independent reservations for one order, cross-reservation identity mismatch, missing reservation and the earlier commission/reversal cases.

**Current validation:** GitHub Actions run `53157397533` is associated with the exact PR head `ecdb5493aae7bdbba26066571f72b9210f42a61e`. At the time of this update the run is still in progress; do not call the latest head passed until every required job completes successfully.

The earlier sections above remain as the original review record. This section is the current remediation status and supersedes the earlier open/closed labels where they conflict.
