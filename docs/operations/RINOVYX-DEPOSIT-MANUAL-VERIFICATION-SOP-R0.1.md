# RINOVYX V1 — Manual Buyer Deposit Verification Procedure

- Document ID: RINOVYX-DEPOSIT-OPERATIONS-SOP
- Revision: R0.1
- Status: INTERNAL OPERATIONS DRAFT — NOT ACTIVE UNTIL LEGAL / ACCOUNTING APPROVAL
- Related policy: `docs/product/RINOVYX-BUYER-DEPOSIT-AND-SELLER-DIRECT-BALANCE-POLICY-R0.6.md`

## 1. Scope

This procedure covers only the buyer's deposit leg. The buyer pays the remaining balance directly to the seller at delivery. RINOVYX does not receive or settle that remaining balance.

## 2. Evidence is not verification

A buyer-provided screenshot, receipt image, SMS, transfer reference or written statement is a payment submission only. It must never automatically set a deposit to verified or commission to collected.

## 3. Manual verification checklist

An authorized platform finance verifier must:
1. Open the approved receiving bank account through the bank's genuine authenticated channel.
2. Inspect actual posted bank activity, not a buyer-provided screenshot or SMS.
3. Match the exact amount and currency against the immutable order deposit snapshot.
4. Check the transaction date/time and actual bank transaction reference.
5. Confirm the credit is posted, not pending, reversed, cancelled or merely initiated.
6. Confirm the reference has not already been used for another verified order.
7. Confirm no other deposit for the same order has already been verified.
8. Confirm the submitter is not the verifying finance operator.
9. Complete the fresh-MFA platform finance verification action and enter the bank transaction reference observed in the bank channel.
10. Confirm the API records both the manual deposit verification and the seller commission setoff event in the same transaction.

If any item is ambiguous, do not verify. Leave the submission pending or reject it with a concise reason.

## 4. Commission setoff

On successful manual bank verification, the system atomically records:
- `deposit_manually_verified`: the seller's deposit receipt was checked against actual bank activity;
- `seller_commission_setoff_recorded`: the deposit amount satisfies the seller's RINOVYX commission obligation under the approved seller agreement.

The setoff is permitted only when the immutable order snapshot references a seller authorization, category rate and buyer terms that were approved and effective when the order snapshot was created. The setoff event is not a payout to the seller and does not include the seller-direct remaining balance.

## 5. Seller-direct remaining balance

The buyer pays the remaining balance directly to the seller at delivery/collection. After the order is marked fulfilled, the seller records receipt of the remaining balance through the order action `POST /store/orders/:orderId/seller-direct-balance/received`. The API records the amount from the immutable order snapshot as `seller_reported` and is idempotent. RINOVYX must not label it as bank-verified by RINOVYX and must not record it as platform cash, revenue, custody, payable or payout.

## 6. Rejection and duplicate handling

Reject evidence when the amount, currency, bank reference, order association or bank posting cannot be verified. Reused bank transaction references and additional verification attempts for an order that already has a verified deposit are blocked. A rejected submission remains in the audit history; a corrected new submission may be created with a new idempotency key.

## 7. Separation of duties and security

- Only platform finance staff with the specific deposit permission may access the review queue.
- Verification and rejection require fresh MFA.
- A submitter cannot verify or reject their own submission.
- Every decision records the actor, timestamp, order, amount, currency, evidence reference and result.
- Do not store bank login credentials, OTPs, card numbers, account passwords, certificate PINs, private keys or unredacted statements in Git, source code, logs or chat.
- Never use OCR or AI as the authority for bank verification.
- Do not enable bank APIs, polling, automated matching or automated payouts in V1.

## 8. Incident handling

For a duplicate credit, reversal, chargeback, suspected fraud, incorrect amount or bank outage:
- do not mark the payment verified;
- preserve the evidence and bank reference;
- record a linked adjustment or escalation only under an approved policy;
- notify the designated Founder/finance owner;
- do not suspend/reactivate a seller automatically.

## 9. Activation gate

This procedure is not active until the receiving account and collection authority, buyer terms, seller assignment agreement, category commission schedule, tax/accounting treatment and legal review are approved. Migration 041 must be applied only after a separately approved release/migration plan. No real-money activity is authorized by this draft.
