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


## Re-audit update — 2026-12-24 — PR #365 head `3269e2ea7538e2773d01836b501d4ee1df5d28a2`

The implementation gap described above has been materially reduced. The earlier statements that no seller acceptance route/UI or identity-review workflow existed are superseded by the following current-branch evidence:

### Implemented in code

- `migrations/167_rinovyx_seller_identity_verification_evidence.cjs` adds an append-only, tenant-scoped seller identity evidence record. It stores an opaque server-generated verification reference, reviewer, review method, timestamp and a one-way digest of an externally controlled evidence reference; it does not store raw identity documents or national ID values.
- Migration 167 adds two separate non-login, non-superuser database executor roles: `infinyx_seller_identity_executor` and `infinyx_seller_terms_executor`. The app role has no direct insert/update/delete privileges on identity evidence or seller contract acceptance tables; privileged writes are restricted to narrow SECURITY DEFINER functions.
- The platform review endpoint is `POST /api/platform/seller-identity-verifications`. It requires an authenticated platform principal, fresh platform MFA, the explicit `platform.seller.identity.verify` permission, active seller owner/admin membership and reviewer/seller separation. The database creates the verification reference and audit event.
- The seller acceptance API is `GET /api/seller/deposit-terms` and `POST /api/seller/deposit-terms/accept`. It requires the exact currently published immutable contract, the exact V10 commission policy acceptance, the same seller/tenant identity-verification record, and a fresh consumed phone OTP event bound to the same seller, tenant and phone fingerprint.
- The seller panel now contains the contract display, explicit acceptance control and phone OTP workflow. It remains hidden/disabled unless the server confirms the relevant gates. A draft contract is not treated as published, and the API returns a fail-closed conflict until an approved immutable contract version is published.
- The seller identity verification runbook is `docs/operations/RINOVYX-SELLER-IDENTITY-VERIFICATION-RUNBOOK.md`.
- Dedicated OTP secrets are now represented by `RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64` and `RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64`. Configuration validates that both are present together, canonical 32-byte values and independent of all other application keys; the server passes them into authenticated API composition.

### Remaining external and release gates

1. The buyer and seller legal texts remain drafts. Legal/accounting approval and a separately reviewed forward-only contract publication migration are still required. No contract is currently published by this work.
2. The founder-approved sequencing override still defers provider-specific SMS adapter/account selection. The OTP provider port and mock-backed tests exist, but no real SMS provider, account, sender/template, credentials or delivery smoke test has been selected or configured. Challenge issuance therefore remains fail-closed.
3. The identity endpoint records a privileged manual-review attestation and digest of an opaque evidence reference. The approved evidence system, reviewer procedure, retention basis and legal KYC requirements must be finalized outside the application. This is not an automated national identity/KYC integration.
4. Exact-head CI, PostgreSQL integration and browser workflows must pass on the final candidate SHA. At this audit update, no result is inferred from an earlier SHA; current workflow runs are still being evaluated.
5. Private-staging rehearsal, independent security review and legal/privacy/accounting acceptance remain outstanding.

### Safety boundary

No identity evidence was uploaded, no SMS was sent, no provider account was purchased, no live contract was published, no database migration was run against a live environment, and no merge/deployment/payment activation was performed. Seller acceptance and live money movement remain blocked until the above gates are satisfied.
