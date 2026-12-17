# RINA — Customer Acquisition & Sales Agent V1

## Product objective
Rina is an evidence-led customer-acquisition agent for the seller. Its north-star outcome is qualified buyer conversations and attributable orders, not generated copy or message volume. No implementation can guarantee a sale; the system must measure each stage and report uncertainty honestly.

## Required operating loop
1. Understand the seller: business model, four RM10 categories, catalog, availability, fulfillment capability, service area, constraints and verified claims.
2. Identify demand: search only permissioned public sources and seller-authorized channels for explicit buying intent, product questions, recommendations and comparison requests.
3. Qualify: match intent to the seller category and actual ability to fulfill; score freshness, fit and evidence; deduplicate; retain source URL and observation time.
4. Recommend: rank opportunities, explain why each is relevant, show uncertainty and propose the least intrusive next action.
5. Prepare conversion assets: product-specific answer, channel-specific content, landing/storefront link and seller-reviewed reply draft, using only verified catalog facts.
6. Convert with consent: seller approves any external contact or publication. No unsolicited bulk messages, automated cold DMs or evasion of platform restrictions.
7. Measure: distinguish discovered lead, seller-reviewed lead, contacted lead, reply, qualified conversation, order, paid order, refund and net commission. Never infer a sale from views or clicks.
8. Learn: compare outcomes by product, channel, intent, campaign and seller; update recommendations only from reliable evidence.

## Source connector contract
Every platform adapter must declare its source, enabled/authorized state, supported discovery methods, business-use permission, rate limits, freshness, pagination and deletion behavior. All results must be normalized to the lead-signal schema and include a public permalink and observation timestamp. Tenant identity and credentials are injected server-side; never accepted from model arguments.

## Platform coverage policy
- Instagram/Facebook: use Meta-approved Graph API capabilities and app permissions. Hashtag discovery and Business Discovery are limited; no unrestricted keyword search or personal-account crawling.
- TikTok: use only approved APIs and permissions available to commercial applications; research-only endpoints are not a commercial lead-generation shortcut.
- LinkedIn: use approved partner/API capabilities; do not scrape member profiles or private data.
- Telegram: discover only in channels/groups where the bot or authorized integration is permitted; do not crawl private groups or enumerate members.
- Web: use permitted public pages, published feeds and search providers with source attribution, robots/terms review and bounded fetch limits.
- Seller referrals and inbound enquiries: prioritize these as first-party, permissioned signals.

## Safety and quality gates
- No collection of private messages, private groups, hidden profile fields, sensitive traits or personal contact data without a valid basis and permission.
- No bypassing login, CAPTCHAs, rate limits, paywalls or platform controls; no proxy rotation to evade restrictions.
- No automated outreach or publishing in RM10 V1. Seller approval is required for every external action.
- No invented stock, price, discount, guarantees, reviews, customer identity or buying intent.
- Lead scores are explainable; every candidate shows evidence, source, timestamp, reason and confidence.
- Deduplication and retention limits are required. Delete stale or withdrawn records according to source obligations.
- Keep seller data tenant-isolated; audit access and external actions.
- Control AI and provider costs with quotas, bounded searches, caching and source-specific rate limits.

## Implemented foundations in this branch
- Tenant-scoped store profile and catalog reads.
- Multi-turn conversation runtime and quota reservation/settlement.
- Evidence-based marketing plan and channel draft tools; draft only, no external publication.
- Explainable lead scoring and a permissioned multi-source discovery coordinator with timeout, source validation, deduplication and partial-source reporting.

## Remaining work before claiming full agent readiness
1. Implement and obtain approval for actual source adapters; the coordinator currently has no live social-platform connectors.
2. Add durable lead storage, tenant-scoped review queue, retention/deletion, evidence snapshots and audit trail.
3. Add seller capability/profile fields and a complete product/offer evidence model.
4. Add seller-approved response and outreach workflow, with consent, idempotency, rate limits and platform-specific messaging windows; remain disabled in V1 unless separately approved.
5. Add order/attribution events and analytics to measure qualified lead-to-paid-order conversion and refunds.
6. Add operational dashboards, failure alerts, source health, quotas and integration tests against official sandbox APIs.
7. Complete security review, migration review, CI and end-to-end tests before enabling the agent for pilot sellers.

## Release rule
Rina is not production-ready for autonomous prospect discovery until at least one approved live source adapter, persistent lead review workflow, evidence audit trail and end-to-end conversion measurement are implemented and tested. The V1 policy against auto-publishing, cold messaging and paid promotion remains in force.