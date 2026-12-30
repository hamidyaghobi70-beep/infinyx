# RINOVYX — Instagram Business Growth OS Pivot

**Decision context:** Founder direction stated on 2026-12-31  
**Status:** Product-direction working baseline; not a release, deployment, or implementation-completion claim  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Starting point:** `main` at `a7c57aac4e9d6e1abbbd1503fb55cbfa7f9bcf31`

## 1. Product direction

RINOVYX is an Instagram-first business growth platform for businesses that use Instagram to market or sell products: home-based producers, small shops, independent sellers, and established brands.

RINOVYX is **not a marketplace**. Each business owns its Instagram account, customer relationships, products, offers, and commercial decisions. The business connects authorized data and channels to RINOVYX; RINOVYX provides a governed growth workspace and AI-assisted execution.

The product promise is to help a business decide and carry out its next best growth actions across:

- business understanding and product/service knowledge;
- growth strategy and planning;
- content ideation and creation;
- content calendar and campaign planning;
- public market, trend, and competitor intelligence;
- permissioned prospect and collaboration opportunity discovery;
- lead, conversation, and follow-up organization;
- sales and campaign measurement;
- learning from verified business outcomes.

The primary outcome is measurable business growth: qualified inquiries, orders, repeat purchases, and attributable revenue. Content volume, reach, and automation are supporting measures, not the final promise. No guaranteed sales lift may be claimed.

## 2. Product boundary: SaaS, not a marketplace

### In scope for this product direction

- A multi-tenant SaaS workspace purchased and used by each business.
- Instagram-first workflows, with a provider-neutral architecture for later approved channels.
- Business profile, product/service catalogue, brand voice, goals, and commercial constraints.
- AI-assisted strategy, content drafts, calendar, campaign planning, and performance review.
- A Smart Hunter that finds and ranks only public, permissioned business opportunities and collaboration signals.
- Lead/customer workflow and follow-up suggestions using data the business is authorized to provide.
- Measurement with clear provenance and explicit distinctions between reach, visits, inquiries, orders, and verified revenue.
- Subscription and usage-based monetization after unit economics are measured.

### Explicitly not part of this pivot

- A public multi-seller marketplace or shared product-discovery destination.
- RINOVYX-owned checkout, buyer deposits, seller commissions, seller payouts, or marketplace custody.
- Requiring businesses to move their sales away from Instagram or surrender account ownership.
- Unofficial Instagram scraping, password collection, browser automation against platform restrictions, bulk unsolicited DMs, or harvesting personal contact data.
- Autonomous ad spend, pricing changes, refunds, or other consequential actions without separate authorization and controls.
- Building every social-channel integration in the first release.

Existing marketplace code and historical records are not deleted by this document. They must be isolated, retired from the new customer journey, or reused only where the underlying domain capability genuinely fits the growth product.

## 3. Reuse inventory from the current main branch

The following are existing repository assets, not claims that the complete product is ready:

| Existing foundation | Fit for the new product | Reuse direction |
|---|---|---|
| Tenant identity, authenticated API, authorization, audit, PostgreSQL RLS | High | Keep as the SaaS tenant/security foundation. |
| Store/business profile and product catalogue | High | Reframe as business profile and product/service knowledge. |
| Marketing engine and five specialist responsibilities | Very high | Make this the central growth-planning and content engine. |
| Product evidence, claim validation, Persian content quality checks | High | Retain as trust and factuality controls; add language/market configuration. |
| Marketing analytics and experiment evaluation primitives | High | Connect to authorized Instagram insights and business outcome events. |
| Controlled learning evaluation | High | Retain offline evaluation and reviewed promotion; do not silently self-modify. |
| Lead/customer/follow-up and campaign domains | High | Reframe around Instagram-originated leads, customer journeys, and campaigns. |
| Growth links, QR codes, consented visits, channel attribution | Medium-high | Reuse for campaign links and acquisition attribution; extend carefully to inquiry/order outcomes. |
| Lead scoring and source-adapter discovery interfaces | Medium-high | Reuse the scoring/governance foundation; real source adapters are still missing. |
| Agent operation gateway, durable idempotency, quotas, usage ledger | High | Reuse for bounded, auditable AI operations and later SaaS entitlements. |
| Subscription and usage accounting foundations | Medium | Evaluate and adapt for customer subscriptions; marketplace financial semantics are not the same as SaaS billing. |
| Marketplace storefront, buyer checkout, commissions, delivery and dispute workflows | Low / out of scope | Do not extend for the new product. Preserve history; isolate or deprecate from the new customer experience. |
| Current public seller/marketplace UI | Low | Do not treat as the new Growth OS UI; redesign around a growth workspace. |

## 4. Verified gaps on main

The source review of `main` found these limitations:

1. **Instagram account connection:** no implemented official Meta/Instagram OAuth connection flow was found in the current main source tree. A historical Meta OAuth persistence draft exists on an unmerged branch, but it is not the main-branch implementation.
2. **Publishing and messaging:** the current Rina tool registry is narrow and draft-only. It exposes store profile, seller catalogue search/read, and marketing draft creation. It does not publish posts or send customer messages.
3. **Live AI provider:** the default agent runtime uses `DisabledModelPort`. The marketing language provider is opt-in and its current configuration accepts loopback/local HTTP only; it is not a production-ready remote inference integration. The Rina conversation provider is also opt-in and constrained by current runtime policy.
4. **Smart Hunter:** deterministic lead scoring and a permissioned source-adapter coordinator exist, but no production source adapters or wired live discovery workflow were found. The coordinator correctly returns `no_sources` when no adapters are supplied.
5. **Growth measurement:** the existing Growth Engine supports tagged links, QR and consented visit attribution. Its V1 contract explicitly says visits are not sales and order/payment conversion attribution is not enabled.
6. **Public SaaS onboarding:** the public marketing API has draft/operation endpoints behind explicit opt-in and is disabled by default. External dashboard, customer onboarding, public key-management UI, customer-facing quota administration, billing, and performance reporting remain incomplete.
7. **Content and planning:** text draft generation and strategy primitives exist; a full visual/video content studio, production-grade calendar scheduler, automatic publishing, and end-to-end feedback loop are not established by the current code.
8. **Product/UI mismatch:** the current README and public marketplace page still describe the old marketplace V1. The current product direction needs a new source-of-truth document and a new customer experience.

## 5. First sellable vertical slice (proposed)

Do not build all future capabilities at once. The first sellable release should deliver one complete Instagram growth workflow:

1. Business onboarding: business type, goals, audience hypothesis, brand voice, product/service catalogue, prices and approved claims.
2. Instagram connection readiness: use official Meta OAuth and approved permissions only after the app and business requirements are satisfied. Until then, support manual profile/product input and user-provided exports or insights where lawful.
3. Growth diagnosis: identify profile/content/catalogue gaps and explain evidence, assumptions, and confidence.
4. 30-day growth plan: goals, weekly themes, content ideas, campaign hypotheses, calls to action, and success metrics.
5. Content workspace: generate editable Reels scripts, captions, story sequences, product copy, and campaign variants grounded in business facts.
6. Content calendar: plan, approve, and track content manually before any automatic publishing capability is enabled.
7. Measurement: record content performance, campaign link visits, qualified inquiries, manually or officially imported orders, and attributable revenue with provenance.
8. Weekly review: show what worked, what did not, what remains uncertain, and the next recommended actions.

The first version should not promise autonomous prospecting or automatic sales. The Smart Hunter should initially be a governed research and opportunity-ranking feature with transparent sources and human review.

## 6. Product architecture principles

- One shared multi-tenant growth engine; do not build a separate engine per industry.
- Industry-specific vertical packs configure vocabulary, evidence requirements, templates, and metrics without changing tenant security boundaries.
- Provider-neutral model interface, with explicit approved providers, budgets, usage reservations, timeouts, and fallback.
- Instagram connection uses official authorization; never ask customers for Instagram passwords.
- Every external connector is separately permissioned, revocable, rate-limited, observable, and tested.
- Every AI recommendation distinguishes verified facts, user-provided claims, hypotheses, and missing evidence.
- Every external side effect requires a capability grant, idempotency, audit evidence, and a safe recovery path.
- Human approval remains required for sensitive, financial, legally consequential, or high-risk actions.
- Sales attribution must not confuse impressions, profile visits, clicks, inquiries, orders, and paid/verified revenue.

## 7. Immediate engineering sequence

### Phase 0 — Reconcile product truth

- Review and update the repository README and product source-of-truth documents so they no longer describe marketplace V1 as the active product direction.
- Create a capability map from current source files and tests to the new Growth OS scope.
- Explicitly mark marketplace-only domains as legacy/out of scope; do not delete them in this phase.
- Define the first customer workflow, entitlement model, and measurable acceptance criteria.

### Phase 1 — Reuse the existing core

- Reframe the business/store profile and catalogue as a business workspace.
- Reuse the marketing engine, five-module orchestrator, content validation, and tenant-scoped operation ledger.
- Add the missing growth-plan, content-calendar, and measurement contracts only where the current code does not already provide them.
- Build a first-party growth workspace UI, not a marketplace storefront.

### Phase 2 — Prove a paid workflow

- Test with a small cohort of real Instagram businesses.
- Measure activation, repeat weekly usage, content approval/use, qualified inquiries, orders, attributable revenue, AI cost, support time, and paid renewal.
- Do not expand to automatic publishing, outbound messaging, or more channels until value and permission gates are proven.

### Phase 3 — Official Instagram integration and controlled execution

- Complete Meta developer/business requirements and app review for the exact permissions required.
- Implement secure OAuth/token lifecycle and authorized insights ingestion.
- Add publishing or messaging only when the specific API capability, permission, policy, and release gates are verified.
- Add Smart Hunter source adapters one by one, with source provenance and business-use permission checks.

## 8. Release and repository safety

- This document does not authorize a merge, release, deployment, production migration, external provider activation, Meta app submission, or real-money operation.
- Do not merge PR #365 or PR #397 as a shortcut to this product pivot. They belong to the previous marketplace V1/integration and financial-repair path; PR #397 also records unresolved PostgreSQL accounting/refund reconciliation blockers.
- Keep this pivot isolated on its own branch until product and technical review are complete.
- Re-run CI, PostgreSQL integration, browser E2E, security and migration checks on the exact candidate commit before any merge decision.
