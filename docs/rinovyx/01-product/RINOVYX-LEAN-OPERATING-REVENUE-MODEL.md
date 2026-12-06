# RINOVYX — Lean Operating & Revenue Model (MVP)

**Document ID:** RINOVYX-BIZ-LEAN-001  
**Status:** DRAFT — NOT APPROVED FOR PRODUCTION  
**Primary market:** Iranian Instagram sellers and small online businesses  
**Operating principle:** Keep fixed and operating costs close to zero; expand spend only when supported by validated revenue and explicit approval.

## 1. Product value chain
**Marketing → Customer acquisition → Sales support and conversion → Sales recording → Commission calculation**

Marketing and customer acquisition are the primary product value. Commission monetizes verified value.

## 2. Revenue model
- No mandatory monthly subscription for the initial pilot.
- No substantial fixed onboarding fee for standard self-service onboarding.
- Commission only on eligible, verified sales attributable to RINOVYX.
- Proposed default pilot rate: 5% of eligible net merchandise sales, unless a different flat rate is explicitly agreed in the store contract.
- Rates are configured per store/agreement and snapshotted for each assessment.
- Progressive, volume-based and retroactive tiers are excluded from MVP.
- Optional managed/custom marketing services require separate scope and seller approval.

A sale is eligible only when source/campaign evidence, order linkage, payment confirmation, non-cancelled status and a pre-agreed attribution rule are present. An order record alone is not proof of payment.

Commission basis excludes VAT/sales tax, shipping, delivery and separately stated handling fees, and accounts for merchant-funded discounts, refunds, returns and chargebacks. Use integer minor units, one documented rounding operation and no implicit FX conversion. Corrections must be linked; prior assessments must not be rewritten.

## 3. Settlement
Show underlying orders, attribution evidence, rate, calculation and adjustments. Keep calculated, approved, due, paid, disputed and reversed amounts distinct. No customer-fund custody, wallet, automatic transfer, deduction or collection in MVP.

## 4. Low-cost operating policy
- Prefer mature open-source components and managed/free tiers only where security, reliability, privacy and data-residency needs are met.
- Avoid dedicated infrastructure, Kubernetes, microservices and paid enterprise tooling without measurable demand.
- Free tiers are not guaranteed to remain free or provide production guarantees.
- Organic marketing is the default.
- Paid campaigns require store approval, a defined budget and preferably direct payment by the store to the advertising platform.
- Use deterministic workflows before paid AI; bound provider calls with quotas, rate limits, spend alerts and graceful manual fallback.
- Seller review is required before external customer communication or publishing.

## 5. MVP scope
P0: store profile, product catalogue, lead/customer records, source identifiers, lightweight campaign workspace, seller-reviewed reply/product suggestions, follow-up reminders, order recording, payment evidence/manual confirmation, attribution reporting, commission preview/ledger states and usage limits.

Excluded: RINOVYX-funded advertising, autonomous mass messaging, scraping/unofficial automation, automatic collection/custody/payout, guaranteed outcomes, complex multi-channel orchestration, unlimited AI usage and paid integrations without demonstrated business case and Founder approval.

## 6. Technical architecture
Retain modular monolith. Minimum modules: Marketing, Lead & Attribution, Sales Support, Orders, Commission, Usage & Cost Controls. Enforce tenant isolation, auditable campaign→lead→order→commission linkage, trusted payment evidence, optional bounded providers and manual core workflows when AI is unavailable.

## 7. Unit economics
Track cost per active store, AI/provider cost, cost per attributable lead and eligible order, attributable net sales, commission revenue, contribution margin, refunds/disputes/reversals, activation and retention. Scale only after positive contribution margin and reliable attribution are demonstrated.

## 8. Rollout
1. Closed pilot with small cohort, manual source capture and seller-approved drafts.
2. Measured validation of attribution, payment evidence, commission willingness and actual costs.
3. Controlled automation after stability and tests.
4. Expansion only after unit economics and operational readiness.

## 9. Governance
This proposal does not authorize production deployment, paid services, advertising spend, external provider connections, customer messaging, real financial operations or production onboarding. Each requires separate Founder approval and relevant review.

## 10. Decisions still required
Pilot cohort, onboarding criteria, contract language, attribution window, store-specific rate deviations, payment evidence, return/dispute maturity, refund/chargeback handling, settlement owner, approved providers/data location/privacy terms and monthly cost ceiling.

**Success criterion:** prove measurable incremental store sales at positive contribution margin without carrying store advertising budgets or significant fixed costs.

**Source provenance:** copied from branch docs/rinovyx-lean-operating-model, source blob e8906c60b2e6dcb3cc5b2bab7c75095fefc10849. Draft status retained.
