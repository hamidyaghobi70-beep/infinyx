# RINOVYX — Pricing, Quota & Subscription Commercial Policy

**Document ID:** RINOVYX-PRICING-AND-QUOTA-POLICY-001  
**Revision:** R0.1.0  
**Status:** DRAFT — FOUNDER DESIGN BASELINE APPROVED — NOT APPROVED FOR PUBLICATION OR ACTIVATION  
**Parent:** RINOVYX-HYBRID-REVENUE-ARCH-001  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Decision authority:** Founder  
**Release:** HOLD

## 1. Purpose and decision boundary

This document records the Founder decision to adopt the proposed four-plan prices as the design baseline for RINOVYX. The decision approves architecture and product-design use only. It does not authorize publication, sale, activation, checkout, payment collection, production configuration, customer onboarding, deployment, or release.

The commercial model has two independent revenue streams:
1. Subscription fees for time-bounded access to a RINOVYX service plan.
2. Sales commission under a separately versioned store-specific Commission Agreement.

Subscription plan, price, discount, or payment status must never silently change a store's commission rate or commission settlement state.

## 2. Founder-approved monthly price anchors

All amounts are in Iranian toman (IRR display denomination: toman; storage denomination must be explicitly defined by the future billing implementation).

| Plan | Monthly design price | Commercial positioning |
|---|---:|---|
| Basic | 299,000 toman | Entry plan for one small seller/store |
| Professional | 699,000 toman | Active seller with higher productivity needs |
| Pro | 1,490,000 toman | Growing store or small team |
| Business | From 3,900,000 toman | Contracted capacity and service; final quote per scope |

These are approved design anchors, not published offers or configured purchasable prices. Business is a starting anchor only; final terms require a scoped quotation and separate approval.

## 3. Proposed billing-period discounts

The following discounts are part of the design baseline and must be validated for unit economics before publication:

| Billing period | Discount | Calculation |
|---|---:|---|
| Monthly | 0% | One monthly list price |
| Quarterly | 5% | Three monthly list prices less 5% |
| Semiannual | 10% | Six monthly list prices less 10% |
| Annual | 15% | Twelve monthly list prices less 15% |

Illustrative totals (toman):

| Plan | Quarterly | Semiannual | Annual |
|---|---:|---:|---:|
| Basic | 852,150 | 1,614,600 | 3,049,800 |
| Professional | 1,992,150 | 3,774,600 | 7,129,800 |
| Pro | 4,246,500 | 8,046,000 | 15,198,000 |
| Business | From 11,115,000 | From 21,060,000 | From 39,780,000 |

The annualized monthly revenue after the discount is 85% of the list monthly price. The displayed and stored amounts must be rounded under one documented currency rule; no silent floating-point rounding is permitted.

## 4. Unit-economics guardrails

Initial design targets:
- Direct AI-provider cost target: at most 8% of net subscription revenue attributable to the applicable billing period.
- Total variable service-cost target: at most 25% of net subscription revenue.
- Contribution-margin target: at least 75% before fixed overhead, tax, marketing, and general operating costs.

These are internal planning guardrails, not verified margins or guarantees. They must be measured against net subscription revenue after discounts, refunds/credits where applicable, and any applicable tax treatment determined by legal/accounting review.

Illustrative AI budget ceilings using the 8% target:

| Plan | Monthly list revenue | AI budget at list price | Effective monthly revenue under annual discount | AI budget under annual discount |
|---|---:|---:|---:|---:|
| Basic | 299,000 | 23,920 | 254,150 | 20,332 |
| Professional | 699,000 | 55,920 | 594,150 | 47,532 |
| Pro | 1,490,000 | 119,200 | 1,266,500 | 101,320 |
| Business | From 3,900,000 | From 312,000 | From 3,315,000 | From 265,200 |

Business figures are minimum illustrative anchors only. Actual budgets must use actual contracted revenue and capacity.

## 5. Proposed capacity and quota envelope

The following values are preliminary product-design assumptions, not customer promises and not production-enforced limits. They require pilot evidence and cost validation before publication.

| Capacity dimension | Basic | Professional | Pro | Business |
|---|---:|---:|---:|---|
| Included stores/workspaces | 1 | 1 | 1 | Contracted |
| Concurrent team seats | 1 | 3 | 10 | Contracted |
| Active products | 100 | 500 | 2,000 | Contracted |
| Active customers/leads | 500 | 3,000 | 15,000 | Contracted |
| AI usage credits per billing month | 250 | 800 | 2,000 | Contracted |
| Reporting | Basic | Advanced | Enhanced | Contracted |

Core business records must not be artificially capped without a measured cost, abuse, or operational-capacity reason. Any proposed record quota must be validated against real seller workflows before customer-facing publication.

### 5.1 AI credit semantics

An AI credit is a normalized metering unit, not necessarily one message or one model request. Actual credit debit must be based on measurable consumption (including input/output tokens or the provider's equivalent billable units), model class, and documented conversion coefficients.

The system must distinguish:
- feature availability;
- usage allowance;
- model/provider class;
- rate limits and abuse protection;
- draft-only output and human approval requirements.

A more expensive model may consume more credits. Coefficients must be versioned and disclosed in product terms before launch. No "unlimited AI" promise is permitted under this design.

### 5.2 At-quota behavior

- Show usage and warnings before exhaustion.
- Do not incur paid overage or automatic top-up without explicit store consent.
- When credits are exhausted, pause new billable AI operations or offer a separately approved credit pack.
- Preserve access to core store data, manual order records, and essential account/billing recovery.
- Never convert a quota failure into a commission-debt suspension.

## 6. Proposed plan packaging

| Capability | Basic | Professional | Pro | Business |
|---|---|---|---|---|
| Store profile, products, customers/leads | Included | Included | Included | Included |
| Manual order recording | Included | Included | Included | Included |
| Internal follow-ups | Basic | Enhanced | Enhanced | Contracted |
| Basic reporting | Included | Included | Included | Included |
| Draft-only AI reply suggestions | Limited allowance | Higher allowance | Higher allowance | Contracted allowance |
| CSV import/export | Not included in initial proposal | Proposed | Proposed/included subject to readiness | Contracted |
| Team invitations/scoped roles | Not included | Not included in initial proposal | Proposed | Contracted |
| Activity timeline | Not included | Not included in initial proposal | Proposed | Contracted |
| Advanced reporting | Not included | Not included in initial proposal | Proposed | Contracted |

The matrix is commercial packaging intent only. No capability may be sold until implementation, security, support, and release evidence confirm availability. The feature matrix remains the source for detailed capability interpretation; this policy does not override product readiness.

## 7. Subscription lifecycle policy direction

Design defaults:
- Trial: proposed 7-day trial with restricted AI allowance and abuse controls. Trial eligibility, payment-card requirement, and repeat-trial prevention remain open.
- Upgrade: intended to take effect after a valid, reconciled payment; remaining value of the previous plan should be considered through a defined proration rule.
- Downgrade: intended to take effect at the next billing period boundary.
- Failed renewal: notify the store and provide a recovery path; exact grace duration and retry schedule remain open.
- Expiry: restrict paid features according to a published policy, while retaining essential account access, billing recovery, and authorized access to historical business/financial records.
- Data retention/deletion: subscription expiry must not automatically delete store data.
- Cancellation: preserve already-paid access through the applicable paid-through boundary unless a separately approved legal/refund policy requires otherwise.

These are design directions, not implemented behavior or final legal terms. Proration, grace period, retries, cancellation cut-off, refunds, chargebacks, tax, invoicing, and statutory retention require separate policy and legal/accounting approval.

## 8. Currency, calculation, and accounting invariants

1. Every amount must carry an explicit currency and denomination.
2. The implementation must choose one canonical storage denomination and perform toman/rial conversion in one well-defined boundary.
3. Use integer minor units or an exact decimal representation; do not use binary floating-point for money.
4. Price, discount, tax treatment, and entitlement versions must be immutable once referenced by an invoice.
5. Historical invoices must retain the exact price and discount snapshot used at purchase.
6. Discounts must apply to subscription charges only unless a separate approved contract explicitly says otherwise.
7. Refunds, credits, reversals, and chargebacks require immutable evidence and their own reviewed workflow.
8. Subscription payments and commission settlements must remain separate in ledgers, permissions, reconciliation, and reporting.

## 9. Required cost validation before publication

Before any price or quota becomes a customer-facing offer, measure:
- provider cost by model, input/output usage, and request category;
- infrastructure cost per active store and per relevant workload;
- storage, logging, messaging, export, and support costs;
- observed pilot usage distribution and abuse patterns;
- gross/net revenue under each discount period;
- payment processing costs and refund/chargeback exposure;
- taxes and invoicing obligations for the actual legal seller and market.

For each plan, produce conservative, expected, and high-usage scenarios. A plan fails the economic gate if the target variable-cost ratio is exceeded under the agreed expected-use scenario without a documented mitigation.

## 10. Decision register

| Decision | State |
|---|---|
| Four plan identities | Recorded in parent architecture |
| Monthly price anchors | FOUNDER APPROVED — DESIGN BASELINE ONLY |
| Billing-period discount proposal | APPROVED FOR DESIGN BASELINE; economic validation pending |
| Preliminary capacity envelope | PROPOSED; pilot/cost validation pending |
| AI credit metering model | DESIGN DIRECTION; coefficients pending provider cost evidence |
| Commission independence | Mandatory architecture invariant |
| Publication and purchasability | NOT AUTHORIZED |
| Payment/provider activation | NOT AUTHORIZED |
| Production enforcement and release | NOT AUTHORIZED |

## 11. Explicit non-authorization

This document does not authorize:
- publishing or activating any plan, price, quota, discount, trial, coupon, or customer-facing offer;
- checkout, payment collection, refunds, payouts, provider integration, or financial operation;
- schema/migration changes, database roles/grants/RLS changes, or production entitlement enforcement;
- changes to commission rates, agreements, assessment, or settlement;
- worker/scheduler activation, deployment, release, or customer onboarding.

**Disposition:** Founder-approved commercial design baseline; all live commercial operations remain on HOLD.



## Revision and authority clarification (R0.2.0)

This addendum clarifies that the Founder-approved price and discount schedule is a design baseline only. It does not authorize publication, sale, checkout, collection, production configuration or activation. Numeric plan quotas remain provisional pending provider-cost benchmarks and pilot evidence. The AI budget percentages and contribution-margin thresholds are internal planning targets, not verified unit economics.

Currency handling must be finalized at the billing boundary. The design must explicitly distinguish IRR currency from toman display denomination and use integer minor units or exact decimal arithmetic. The FIN-001 through FIN-010 documents provide the detailed financial architecture; where earlier wording is broader or ambiguous, the explicit non-authorization and design-only boundaries in this revision govern.
