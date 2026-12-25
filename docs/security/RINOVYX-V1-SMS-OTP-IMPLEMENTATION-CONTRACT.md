# RINOVYX V1 — SMS and Phone OTP Implementation Contract

**Status:** Approved product requirement; implementation contract  
**Scope:** Seller phone ownership verification required before versioned seller deposit-terms acceptance  
**Provider:** Deliberately provider-neutral until pilot phone-number region is confirmed  
**Release posture:** No live SMS, production identity acceptance, or deployment is authorized by this document.

## 1. Product decision

RINOVYX V1 must include an operational SMS capability. The capability is mandatory infrastructure, but SMS is sent only at workflows that require it; it is not a blanket requirement for every buyer or every request.

For the ten-store pilot:
- A seller's account phone must be verified before the seller can accept the current versioned deposit terms and activate order-taking.
- A public business phone in the store profile is contact information, not proof of account ownership. It must never be treated as the verified account phone.
- Buyers are not forced through SMS for ordinary browsing or every purchase step. Additional verification may be required by a separately approved security or legal rule.
- Development and CI use a mock SMS provider. Tests must never send real messages.

## 2. Trust boundaries

The RINOVYX application owns challenge generation, verification, persistence, authorization, policy, audit and orchestration. An SMS provider is an outbound delivery adapter only.

A provider response, message ID, delivery receipt, callback, or successful HTTP response is not evidence that the user controls the phone number. Ownership is established only when the authenticated user submits the correct, unexpired, single-use challenge.

Phone OTP is not legal identity verification. It proves control of a phone number only. The existing seller-acceptance schema also requires an identity-verification reference and timestamp; those must come from a separately approved and verifiable identity process. Do not populate them with fabricated references or copy the OTP event ID into identity fields.

## 3. Internal provider port

Define a narrow typed port owned by RINOVYX, independent of any vendor SDK:

- `sendOtp({ destinationE164, message, idempotencyKey })` returns a normalized provider message reference and accepted/rejected/unknown delivery state.
- Provider adapters must not generate or verify OTP values.
- Provider-specific credentials, endpoints, template IDs and response parsing stay inside the adapter.
- Provider output is untrusted. Bound request timeouts, response sizes, retries and cost; never retry an uncertain send in a way that can create duplicate charges or uncontrolled repeated messages.
- A delivery-status callback may update delivery telemetry only. It must not mark a phone as verified.

The adapter must be selected by deployment configuration. No vendor name, URL or credential may leak into domain logic or be committed to Git.

## 4. Challenge security

The application must:
- Generate a cryptographically secure, numeric one-time code on the server.
- Persist only a keyed HMAC/hash of the code, never plaintext; use a dedicated secret distinct from session, rate-limit and encryption keys.
- Bind every challenge to the authenticated user, canonical E.164 destination, purpose, and an opaque event ID.
- Use a short expiry (initial target: five minutes), one-time consumption, and a small bounded verification-attempt count.
- Enforce resend cooldown and distributed limits by account, destination and source IP using the existing PostgreSQL-backed rate-limit infrastructure. Fail closed if the shared limiter is unavailable.
- Use constant-time digest comparison and atomic database consumption so concurrent verification cannot replay a challenge.
- Invalidate or supersede prior outstanding challenges on a permitted resend; do not allow an old code to win after a newer challenge is issued.
- Return non-enumerating responses and avoid exposing whether a phone belongs to an existing account.
- Canonicalize only numbers that can be unambiguously interpreted. Require E.164 input at the provider boundary; do not silently assume Iran, Germany or another default country.
- Keep OTP values, full phone numbers and provider credentials out of logs, traces, analytics and error messages. Store only masked destinations where operationally necessary.

## 5. Persistence and acceptance linkage

The implementation must add durable challenge/event persistence with:
- opaque event UUID/reference;
- tenant and user binding where applicable;
- destination HMAC for lookup/rate control plus encrypted or otherwise access-controlled destination only where operationally required;
- purpose, status, created/expiry/consumed timestamps, attempt count and provider message reference;
- append-only security/audit events that do not contain the OTP.

The existing `rinovyx_store_deposit_terms_acceptances` contract expects `verified_phone_sha256`, `otp_event_id`, `phone_verified_at`, and separate identity-verification evidence. The final acceptance writer must verify the OTP event from trusted persisted state, confirm that it belongs to the same seller user and current phone, enforce the ten-minute acceptance window already required by migration 108, and insert an immutable acceptance record under narrowly scoped authorization. A caller-supplied event ID or timestamp alone is never sufficient.

Do not weaken the existing RLS, immutable acceptance triggers, policy-version checks or separate commission-policy acceptance requirement. Do not create a production acceptance row by fixture seeding.

## 6. API and UI integration

- Verification routes belong to the authenticated seller account boundary and must be mounted only behind the existing session authentication and CSRF controls.
- The seller panel must distinguish account phone verification from the store's public business phone.
- The seller must see the exact destination in masked form, request a code, enter the code, and receive a clear verified/unverified state.
- Changing the account phone immediately invalidates the previous phone-verification state for future terms acceptance.
- Seller terms acceptance must display the exact immutable contract version and text/digest before consent. It must remain blocked unless phone verification and the separately approved identity verification both pass.
- Do not expose a public endpoint that accepts an arbitrary user ID, tenant ID, verified timestamp, OTP event ID or identity reference.

## 7. Required test matrix

Unit and integration tests must cover:
- correct, incorrect, expired, malformed and replayed codes;
- concurrent verification attempts and one-time atomic consumption;
- resend cooldown and account/phone/IP rate limits;
- phone change, tenant isolation and account switching;
- provider timeout, rejection, uncertain delivery and bounded retry behavior;
- provider callback spoofing and the rule that delivery never proves ownership;
- idempotency-key reuse and duplicate send prevention;
- acceptance using a stale, foreign-user, foreign-tenant, superseded or fabricated OTP event;
- exact ten-minute phone-verification-to-acceptance boundary;
- separate identity-verification requirement;
- log/audit redaction and absence of plaintext OTP or provider secrets;
- mocked provider use in CI and proof that no real outbound message is sent.

## 8. Provider and activation gates

Before choosing a concrete adapter, confirm the country/region and format of the ten pilot sellers' mobile numbers. Provider selection must be based on coverage, approved sender/OTP route, delivery reporting, data handling, contractual terms and total cost—not assumed from the founder's location or the product's language.

The provider account and any paid balance are founder-controlled purchases. Credentials must be entered directly into the runtime secret manager (for example, Render environment secrets) and never pasted into ChatGPT or committed to Git.

Until a provider is selected and credentials are configured:
- mock delivery is permitted in CI;
- real outbound SMS remains disabled;
- no claim of live OTP readiness is allowed;
- no production seller-terms acceptance or order-taking activation is allowed.

## 9. Implementation sequence

1. Add provider-neutral domain types and OTP challenge service with injected persistence and sender ports.
2. Add forward-only database migration and narrow, auditable persistence functions.
3. Add authenticated send/verify endpoints, shared rate limits and audit events.
4. Add seller-panel phone verification and immutable terms-acceptance flow.
5. Add provider adapter only after pilot number region is confirmed; validate with a test account and controlled recipient.
6. Run unit, PostgreSQL/RLS, security, browser E2E and exact-head CI; obtain independent security review.
7. Keep PR #365 Draft and unmerged until all integration and pilot gates are met. No deployment, production migration or live money movement is implied.
