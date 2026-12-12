# RINOVYX Buyer Identity and Verified Referral Intake

**Status:** Approved implementation direction for the private experimental branch. Not production-enabled.

## Identity decision

A buyer's durable identity is the internal users.id resolved by the existing authenticated OIDC/session boundary. The external identity is the verified pair (issuer, subject); the server resolves that pair to an internal user. Client-supplied user IDs, names, email addresses, phone numbers, cookies, device IDs, and campaign source codes are never identity proof.

This avoids relying on an unverified email claim or introducing an SMS/email OTP vendor and recurring delivery cost. It does not mean that an email address is verified. It means the buyer has authenticated through the configured OIDC identity provider and the application has resolved that verified identity to its internal account.

## Data model foundation

Migration 043 adds customers.buyer_user_id, a restrictive FK to users, a per-tenant uniqueness constraint, and a trigger preventing reassignment after the verified identity has been bound. Direct INSERT cannot set this field. The first UPDATE binding also requires the transaction-local app.buyer_identity_binding_user_id setting to equal the target internal user ID; the future referral-intake service must set this only after resolving its trusted authenticated principal. Only customer records can carry this link. Existing seller-created customer records remain unbound.

## Required next implementation steps

1. Add a buyer referral landing/intake endpoint that accepts only an opaque high-entropy referral token. Resolve its hash server-side to tenant and campaign; never accept tenant, campaign, attribution ID, or timestamps as authoritative client fields.
2. Require an authenticated buyer principal from the existing OIDC/session middleware. Bind principal.userId to the tenant customer record in the same transaction as creating the referral event and 30-day attribution.
3. Store only a cryptographic hash of referral tokens. Make tokens tenant/campaign scoped, expiring, revocable, rate-limited, and auditable. Enforce one-time event idempotency and do not restart the 720-hour window on replay.
4. Create or find the customer record using (tenant_id, buyer_user_id). Never match accounts by email/phone supplied by the seller.
5. Keep sourceCode as campaign metadata only. It must not create an authoritative attribution record.
6. Add tests for unauthenticated access, tenant mismatch, invalid/expired/revoked tokens, token replay, duplicate buyer linking, cross-tenant isolation, identity immutability, and referral window boundaries.

## Current boundary and limitation

The existing OIDC/session system resolves authenticated users that already exist in the internal identity registry. It does not currently provide public self-registration or a buyer-specific onboarding flow. Therefore migration 043 is only the immutable identity-link foundation; it does not yet make buyer registration or referral intake operational. No email/SMS delivery provider, paid AI provider, or external paid service is introduced by this decision.

The 30-day attribution migration and order-confirmation snapshot remain separate: attribution may only be created after authenticated buyer identity and a valid referral token are both verified. Commission remains ineligible without the immutable order attribution snapshot.
