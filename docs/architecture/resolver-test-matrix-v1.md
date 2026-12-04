# INFINYX — Resolver Test Matrix v1

**Document ID:** TST-RESOLVER-001  
**Version:** 1.1  
**Status:** FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE  
**Related contract:** [ARC-ACCESS-001 v1.3](access-decision-contract-v1.md)  
**Implementation status:** RES-010 implementation/test expectation updated; full matrix not implemented  
**CI status:** NOT VERIFIED for this matrix version

> This matrix separates observed test coverage in the current repository snapshot from proposed contract requirements. A listed expected result is not a claim that the behavior is implemented or passing.

## 1. Scope and interpretation

This matrix covers the protected `GET /api/identity` route and its host-owned identity Resolver. Authentication and route-scope checks remain prerequisites.

The current repository test file is `test/api/app.test.ts`. The matrix was prepared from the branch snapshot read during this documentation change. It is not a test execution report.

### Coverage labels

- **EXISTING TEST:** a corresponding test is present in the inspected test file; execution status is not implied.
- **GAP:** no corresponding test was found in the inspected test file.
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
| RES-010 | Resolver throws an operational error | 503 | Called once; generic public error; no external-subject fallback | FOUNDER-APPROVED; implementation and test updated; CI NOT VERIFIED |
| RES-011 | Resolver exceeds configured finite timeout | 503 | Called once; classify as unavailable; timeout propagation required | GAP — timeout implementation/test absent |
| RES-012 | Request is cancelled while Resolver is pending | No authorization success; request ends through cancellation semantics | Cancellation propagated; no late success used | GAP |
| RES-013 | Resolver returns malformed/ambiguous result shape | 503 | Fail closed as unavailable | GAP — typed result contract absent |
| RES-014 | Resolver reports explicit `not_configured` result | 503 | Distinct from `unmapped` | GAP — current interface uses missing configuration check |
| RES-015 | Resolver reports explicit `unavailable` result | 503 | Must not become 403 | GAP — current interface uses thrown errors |
| RES-016 | Resolver reports explicit `unmapped` result | 403 | No mapping creation or fallback | GAP — current interface represents no mapping as undefined |
| RES-017 | Resolver receives caller context | N/A | Only verified issuer, verified subject, and correlation ID; no raw token/header | GAP |
| RES-018 | Resolver logs and error response inspected | Generic public error | No token, raw identity claims, or internal principal reference in logs/response | GAP |
| RES-019 | Repeated Resolver failure | 503 per request | Zero automatic retries under proposed default | GAP |
| RES-020 | Timeout configuration is absent or invalid | Fail closed; do not make an unbounded Resolver call | Startup/config validation rejects invalid setting | GAP |

## 4. Approved decision and remaining gaps

The Founder selected **Option B** on 2026-12-04 and approved this HTTP mapping:

- Resolver returns no identity mapping (undefined) -> **403 Forbidden**.
- Resolver is not configured -> **503 Service Unavailable**.
- Resolver throws an operational error -> **503 Service Unavailable**.
- Invalid authentication remains 401; missing route scope remains 403.

The implementation and corresponding test for a thrown Resolver error have been updated to return/assert a generic 503 response. This is a source change, not a claim that CI passed.

The current Resolver interface still represents success as a principal, no mapping as undefined, and operational failure as a thrown error. The four-outcome typed result model remains conceptual and is not an implemented code interface.

Timeout enforcement, cancellation propagation, malformed typed-result handling, and explicit typed not_configured / unavailable outcomes remain gaps. Do not infer these capabilities from the approved status mapping.

## 5. Acceptance criteria for a future implementation

A future implementation/test change is ready for independent review only when:

1. Every applicable matrix row has a deterministic test.
2. Scope denial is proven to occur before Resolver invocation.
3. `unmapped`, `not_configured`, and `unavailable` are distinct outcomes.
4. Resolver operational failures and timeouts cannot be converted into identity denial.
5. The timeout value comes from an approved latency budget.
6. Cancellation behavior is tested with a controllable pending Resolver.
7. No raw credential or unnecessary identity data appears in logs or public responses.
8. Retry behavior matches the approved policy.
9. Test results are linked to the exact commit SHA and CI run IDs.
10. Any deviation from the matrix is documented and approved before implementation.

## 6. Governance boundary

This matrix is a design artifact only. It does not authorize implementation, test modification, merge, release, deployment, runtime activation, or protected-route rollout. Independent audit and Founder operational authorization remain separate gates.

## 7. Change history

| Version | Status | Change |
| --- | --- | --- |
| 1.0-draft | DRAFT — NOT APPROVED | Initial Resolver test matrix with current-coverage labels and explicit contract gaps |
| 1.1 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE | Recorded Option B decision and updated RES-010 expected behavior; timeout and typed-result gaps remain |
