# RINOVYX — Lean Operating & Revenue Model (MVP)

**Document ID:** RINOVYX-BIZ-LEAN-001  
**Status:** DRAFT — NOT APPROVED FOR PRODUCTION  
**Product:** RINOVYX  
**Primary market:** Iranian Instagram sellers and small online businesses  
**Operating principle:** Keep fixed and operating costs as close to zero as practical; expand spend only when supported by validated revenue and explicit approval.

## 1. Product value chain

The MVP is organized around one end-to-end commercial workflow:

**Marketing → Customer acquisition → Sales support and conversion → Sales recording → Commission calculation**

Marketing and customer acquisition are the product's primary value. Commission is the revenue model used to monetize verified value; it is not the product's primary user-facing feature.

## 2. Revenue model

### 2.1 Primary model: performance-based commission

- No mandatory monthly subscription for the initial pilot.
- No substantial fixed onboarding fee for standard self-service onboarding.
- RINOVYX may earn commission only on eligible, verified sales attributable to RINOVYX activity, after the commercial policy is approved.
- No commission percentage or calculation basis has been explicitly approved by Founder. The earlier 5% figure is a market-testing hypothesis only, not a default, contract term or runtime setting. Assessment must remain disabled until both rate and basis receive explicit approval and are stored in a versioned rule.
- Rates are configured per store/agreement and snapshotted for each assessment. Progressive, volume-based or retroactive tiers are excluded from the MVP.
- Optional managed or custom marketing services may be priced separately only after scope, delivery cost and seller approval are clear. They are not required for pilot participation.

### 2.2 Eligible sale definition

A sale is commission-eligible only when all required evidence is available:

1. A recorded acquisition source or campaign/referral identifier links the customer or order to RINOVYX activity.
2. The order is recorded against the relevant store and customer/lead where available.
3. The store confirms that payment was received, or an approved integration provides reliable payment confirmation.
4. The order is not cancelled, refunded or otherwise excluded under the store agreement.
5. The attribution rule and any attribution window were agreed before the sale.

The MVP must distinguish **order recorded**, **payment reported**, **payment verified**, **returned/cancelled**, and **commission eligible**. An order record alone is not proof of payment.

### 2.3 Commission calculation

Use a transparent, auditable formula:

`Commission = Founder-approved rate × Founder-approved eligible sales basis` (only after both are explicitly approved and recorded in a versioned rule).

The proposed eligible net merchandise basis is merchandise value after store-funded discounts, excluding VAT/sales tax, shipping, delivery and separately stated payment/handling fees, and reduced by cancellations, refunds, returns and chargebacks attributable to the order. This basis is not approved and must not be used for runtime assessment until Founder confirms it. The same currency is used; no implicit FX conversion is allowed. Calculate from integer minor units and round once per order using the currency's standard minor-unit precision and a documented half-up rule.

A payment-reported order is not commission-eligible. The store must confirm receipt of payment or an approved integration must provide reliable evidence. Refund/return/dispute adjustments must create linked corrections; they must not rewrite a prior assessment. The store contract must state the applicable return/dispute maturity point before a commission becomes payable.

The 5% figure is a provisional hypothesis, not a Founder-approved pilot starting point. Any approved merchant-specific flat rate requires an explicit contract/rule version and must be economically sustainable for that store. Progressive, volume-based, marginal and retroactive tiers are not part of the MVP.

### 2.4 Settlement

- Show stores the underlying orders, attribution evidence, rate, calculation and adjustments.
- Keep calculated, approved, due, paid, disputed and reversed amounts as separate states.
- Do not hold customer funds or operate a wallet in the MVP.
- Do not initiate automatic transfers, deductions or collection.
- Settlement is handled according to the signed agreement and a separately approved operational process.

## 3. Low-cost operating policy

### 3.1 Fixed-cost controls

- Start with a very small operating footprint; no office or large team is required for the pilot.
- Prefer managed hosting, free tiers and mature open-source components where they meet security, reliability, privacy and data-residency needs.
- Avoid dedicated infrastructure, Kubernetes, microservices and paid enterprise tooling unless measurable demand justifies them.
- Keep provider integrations replaceable; do not make the product dependent on one AI, hosting or messaging vendor.
- Maintain a documented monthly cost ceiling and review actual spend before enabling any paid service.

Free tiers are not guaranteed to remain free and may impose quotas, suspension risk or inadequate operational guarantees. A production dependency must be selected on total cost and risk, not price alone.

### 3.2 Marketing spend

- Default to organic acquisition: seller-approved content, educational posts, referrals, product showcases and direct business development.
- RINOVYX does not finance a store's paid advertising from its own operating budget.
- Paid campaigns require the store's prior approval, a defined budget and payment directly by the store to the advertising platform where feasible.
- Campaign execution must not imply guaranteed reach, leads or sales.
- Record campaign/source identifiers so results can be measured.

### 3.3 AI and compute spend

- Use deterministic workflows and templates before invoking paid AI.
- Use AI for bounded tasks that materially improve marketing or conversion, such as content/reply drafts and campaign suggestions.
- Require seller review and explicit approval before external customer communication or publishing.
- Apply per-store usage quotas, request-size limits, rate limits, caching where safe, and monthly spend alerts.
- Disable or degrade gracefully to manual workflows when a provider quota or cost limit is reached.
- Do not promise unlimited AI usage in a free plan.

### 3.4 Human operations

- Keep the pilot workflow self-service and seller-controlled wherever possible.
- Do not promise a managed marketing agency service as part of the free MVP.
- Handle exceptions manually at low volume; automate only after the process is stable and the unit economics justify it.

## 4. MVP delivery scope

### P0 — Minimum viable commercial loop

1. Store profile and product catalogue.
2. Lead/customer record with source and campaign/referral identifier.
3. Lightweight marketing workspace: campaign brief, content draft, channel, status and result notes.
4. Sales-support assistant that drafts responses and product recommendations for seller review.
5. Internal follow-up reminders.
6. Order recording linked to store, customer/lead and source.
7. Payment-status evidence and manual store confirmation.
8. Attribution report and transparent commission preview/ledger states.
9. Store-visible usage limits and operational status.

### Explicitly excluded from the low-cost MVP

- RINOVYX-funded paid advertising.
- Autonomous mass messaging, scraping or unofficial social-platform automation.
- Automatic payment collection, custody, wallet or payouts.
- Guaranteed sales or guaranteed marketing performance.
- Complex multi-channel campaign orchestration before the first channel is validated.
- Unbounded AI requests or unlimited free service.
- Paid integrations without a demonstrated business case and Founder approval.

## 5. Lean technical architecture

Keep the existing modular-monolith direction. Implement only the minimum modules needed for the commercial loop:

- **Marketing:** campaign records, content drafts, channel/source identifiers and campaign outcome notes.
- **Lead & attribution:** lead source, referral/campaign identifiers, attribution evidence and attribution-rule version.
- **Sales support:** product context, response suggestions, human approval state and follow-up.
- **Orders:** store-scoped order and item records with explicit lifecycle/payment states.
- **Commission:** versioned store agreement/rate, eligible-sale calculation, immutable calculation snapshots, adjustments and settlement status.
- **Usage & cost controls:** per-store quotas, provider-call accounting, spend thresholds and graceful fallback.

Cross-cutting requirements:
- Enforce tenant isolation and authorization for every store-owned record.
- Keep an auditable link from campaign/source to lead to order to commission calculation.
- Never trust client-supplied payment confirmation or attribution claims without defined verification.
- Make provider calls optional and bounded; core lead/order recording must work without an AI provider.
- Avoid a payment provider, social-platform API or external agent activation until separately reviewed and approved.

## 6. Unit economics and scale gates

Track at minimum:
- Cost per active store per month.
- AI/provider cost per store and per generated asset/reply.
- Cost per attributable lead.
- Cost per eligible paid order.
- Attributable net sales and commission revenue.
- Contribution margin after variable infrastructure, AI, support and payment/settlement costs.
- Refund, cancellation, dispute and attribution-reversal rates.
- Store activation, repeat use and retention.

Do not scale acquisition spend merely because registrations increase. Expand only when pilot evidence shows positive contribution margin, reliable attribution and acceptable support burden.

## 7. Rollout sequence

1. **Closed pilot:** a small number of stores, manual source capture, organic marketing, seller-approved AI drafts and manually recorded orders.
2. **Measured validation:** verify attribution, payment evidence, commission rules, seller willingness to pay and actual per-store costs.
3. **Controlled automation:** automate only repetitive, low-risk steps with measurable cost reduction and adequate tests.
4. **Expansion:** increase store count and paid infrastructure only after unit economics and operational readiness are demonstrated.

## 8. Governance and approval boundaries

This document defines a proposed business and MVP operating model. It does not authorize:
- production deployment or public launch;
- paid service subscriptions, advertising spend or purchases;
- external provider connections or customer messaging activation;
- real financial collection, deductions, transfers or payouts;
- changes to production data or customer onboarding.

Each such action requires its own explicit Founder approval and the relevant technical, legal, privacy and operational review.

## 9. Decisions still required before commercial launch

- Initial pilot cohort and store onboarding criteria.
- Contract language and attribution window.
- Founder approval of the initial commission percentage and calculation basis, any store-specific contract rate, and the agreed return/dispute maturity point.
- Payment evidence acceptable for commission eligibility.
- Dispute, refund, return and chargeback handling.
- Settlement schedule and manual reconciliation owner.
- Approved hosting/AI providers, data location, privacy terms and monthly cost ceiling.
- Marketing channels and permissions for each channel.

**Success criterion:** RINOVYX proves that it can create and measure incremental store sales at a positive contribution margin without carrying the store's advertising budget or accumulating significant fixed costs.
