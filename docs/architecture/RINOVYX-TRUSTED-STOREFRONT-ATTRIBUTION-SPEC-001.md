# RINOVYX Trusted Storefront Attribution — Implementation Specification

- Status: Integrated into the RINOVYX V1 candidate in PR #365; 30-day cross-visit attribution continuity remains an explicit implementation gap.
- Current candidate: `hamidyaghobi70-beep/infinyx`, branch `integration/rinovyx-v1-staged-finance-20261222` (PR #365).
- Scope: bind seller-owned referral evidence to a public storefront order without relying on seller-entered CRM claims or analytics consent.
- Safety: this document does not enable storefront publishing, checkout, payments, contact disclosure, migrations, or deployment.

> **FOUNDER POLICY RECONCILIATION — 2026-12-23.** The qualifying event is a server-validated seller-owned referral landing/click: the public proof-issuance endpoint resolves the storefront host and active seller-owned link, then records the server issuance time (`issued_at`). Views, impressions, analytics-only events, and seller-entered CRM codes do not qualify. The 30-day eligibility window is measured from that durable event timestamp; the 30-minute single-use proof remains a separate order-intent security credential and is never extended to 30 days. Migrations 132–133 allow otherwise-valid orders to proceed with immutable `unknown` provenance when proof is absent, malformed, expired, replayed, or unavailable. **Implementation gap:** current code binds a valid proof only while its 30-minute token is valid; it does not yet preserve referral continuity across visits for the full 30-day policy window. No referral commission/reward is enabled in V1. Attribution does not prove payment or delivery and does not unlock contact disclosure. See Issue #340 for remaining implementation acceptance.


## 1. Existing behavior and defect

The current system has three separate pieces:

1. `rinovyx_growth_links` stores tenant-owned referral links and their channel.
2. `rinovyx_record_public_growth_touch` records a pseudonymous landing event after analytics consent.
3. `rinovyx_submit_direct_settlement_order_intent` creates a storefront order, but does not accept or consume referral evidence.

The storefront landing script sends `rvx_ref` only to the analytics endpoint. The order-intent payload does not contain an attribution proof. Migration 076 therefore leaves the new customer and immutable order snapshot as `unknown`. Migration 083 correctly withholds seller contact for that order.

The seller CRM `sourceCode` flow is not a substitute: the seller can type the code into the CRM form. It may remain as a tenant-scoped CRM campaign association (`customers.campaign_id`) for internal campaign organization, but it must not set acquisition provenance or unlock buyer contact.

## 2. Required trust model

A seller-owned attribution is valid only when all of the following are true:

- A server-side endpoint resolves the published storefront slug and validates the supplied referral code against an active, unexpired, non-disabled growth link owned by that exact tenant.
- The server issues a cryptographically random, opaque proof (minimum 256 bits). The browser receives the raw proof; the database stores only its SHA-256 digest.
- The proof record binds tenant ID, growth link ID, issuance time, expiry time, and a unique SHA-256 proof digest. The resolved channel is re-read from the tenant-bound growth-link row at consumption time.
- The proof is short-lived (30 minutes), single-use, and consumed by a `BEFORE INSERT` order trigger in the same database transaction that creates the customer and order.
- The database revalidates tenant, storefront, link ownership/status/expiry and proof expiry at consumption time. It must not trust client-supplied tenant, channel, campaign owner, or acquisition class.
- The customer provenance and immutable order snapshot are written from the validated proof inside that same transaction.
- A missing, malformed, expired, replayed, disabled-link, or cross-tenant proof does not fail an otherwise valid order; it leaves provenance as `unknown`. It must never fall back to seller-entered CRM source code.
- A valid proof may classify only `seller_owned_channel`; it cannot create `rinovyx_agent` or `rinovyx_platform` attribution. Those require separate platform-controlled writers.
- Attribution proof is functional commerce evidence, not analytics. A buyer who declines analytics cookies must still be able to submit an order; the referral proof flow must not require a visitor analytics ID, analytics event, or analytics consent.
- The proof is not a bearer credential for reading an order, viewing buyer data, changing an order, or authorizing contact disclosure by itself.

## 3. Proposed API contract

### Issue proof

`POST /api/public/storefront/attribution-proof`

Input: exactly `{ referralCode }`. The server resolves the store slug from the validated request host.

Output on success: `{ proof }` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

The server validates the link and creates a short-lived proof row. It returns no tenant ID, campaign metadata, customer data, or link internals. Invalid link/store combinations return a generic not-attributable response. Apply a strict per-IP rate limit and avoid logging the raw proof or referral code.

### Consume proof

The storefront order-intent payload may include optional `attributionProof`. The API validates its shape and passes only its SHA-256 digest to the database function. The database consumes it atomically with the order intent. Idempotent replay of the same order-intent key returns the original order result and does not consume or reassign proof a second time.

If the proof is absent or invalid, the order may still be recorded with unknown provenance. No buyer-facing copy may promise seller contact handoff unless the order's trusted provenance actually qualifies.

## 4. Database invariants

- Add a proof table with a unique proof digest, tenant/link foreign keys, `issued_at`, `expires_at`, and nullable `consumed_at` / `consumed_order_id`.
- Enforce tenant-scoped foreign keys and RLS. Revoke public table access. Only narrowly scoped SECURITY DEFINER functions may issue/consume proofs.
- The order wrapper sets a transaction-local proof digest; the `BEFORE INSERT` trigger locks the proof row (`FOR UPDATE`) and verifies it is unused, unexpired, tenant-matched, and backed by an active seller-owned link before updating it.
- Proof consumption, customer creation, provenance write, order creation, immutable snapshot, and idempotency record must commit or roll back together. The trigger updates customer provenance before the existing immutable order-provenance snapshot trigger runs.
- The customer provenance guard must continue rejecting all direct API-supplied provenance fields. The trusted writer must be callable only by the approved database function path.
- Keep the existing migration 083 contact gate unchanged. It remains the final disclosure control.
- Do not use the existing analytics visitor hash as proof of seller ownership; it is pseudonymous analytics data and currently exists only on the consented event path.

## 5. Required tests before implementation is considered complete

Positive:
- Valid active seller-owned referral link produces a seller-owned customer and order snapshot with matching tenant, channel, link evidence and timestamp.
- Valid proof still works when analytics consent is declined and no analytics touch exists.
- A valid proof is consumed exactly once in the same transaction as the order.

Negative:
- Missing proof, malformed proof, expired proof, replayed proof, disabled/expired link, unknown link, slug/link tenant mismatch, cross-tenant proof, and tampered digest all result in unknown provenance.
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

The integrated candidate contains migration 084, the public proof-issuance route, the transaction-local proof digest, the atomic order trigger, browser-memory proof handoff, and API/migration tests. Migrations 132–133 restore the approved unknown-provenance fallback: a missing, malformed, expired, replayed, or unavailable proof does not reject an otherwise-valid order; it leaves acquisition provenance `unknown`. A valid, active, tenant-bound seller-social proof may still be consumed atomically and record seller-owned provenance. Seller-entered CRM codes remain organizational CRM data only and cannot establish acquisition provenance.

The 30-day policy's qualifying event is now explicit: successful server-side validation and issuance of a seller-owned referral proof, timestamped by the database. However, the current 30-minute token flow does not provide durable cross-visit continuity for the entire 30-day window. That separate persistence/continuity mechanism and its inside/outside-window tests remain unimplemented. This is a known limitation, not a reason to lengthen the single-use bearer proof. Referral commissions/rewards remain outside V1. Unknown provenance neither grants nor blocks order-scoped contact after the separate authoritative deposit-approval gate; attribution itself never grants contact access.

On parent candidate `5ccd9f31442fe5437277574210a5cd641e15ee37`, Browser E2E, PostgreSQL RLS integration, and historical migration upgrade completed successfully; macOS Node 24 jobs remained queued and the external Cloudflare Workers Builds check failed. Recheck exact-head evidence after this documentation commit. No production migration, merge, or deployment has been run.

## 9. Explicit non-goals

No change to commission policy, settlement, payment routing, seller CRM access rules, buyer contact gate, analytics consent policy, social-platform scraping, messaging, public checkout activation, production database, deployment, or hosting-provider configuration.
