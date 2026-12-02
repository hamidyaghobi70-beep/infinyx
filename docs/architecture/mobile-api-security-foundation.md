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

**No identity provider has been selected or approved.** Keep the application and API integration provider-neutral until a documented comparison and explicit decision are complete. Keycloak, Auth0, and Supabase Auth may be evaluated as candidates; this list is not a selection or endorsement.

Evaluate each candidate against the same criteria:
- Standards support: OIDC discovery, Authorization Code + PKCE for native apps, JWKS/key rotation, audience and issuer validation.
- Session security: short-lived access tokens, refresh-token rotation/reuse detection, revocation, logout, and account disablement behavior.
- Account protection: MFA options, recovery flows, abuse protections, and administrative controls.
- Operational fit: hosting/maintenance responsibility, availability, backups, upgrades, monitoring, and incident response.
- Commercial fit: expected user scale, pricing model, usage limits, and cost predictability.
- Portability: standards-based integration, export/migration options, and the effort required to change providers.
- Developer fit: Android/iOS SDK quality, test environments, documentation, and server-side validation support.

The decision record must include evidence for each criterion, operational ownership, known trade-offs, and an explicit approval before provider-specific implementation begins. Do not create a provider account, configure production identity, or invent credentials as part of this proposal.

Account recovery policy, MFA requirements, and exact token/session lifetimes also remain open product/security decisions and must be approved before production use.


### Initial candidate comparison (research snapshot: 2026-12-02)

This comparison is an engineering assessment, not a provider approval. Verify plan entitlements and commercial terms again before procurement or production setup.

| Candidate | Strengths for INFINYX | Main trade-offs / risks | Best fit |
|---|---|---|---|
| Keycloak | Open-source, self-hosted OIDC provider; supports the authorization-code pattern used by native clients; control over identity deployment and data location. | INFINYX would own production hosting, database reliability, TLS/proxy configuration, upgrades, backups, monitoring, incident response, and high availability. This is a meaningful ongoing operational responsibility. | A team that explicitly wants self-hosting and has named people to operate identity infrastructure. |
| Auth0 | Managed identity service; official native-app guidance and Android/iOS SDKs for Authorization Code + PKCE; refresh-token rotation is available. Reduces the amount of identity infrastructure INFINYX must operate. | Ongoing vendor dependency and plan/MAU-based commercial limits. MFA and advanced security features vary by plan, so the exact required tier must be confirmed. Export/migration is possible but still requires planning and testing. | A team prioritizing delivery speed and lower identity-service operations, with an approved budget and vendor dependency. |
| Supabase Auth | Managed service with documented PKCE/OIDC flows, rotating refresh tokens, MFA options, and a published usage-based platform model. | Session-control features and other capabilities can be plan-dependent. It is most compelling when INFINYX also intends to adopt the wider Supabase platform; using it only as an identity service may introduce an additional platform dependency without using its broader value. | A team already choosing Supabase for its wider backend/data capabilities, or that values its integrated platform model. |

#### Provisional recommendation

Do not lock in a provider yet. Given that the current INFINYX repository does not show an established identity-operations team or an existing Supabase platform dependency, the sensible next evaluation is:

1. **Auth0 as the managed-service baseline**, to estimate the effort and cost of reducing identity operations.
2. **Keycloak as the self-hosted baseline**, but only if an accountable operator and ongoing maintenance capacity can be identified.
3. **Supabase Auth as a conditional option**, if a separate product decision establishes that INFINYX will use the wider Supabase platform.

This is a shortlist order for a proof-of-concept, not a final selection. Do not infer that Auth0 is approved or that its free tier is suitable for production. Before choosing, record expected monthly active users, required MFA methods, account recovery requirements, session/revocation needs, data residency constraints, support expectations, total operating cost, and migration/export plan.

#### Required proof-of-concept checks

Run the same non-production test plan against the shortlisted provider(s):
- Android and iOS Authorization Code + PKCE sign-in using the system browser; no embedded client secret.
- Server-side validation of issuer, audience, signature, expiry, and key rotation.
- Refresh-token rotation/reuse behavior and concurrent refresh handling.
- Sign-out, session revocation, account disablement, and lost-device response.
- MFA enrollment/challenge and account recovery flows appropriate to the approved policy.
- Provider outage behavior: protected API calls must fail closed and the apps must present a recoverable error.
- Export/migration feasibility and documented operational ownership.

No production account, credentials, tenant, or provider configuration is created by this evaluation.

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
2. Complete the identity-provider comparison and approve one provider, account recovery, MFA, and session policies.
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
