> **FUTURE-RELEASE DESIGN — NOT AN ACTIVE V1 ACCESS POLICY (2026-12-20).** V1 does not require paid subscriptions or paid entitlements. All approved V1 assistants and seller-panel basics remain within the free V1 scope, subject to authentication, role, tenant, privacy and safety permissions. This matrix is a historical architecture proposal for a possible future subscription system; it must not be used to deny or gate V1 features by paid plan.

# RINOVYX — Route-to-Feature Entitlement Matrix

**Document ID:** RINOVYX-ROUTE-FEATURE-ENTITLEMENT-MATRIX-001  
**Revision:** R0.3.0  
**Status:** FUTURE-RELEASE DESIGN — NOT PART OF V1 — NOT APPROVED FOR PUBLICATION OR ACTIVATION  
**Parent:** RINOVYX-HYBRID-REVENUE-ARCH-001 R0.1.0  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Evidence baseline:** PR #177 head `3fd97adf45833a66cd4d04c3548276d29749da97`  
**Release:** HOLD

## 1. Purpose and boundary

This matrix maps the authenticated RINOVYX API composition to product capability groups and proposes stable feature-key boundaries for later entitlement enforcement. It is a source-grounded architecture inventory, not a declaration that all routes are complete, available to customers, or assigned to a paid tier.

The current Founder-approved catalog version `2026-12-10.2` sets six plan identities, monthly prices and active-product capacity bands. This matrix does not set feature-to-plan assignments, billing-period discounts, customer/lead or team quotas, storage limits, AI allowances, trial/grace behavior, tax treatment or commission concessions.

## 2. Evidence and classification

The authenticated API composition mounts tenant, workspace, dashboard, store, customer, follow-up, order, marketing, marketing-agent, analytics-agent, sales-assistant, the current commission-policy acceptance router, and platform-finance router. Seller-paid commission assessment, receivables, statements, settlement, suspension, dispute and adjustment routers are retired and are not mounted. It does not mount a subscription router.

**Controlling RINOVYX V1 finance boundary (2026-12-23):** buyer pays a 7% platform deposit; after actual receipt is verified, the full 7% is RINOVYX revenue. Seller independently receives the remaining 93% from the buyer. RINOVYX does not collect seller remittances or manage seller shipping/fulfilment costs. Platform finance is limited to buyer-deposit verification and governed platform-share refunds/reversals. Historical seller-remittance schema/migrations are retained only as immutable upgrade history and are not an active product model.

The current plan catalog and entitlement evaluator are source-level foundations only. The evaluator is not observed in the authenticated route composition. Accordingly, every feature key below is a proposed mapping identifier, not an active runtime gate.

Classifications:
- **TENANT CORE:** baseline store workflow; proposed availability across plans subject to product approval.
- **PLAN CANDIDATE:** potential tier differentiation; assignment deliberately undecided.
- **COMMISSION DOMAIN:** separately governed commission capability; never inferred from subscription tier.
- **PLATFORM INTERNAL:** platform staff/finance operation; never a store plan entitlement.
- **NOT A CUSTOMER ENTITLEMENT:** infrastructure or identity operation.
- **RELEASE HOLD:** present in composition but requires separate product, legal, operational, or security acceptance before exposure.

## 3. Route-group mapping

| Mounted router / source | Capability group | Proposed stable feature key | Classification | Entitlement decision |
|---|---|---|---|---|
| `tenant-router.ts` | Tenant profile and tenant-scoped administration | `store.workspace.core` | TENANT CORE / NOT A CUSTOMER ENTITLEMENT for identity bootstrap | Do not gate membership/security primitives by paid tier; define limited account recovery separately |
| `rinovyx-workspace-router.ts` | User's active workspace directory | `identity.workspace.access` | NOT A CUSTOMER ENTITLEMENT | Identity boundary, not a paid feature |
| `rinovyx-dashboard-router.ts` | Operational dashboard and summary | `analytics.dashboard.basic` | TENANT CORE | Proposed baseline; exact data scope depends on underlying capabilities |
| `rinovyx-store-router.ts` | Store profile and product catalogue | `store.profile.manage`, `catalog.products.manage` | TENANT CORE | Proposed baseline |
| `rinovyx-customer-router.ts` | Leads and customer records | `crm.contacts.manage` | TENANT CORE | Proposed baseline |
| `rinovyx-follow-up-router.ts` | Internal follow-up reminders | `crm.followups.manage` | TENANT CORE | Proposed baseline |
| `rinovyx-order-router.ts` | Manual order recording and lifecycle | `sales.orders.manual` | TENANT CORE | Proposed baseline; does not imply payment processing |
| `rinovyx-marketing-router.ts` | Seller-managed campaigns and source tracking | `marketing.campaigns.manage` | PLAN CANDIDATE | Packaging and external-channel boundaries require approval |
| `rinovyx-marketing-agent-router.ts` | Marketing-agent assistance | `ai.marketing.assist` | PLAN CANDIDATE / RELEASE HOLD | Provider execution, unit cost, human approval and quotas unresolved |
| `rinovyx-analytics-agent-router.ts` | AI-assisted analytics | `ai.analytics.assist` | PLAN CANDIDATE / RELEASE HOLD | Data scope, provider cost and output safety unresolved |
| `rinovyx-sales-assistant-router.ts` | Sales-assistant / reply suggestions | `ai.sales.reply_suggest` | PLAN CANDIDATE / RELEASE HOLD | Draft-only and seller approval boundary must remain explicit |
| `rinovyx-commission-router.ts` | Read and accept the current 7% buyer-paid platform policy | `platform.commission-policy.accept` | PLATFORM / SELLER CONTRACT | Policy acceptance only; no seller receivable or remittance workflow |
| `platform-finance-router.ts` mounted under `/platform` | Verify buyer deposit declarations and review platform-share refunds | No tenant plan key | PLATFORM INTERNAL | Staff permission, MFA, audit and platform finance controls only |
| `platform-finance-router.ts` mounted under `/platform` | Platform finance operations | No tenant plan key | PLATFORM INTERNAL | Staff permission, MFA and platform finance controls only |

## 4. Product capability interpretation

### 4.1 Baseline seller workflow candidates

The existing MVP roadmap names store profile, products, leads/customers, draft-only AI reply suggestions, internal follow-ups, manual order recording and basic reporting as P0 workflow capabilities. The first six non-AI capabilities are mapped above as baseline candidates. This does not override implementation readiness, suspension policy, security controls, or release gates.

### 4.2 Tier-differentiation candidates

The existing plan packaging draft identifies CSV import/export, scoped team invitations, activity timeline, improved search/filtering/saved views, advanced reporting and higher AI allowances as possible differentiators. Their exact route/API presence and implementation readiness must be audited separately before they can be represented as purchasable entitlements. Do not create feature keys or advertise these as implemented solely because they appear in a proposed package.

### 4.3 AI and provider-dependent capabilities

AI feature access must be split from AI usage capacity. A future entitlement model may distinguish:
- whether a capability is available;
- the number/type of billable usage units;
- the permitted model/provider class;
- whether outputs are draft-only or can trigger an action;
- human approval requirements;
- rate and abuse controls.

No provider call, automated customer message, ad publication, or autonomous action is authorized by this matrix.

### 4.4 Platform commission policy

The active V1 policy is a flat 7% buyer-paid platform deposit. Once actual receipt is verified, the full amount is recognized as RINOVYX revenue. The seller receives the remaining 93% directly from the buyer and is solely responsible for seller-side commercial arrangements. There is no seller commission receivable, seller payment-submission, daily settlement, commission debt, suspension, dispute or adjustment workflow in the active V1 product. A valid refund of the platform share is handled as a separately authorized and audited revenue reversal.

## 5. Enforcement contract required before implementation

For each protected operation, the implementation design must identify:
1. Exact route and domain command, including nested mutation paths.
2. Stable feature key and whether the operation is feature access or usage metering.
3. Tenant identity source and membership permission.
4. Authoritative subscription and immutable entitlement-set version lookup.
5. Fail-closed behavior when subscription or entitlement data is absent, stale, expired or inconsistent.
6. Mutation-boundary check; UI visibility is not authorization.
7. Cache lifetime and invalidation after renewal, cancellation, suspension, refund or plan change.
8. Audit event, denial response and support/recovery behavior.
9. Tests for cross-tenant access, stale snapshots, concurrent lifecycle transitions and missing feature keys.

A feature gate must not replace the existing authorization permission check. Both controls are required where a paid feature is involved.

## 6. Explicit exclusions

The following are not included as store plan entitlements:
- authentication, membership validation, tenant isolation, security audit, account recovery and minimum financial-record access;
- platform finance operations, staff administration, catalog publication and privileged reconciliation;
- seller-paid commission assessment, receivables, remittances, daily settlements, commission-debt suspension, seller commission disputes and seller commission adjustments (retired from active V1);
- payment custody, wallet/stored value, provider checkout or payouts;
- autonomous Instagram messaging, scraping or unreviewed external actions;
- features that are not implemented and release-verified.

## 7. Open product decisions before publication

The current catalog version `2026-12-10.2` is approved for monthly price and active-product design only. Before publication:
- Approve feature-to-plan assignments separately; the current catalog does not assign routes or capabilities to tiers.
- Set customer/lead, team-seat, storage, export and history quotas from measured usage and infrastructure cost.
- Approve any billing-period discount separately; no quarterly/semiannual/annual discount is currently effective.
- Keep the current V0.1 offer catalog trial-free.
- Define AI credit/usage allowance only after durable tenant usage/spend accounting and provider cost validation; no free AI credits are included.
- Complete exact endpoint-to-feature mapping, register feature keys and implement trusted server-side entitlement checks.
- Complete legal/accounting review and all implementation/security/release gates before customer-facing availability.

## 8. Acceptance state

| Gate | State |
|---|---|
| Authenticated router inventory | SOURCE INSPECTED |
| Route-group capability mapping | PROPOSED |
| Exact endpoint-to-feature mapping | PARTIAL; per-router endpoint inventory still required |
| Feature keys registered in entitlement catalog | NOT VERIFIED |
| Subscription snapshot loader | NOT FOUND IN BOUNDED REVIEW |
| Runtime entitlement checks | NOT OBSERVED IN AUTHENTICATED ROUTERS |
| Tier assignments | PENDING FOUNDER DECISION |
| Active-product capacity bands | FOUNDER APPROVED — DESIGN BASELINE |
| Other numeric quotas | NOT SET |
| Monthly catalog prices | FOUNDER APPROVED — DESIGN BASELINE |
| Multi-period discounts / free trial | NOT APPROVED / NOT INCLUDED |
| Production readiness | HOLD |

## 9. Non-authorization

This document does not authorize source-code changes, route guards, feature-key registration, entitlement publication, schema or migration changes, database roles/grants/RLS changes, provider connections, payment collection, commission changes, workers, deployment, release, or customer onboarding.

**Disposition:** ROUTE-GROUP MAPPING COMPLETE AT ARCHITECTURE LEVEL; EXACT ENDPOINT MAPPING AND COMMERCIAL TIER ASSIGNMENT REMAIN OPEN. The next Founder decision package is the four-plan feature allocation followed by pricing, quotas and billing terms.


## 10. Current catalog alignment — R0.3.0

**Catalog version:** `2026-12-10.2`

| Plan | Active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | Free |
| Base | 4–30 | 448,500 toman |
| Professional | 31–100 | 1,048,500 toman |
| Commercial | 101–300 | 2,235,000 toman |
| Enterprise | 301–1,000 | Custom quote |
| Special | Above 1,000 | Custom quote |

The monthly price and active-product capacity bands are approved for design baseline only. There is no free trial and no approved quarterly/semiannual/annual discount. Other quotas and feature-to-plan assignments remain unapproved. Paid offers remain non-purchasable until billing, entitlements, legal review and separate activation approval are complete.

### 10.1 Corrected decision register

| Item | State |
|---|---|
| Six plan identities and catalog version | FOUNDER APPROVED — DESIGN ONLY |
| Monthly price anchors | FOUNDER APPROVED — DESIGN ONLY |
| Active-product capacity bands | FOUNDER APPROVED — DESIGN ONLY |
| Billing-period discount schedule | NOT APPROVED |
| Free trial in current V0.1 catalog | NOT INCLUDED |
| Other numeric quotas (customers, seats, storage, exports) | NOT SET |
| AI credits/provider allowances | NO FREE CREDITS; PAID ALLOWANCES NOT APPROVED |
| Feature-to-plan assignment | PENDING FOUNDER DECISION |
| Exact endpoint-to-feature mapping | PARTIAL |
| Feature keys registered in runtime catalog | NOT VERIFIED |
| Subscription snapshot loader | NOT FOUND IN BOUNDED REVIEW |
| Runtime entitlement checks in authenticated routes | NOT OBSERVED |
| Plan publication / purchasability | NOT AUTHORIZED |
| Production readiness | HOLD |

This decision does not assign every route to a paid tier and does not make any route commercially available. The route-to-feature mapping remains a security/product inventory; exact endpoint mapping, feature-key registration and runtime enforcement remain unverified or incomplete.

**Authorization boundary:** no source-code changes, route guards, feature-key registration, migrations, database permission changes, provider connections, payment collection, deployment, release or customer onboarding are authorized.

## Evidence and commercial-baseline reconciliation (R0.2.1)

This addendum supersedes earlier plan-price, capacity and discount statements in this document. The current six-tier catalog version `2026-12-10.2` approves monthly prices and active-product capacity bands for design use only. No free trial or multi-period discount is included. Other numeric quotas and feature-to-plan assignments remain unapproved. Publication, purchasability, checkout, payment collection and production activation remain unauthorized.
- Plan entitlement and route registration do not prove that a feature is implemented or release-ready. The current authenticated router evidence must be interpreted separately from subscription lifecycle and financial design.
- The authenticated route composition inspected at base evidence commit fca126429bbd0cd526769e753a2cf600c10478fc did not include a Subscription Router. This is an evidence snapshot, not a claim about later commits; any later implementation requires fresh read-only verification.

Parent architecture references should be read with RINOVYX-HYBRID-REVENUE-ARCH-001 and FIN-001 through FIN-010. These architecture documents are design-only and do not authorize code or database changes.
