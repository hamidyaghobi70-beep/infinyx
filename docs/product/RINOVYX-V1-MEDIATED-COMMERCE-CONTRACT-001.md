# RINOVYX V1 — Mediated Commerce Contract

- Status: required product/engineering contract; implementation and release approval pending.
- Authority: Founder clarification recorded in PR #201 on 2026-12-12. This contract supersedes conflicting earlier descriptions.
- Scope: RINOVYX V1 public storefront orders, payment evidence, communications, privacy, and commission boundaries.

## 1. Platform role and communications

RINOVYX is the sole communication and transaction coordinator between buyer and seller for orders originating through a RINOVYX storefront.

- Buyers and sellers must not receive one another's direct contact details through RINOVYX.
- Order questions, acceptance, delivery coordination, cancellation, returns, refunds, and complaints must be mediated through RINOVYX.
- Public storefront responses, order APIs, notifications, exports, logs, and support views must not accidentally disclose the other party's private contact details.
- The platform must retain an auditable communication and status history.

## 2. Seller receiving-account verification

Before a seller can accept a storefront order, the seller must register a receiving bank account in RINOVYX.

- Store the required account identifiers (including card number and IBAN/Sheba where applicable), account-holder name, verification state, verification source, timestamps, and version.
- Protect sensitive account data using least-privilege access, encryption appropriate to the deployment, redaction in logs, and audited changes.
- Account changes create a new version; never silently overwrite the account version attached to an accepted order.
- Do not imply that storing card/IBAN details gives RINOVYX visibility into incoming transfers.

## 3. Buyer payment and verification

- After seller acceptance, show the buyer the exact payable amount and the currently verified seller receiving-account destination.
- Buyer transfers funds directly to that seller account. Buyer purchase funds must not pass through or be held in RINOVYX custody.
- Buyer may submit a transfer reference/receipt as evidence. An uploaded image or a buyer/seller assertion is not independent proof of payment.
- A PAID state requires confirmation from an approved, lawful, authoritative bank/open-banking/transaction-evidence source that is actually integrated and available for this purpose.
- If no such source is configured, unavailable, inconclusive, or mismatched, retain PENDING/UNKNOWN. Fail closed; never infer PAID.
- Record verification source, evidence reference, amount, currency, timestamps, decision, and audit correlation without exposing credentials.

## 4. Commission separation

RINOVYX commission is a separate seller obligation and separate transfer/settlement process. It must not be conflated with the buyer's direct payment to the seller. No split settlement or custody of buyer funds by RINOVYX is implied by this contract.

## 5. Required order lifecycle

The implementation must represent, at minimum, distinct states for request submission, seller acceptance/rejection, awaiting payment, payment pending verification, payment verified, fulfillment/delivery coordination, delivered/received, cancellation, return/refund, and dispute/complaint handling. Transitions must be authorized, tenant-scoped, idempotent where applicable, and auditable.

A seller's receiving-account version and the exact accepted order amount/currency must be snapshotted onto the order. Later edits to seller account details or product prices must not mutate accepted order evidence.

## 6. Release-blocking acceptance tests

1. Buyer and seller cannot retrieve each other's phone, email, address, or direct messaging identifiers from public APIs, order APIs, notifications, or logs.
2. Buyer and seller communications and all supported order events are mediated and auditable by RINOVYX.
3. An unverified or changed seller receiving account cannot be used for a newly accepted order.
4. Accepted orders retain the exact receiving-account version, amount, and currency shown to the buyer.
5. A receipt upload or seller assertion alone never changes payment state to PAID.
6. Missing/unavailable/ambiguous bank evidence leaves payment PENDING/UNKNOWN.
7. Only an approved authoritative verification result matching order, amount, and currency can mark payment PAID.
8. Buyer funds are never routed into RINOVYX custody; commission is recorded separately.
9. Cross-tenant access is denied; sensitive account data is redacted and access/change events are audited.
10. Cancellation, delivery, return, refund, and complaint transitions preserve immutable history and do not retroactively rewrite payment evidence.

## 7. Explicit release gates

This document does not authorize a bank-provider connection, collection of real bank credentials, production migration, deployment, public storefront activation, or financial transaction. Those require separate security, legal, provider, and Founder approvals. Until a valid verification source is approved and implemented, automated PAID confirmation remains disabled and payment status remains PENDING/UNKNOWN.
