# RINOVYX V1 — Commission Revenue and Bank Reconciliation Contract
**Revision:** 0.1.0  
**Status:** ENGINEERING CONTRACT — BANK ADAPTER AND PERSISTENCE NOT IMPLEMENTED  
**Date:** 2026-12-13

## 1. Scope and money-flow boundary

This contract covers only commission owed by a seller to RINOVYX. It does not cover the buyer's purchase payment to the seller. Subscription receipts are a separate revenue class and must never be netted against commission.

- Buyer pays seller directly, outside RINOVYX.
- Seller records the sale and makes a seller attestation that buyer payment was received.
- RINOVYX assesses its contractual commission receivable from the immutable order and accepted policy snapshot.
- Seller separately transfers the commission amount to RINOVYX.
- Only independently authenticated bank-feed evidence can establish that RINOVYX received the commission.
- A seller-submitted payment reference or uploaded transfer screenshot is a claim/evidence submission, not bank verification.

## 2. Required state machine

| Stage | Meaning | Financial treatment |
|---|---|---|
| assessed | Eligible fulfilled order has an immutable commission assessment | Creates commission receivable; not cash received |
| statement_closed | Daily statement has frozen the commission amount due | Receivable remains outstanding |
| submitted_unverified | Seller submitted a payment reference and amount | Claim only; does not reduce receivable or mark paid |
| matched_unposted | Trusted bank transaction matches the submission exactly | Candidate bank receipt; not yet posted |
| verified_posted | Bank evidence and submission are atomically persisted and settlement_verified ledger entry is appended | Commission cash receipt is recognized |
| exception | Missing, duplicate, mismatched, wrong-account, unverified or reused evidence | Remains outstanding; no automatic approval |

A daily statement is settled only after verified posted receipts reconcile to the exact amount due, net of separately approved immutable adjustments. The current V1 payment submission path accepts an exact outstanding amount; partial payment support remains unavailable unless separately specified and tested.

## 3. Bank matching rules

A trusted adapter must authenticate the bank/provider feed and establish the platform revenue account before the pure matcher is called. The matcher in src/domain/rinovyx-commission-reconciliation.ts is deliberately not a trust boundary.

A transaction can match only when all conditions hold:
1. The submission is pending and belongs to the expected tenant/statement.
2. Seller payment reference is present and exactly equals the bank transaction reference.
3. Bank transaction is credited to the configured RINOVYX revenue account.
4. Provider authenticity is verified by the trusted adapter.
5. Currency is IRR and amount is an exact positive integer.
6. Bank amount equals the statement's outstanding amount exactly.
7. The bank transaction identifier has not already been allocated to another submission.
8. The submission idempotency key and provider event identity have not been consumed with a different payload.

Never match on amount/date alone, approximate amount, seller name, customer purchase receipt, screenshot OCR, browser redirect or seller attestation. Duplicate references or ambiguous transactions are quarantined for investigation and remain unpaid.

## 4. Atomic persistence requirements

A future platform-only reconciliation command must, in one transaction:
- lock the statement, payment submission and bank transaction identity;
- re-check tenant, account, currency, amount, exact reference, provider authenticity and idempotency;
- append immutable bank evidence with provider namespace, account reference, transaction ID, event fingerprint, amount, currency and provider timestamp;
- transition the submission from submitted to verified;
- append exactly one settlement_verified entry to rinovyx_financial_ledger, linked to the statement and submission;
- update statement status only after recomputing verified receipts against amount due;
- append immutable audit evidence with actor/service identity and correlation ID.

Database constraints must prevent reuse of a bank transaction ID, reuse of a provider event ID, duplicate ledger posting, cross-tenant references and mutation/deletion of bank evidence or ledger entries. A failed or ambiguous provider response must remain UNKNOWN_OUTCOME; it must not be retried as a new logical payment.

## 5. Exceptions and recovery

- No exact reference: unmatched; do not mark paid.
- More than one exact reference: ambiguous; quarantine.
- Wrong platform account: mismatch; do not post.
- Amount/currency mismatch: mismatch; do not post.
- Unverified provider evidence: unverified; do not post.
- Already allocated bank transaction: duplicate; do not post.
- Conflicting payload under same idempotency key: reject and audit.
- Reversal/chargeback: append a linked reversal/adjustment; never edit the original verified ledger entry.
- Seller dispute: keep the receivable/statement disputed and preserve source evidence; no silent write-off.
- Missing bank-feed coverage or provider outage: status remains submitted/unverified or UNKNOWN_OUTCOME.

No automatic store suspension or growth restriction is permitted. Any 24-hour deadline is a read-only/manual review trigger under the Founder-approved policy, not an enforcement action.

## 6. Current repository implementation status

Implemented:
- seller-side commission payment submission records seller-provided amount/reference as submitted;
- tenant-facing verify/reject endpoints are disabled;
- the legacy queue that treated buyer-to-seller payment attestations as finance review was retired;
- pure deterministic bank-feed matching exists in src/domain/rinovyx-commission-reconciliation.ts, with tests for exact matching, missing/duplicate references, wrong account, unverified evidence, amount/currency mismatch and duplicate transaction allocation;
- the commission ledger supports a settlement_verified entry type at schema level.

Not implemented / not proven:
- authenticated live bank-feed adapter for the actual RINOVYX revenue account;
- platform-only reconciliation endpoint/service with verified bank event provenance;
- immutable bank-event persistence and uniqueness constraints;
- atomic transition of submitted payment, statement state and settlement_verified ledger entry;
- end-to-end reconciliation and recovery tests against PostgreSQL and actual platform finance roles.

The pure matcher must not be represented as completed bank verification or production reconciliation. The no-human-operations requirement means public financial activation is blocked until a supported automated bank feed exists or the Founder explicitly revises the operating model. No personal bank-account details or credentials may be committed to the repository.

## 7. Acceptance tests required before commission-revenue activation

- exact bank reference + account + IRR amount matches once;
- amount mismatch, currency mismatch, wrong account, missing reference, duplicate reference and unverified feed never post;
- the same transaction cannot satisfy two statements or tenants;
- repeated delivery of the same provider event is idempotent;
- same event ID with a changed payload is rejected and audited;
- bank event, payment submission, statement and ledger posting commit atomically;
- crash before commit produces no partial state; crash after commit replays the same outcome;
- statement outstanding amount equals assessments minus verified receipts and approved adjustments;
- append-only reversal handles a bank reversal without editing history;
- tenant RLS, actual least-privilege platform finance role and no seller-side verification permission are proven;
- no buyer-to-seller funds or subscription receipts enter the commission ledger.

## 8. Activation boundary

**Commission revenue reconciliation: PARTIALLY IMPLEMENTED — NOT READY FOR LIVE BANK VERIFICATION.**  
**Bank adapter/provider selection: NOT DONE.**  
**Production finance role / database write path: NOT IMPLEMENTED.**  
**Live bank connection or financial posting: NOT AUTHORIZED.**
