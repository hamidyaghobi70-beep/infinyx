# RINOVYX V1 — SMS Delivery and Seller Phone OTP Implementation Contract

**Status:** Approved product requirement; implementation in progress.  
**Decision date:** 2026-12-23  
**Scope:** Provider-neutral SMS infrastructure and seller phone ownership verification for RINOVYX V1.

## 1. Product contract

RINOVYX V1 must have a configurable SMS delivery capability. Seller phone ownership verification is mandatory before the seller completes the applicable seller activation and deposit-contract acceptance flow. SMS is not a mandatory transport for every customer notification or every user action.

The SMS capability is a product infrastructure dependency, not a feature owned by the Smart Marketing Agent. This contract does not expand the scope of buyer/seller AI assistants or authorize any live payment or deployment activity.

## 2. Ownership boundaries

RINOVYX owns:
- canonical phone-number validation and normalization;
- OTP generation, challenge lifecycle, expiry, attempt counting, resend cooldown and single-use consumption;
- keyed OTP digest generation and verification;
- per-phone, per-account, per-tenant and per-IP abuse controls;
- idempotency, audit events and reconciliation of uncertain provider outcomes;
- authorization to associate a verified phone with a seller account and deposit acceptance.

The external SMS provider owns carrier delivery only. The provider adapter must be a narrow typed port; provider names, URLs, credentials and response formats must not leak into business logic.

## 3. Provider adapter contract

The application-facing adapter should expose one operation for a pre-approved verification template and return a bounded provider message reference plus an accepted/rejected/unknown outcome. Arbitrary caller-supplied SMS bodies are not part of the OTP API.

Provider delivery reports are operational evidence only. They do not prove that the seller controls the phone number. Only successful submission of the matching OTP by the authenticated seller may complete the challenge.

Provider selection and adapter implementation are blocked only on confirmation of the pilot phone-number regions and the selected provider account/API contract. Until then, the core service must remain provider-neutral and testable with a deterministic mock adapter.

## 4. OTP security requirements

- Generate codes using a cryptographically secure random source; do not use timestamps, Math.random, predictable counters or provider-generated codes.
- Persist only an HMAC/keyed digest of the code. Use two independent random 32-byte runtime secrets: one challenge HMAC key and a separate phone-fingerprint HMAC key. Neither may be reused for sessions, encryption, rate limits, or each other.
- Bind every challenge to the authenticated seller user, tenant and canonical phone digest.
- Use a short expiry (five minutes by default), a strict verification-attempt ceiling, a resend cooldown and bounded issuance windows.
- Consume a valid challenge atomically and exactly once. Replays, concurrent verification attempts and stale challenge IDs must fail.
- Do not reveal whether a phone number, seller account or challenge exists. Use generic API outcomes for issuance and verification.
- Enforce shared, durable limits across application instances; process-local counters are not an acceptable production control.
- Do not persist OTP plaintext, provider API keys, signed provider URLs or unnecessary raw phone-number copies in logs or audit payloads.
- Treat provider timeouts as unknown delivery outcomes. Do not blindly retry in a way that can fan out duplicate messages; preserve an idempotency key and reconcile where the provider supports message lookup.
- Fail closed when the provider is not configured, the HMAC secret is missing, durable rate-limit storage is unavailable or challenge persistence is unavailable.

## 5. Deposit acceptance integration

Migration 108 already requires the immutable acceptance record to carry:
- verified_phone_sha256;
- otp_event_id;
- phone_verified_at;
- the separate identity_verification_ref and identity_verified_at.

The phone-verification event must provide the first three fields without weakening the separate identity-verification requirement. Phone OTP must never be described as government-ID, KYC or general identity verification.

## 6. Configuration and operational gates

- Provider credentials and both OTP HMAC keys belong only in the deployment secret manager/runtime environment. The runtime accepts `RINOVYX_PHONE_OTP_CHALLENGE_HMAC_KEY_BASE64` and `RINOVYX_PHONE_OTP_PHONE_FINGERPRINT_HMAC_KEY_BASE64` together, validates canonical 32-byte values, and rejects reused keys. These keys are now wired into the authenticated server composition; no provider adapter or credentials are enabled.
- No real SMS may be sent from unit, integration or browser tests.
- The provider adapter remains disabled until the account, approved sender/template and runtime secrets are configured.
- No account purchase, credit top-up, paid message send, merge or deployment is authorized by this contract.
- Provider choice must account for the actual country/region of pilot sellers, delivery receipts, template/pattern support, API stability, sender registration, data handling and operational support.

## 7. Required test coverage

Unit and integration tests must cover: valid code; wrong code; expired code; one-time consumption; concurrent replay; resend cooldown; per-phone/account/IP/tenant limits; phone change; tenant isolation; provider rejection; provider timeout/unknown outcome; duplicate-send prevention; audit secrecy; missing secrets; and the deposit-acceptance evidence binding.

Browser E2E must cover seller onboarding through verified phone ownership and the gated deposit-terms acceptance state using a mock provider only.

## 8. Pilot acceptance gate

The SMS gate is closed only when:
1. the provider-neutral core and durable challenge persistence are implemented;
2. a provider adapter for the confirmed seller phone-number region is implemented and tested against its documented API contract;
3. all required tests pass on the exact candidate SHA;
4. provider account and runtime secrets are configured by the operator without exposing credentials in chat or source control;
5. a controlled, explicitly authorized delivery smoke test succeeds;
6. seller activation and deposit acceptance consume the verified phone event and remain tenant-isolated.

Until then, seller phone verification and live seller activation remain blocked.

## 9. Founder-approved sequencing override — 2026-12-23

The founder has deferred provider-specific SMS delivery work to a later stage. For the current RINOVYX V1 integration phase:
- Keep the OTP core and provider port provider-neutral; continue mock-backed automated tests and security hardening.
- Do not select or provision a paid provider, add live credentials, register a sender/template, send real SMS, or run a delivery smoke test.
- With no provider configured, challenge issuance must continue to fail closed. No static/shared OTP, manual verification flag, synthetic challenge, or fabricated acceptance evidence may be introduced.
- The provider adapter, provider account/runtime-secret configuration, and controlled delivery smoke test remain deferred implementation tasks.
- This sequencing override does not remove the product requirement for verified seller phone ownership before the gated seller deposit-terms acceptance/activation flow. That activation gate remains closed until the provider stage is completed and validated.
