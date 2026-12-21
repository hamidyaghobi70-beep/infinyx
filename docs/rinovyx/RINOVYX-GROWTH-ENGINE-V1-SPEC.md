# RINOVYX Growth Engine V1 — Scope and Implementation Contract

Status: implemented on the feature branch; validation is ongoing. This document is not merge, release, migration or deployment authorization.

## V1 scope

V1 is a focused, multi-channel link and visit-attribution system. It supports these acquisition labels:

- Seller social distribution
- Smart Marketing Agent
- Platform discovery
- Search engine
- Customer referral
- Seller referral
- Partner
- Offline QR
- Direct visits (assigned by the server)

Platform-discovery and search-engine values are source labels for tagged links in this release. A public marketplace discovery directory, search-ranking system, sitemap and structured SEO rollout are not part of this V1 scope.

## Included capabilities

1. Tenant-authorized APIs to create, list and disable store, product, campaign, customer-invite and seller-invite links.
2. Seller dashboard controls to create links, copy/share them, view active links and disable links.
3. Store/product/customer-invite links resolve to the seller's published storefront. Seller-invite links resolve to a platform-hosted invitation page with a sign-in/start-store action.
4. QR codes are generated as self-contained SVGs by the authenticated API. No external QR service receives the destination URL.
5. Public landing events are accepted only after explicit analytics consent. Consent can be withdrawn in the storefront/invitation privacy settings.
6. Visitor identity is pseudonymous: the browser token is HMAC-SHA256 hashed server-side; the raw token and IP address are not stored in attribution events.
7. Append-only, tenant-scoped event storage records the actual channel from the stored link, not a client-supplied channel claim.
8. The authenticated seller dashboard reports consented landing views and unique visitors by channel.

## Attribution and measurement rules

- Event IDs are idempotent. Replaying the same event ID does not create a second event; separate page visits have separate event IDs and count as separate visits.
- The core attribution helper supports first-touch and last eligible non-direct resolution. The append-only database event log remains the source of truth; the current dashboard reports channel-level visit counts, not a persisted first/last-touch conversion projection.
- A visitor count is unique within a channel, not a count of people across all channels.
- Visits are not sales, orders or verified payments. Signup/order conversion attribution is not enabled in this release.
- The inviter's internal user ID stays in the tenant-scoped link record and is never placed in a public URL.

## Explicitly excluded from V1

To keep the first release bounded and avoid inventing financial or fraud rules, this branch does not implement:

- Automatic social posting, ad spend, contact imports or outbound messaging by the Smart Marketing Agent. Link attribution is available; publishing remains separately authorized.
- A public discovery directory, search-engine ranking, sitemap or full structured-data SEO system.
- Seller-signup conversion confirmation from invitation links.
- Order/payment conversion attribution, refund reversals, referral reward eligibility, reward ledgers or payouts.
- Self-referral reward adjudication. No referral reward is issued in V1.

These items must not be implied by visit analytics or by a generated invitation link.

## Security and abuse controls

- HTTPS-only canonical URLs; validate tenant slug, UUID, channel, link kind and high-entropy referral code.
- Tenant isolation is enforced by authenticated tenant operations and PostgreSQL RLS.
- Growth events are append-only and idempotent by event ID.
- Public ingestion is bounded and subject to the application's request rate limits.
- The server resolves the acquisition channel from the stored tenant-owned link. It does not trust a browser-supplied channel, tenant, referrer or payment claim.
- QR encodes the same canonical HTTPS destination as the corresponding share link.
- Seller and customer contact details are not exposed through growth links or visit reports.

## Acceptance scenarios

- Seller creates, lists, copies, shares and disables store/product/campaign/invitation links within the selected tenant.
- Store/product/customer-invite links resolve to the correct storefront; seller-invite links resolve to the platform invitation page.
- QR images resolve to exactly the same destination as the corresponding link.
- Consent rejection prevents analytics events; consent withdrawal removes the local visitor key and prevents subsequent tracking until consent is granted again.
- A valid consented landing creates one pseudonymous event with the channel taken from the database link.
- Replaying an event ID is idempotent; disabled, expired, malformed or cross-tenant links fail closed.
- The seller report returns landing views and unique visitors by channel under the caller's tenant RLS context.
- No visit, click, invitation or registration creates a financial reward or is represented as a paid sale.

## Delivery and governance

Implementation remains in the existing `hamidyaghobi70-beep/infinyx` repository and PR #211. Changes are confined to the feature branch. No production database migration, merge, release or deployment has been performed. Any production migration, real advertising, payment execution or public release remains separately gated by Founder approval.
