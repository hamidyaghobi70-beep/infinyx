> **JANUARY 2027 SUPERSESSION NOTICE — MARKETPLACE COMMISSION FUNDING.** This future-release pricing/quota design already says the basic seller panel/store is free and the seller subscription catalog is not approved; those scope boundaries remain separate from commission. However, its statement that the 7% marketplace commission is settled from a refundable buyer deposit is superseded. Current commission target is seller-paid at seller acceptance on final discounted merchandise value (tax/shipping excluded). This document does not approve paid seller plans, RINA Marketing Plus pricing, AI credits or provider activation; retain it as future planning only and revalidate any later commercial packaging.

> **HISTORICAL / FUTURE-RELEASE DESIGN — NOT THE CURRENT V1 COMMERCIAL MODEL (2026-12-20).** Current V1 has no mandatory seller subscription and no paid plan catalog: the seller panel, store creation and basic marketplace presence are free; marketplace revenue is the flat 7% commission settled from the refundable buyer deposit after successful delivery. The six-tier catalog, subscription fees, discounts and subscription-revenue cost ratios below are not approved for V1 publication, sale or activation. Retain this document only as a historical/future planning artifact pending a separate Founder decision.

# RINOVYX — Pricing, Quota & Subscription Commercial Policy

**Document ID:** RINOVYX-PRICING-AND-QUOTA-POLICY-001  
**Revision:** R0.3.0  
**Status:** HISTORICAL / FUTURE-RELEASE DESIGN — NOT APPROVED FOR RINOVYX V1  
**Parent:** RINOVYX-HYBRID-REVENUE-ARCH-001  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Decision authority:** Founder  
**Release:** HOLD

## 1. Purpose and decision boundary

This document preserves the earlier six-tier subscription catalog, version `2026-12-10.2`, as historical V0.1 design evidence. That catalog is not the current V1 commercial model and does not authorize plan publication, sale, activation, checkout, payment collection, production configuration, customer onboarding, deployment or release.

The commercial model has two independent revenue streams:
1. Subscription fees for time-bounded access to a RINOVYX service plan.
2. Sales commission under a separately versioned store-specific Commission Agreement.

Subscription plan, price, discount, or payment status must never silently change a store's commission rate or commission settlement state.

## 2. Current Founder-approved monthly catalog — version 2026-12-10.2

All amounts are monthly toman display prices. IRR is the canonical accounting currency; toman display uses the exact 10:1 conversion boundary. Legal/accounting review is required before commercial publication.

| Plan | Simultaneously active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | Free |
| Base | 4–30 | 448,500 toman |
| Professional | 31–100 | 1,048,500 toman |
| Commercial | 101–300 | 2,235,000 toman |
| Enterprise | 301–1,000 | Custom quote |
| Special | Above 1,000 | Custom quote |

These are approved design prices and capacity bands, not published offers or configured purchasable prices. Paid offers remain draft/non-purchasable until billing, server-side entitlements, legal review and separate Founder activation approval are complete. The Free plan has no trial period; the current catalog does not include a free trial.

## 3. Billing-period discounts

Only the monthly catalog above is currently approved. Quarterly, semiannual and annual discounts are **not approved** and must not be displayed, calculated, sold or configured. Any additional billing period or discount requires a separate Founder decision and verified unit-economics review. Historical 5%/10%/15% discount proposals are superseded and non-effective.

## 4. Unit-economics guardrails

The following percentages are internal planning targets only, not verified margins, Founder-approved promises or customer-facing commitments:
- Direct AI-provider cost target: at most 8% of net subscription revenue attributable to the applicable billing period.
- Total variable service-cost target: at most 25% of net subscription revenue.
- Contribution-margin target: at least 75% before fixed overhead, tax, marketing and general operating costs.

These targets must be measured against actual net subscription revenue after any separately approved discounts, refunds/credits and legally reviewed tax treatment. The current catalog does not approve any billing-period discount or external AI allowance.

Illustrative 8% internal AI-cost ceilings using the current monthly list prices (not credit entitlements and not authorization to call a provider):

| Plan | Monthly list price | Internal 8% cost target |
|---|---:|---:|
| Free | 0 | 0 |
| Base | 448,500 | 35,880 |
| Professional | 1,048,500 | 83,880 |
| Commercial | 2,235,000 | 178,800 |
| Enterprise | Custom quote | Not set |
| Special | Custom quote | Not set |

No free AI credits are included. External AI usage remains disabled until provider-specific metering, durable tenant spend accounting, cost controls and separate activation approval are complete.

## 5. Approved and unapproved capacity dimensions

The only currently approved numeric plan quota is simultaneously active products:

| Capacity dimension | Free | Base | Professional | Commercial | Enterprise | Special |
|---|---:|---:|---:|---:|---:|---:|
| Active products | 0–3 | 4–30 | 31–100 | 101–300 | 301–1,000 | Above 1,000 |
| Active customers/leads | Not set | Not set | Not set | Not set | Contract review | Contract review |
| Team seats | Not set | Not set | Not set | Not set | Contract review | Contract review |
| AI usage credits/month | No free credits | Not approved | Not approved | Not approved | Contract review | Contract review |
| Storage/image quota | Not set | Not set | Not set | Not set | Contract review | Contract review |
| Reporting/features | Not assigned | Not assigned | Not assigned | Not assigned | Contract review | Contract review |

The active-product limit is enforced server-side. Archived/deleted products do not count as active; restoring a product must pass the same current capacity check. The seller chooses which product to archive/delete. No numeric quota for customers, leads, seats, storage, exports or AI usage may be inferred from old proposals. Image storage is not unlimited free storage; exact file, per-product and storage quotas require a separate published decision.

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

## 6. Feature packaging status

Feature-to-plan assignments remain **unapproved**. Do not infer that a higher price or larger active-product capacity automatically includes CSV export, team seats, activity history, advanced analytics, priority support, multiple stores or any other feature.

The following are candidate baseline seller capabilities, subject to implementation and release readiness: store profile, product catalogue, customer/lead records, internal follow-ups, manual order recording and basic reporting. Draft-only local AI assistance may use deterministic templates without external provider cost. Any external AI operation, AI credit allowance or AI provider class requires separate cost controls and approval.

CSV import/export, team invitations/scoped roles, activity timeline, advanced reporting, support commitments and multi-store features remain proposals with no tier assignment. No feature may be sold until implementation, security, support and release evidence confirm availability.

## 7. Subscription lifecycle policy direction

- **Current V0.1 catalog:** no free trial. Do not create or advertise a trial offer.
- Paid plans remain draft/non-purchasable until server-side entitlement enforcement, invoice/checkout verification, legal/accounting review and separate activation approval are complete.
- No automatic trial-to-paid conversion, automatic paid renewal or unapproved recurring charge may be enabled.
- Upgrade/downgrade timing, proration, renewal consent, grace period, expiry behavior, cancellation cut-off, refunds and chargebacks require implementation against the Founder-approved financial decisions and legal/accounting review.
- Subscription expiry must not automatically delete store data. Essential account recovery and authorized access to historical financial records must remain protected by the applicable policy.

These are release boundaries, not an implementation claim. The existence of subscription design documents or code does not authorize checkout, payment collection or activation.

## 8. Currency, calculation, and accounting invariants

1. IRR is the canonical accounting currency; toman is the display denomination with an exact 10:1 conversion.
2. Every amount must carry an explicit currency and denomination at the relevant boundary.
3. Use integer minor units or exact decimal arithmetic; never use binary floating-point for money.
4. Price, discount, tax treatment and entitlement versions must be immutable once referenced by an invoice.
5. Historical invoices must retain the exact price and policy snapshot used at purchase.
6. No multi-period discount is effective unless separately approved and versioned.
7. Refunds, credits, reversals and chargebacks require immutable evidence and their own reviewed workflow.
8. Subscription payments and commission settlements must remain separate in ledgers, permissions, reconciliation and reporting.
9. Legal/accounting review is required before any commercial activation; no currency, tax or invoice assumption may be inferred.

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
| Six plan identities and version 2026-12-10.2 | FOUNDER APPROVED — DESIGN BASELINE ONLY |
| Monthly prices and active-product capacity bands | FOUNDER APPROVED — DESIGN BASELINE ONLY |
| Quarterly/semiannual/annual discounts | NOT APPROVED |
| Free trial in current V0.1 catalog | NOT INCLUDED |
| Customer/lead, seat, storage and export quotas | NOT SET |
| AI credits and provider allowances | NO FREE CREDITS; PAID ALLOWANCES NOT APPROVED |
| Feature-to-plan assignment | NOT APPROVED |
| Unit-economics percentages | INTERNAL PROPOSAL ONLY; NOT VERIFIED |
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

This addendum supersedes previous plan price, capacity and discount proposals. The six-tier catalog `2026-12-10.2` is the current V0.1 design baseline for monthly prices and active-product bands only. No quarterly/semiannual/annual discount or free trial is included. Other numeric quotas and feature-to-plan assignments remain unapproved. It does not authorize publication, sale, checkout, collection, production configuration or activation. The AI budget percentages and contribution-margin thresholds are internal planning targets, not verified unit economics.

Currency handling must be finalized at the billing boundary. The design must explicitly distinguish IRR currency from toman display denomination and use integer minor units or exact decimal arithmetic. The FIN-001 through FIN-010 documents provide the detailed financial architecture; where earlier wording is broader or ambiguous, the explicit non-authorization and design-only boundaries in this revision govern.
