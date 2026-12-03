# OIDC Verifier Library Migration v1

Status: implementation gate; no runtime behavior changes.

## Goal

Replace the hand-written JWT/JWKS verification code in `src/api/keycloak-auth.ts` with a maintained JOSE implementation. The application must continue to fail closed when OIDC is not configured or token verification fails.

## Dependency and lockfile gate

- Add the selected JOSE package as a production dependency using a reviewed, currently supported release.
- Regenerate and commit `package-lock.json` with the repository's supported Node/npm toolchain.
- Do not edit the lockfile by hand or change CI from `npm ci` to a non-deterministic install.
- Record the package version and verify the installed package's Node.js engine compatibility with the project's Node >=22.12 requirement.
- Run the dependency security audit after lockfile generation.

## Verification contract

The replacement must validate, using library-supported APIs:

1. Exact configured issuer.
2. Configured API audience; no implicit audience fallback.
3. RS256 only until a separately reviewed algorithm policy authorizes another algorithm.
4. Signature using issuer discovery and JWKS, with bounded network timeouts and safe key rotation.
5. Required expiration and bounded clock tolerance; validate `nbf` and reject future `iat`.
6. Non-empty subject.
7. Access-token use appropriate for the configured Keycloak realm; do not accept an ID token merely because its signature is valid.
8. No token-controlled remote key URLs or algorithm negotiation.
9. Generic authentication failures and no token/claim/secret logging.

Do not assume or invent an `azp`, client ID, token `typ`, role claim, or resource-role mapping. Add those checks only after the deployment token contract supplies the exact expected values and tests demonstrate real Keycloak token shape.

## Principal and authorization boundary

- Preserve the immutable minimal verified identity `(iss, sub)`.
- Resolve that identity through a trusted host principal directory before using an internal principal ID.
- A valid access token does not itself grant diagnostics or other capabilities.
- Keep capability authorization separate, current, scope-bound, field-limited, and fail-closed.
- Never accept a caller-provided principal ID as authenticated identity.

## Required regression tests

Retain or replace existing coverage for valid signatures, invalid signatures, issuer/audience mismatch, expiry, not-before, future issued-at, missing subject, malformed compact JWT, malformed base64url, duplicate JSON keys, unsupported algorithms, weak or ambiguous signing keys, unknown `kid`, key rotation, discovery/JWKS failures, and immutable principal output.

Add integration tests for the actual library adapter and the exact access-token contract supplied by the deployment. Include ID-token rejection only when the chosen library and configured token profile provide a reliable, tested distinction.

## Completion gates

- Typecheck, build, unit/API tests, process tests, and dependency audit pass.
- CI completes on Ubuntu, Windows, and macOS.
- Independent security review examines the library adapter and the configured Keycloak token profile.
- ENG-002 criteria 53, 55, and 56 remain NOT PROVEN until the required identity mapping, authorization wiring, evidence, and independent audit are complete.

This document does not enable authentication, configure Keycloak, approve a deployment, or authorize merge/release/runtime activation.
