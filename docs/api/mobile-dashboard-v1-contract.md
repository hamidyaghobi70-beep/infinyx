# Mobile Dashboard API Contract v1 (Proposal)

**Status:** Proposed; not implemented  
**Applies to:** Android and iOS clients  
**Base path:** `/api/v1`  
**Transport:** HTTPS only outside loopback development  
**Compatibility:** Additive changes only within v1; breaking changes require a new version

This contract is a design artifact. It does not authorize public exposure, hosting, deployment, or release.

## 1. Common rules

- All protected endpoints require a valid access token in the `Authorization: Bearer` header.
- The API derives the principal from the validated token. A client must never select an account or tenant by sending an arbitrary subject/tenant identifier.
- The server performs authorization and tenant scoping on every request.
- JSON request/response bodies use UTF-8 and successful JSON responses use an `application/json` or `application/*+json` content type. Timestamps are RFC 3339 UTC strings.
- Dashboard response bodies are limited to 64 KiB; clients reject an explicitly oversized `Content-Length` or a body exceeding that limit.
- Responses include an opaque `request_id` for support correlation. It must not contain user data or credentials.
- Never log bearer tokens, refresh tokens, authorization codes, or secrets.
- Unknown fields in responses may be ignored by clients. Clients must handle unknown enum values safely.
- No endpoint in this first workflow performs writes or triggers module/agent execution.

## 2. Authentication boundary

Native apps are public OAuth/OIDC clients and must not contain a client secret. The intended sign-in flow is Authorization Code with PKCE using the system browser and an approved redirect mechanism.

The API must validate token signature using trusted issuer metadata/JWKS, issuer, audience, expiry and applicable token claims. It must reject malformed, expired, revoked (where supported), wrong-audience, or otherwise untrusted tokens. Authorization failures fail closed.

Provider, issuer, audience identifiers, redirect URIs, MFA policy, refresh-token policy, and account-recovery policy remain undecided and must be configured only after explicit provider approval.

## 3. GET /api/v1/me

Returns the minimum account identity needed by the dashboard.

### Success — 200

```json
{
  "data": {
    "subject": "opaque-provider-subject",
    "display_name": "Example User"
  },
  "request_id": "opaque-request-id"
}
```

Contract notes:
- `subject` is an opaque stable identifier; clients must not interpret it as an email address or expose it unnecessarily.
- `display_name` may be null if the identity source has no suitable display name.
- Do not return email, phone, roles, tenant identifiers, or other profile attributes unless a documented dashboard requirement justifies them.

### Errors

- `401 unauthenticated`: missing, invalid, expired, or revoked credential.
- `403 forbidden`: authenticated principal is not permitted to access the resource.
- `429 rate_limited`: endpoint-specific limit exceeded.
- `5xx service_error`: unexpected server-side failure.

## 4. GET /api/v1/dashboard/summary

Returns a high-level service status only after a reliable server-side status/readiness source has been designed and implemented. Until then, the endpoint must either be withheld or return `unknown`; it must never infer readiness from `GET /health`.

### Success — 200

```json
{
  "data": {
    "core_engine": {
      "state": "unknown",
      "observed_at": "2026-12-02T00:00:00Z"
    }
  },
  "request_id": "opaque-request-id"
}
```

Allowed `state` values:
- `ready`: all explicitly defined release-critical readiness checks passed at observation time.
- `degraded`: the service is responding but one or more explicitly defined non-fatal readiness checks are impaired.
- `unavailable`: a required service capability is known to be unavailable.
- `unknown`: no trustworthy status can currently be established.

The final readiness criteria, dependencies, freshness window, and transition rules must be documented before any state other than `unknown` is emitted. The response must not disclose internal hostnames, network topology, dependency names, stack traces, or infrastructure configuration.

### Errors

Use the same common error envelope and HTTP status mapping as `GET /api/v1/me`.

## 5. Common error envelope

```json
{
  "error": {
    "code": "unauthenticated",
    "message": "Authentication is required."
  },
  "request_id": "opaque-request-id"
}
```

Stable initial error codes:
- `unauthenticated`
- `forbidden`
- `rate_limited`
- `service_unavailable`
- `internal_error`

Messages are safe for end users and must not expose validation internals, secrets, stack traces, or infrastructure details. Clients should branch on HTTP status and stable `code`, not message text.

## 6. Client behavior requirements

- `401`: attempt the approved session renewal flow at most according to the provider/session policy; otherwise clear local session state and require sign-in.
- `403`: show an access-denied state; do not retry automatically.
- `429`: respect `Retry-After` when present and avoid tight retry loops.
- `5xx`, timeout, or network loss: show an unavailable state and offer a bounded manual retry.
- Unknown status enum or error code: fail safely and show a generic unavailable/error state.
- Do not persist dashboard status as if it were current; display the server observation time.

## 7. Contract test requirements

Before implementation is considered complete, automated server and client contract tests must cover:
- Missing, malformed, expired, wrong-issuer, and wrong-audience credentials.
- Authorization isolation: one principal cannot retrieve another principal's account data.
- Correct response schema and RFC 3339 timestamps.
- Unknown enum/error handling by both mobile clients.
- `unknown` status behavior when no readiness source exists.
- Rate limiting and safe error envelopes.
- Request identifiers are present and contain no sensitive information.
- No dashboard endpoint triggers writes, module operations, or agent execution.

## 8. Open decisions

The following remain deliberately unresolved:
- Identity provider and issuer configuration.
- Account/tenant model and authorization policy.
- MFA, recovery, refresh-token, revocation, and session-lifetime policy.
- Exact Core Engine readiness criteria and authoritative status source.
- API deployment environment and public exposure controls.

No production credentials, provider account, hosting plan, or deployment is created or selected by this proposal.
