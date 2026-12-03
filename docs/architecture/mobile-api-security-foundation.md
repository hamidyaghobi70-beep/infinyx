# Mobile API Security Foundation

**Status:** Proposed  
**Scope:** Android and iOS clients connecting to the server-hosted INFINYX Core Engine  
**Release rule:** This document is a design baseline, not evidence that the controls are implemented.

## 1. Context

The current server foundation exposes only `GET /health`. It has no business API, identity provider integration, authentication, authorization, tenant isolation, durable audit, or production deployment controls. It must not be exposed publicly.

Android and iOS are required clients for the first Core Engine release. Both connect to a server-hosted engine over a versioned HTTPS API. Running the Node.js engine locally on either mobile platform is out of scope.

## 2. First mobile workflow: read-only dashboard

**Recommendation:** Start with secure sign-in followed by a read-only dashboard showing the authenticated account and high-level Core Engine service status.

This is the smallest useful end-to-end mobile workflow: it validates identity, session handling, API compatibility, and server connectivity on both platforms without introducing risky write operations or exposing unfinished module-management controls.

Proposed v1 capabilities:
- Sign in and sign out securely.
- Display the authenticated user's basic account identity.
- Display a high-level Core Engine status with a server-generated update time.
- Provide clear loading, empty, unavailable, unauthorized, and retry states.
- Do not provide module start/stop, configuration changes, agent execution, or other write actions in v1.

Do not display per-module health or operational claims until the server has a defined module lifecycle/status model and reliable source of truth. The existing `GET /health` endpoint is only a liveness signal; it must not be presented as proof that business services are ready.

### Candidate API contract

All routes are proposals and must receive reviewed request/response schemas and tests before implementation.

- `GET /api/v1/me`: return the authenticated principal's minimum necessary profile fields.
- `GET /api/v1/dashboard/summary`: return a minimal dashboard summary, including a clearly defined Core Engine service state and server-generated timestamp, only after a reliable readiness/status source is implemented.

Both endpoints require authentication. The server derives the principal from the validated session/token; clients must not submit a user or tenant identifier to choose whose data is returned. Authorization and tenant scoping are enforced server-side. Responses must use stable error codes and include a request/correlation identifier. Avoid returning internal infrastructure details, secrets, stack traces, or unnecessary personal data.

The exact status vocabulary (for example, `ready`, `degraded`, `unavailable`) and its mapping to actual server dependencies must be defined in the API contract; do not infer readiness from process liveness alone.

## 3. Proposed API boundary

- Put all mobile-facing business routes under `/api/v1`.
- Treat the API contract as the compatibility boundary; mobile clients must not depend on internal module paths or implementation details.
- Define request and response schemas, validation, stable error codes, pagination rules (when needed), and compatibility policy before implementing each business operation.
- Keep liveness separate from readiness. A successful liveness response must not imply that business services or dependencies are ready.
- Return a request/correlation identifier in responses and structured logs. Never include credentials or bearer tokens in logs.

## 4. Proposed mobile authentication model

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

### Identity-provider decision gate

**No identity provider has been selected or approved.** Keep the application and API integration provider-neutral until a documented comparison and explicit decision are complete.

**New product constraint: no subscription or paid identity-provider plan for the initial phase.** Prefer a solution with no recurring identity-provider subscription. Any infrastructure, hosting, email/SMS delivery, domain, support, or usage charges must be disclosed separately; “open source” or “free tier” does not mean zero total cost. Do not incur charges or create a paid account without explicit approval.

Evaluate candidates against the same criteria:
- Standards support: OIDC discovery, Authorization Code + PKCE for native apps, JWKS/key rotation, audience and issuer validation.
- Session security: short-lived access tokens, refresh-token rotation/reuse detection, revocation, logout, and account disablement behavior.
- Account protection: MFA options, recovery flows, abuse protections, and administrative controls.
- Cost at the expected scale: recurring subscription, monthly active user limits, feature gates, overage charges, and required hosting/operations.
- Operational fit: who owns hosting, database reliability, upgrades, backups, monitoring, and incident response.
- Portability: standards-based integration, export/migration options, and effort required to change providers.
- Developer fit: Android/iOS SDK quality, test environments, documentation, and server-side validation support.

#### Candidate assessment under the free-first constraint

| Candidate | Free-first assessment | Cost/operations caveat |
|---|---|---|
| Keycloak | Strongest candidate when avoiding a vendor subscription is the priority; open-source and self-hostable. | Requires compute, database, backups, upgrades, monitoring, TLS, and an accountable operator. It is not automatically free to run reliably. |
| Auth0 | Could be considered for a limited prototype if its currently available free plan includes all required features and usage. | Free-plan limits and feature availability can change; production suitability, MFA, support, and overages must be verified before relying on it. Do not assume it will remain free at scale. |
| Supabase Auth | Could be considered if its current free plan covers the required authentication features and expected usage. | Quotas, project availability/pausing behavior, MFA and advanced features, and platform dependency need verification. Hosting beyond the free allowance may incur charges. |

**Provisional direction:** Evaluate Keycloak first as the no-subscription candidate, but only proceed if a suitable existing development/test host and a responsible operator are available without new spending. In parallel, verify the live free-plan limits of Auth0 and Supabase Auth as fallback candidates. Do not choose a provider solely because a marketing page says “free”.

Before approval, record:
- Expected active users and authentication volume.
- Required MFA methods and account recovery policy.
- Token lifetime, refresh, revocation, and account-disablement requirements.
- Data residency and privacy requirements.
- Exact free-plan quotas and feature availability, with date and source.
- Hosting, database, email/SMS, backup, monitoring, and support costs.
- Migration/export path and operational owner.

The decision record must include evidence for each criterion, operational ownership, known trade-offs, and explicit approval before provider-specific implementation begins. Do not create a provider account, configure production identity, or invent credentials as part of this proposal.


### No-hosting-yet development plan

The project currently has no server or hosting account allocated for this work. Therefore, do not assume that a hosted identity provider can be integrated with a reachable Core Engine API today.

Proceed in cost-free local development stages:
1. Keep the API contract and authentication adapter provider-neutral.
2. Implement and test API handlers locally, bound to loopback during development; do not expose the development server to the public internet.
3. Use a clearly isolated test identity adapter or deterministic test principals only in automated tests. It must be impossible to enable this adapter in production builds or production configuration.
4. Build Android and iOS clients against a local mock API/contract fixture, so navigation, dashboard states, error handling, and API serialization can be developed before hosting exists.
5. Keep real OIDC sign-in and end-to-end remote connectivity behind a configuration boundary until a provider and reachable HTTPS environment are approved.
6. Reassess hosting only when a release-candidate integration environment is needed. Compare free allowances, resource limits, sleep/idle behavior, data persistence, region, TLS/custom-domain requirements, backup/export, and overage billing before selecting anything.

A free hosting allowance is not a production availability commitment. Do not put real user data, production credentials, or sensitive Core Engine workloads on an unreviewed free-tier service. Do not claim end-to-end mobile-to-server functionality until both native clients have been tested against a reachable secured release-candidate API.

No hosting provider, cloud account, paid plan, public endpoint, or deployment is selected or authorized by this plan.

## 5. Transport and abuse controls

Before any public exposure:
- Require HTTPS with modern TLS at the deployment edge; reject cleartext API traffic in production mobile builds.
- Define trusted proxy boundaries explicitly; do not enable blanket proxy trust.
- Replace process-local-only abuse controls with deployment-appropriate shared rate limits and endpoint-specific quotas.
- Bound request sizes, parsing depth, execution time, and pagination.
- Add security headers where applicable and strict CORS only for browser clients (native apps do not rely on CORS).
- Keep secrets in an approved secret-management mechanism with rotation; never commit them.
- Add durable security audit events for authentication and privileged actions, without recording tokens or unnecessary personal data.
- Define monitoring, alerting, backup/restore, incident response, and rollback procedures.

## 6. Android and iOS client requirements

Both clients must:
- Use the same published API contract and explicit minimum supported OS policy.
- Complete secure sign-in and sign-out, handle expired/revoked sessions, and avoid storing credentials in application logs or ordinary local storage.
- Handle loading, empty, validation, authorization, server, timeout, and offline/network-recovery states.
- Validate server certificates through the platform trust store; do not ship debug trust overrides in release builds.
- Include automated unit and integration tests plus reproducible release-build CI.
- Be tested against the release-candidate API for contract compatibility, session lifecycle, interrupted requests, and server-side authorization.

The cross-platform framework and native project structure are intentionally not selected here. That choice should follow a small repository/toolchain assessment and be recorded separately before app implementation.

## 7. Required implementation sequence

1. Confirm the proposed read-only dashboard as the first mobile workflow.
2. Evaluate zero-subscription identity options and verify exact free-tier limits, operating costs, and operational ownership; approve one provider before provider-specific implementation.
3. Complete threat modeling and API contract design for the dashboard workflow.
4. Implement server-side authentication, authorization, audit, and shared abuse controls.
5. Implement readiness/status semantics, the API, and contract tests.
6. Select and build Android and iOS clients against the same contract.
7. Add Android and iOS CI build/test jobs and run device/OS compatibility tests.
8. Obtain independent security and architecture review.

## 8. Release gate

Core Engine must not be declared ready for release until:
- The production API security controls above are implemented and independently reviewed.
- Android and iOS release builds both pass their required CI and compatibility tests.
- Both apps demonstrate successful, secure end-to-end operation against the release-candidate server.
- Session expiry/revocation, authorization boundaries, network interruption, and API compatibility tests pass.
- No unresolved critical/high security findings remain.

This proposal does not authorize public exposure, deployment, release, or merging.
