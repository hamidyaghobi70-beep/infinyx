# RINOVYX — Commission Rate Policy (MVP)

- Document ID: RINOVYX-COMMISSION-POLICY-001
- Revision: R0.1
- Status: FOUNDER-DIRECTED PRODUCT POLICY — DRAFT FOR CONTRACT / LEGAL / ACCOUNTING REVIEW
- Effective in runtime: NOT YET IMPLEMENTED
- Financial execution: NOT AUTHORIZED

## 1. Decision
The default RINOVYX pilot commission is **5% (500 basis points)** of eligible net merchandise sales attributable to RINOVYX. It applies only when attribution and payment evidence are available. A recorded order or unverified payment report is insufficient.

A merchant may have a different flat contractual rate only when explicitly agreed in a signed merchant agreement and represented by an immutable, versioned rule. Progressive, marginal, volume-band, threshold-triggered and retroactive tiers are excluded from MVP.

## 2. Rationale and limitation
5% is a conservative pilot starting point for small stores and must be validated against store gross margin, incremental acquisition cost and contribution margin. External affiliate benchmarks are reference points, not proof that 5% is optimal or legally suitable for every category.

## 3. Commissionable basis
Eligible net merchandise amount:
1. Merchandise line-item value.
2. Less merchant-funded discounts.
3. Excluding VAT/sales tax.
4. Excluding shipping, delivery and separately stated payment/handling fees.
5. Less cancellations, returns, refunds and chargebacks attributable to the order.
6. Excluding unverified, duplicate or non-attributable sales.

Formula: commission_minor_units = round_half_up(eligible_net_merchandise_minor_units × rate_bps ÷ 10,000). Default rate_bps = 500. Use the order currency's minor-unit precision; no implicit FX conversion. Linked proportional reversals use the original rule and currency; do not rewrite the original assessment.

Example: 1,000,000 toman eligible net merchandise value produces 50,000 toman commission at 5%.

## 4. Eligibility and payable boundary
- Recorded order: not eligible by itself.
- Store-reported payment: not yet eligible.
- Authorized store confirmation or approved reliable evidence: provisional assessment may be made.
- Payability follows merchant-agreed return/dispute maturity conditions.
- Refunds/returns/chargebacks create linked corrections.
- Assessment is not ledger posting, debt collection, settlement approval or proof of payment.

The exact maturity point must be in the merchant agreement; this policy assumes no universal number of days.

## 5. Contract and rule controls
Each rule retains merchant ID, rate, effective period, contract reference, rule version, basis-policy version, actor/approval evidence, creation timestamp and audit/correlation IDs. Rules are append-only; changes create prospective versions. Existing assessments retain their original rate and basis snapshots. No retroactive repricing except a separately authorized correction supported by contract and audit evidence.

## 6. Unit economics
Estimate contribution margin after variable marketing, AI, infrastructure, support and reconciliation costs before onboarding. Do not impose a higher rate merely because a category benchmark permits it. Paid advertising is separately funded and approved by the merchant.

## 7. Approval boundaries
This product-level default does not authorize production calculation/posting, automatic collection, deductions, wallet balances, payouts, payment-provider connection, merchant onboarding, deployment, release or public launch. Implementation, tests, contract language and jurisdiction-specific legal/accounting review are required.

**Source provenance:** copied from branch docs/rinovyx-lean-operating-model, source blob b29a80a2bb983874dfb9a9e5360fba744f8f15cb. Draft status retained.
