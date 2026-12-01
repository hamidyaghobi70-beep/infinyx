# INFINYX Commission Commerce — R0.5 Founder Commercial Baseline

- Document ID: INFINYX-COMMISSION-ARCH-003
- Revision: R0.5
- Status: FOUNDER-DIRECTED COMMERCIAL / DOMAIN BASELINE — DOCUMENTATION ONLY
- Repository: hamidyaghobi70-beep/infinyx
- Branch: docs/commission-architecture-r0.5-founder-commercial-baseline
- Technical architecture dependency: INFINYX-COMMISSION-ARCH-001 v0.3 and INFINYX-COMMISSION-ARCH-002 R0.4
- Implementation: NOT IMPLEMENTED / NOT AUTHORIZED BY THIS DOCUMENT
- Runtime tests: NOT RUN
- Financial execution, provider connection, Agent execution, merge, release and deployment: NOT AUTHORIZED
- Main branch: MUST REMAIN UNCHANGED

## 1. Purpose and precedence

This revision records the Founder-confirmed first-release commercial model and the domain consequences that must guide subsequent Core and Commission implementation planning. It is a commercial/domain supplement to the frozen technical baseline R0.4; it does not reopen or replace R0.4 technical decisions.

Where this document defines first-release commercial behavior, it supersedes earlier conflicting proposals and drafts. In particular, progressive commission tiers and the five-unsettled-items cap are explicitly excluded. A 24-hour settlement cycle is a recurring cadence, not a floating per-obligation deadline.

This document is not evidence that any feature has been implemented, tested, legally approved, connected to a provider, or made operational.

Normative terms: MUST = required; MUST NOT = prohibited; SHOULD = recommended; OPEN = requires a later explicit decision.

## 2. Product and operating model

INFINYX is a commission-based marketing and sales platform/network. It is not the merchant of record and does not itself own or directly sell partner-store products under this first-release model.

INFINYX:
- presents products and storefronts from participating partner merchants;
- helps customers discover products and routes customers to the relevant merchant for purchase;
- records referral and order-attribution evidence through approved links/tokens and merchant integrations;
- earns commission only from qualifying, verified sales under the merchant's contract;
- provides participating merchants with a dedicated storefront/presence within INFINYX.

The first-release product categories are:
1. Clothing and apparel.
2. Accessories.
3. Beauty products.
4. Home products and appliances.

Merchant participation has no fixed subscription or entry fee in the approved first-release model. Commercial revenue is commission on qualifying actual sales, under the individual merchant agreement. The platform must not represent itself as the product seller unless a future, separately approved business-model change explicitly changes that boundary.

A customer-facing product page must make the merchant identity and the destination/checkout relationship clear. Purchase completion, fulfillment, returns and customer contractual rights remain with the merchant, subject to the actual merchant/customer terms and applicable law.

## 3. Merchant storefront and catalog

Each participating merchant may have a dedicated storefront within INFINYX. The storefront may display merchant-provided product title, description, images, price, availability and other approved catalog information.

Required controls:
- Merchant is the authoritative source for product price, stock and product facts unless a documented integration contract states otherwise.
- Catalog data must carry merchant identity, source/update time and provenance.
- Stale or withdrawn catalog data must be handled under a defined freshness policy; the numeric freshness threshold remains OPEN.
- Product clicks and outbound purchase referrals must use attributable, tamper-resistant identifiers without exposing internal commission terms.
- INFINYX must not imply that a click itself is a completed sale.
- Order confirmation and qualifying-sale evidence must be obtained from an authenticated merchant event, API, or another approved source.
- Duplicate, replayed, contradictory or late merchant events must be handled idempotently and reconciled; they must not create duplicate commission effects.

Merchant onboarding, catalog ingestion and storefront publication require authenticated merchant identity, agreed terms, scoped access and audit evidence.

## 4. Merchant commercial model and commission rules

### 4.1 Revenue model

INFINYX first-release platform revenue is commission from qualifying actual sales. No fixed merchant subscription or entry fee is charged under this baseline.

Each merchant has an individually agreed commission rate or commission schedule in its contract. The rate is configurable per merchant and represented by an immutable, versioned CommissionRule.

### 4.2 Flat contractual rate; no progressive tiers

For R0.5 / first release:
- A merchant's applicable commission rate is the flat contractual rate for the relevant merchant contract/rule version and effective period.
- Different merchants may have different negotiated rates.
- A merchant's rate may change only through an authorized, versioned contract/rule change with an effective date.
- The rate applicable to a sale is snapshotted for deterministic replay and audit.
- **Progressive, tiered, marginal, volume-band, retroactive-tier and threshold-triggered commission models are OUT OF SCOPE and MUST NOT be implemented in first release.**
- No tier counter, tier accumulator, tier transition, retroactive recalculation, or marginal-rate allocation is part of the R0.5 first-release domain.

No example percentage in a discussion is a production rate. Actual rates are contract inputs and remain confidential.

### 4.3 Commission calculation boundary

The Commission Calculation domain calculates a reproducible commission assessment from:
- verified qualifying sale/order evidence;
- the merchant identity and applicable contract/rule version;
- the approved commissionable basis and exclusions, once defined;
- currency and precision/rounding policy;
- relevant refund, cancellation, dispute and adjustment evidence.

The calculation must retain immutable input snapshots, rule version, calculation engine version, output, timestamps and evidence references. Replaying identical versioned inputs must produce an identical result.

The following commercial calculation inputs remain OPEN and require explicit Founder/business and, where appropriate, accounting/legal advice: whether shipping, tax, discounts, coupons, delivery charges or other components are included in the commissionable basis; currency conversion policy; rounding stage/mode; and the precise qualifying-sale/maturity criteria. No undocumented default may be invented.

## 5. Referral attribution and 12-month repeat-customer window

### 5.1 Merchant-specific customer lifetime attribution

When a customer is introduced to a specific merchant through a valid INFINYX referral, the attribution relationship for that customer and that merchant lasts 12 months. During that window, the customer's first and subsequent qualifying purchases from the same merchant are attributed to the same eligible referrer, subject to the approved attribution evidence and exception policy.

The 12-month rule is merchant-specific. It does not automatically transfer attribution to a different merchant.

### 5.2 Required identity and evidence model

Attribution must be represented as a versioned decision with:
- merchant ID;
- privacy-preserving customer identity/reference;
- referrer/partner ID;
- referral token/click evidence;
- first qualifying referral timestamp and window expiry;
- applicable policy version;
- evidence provenance and confidence/validity;
- conflict, consent and exception status.

The system must not rely solely on a client-supplied customer or referrer identifier. Identity resolution must use an authenticated merchant/customer integration or another explicitly approved mechanism.

### 5.3 Open policy details

The following must be resolved before activation of attribution in a production financial workflow:
- exact event that starts the 12-month clock (for example, first valid referral, merchant-recognized visit, or first qualifying purchase);
- exact definition and stability of customer identity across devices, accounts and guest checkout;
- consent, notice, retention, deletion and privacy obligations by jurisdiction;
- treatment of direct purchases during the active window;
- conflicting referral links, multiple referrers, cookie loss and cross-device ambiguity;
- fraud, self-referral and merchant/employee referral exceptions;
- handling of a customer identity merge or correction.

Until these details are approved, the 12-month duration is a confirmed commercial rule but production attribution activation remains gated on a deterministic, privacy-compliant implementation policy.

## 6. Settlement cadence — recurring 24-hour cycle

Settlement processing is organized into a recurring cycle every 24 hours.

This means the settlement scheduler/operating process runs at 24-hour intervals and selects eligible, validated and approved amounts according to the applicable settlement policy. It is **not** a rule that every individual payable must be paid within 24 hours of its creation, recognition, or eligibility timestamp.

The following are explicitly NOT introduced by this rule:
- automatic merchant suspension after 24 hours;
- automatic sales pause or admission stop;
- late fee, penalty or punitive interest;
- debt ceiling or outstanding-balance cap;
- maximum number of unsettled sales/items;
- automatic cancellation or deletion of a recognized payable.

There is no five-item cap in R0.5. There is no counter that pauses sales when five items remain unsettled. The five-item limit and every related state, threshold, diagram, risk, acceptance criterion and operational stop behavior are excluded.

The recurring 24-hour cycle does not bypass the R0.4 controls. Only eligible, validated and approved settlement instructions may enter a cycle. Refunds, disputes, reversals, reconciliation, authorization, idempotency, ledger integrity, provider evidence and UNKNOWN_OUTCOME handling remain mandatory. A cycle does not establish that an external transfer succeeded; settlement finality still requires authoritative provider evidence.

The exact cycle anchor, timezone, scheduler ownership, holiday/calendar handling and cutoff semantics remain OPEN. These values must be decided before operational scheduling is implemented. No particular local time or timezone is assumed here.

## 7. Customer referral reward

### 7.1 Eligibility

A customer who only makes a purchase does not receive a general purchase reward or automatic discount under this model.

A customer who invites another person may earn a referral reward only when the invited person completes a real, qualifying and verified purchase through the eligible referral relationship.

The reward is a purchase credit, not a cash payment. It becomes available only after the qualifying purchase is confirmed and the applicable cancellation/return/dispute conditions have been satisfied.

### 7.2 Funding and accounting boundary

The customer referral credit is funded from INFINYX's own platform commission share. It must not reduce or be charged against the merchant's contractual commission entitlement.

The reward must be recorded as a separate, traceable platform-funded obligation/credit with eligibility evidence, source sale, referrer, amount/currency, status, expiry and idempotency identity. It must not be represented as cash payable to the customer.

### 7.3 Open parameters

Reward amount or percentage, per-customer limits, campaign limits, eligible categories/merchants, expiry, stacking, abuse prevention, redemption rules and accounting/tax treatment remain OPEN. No example value is approved by this document.

## 8. Merchant referral incentive

A participating merchant may refer a new merchant to INFINYX. When the referred merchant is verified as genuinely new, becomes active and records qualifying verified sales, the referring merchant may receive a reduction in its own commission rate.

This incentive:
- is a contractual rate adjustment, not a cash payment;
- applies only to the referring merchant's eligible future sales after the approved effective date;
- does not rewrite the rate or commission calculation for historical sales;
- is separate from the flat-rate rule and is not a progressive or volume-based tier;
- requires verified referral provenance and approval before activation.

The amount of reduction, qualification threshold, maximum reduction, duration, stacking rules, effective-date mechanics and clawback/correction treatment remain OPEN. Illustrative percentages mentioned in discussion are examples only and are not approved terms.

## 9. Confidentiality and customer-facing presentation

Merchant commission rates, merchant-specific profit/margin and confidential commercial contract terms MUST NOT be shown to customers or exposed in public storefront/API responses.

A merchant may access its own contractual rate and relevant commission statements through authenticated, merchant-scoped access. Platform administrators may access such data only under authorized, audited roles.

Customer-facing referral communication may describe an eligible purchase credit or referral benefit. It MUST NOT tell the customer that they are sharing in the merchant's commission or expose the merchant's commission percentage.

Data access must follow least privilege and tenant/merchant isolation. Logs, analytics, exports and AI prompts must not accidentally disclose confidential commission terms to another merchant or customer.

## 10. Human + AI operating model

INFINYX uses a Human + AI Growth Network. AI capabilities may assist with:
- product discovery and recommendations;
- draft product descriptions and marketing content;
- campaign ideas and planning;
- performance analysis and decision support.

In first release, AI is an assistant and recommendation system. It is not an autonomous financial operator and cannot:
- approve or change merchant commission contracts;
- decide disputed attribution or financial eligibility without the defined human/policy process;
- create, approve or post ledger entries;
- issue customer credits or merchant rate reductions without authorized domain commands and human approval;
- initiate provider transfers, refunds or other financial execution;
- bypass access control, approval, audit or tenant boundaries.

All AI-generated recommendations that may affect commercial or financial outcomes require review and approval by an authorized human before becoming an effective policy or command. Existing R0.4 Agent Gateway and financial-execution restrictions remain in force.

## 11. Domain ownership and integration contracts

The commercial model maps to the R0.4 modular-monolith boundaries:
- Merchant and MerchantContract own merchant identity, terms and versioned contractual commission settings.
- Catalog/Storefront owns merchant-provided product presentation and publication state.
- Referral/Attribution owns referral evidence and merchant-specific 12-month attribution decisions.
- Order Management owns normalized order lifecycle and verified sale evidence.
- Commission Rules owns immutable, effective-dated flat contractual rules and authorized rate adjustments.
- Commission Calculation owns deterministic assessments and snapshots.
- Customer Referral Reward owns eligibility and platform-funded purchase-credit lifecycle.
- Merchant Referral Incentive owns referred-merchant qualification and future contractual rate adjustments.
- Merchant Receivables & Billing owns merchant invoices, receivable recognition, receipt allocation, credit notes and merchant billing lifecycle. It is separate from Partner Payables & Settlement.
- Partner Payables owns partner obligations, adjustments and payable lifecycle; Partner Settlement owns settlement-cycle selection, provider-instruction coordination and evidence-based settlement finality. Merchant receivables MUST NOT be netted against Partner payables except under a separately approved, explicit accounting policy that preserves both obligation records.
- Ledger owns immutable financial records and approved postings; neither receivables nor payables may mutate Ledger directly.
- Governance/Audit owns approval evidence and durable accountability.

No module may write directly into another module's persistence. Cross-domain behavior uses explicit versioned commands/events and idempotent handlers. Core integration remains behind approved versioned contracts; this document does not authorize direct Core database or internal-module access.

## 12. First-release exclusions and prohibited interpretations

The following are explicitly outside R0.5 first-release scope:
1. Progressive, tiered, marginal, retroactive or volume-band commission.
2. Five-unsettled-items cap, five-item counter, sales pause or admission stop.
3. Automatic suspension, penalty or fee solely because a 24-hour settlement cycle elapsed.
4. General purchase rewards for customers who do not invite another customer.
5. Cash referral reward paid to a customer; customer reward is purchase credit only.
6. Merchant referral cash bonus; the approved concept is a future commission-rate reduction.
7. Customer visibility into merchant commission rates or confidential merchant margins.
8. Autonomous AI approval or financial execution.
9. Treating a referral click, order submission, provider request acceptance or settlement batch creation as proof of a completed sale/payment.
10. Treating the 24-hour cadence as a floating 24-hour payment SLA for each payable.

Any future inclusion requires a separately recorded Founder decision and a versioned architecture change.

## 13. Founder-confirmed decisions and OPEN register

| ID | Decision / parameter | R0.5 status |
|---|---|---|
| FD-C01 | INFINYX is a commission marketing/sales platform, not the direct product seller | CONFIRMED |
| FD-C02 | Initial categories: clothing, accessories, beauty, home products/appliances | CONFIRMED |
| FD-C03 | Merchant storefront within INFINYX; merchant product/catalog presentation and outbound purchase path | CONFIRMED |
| FD-C04 | No fixed merchant subscription/entry fee in first release | CONFIRMED |
| FD-C05 | Platform revenue from commission on qualifying actual sales | CONFIRMED |
| FD-C06 | Merchant-specific configurable contractual flat rate | CONFIRMED |
| FD-C07 | Progressive/tiered commission is excluded | CONFIRMED — PROHIBITED IN R0.5 |
| FD-C08 | Same customer's repeat purchases from the same merchant remain attributed to the same referrer for 12 months | CONFIRMED; start event/identity mechanics OPEN |
| FD-C09 | Settlement process runs on a recurring 24-hour cycle | CONFIRMED; cycle anchor/timezone OPEN |
| FD-C10 | No five-item cap, debt cap, sales stop, automatic suspension or penalty implied by settlement cadence | CONFIRMED — EXCLUDED |
| FD-C11 | Customer purchase alone earns no general reward | CONFIRMED |
| FD-C12 | Customer invitation reward requires invited person's verified qualifying purchase | CONFIRMED |
| FD-C13 | Customer referral reward is purchase credit, not cash | CONFIRMED |
| FD-C14 | Customer referral credit is funded from INFINYX's commission share, not merchant share | CONFIRMED |
| FD-C15 | Merchant referral incentive is a reduction in referring merchant's future commission rate, not cash | CONFIRMED |
| FD-C16 | Merchant referral incentive applies only after referred merchant is verified, active and has qualifying sales | CONFIRMED |
| FD-C17 | Merchant commission and margin are confidential from customers; merchant sees own rate | CONFIRMED |
| FD-C18 | AI is an assistant/recommender in first release, not autonomous financial actor | CONFIRMED |
| OPEN-01 | Commissionable basis: tax, shipping, discounts, coupons, fees and exclusions | OPEN |
| OPEN-02 | Attribution clock start event, customer identity resolution and direct-purchase treatment | OPEN |
| OPEN-03 | Privacy, consent, retention, deletion and jurisdiction requirements | OPEN |
| OPEN-04 | Customer credit amount, caps, expiry, eligibility, stacking and redemption | OPEN |
| OPEN-05 | Merchant referral reduction amount, duration, maximum and stacking | OPEN |
| OPEN-06 | Settlement cycle anchor, timezone, cutoff and holiday/calendar handling | OPEN |
| OPEN-07 | Currency, FX, precision, rounding and accounting/tax treatment | OPEN |
| OPEN-08 | Merchant event/API contract and qualifying-sale/maturity evidence | OPEN |
| OPEN-09 | Catalog freshness threshold and product availability policy | OPEN |

OPEN parameters must not be filled with invented defaults. They block only the dependent feature or financial/operational gate; unrelated documentation and Core work may proceed when its contracts are sufficiently defined.

## 14. Required implementation and verification evidence

No implementation or tests are claimed. Before a production financial workflow is enabled, evidence must include at minimum:

### Commercial and rule correctness
- Contract-version and effective-date tests for merchant flat rates.
- Tests proving no tier, marginal, progressive or retroactive-tier calculation path exists.
- Historical assessment replay against immutable rule snapshots.
- Tests proving confidential rates are absent from customer/public responses.

### Attribution and referral
- 12-month window boundary tests once the start event is approved.
- Same-merchant repeat-purchase attribution tests.
- Cross-merchant isolation tests.
- Conflicting referral, duplicate event, identity merge and direct-purchase tests.
- Consent/privacy and retention tests for approved jurisdictions.
- Customer reward eligibility, return/cancellation reversal and platform-share funding tests.
- Merchant referral qualification and future-effective-rate tests.

### Settlement and ledger
- Scheduler/cycle tests proving recurring 24-hour cadence after the anchor is approved.
- Tests proving no floating per-payable 24-hour deadline is inferred.
- Tests proving no five-item cap, debt cap, sales pause, automatic suspension or penalty is triggered by cycle timing.
- Ledger balancing, immutable posting, idempotency, reversal, concurrency and reconciliation tests under R0.4.
- UNKNOWN_OUTCOME and authoritative provider-evidence recovery tests.
- No provider execution unless separately authorized.

### Security and AI
- Merchant/tenant isolation negative tests across storefront, orders, attribution, commissions, rewards, reports and audit.
- Role/approval separation tests for contract changes and financial commands.
- Tests proving AI cannot approve, post, pay, refund or bypass authorization.
- Audit completeness for every material state transition and policy change.

Acceptance requires actual test results, commit SHA, exact branch/path, CI evidence where applicable, and independent review. A documented test plan is not a passing test.

## 15. Change control, authorization and final status

This document records Founder-confirmed first-release commercial decisions and OPEN parameters. It does not authorize implementation, production configuration, merchant onboarding, financial posting, customer-credit issuance, provider connection, external transfers, Agent activation, merge, release or deployment.

- Technical baseline R0.4: remains frozen; this document does not reopen it.
- Commercial/domain baseline R0.5: documented in this revision; OPEN parameters remain gated.
- Implementation: NOT AUTHORIZED / NOT PERFORMED.
- Tests: NOT RUN.
- Provider connection / financial execution: NOT AUTHORIZED.
- Agent financial execution: NOT AUTHORIZED.
- Merge to main: NOT AUTHORIZED.
- Release / deployment: NOT AUTHORIZED.
- Main: MUST REMAIN UNCHANGED.

Any amendment to a CONFIRMED Founder decision requires explicit Founder direction. OPEN values require an explicit decision before activation. A proposed change must identify affected domains, contracts, historical-data implications, tests and migration/recovery strategy.

End of R0.5.
