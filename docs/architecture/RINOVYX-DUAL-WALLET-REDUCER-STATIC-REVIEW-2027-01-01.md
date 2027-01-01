# RINOVYX Dual-Wallet Reducer — Revalidated Static Review

**Review date:** 2027-01-01  
**Reviewed branch:** `feat/rinovyx-dual-wallet-ledger-core-20270101`  
**Reviewed head:** `7aaaf7db3313e33b166d0ab60c184fa7ab459578`  
**Files:** `src/core/rinovyx-dual-wallet.ts`, `test/core/rinovyx-dual-wallet.test.ts`  
**Review type:** Static source review only. No local runtime execution or database persistence test was performed in this review.

## Executive result

The reducer is a useful deterministic projection prototype and the PR #428 CI run completed successfully across all nine jobs. It is still not an authoritative financial ledger or a production-ready wallet.

**Correction to the earlier static-review draft:** several earlier findings no longer match the source at the reviewed SHA. The current reducer already uses a composite buyer/seller/order reservation key, rejects duplicate seller commission assessments per seller/order, checks reversal tenant/order identity against the original assessment, and rejects decreasing event timestamps. Those four findings are closed in this revalidation and should not be carried forward as open defects.

The latest reducer hardening adds source-reference uniqueness, durable reservation IDs, buyer debt case/settlement uniqueness, seller redemption settlement uniqueness and commission reversal references. These close several earlier domain-idempotency and reservation-identity gaps in the pure projection. The remaining issues are authoritative event ordering, buyer-debt decision provenance, commission integration, and missing persistence/identity/order/accounting layers.

## Findings still open

### WALLET-REDUCER-010 — Event order has no authoritative ledger sequence
**Severity:** Medium

**Evidence:** The reducer rejects decreasing `occurredAt` timestamps, but still consumes caller-provided array order, accepts equal timestamps without a deterministic tie-break, and has no persisted monotonic sequence or canonical event cursor.

**Risk:** Rebuild results can depend on transport ordering when events share a timestamp or when timestamps are not a trusted database ordering primitive.

**Required correction:** Add a database-assigned monotonic ledger sequence (or another immutable total-order key) and rebuild by that sequence. Keep occurred-at timestamps as business evidence, not the ordering authority. Test equal timestamps and reordered transport batches.

### WALLET-REDUCER-011 — Commission amount and trigger are trusted inputs, not enforced by the reducer
**Severity:** High integration gate

**Evidence:** `seller_commission_assessed` accepts any positive `amountMinorUnits`; it does not derive 7% from the immutable discounted merchandise total, exclude tax/shipping, verify the applicable policy version, or prove seller acceptance. Current main still exposes buyer-paid V6 terms and a reachable buyer-paid deposit checkout; seller commission assessment APIs are 410-gated.

**Risk:** A structurally valid event can create the wrong commission amount or be assessed at the wrong lifecycle point.

**Required correction:** The authoritative order/commission service must calculate 7% on discounted merchandise net (excluding tax and shipping), persist the versioned basis, and assess exactly once at seller acceptance in the same transaction as the journal posting. The reducer must consume only trusted canonical assessment events.

### WALLET-REDUCER-012 — Buyer debt decision provenance is not represented
**Severity:** High integration gate

**Evidence:** The reducer now rejects duplicate `caseId` values per buyer, but the event contains no reviewer identity, independent-review decision, evidence reference or policy version.

**Risk:** The projection cannot prove that buyer debt was independently assessed by RINOVYX rather than created from a seller assertion or an untrusted event source.

**Required correction:** Persist a unique buyer/case debt assessment with immutable platform-review decision, evidence reference, reviewer identity, policy version and idempotency key. Enforce that only the authorized RINOVYX service can create it. Keep seller APIs unable to assess debt.

### WALLET-REDUCER-013 — Seller-funded source is intentionally not modeled
**Severity:** Medium / future scope

**Evidence:** Current grant events accept only `source: "rinovyx"` and a unique source reference.

**Risk:** This is correct for the current RINOVYX-funded credit model, but cannot represent future seller-funded benefits.

**Required correction:** Keep this reducer limited to RINOVYX-funded grants for now. If seller-funded benefits are approved later, add a separate source/account domain with its own accounting ownership; do not mix them into this event type without a new reviewed design.

### WALLET-REDUCER-014 — Persistent financial invariants are still absent
**Severity:** Critical integration gate

**Evidence:** No database schema, balanced journal, append-only event storage, unique database constraints, transaction locks, RLS or staff authorization is part of this PR.

**Risk:** The reducer alone cannot prevent concurrent overspend, cross-tenant writes, duplicate postings or unbalanced accounting.

**Required correction:** Implement a durable per-currency double-entry ledger and database-enforced idempotency/authorization before treating any projection as authoritative.

## Existing strengths confirmed in the current source

- Uses integer minor units and `BigInt`, avoiding floating-point money arithmetic.
- Separates buyer-global credit from seller-tenant commission debt and redemption receivable in the projection.
- Does not automatically net seller commission debt against seller redemption receivable.
- Uses a composite buyer/seller/order key for reservation totals.
- Rejects duplicate seller commission assessments for the same seller tenant/order within the projection.
- Checks reversal amount and requires reversal seller tenant/order to match the original assessment.
- Rejects decreasing `occurredAt` timestamps.
- Uses event ID and idempotency-key duplicate checks within the supplied event stream.
- Requires a unique grant source reference per buyer.
- Requires reservation IDs and verifies the buyer/seller/order tuple on redeem/release.
- Rejects duplicate buyer debt cases and debt settlement references.
- Rejects duplicate seller redemption settlement references per seller/order.
- Requires a unique commission reversal reference per original assessment.

## Not implemented by this reducer

- Balanced double-entry journal postings, durable database persistence, migrations, append-only database controls or concurrency locks.
- Verified buyer identity, buyer-owned mobile verification, secure guest checkout linking or immutable order-to-buyer binding.
- Seller acceptance event integration and the approved 7% discounted-merchandise commission calculation.
- Complete source attribution and seller-funded benefit separation.
- Refund/reversal lifecycle for mixed cash and credit tender.
- Approved seller redemption settlement method or timing; no payout automation or commission netting is authorized.
- RLS, API authorization, staff review, monitoring, reconciliation or production wallet operations.

## Required adversarial tests before reuse

1. Equal-timestamp event ordering and reordered transport batches.
2. Buyer debt assessment without trusted RINOVYX reviewer/decision provenance rejected by the authoritative service.
3. Seller commission event with wrong amount, wrong basis or no seller-acceptance provenance rejected by the authoritative integration.
4. Cross-tenant reservation, redemption and release attempts rejected at the persistence layer.
5. Concurrent reservation/capture and duplicate replay tested against PostgreSQL constraints and locks.
6. Balanced per-currency journal postings and reversal/reconciliation paths verified in integration tests.

## Acceptance before reuse

1. Resolve WALLET-REDUCER-007 through 012 or document a narrowly justified alternative with equivalent guarantees.
2. Add the adversarial unit tests above.
3. Implement persistent balanced journal postings, atomic transactions, database idempotency and concurrency protection.
4. Implement verified buyer identity and guest-order linking before wallet ownership or debt enforcement.
5. Cut over the active legacy buyer-paid deposit checkout and commission path to the approved seller-paid model before wallet integration.
6. Re-review the exact branch head and rerun all CI checks after code changes.

**Validation status:** Current reducer source head `adf7cdacf1b192ecd064f8922a87bb4d5c86157c` contains the added hardening. Exact-head CI has not yet been observed; the prior nine-job success applies only to the earlier head.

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

**Re-reviewed head:** `adf7cdacf1b192ecd064f8922a87bb4d5c86157c`  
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

New adversarial tests cover duplicate grant source, duplicate buyer debt case, duplicate buyer/seller settlement reference, multiple independent reservations for one order, duplicate reservation IDs, cross-reservation redeem/release identity mismatch, missing reservation and the earlier commission/reversal cases.

**Current validation:** GitHub Actions run `53157675585` tested exact head `adf7cdacf1b192ecd064f8922a87bb4d5c86157c`. Eight jobs succeeded; macOS verification was cancelled by workflow concurrency. The cancelled macOS job was explicitly rerun and its rerun is pending. Do not call the current head fully passed until that rerun succeeds.

The earlier sections above remain as the original review record. This section is the current remediation status and supersedes the earlier open/closed labels where they conflict.


## 14. Exact-head CI terminal state

For PR #428 head `ecdb5493aae7bdbba26066571f72b9210f42a61e`, workflow run `53157397533` has completed with overall conclusion **cancelled**. Eight of nine jobs completed successfully. The only non-success job is `verify (macos-latest, 24)`, which was cancelled while queued; this is not a test failure, but it is also not a successful validation.

Do not label this exact head fully green. A rerun of only the cancelled macOS job is the smallest validation action, subject to repository Actions-minute availability and explicit approval if it could incur paid usage. The other eight successful jobs include dependency security audit, Ubuntu/Windows runtime matrices, PostgreSQL RLS integration, Keycloak OIDC/BFF interoperability and historical migration upgrade.


## 15. New PR #428 head observed after the cancelled run

A newer PR #428 head was subsequently observed: `adf7cdacf1b192ecd064f8922a87bb4d5c86157c`. The reducer source blob remains `a0850fb4ccbb4a743cc6e1d596c5ac1521e983cd`; the test blob is now `0d65895520b52caf014b0075a1f95f69e8eed0d7`. This is a newer test-only change relative to the reviewed source snapshot. The exact-head CI run is `53157675585` and is currently in progress; do not apply the prior run's cancelled result to this newer head, and do not claim the new head is green until all jobs finish.


## 16. Follow-up review — seller-wide business reference uniqueness

**Reviewed reducer head:** `560c2a8c75a9b8d491a58dab43cd47cfcccd0a34`

A further idempotency edge case was identified and corrected: seller redemption settlement references and seller commission reversal references are now scoped to the seller tenant, not to an individual order or assessment. This prevents the same external settlement proof or reversal case reference from being reused on a different order while appearing unique.

Two adversarial tests were added:
- Reusing one seller settlement reference across two orders is rejected.
- Reusing one seller reversal reference across two commission assessments is rejected.

This remains reducer-level validation only. The production database must enforce equivalent unique constraints in the correct tenant scope and must bind evidence references to authenticated/authorized finance operations. External evidence authenticity and one-to-many allocation rules are not established by the reducer.

**CI:** the previous workflow run `53157397533` is for an earlier head and does not validate `560c2a8c75a9b8d491a58dab43cd47cfcccd0a34`. No new exact-head run had appeared at the time of this update.


## 17. Latest source correction: settlement/reversal reference uniqueness

**Latest observed PR #428 head:** `560c2a8c75a9b8d491a58dab43cd47cfcccd0a34`  
**Source blob:** `94614c1d3a4a707d248fe647c18ef956a15d43a4`  
**Test blob:** `12757f7178c8bcdfb9e7d1fd75a13467003f6ddb`

The latest source change tightens two reducer-level uniqueness scopes:
- Seller redemption settlement references are unique per seller tenant, not merely per seller/order. Reusing one bank/evidence reference across two orders is rejected.
- Commission reversal references are unique per seller tenant, not merely per original assessment. Reusing one return/case reference across separate assessments is rejected.

Two adversarial tests were added for cross-order settlement-reference reuse and cross-assessment reversal-reference reuse. This is a valid strengthening of the pure reducer; persistent database uniqueness and source-reference governance remain required.

Exact-head CI run `53158014402` is in progress at the time of this update. The earlier cancelled runs apply to earlier heads and must not be used to describe this head's result.


## 18. Runtime payload validation review and syntax correction

A newer PR #428 head added defensive runtime validation for malformed event payloads and unknown event types, with an adversarial test for null, unknown-type and non-string timestamp inputs. Static review caught a literal escaped newline in the commission-reversal validation expression that would have made the TypeScript source syntactically invalid.

The malformed source line was corrected on the branch in commit `b4bd49eb415dd941de6f3591614b1e4fe6c75e2b`. The exact source line was re-fetched after the correction and now contains a normal line break. This correction must still be validated by CI on the new exact head; no runtime success is claimed from static inspection alone.


## 19. Runtime input validation follow-up

**Reviewed reducer head:** `ede9a5a73642a4bd59d6363400197dd115b8e5e9`.

The reducer now rejects non-object/null event payloads, unknown event types, non-string common identifiers/currency/timestamps, and malformed typed identifiers before applying event logic. An adversarial test covers null payload, unknown type and non-string timestamp.

This closes a runtime-shape validation gap for the pure reducer. It does not make the reducer a trusted service boundary: callers must still validate authentication, authorization, tenant/order relationships, persisted evidence, database idempotency and transactional journal invariants. The reducer must not be exposed directly as a financial API.

**CI note:** the GitHub Actions run associated with this head (`53158067596`) was cancelled across all jobs. It is not a pass or a test failure; the latest code still requires a fresh successful exact-head CI run before acceptance.


## 20. Grant source validation follow-up

**Latest reducer head:** `4713479029bdd929963adf7939ba120b6f38cb11`.

Grant source validation is now performed for every grant event during runtime shape validation, not only when the event belongs to the buyer projection currently being rebuilt. Only `rinovyx` is accepted as the source in this reducer slice. A test now includes a non-target buyer grant with a seller source and expects rejection.

This does not implement seller-funded benefits. It deliberately prevents an unimplemented source from being silently accepted or ignored. A future seller-funded benefit domain requires its own account ownership, funding, refund and posting rules before it can be introduced.


## 21. Latest PR #428 test-only hardening

**Latest observed PR #428 head:** `7458321ab619097945fdcd67679fced82a98c9b0`.

The latest head adds an adversarial case proving that a malformed grant source is rejected even when the grant belongs to a different buyer than the buyer projection currently being rebuilt. The source validator already checks the allowed `rinovyx` funding source globally before projection logic; the new test protects that boundary from regression.

This remains a pure reducer check. Seller-funded grants are not implemented and must not be accepted as a silent no-op. The source domain remains deliberately restricted to RINOVYX-funded credit until seller-funded benefits receive a separately approved accounting model.

**CI:** no workflow run was returned for this exact head at the time of this update. Earlier cancelled runs are not evidence of success or failure for this head. Exact-head CI remains required.


## 22. Additional malformed amount and currency cases

**Latest observed PR #428 head:** `46f2d96a7d2a7812cd602ce9e2b2dd15f612bc7f`.

The test suite was extended with invalid grant-source, zero-amount, malformed currency and blank-reservation-identifier payload cases. The latest test file blob was re-fetched from the branch and contains these cases. These remain source-level test additions until the current exact-head workflow completes.

The latest workflow run is `53158239112`, attempt 2. At the last check, the security audit had succeeded, seven jobs were running and macOS verification was queued. No final CI conclusion is available yet.


## 23. Current reducer head and exact-head CI

**Current PR #428 head:** `46f2d96a7d2a7812cd602ce9e2b2dd15f612bc7f`  
**Source blob:** `a2e9fafcddaa9ce4ae60375c6fe3c0b3788a8a2b`  
**Test blob:** `b17a428f9daa8c1f8cd274bff08d33134544b29b`

The current source validates event object shape, supported event type, common identifier/currency/timestamp types, positive integer minor-unit amounts, reservation IDs, source references and reversal/settlement references. It rejects non-RINOVYX grant sources during runtime validation even when the grant is outside the buyer projection being rebuilt.

The current test suite additionally covers invalid amount, malformed currency, blank reservation ID, null/unknown event payloads, duplicate source references, reservation identity mismatch, duplicate reservation IDs, duplicate debt/settlement/reversal references, and cross-order reuse of seller settlement evidence.

**Exact-head CI:** run `53158239112` is in progress for this head. At last check, Ubuntu 24 and Dependency Security Audit had succeeded; the remaining jobs were running and macOS was queued. Do not call the current head passed until every required job completes successfully.

The earlier cancelled runs apply to earlier heads and are not substitutes for this exact-head result.


## 24. Seller tenant-scoped order projection

**Latest PR #428 reducer/test change:** `7aaaf7db3313e33b166d0ab60c184fa7ab459578`.

Seller redemption totals are now keyed by the composite `(sellerTenantId, orderId)`, rather than order ID alone. A regression test uses the same synthetic order ID in two seller tenants and verifies that their redemption receivables settle independently.

This is a defensive tenant-isolation property in the pure projection. It does not replace database composite foreign keys, RLS, tenant authorization or globally unique persisted order IDs.


## 25. Latest exact-head validation checkpoint

**Current PR #428 head:** `7aaaf7db3313e33b166d0ab60c184fa7ab459578`  
**Source blob:** `b91e305fabaecd7aba3f1b32096f4ec29a9bbaf8`  
**Test blob:** `defc5c499646580d882181cf61a28d329b4bf813`

The latest source/test pair includes the seller-tenant + order composite key for redemption totals and the cross-tenant same-order-ID regression test.

GitHub Actions run `53158458763` is the exact-head run. It completed successfully: all nine required jobs passed, including Dependency Security Audit, PostgreSQL RLS Integration, PostgreSQL Historical Migration Upgrade, Keycloak interoperability, Ubuntu/Windows verification and macOS Node 24. This validates the checked pure reducer/test source only; it does not make the reducer a persistent wallet or approve production integration.


## 26. Buyer debt assessment remains separate from buyer purchase credit

**Latest PR #428 head reviewed:** `281284806cc0ad2ef2028c0d15c1a4f5be5909df`  
**Source blob:** `ade456315acfcd4cc7405364643cee561ac05385`  
**Test blob:** `9f00adb656ba85ff5783edf54c2a795047d78ec1`

The latest reducer source has removed `creditAppliedMinorUnits` from `buyer_debt_assessed`. Debt assessment now adds the full assessed amount to buyer debt and leaves buyer available credit untouched. The tests explicitly verify that a 250,000-unit debt assessment leaves 100,000 units of buyer credit available while setting `newOrdersBlocked: true`, and that debt assessment can occur without any buyer credit balance. This is aligned with the current product boundary: the debt gate compares assessed debt with usable credit without silently consuming that credit.

The latest reducer still carries only a `caseId` as the debt-case linkage. A case identifier is not proof that RINOVYX independently reviewed the evidence, confirmed buyer responsibility, notified the buyer, or completed any required appeal/review step. The pure reducer validates projection arithmetic and duplicate case references; it cannot establish those operational facts.

**Disposition:** the previous nonzero credit-application behavior is removed from the latest reducer and should not be reintroduced without a separate explicit founder decision. Before production debt assessment is enabled, the persistent debt service must require independently reviewed evidence, reviewer identity/authority, immutable decision provenance, buyer notification and appeal/settlement history. The order gate may compare the resulting debt with usable credit, but assessment itself must not debit the wallet.


## 27. Founder-approved seller-acceptance capture contract — integration gap

**Decision update:** The founder has now explicitly approved the same seller-acceptance transition as the trigger for both buyer-credit capture and seller commission assessment. These remain separate ledger events/accounts and must be committed atomically with the order acceptance.

Required preconditions and effects:
- The buyer must first confirm the final server-generated order quote and explicitly authorize the exact buyer-credit amount.
- Buyer credit is reserved against that quote before seller acceptance; reservation is not consumption.
- Seller acceptance of that exact order snapshot is the single capture trigger.
- At acceptance, consume the reserved buyer credit exactly once, create an equal seller-redemption payable, and assess the seller's 7% commission from the immutable final discounted-merchandise basis (tax and shipping excluded).
- The order transition and all associated postings must succeed or roll back together. Duplicate/replayed acceptance must not duplicate capture, payable or commission.
- If the seller rejects or the offer expires before acceptance, release the reservation without consumption.
- No automatic netting is permitted between seller commission debt and seller redemption receivable.

**Current reducer gap:** PR #428 still exposes buyer_credit_redeemed and seller_commission_assessed as independent events. It does not carry a trusted seller-acceptance event, buyer quote-authorization evidence, immutable financial snapshot ID, commission policy version or database transaction boundary. A pure event sequence can therefore project a redemption without proving that the seller accepted the order. The reducer must remain a projection prototype; do not connect it directly to an API or treat it as proof of acceptance.

**Current-main order integration gap:** src/api/rinovyx-order-router.ts still uses the legacy draft-to-confirmed transition. Storefront-originated confirmation requires the legacy deposit-verification path when a deposit snapshot exists, requires confirmSubtotalOnly: true, writes a legacy-subtotal-only-v1 financial snapshot with zero discount/tax/shipping, and does not perform buyer-global wallet capture or the approved seller-paid 7% assessment. The public storefront still creates legacy deposit-v1 order intents. The existing buyer identity path does not yet bind the order to a verified global users.id suitable for wallet ownership. These are cutover blockers, not safe places to add a partial debit.

**Implementation gate:** Before runtime code is connected, add a versioned acceptance service/port that validates buyer quote consent, verified global buyer identity, tenant/order binding, reservation, complete immutable net-merchandise snapshot, commission policy version and rounding rule. Persist the capture, seller payable, commission receivable/revenue and order transition in one database transaction with balanced per-currency journal entries, unique constraints, concurrency locks, RLS and an outbox. No migration has been selected because the repository contains conflicting migration histories across open branches.

The approved seller settlement cap is 2,000,000 toman (20,000,000 IRR); its scope (per settlement or total outstanding/eligible receivable) remains unresolved. Commission minor-unit rounding, credit expiry and post-acceptance cancellation/refund/reversal rules also remain unresolved.
