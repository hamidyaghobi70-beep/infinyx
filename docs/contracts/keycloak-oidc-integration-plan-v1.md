# Keycloak OIDC Integration Plan v1

Status: implementation plan; not an active authentication integration.

## Decision

INFINYX selects Keycloak as its OpenID Connect (OIDC) identity provider. The application will consume access tokens issued by a configured Keycloak realm. Keycloak is not deployed or configured by this change. No issuer, realm, client ID, secret, signing key, or production endpoint is assumed.

## Trust boundary

- Only a cryptographically verified access token from the configured issuer may establish an authenticated principal.
- A caller-supplied `principalId`, request header, username, email, or decoded-but-unverified JWT claim is never an identity credential.
- The API must fail closed when OIDC configuration is incomplete, discovery/JWKS validation fails, or a token is missing, malformed, expired, not-yet-valid, incorrectly signed, or has the wrong issuer/audience.
- Do not accept ID tokens as API bearer credentials. Validate access-token audience against the API resource identifier configured for this deployment.
- Never log bearer tokens, authorization headers, client secrets, private keys, or full token claims.

## Required deployment configuration

The following values must be supplied through the deployment environment or secret manager, not committed as environment-specific values:

- `OIDC_ISSUER_URL`: exact HTTPS issuer URL published by the chosen Keycloak realm.
- `OIDC_AUDIENCE`: API audience/resource identifier expected in access tokens.
- `OIDC_ALLOWED_ALGORITHMS`: a deployment-controlled allowlist; production policy must not permit `none` or algorithm selection based solely on token input.
- `OIDC_REQUIRED_SCOPES`: API scopes required for protected routes.
- Optional explicit role-claim mapping for realm roles and/or the dedicated API client's resource roles.

No client secret is needed for local JWT verification of bearer access tokens. If a later confidential-client flow is introduced, its secret belongs in a secret manager and must never be committed.

## Validation requirements

The implementation must use a maintained JOSE/OIDC library and the issuer's discovery document/JWKS endpoint. It must:

1. Require HTTPS outside explicitly isolated local tests.
2. Resolve discovery metadata from the configured issuer and verify that the metadata issuer exactly matches it.
3. Restrict signing algorithms to an explicit server-side allowlist.
4. Verify the signature using issuer JWKS, supporting safe key rotation and bounded cache behavior.
5. Require and validate exact issuer, API audience, expiration, and a non-empty subject. Validate `nbf` and `iat` when present, with bounded clock tolerance. The verifier does not require `nbf` or `iat` to be present unless a separately approved issuer-specific contract says otherwise.
6. Reject ID-token-only claims/flows and reject tokens without the API audience.
7. Map identity to the immutable pair `(iss, sub)`; do not use email or display name as a stable principal key.
8. Map roles/scopes only from explicitly configured, documented Keycloak claims. Unknown roles grant nothing.
9. Construct a trusted principal in server middleware; downstream authorization must consume that principal, not request-provided identity fields.
10. Return generic 401/403 responses without exposing token-validation internals.

## Authorization boundary

Authentication and authorization remain separate. A valid Keycloak token proves the token's issuer-bound subject; it does not automatically grant diagnostics, audit, or resource capabilities. Each capability must be authorized against the existing field/operation/scope matrix, with expiry and revocation/freshness rules. Missing authorization adapters deny access.

`OIDC_REQUIRED_SCOPES` is a deployment policy input, not a cryptographic JWT-verification rule. The verifier extracts the space-delimited `scope` claim into the trusted principal but does not itself enforce route-specific required scopes. The host route/authorization policy must compare the principal's scopes with the configured required-scope set and deny when any required scope is absent. Until that policy is wired and tested on the actual protected-route path, scope enforcement remains NOT PROVEN; do not treat successful token verification as scope authorization.

## Tests required before enabling the integration

- Valid signed access token for the configured issuer and API audience.
- Wrong issuer, wrong audience, invalid signature, unsupported algorithm, missing subject.
- Expired and not-yet-valid tokens; bounded clock tolerance.
- ID token presented as API credential.
- Missing bearer token, malformed authorization header, duplicate/ambiguous credentials.
- Unknown role and role from an untrusted claim location.
- Route/authorization-policy tests prove every configured `OIDC_REQUIRED_SCOPES` value is required, a missing individual scope is denied, and a token with no scope is denied for scoped routes. These tests belong at the host authorization boundary, not only in the standalone JWT verifier.
- JWKS unavailable, unknown key ID, key rotation, stale cache behavior.
- Production configuration rejects HTTP issuer URLs and incomplete settings.
- No token or secret appears in logs or error responses.
- Middleware integration proves protected routes reject unauthenticated requests and that a caller cannot choose another principal by supplying a header or body field.

## Delivery sequence

1. Add validated OIDC configuration and an explicit disabled/unconfigured state that protects routes by default.
2. Implement the Keycloak-compatible OIDC verifier and trusted-principal middleware using a maintained JOSE library.
3. Add role/scope mapping and connect it to the existing authorization ports; never silently grant defaults.
4. Add the tests above and run typecheck, build, unit/API tests, process tests, and dependency audit in CI.
5. Configure a non-production Keycloak realm and verify issuer, audience, roles, key rotation, and revocation behavior using deployment-provided values.
6. Obtain independent review before treating ENG-002 identity criteria as proven.

## Current limitations

This plan alone does not implement authentication, authorize any request, deploy Keycloak, configure a realm/client, or close ENG-002 criteria 53, 55, or 56. Criteria remain NOT PROVEN until implementation, automated evidence, and independent audit are complete.
