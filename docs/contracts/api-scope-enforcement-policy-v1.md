# API Scope Enforcement Policy v1

Status: implementation and test contract only. This document does not authorize runtime activation, deployment, release, or protected-route rollout.

## Route requirements

| Route | Required scope |
| --- | --- |
| `GET /api/me` | `profile:read` |
| `GET /api/identity` | `identity:read` |

## Decision order

1. Authentication must run before authorization. Missing, invalid, or expired bearer credentials return `401 Unauthorized`.
2. After successful token verification, the route requires its exact scope. A valid token without that scope returns `403 Forbidden`.
3. No default, inferred, inherited, or implicit scope grants access. Scope matching is exact.
4. `/api/identity` additionally requires the host-owned identity resolver. If that service is not configured, return `503 Service Unavailable`; if the authenticated subject has no valid internal mapping, deny with `403 Forbidden`.

## Verification requirements

- Positive tests prove each route accepts its required scope.
- Negative tests prove missing and unrelated scopes are denied with `403`.
- Invalid or expired credentials are denied with `401` before scope evaluation.
- A denied `/api/identity` request must not invoke the host identity resolver.
- Existing host-principal mapping validation remains in force.

## Governance boundary

This policy is implemented and tested only. Protected-route activation remains on HOLD until independent audit evidence is reviewed and the Founder explicitly authorizes activation. No merge, release, deployment, or runtime activation is authorized by this document.
