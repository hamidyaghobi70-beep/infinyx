# RINOVYX Bank-Match Evidence Model and Payment State Machine

**Status:** DESIGN CONTRACT ONLY — NOT IMPLEMENTED — NOT APPROVED FOR MERGE  
**Date:** 2026-12-10  
**Scope:** Buyer-to-seller payment verification and its bridge to OFG-02. This is distinct from seller-to-RINOVYX commission settlement.

## 1. Critical flow separation

RINOVYX has two different money movements. They must never share a generic "payment verified" record:

1. **Buyer → seller:** buyer pays the seller using the seller payment destination captured in the buyer checkout, then submits a receipt to RINOVYX. Finance independently verifies that the seller received the exact order payment. This evidence may qualify the order for OFG-02.
2. **Seller → RINOVYX:** seller later pays the assessed commission into the RINOVYX settlement account. The existing daily settlement workflow records a seller payment submission and an independent RINOVYX finance verification.

The buyer's receipt is not evidence that the seller paid RINOVYX. A seller's commission settlement submission is not evidence that the buyer paid the seller. Do not reuse `rinovyx_settlement_payment_submissions` or `rinovyx_financial_ledger` as the buyer's order-payment evidence.

## 2. Buyer payment destination and matching target

The buyer checkout already snapshots `payment_instruction_id` and `payment_instruction_version`. The bank-match record must bind to that exact immutable seller payment instruction version. A later change to a seller's IBAN/payment destination must not alter the beneficiary against which an earlier checkout is reconciled.

The match target is the seller beneficiary captured in the checkout, not automatically RINOVYX's own Sheba account. The actual evidence source may be an authenticated bank feed/statement or a controlled independent finance verification process. The implementation must declare which source is authoritative and must not represent manual visual review of a buyer-uploaded image as bank-feed confirmation.

## 3. Proposed append-only evidence model

Design the following logical records; names are illustrative and must be checked against the final migration lineage before implementation.

### A. `rinovyx_bank_payment_evidence`

One immutable bank-side evidence event per observed credit/debit/reversal:
- evidence ID, source/provider key, source account reference, external transaction ID;
- normalized transaction direction and lifecycle state;
- amount in integer minor units, currency code and exponent;
- bank posted/value timestamp and source-retrieved timestamp;
- beneficiary account reference/token and payer metadata where available and necessary;
- source artifact hash/reference and source authenticity/verification method;
- immutable raw-source digest or normalized payload digest;
- created-at timestamp.

Uniqueness must prevent duplicate ingestion of the same source transaction, using a compound source/provider/account/transaction identity. Do not use a buyer-uploaded receipt's own SHA as the bank transaction identity.

### B. `rinovyx_order_payment_matches`

One append-only decision/event stream binding:
- tenant, order, buyer checkout and buyer receipt;
- exact seller payment instruction ID and version from checkout;
- exact OFG financial snapshot ID and calculation version;
- bank evidence ID;
- matched amount/currency/exponent;
- match state, reviewer, reviewed-at, decision reason, correlation ID and idempotency key.

Enforce that one bank credit cannot satisfy multiple orders. If split/partial payments are to be supported, they require a separately approved allocation model; do not silently weaken one-credit/one-order uniqueness. Overpayments and ambiguous matches remain exceptions until policy is approved.

### C. Corrections and reversals

Do not UPDATE/DELETE verified bank evidence or accepted matches. Add compensating events such as `reversed`, `voided`, `duplicate_detected` or `disputed`, each linked to the original event and supported by source evidence and reviewer identity. A reversal must invalidate downstream eligibility through a traceable state transition; it must not rewrite historical snapshots or erase the original receipt.

## 4. State machine

Keep file scanning, document review, bank matching and order payment state separate.

| Layer | Allowed states | Meaning |
|---|---|---|
| Uploaded receipt file | `quarantined`, `clean`, `rejected` | Malware/content scan outcome only |
| Receipt review | `submitted`, `under_review`, `file_accepted`, `rejected`, `disputed` | Review of the uploaded artifact; not proof of funds |
| Bank evidence | `observed`, `authenticated`, `reversed`, `unavailable` | Status of the independent bank-side evidence |
| Order payment match | `unmatched`, `matched`, `rejected`, `disputed`, `reversed` | Independent reconciliation decision |
| Order financial eligibility | `not_eligible`, `eligible`, `suspended`, `reversed` | Derived from bank match + OFG snapshot and policy |

A transition to `matched` is permitted only after an authorized independent finance actor or trusted verifier confirms all required match predicates. `file_accepted` is never a synonym for `matched`. An order is never commission-eligible merely because a receipt image is clean or accepted.

## 5. Match predicates

Before accepting a match, verify all of the following:

1. Evidence source is an approved authoritative source and its authenticity is established.
2. Direction is an incoming credit to the exact seller beneficiary captured by checkout.
3. Bank transaction is final/posted under the chosen source's documented semantics; pending/authorization-only events are insufficient.
4. Beneficiary account reference matches the exact payment instruction version in the checkout.
5. Amount, currency and minor-unit exponent equal the payable amount in the exact OFG snapshot.
6. Tenant, order, checkout, buyer receipt, snapshot and calculation version are mutually consistent.
7. The bank transaction has not already been consumed by another order, and no concurrent attempt can consume it twice.
8. No reversal, return, chargeback, duplicate or unresolved dispute exists.
9. The verifier is active, authorized, independent of the seller/tenant and not the submitting actor where separation applies.
10. All evidence, match decision, idempotency consumption and the OFG receipt creation commit atomically.

No match may be inferred from a free-text reference, a user-supplied file, an amount-only comparison, or a bank destination that differs from the checkout snapshot.

## 6. Atomic OFG-02 bridge

A future transaction may create `rinovyx_order_payment_receipts` only after the above match predicates pass:

- lock order, checkout, receipt, snapshot and bank evidence in a documented global lock order;
- verify order and checkout still reference the same tenant/order and immutable seller payment instruction;
- verify snapshot is immutable and `COMPLETE` for non-legacy OFG-02, with exact payable amount/currency/exponent;
- verify the independent bank match is accepted and unconsumed;
- insert the OFG receipt with exact `financial_snapshot_id` and `calculation_version`;
- consume the bank transaction uniqueness/idempotency key;
- append the match and audit events;
- update the derived order payment state;
- commit all steps together.

Any failure rolls back every write. Retries must return the same committed result without creating a second OFG receipt or consuming another transaction. The existing OFG-02 assessment trigger must remain a final guard: no new assessment without the same-snapshot receipt and COMPLETE snapshot.

Legacy subtotal-only receipts retain only their existing narrow meaning. Do not backfill a bank match or imply historical bank authenticity when the source evidence does not exist.

## 7. Seller commission settlement remains separate

The seller-to-RINOVYX flow continues to use its own statement/payment-submission lifecycle:
- settlement statement and due amount;
- seller payment submission and idempotency;
- submitter/verifier separation;
- independent RINOVYX finance verification of funds received in RINOVYX's designated settlement account;
- append-only financial ledger event and suspension/lift logic.

The existing migration 030 stores `rinovyx_settlement_payment_submissions`; migration 037 adds submitter identity and a submitter/verifier separation check. This is a different beneficiary, obligation, and transaction than buyer-to-seller payment. Do not merge its status or evidence into the buyer order-payment state machine.

## 8. Required test matrix

- Receipt upload/clean scan/file acceptance alone never creates an OFG receipt or commission assessment.
- Buyer-uploaded image metadata cannot be substituted for authenticated bank evidence.
- Bank credit to a different beneficiary or stale/different seller payment instruction version is rejected.
- Wrong tenant/order/checkout/snapshot/version is rejected.
- Wrong amount, currency or exponent is rejected; unknown values are never defaulted to zero.
- Pending, unfinalized, reversed, returned, duplicated or disputed bank transactions cannot be accepted.
- One bank transaction cannot be consumed by two orders, including concurrent requests and retries.
- Two different bank transactions cannot create duplicate accepted payment for one order unless an explicit future policy allows it.
- Seller/tenant member, buyer submitter or unauthorized staff cannot approve the match.
- Accepted match plus wrong/incomplete snapshot cannot create an OFG receipt.
- Valid match creates exactly one OFG receipt with exact snapshot provenance in the same transaction.
- Forced failure at each write step rolls back all writes.
- Retry after commit is idempotent.
- Later reversal creates a compensating event and blocks/reverses eligibility without deleting immutable history.
- Seller-to-RINOVYX settlement evidence cannot be used to satisfy buyer-to-seller order payment, and vice versa.
- App role cannot directly insert or update accepted bank matches or OFG receipts.

## 9. Unresolved product decisions — do not assume

Before implementation, Founder/policy approval is required for:
- whether partial payments or multiple transfers per order are ever supported;
- handling overpayment and underpayment;
- acceptable bank evidence sources and whether manual independent review is permitted when bank APIs are unavailable;
- how to handle cash-on-delivery or non-bank payment methods, if any;
- the authoritative finality semantics for pending/posted/reversed events per supported bank/source.

Until these decisions are approved, the safe default is fail-closed: unresolved evidence remains unmatched and cannot generate an OFG payment receipt or commission assessment.

## 10. Non-authorization statement

This document is a design contract only. It does not authorize migration edits/execution, database access, payment-provider or bank integration, live financial verification, commission activation, settlement, deployment, PR creation or merge.
