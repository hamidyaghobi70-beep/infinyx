# RINOVYX Buyer Receipt → Bank Reconciliation → OFG Financial Receipt Bridge Audit

**Status:** READ-ONLY INTEGRATION AUDIT — NOT IMPLEMENTED, NOT APPROVED FOR MERGE  
**Date:** 2026-12-10  
**Sources inspected:**
- Buyer checkout/payment evidence: `migrations/046_rinovyx_buyer_checkout_payment_evidence.cjs`
- Buyer receipt capability: `migrations/047_rinovyx_buyer_capability_status.cjs`
- Buyer receipt upload: `migrations/049_rinovyx_buyer_receipt_upload.cjs`
- Buyer finance review: `migrations/050_rinovyx_buyer_receipt_finance_review.cjs`
- OFG-02 consumer provenance: `migrations/049_rinovyx_order_financial_consumer_provenance.cjs`
- Hybrid commission/settlement foundation: `migrations/030_rinovyx_daily_settlement_ledger.cjs`

## 1. Critical integration gap: buyer receipt verification is not an OFG payment receipt

The buyer checkout lineage stores uploaded image/PDF evidence in `rinovyx_buyer_payment_receipts`, linked to a buyer checkout. OFG-02 migration 049 adds provenance to a separate table, `rinovyx_order_payment_receipts`, and requires that table for a new commission assessment.

The inspected buyer finance-review routine `platform_review_buyer_payment_receipt` changes the buyer-upload record's `review_state` to `verified` and the checkout's `payment_status` to `verified`. It does not insert a row into `rinovyx_order_payment_receipts`, nor does it bind that decision to an OFG financial snapshot ID, calculation version, payable amount, currency, or bank reconciliation record.

OFG-02's commission-assessment trigger separately requires a payment receipt in `rinovyx_order_payment_receipts` for the same order/snapshot/version and exact payable amount/currency. The buyer receipt verification flow therefore does not, by itself, satisfy the OFG-02 receipt prerequisite. No safe bridge between the two records was established by the inspected migrations.

**Disposition:** do not infer that a buyer checkout marked `verified` has a valid OFG payment receipt or is commission-eligible. A dedicated, transactionally atomic bridge must be designed and tested after independent bank reconciliation and snapshot binding are available.

## 2. Critical semantic gap: uploaded-receipt review is not proof of funds received

Migration 050's `platform_review_buyer_payment_receipt` routine accepts a platform finance actor's `verify` decision and transitions the uploaded receipt and checkout to `verified`. The inspected routine verifies actor permissions, account activity, tenant-membership conflict, upload cleanliness, and allowed state transitions. It does not query an authoritative bank statement/transaction feed, record a verified bank transaction ID, reconcile beneficiary IBAN, amount, currency, value date, or prevent one bank transaction from being applied to multiple orders.

The buyer disclosure correctly says that merely submitting a receipt does not mean payment is confirmed. However, the reviewed database routine does not demonstrate the separate authoritative funds-received check needed before its `verified` state can be treated as financial verification.

**Required distinction:**
- `receipt_uploaded`: buyer submitted a file;
- `receipt_file_reviewed`: file is readable/acceptable and metadata is reviewed;
- `bank_payment_matched`: an authorized independent finance reviewer matched an authoritative bank credit to the exact seller/order/snapshot;
- `payment_verified`: the bank match has been accepted and committed;
- `commission_eligible`: only after payment verification, exact OFG snapshot reconciliation, and all required consumer checks.

A file scan or visual review must never be promoted directly to `bank_payment_matched` or `payment_verified`.

## 3. Required authoritative bank-match evidence

Before a payment can be financially verified, the system needs a bank-side evidence record containing, at minimum:

- receiving RINOVYX account identity and verified beneficiary IBAN reference (avoid storing full IBAN unnecessarily);
- authoritative bank transaction/reference ID and source statement/feed identifier;
- bank posting/value timestamp and reconciliation timestamp;
- amount, currency and minor-unit exponent;
- payer/reference metadata only to the extent needed for matching;
- exact tenant, order, checkout, immutable financial snapshot ID and calculation version;
- idempotency/replay key and uniqueness rule preventing one bank credit from satisfying multiple orders;
- independent finance actor identity, permission evidence, decision and reason;
- source authenticity/provenance (e.g. authenticated bank statement import or controlled dual-review process), not a user-supplied free-text reference alone.

The record must preserve unmatched, partial, duplicate, reversed, refunded, disputed and over/underpaid outcomes without silently coercing them into a full-payment match. Unknown bank facts must remain unknown.

## 4. Required atomic bridge contract

A future bridge may create an OFG `rinovyx_order_payment_receipts` row only when all checks pass in one database transaction:

1. Lock the buyer checkout, uploaded receipt, order and OFG snapshot in a consistent documented order.
2. Confirm the buyer receipt is in an allowed reviewed state and its scan state is clean.
3. Confirm an independent bank-match record exists, is authentic, is not reversed/reused, and matches the intended RINOVYX beneficiary.
4. Confirm the bank credit amount/currency/exponent equals the exact snapshot payable amount; partial or excess payment follows a separately approved policy and is not silently treated as full payment.
5. Confirm checkout/order/tenant identifiers and snapshot ID/version match exactly.
6. Consume the bank transaction's unique idempotency key and create the OFG receipt row exactly once.
7. Transition the checkout/order financial state only after the OFG receipt row is committed.
8. Emit immutable audit events linking uploaded-file evidence, bank evidence, snapshot, OFG receipt and finance actor.

Any failure must roll back the bank-match consumption, OFG receipt insertion, and state transition together. An upload or file-review event alone must never create the OFG receipt.

## 5. Role and lifecycle checks still required

- Reconcile the buyer executor and platform finance executor ownership/grants with the media and subscription hardening branches. Do not assume role attributes are identical across source branches.
- The inspected media-lineage migration 049 originally creates `infinyx_rinovyx_buyer_executor` with `BYPASSRLS`; the separate hardening branch must be proven to remove that capability in the selected canonical lineage. The desired final role is NOLOGIN and NOBYPASSRLS, with narrowly scoped grants and fixed-search-path routines.
- Prove that only the independent finance capability can create/approve bank-match evidence and that the submitting seller/buyer cannot approve their own payment.
- Prove that buyer checkout `verified` cannot be set through ordinary app-role direct UPDATE or any stale function path.
- Ensure payment reversal/dispute/refund after initial verification propagates to the OFG receipt, commission assessment and settlement ledger through a separately audited compensating event; do not mutate immutable evidence.
- Reconcile receipt deletion/update privileges, trigger ownership, function ownership, PUBLIC EXECUTE, app role membership, BYPASSRLS and FORCE RLS from the final PostgreSQL catalogs.
- Confirm whether the finance review routine's current `verified` label must be renamed to `receipt_file_reviewed` or changed to a non-financial intermediate state until bank matching exists.

## 6. Required negative and integration tests

- Uploaded receipt alone cannot create an OFG payment receipt or make an order commission-eligible.
- File scan clean alone cannot make payment verified.
- Finance file review alone cannot make payment verified.
- A bank transaction for another beneficiary, tenant, order, snapshot, currency or amount is rejected.
- A single bank transaction cannot be matched to two orders, even under concurrent requests or retries.
- Partial, duplicate, reversed, refunded, overpaid and ambiguous credits do not become full payment automatically.
- A valid bank match plus wrong snapshot/version is rejected.
- A valid bridge operation creates exactly one OFG receipt and is idempotent on retry.
- Failure at any step rolls back the bank-match consumption, OFG receipt and checkout/order state transition.
- Commission assessment fails until the same-snapshot OFG receipt exists and the snapshot is COMPLETE.
- A reversal after payment verification creates a traceable compensating state/event and blocks or reverses downstream eligibility under an explicitly defined policy.
- App-role direct INSERT/UPDATE and SECURITY DEFINER invocation without the independent verifier capability are denied.

## 7. Integration disposition

| Area | Disposition | Reason |
|---|---|---|
| Buyer uploaded receipt | Keep as buyer-submitted evidence only | It proves a file was submitted, not that funds were received |
| Buyer finance review | Rename/re-scope or add bank-match gate before financial verification | Current `verified` transition is not backed by authoritative bank evidence in the inspected migration |
| OFG payment receipt | Defer creation until authenticated bank match and exact snapshot binding | Required by OFG-02 commission trigger but not created by buyer review flow |
| Commission assessment | Block until same-snapshot OFG receipt and COMPLETE snapshot are present | Trigger checks are necessary but do not create the missing bridge |
| Settlement ledger | Keep downstream and dormant until receipt/assessment chain is proven | No activation or real financial operation authorized |

## 8. Decision

**Buyer receipt → verified bank payment → OFG receipt → commission assessment is not yet an integrated, proven lifecycle.** The missing authoritative bank-match record and atomic bridge are blockers. No migration was changed or executed; no database was queried; no PR was merged; no payment, settlement or deployment was activated.

The next task is to define the bank-match evidence model and state machine, then add isolated PostgreSQL tests and reconcile role/trigger privileges against the canonical migration lineage. Do not renumber migrations or revive the withdrawn global sequence.
