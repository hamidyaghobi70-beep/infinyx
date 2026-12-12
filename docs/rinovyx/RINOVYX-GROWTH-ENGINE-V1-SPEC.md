# RINOVYX Growth Engine V1 — Implementation Contract

Status: implementation in progress; this document is not a release authorization.

## Product scope

The V1 acquisition system is multi-channel. No single channel is treated as the exclusive source of buyers.

1. Seller-owned social distribution: store and product links, share copy, authenticated SVG QR rendering and source attribution.
2. Smart Marketing Agent: campaign drafts and attributable campaign links; publishing remains explicitly seller-approved and requires provider authorization.
3. Platform discovery: public category, product and store discovery.
4. Search discovery: indexable public pages, canonical URLs, structured metadata and sitemap/robots controls.
5. Customer referrals: unique customer invitation links, anti-self-referral rules and reward eligibility only after verified completed, non-refunded orders.
6. Seller invitations: unique seller invitation links and attributable onboarding.
7. Partner and offline distribution: source-coded links and QR payloads.

## Attribution contract

- Preserve first-touch and most recent eligible non-direct touch separately.
- Direct navigation must not overwrite an existing non-direct attribution.
- Events are idempotent by immutable event ID.
- Store tenant, channel, referral code, referrer and event time; never store raw IP addresses or raw browser fingerprints as visitor identity.
- Visitor keys are pseudonymous and stored only as SHA-256 digests.
- A sale has one deterministic primary acquisition source; do not credit multiple referrers for the same conversion.
- Referral rewards are not earned by clicks, visits, registrations or unverified orders. Eligibility requires a different referrer and buyer, a completed order, authoritative payment verification, and no refund.
- Do not expose buyer contact details to sellers through growth analytics.

## Security and abuse controls

- HTTPS-only public links; validate origin, slug, UUIDs, channel values and referral codes.
- High-entropy random referral codes; no sequential IDs in public URLs.
- Tenant isolation enforced by authenticated tenant operations and PostgreSQL RLS.
- Public tracking endpoints must be rate-limited, bounded, idempotent and resistant to event replay. Analytics consent can be withdrawn from the storefront privacy settings.
- No reward ledger credit until a verified order/payment event is consumed transactionally.
- Do not trust client-supplied order status, payment state, tenant ID, referrer identity or reward amount.
- QR encodes the same canonical HTTPS URL as a share link; it must not contain buyer data or secrets.
- Social posting, ad spend, contact imports and outbound messages remain disabled unless separately authorized and provider-connected.

## Acceptance scenarios

- Seller creates store and product links and shares them across supported apps.
- Store and product QR codes resolve to the exact same canonical link and preserve source attribution.
- Customer referral links resolve to the invited store; seller invitation links resolve to the platform-hosted seller invitation page. Neither URL exposes internal user identifiers.
- Repeated clicks and repeated webhook deliveries are idempotent.
- Direct traffic does not overwrite existing non-direct attribution.
- Self-referral, duplicate reward, unverified payment, cancelled order and refunded order cannot create a reward.
- Public search pages reveal only published product/store fields.
- Cross-tenant reads and writes fail closed.
- The authenticated seller dashboard reports consented landing views and unique visitors by channel; visits are never represented as sales. Signup and order conversion counts remain unavailable until authoritative conversion events are integrated.
- Private sandbox fixtures never enter production analytics or financial ledgers.

## Delivery sequencing

Implement and test the common attribution contract first, then persistent tenant-scoped referral/link records and public click ingestion, then authenticated seller panel controls and SVG QR rendering, then end-to-end private sandbox scenarios. Production deployment, real advertising, payment execution and database migration remain separately gated by Founder approval.
