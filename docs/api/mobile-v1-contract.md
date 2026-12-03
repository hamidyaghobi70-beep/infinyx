# Mobile API v1 Contract (Proposal)

**Status:** Proposed; not implemented  
**Clients:** Android and iOS  
**Authentication:** Provider-neutral OIDC/OAuth 2.0 Authorization Code + PKCE  
**Scope:** Read-only account identity and Core Engine dashboard summary

This document defines a minimal compatibility contract for the first mobile workflow. It does not imply that these routes exist or that the server is ready for public access.

## 1. Contract principles

- All mobile business endpoints use the `/api/v1` prefix and HTTPS in any remotely accessible environment.
- Both mobile clients consume the same schemas and stable error codes.
- Every protected request is authenticated and authorized by the server. The server derives the principal from the validated credential; clients cannot choose an account or tenant by submitting an identifier.
- No access token, refresh token, credential, or sensitive personal data is logged.
- Responses include a server-generated timestamp where time is relevant and a request identifier for support/correlation.
- Liveness is not readiness. `GET /health` must not be used as the dashboard's service-readiness signal.
- Unknown or unavailable status information is represented honestly; the API must not manufacture a positive readiness result.

## 2. Common response conventions

Use JSON with UTF-8 encoding. Timestamps use RFC 3339 UTC.

Successful responses return the resource directly. Error responses use this envelope:

```json
{
  "error": {
    "code": "AUTHENTICATION_REQUIRED",
    "message": "Authentication is required.",
    "requestId": "req_..."
  }
}
```

The `message` is safe for display or logging and must not contain stack traces, secrets, internal hostnames, or implementation details. Clients should branch on `code`, not parse message text.

Initial stable error-code set:

| HTTP | Code | Meaning |
|---|---|---|
| 400 | `INVALID_REQUEST` | Request syntax or validation failed |
| 401 | `AUTHENTICATION_REQUIRED` | Credential is absent, invalid, expired, or revoked |
| 403 | `FORBIDDEN` | Authenticated principal is not authorized |
| 404 | `NOT_FOUND` | Resource does not exist or is not visible to this principal |
| 429 | `RATE_LIMITED` | Request quota exceeded |
| 500 | `INTERNAL_ERROR` | Unexpected server failure |
| 503 | `SERVICE_UNAVAILABLE` | Required service is temporarily unavailable |

Do not expose whether another tenant's resource exists. Apply a consistent policy to avoid cross-tenant information disclosure.

## 3. GET /api/v1/me

Returns the minimum account identity needed by the signed-in dashboard.

**Authentication:** Required  
**Request body:** None

Proposed response:

```json
{
  "id": "usr_opaque",
  "displayName": "Example User",
  "email": "user@example.invalid"
}
```

Field rules:
- `id` is an opaque server-issued identifier, not a credential.
- `displayName` is optional and may be null if unavailable.
- `email` is optional and may be null unless verified and explicitly approved for this product use.
- Do not return roles, permissions, tenant internals, provider tokens, or unnecessary profile attributes in this initial response.

## 4. GET /api/v1/dashboard/summary

Returns a read-only, high-level view of the Core Engine service.

**Authentication:** Required  
**Request body:** None

Proposed response:

```json
{
  "service": {
    "state": "unknown",
    "updatedAt": "2026-12-02T00:00:00Z"
  }
}
```

Initial state vocabulary:
- `unknown`: no trustworthy status observation is available; this is the safe default.
- `starting`: startup is known to be in progress.
- `operational`: all explicitly defined readiness criteria for this service have passed.
- `degraded`: the service is responding but one or more explicitly defined non-fatal capabilities are impaired.
- `unavailable`: the service is known to be unable to serve the dashboard's supported operations.

Before returning anything other than `unknown`, the server must document the authoritative status source, dependency set, freshness threshold, and state-transition rules. Process liveness alone is insufficient to return `operational`. If status becomes stale, return `unknown` rather than a stale positive state.

The response intentionally excludes per-module status until a reliable module lifecycle/status model exists.

## 5. Authentication and authorization requirements

- Native apps are public OAuth clients; no client secret is embedded in an app.
- Use Authorization Code + PKCE through the system browser or approved platform authentication session.
- Validate token signature, issuer, audience, expiry, allowed algorithms, and relevant protocol protections on the server.
- Resolve the authenticated principal server-side and enforce authorization on every request.
- Define access-token lifetime, refresh-token rotation/reuse detection (if refresh is enabled), revocation, sign-out, account disablement, and lost-device behavior before production.
- Store any client-side credential only in platform-protected storage: Android Keystore-backed storage and iOS Keychain.
- Fail closed if authentication or authorization cannot be verified.

Provider selection remains a separate decision and must not change the public API contract.

## 6. Mobile client behavior

Both clients must implement:
- Signed-out, signing-in, signed-in, session-expired, and signed-out-after-revocation states.
- Dashboard loading, loaded, unknown-status, unavailable, unauthorized, rate-limited, and retry states.
- Bounded retries with backoff for transient network/server failures; do not retry authentication failures indefinitely.
- Safe handling of offline transitions and interrupted requests.
- No write controls in v1.

## 7. Contract test requirements

Server and client contract tests must cover:
- Valid authenticated access to each endpoint.
- Missing, malformed, expired, and revoked credentials.
- Forbidden access and tenant isolation.
- Schema validation, optional/null fields, and stable error codes.
- Request identifier presence and safe error messages.
- Unknown/stale status behavior and proof that liveness cannot imply readiness.
- Network timeout, interruption, retry, and session-expiry behavior on Android and iOS.

## 8. Implementation boundary

This is a proposal only. No route, identity integration, hosting environment, or deployment is created by this document. Implement only after the security design, identity-provider decision, and required operational ownership are approved. Keep development local and non-public until then.
