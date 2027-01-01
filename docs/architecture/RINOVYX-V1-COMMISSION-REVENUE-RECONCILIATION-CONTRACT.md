> **JANUARY 2027 SUPERSESSION NOTICE — HISTORICAL FINANCIAL CONTRACT.** This contract describes the December 2026 buyer-paid refundable 7% deposit and delivery-confirmation settlement model. It is not the operative January 2027 model. The current approved target is a seller-paid flat 7% commission on final discounted merchandise value (tax/shipping excluded), assessed once at seller acceptance; buyer merchandise payment is direct to the seller, and RINOVYX-funded buyer credit is accounted separately with a seller receivable. No two-hour RINOVYX-managed delivery deadline applies. Preserve this contract and its implementation evidence for history; do not use it to implement or activate current financial flows. Current target/gap review: [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430) (both draft/unmerged).

# RINOVYX V1 — Buyer Deposit Bank Reconciliation and Commission Settlement Contract

**Revision:** 0.3.0  
**Status:** CURRENT V1 ENGINEERING CONTRACT — DESIGN / PARTIAL IMPLEMENTATION; LIVE BANK FEED, REFUND EXECUTION AND FULL DELIVERY-DISPUTE WORKFLOW NOT IMPLEMENTED  
**Decision date:** 2026-12-20

> **CURRENT V1 AUTHORITY.** This contract implements the founder-approved refundable 7% buyer-deposit model. The deposit remains a refundable liability until successful order completion; after successful completion it settles the seller's 7% commission. The remaining 93% of the merchandise amount is paid directly by the buyer to the seller. It is not a separate buyer service fee. The seller's valid delivery notice starts a 2-hour buyer confirmation/objection window; a timely objection holds deposit release and commission settlement. Statutory withdrawal, return and warranty rights remain independent. See `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and Issue #338 for the remaining state-machine implementation.

## 1. Approved money-flow boundary

This contract supersedes the earlier seller-remitted commission model. RINOVYX V1 uses one buyer deposit to settle the seller's one 7% commission:

- Every seller, product and category uses the same commission rate: **7% (700 basis points)**.
- Commission eligibility uses a **30-day** window from a valid, auditable RINOVYX attribution event. A view or impression alone is not proof of purchase and cannot independently trigger commission attribution. The event identity and timestamp must be recorded server-side; this does not restore the superseded campaign-only rule or create category-specific rates.
- The buyer deposit is **7% of the merchandise subtotal**. Separately stated shipping and tax are excluded.
- The buyer pays that deposit to the designated RINOVYX account. The buyer-facing label is "order deposit"; it is not a separate buyer fee.
- The remaining merchandise amount is paid by the buyer directly to the seller. RINOVYX does not receive or transfer that remainder.
- Under the separate seller agreement, after a successful transaction RINOVYX retains the same deposit as settlement of its 7% seller commission. No second commission is charged to the seller.
- The deposit is refundable and is not recognized as RINOVYX revenue before the success condition is met.
- A failed or uncompleted order results in a full deposit refund and no earned commission.

The current bank account is expected to be held in the founder's legal name and reserved exclusively for RINOVYX operations. It must not be described as a corporate account or as belonging to a legal entity that has not been formed. Bank, legal, tax and accounting eligibility must be confirmed before real funds are accepted.

## 2. Commission basis and rounding

- Merchandise subtotal is the sum of immutable order-item prices multiplied by quantities, before any separately represented seller-funded discount.
- Shipping and separately stated tax are excluded.
- The deposit is calculated once against the complete order subtotal using integer minor units and half-up rounding.
- Per-item deposit values are deterministic cumulative allocations; their sum must equal the order-level deposit exactly.
- The order snapshots the 700-basis-point policy version, rate, merchandise subtotal, deposit and seller remainder. Historical snapshots are immutable.
- V1 currently has no separate discount-price field in the deposit order contract. A seller must not represent a changed catalogue price as a discount while expecting the old price to remain the commission basis.

## 3. Required transaction state machine

| State/event | Meaning | Financial treatment |
|---|---|---|
| order_intent_created | Buyer submits order details and accepts buyer terms | No payment and no revenue |
| deposit_declared | Buyer submits transfer reference/amount | Unverified claim only |
| deposit_verified | Trusted bank evidence exactly matches the RINOVYX account and order declaration | Deposit liability is recorded; seller order may proceed |
| seller_accepted / seller_rejected | Seller accepts or rejects the order | No commission recognition |
| seller_delivery_notice_recorded | Seller submits a valid delivery notice; server persists the authoritative timestamp and computes deadline = notice timestamp + 2 hours | Deposit remains a refundable liability; seller assertion alone is not proof of successful delivery |
| buyer_receipt_confirmed | Verified buyer confirms receipt within the 2-hour window | Eligible for completion only if no blocking objection, cancellation, return, complaint or dispute case exists and legal/contract conditions are met |
| buyer_objection_recorded | Buyer files an objection within the 2-hour window | Atomically place dispute hold; deposit release and commission settlement remain blocked until authorized resolution |
| objection_window_expired | Server-side deadline worker confirms the 2-hour window elapsed without a timely objection | May proceed to completion under accepted seller terms and applicable law, provided no independent legal return/withdrawal or other blocking case exists |
| commission_settlement_recognized | Buyer confirmation or valid no-objection expiry establishes the completion path; no blocking case remains | Deposit is reclassified from refundable liability to settlement of the seller's flat 7% commission |
| refund_initiated / refund_completed | Deposit is returned for an unsuccessful order | Full refund obligation is tracked; no commission is earned |

A seller delivery notice alone is not successful delivery. Persist the server timestamp and deadline; do not trust client clocks. A buyer objection submitted within the 2-hour window atomically places a dispute hold. Expiry without objection may advance the order only under the accepted seller terms and applicable law. The 2-hour operational window never waives or shortens statutory consumer rights.

A deposit declaration, uploaded receipt image, buyer assertion or seller assertion is not independent bank evidence. The order must not be sent to the seller as paid until the trusted bank verification path has committed the deposit event.

## 4. Bank-feed matching and trust requirements

A trusted adapter must authenticate the Bank Melli/provider feed and bind it to the designated RINOVYX destination account before invoking the pure matcher in `src/core/rinovyx-deposit-transfer.ts`.

A match requires all of the following:

1. A verified provider observation, never a buyer-supplied bank transaction ID.
2. The exact configured RINOVYX destination account.
3. Exact positive IRR amount equal to the order's deposit.
4. Exact normalized transfer reference associated with the order.
5. A stable bank transaction ID and provider event identity.
6. A valid provider settlement timestamp and a non-reversed/settled transaction state.
7. Transactional uniqueness so one bank transaction cannot fund two orders.
8. Idempotency and immutable payload fingerprints so retries cannot double-post or alter an earlier event.

Amount/date-only matching, approximate matching, screenshot OCR, browser redirects, seller attestations and buyer-submitted references are not sufficient. Ambiguous, duplicated, delayed, reversed, partial, mismatched or unverified events remain unverified and are quarantined for exception handling.

The pure matcher is a deterministic comparison helper, not a bank adapter, authenticity verifier, persistence layer or payment confirmation service.

## 5. Refund and post-success rules

- If the seller rejects, cannot supply, fails to deliver, or the transaction otherwise does not complete, the entire deposit must be refunded.
- Refund initiation and bank-confirmed refund completion must be separate immutable events with idempotent references.
- A refund obligation remains open until the trusted bank source confirms the outgoing transfer.
- A deposit must never be treated as earned commission merely because it was received.
- After platform-share recognition, a return, chargeback or legally required refund requires a separately designed, versioned commission-reversal and buyer-refund workflow. Until that workflow is implemented and tested atomically, such events remain fail-closed; do not silently edit or delete the original ledger history.
- Any open/responded cancellation, return or complaint case blocks commission recognition. The database must serialize case creation against recognition.

## 6. Account, legal and operational controls

- The designated account is founder-owned but must be used exclusively for RINOVYX platform operations.
- Do not commit account numbers, IBANs, credentials, certificates, session tokens or statement files containing personal data to the repository.
- Obtain written Bank Melli confirmation that the account and the intended platform-deposit collection/read-only statement access are permitted for this purpose.
- Obtain legal and accounting review of the natural-person account holder's role, customer-fund holding, refund obligations, tax treatment, consumer rights and disclosure language.
- No automatic seller suspension or enforcement is authorized by this contract.
- No production payment activation, bank credential use, bank connection, live transfer or real refund is authorized by this engineering contract.

## 7. Current implementation status

Implemented in source/CI:

- Unified immutable 7% policy for all supported categories.
- Server-side order-intent and deposit quote calculation with aggregate half-up rounding and deterministic line allocation.
- Encrypted buyer contact storage and immutable deposit snapshots.
- Append-only deposit ledger with uniqueness, tenant RLS and database chronology guards.
- Existing financial paths remain fail-closed unless their persisted prerequisites are met; the 2-hour no-objection expiry path is a policy contract only and is not yet implemented as a server-side deadline worker or complete order state machine.
- Pure exact-match helper for comparing a buyer deposit declaration with a bank observation.
- Public order intent remains fail-closed for actual payment; the API responds `payment_not_enabled`.

Not implemented or not proven:

- Official Bank Melli or approved provider feed for the actual designated account.
- Trusted provider authentication, immutable bank-event ingestion and transactional bank transaction uniqueness.
- A payment declaration/verification API and the authorized database append path for `deposit_verified`.
- Automated refund execution and bank-confirmed refund evidence.
- A verified buyer-to-order ownership channel (provider-backed OTP or an equivalent approved verification method).
- The complete seller delivery-notice / buyer confirmation-or-objection API and server-side 2-hour deadline worker, including transactional race handling, idempotency, and the narrowly scoped ledger append function.
- A versioned post-recognition refund/commission reversal workflow.
- Final legal/accounting/bank approval and staging end-to-end testing.

## 8. Activation gate

**NO-GO for real-money checkout.** Payment remains disabled until bank feed, verified buyer ownership, payment confirmation, refunds, receipt confirmation, dispute behavior, legal/accounting review and staging acceptance are complete. A passing source CI run does not authorize real payments.
