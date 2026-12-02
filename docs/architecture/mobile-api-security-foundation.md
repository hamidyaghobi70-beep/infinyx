# Mobile API Security Foundation

**Status:** Proposed  
**Scope:** Android and iOS clients connecting to the server-hosted INFINYX Core Engine  
**Release rule:** This document is a design baseline, not evidence that the controls are implemented.

## 1. Context

The current server foundation exposes only `GET /health`. It has no business API, identity provider integration, authentication, authorization, tenant isolation, durable audit, or production deployment controls. It must not be exposed publicly.

Android and iOS are required clients for the first Core Engine release. Both connect to a server-hosted engine over a versioned HTTPS API. Running the Node.js engine locally on either mobile platform is out of scope.

## 2. Proposed API boundary

- Put all mobile-facing business routes under `/api/v1`.
- Treat the API contract as the compatibility boundary; mobile clients must not depend on internal module paths or implementation details.
- Define request and response schemas, validation, stable error codes, pagination rules (when needed), and compatibility policy before implementing each business operation.
- Keep liveness separate from readiness. A successful liveness response must not imply that business services or dependencies are ready.
- Return a request/correlation identifier in responses and structured logs. Never include credentials or bearer tokens in logs.

No business endpoint is specified in this proposal because the first mobile user workflow has not yet been approved.

## 3. Proposed mobile authentication model

Use a provider-neutral OpenID Connect (OIDC) identity integration with OAuth 2.0 Authorization Code flow and PKCE for native public clients.

Requirements:
- Android and iOS are public clients; do not embed a client secret in either app.
- The server validates issuer, audience, signature, expiry, nonce/state as applicable, and allowed signing algorithms using trusted provider metadata and keys.
- Access tokens are short-lived and scoped to the intended API audience.
- Refresh-token use, if enabled, must use rotation and replay detection/revocation supported by the identity provider.
- Store credentials only in platform-protected storage (Android Keystore-backed storage and iOS Keychain); never in plain preferences, logs, analytics, crash reports, or source control.
- Define sign-out, session expiry, refresh failure, token revocation, account disablement, and lost-device behavior.
- Enforce authorization on the server for every protected operation. Client-side checks are only UX and never security boundaries.
- Fail closed when identity validation or authorization cannot be completed.

The identity provider, account recovery policy, MFA requirements, and exact token/session lifetimes remain open product/security decisions. Do not select a provider or invent credentials as part of implementation.

## 4. Transport and abuse controls

Before any public exposure:
- Require HTTPS with modern TLS at the deployment edge; reject cleartext API traffic in production mobile builds.
- Define trusted proxy boundaries explicitly; do not enable blanket proxy trust.
- Replace process-local-only abuse controls with deployment-appropriate shared rate limits and endpoint-specific quotas.
- Bound request sizes, parsing depth, execution time, and pagination.
- Add security headers where applicable and strict CORS only for browser clients (native apps do not rely on CORS).
- Keep secrets in an approved secret-management mechanism with rotation; never commit them.
- Add durable security audit events for authentication and privileged actions, without recording tokens or unnecessary personal data.
- Define monitoring, alerting, backup/restore, incident response, and rollback procedures.

## 5. Android and iOS client requirements

Both clients must:
- Use the same published API contract and explicit minimum supported OS policy.
- Complete secure sign-in and sign-out, handle expired/revoked sessions, and avoid storing credentials in application logs or ordinary local storage.
- Handle loading, empty, validation, authorization, server, timeout, and offline/network-recovery states.
- Validate server certificates through the platform trust store; do not ship debug trust overrides in release builds.
- Include automated unit and integration tests plus reproducible release-build CI.
- Be tested against the release-candidate API for contract compatibility, session lifecycle, interrupted requests, and server-side authorization.

The cross-platform framework and native project structure are intentionally not selected here. That choice should follow a small repository/toolchain assessment and be recorded separately before app implementation.

## 6. Required implementation sequence

1. Approve the first mobile user workflow and its data sensitivity.
2. Select the identity provider and approve account recovery, MFA, and session policies.
3. Complete threat modeling and API contract design for that workflow.
4. Implement server-side authentication, authorization, audit, and shared abuse controls.
5. Implement the API and contract tests.
6. Select and build Android and iOS clients against the same contract.
7. Add Android and iOS CI build/test jobs and run device/OS compatibility tests.
8. Obtain independent security and architecture review.

## 7. Release gate

Core Engine must not be declared ready for release until:
- The production API security controls above are implemented and independently reviewed.
- Android and iOS release builds both pass their required CI and compatibility tests.
- Both apps demonstrate successful, secure end-to-end operation against the release-candidate server.
- Session expiry/revocation, authorization boundaries, network interruption, and API compatibility tests pass.
- No unresolved critical/high security findings remain.

This proposal does not authorize public exposure, deployment, release, or merging.
