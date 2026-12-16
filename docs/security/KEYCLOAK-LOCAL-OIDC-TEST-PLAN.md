# Keycloak Local OIDC Integration Plan

**Decision:** Keycloak is the selected OIDC identity provider for the first controlled integration test.

**Status:** DESIGN RECORDED — NOT PROVISIONED — NOT RELEASE-APPROVED.

This decision authorizes implementation and testing preparation in a private, disposable environment only. It does not authorize an external account, paid service, cloud resource, public endpoint, DNS/TLS change, deployment, or use of real user/customer data.

## 1. Isolation boundary

- Run Keycloak only on a developer-controlled machine or isolated test runner.
- Bind all local services to loopback; do not expose Keycloak, the BFF, or PostgreSQL to a LAN or public interface.
- Use a disposable realm and synthetic identities. Never import production users or credentials.
- Use the official Keycloak `26.8.2` multi-platform image pinned by digest: `quay.io/keycloak/keycloak@sha256:3879c623248408de29a5303178b5816c77e8dfef3890c361f8c0bbeaa979ba3b`. Do not use `latest` or a floating tag. Re-verify the digest and upstream security advisories before each scheduled dependency refresh.
- Do not commit client secrets, signing private keys, database passwords, exported realm credentials, or real tokens.
- Destroy the disposable realm/database after the test. Preserve only redacted test results.

## 2. Pinned local identity-provider runtime

- Image: `quay.io/keycloak/keycloak@sha256:3879c623248408de29a5303178b5816c77e8dfef3890c361f8c0bbeaa979ba3b` (Keycloak 26.8.2 multi-platform index digest).
- The upstream Keycloak downloads page lists 26.8.2 as the current server release at the time this plan was updated.
- The 26.8.2 version is selected instead of the earlier 26.3.x draft target; upstream release notes list later security fixes in the 26.5.x line, and the current 26.8.2 release is preferred for the disposable interoperability test.
- Official references: https://www.keycloak.org/downloads and https://www.keycloak.org/server/containers
- Image digest reference: https://hub.docker.com/layers/keycloak/keycloak/26.8.2/images/sha256-ff426cb74ea3bcc843126e5e403b754ccf56c8ffa4d491159001b11aab0893a9

## 3. Initial realm and confidential client

Create a disposable realm named `infinyx-test` and a confidential OIDC client named `infinyx-web` with:

- Authorization Code flow enabled.
- Client authentication enabled.
- PKCE required with `S256`.
- Standard scopes limited initially to `openid`.
- Exact redirect URI: `https://app.infinyx.test/auth/callback`.
- Exact web origin: `https://app.infinyx.test`.
- No wildcard redirect URIs or wildcard web origins.
- No implicit flow, password grant, or direct access grants.
- A generated test-only client secret, injected at runtime and never stored in Git.

Use a local-only HTTPS certificate authority for the test hostnames (for example, `keycloak.infinyx.test` and `app.infinyx.test`) and explicitly trust that CA in the test runtime. Do not weaken TLS verification or change the production HTTPS requirements to accommodate local testing.

## 4. Application configuration mapping

The BFF configuration must use the exact issuer advertised by Keycloak discovery metadata. Expected shape:

- `issuer`: `https://keycloak.infinyx.test/realms/infinyx-test`
- `clientId`: `infinyx-web`
- `clientSecret`: runtime-injected test secret
- `publicOrigin`: `https://app.infinyx.test`
- `redirectUri`: `https://app.infinyx.test/auth/callback`

The issuer value above is a proposed local hostname, not a provisioned or verified endpoint. Discovery metadata must report the same issuer byte-for-byte, and authorization, token, and JWKS endpoints must all use HTTPS. The current BFF rejects non-HTTPS provider endpoints.

## 5. Internal identity mapping

Authentication must not silently create an INFINYX account. Before a synthetic test login, provision an explicit test mapping in the disposable database:

- OIDC issuer = the exact configured Keycloak issuer.
- OIDC subject = the synthetic user's stable Keycloak `sub`.
- Internal user ID = a pre-created synthetic INFINYX user with active account-security and external-identity lifecycle rows.

Unknown, suspended, disabled, or revoked identities must continue to fail closed. No tenant membership or elevated role is inferred from Keycloak group names or arbitrary token claims. Tenant roles remain authoritative in INFINYX PostgreSQL.

## 6. Required verification before any runtime activation

1. Discovery metadata issuer equality and HTTPS endpoint enforcement.
2. Authorization Code + PKCE S256 round trip; reject missing, wrong, or replayed state, nonce, and verifier.
3. Validate ID-token signature, issuer, audience, authorized party where applicable, expiry, issued-at/not-before, and nonce using the maintained OIDC library.
4. Rotate the Keycloak realm signing key and verify JWKS refresh behavior, unknown-kid handling, and bounded cache behavior.
5. Reject duplicate callback parameters, provider errors, issuer mismatch, open redirects, and unexpected callback paths.
6. Verify session creation only for an active, explicitly mapped internal identity.
7. Verify logout revokes the local session first; upstream refresh-token revocation remains best effort.
8. Verify refresh-token rotation, concurrent refresh reservation, provider outage, and ambiguous persistence failure fail closed.
9. Verify secure host cookies, same-origin CSRF checks, no-store responses, request/body limits, and redacted logs.
10. Run against disposable PostgreSQL using the intended non-owner, non-superuser, NOBYPASSRLS application role.

Tests must distinguish mocked OIDC unit tests from a real local Keycloak integration run. A green mocked suite is not evidence that Keycloak interoperability has been verified.

## 7. Activation boundary

The current API does not mount the BFF and has no authenticated tenant business routes. Keep the existing runtime unchanged until the local integration evidence, startup/shutdown ownership, API route authorization, distributed rate limiting, secret handling, and independent security review are complete.

No provider configuration should be added to the default runtime as part of this document. Do not merge this draft, deploy it, or expose a public endpoint without a separate explicit Founder authorization.

## 8. Disposable interoperability harness

The repository now includes a repeatable, loopback-only harness:

- Run with `npm run test:keycloak` on a machine with Docker, OpenSSL, curl, and Node.js.
- The script starts the pinned Keycloak image with HTTPS bound only to `127.0.0.1:18443`, generates a one-day local self-signed certificate, and trusts it only for the test Node process and curl requests.
- It creates a disposable realm, confidential client, and synthetic user with random credentials generated at runtime. The generated client secret is read back from the local Keycloak Admin API and is never written to the repository.
- The integration test calls the production `discoverOidcClient` implementation, verifies exact issuer and HTTPS metadata, then completes a real browser-form Authorization Code flow with PKCE S256 and validates state, nonce, ID-token claims, and Bearer token response.
- A shell trap removes the container and temporary certificate/credential files on exit. The container port is published on loopback only.
- CI runs this harness as a separate `Keycloak OIDC Interoperability` job. This is a real Keycloak protocol interoperability test, distinct from mocked unit tests.

**Explicit scope limit:** this harness does not yet verify PostgreSQL-backed session persistence, INFINYX internal-user mapping, refresh-token rotation, logout, key rotation/JWKS rollover, or the full mounted API lifecycle. Those remain separate integration and production-readiness gates. A successful harness run must not be described as production readiness or release approval.


## 9. Verified CI evidence — 2026-12-05

- Exact source SHA: `9391e5936015c29e5ba39c7d02e279412c86cc5a`.
- Push workflow run `47464739534`: completed successfully, **9/9 jobs passed**.
- Pull-request workflow run `47464747345`: completed successfully, **9/9 jobs passed**.
- In both runs, the disposable real-Keycloak OIDC interoperability job passed. Its log confirms the pinned Keycloak image digest was pulled and the Authorization Code + PKCE S256 integration test passed (1 test).
- The same runs passed PostgreSQL RLS integration, dependency audit, Node 22 full verification on Ubuntu/macOS/Windows, and Node 24 security-focused verification on all three operating systems.
- This evidence applies only to the exact SHA and test scope above. It does not cover the separately listed persistence, internal identity mapping, refresh, logout, key rollover, mounted API lifecycle, or production-readiness gates.


## 10. Real BFF + PostgreSQL session lifecycle — verified 2026-12-05

- Extended the disposable Keycloak integration test to provision a synthetic internal INFINYX user and external-identity mapping in an ephemeral PostgreSQL 16 database.
- The test creates the production createSecurityBffMiddleware(...) against a real discovered Keycloak client, mounts it in Express, and drives the actual /auth/login and /auth/callback routes through Keycloak's browser login form.
- It verifies the callback creates a durable web_sessions row, /auth/session resolves the authenticated internal user and CSRF token, and logout revokes the persisted session and returns the browser to an anonymous session.
- The test forces the persisted access token into the refresh window and calls the production getSessionAccessToken(...) path against Keycloak's real refresh endpoint. It verifies a fresh access token is returned and the encrypted token bundle is persisted with the durable refresh reservation cleared.
- CI now provisions a disposable PostgreSQL 16 service, applies the repository migrations, then runs the pinned loopback-only Keycloak harness. No external provider account, paid service, cloud resource, or public endpoint is used.
- Exact tested source SHA: 3b6495565fbef28116e628bb6001f29ef94c8235.
- Push workflow run 47465381671: completed successfully, 9/9 jobs passed. The Keycloak job log reports 2 tests passed, including the real BFF/PostgreSQL login, session persistence, refresh, and logout lifecycle.
- The preceding integration-only head 6faa3b00496d08db0e3b92a714c982fb5b363de1 also passed 9/9 in run 47465335367; its BFF lifecycle test covered durable session creation, session lookup, and logout.
- This remains private integration evidence. It does not cover production key management/rotation, JWKS rollover, multi-instance behavior, authenticated business API routes, production Postgres roles/TLS, distributed rate limiting, staging, or a full independent security review. No production readiness or release approval is implied.


## 11. Protected API composition and session-auth boundary — implementation added 2026-12-05

- Added `src/api/authenticated-app.ts` as an explicit, dependency-injected composition factory. It creates the real OIDC BFF middleware, a PostgreSQL-backed session store, CSRF/session authentication middleware, and mounts a supplied Express router behind authentication at `/api`.
- The factory does not bind a listener, create infrastructure, load credentials, or take ownership of the caller's PostgreSQL pool/server lifecycle. The default `src/server.ts` / default API app remains unchanged and does not activate this factory.
- The API resource audience is a required independent input (`apiAudience`); it is deliberately not inferred from the OIDC web client ID.
- The Keycloak interoperability test now builds its application through this factory, then exercises the real login/callback/session/refresh/logout flow and a protected router. It verifies anonymous access is rejected, the internal principal is exposed only after a persisted session is authenticated, mutation requests require exact Origin plus the synchronizer CSRF token, and revoked sessions cannot access protected routes.
- Added middleware-focused tests for absent/duplicate cookies, CSRF rejection and acceptance, generic database failure responses, and expired sessions. Principal expiry is capped by the earlier of refreshed idle expiry and absolute expiry; issuer and subject claims are validated before trust is established.
- The latest source changes are awaiting GitHub Actions verification. Do not treat this implementation as tested until the latest exact branch head completes CI successfully.
- This is an opt-in composition seam, not production activation. Business API routes, production secret management, distributed rate limiting, production database roles/TLS, multi-instance behavior, privacy/retention, operations, staging, and independent security review remain open gates.


## 12. Protected API composition and shared rate limiting — exact source verification

- `src/api/authenticated-app.ts` now provides an opt-in composition factory for the real OIDC BFF, PostgreSQL web-session authentication, and a supplied Express router mounted under `/api`. The factory does not bind a listener or own the caller's pool/secrets. The default server entry point remains unchanged and does not activate this factory.
- The API audience is explicit and distinct from the OIDC web client ID. The session-auth middleware requires one unambiguous host-only session cookie, an active persisted session, exact configured Origin plus the synchronizer token for unsafe methods, and applies the shared no-store/security headers. The protected JSON parser runs after authentication and CSRF validation.
- Added migration `022_api_rate_limit_counters.cjs` and a shared `PostgresRateLimitStore` for the authenticated app. It implements atomic fixed-window counters across app instances, persists keyed HMAC-SHA-256 digests rather than raw client identifiers, saturates safely, and removes expired rows in bounded batches with a race-safe expiry recheck. Every instance must receive the same dedicated 32-byte HMAC secret; production secret delivery/rotation and DB grants remain operational gates.
- Exact source/test SHA `78c838972f5c6bc44771bcc7f2aeb6d8ab5944f9` passed push CI run `47467776236`: **9/9 jobs passed**. The dedicated Keycloak job log confirms **2/2 tests passed** through the authenticated app factory, including real Keycloak login/callback, PostgreSQL session persistence, refresh, protected API/CSRF checks, logout, and revoked-session denial.
- PostgreSQL integration job completed **3 test files / 9 tests passed**, including shared rate-limit counter concurrency, cross-instance visibility, expiry, decrement/reset, and bounded cleanup. Node 22 full verification passed on Ubuntu/macOS/Windows; Node 24 security-focused verification passed on all three platforms; dependency audit passed.
- Pull-request CI for the exact source SHA was still pending at the time this evidence was recorded. No PR-event green claim is made until that workflow completes.
- These are private validation results only. The default runtime is not activated, no authenticated business routes are defined, and production readiness remains blocked on production DB role/TLS/backups, external secret manager and coordinated HMAC/session key rotation, distributed operations/monitoring, privacy/retention, incident response, independent security review, controlled staging, and separate Founder release approval.


## 13. Latest branch-head verification including this evidence update

- Source/test SHA `78c838972f5c6bc44771bcc7f2aeb6d8ab5944f9` is the tested implementation state; the current branch head `7aec7a9d369b104ba46b7cbabb441c97d27bbbac` adds only documentation updates after that source SHA.
- Push CI run `47467976537` completed successfully on the exact branch head: **9/9 jobs passed**.
- Pull-request CI run `47467982581` completed successfully on the exact branch head: **9/9 jobs passed**.
- Both workflows passed PostgreSQL RLS/session/rate-limit integration, dependency audit, Node 22 full verification on Ubuntu/macOS/Windows, Node 24 security-focused verification on Ubuntu/macOS/Windows, and the disposable real Keycloak + PostgreSQL BFF interoperability job.
- The Keycloak job log confirms 2/2 tests passed; the PostgreSQL integration job confirms 3 test files / 9 tests passed. This remains private validation, not production readiness or release approval.
