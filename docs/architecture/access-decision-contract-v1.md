# INFINYX — Access Decision Contract v1

**Document ID:** ARC-ACCESS-001  
**Version:** 1.6  
**Status:** FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS  
**Created:** 2026-12-04  
**Implementation status:** Not authorized by this document  
**Operational status:** Not authorized

> The Resolver HTTP status mapping in section 5.3 was explicitly approved by the Founder on 2026-12-04. This approval is limited to that mapping; it is not an independent security audit or authorization to activate protected routes.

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

The Resolver outcomes and their HTTP mapping are specified below. The HTTP mapping in section 5.3 is Founder-approved; other Resolver interface and operational details remain proposals.

## 4. Current route policy reference

| Route | Required scope |
| --- | --- |
| `GET /api/me` | `profile:read` |
| `GET /api/identity` | `identity:read` |

See [API Scope Enforcement Policy v1](../contracts/api-scope-enforcement-policy-v1.md). This reference does not independently certify implementation or authorize activation.

## 5. Resolver contract

### 5.1 Boundary and trusted input

The Resolver is a host-owned dependency used only after authentication and route-scope authorization have succeeded.

The proposed input is a minimal, immutable caller context derived from the verified authentication result:

- verified issuer identifier;
- verified subject identifier;
- a request correlation identifier for tracing.

The Resolver must not receive the raw bearer token, authorization header, unverified claims, or an unrestricted request object. The issuer/subject pair is the external identity key; a subject value by itself must not be assumed globally unique.

The Resolver must not make or override the API's authentication or scope decision. It answers only whether the verified external identity has a valid host-owned mapping.

### 5.2 Result model

The proposed internal result is a closed, discriminated set. Names below are conceptual and are not an approved code interface.

| Outcome | Meaning | Required handling |
| --- | --- | --- |
| `resolved` | A valid mapping exists | Return a stable opaque internal principal reference to the authorized route handler |
| `unmapped` | The verified identity has no valid host-owned mapping | Deny; do not create or infer a mapping |
| `not_configured` | Required Resolver configuration is absent | Treat as service configuration failure |
| `unavailable` | Resolver cannot complete because of an operational failure or timeout | Treat as dependency failure; do not reinterpret as an identity denial |

The result must not contain credentials or unnecessary profile attributes. A resolved principal reference is internal and must not be exposed in an API response unless a separate response contract explicitly permits it.

### 5.3 Founder-approved HTTP mapping

| Resolver outcome | Approved HTTP result | Rationale |
| --- | --- | --- |
| `resolved` | Continue route processing | Mapping exists |
| `unmapped` | `403 Forbidden` | Authenticated subject is not authorized by host identity mapping |
| `not_configured` | `503 Service Unavailable` | Required host service is not configured |
| `unavailable` | `503 Service Unavailable` | Dependency could not provide a trustworthy decision |

The Founder approved Option B: reserve `403` for an explicit unmapped identity or authorization denial, and return `503` when Resolver operation cannot complete. The implementation maps thrown Resolver errors to a generic `503` response, and the exact code snapshot identified in the CI evidence record passed the recorded CI run. Timeout handling and a typed four-outcome Resolver interface remain unimplemented verification gaps. Internal error details must not be returned to callers.

### 5.4 Timeout, cancellation, and retries

- The caller must apply a finite Resolver timeout; an unbounded wait is not permitted.
- **Timeout budget: TBD.** The Founder has no approved service latency budget or numeric timeout value available at this stage.
- No numeric timeout value may be guessed, hard-coded, or presented as approved. Timeout implementation remains blocked until a service latency budget is supplied and the resulting duration is explicitly approved.
- Caller cancellation is propagated from the HTTP request/response lifecycle into an `AbortSignal` passed to the Resolver and host-directory adapter. `PostgresHostPrincipalDirectory` checks the signal before query start and after query completion, but the injected `PostgresQueryable` interface does not expose driver-level cancellation, so it cannot interrupt an in-flight database query. The `pg` driver is not yet declared or wired into server composition.
- Caller cancellation and service timeout are distinct events. Caller cancellation must stop work where possible and must not be mislabeled as an identity denial. A service timeout maps to the approved `unavailable` outcome and HTTP `503`.
- A timeout or transport failure must produce the `unavailable` outcome, never `unmapped`; the timeout mechanism remains to be implemented and tested.
- A `Promise.race` alone is insufficient if it merely stops waiting while the underlying directory operation continues. The current code passes an `AbortSignal` to the host-directory boundary and prevents a late result from being used after cancellation. The Postgres adapter also checks for cancellation before and after its query, but cannot interrupt the in-flight query because `PostgresQueryable` has no cancellation method. End-to-end cancellation at a concrete database/client driver remains unverified because the `pg` driver is not yet declared or wired.
- Automatic retries are not part of this proposal. Any future retry policy must be bounded, explicitly specified, and shown not to amplify load or change authorization semantics.
- A partial, malformed, or ambiguous Resolver response must fail closed as an operational failure; it must never be treated as a successful mapping.

The operational defaults in section 5.6 remain proposals except where explicitly approved in a separate decision.

### 5.5 Logging and data minimization

- Record the correlation identifier, outcome category, elapsed time, and a stable internal error code where available.
- Do not log bearer tokens, authorization headers, raw credentials, or full identity claims.
- Avoid logging raw issuer/subject values. If correlation across events is necessary, use an explicitly approved, non-reversible or access-controlled reference.
- Do not expose internal principal references, host configuration, network details, or raw dependency errors in public responses.
- Keep operational logs access-controlled and subject to the project's retention policy.

The proposed logging defaults and unresolved operational dependencies are listed in section 5.6.

### 5.6 Proposed operational defaults and unresolved parameters

To make behavior deterministic without inventing service-specific performance targets, this draft proposes the following defaults:

| Area | Proposed default | Boundary / unresolved item |
| --- | --- | --- |
| Timeout | A finite timeout is mandatory; timeout maps to `unavailable` | **TBD:** numeric duration requires an approved service latency budget; no value is currently authorized |
| Retry | Zero automatic retries for Resolver calls | Any later retry change requires a documented decision, bounded attempt count, and load/failure analysis |
| Cancellation | API request/response lifecycle creates an AbortSignal; Resolver passes it to host directory and ignores late completion after abort | HTTP-to-Resolver TCP client-disconnect integration test passed CI run `47236137011` on SHA `4173b8e35b05835aa77379b4685e42101245fc9f`; Postgres adapter pre-abort/late-result tests and operational-error propagation tests added on SHA `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`, CI pending; driver cancellation remains unverified |
| Correlation | Accept a validated opaque request correlation ID or generate one at the trusted API boundary | Define format and validation rules in the implementation design |
| Identity logging | Do not log raw issuer, subject, token, or internal principal reference | If cross-event identity correlation is needed, a separate privacy/security decision is required |
| Operational event | Record outcome category, elapsed time, correlation ID, and stable non-sensitive error code | Logging backend and field schema must be specified before implementation |
| Retention | Apply the repository owner's formally approved log-retention policy | No retention duration is invented by this draft; if no policy exists, that is a blocking governance gap |
| Public errors | Return stable generic error responses; keep internal failure details in protected logs | Exact response body schema belongs in a separate API error contract |

The decision in section 5.3 approves only HTTP status mapping. Other operational defaults are not approved by that decision. API-to-Resolver AbortSignal propagation is implemented. A real TCP client-disconnect integration test passed CI run `47236137011` on SHA `4173b8e35b05835aa77379b4685e42101245fc9f`. The Postgres adapter checks cancellation before and after its query and rejects late mappings, but it cannot interrupt an in-flight query; the `pg` driver is not yet declared or wired. Driver-level cancellation remains unverified. In particular, finite timeout implementation is blocked until a service latency budget and numeric duration are recorded. The absence of a retention policy must not be silently filled with an arbitrary duration.

## 6. Security invariants

- Authentication and authorization remain distinct decisions.
- Scope matching is exact.
- No default, inferred, inherited, or implicit scope grants access.
- A denied request must not invoke a protected Resolver.
- Dependency unavailability must not be misreported as an authentication failure or an unmapped identity.
- An absent mapping must not trigger automatic identity creation.
- Error responses must not disclose secrets, raw tokens, internal subject mappings, or sensitive infrastructure details.
- Security-relevant decisions should be auditable without logging credentials or unnecessary personal data.
- Ambiguous Resolver output must fail closed.

## 7. Verification plan

- Invalid credentials are rejected before scope evaluation.
- Missing and unrelated scopes are denied.
- Each route accepts only its declared required scope.
- A scope-denied identity request does not invoke the Resolver.
- A resolved identity continues with only the opaque internal principal reference.
- An unmapped identity returns the separately specified denial and does not create a mapping.
- Missing Resolver configuration is distinguishable from operational failure.
- Timeout, cancellation, malformed response, and dependency failure paths are tested.
- Cancellation tests must use a controllable pending dependency and prove that the signal reaches the dependency boundary. The added TCP client-disconnect test checks the HTTP-to-Resolver boundary; it does not prove cancellation inside a concrete database/client driver.
- No test or log contains raw bearer credentials.
- Tests are tied to the exact commit SHA and CI run IDs.

## 8. Governance and approval

The HTTP mapping approval recorded in section 5.3 is limited to that policy decision. Implementation verification, independent audit, and operational authorization remain separate gates. This document does not authorize merge, release, tag, deployment, runtime activation, or protected-route rollout.

## 9. Change history

| Version | Status | Change |
| --- | --- | --- |
| 1.0-draft | DRAFT — NOT APPROVED | Initial decision contract proposal |
| 1.1-draft | DRAFT — NOT APPROVED | Added proposed Resolver boundary, result model, HTTP mapping, failure semantics, logging constraints, and verification cases |
| 1.2-draft | DRAFT — NOT APPROVED | Added operational defaults for timeout, retries, cancellation, correlation, logging, retention, and public errors |
| 1.3 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS | Founder approved Option B for Resolver HTTP mapping only; implementation and verification tracked separately |
| 1.4 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS | Recorded Timeout Budget as TBD and specified cooperative cancellation design expectations |
| 1.5 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS | Implemented HTTP request AbortSignal propagation through Resolver and host-directory adapter; concrete driver cancellation and finite timeout remain unverified/unimplemented |
| 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS | Added a real TCP client-disconnect integration test for HTTP lifecycle-to-Resolver cancellation (CI run 47236137011 passed); Postgres adapter pre/post-query cancellation checks and operational-error propagation added with CI pending; concrete driver cancellation and finite timeout remain unverified |
