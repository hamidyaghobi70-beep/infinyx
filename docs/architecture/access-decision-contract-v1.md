# INFINYX — Access Decision Contract v1

**Document ID:** ARC-ACCESS-001  
**Version:** 1.0-draft  
**Status:** ARCHITECTURE DRAFT — NOT APPROVED  
**Created:** 2026-12-04  
**Implementation status:** Not authorized by this document  
**Operational status:** Not authorized

> Design proposal only. This is not an approval, security audit, implementation instruction, or authorization to activate protected routes.

## 1. Purpose

Define a deterministic, testable, and auditable decision sequence for API access. Access must never be granted through default, inferred, inherited, or implicit scopes.

## 2. Decision sequence

1. Identify the target route and its declared access policy.
2. Authenticate the presented credentials.
3. Reject missing, invalid, or expired credentials.
4. Evaluate the exact scope required by the route.
5. Only after authorization, evaluate route-specific dependencies.
6. Return the route result without exposing sensitive identity or infrastructure details.

Authentication must precede scope evaluation. Scope denial must precede any protected resolver or host-owned operation.

## 3. Decision outcomes

| Condition | Expected outcome |
| --- | --- |
| Missing, invalid, or expired credentials | `401 Unauthorized` |
| Authenticated token lacks the exact required scope | `403 Forbidden` |
| Scope is sufficient but a required service is not configured | `503 Service Unavailable` |
| Scope is sufficient and dependencies are available | Continue route processing |
| A dependency denies an authorized request | Apply that dependency's separately documented denial contract |

The final row remains unresolved until the Resolver contract is specified. Do not conflate dependency denial, dependency failure, and missing configuration without an explicit contract.

## 4. Current route policy reference

| Route | Required scope |
| --- | --- |
| `GET /api/me` | `profile:read` |
| `GET /api/identity` | `identity:read` |

See [API Scope Enforcement Policy v1](../contracts/api-scope-enforcement-policy-v1.md). This reference does not independently certify implementation or authorize activation.

## 5. Security invariants

- Authentication and authorization remain distinct decisions.
- Scope matching is exact.
- No default, inferred, inherited, or implicit scope grants access.
- A denied request must not invoke a protected resolver.
- Dependency unavailability must not be misreported as an authentication failure.
- Error responses must not disclose secrets, raw tokens, internal subject mappings, or sensitive infrastructure details.
- Security-relevant decisions should be auditable without logging credentials or unnecessary personal data.

## 6. Required Resolver contract work

Before implementation, define:

1. Request input and trusted caller context.
2. Success result shape and identity-mapping guarantees.
3. Explicit denial result and its intended HTTP mapping.
4. Operational failure versus missing configuration.
5. Timeout, cancellation, and retry semantics.
6. Data minimization and logging requirements.
7. Positive, negative, and failure-path tests.

No assumptions about these unresolved details should be implemented as if approved.

## 7. Verification plan

- Invalid credentials are rejected before scope evaluation.
- Missing and unrelated scopes are denied.
- Each route accepts only its declared required scope.
- A scope-denied identity request does not invoke the resolver.
- Missing resolver configuration is distinguishable from authorization denial.
- Resolver denial and resolver failure have separately tested outcomes.
- Tests are tied to the exact commit SHA and CI run IDs.

## 8. Governance and approval

Design review, implementation authorization, technical verification, independent audit, and operational authorization are separate gates. This draft grants none of these approvals. It does not authorize merge, release, tag, deployment, runtime activation, or protected-route rollout.

## 9. Change history

| Version | Status | Change |
| --- | --- | --- |
| 1.0-draft | DRAFT — NOT APPROVED | Initial decision contract proposal |
