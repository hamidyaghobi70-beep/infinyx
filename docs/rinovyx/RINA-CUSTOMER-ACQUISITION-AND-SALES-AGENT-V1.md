# RINA — Customer Acquisition & Sales Agent

> **RINOVYX V1 scope status (2026-12-23): ACTIVE DEVELOPMENT.** The founder has explicitly prioritized Rina's intelligent customer hunter for the current internal delivery. Both discovery tracks, qualification, seller review and explicit CRM promotion are in scope. Until an approved source provider and credentials are configured, the system must remain honest and fail closed: no live search is claimed, and no synthetic prospects are generated. Scheduled ingestion, external source access and per-lead outcome attribution remain gated by approved connectors and evidence.

## Product objective

Rina is the evidence-led customer-acquisition agent for each seller. Its north-star outcome is qualified buyer conversations and attributable paid orders, not generated copy or message volume. No implementation can guarantee a sale; Rina must measure each stage and report uncertainty honestly.

## Required operating loop

1. Understand the seller: business model, four RM10 categories, catalog, availability, fulfilment capability, service area, constraints and verified claims.
2. Identify demand through approved public sources and seller-authorized channels.
3. Qualify: match intent to category and fulfilment ability; score freshness, fit and evidence; deduplicate; retain source URL and observation time.
4. Recommend: rank opportunities, explain relevance and uncertainty, and propose the least intrusive next action.
5. Prepare conversion assets: product-specific answer, channel-specific content, landing/storefront link and seller-reviewed reply draft using verified catalog facts.
6. Convert with consent. RM10 V1 does not send automatic messages or publish social content.
7. Measure: distinguish discovered lead, seller-reviewed lead, contacted lead, reply, qualified conversation, order, seller-reported payment, independently verified payment, refund and commission. Never infer a sale from views or clicks.
8. Learn only from reliable, tenant-scoped outcome evidence.

## Source connector contract

Every platform adapter must declare source, enabled/authorized state, an explicit server-side commercial-use approval reference and expiry, supported discovery modes, bounded result count, rate limits, freshness, pagination and deletion behavior. The coordinator must refuse connectors without current approval and must not invoke unsupported discovery modes. Results must be normalized to the lead-signal schema and include a public permalink and observation timestamp. Tenant identity and credentials are injected server-side and never accepted from model arguments.

## Official Meta Instagram connector boundary

The detailed Meta Graph API boundary and prerequisites are recorded in `docs/rinovyx/RINA-META-GRAPH-API-CONNECTOR-BOUNDARY.md`. The official Graph API is not a general Instagram keyword/profile search engine: Business Discovery needs a known professional-account username, while hashtag search only returns public hashtagged media. Broad discovery therefore needs another approved commercial source or seller-provided seeds. A Meta token alone is not sufficient to activate the full two-track hunter.

## Platform coverage policy

- Instagram/Facebook: approved Meta Graph API capabilities and permissions only. No unrestricted public keyword search or personal-account crawling.
- TikTok: approved commercial API permissions only; research-only access is not a commercial lead-generation shortcut.
- LinkedIn: approved partner/API capabilities only; no member-profile scraping.
- Telegram: only channels/groups where the bot or authorized integration is permitted; no private-group crawling or member enumeration.
- Web: permitted public pages, published feeds and approved search providers with source attribution, terms review and bounded fetch limits.
- Seller referrals and inbound enquiries: prioritize as first-party, permissioned signals.

## Safety and quality gates

- No private messages, private groups, hidden profile fields, sensitive traits or unauthorized personal contact data.
- No bypassing login, CAPTCHA, rate limits, paywalls or platform controls; no proxy rotation.
- No automated outreach or publishing in RM10 V1.
- No invented stock, price, discount, guarantees, reviews, customer identity or buying intent.
- Explainable lead scores; source, timestamp and reasons accompany every candidate.
- Tenant isolation, retention limits, expiry and append-only review audit events.
- AI/provider costs are bounded by quota reservation, usage settlement, source limits and budget policy.

## Implemented in the current branch

- Multi-turn Persian conversation runtime with bounded history, model turns, tool calls, timeout and response size.
- Tenant/user-scoped PostgreSQL conversation persistence (migration 101).
- Tenant-bound profile and catalog reads; strict model tool allowlist.
- Evidence-based marketing plan and product-specific channel draft tools. Draft only; no external publication.
- Explainable lead qualification with runtime schema checks, canonical URL deduplication, a 30-day evidence-age ceiling, freshness and fulfilment scoring.
- Provider-neutral multi-source discovery coordinator with explicit commercial-use approval metadata, approval expiry, per-adapter supported modes/result caps, timeout, source identity checks and partial-source reporting.
- Durable PostgreSQL lead review queue (migration 102), tenant/user RLS, 30-day expiry, deduplication, review-state transitions and append-only review events.
- Seller API: `GET /marketing/agent/leads` and `POST /marketing/agent/leads/:leadId/review`. Explicit seller approval atomically creates a tenant-scoped CRM lead and append-only review event; it does not authorize outreach, publish content or contact anyone.
- Seller-facing lead queue routes are now mounted in the marketing-agent router with authenticated-principal checks, tenant membership/RLS enforcement through the durable queue, bounded list limits, UUID validation and explicit approve/reject decisions.
- The seller panel now includes a Rina prospect review section with a manual refresh action, source/evidence URL, score/reasons and approve/reject actions. The manual refresh reads the existing queue; it does not trigger live discovery while no provider source is configured.
- Seller prospecting consent is now explicit and disabled by default (migration 162). The seller panel can read and save the two discovery modes through tenant/user-scoped endpoints; changes require `marketing.manage` and are recorded in the security audit stream. Opt-in does not start a search or imply a provider is configured.
- Dual-track prospect orchestration is implemented in `src/core/rinovyx-rina-prospect-discovery.ts`: it runs `related_pages` and `buyer_intent` as separate bounded tracks, isolates connector failures, filters source identity and business-use permission, applies explainable scoring, and reports `no_sources` rather than claiming a search occurred.
- Worker-facing pipeline `src/core/rinovyx-rina-prospect-pipeline.ts` connects both tracks to the durable seller queue through an authenticated seller scope; it persists only candidates eligible for review, collapses the same source+canonical URL returned by both tracks to one queue write, and exposes no unauthenticated ingestion endpoint. The bounded lifecycle orchestration module `src/core/rinovyx-rina-prospect-worker.ts` now adds seller opt-in target ports, tenant/user scope validation, bounded concurrency/batches, seller failure isolation, retry backoff and graceful shutdown. Its activation contract is documented in `docs/rinovyx/RINA-PROSPECT-WORKER-V1.md`.
- Unit coverage for both tracks and API coverage for the seller review queue have been added.
- Campaign performance reporting already exists for registered campaigns and recorded orders, but it does not yet prove that a lead discovered by Rina caused a specific order.

## Remaining blockers before full agent readiness

1. **Live source adapters:** no approved live Instagram, Facebook, TikTok, LinkedIn, Telegram or web-search adapter is connected. The dual-track coordinator is provider-neutral; an approved provider adapter and credentials are still required.
2. **Production worker wiring:** the worker orchestration module exists but is not registered in the server. Seller opt-in storage and UI/API now exist, but a dedicated non-owner PostgreSQL worker identity, worker-only enabled-seller target query, worker-safe tenant/RLS queue adapter, server-side connector registry and durable provider rate-limit/usage ledger must be implemented before activation. The existing queue adapter requires an authenticated user principal; fabricating one for a background worker is prohibited. No live prospect search has been performed.
3. **Seller evidence model:** fulfilment/service-area and offer evidence need a complete, verified source before Rina can rank every lead with seller-specific confidence.
4. **Outcome attribution:** link a reviewed lead to seller-approved contact, reply, order, direct seller payment attestation, refunds and net commission. Existing campaign analytics is not equivalent to per-lead conversion attribution.
5. **Lifecycle operations:** scheduled expiry/deletion, source withdrawal handling, adapter health, rate-limit telemetry and operational alerts.
6. **Verification:** apply migration 102 in the target test environment; run unit, PostgreSQL RLS/integration, complete CI and authenticated browser E2E; test actual model tool calls through the application. The new worker module has isolated unit coverage but is not yet a production runtime capability.
7. **Provider budget:** configure accurate model pricing and bounded daily/monthly budgets in the durable AI usage policy before enabling conversations.

## Release rule

Rina is not a live autonomous prospecting agent until at least one approved source adapter is connected, ingestion is scheduled, leads persist with evidence and seller review, per-lead paid-order outcomes can be measured, and the full security/CI/E2E gates pass. RM10 V1 still forbids automated cold messages, social publishing and paid promotion.

## CRM promotion on explicit approval

- A seller pressing **«تأیید و ثبت در CRM»** explicitly authorizes creating a CRM lead.
- CRM creation and the append-only review event commit atomically in the tenant scope.
- Only public source URL and qualification evidence are stored; no private contact details are inferred.
- Only pending leads can be approved, preventing duplicate CRM creation on retries.
- Approval requires `customer.create`; rejection requires `marketing.manage`. No outreach is sent.
