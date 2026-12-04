# INFINYX — Resolver Test Matrix v1

**Document ID:** TST-RESOLVER-001  
**Version:** 1.4  
**Status:** FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE  
**Related contract:** [ARC-ACCESS-001 v1.6](access-decision-contract-v1.md)  
**Implementation status:** RES-010 implementation/test present; full matrix not implemented  
**CI evidence:** Run 47234511852 completed successfully for code commit eb7421a6447f12b493e2f905741fb4bd29c6aedd; this does not verify the remaining GAP rows

> This matrix separates observed test coverage in the repository from proposed contract requirements. A successful CI run proves only the checks actually executed against its code snapshot; it does not prove unimplemented timeout, cancellation, or typed-result behavior.

## 1. Scope and interpretation

This matrix covers the protected `GET /api/identity` route and its host-owned identity Resolver. Authentication and route-scope checks remain prerequisites.

The current repository test file is `test/api/app.test.ts`. Resolver adapter tests also live in `test/api/host-identity.test.ts`. This matrix is not a substitute for a test execution report.

### Coverage labels

- **EXISTING TEST:** a corresponding test is present in the inspected test file; execution status is not implied by the label alone.
- **FOUNDER-APPROVED:** expected behavior explicitly approved by the Founder; implementation/CI evidence must still be recorded.
- **GAP:** required behavior is not yet implemented or tested.

## 2. Preconditions

For Resolver-path tests, configure a verifier that returns a verified issuer/subject pair and a token containing `identity:read`. Use a fresh resolver mock per test. Assert both the HTTP response and Resolver invocation count.

For scope-denial tests, configure the Resolver mock even when the expected call count is zero. This proves the denial path does not accidentally reach the dependency.

Never use real credentials, a live identity provider, or a production host directory in unit tests.

## 3. Test matrix

| ID | Scenario / input | Expected HTTP outcome | Resolver expectation | Current evidence |
| --- | --- | --- | --- | --- |
| RES-001 | Missing bearer token | 401 | Not called | EXISTING TEST |
| RES-002 | Invalid or expired token | 401 | Not called | EXISTING TEST |
| RES-003 | Valid token without `identity:read` | 403 | Not called | EXISTING TEST |
| RES-004 | Valid token with `identity:read`, Resolver not configured | 503 | No callable Resolver exists | EXISTING TEST |
| RES-005 | Resolver returns a valid matching principal | 200 | Called once; internal principal ID not exposed | EXISTING TEST |
| RES-006 | Resolver returns no mapping | 403 | Called once; no fallback or auto-provisioning | EXISTING TEST |
| RES-007 | Resolver returns issuer/subject mismatch | 403 | Called once; reject mapping | EXISTING TEST |
| RES-008 | Resolver returns malformed principal ID | 403 | Called once; reject mapping | EXISTING TEST |
| RES-009 | Resolver returns whitespace-padded principal ID | 403 | Called once; reject mapping | EXISTING TEST |
| RES-010 | Resolver throws an operational error | 503 | Called once; generic public error; no external-subject fallback | FOUNDER-APPROVED; API route behavior covered by successful CI run 47234511852; PostgreSQL directory failure-propagation regression test added in code snapshot `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`, CI pending |
| RES-011 | Resolver exceeds configured finite timeout | 503 | Called once; classify as unavailable; timeout propagation required | GAP — numeric budget is TBD; no timeout implementation/test |
| RES-012 | Request is cancelled while Resolver is pending | No authorization success; request ends through cancellation semantics | HTTP lifecycle aborts signal; Resolver and directory adapter receive it; late result is rejected | PARTIAL — signal propagation and pending-operation adapter tests added; real TCP client-disconnect integration test passed CI run 47236137011 on code SHA `4173b8e35b05835aa77379b4685e42101245fc9f`; Postgres adapter pre-abort/late-result tests added in code snapshot `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`, CI pending; concrete driver cancellation remains unverified |
| RES-013 | Resolver returns malformed/ambiguous result shape | 503 | Fail closed as unavailable | GAP — typed result contract absent |
| RES-014 | Resolver reports explicit `not_configured` result | 503 | Distinct from `unmapped` | GAP — current interface uses missing configuration check |
| RES-015 | Resolver reports explicit `unavailable` result | 503 | Must not become 403 | GAP — current interface uses thrown errors |
| RES-016 | Resolver reports explicit `unmapped` result | 403 | No mapping creation or fallback | GAP — current interface represents no mapping as undefined |
| RES-017 | Resolver receives caller context | N/A | Verified issuer/subject plus AbortSignal; no raw token/header | PARTIAL — AbortSignal path implemented; correlation ID is not yet included in Resolver context |
| RES-018 | Resolver logs and error response inspected | Generic public error | No token, raw identity claims, or internal principal reference in logs/response | GAP |
| RES-019 | Repeated Resolver failure | 503 per request | Zero automatic retries under proposed default | GAP — retry behavior requires explicit verification |
| RES-020 | Timeout configuration is absent or invalid | Fail closed; do not make an unbounded Resolver call | Startup/config validation rejects invalid setting | GAP — numeric budget and configuration contract are TBD |

## 4. Approved decision and remaining gaps

The Founder selected **Option B** on 2026-12-04 and approved this HTTP mapping:

- Resolver returns no identity mapping (undefined) -> **403 Forbidden**.
- Resolver is not configured -> **503 Service Unavailable**.
- Resolver throws an operational error -> **503 Service Unavailable**.
- Invalid authentication remains 401; missing route scope remains 403.

The implementation and corresponding test for a thrown Resolver error return/assert a generic 503 response. CI run `47234511852` completed with all five jobs successful for code commit `eb7421a6447f12b493e2f905741fb4bd29c6aedd`: Ubuntu, macOS, Windows, PostgreSQL Identity Integration, and Dependency Security Audit. This evidence does not establish that later documentation edits or future code changes have passed CI.

The current Resolver interface still represents success as a principal, no mapping as undefined, and operational failure as a thrown error. The four-outcome typed result model remains conceptual and is not an implemented code interface.

Timeout enforcement, concrete database/client cancellation, malformed typed-result handling, and explicit typed `not_configured` / `unavailable` outcomes remain gaps. API request lifecycle to Resolver/host-directory AbortSignal propagation is implemented and covered by adapter and API-boundary tests. A real TCP client-disconnect integration test passed CI run `47236137011` for code SHA `4173b8e35b05835aa77379b4685e42101245fc9f`, proving HTTP disconnect-to-Resolver signal propagation. The Postgres adapter now checks cancellation before query start and after query completion, rejects late mappings, and propagates operational database failures; tests for those changes are pending CI on code snapshot `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`. `PostgresQueryable` has no driver-level cancellation API, so an in-flight database query cannot currently be interrupted. Timeout Budget is explicitly **TBD** because no service latency budget or numeric duration has been supplied. Do not invent a timeout value or infer these capabilities from the approved status mapping.

## 5. Acceptance criteria for a future implementation

A future implementation/test change is ready for independent review only when:

1. Every applicable matrix row has a deterministic test.
2. Scope denial is proven to occur before Resolver invocation.
3. `unmapped`, `not_configured`, and `unavailable` are distinct outcomes.
4. Resolver operational failures and timeouts cannot be converted into identity denial.
5. The timeout value comes from an approved latency budget; no arbitrary default is permitted.
6. Cancellation behavior is tested with a controllable pending Resolver and the signal is proven to reach the dependency boundary.
7. Caller cancellation and service timeout are distinguished and cannot produce a late authorization success.
8. No raw credential or unnecessary identity data appears in logs or public responses.
9. Retry behavior matches the approved policy.
10. Test results are linked to the exact commit SHA and CI run IDs.

## 6. Governance boundary

This matrix is a design and verification-tracking artifact. It does not authorize timeout/cancellation code changes, merge, release, deployment, runtime activation, or protected-route rollout. Independent audit and Founder operational authorization remain separate gates.

## 7. Change history

| Version | Status | Change |
| --- | --- | --- |
| 1.0-draft | DRAFT — NOT APPROVED | Initial Resolver test matrix with current-coverage labels and explicit contract gaps |
| 1.1 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE | Recorded Option B decision and updated RES-010 expected behavior; timeout and typed-result gaps remain |
| 1.2 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE | Recorded exact successful CI evidence for RES-010 code snapshot; timeout budget TBD |
| 1.3 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE | Added AbortSignal propagation through HTTP lifecycle, Resolver, and directory adapter; concrete driver cancellation and end-to-end disconnect verification remain gaps |
| 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE | Added a real TCP client-disconnect integration test for HTTP lifecycle-to-Resolver cancellation (CI run 47236137011 passed); Postgres adapter cancellation/failure-propagation tests added later and pending CI; driver-level cancellation remains unimplemented |
