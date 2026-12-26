# RINOVYX — ZITADEL OIDC Integration Readiness

**Status:** Provider-neutral OIDC implementation is present; ZITADEL protocol interoperability is not yet verified against a live ZITADEL instance.  
**Scope:** Authentication provider compatibility and MFA assurance; no account provisioning, secret values, or production activation.

## Decision

Keep the existing server-side OIDC BFF and PostgreSQL session model. Do not replace it with a custom password system or trust identity-provider roles as RINOVYX tenant authorization.

ZITADEL documents Authorization Code with PKCE and recommends PKCE with S256. Its discovery endpoint is hosted at `https://<instance-domain>/.well-known/openid-configuration`. The current RINOVYX BFF already requires HTTPS metadata/endpoints, exact issuer matching, Authorization Code, state, nonce, and PKCE S256.

Official references:
- https://zitadel.com/docs/guides/integrate/login/oidc/login-users
- https://zitadel.com/docs/guides/integrate/login/oidc/oauth-recommended-flows
- https://zitadel.com/docs/apis/openidoauth/endpoints

## Client registration contract

When the final staging hostname exists, configure one confidential **Web** application in ZITADEL:

- Flow: Authorization Code.
- Client authentication: confidential client with a server-held client secret.
- PKCE: enabled, method S256.
- Scope: `openid`; add `profile email` only if a reviewed application requirement needs those claims.
- Redirect URI: exact final staging origin plus `/auth/callback`.
- Post-logout redirect: only the exact callback URI implemented and registered for the BFF.
- Issuer: copy the exact `issuer` value from discovery metadata; do not append or remove a path or slash by assumption.
- Keep the client secret only in the host secret manager. Never place it in Git, a pull request, test fixture, or chat.

The final Render service hostname is not yet provisioned. Do not register a guessed callback or activate the BFF until the real hostname and exact redirect URI are known.

## Claim compatibility assessment

ZITADEL's current claims reference states that its ID token can contain `acr`, `amr`, `auth_time`, `aud`, `azp`, `iss`, and `sub`. Its documented `amr` example is `pwd mfa`; `auth_time` is a Unix timestamp. The reference currently lists the `acr` example and description as TBA.

Official reference: https://zitadel.com/docs/apis/openidoauth/claims

RINOVYX implementation facts:

- The BFF maps a trusted external identity by the exact `iss` and `sub` pair to a pre-existing internal user. An unknown external identity does not silently create an account.
- The API audience is configured independently from the web client ID. The configured API audience must actually be present in the relevant verified token's `aud` claim.
- The MFA parser accepts `amr` as either an array or a space-delimited string, and requires a valid `auth_time` and non-empty `acr`.
- Platform-finance step-up additionally requires the exact configured `acr`, the configured `amr` value, and a recent `auth_time`. The current test policy uses an internal example ACR; it is not evidence that ZITADEL emits that value.

**Important:** ZITADEL's documented `amr` semantics look compatible with the parser shape, but its exact `acr` value and behavior when the BFF requests `acr_values`, `prompt=login`, and `max_age=0` have not been verified against a real instance. Do not guess the ACR, weaken the exact-match check, or mark platform-finance MFA as accepted until a real MFA step-up token has been inspected and tested. If the provider cannot meet the required assurance contract, keep sensitive finance actions fail-closed and use a separately reviewed provider/assurance adapter.

ZITADEL project/organization role claims must not grant RINOVYX seller, tenant, platform, or finance permissions. Those remain governed by RINOVYX's own PostgreSQL membership and permission records.

## Required live interoperability checks

Before enabling authenticated staging traffic:

1. Fetch discovery metadata and verify exact issuer equality and HTTPS for authorization, token, JWKS, revocation, and logout endpoints when present.
2. Complete a real Authorization Code + PKCE S256 login and verify state, nonce, callback issuer, token signature, `iss`, `sub`, `aud`, `azp`, expiry, and internal identity mapping.
3. Verify that unknown, suspended, disabled, or revoked external identities fail closed.
4. Verify refresh-token rotation, durable session persistence, logout, local session revocation, and key/JWKS rollover.
5. Perform a real provider MFA step-up and inspect the resulting `acr`, `amr`, and `auth_time` values. Confirm the configured assurance policy accepts only the intended MFA event and rejects password-only, stale, future-dated, or mismatched-identity tokens.
6. Verify that tenant roles and platform permissions are still sourced only from RINOVYX's database.
7. Record the exact provider issuer, client metadata (never the secret), test SHA, and sanitized test evidence in the release packet.

## Current release boundary

- No ZITADEL client has been configured by this change.
- No provider secret or callback has been written to the repository.
- No live ZITADEL login or MFA step-up is claimed.
- Keycloak remains the currently tested OIDC interoperability provider in CI; that test does not certify ZITADEL.
- The BFF remains opt-in and is not activated by the default server entry point.
- No merge, deployment, live-money operation, or production identity migration is authorized by this document.
