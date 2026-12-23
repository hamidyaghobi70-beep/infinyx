# RINOVYX V1 seller onboarding and acceptance gap audit

**Audit date:** 2026-12-23  
**Audited branch:** `integration/rinovyx-v1-staged-finance-20261222`  
**Audited commit:** `30e635f38732cc62490fd2a33189af0ff59df470`  
**Scope:** seller terms versioning, identity evidence, phone OTP, acceptance persistence and release gating.  
**Status:** engineering gap audit only; no live provider, identity vendor, payment or production database was contacted.

## Executive result

The repository contains a substantial, security-oriented phone OTP foundation, but seller onboarding is not yet end-to-end releasable. The OTP route is composed into the authenticated RINOVYX API and is deliberately provider-neutral. A configured SMS provider and dedicated OTP HMAC secrets are injected by the host; without them the send route returns an unavailable response. The repository does not establish that a real SMS provider has been selected, contracted, configured or tested.

The deposit ledger already has immutable seller-terms acceptance storage and database validation. That validation requires an identity-verification reference and a recent, tenant-bound, single-use phone OTP event. However, the audited repository does not provide an end-to-end identity-verification adapter or a seller-terms publication/acceptance API/UI that creates the required acceptance record and connects the two proofs. The contract text remains explicitly marked as an internal legal/accounting draft.

Therefore, the current status is **foundation implemented; onboarding workflow and operational provider setup incomplete**. Do not treat seller onboarding, identity verification or phone OTP delivery as accepted release gates.

## Evidence observed in the repository

### 1. Seller contract and policy version

- `docs/legal/RINOVYX-V1-SELLER-DEPOSIT-TERMS-DRAFT.md` is explicitly an internal draft and says activation is blocked pending identity verification, OTP, legal/banking review and implementation.
- The draft now reflects the founder's 2026-12-23 decisions: 7% is RINOVYX platform revenue after verified receipt; the seller receives the remaining 93% directly; seller delivery terms are a direct seller-buyer agreement.
- `migrations/147_rinovyx_v1_current_seller_terms_v2.cjs` is immutable historical migration content. Its title and comments still describe 72-hour delivery terms. Do not edit historical migrations in place. A corrected policy version and digest must be published through a new forward-only migration only after the actual seller-facing text receives legal/accounting approval.
- The database acceptance model in Migration 108 archives the exact contract snapshot and digest, links a separate commission-policy acceptance, and makes acceptance evidence immutable.

### 2. Phone OTP

- `src/core/rinovyx-phone-otp.ts` creates six-digit, five-minute challenges; binds the digest to challenge, tenant, user, phone and purpose; uses separate HMAC keys; and retains only a keyed phone fingerprint and keyed code digest.
- `src/core/rinovyx-phone-otp-service.ts` persists the challenge before sending, uses a bounded provider timeout and idempotency key, records accepted/rejected/unknown delivery outcomes, and avoids retrying an uncertain send.
- `src/api/rinovyx-phone-otp-router.ts` exposes authenticated issue/verify endpoints, tenant-scoped persistence and PostgreSQL-backed short-window and daily rate limits across account, user, tenant, phone and IP.
- Migrations 152–155 establish tenant-bound RLS, append-only audit events, restricted mutation functions, single-use verification and handling for uncertain provider delivery.
- `src/api/rinovyx-app.ts` composes provider-neutral OTP options into the authenticated API. The provider and dedicated secrets are host-injected; this repository does not prove a live SMS account or credentials are configured.
- Existing unit and migration tests cover primitives, tenant binding, limits and database invariants. They do not prove delivery through a real provider or a complete seller onboarding journey.

### 3. Identity and acceptance gap

- Migration 108 requires `identity_verification_ref` and `identity_verified_at`, plus phone verification fields and a unique OTP event.
- Migration 152 validates that the OTP event belongs to the same tenant and accepting user, matches the phone fingerprint and purpose, is verified, single-use, not superseded, and recent.
- The acceptance database trigger also requires an active tenant owner/admin and prior acceptance of the exact commission policy version.
- No repository-owned identity-verification provider adapter, evidence-verification workflow, or seller acceptance route/UI was found in the audited tree. The database columns are prerequisites, not proof that identity verification is operational.

## Required closure sequence

1. Obtain legal/accounting approval for the final seller terms and the buyer-facing terms. Keep the current draft non-activatable until approval.
2. Publish the exact approved seller contract snapshot and SHA-256 digest using a new forward-only migration. Publish a new commission-policy version with a corrected title/digest; preserve all historical policy and acceptance records.
3. Implement a seller-facing, authenticated acceptance flow that presents the exact published snapshot, records explicit consent, and links the separately accepted commission policy.
4. Select and configure an SMS provider outside the source tree; inject provider credentials and dedicated random HMAC secrets through the real host secret manager. Verify delivery, uncertain outcomes, retry behavior, sender identity and rate-limit behavior in private staging. No credentials or paid service are assumed available.
5. Define an acceptable identity-verification method and implement a provider/manual-review adapter that produces an auditable verification reference. Do not fabricate identity evidence or accept a client-supplied reference as proof.
6. Add end-to-end tests for owner/admin authorization, exact digest display, commission acceptance, OTP single-use, identity-proof binding, tenant isolation, duplicate submission, provider uncertainty, audit immutability and recovery.
7. Only after these gates pass, assess seller onboarding readiness for the ten-store pilot. Do not merge, deploy, run production migrations or enable live money as part of this audit.

## Explicit non-goals

- No SMS provider was selected or configured.
- No identity vendor or legal/accounting approval was assumed.
- No production database was changed.
- No real SMS, payment, refund or bank transfer was initiated.
- No historical migration was edited.
- No Cloudflare resource or integration is part of RINOVYX; an unrelated external check named `Workers Builds: infinyx` is excluded from RINOVYX acceptance criteria.
