# RINOVYX Trusted Storefront Attribution — Implementation Specification

- Status: 30-day seller-social attribution continuity is implemented in the RINOVYX V1 candidate by forward-only migration 160 and the public storefront API; exact-head migration, RLS, API and browser acceptance remains subject to CI evidence.
- Current candidate: `hamidyaghobi70-beep/infinyx`, branch `integration/rinovyx-v1-staged-finance-20261222` (PR #365).
- Scope: bind seller-owned referral evidence to a public storefront order without relying on seller-entered CRM claims or analytics consent.
- Safety: this document does not enable storefront publishing, checkout, payments, contact disclosure, migrations, or deployment.

> **FOUNDER POLICY RECONCILIATION — 2026-12-23.** The qualifying event is a server-validated seller-owned referral landing/click: the public proof-issuance endpoint resolves the storefront host and active seller-owned link, then records the server issuance time (`issued_at`). Views, impressions, analytics-only events, and seller-entered CRM codes do not qualify. Migration 160 now stores an immutable, tenant/link-bound touch containing only a SHA-256 digest of a random host-only, HttpOnly visitor cookie and the server-issued event timestamp. The touch is valid for 30 days; the separate bearer proof remains 30-minute and single-use. The order writer first consumes a valid short proof, otherwise it may use the latest same-tenant touch within its 30-day expiry. Missing/invalid evidence still permits an otherwise-valid order with unknown provenance under migrations 132–133. No referral commission/reward is enabled in V1. Attribution does not prove payment or delivery and does not unlock contact disclosure. Exact-head integration and security acceptance remains pending. See Issue #340 for remaining implementation acceptance.


## 1. Existing behavior and defect

The earlier implementation had three separate pieces; this is historical context, superseded by the integrated continuity path described below:

1. `rinovyx_growth_links` stores tenant-owned referral links and their channel.
2. `rinovyx_record_public_growth_touch` records a pseudonymous landing event after analytics consent.
3. `rinovyx_submit_direct_settlement_order_intent` creates a storefront order, but does not accept or consume referral evidence.

That earlier behavior was superseded by the public `/api/public/storefront/attribution-proof` endpoint and the optional proof handoff. The current continuity mechanism is described in Sections 3, 4 and 8.

The seller CRM `sourceCode` flow is not a substitute: the seller can type the code into the CRM form. It may remain as a tenant-scoped CRM campaign association (`customers.campaign_id`) for internal campaign organization, but it must not set acquisition provenance or unlock buyer contact.

## 2. Required trust model

A seller-owned attribution is valid only when all of the following are true:

- A server-side endpoint resolves the published storefront slug and validates the supplied referral code against an active, unexpired, non-disabled growth link owned by that exact tenant.
- The server issues a cryptographically random, opaque proof (minimum 256 bits). The browser receives the raw proof; the database stores only its SHA-256 digest.
- The proof record binds tenant ID, growth link ID, issuance time, expiry time, and a unique SHA-256 proof digest. The resolved channel is re-read from the tenant-bound growth-link row at consumption time.
- The proof is short-lived (30 minutes), single-use, and consumed by a `BEFORE INSERT` order trigger in the same database transaction that creates the customer and order.
- The database revalidates tenant, storefront, link ownership/status/expiry and proof expiry at consumption time. It must not trust client-supplied tenant, channel, campaign owner, or acquisition class.
- The customer provenance and immutable order snapshot are written from the validated proof inside that same transaction.
- A missing, malformed, expired, replayed, disabled-link, or cross-tenant short proof does not fail an otherwise valid order. If a valid same-tenant 30-day touch exists, that durable event may establish seller-owned provenance; if neither proof nor touch qualifies, provenance remains `unknown`. It must never fall back to seller-entered CRM source code.
- A valid proof may classify only `seller_owned_channel`; it cannot create `rinovyx_agent` or `rinovyx_platform` attribution. Those require separate platform-controlled writers.
- Attribution proof is functional commerce evidence, not analytics. A buyer who declines analytics cookies must still be able to submit an order; the referral proof flow must not require a visitor analytics ID, analytics event, or analytics consent.
- The proof is not a bearer credential for reading an order, viewing buyer data, changing an order, or authorizing contact disclosure by itself.

## 3. Proposed API contract

### Issue proof

`POST /api/public/storefront/attribution-proof`

Input: exactly `{ referralCode }`. The server resolves the store slug from the validated request host.

Output on success: `{ proof }` with `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, and a `Set-Cookie` header for the opaque visitor key.

The server validates the link and creates the 30-minute proof plus an immutable 30-day tenant/link touch. The random visitor key is host-only, HttpOnly, SameSite=Lax, Secure on HTTPS, and scoped to `/api/public/storefront`; the raw value is returned only in the cookie header and is never exposed to JavaScript or stored in PostgreSQL. Only its SHA-256 digest is persisted. The endpoint returns no tenant ID, campaign metadata, customer data, or link internals. Invalid link/store combinations return a generic not-attributable response. Apply a strict per-IP rate limit and avoid logging the raw proof, visitor key, or referral code.

### Consume proof

The storefront order-intent payload may include optional `attributionProof`. The API validates its shape and passes only its SHA-256 digest to the database function. Independently, the API reads the HttpOnly visitor cookie and passes only its SHA-256 digest to the continuity-aware writer. The database consumes a valid short proof atomically; if no valid short proof is present, it may use the latest same-tenant 30-day touch. Idempotent replay of the same order-intent key returns the original order result and does not consume or reassign proof a second time.

If the proof is absent or invalid, the database may use the latest same-tenant touch still inside its 30-day window. If neither source qualifies, the order is still recorded with unknown provenance. No buyer-facing copy may promise seller contact handoff unless the order's trusted provenance actually qualifies.

## 4. Database invariants

- Keep the 30-minute proof table with a unique proof digest, tenant/link foreign keys, `issued_at`, `expires_at`, and nullable `consumed_at` / `consumed_order_id`; migration 160 adds a separate immutable 30-day touch table keyed by tenant and visitor digest.
- Enforce tenant-scoped foreign keys and RLS for both proof and 30-day touch evidence. Revoke direct table access from PUBLIC and `infinyx_app`. A narrowly scoped SECURITY DEFINER issuance function writes the touch; the existing SECURITY DEFINER encrypted order writer invokes the SECURITY INVOKER attribution trigger within its trusted transaction.
- The order wrapper sets transaction-local proof and visitor digests; the `BEFORE INSERT` trigger locks and consumes a valid 30-minute proof (`FOR UPDATE`) or, if absent/invalid, selects the latest same-tenant 30-day touch by visitor digest. The raw cookie value never reaches PostgreSQL.
- Proof consumption, customer creation, provenance write, order creation, immutable snapshot, and idempotency record must commit or roll back together. The trigger updates customer provenance before the existing immutable order-provenance snapshot trigger runs.
- The customer provenance guard must continue rejecting all direct API-supplied provenance fields. The trusted writer must be callable only by the approved database function path.
- Keep the existing migration 083 contact gate unchanged. It remains the final disclosure control.
- Do not use the existing analytics visitor hash as proof of seller ownership. The 30-day continuity cookie is a separate random functional token, host-only, HttpOnly, SameSite=Lax, Secure on HTTPS, scoped to `/api/public/storefront`; only its SHA-256 digest is stored. This functional attribution path does not depend on analytics consent or the analytics visitor ID.

## 5. Required tests before implementation is considered complete

Positive:
- Valid active seller-owned referral link produces a seller-owned customer and order snapshot with matching tenant, channel, link evidence and timestamp.
- Valid proof still works when analytics consent is declined and no analytics touch exists.
- A valid 30-minute proof is consumed exactly once in the same transaction as the order.
- Without a fresh proof, a same-tenant touch issued within the preceding 30 days may establish provenance; a touch outside the window or from another tenant must not.
- A repeat referral landing reuses the same opaque host-only cookie while issuing a fresh short proof and a new immutable touch.
- The raw visitor cookie is never persisted, returned in the order payload, or exposed to client-side JavaScript.

Negative:
- Missing, malformed, expired or replayed short proof results in unknown provenance only when no valid same-tenant 30-day touch exists.
- A touch issued from a disabled, expired, unknown or cross-tenant link must never be created; a touch from another tenant or outside its 30-day expiry must never qualify.
- A malformed/tampered visitor digest or a visitor digest with no matching tenant-bound touch leaves provenance unknown.
- A failed order transaction does not leave a proof consumed.
- Replaying an idempotency key returns the same order and does not create a second order or alter provenance.
- Seller CRM `sourceCode` alone cannot elevate provenance.
- Seller-supplied acquisition class/channel/evidence fields remain rejected or overwritten to unknown.
- Existing agent/platform/unknown contact redaction remains unchanged.
- Tenant isolation and RLS are verified with the application role, not only a database owner/superuser.

## 6. Buyer-facing consent and privacy

The existing `shareContactWithSeller` acceptance must not be interpreted as proof of seller-owned acquisition. Consent and acquisition provenance are independent requirements. Until the trusted proof path and applicable legal/privacy review are complete, seller contact disclosure remains fail-closed for unknown provenance. Storefront copy must not promise that a seller will receive buyer contact details for every order.

## 7. Implementation sequence

1. Add migration for proof persistence and narrowly scoped issue/consume functions.
2. Add the public proof-issuance route with strict validation, no-store headers, rate limiting, and no raw-proof logging.
3. Update storefront landing code to request proof independently of analytics consent and keep proof in memory for the order submission flow.
4. Extend the order-intent database call so proof consumption, customer provenance, order snapshot, and idempotency are atomic.
5. Add the positive/negative integration tests above, including rollback and replay cases.
6. Update buyer-facing copy only after behavior is verified.
7. Run migration-upgrade, PostgreSQL RLS, API integration, and browser E2E suites on the exact head.
8. Keep the PR draft and storefront fail-closed pending Founder review.

## 8. Implementation status in RINOVYX V1 integration PR #365

The integrated candidate contains migrations 084, 132–133 and 160, the public proof-issuance route, the transaction-local proof/visitor digest handoff, and the attribution trigger. Migration 160 adds an immutable, tenant-bound 30-day touch table. The API issues a random host-only HttpOnly cookie on a validated seller-social referral landing; only its SHA-256 digest is stored. The order writer receives that digest only from the scoped cookie and uses it only when a valid 30-minute single-use proof is not available. The trigger attributes only from a currently valid proof or the latest same-tenant touch inside its 30-day window. If neither a valid short proof nor a valid same-tenant 30-day touch exists, the otherwise-valid order is still accepted with unknown provenance under migrations 132–133. A valid 30-day touch may preserve seller-owned provenance even when the 30-minute proof is absent, expired, malformed or replayed. Seller-entered CRM codes remain organizational CRM data only and cannot establish acquisition provenance.

API coverage now exercises proof issuance, cookie attributes, repeat-landing continuity, digest-only handoff, and order submission without a fresh short proof. Migration 160 has dedicated security-contract tests; PostgreSQL historical-upgrade and RLS suites are running on the current head and must pass before this change is considered accepted. Referral commissions/rewards remain outside V1. Unknown provenance neither grants nor blocks order-scoped contact after the separate authoritative deposit-approval gate; attribution itself never grants contact access.

On current candidate `8bf09f570898488109201c7a62e790b1398863e5`, the CI, PostgreSQL historical migration upgrade, PostgreSQL RLS integration, and browser E2E workflows are being re-run after the final documentation reconciliation. Exact-head results must be checked before acceptance. No production migration, merge, or deployment has been run.

## 9. Explicit non-goals

No change to commission policy, settlement, payment routing, seller CRM access rules, buyer contact gate, analytics consent policy, social-platform scraping, messaging, public checkout activation, production database, deployment, or hosting-provider configuration.
