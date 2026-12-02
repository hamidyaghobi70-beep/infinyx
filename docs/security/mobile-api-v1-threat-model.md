# Mobile API v1 Threat Model

**Status:** Proposed; implementation and independent review required  
**Scope:** Android and iOS clients, server-hosted Core Engine API v1, identity integration, and the read-only dashboard workflow  
**Out of scope:** Module control, configuration writes, agent execution, public deployment approval, and provider selection

This threat model is a design aid, not a security certification. It must be revisited when the identity provider, hosting topology, data classification, and operational owners are selected.

## 1. Assets to protect

- User identity and account attributes returned by `GET /api/v1/me`.
- Access and refresh credentials, authorization codes, PKCE material, and session state.
- Tenant boundaries and server-side authorization decisions.
- Integrity and freshness of the Core Engine status shown in the dashboard.
- API availability and operational capacity.
- Security audit records, request identifiers, signing keys, and application secrets.

## 2. Trust boundaries

1. **Mobile application boundary:** Android/iOS app code and platform-protected credential storage. Treat the device and client process as potentially compromised; never trust client-side authorization checks.
2. **Network boundary:** All traffic crosses an untrusted network. Require HTTPS/TLS for remote environments and reject cleartext production API traffic.
3. **Identity-provider boundary:** The identity provider authenticates users and issues protocol artifacts. The API must independently validate credentials and must not trust unverified client claims.
4. **API boundary:** The server validates input, authenticates the principal, authorizes each operation, applies quotas, and emits safe audit events.
5. **Core Engine/status boundary:** Dashboard status must come from an explicitly defined authoritative server-side source. Do not equate process liveness with service readiness.
6. **Operations boundary:** Secrets, signing-key configuration, logs, backups, deployment configuration, and administrative access require restricted ownership and review.

## 3. Threat scenarios and required controls

| Threat | Potential impact | Required controls and verification |
|---|---|---|
| Token theft from device, logs, analytics, or crash reports | Account takeover | Platform-protected storage; never log credentials; redact telemetry; short-lived audience-scoped access tokens; test storage and logging paths |
| Authorization-code interception or login CSRF | Session bound to wrong user or attacker | Authorization Code + PKCE; state and nonce validation; approved system-browser/platform auth session; negative protocol tests |
| Forged, expired, wrong-issuer, or wrong-audience token | Unauthorized API access | Server-side signature and claim validation using trusted metadata/JWKS; allowed algorithm policy; expiry/issuer/audience negative tests |
| Refresh-token replay or lost-device persistence | Persistent unauthorized session | If refresh tokens are used, rotation and reuse detection/revocation; documented device/session revocation; test replay and account disablement |
| Client-supplied user/tenant identifier | Cross-account data disclosure | Derive principal and tenant context server-side; reject client-selected identity scope; test cross-tenant access |
| Missing object/function authorization | Unauthorized data or operation access | Deny by default; authorization on every protected route; tests for unauthenticated, wrong-role, and wrong-tenant principals |
| API enumeration, brute force, or request flooding | Account compromise or service degradation | Shared deployment-appropriate rate limits; endpoint-specific quotas; bounded request size, parsing, execution time; monitoring and alerting |
| Malformed or oversized JSON | Resource exhaustion or parser failure | Strict schema validation; bounded body size/depth and field lengths; reject unknown or invalid shapes where appropriate; fuzz/boundary tests |
| Stale or misleading dashboard status | Incorrect operational decisions | Authoritative readiness model; freshness threshold; stale maps to `unknown`; liveness cannot imply readiness; tests for stale and missing observations |
| Sensitive information in errors or logs | Information disclosure | Stable safe error envelope; no stack traces/secrets/tokens; structured log redaction; automated log/error assertions |
| TLS downgrade or invalid certificate acceptance | Credential exposure or server impersonation | HTTPS-only remote API; platform trust validation; no release-build debug trust overrides; transport configuration tests |
| Secret or signing-key exposure | Forged tokens or system compromise | Approved secret storage, least privilege, rotation and key rollover procedures; no secrets in repository/build artifacts; secret scanning |
| Audit tampering or missing security events | Reduced detection and accountability | Durable access-controlled audit storage; record auth/session/security events without credentials; retention and access policy; integrity/availability tests |
| Dependency or build pipeline compromise | Malicious client/server artifacts | Dependency review and audit; pinned/reproducible build inputs where feasible; protected CI permissions; signed/restricted release artifacts |
| Excessive personal data in profile response | Privacy exposure | Data minimization; only approved fields in `/me`; privacy review; schema tests preventing accidental field expansion |

## 4. Security invariants

The implementation must preserve these invariants:

- No protected endpoint returns account data without successful server-side authentication and authorization.
- The authenticated principal is derived from validated credentials, never from a caller-selected identity field.
- Every protected operation applies authorization independently; a successful sign-in does not grant blanket access.
- Any uncertainty in token validation or authorization results in denial.
- No mobile client contains a confidential client secret or server-side signing secret.
- No credential appears in application logs, server logs, analytics, crash reports, support diagnostics, or source control.
- The dashboard reports `unknown` when status is absent or stale; it never infers readiness from `/health`.
- Production remote API traffic is encrypted and certificate validation is not bypassed.
- Abuse controls are effective across all server instances, not only within one process.
- Security-relevant events are durably recorded without recording bearer credentials.

## 5. Privacy and data minimization

For v1, return only the account attributes required to identify the signed-in user in the dashboard. Avoid exposing email unless its use is approved and its verification state is defined. Do not expose internal dependency names, hostnames, network topology, module internals, stack traces, or operational secrets through dashboard status or error responses.

Define data retention, user deletion/account disablement behavior, audit retention, and applicable privacy obligations before production use.

## 6. Required test plan

### Authentication and session
- Missing, malformed, expired, revoked, wrong-issuer, wrong-audience, and invalid-signature credentials are rejected.
- Authorization-code flow rejects invalid state/nonce and failed PKCE verification.
- Refresh-token rotation/reuse behavior is tested if refresh tokens are enabled.
- Sign-out, account disablement, and lost-device revocation invalidate access according to the approved policy.

### Authorization and tenant isolation
- Anonymous requests receive the documented 401 response.
- Authenticated but unauthorized requests receive the documented 403 response.
- A principal cannot retrieve another user's data by changing request parameters, headers, or identifiers.
- Authorization is enforced on every route, not only in the mobile UI.

### API robustness and abuse
- Invalid schema, oversized body, excessive nesting, and malformed content are rejected safely.
- Rate limits work across multiple server instances in the target deployment topology.
- Error responses contain no stack trace, secret, token, or sensitive internal detail.
- Request identifiers are present and are safe to expose to clients.

### Status correctness
- Missing or stale status returns `unknown`.
- Process liveness alone never yields `operational`.
- Status transitions and freshness thresholds match the documented authoritative source.

### Mobile platform
- Android credentials use Keystore-backed protected storage.
- iOS credentials use Keychain.
- Release builds reject cleartext API transport and contain no debug certificate bypass.
- Interrupted requests, offline recovery, session expiry, and revocation are tested on both platforms.

## 7. Decisions required before implementation

The following are open decisions and must not be silently assumed:

1. Identity provider and its verified feature/operating-cost assessment.
2. Account enrollment, MFA, recovery, account disablement, and support policy.
3. Access-token lifetime and whether refresh tokens are necessary.
4. Tenant model and exact authorization policy for the first dashboard.
5. Data classification, privacy jurisdiction, retention, and deletion requirements.
6. Authoritative Core Engine readiness/status source and freshness threshold.
7. Hosting topology, shared rate-limit mechanism, secret management, audit storage, monitoring, and operational owners.
8. Minimum supported Android/iOS versions and mobile framework.

## 8. Release-blocking criteria

Do not expose the API publicly or declare mobile security complete until:
- The open decisions above are resolved and documented.
- Authentication, authorization, tenant isolation, transport, abuse controls, secrets, and durable audit are implemented.
- Required server and Android/iOS tests pass.
- Independent security and architecture review finds no unresolved critical/high findings.
- Both apps demonstrate secure end-to-end operation against a release-candidate API.

This document authorizes no account creation, paid service, public endpoint, deployment, merge, or release.
