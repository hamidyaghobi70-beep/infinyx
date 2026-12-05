# RINOVYX — Commission Rate Policy (MVP)

- Document ID: `RINOVYX-COMMISSION-POLICY-001`
- Revision: R0.1
- Status: FOUNDER-DIRECTED PRODUCT POLICY — DRAFT FOR CONTRACT / LEGAL / ACCOUNTING REVIEW
- Applies to: RINOVYX first-release merchant agreements
- Effective in runtime: NOT YET IMPLEMENTED
- Financial execution: NOT AUTHORIZED

## 1. Decision

The default RINOVYX pilot commission is **5% (500 basis points)** of eligible net merchandise sales attributable to RINOVYX.

The rate is charged only when the sale is supported by the required attribution and payment evidence. A recorded order or unverified payment report is not enough.

A merchant may have a different **flat contractual rate** only when explicitly agreed in its signed merchant agreement and represented by an immutable, versioned rule. The 5% default is not silently overridden by a user/client request.

Progressive, marginal, volume-band, threshold-triggered and retroactive commission tiers are excluded from the MVP.

## 2. Why 5%

Public e-commerce affiliate benchmarks vary by category and business economics. Shopify's 2026 guide describes physical-goods affiliate commissions commonly in the 5%–15% range; its cited merchant-program sample has a 10% median. A 2026 marketplace/e-commerce benchmark compilation reports an 8% median for physical goods and 10% for marketplaces/fintech. These are reference points, not universal tariffs.

RINOVYX is serving small stores and is designed to reduce their upfront risk: no mandatory subscription, no RINOVYX-funded advertising budget, and commission only on attributed verified sales. Starting at the lower end of the published physical-goods range is therefore a conservative pilot choice. It leaves room for store margin and makes the value exchange easier to test. It must still be validated against each store's gross margin and actual incremental acquisition cost.

## 3. Commissionable basis

Default eligible net merchandise amount per order:

1. Start with the merchandise line-item value.
2. Subtract discounts funded by the merchant.
3. Exclude VAT/sales tax.
4. Exclude shipping, delivery and separately stated payment/handling fees.
5. Subtract the value of cancelled items, returns, refunds and chargebacks attributable to the order.
6. Do not include an unverified payment, duplicate order or non-attributable sale.

Formula:

`commission_minor_units = round_half_up(eligible_net_merchandise_minor_units × rate_bps ÷ 10,000)`

Default `rate_bps = 500`. Use the order currency and its standard minor-unit precision. No implicit foreign-exchange conversion is permitted. If a sale is partially refunded, calculate a linked proportional reversal using the original rule and original currency; never rewrite the original assessment.

Example: for 1,000,000 toman of eligible net merchandise value, the 5% commission is 50,000 toman.

## 4. Eligibility and payable boundary

- Order recorded: not eligible by itself.
- Payment reported by the store: not yet eligible.
- Payment verified by authorized store confirmation or an approved evidence source: commission may be assessed provisionally.
- Commission becomes payable only after the store-agreed return/dispute maturity conditions are satisfied.
- Cancellation, refund, return or chargeback creates a linked adjustment/reversal with evidence.
- A commission assessment is not a ledger posting, debt collection, settlement approval or proof of payment.

The exact return/dispute maturity point must be stated in the merchant agreement before production activation. No universal number of days is assumed by this policy.

## 5. Contract and rule controls

Every active merchant rule must retain:
- merchant/tenant ID;
- flat rate in basis points;
- effective-from and optional effective-until timestamps;
- contract reference and rule version;
- commission-basis policy version;
- actor and approval evidence;
- creation timestamp and audit/correlation identifiers.

Rules are append-only. A rate change creates a new version with a prospective effective date. Existing assessments retain the exact rate and basis snapshot used at calculation time. No retroactive repricing is permitted except a separately authorized correction supported by contract and audit evidence.

Merchant-specific rates are confidential and must not be exposed in public product pages or to another merchant.

## 6. Unit-economics guardrail

Before onboarding a store at 5%, RINOVYX should estimate contribution margin after variable marketing, AI, infrastructure, support and payment/reconciliation costs. A low-margin category may require a lower agreed rate or may be unsuitable for the pilot; a higher rate must not be imposed merely because a category benchmark permits it.

RINOVYX does not guarantee sales. Paid advertising is funded and approved separately by the merchant and is not included in the 5% commission.

## 7. Approval boundaries

This policy sets a product-level default requested by the Founder. It does not constitute legal, tax or accounting advice and does not by itself authorize:
- real commission calculation or ledger posting in production;
- automatic collection, deductions, wallet balances or payouts;
- payment-provider connection;
- merchant onboarding or acceptance of contractual terms;
- deployment, release or public launch.

Production activation requires implementation, tests, merchant contract language, and jurisdiction-specific legal/accounting review.

## 8. Reference benchmarks

- Shopify, “Affiliate Commission Guide: Structures + Industry Benchmarks” (2026): https://www.shopify.com/blog/affiliate-commission
- TrackRev, “Affiliate Program Benchmarks 2026” (Q2 2026): https://www.trackrev.io/data/affiliate-program-benchmarks

These references support the reasonableness of a 5% low-end physical-goods starting rate; they do not prove that 5% is optimal for every merchant or category.
