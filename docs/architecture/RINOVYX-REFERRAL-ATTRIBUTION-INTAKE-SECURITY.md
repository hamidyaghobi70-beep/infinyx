# RINOVYX Referral Attribution Intake — Required Security Boundary

**Status:** Design note for PR 197; not production-ready.

## Current limitation

The current customer API accepts an owner-entered campaign `sourceCode`. That code proves only that a campaign is active for a tenant. It does not prove that a specific customer clicked or used a referral link, does not identify a stable referral event, and does not prevent a seller from asserting a referral after a sale. Therefore the current customer-create endpoint must not create an authoritative 30-day attribution record from `sourceCode` alone.

## Required intake design

1. The platform issues an opaque, cryptographically random referral token for a tenant and campaign. Store only a hash of the token, its tenant/campaign scope, issue time, expiry, and revocation state.
2. A customer referral visit resolves the token server-side. The browser never supplies a tenant or campaign identity that is trusted without token resolution.
3. Bind the referral event to a stable, verified customer identity. An unverified name, email string, phone string, browser cookie, or client-generated UUID is insufficient for durable cross-device attribution.
4. Create the attribution record only after the identity binding succeeds. Use database time for `referred_at` and derive `expires_at = referred_at + interval '720 hours'` in the database.
5. Enforce idempotency by a unique referral-event identifier. Replaying the same token event cannot restart or extend the original 30-day window.
6. Repeated clicks, campaign visits, cookie resets, and device changes do not extend the active attribution. A new window requires a genuinely new, separately validated referral event.
7. Persist attribution and customer identity binding in one tenant-scoped transaction. Use RLS, append-only triggers, and audit events.
8. Never accept referral timestamps, attribution IDs, expiry times, or campaign IDs as client-authored values.

## Integration with order confirmation

The order-confirmation API now reads the latest valid attribution for the tenant/customer at the database confirmation instant and snapshots the immutable provenance on the order. Commission assessment requires that snapshot. Until the secure referral-intake path above exists, no new authoritative attribution records can be created through the customer API, so the full referral-to-commission journey remains incomplete.

## Required tests

- Valid signed/opaque token resolution, tenant mismatch, expired/revoked token, malformed token, and replay.
- Customer identity verification required before attribution creation.
- Same event replay cannot extend `expires_at`.
- Separate valid referral event behavior is explicit and audited.
- RLS cross-tenant isolation and append-only enforcement.
- Confirmation at the start boundary, immediately before expiry, exactly at expiry, and after expiry.
- Draft created before expiry but confirmed after expiry is ineligible.
- Commission assessment rejects fulfilled orders with no immutable attribution snapshot.
