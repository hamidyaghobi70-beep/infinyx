# RINOVYX — Buyer Payment Receipt Submission Policy R0.1

**Decision status:** FOUNDER-DIRECTED PRODUCT RULE  
**Implementation status:** DRAFT — SPECIFICATION UPDATED; CODE NOT YET IMPLEMENTED / NOT DEPLOYED

## 1. Mandatory buyer action

When an order is paid directly to the seller's designated bank account, the buyer MUST submit the payment receipt/proof to RINOVYX through the relevant order flow.

A buyer's statement that payment was made, a seller-side message, or an unlinked receipt is not sufficient to register the payment against an order.

## 2. Order and receipt lifecycle

The implementation must distinguish these states:

1. `awaiting_payment_receipt` — the order exists, but no buyer receipt has been submitted.
2. `receipt_submitted` — the buyer has uploaded a receipt linked to this exact order.
3. `payment_under_review` — the receipt is awaiting verification.
4. `payment_confirmed` — the payment has been independently verified and matched to the order.
5. `receipt_rejected` — the submitted receipt was rejected; the buyer must receive a clear reason and may submit a corrected receipt.
6. `payment_disputed` — conflicting, duplicate, reversed, or otherwise suspicious payment evidence requires review.

Receipt submission registers the buyer's payment claim and evidence with RINOVYX; it does NOT by itself prove that funds reached the seller or authorize a commission assessment.

## 3. Receipt-to-order binding

- Require an authenticated buyer/order capability before accepting a receipt.
- Bind every receipt to one order, one seller tenant, the expected amount and currency.
- Record submission time, uploader identity, immutable file reference, file digest, and audit correlation ID.
- Enforce file type, size, malware/content checks, private storage, and access control.
- Prevent the same receipt/file digest or bank reference from being silently reused across unrelated orders; duplicates must be flagged for review.
- Preserve prior submissions and review decisions as an audit history. A replacement receipt must not erase the original.
- Do not expose buyer private information or bank details to the seller beyond the minimum operational information legally required.

## 4. Verification and financial safety

- A receipt image is evidence, not authoritative bank settlement data.
- Verification must match amount, currency, beneficiary/seller account, transaction reference and payment date against the order and available seller/bank evidence.
- Verification actor, decision, reason, timestamp and evidence reference must be auditable.
- Final verification authority: an independent RINOVYX finance officer, separate from the seller and buyer, reviews and decides each receipt. The seller may not approve their own payment evidence. Finance permissions must be narrowly scoped, tenant-isolated where applicable, and fully audited. Any bank-statement/provider integration remains a separate implementation decision.
- No automated acceptance based only on OCR, image appearance, or buyer-entered transaction text.

## 5. Commission and fulfilment gates

- Receipt submission alone does not make an order commission-eligible.
- Commission assessment remains blocked until payment is confirmed, the order is fulfilled, and attribution requirements are satisfied.
- Commission basis continues to use original merchandise line amounts before seller-funded discounts and excludes shipping, as separately specified by the commission policy.
- Cancelled, rejected, reversed, or unverified payments must not generate a commission assessment.
- Refunds, chargebacks, reversals and disputes must follow the existing financial adjustment/dispute ledger; never rewrite historical receipt or assessment records.

## 6. Buyer-facing communication

Before or at checkout, explain that:
- payment is made to the seller's designated account using the order's exact payment instructions;
- the buyer must return to RINOVYX and submit the receipt for the relevant order;
- the purchase payment claim is registered after successful receipt submission;
- payment remains pending verification until RINOVYX confirms the evidence;
- the buyer can view status and any rejection reason in the order page.

## 7. Required implementation work

- Buyer-facing receipt upload endpoint and order page flow.
- Private receipt storage adapter; no public file URLs.
- Receipt metadata and append-only review history schema.
- Buyer authentication/authorization and strict order-to-tenant isolation.
- Staff/finance review queue with explicit permissions and dual-control where required.
- Notifications for submitted, accepted, rejected and disputed receipts.
- Idempotency, duplicate detection, audit logging, rate limits and abuse protection.
- Tests for cross-tenant access, wrong amount/currency, duplicate receipt, forged metadata, replacement history, rejected receipt, reversal, and commission gating.

## 8. Governance boundary

This document records the mandatory buyer-submission rule. It does not authorize production migration, deployment, bank/provider activation, automatic payment confirmation, or financial execution. Keep implementation changes in a draft pull request until security, finance, and end-to-end tests pass and the applicable release approvals are granted.
