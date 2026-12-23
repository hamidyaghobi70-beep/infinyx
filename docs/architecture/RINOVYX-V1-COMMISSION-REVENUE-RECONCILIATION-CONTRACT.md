# RINOVYX V1 — Buyer Deposit Bank Reconciliation and Commission Settlement Contract

**Revision:** 0.3.0  
**Status:** CURRENT V1 ENGINEERING CONTRACT — DESIGN / PARTIAL IMPLEMENTATION; LIVE BANK FEED, REFUND EXECUTION AND FULL DELIVERY-DISPUTE WORKFLOW NOT IMPLEMENTED  
**Decision date:** 2026-12-20

> **CURRENT V1 AUTHORITY.** This contract implements the founder-approved refundable 7% buyer-deposit model. The deposit remains a refundable customer-fund liability until the buyer confirms satisfaction or the server-enforced two-hour response window expires without a response or timely objection. At explicit satisfaction or no-response expiry, the same 7% deposit is released from that liability and recognized as RINOVYX's 7% seller-commission revenue; no second 7% is charged. A timely objection holds settlement. Silence is not proof of receipt and does not waive statutory withdrawal, return, warranty or consumer rights. The remaining 93% is paid directly by the buyer to the seller and is never RINOVYX revenue, custody or refund liability. A later valid complaint/return is a separate post-settlement remedy; seller responsibility for the goods and the seller-direct 93% remains with the seller. See `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and Issue #338 for the remaining state-machine implementation.

## 1. Approved money-flow boundary

This contract supersedes the earlier seller-remitted commission model. RINOVYX V1 uses one buyer deposit to settle the seller's one 7% commission:

- Every seller, product, all current categories and every category added in the future use exactly **7% (700 basis points)**. The database defaults new category-rate rows to 700 bps and rejects any new non-700 rate; order-item snapshots must match the immutable policy row.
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
| deposit_verified | An authorized RINOVYX admin approves the declaration after manual review of available evidence and recipient-side account records; no bank API/provider observation is claimed | Deposit liability is recorded; seller order may proceed |
| seller_accepted / seller_rejected | Seller accepts or rejects the order | No commission recognition |
| seller_delivery_notice_recorded | Seller submits a valid delivery notice; server persists the authoritative timestamp and computes deadline = notice timestamp + 2 hours | Deposit remains a refundable liability; seller assertion alone is not proof of successful delivery |
| buyer_receipt_confirmed | Verified buyer confirms receipt within the 2-hour window | Eligible for completion only if no blocking objection, cancellation, return, complaint or dispute case exists and legal/contract conditions are met |
| buyer_objection_recorded | Buyer files an objection within the 2-hour window | Atomically place dispute hold; deposit release and commission settlement remain blocked until authorized resolution |
| objection_window_expired | Server-side deadline worker confirms the 2-hour window elapsed with no buyer response or timely objection | Automatically releases the refundable deposit liability and recognizes the same 7% as RINOVYX commission, provided no timely objection or other pre-settlement blocking hold exists; silence is not proof of receipt and does not waive later statutory remedies |
| commission_settlement_recognized | Buyer confirmation or valid no-objection expiry establishes the completion path; no blocking case remains | Deposit is reclassified from refundable liability to settlement of the seller's flat 7% commission |
| refund_initiated / refund_completed | Deposit is returned for an unsuccessful order | Full refund obligation is tracked; no commission is earned |

A seller delivery notice alone is not successful delivery. Persist the server timestamp and deadline; do not trust client clocks. A buyer objection submitted within the 2-hour window atomically places a dispute hold. Expiry without objection may advance the order only under the accepted seller terms and applicable law. The 2-hour operational window never waives or shortens statutory consumer rights.

A buyer declaration, transfer reference, uploaded receipt image or seller assertion is not proof of payment by itself. V1 requires an authorized platform finance admin to inspect the available evidence and the recipient's own account records outside the product, then record an audited approve/reject decision with fresh MFA. The order must not proceed as paid until that manual approval commits the `deposit_verified` event.

## 4. V1 manual review and future provider evidence

V1 does not use a bank API, bank feed, open banking, webhook, automatic bank observation or provider-backed transaction verification. The manual reviewer must independently compare the available recipient-side account records with the immutable order amount, configured RINOVYX destination and buyer-declared transfer reference. A receipt image or buyer-entered reference alone is never sufficient.

The V1 admin decision is recorded with reviewer identity, timestamp, decision and audit evidence. The manual `deposit_verified` event must not contain fabricated bank transaction IDs or bank settlement timestamps. Duplicate declarations, mismatched amounts/references/destination, expired credentials, repeated approvals and uncertain outcomes fail closed. The existing exact-match bank-observation helper may be retained for a future explicitly approved provider integration, but it is not a V1 dependency and must not be represented as active verification.

## 5. Refund and post-success rules

- If the seller rejects, cannot supply, fails to deliver, or the transaction otherwise does not complete, the entire deposit must be refunded.
- Refund obligation, manual transfer execution and recorded completion must be separate auditable steps with idempotent references.
- V1 does not dispatch or verify refunds through an automated bank/provider connection. An authorized admin must manually execute the approved refund outside the product and record the decision/evidence; an uncertain outcome remains held for reconciliation.
- A deposit must never be treated as earned commission merely because it was received.
- After platform-share recognition, a return, chargeback or legally required refund requires a separately designed, versioned commission-reversal and buyer-refund workflow. Until that workflow is implemented and tested atomically, such events remain fail-closed; do not silently edit or delete the original ledger history.
- Any valid objection, cancellation or complaint hold recorded before the settlement deadline blocks ordinary commission recognition until authorized resolution. A later statutory complaint, warranty claim or legally valid return after settlement is a distinct post-sale remedy and must not be conflated with the expired ordinary response window.

## 6. Account, legal and operational controls

- The designated account is founder-owned but must be used exclusively for RINOVYX platform operations.
- Do not commit account numbers, IBANs, credentials, certificates, session tokens or statement files containing personal data to the repository.
- Obtain written confirmation that the designated account and manual card-to-card/IBAN collection are permitted for the intended RINOVYX use. V1 does not require read-only statement access or a bank integration.
- Obtain legal and accounting review of the natural-person account holder's role, customer-fund holding, refund obligations, tax treatment, consumer rights and disclosure language.
- No automatic seller suspension or enforcement is authorized by this contract.
- No production payment activation, bank credential use, bank connection, live transfer or real refund is authorized by this engineering contract.

## 7. Current implementation status

Implemented in source/CI:

- Unified immutable 7% policy for all current and future categories, enforced by migration 148.
- Server-side order-intent and deposit quote calculation with aggregate half-up rounding and deterministic line allocation.
- Encrypted buyer contact storage and immutable deposit snapshots.
- Append-only deposit ledger with uniqueness, tenant RLS and database chronology guards.
- Existing financial paths remain fail-closed unless their persisted prerequisites are met; the 2-hour no-objection expiry path is a policy contract only and is not yet implemented as a server-side deadline worker or complete order state machine.
- Buyer-bound payment declaration API records only `payment_reported`; it never verifies payment.
- Migration 131 and the platform finance API/UI provide audited manual admin verification/rejection with fresh MFA. Manual approval creates `deposit_verified` without fabricated bank transaction fields and triggers the existing internal notification transactionally.
- Migration 134 and the buyer storefront UI provide order-token-authorized RINOVYX deposit instructions and transfer-reference submission. The immutable 7% amount is read from the order snapshot; account-holder/card/IBAN values are read only from runtime secrets. Missing or invalid configuration fails closed.
- Seller receiving instructions remain separate and apply only to the direct 93% buyer-to-seller payment.

Not implemented or not proven:

- Runtime secret-manager configuration and an active runtime capable of serving the official RINOVYX destination; no real account values are committed to the repository.
- Optional declaration-bound private receipt evidence and reviewer-only access, if retained in the V1 scope.
- A governed manual refund execution and reconciliation workflow with evidence, idempotency and uncertain-outcome handling.
- Final legal/accounting approval, independent security review and private-staging end-to-end acceptance.

## 8. Activation gate

**NO-GO for real-money checkout.** Keep transfers disabled until runtime destination secrets are configured and validated, order-bound buyer authorization and manual admin review pass private staging, manual refund/reconciliation controls are accepted, and legal/accounting plus independent security reviews are complete. No bank feed or automated transfer integration is required or permitted for V1. A passing source CI run does not authorize real payments.


## 8. Financial classification and post-settlement remedies — founder clarification 2026-12-20

- Refundable buyer deposit: until buyer satisfaction or the no-response two-hour deadline, the received 7% is recorded as a refundable customer-fund liability, not earned revenue and not operating cash.
- RINOVYX revenue: when the buyer confirms satisfaction, or when the server-enforced two-hour window expires without a response/timely objection, that same 7% is recognized as the platform's seller-commission revenue. It is not a second fee.
- Seller-direct amount: the 93% balance is paid by the buyer directly to the seller at handoff. RINOVYX never holds, recognizes, refunds or settles that amount.
- Timely complaint/objection: an objection submitted within the two-hour window blocks release and commission recognition until a governed decision. A complaint is not itself a refund transfer.
- Post-settlement complaint/return: statutory consumer rights remain available after the operational window. The seller remains responsible for product conformity, quality, delivery and any seller-side repayment/remedy. Any legally required reversal of the platform's 7% must use the existing linked immutable reversal accounting path; the seller-direct 93% is addressed between buyer and seller. Partial refunds remain blocked until a separately approved policy exists.
- Refund evidence: a refund request, initiated bank transfer, independently verified transfer evidence and completed refund are separate states. refund_completed is recorded only after the actual transfer is independently reconciled; uncertain outcomes remain held.

## Founder override — immediate platform revenue recognition (2026-12-23)

This override supersedes conflicting recognition timing and money-boundary statements elsewhere in this contract:

- RINOVYX provides infrastructure only and does not manage the seller's commercial or fulfilment operations. Price, discounts, packaging, delivery method and shipping cost are set solely by the seller and buyer agreement; RINOVYX does not collect or settle those amounts.
- The buyer pays the fixed 7% of eligible merchandise value to RINOVYX as the order deposit. Upon actual receipt, confirmed by the authorized V1 manual review and committed `deposit_verified` event, the entire 7% is recognized as RINOVYX platform revenue immediately. It is not held for the seller and is not contingent on delivery or the two-hour response window. The seller pays no second 7%.
- The remaining 93% is paid directly by the buyer to the seller and is outside RINOVYX custody, revenue, expenses and settlement operations.
- Delivery and the two-hour buyer confirmation/objection window govern operational order status and case handling, not the timing of the platform's 7% revenue recognition.
- Any refund legally/contractually owed from the platform's 7% is a separate, explicitly authorized and auditable revenue reversal linked to the original recognition journal. It does not create custody or refund responsibility for the seller-direct 93%.
- A buyer declaration or receipt image is not receipt of money. Revenue recognition follows only verified receipt, never the buyer's unverified claim.

The TypeScript ledger reducer and unit tests have been updated, and migration 156 adds the forward-only immediate-recognition event/journal path. Exact-head PostgreSQL/RLS and accounting integration validation remains pending. Older migrations retain their historical definitions; migration 156 supersedes their deferred-recognition behavior for new verified deposits. Never mutate historic journal batches. This document does not authorize live transfers, production migrations, merge or deployment.
