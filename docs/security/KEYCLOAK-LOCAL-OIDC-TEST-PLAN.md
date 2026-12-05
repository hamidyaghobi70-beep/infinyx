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
