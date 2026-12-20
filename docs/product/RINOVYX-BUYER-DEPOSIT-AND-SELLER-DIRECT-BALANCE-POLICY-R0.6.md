# RINOVYX V1 — Buyer Deposit and Seller Commission Assignment Policy

- Document ID: RINOVYX-FINANCE-POLICY-001
- Revision: R0.6
- Supersedes: R0.5
- Status: FOUNDER-CONFIRMED COMMERCIAL INTENT — LEGAL / TAX / ACCOUNTING REVIEW REQUIRED
- Runtime status: PRIVATE MVP ONLY; production financial execution is disabled
- Financial execution: NOT AUTHORIZED

## 1. Commercial model

For the first ten pilot stores, keep the buyer transaction separate from the seller's confidential commercial agreement with RINOVYX:

1. Buyer sees the order total and a separate amount labelled «بیعانه».
2. Buyer pays the deposit through the order's stated payment instructions. The designated RINOVYX account may receive it only under a documented and legally valid seller authorization/collection arrangement.
3. As between buyer and seller, this amount is the seller's order deposit, subject to disclosed fulfilment, cancellation and refund terms.
4. Separately, the seller's private agreement with RINOVYX directs/assigns that deposit amount to satisfy the seller's commission obligation. RINOVYX retains it as commission only when the contractual assignment/setoff and accounting treatment are legally valid.
5. Buyer pays the remaining order balance directly to the seller at delivery/collection.
6. RINOVYX never receives, holds or forwards that remaining balance.

The buyer is not a party to the private commission negotiation and the buyer UI must not expose the commission rate, calculation, seller debt, revenue split or private agreement unless disclosure is legally required. Confidentiality does not permit deception: buyer-facing information must accurately identify the payment recipient/channel, amount due, deposit conditions and refundability, remaining amount and due time, and fulfilment responsibility. Never falsely describe escrow, seller-bank receipt or refundability. «بیعانه» alone is not sufficient disclosure.

## 2. Buyer checkout requirements

Show in plain Persian: total order price; amount due now labelled «بیعانه»; remaining amount due directly to the seller at delivery; actual deposit payment instructions and recipient; material cancellation/refund/forfeiture conditions; and seller/fulfilment information required by law and buyer terms.

Do not show internal terms such as «کمیسیون رینوویکس»، platform commission, commission percentage or seller commission debt unless legally required. Mandatory legal disclosures override confidentiality.

## 3. Seller contract requirements

The seller agreement must expressly establish:
- deposit is collected for the seller's order;
- seller authorizes the specified collection channel/account to receive it on the seller's behalf, if legally valid;
- seller directs/assigns the deposit to discharge its commission obligation to RINOVYX;
- commission basis, category rate, calculation, tax/invoice treatment and policy version;
- cancellation, refund, return, chargeback, failed delivery, partial deposit and dispute treatment, including any commission reversal;
- seller collects the remaining balance directly at delivery and remains responsible for fulfilment, quality, delivery, returns and remedies.

Do not activate this setoff for real money until collection authority, assignment/setoff, consumer terms and accounting treatment are approved for the applicable jurisdiction. If invalid, block real-money operation and revise the model.

## 4. Manual V1 operations

No gateway, bank API, open-banking feed, polling, automated matching or automated payout is required or authorized.

Deposit payment submission is not verification. An authorized Founder/finance operator must inspect actual bank activity and record amount, currency, timestamp, reference when available, order, verifier and outcome. Screenshots, SMS and buyer-entered references are submissions only. Record separately the deposit obligation, submission, manual bank verification and seller-to-RINOVYX commission setoff/recognition.

Buyer pays the remaining balance to seller at delivery. Seller receipt confirmation is seller-reported unless independently evidenced; RINOVYX must not call it bank-verified.

The designated account is used only for the deposit leg under the approved arrangement. Keep account details in an approved private operational channel. Never commit account numbers, IBANs, card numbers, credentials, OTPs, certificate PINs, private keys or unredacted statements to Git, source, logs or public pages.

## 5. Ledger and order records

Keep distinct: gross order price; deposit due; deposit submission and bank-verification state; deposit's contractual characterization as seller deposit; seller authorization/assignment reference; commission obligation and policy version; commission satisfaction/setoff event; seller-direct remaining balance; seller-reported receipt; tax, discount, shipping, refund, cancellation and dispute adjustments.

Do not classify the deposit as RINOVYX revenue merely because it reached the designated account. Legal ownership and revenue recognition follow the approved contract and accounting policy. The seller-direct remainder is never RINOVYX cash, revenue, custody, payable or payout.

Use integer minor units, explicit currency, documented rounding, immutable order snapshots, idempotency keys and append-only financial events. Corrections/refunds create linked adjustments; never rewrite original records. No floating point or implicit FX.

## 6. Commission eligibility

Commission is category-based, versioned and snapshotted. No generic 5% fallback, tenant-wide flat fallback, campaign-only eligibility requirement or unapproved rate. Fail closed if attribution, category, policy version, seller authorization or amounts are unresolved. Commission basis is approved sale price, not seller profit; seller discounts do not reduce it unless a later signed policy says otherwise. Exact rates remain subject to separate approval.

## 7. Returns and disputes

Buyer terms and seller agreement must define deposit refundability, cancellation, chargebacks and commission reversal before launch. Software must support linked adjustments without rewriting original orders, deposit evidence or commission events. Do not promise automatic refunds.

## 8. Enforcement and technical boundaries

No automatic seller suspension/reactivation. No time-based worker, scheduler, route or database trigger may suspend/reactivate a seller. Manual follow-up only.

Manual deposit verification must be actor-attributed and audited. Seller-direct receipt is seller-reported unless independently evidenced. Enforce tenant scope/RLS and least privilege; keep audit events append-only and transitions idempotent. Store instants in UTC and derive business dates in Asia/Tehran. No sensitive banking or authentication data in Git/logs.

## 9. Approval boundary and acceptance

This policy authorizes documentation and private implementation only. It does not authorize real-money operation, production deployment, merge, live migration, bank integration or public launch.

Acceptance:
1. Buyer sees order total, deposit, remainder, payment recipient and accurate refund/fulfilment terms.
2. Private seller-RINOVYX commission terms are not exposed to buyer except where law requires.
3. Seller contract authorizes deposit collection and commission assignment/setoff in legally valid terms.
4. Buyer pays remainder directly to seller at delivery.
5. Deposit submission and manual bank verification are distinct audited states.
6. Seller-reported receipt is not misrepresented as bank-verified.
7. Deposit legal character, commission recognition and setoff are distinct ledger facts.
8. Category commission is versioned/snapshotted; no silent flat fallback.
9. Refund, cancellation, return and dispute rules are contractually clear.
10. Legal, tax and accounting review precedes real-money use.
11. No automated payout, bank integration, suspension or reactivation.
