# RINOVYX Dual Wallet — Accounting Posting Matrix (Design Only)

**Date:** 2027-01-01  
**Status:** DESIGN ONLY — NOT AN APPROVED CHART OF ACCOUNTS — NO FINANCIAL ACTIVATION  
**Related:** Global Buyer Identity / Dual Wallet ADR, Persistence and Integration Plan, Dependency Map and Gap Audit

## 1. Purpose and strict boundary

This document identifies the economic effects that a future double-entry implementation must represent. It is not a posting authorization, chart-of-accounts approval, tax/accounting opinion, payment instruction, or production migration.

Journal posting examples use one currency and integer minor units. The worked commercial example in section 5 is expressed in toman display units for readability; those figures are not ledger payloads. The persisted currency code/exponent and any toman-to-IRR conversion must follow an explicitly approved currency contract. Do not copy display figures into an IRR ledger or apply an implicit 10x conversion. No foreign exchange, cash custody, bank transfer automation, payout automation or commission netting is introduced.

Account labels below are **logical placeholders**, not final SQL account codes or approved general-ledger classifications. The exact platform debit/credit counterpart for credit issuance and the revenue-recognition treatment of seller commission require finance/accounting approval.

## 2. Approved economic invariants

1. Buyer credit granted by RINOVYX is not cash and is not a seller discount.
2. A RINOVYX-funded credit redemption reduces the buyer's credit and creates an equal amount owed by RINOVYX to the seller.
3. Seller commission debt is separate from the seller's redemption receivable.
4. No automatic offset/netting between commission debt and redemption payable.
5. Buyer credit is not withdrawable or transferable to a bank.
6. A seller must receive the full agreed sale value when RINOVYX credit is used; RINOVYX is responsible for its funded share.
7. Commission rate is 7% of final discounted merchandise amount, excluding tax and shipping, and is assessed once at seller acceptance.
8. Historical entries are immutable; corrections use linked reversal/adjustment events.
9. Currency and minor-unit exponent must match on every line of a journal batch.

## 3. Logical accounts

| Logical account | Normal economic role | Ownership |
|---|---|---|
| `buyer_credit_liability_available` | Unspent RINOVYX-funded buyer credit | Global buyer |
| `buyer_credit_liability_reserved` | Credit reserved for a specific order, if reservations are represented as GL subaccounts | Global buyer / order reference |
| `seller_redemption_payable` | Amount RINOVYX owes a seller for redeemed RINOVYX credit | Seller tenant |
| `seller_commission_receivable` | Commission assessed and owed by seller to RINOVYX | Seller tenant |
| `platform_cash_or_clearing` | Cash/clearing account only where an actual evidenced movement exists | RINOVYX |
| `credit_funding_counterpart` | Platform-funded source counterpart for credit grant | RINOVYX; exact classification unresolved |
| `commission_assessment_counterpart` | Counterpart to seller commission receivable | RINOVYX; revenue recognition/classification unresolved |

Do not use one seller balance field to combine seller commission debt and seller redemption payable. Do not create a buyer cash balance from non-cash credit.

## 4. Posting matrix

### 4.1 RINOVYX-funded credit grant

For a grant of 200,000 minor units:

| Account | Debit | Credit |
|---|---:|---:|
| `credit_funding_counterpart` | 200,000 | — |
| `buyer_credit_liability_available` | — | 200,000 |

**Approved economic effect:** buyer's available credit increases by 200,000; RINOVYX assumes the funding obligation.

**Open accounting decision:** whether the debit is marketing expense, customer incentive expense, a funded promotion reserve, contra-revenue or another account depends on the approved accounting policy. The implementation must not hard-code an assumed classification before approval.

### 4.2 Reservation

A reservation of 200,000 minor units is not a redemption and does not create a seller payable.

Two implementation alternatives remain:

- **Subledger-only reservation:** no general-ledger posting; persist an immutable reservation/encumbrance event and derive available versus reserved balances from it.
- **GL subaccount reclassification:** debit `buyer_credit_liability_available` and credit `buyer_credit_liability_reserved` for the same amount.

Choose one model before schema implementation. Do not apply both. The reservation ID must bind buyer + seller tenant + order, and partial redeem/release must conserve the original amount.

### 4.3 Reservation release

If the GL subaccount option is selected, release reverses the reclassification:

| Account | Debit | Credit |
|---|---:|---:|
| `buyer_credit_liability_reserved` | 200,000 | — |
| `buyer_credit_liability_available` | — | 200,000 |

Under the subledger-only option, record a release event and derive the balance; do not also post this journal reclassification.

### 4.4 RINOVYX credit redemption

Assume the buyer spends 200,000 RINOVYX credit against an order and the seller remains entitled to the full sale value.

| Account | Debit | Credit |
|---|---:|---:|
| `buyer_credit_liability_available_or_reserved` | 200,000 | — |
| `seller_redemption_payable` | — | 200,000 |

The debit must use the exact credit-liability account affected by the selected reservation model. The credit creates the seller's claim against RINOVYX. Both sides must be posted atomically with the redemption event and order evidence.

This is not a seller discount, buyer cash receipt, commission payment or bank transfer.

### 4.5 Seller redemption settlement

Only after a separately authorized and evidenced settlement has actually occurred:

| Account | Debit | Credit |
|---|---:|---:|
| `seller_redemption_payable` | 200,000 | — |
| `platform_cash_or_clearing` | — | 200,000 |

The exact credit account depends on the approved settlement mechanism and evidence. This matrix does not select manual bank transfer, seller credit, commission offset or any other settlement method. No payout may be automated from this design.

### 4.6 Seller commission assessment

Commission is calculated as:

`commission = approved_rounding_policy(final_discounted_merchandise_minor_units × 7 / 100)`

Tax and shipping are excluded. The calculation input must be the immutable, complete OFG-02 item-level net merchandise evidence, not client-submitted totals, gross merchandise or legacy subtotal-only snapshots.

A conceptual assessment posting is:

| Account | Debit | Credit |
|---|---:|---:|
| `seller_commission_receivable` | 140,000 | — |
| `commission_assessment_counterpart` | — | 140,000 |

**Open accounting decisions:** the credit counterpart, revenue recognition point and exact minor-unit rounding rule must be approved by finance/accounting. The product commission rate and base are approved; the rounding mode is not specified in this design. The product trigger is approved as seller acceptance; the accounting recognition treatment must still be aligned to the applicable accounting policy. The event must be assessed once per seller tenant/order.

### 4.7 Commission reversal

A valid, approved reversal must be linked to the original assessment and its supporting evidence. It reverses the original posting in the same currency and cannot exceed the un-reversed assessment amount:

| Account | Debit | Credit |
|---|---:|---:|
| `commission_assessment_counterpart` | approved reversal | — |
| `seller_commission_receivable` | — | approved reversal |

This is only a logical reversal pattern. Eligibility rules and approval evidence must be enforced by the service and database, not by client input.

## 5. Worked economic example

Assume:
- Merchandise final price after seller discounts: 2,000,000 toman.
- Tax and shipping are excluded from commission basis.
- Buyer has 200,000 toman of RINOVYX-funded credit.
- Buyer pays the remaining 1,800,000 toman directly to the seller.
- Seller receives the full 2,000,000 toman sale value.
- Commission rate is 7%.

Then:
- Buyer credit redeemed: 200,000 toman.
- Seller redemption receivable from RINOVYX: 200,000 toman.
- Seller commission assessment: 140,000 toman.
- Seller's redemption receivable remains 200,000 toman.
- Seller's commission debt remains 140,000 toman.
- Neither balance is automatically offset against the other.

The buyer's direct 1,800,000-toman payment is outside RINOVYX custody and must not be posted as platform cash. The platform's redemption payable is the 200,000-toman funded credit share only.

## 6. Events that must not be posted until policy is approved

| Event | Why blocked |
|---|---|
| Buyer debt assessment / write-off | Recognition basis, evidence, review and accounting counterpart are not fully specified |
| Credit expiry | Expiry date, notice, breakage/unclaimed-property treatment and accounting classification unresolved |
| Mixed-tender refund | Buyer cash refund is seller-handled while RINOVYX credit reversal and seller payable adjustments require an approved allocation/timing policy |
| Seller-funded benefit | Funding source, ownership, redemption and refund treatment not yet designed |
| Commission cash collection | Collection channel, proof, reconciliation and cash/clearing accounts not approved |
| Seller redemption settlement | Mechanism, timing, evidence and approval roles unresolved |

Do not infer that a buyer-debt assessment automatically debits available credit, or that it may be offset against future commission or redemption amounts. Such behavior needs an explicit product and accounting decision.

## 7. Journal-level hard constraints

Every future journal batch must enforce:

- At least two lines; total debits equal total credits per currency.
- One currency and one minor-unit exponent per batch.
- Positive integer minor-unit amounts; no floating-point values.
- Immutable source event, event type, source reference, idempotency key and policy version.
- Unique idempotency and business-operation keys enforced by the database.
- Reversal links to original batch/line and reason evidence.
- Atomic write of the journal batch, lines, source event and transactional outbox.
- No update/delete of posted financial lines; corrections are new linked batches.
- Account ownership validation: global buyer versus seller tenant versus platform.
- RLS and least-privilege access; no cross-tenant reads.
- Reconciliation of derived balances against journal postings.

## 8. Approval checklist before migration

- [ ] Approve exact credit-grant funding counterpart/account classification.
- [ ] Approve commission rounding mode and test vectors for fractional minor-unit results.
- [ ] Choose subledger-only versus GL-subaccount reservation representation.
- [ ] Approve seller commission assessment counterpart and revenue-recognition treatment.
- [ ] Approve buyer-debt recognition, credit application and write-off accounting.
- [ ] Approve credit expiry and breakage accounting.
- [ ] Approve mixed-tender refund and cancellation posting rules.
- [ ] Approve seller-funded benefit accounting before adding that source.
- [ ] Approve seller redemption settlement method, timing, evidence and reviewer roles.
- [ ] Approve final chart-of-accounts mapping and currency/exponent contract.
- [ ] Review balanced worked examples and concurrency/idempotency rules.
- [ ] Recheck migration inventory and migration runner immediately before assigning a migration number.

Until all applicable items are resolved, this document remains a design aid only. No SQL, migration, payout, financial posting or customer-facing wallet activation is authorized.
