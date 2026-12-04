# Resolver Operational Failure HTTP Mapping — Decision Brief

**Decision ID:** DEC-RESOLVER-001  
**Version:** 1.0-draft  
**Status:** DECISION DRAFT — NOT APPROVED  
**Decision-maker:** Founder (final authority)  
**Prepared:** 2026-12-04

## 1. Purpose

Resolve the documented mismatch between the current API test behavior and the proposed Access Decision Contract for host identity resolver operational failures.

This record is a decision brief only. It does not change implementation, tests, authorization, or runtime behavior.

## 2. Evidence and current state

- `ARC-ACCESS-001` v1.2-draft proposes HTTP 503 for resolver outcomes `not_configured` and `unavailable`, while an explicit unmapped identity maps to 403.
- `TST-RESOLVER-001` v1.0-draft records this as a contract conflict.
- The current `test/api/app.test.ts` includes a test in which a thrown host identity directory failure is expected to return 403. That test name and expectation encode the existing behavior; they are not proof that the behavior is the intended contract.
- No current CI result or independent audit is asserted by this brief.

## 3. Decision question

When authentication and required route-scope checks have succeeded, but the host identity resolver cannot complete its operational work, which public HTTP status should the API return?

## 4. Options

### Option A — Keep 403 for resolver exceptions

**Meaning:** Operational resolver failures continue to be represented as authorization denial.

**Advantages**
- Preserves current test expectation and avoids an immediate behavior change.
- Does not disclose detailed resolver failure information to the caller.

**Disadvantages**
- Conflates “identity is not mapped / access is denied” with “the service could not determine the result.”
- Makes monitoring and client retry behavior less accurate.
- Can hide infrastructure incidents inside authorization-denial metrics.

### Option B — Use 503 for operational failures; reserve 403 for explicit denial

**Meaning:**
- Explicitly unmapped identity or policy denial -> 403.
- Resolver unavailable, timed out, not configured, or failed operationally -> 503.
- Invalid or missing authentication remains 401; missing required scope remains 403.

**Advantages**
- Separates an authorization decision from inability to make that decision.
- Gives monitoring and clients a more truthful service-availability signal.
- Aligns with the proposed typed resolver outcomes in `ARC-ACCESS-001` v1.2-draft.

**Disadvantages**
- Requires an intentional contract decision and subsequent update to implementation tests.
- Clients must handle temporary service unavailability distinctly from access denial.

### Option C — Use a different server-error status

A different 5xx status could be considered, but it would add complexity without a demonstrated requirement. No specific alternative is recommended in this brief.

## 5. Technical recommendation

**Recommend Option B:** return 503 for operational inability to complete resolver work, and reserve 403 for an explicit unmapped identity or authorization denial.

The public response should remain generic and must not expose internal resolver details, raw identity values, credentials, or stack traces. Operational detail belongs in appropriately redacted internal telemetry.

This is a technical recommendation, not an approval.

## 6. Proposed status mapping

| Condition | Proposed status |
| --- | ---: |
| Missing, invalid, or expired bearer token | 401 |
| Valid token missing required route scope | 403 |
| Resolver explicitly reports identity unmapped | 403 |
| Resolver is not configured | 503 |
| Resolver unavailable, times out, or throws an operational error | 503 |
| Successful verified mapping | Continue route handling |

A malformed or ambiguous resolver result should fail closed as an operational failure (503), unless the Founder approves a more specific contract.

## 7. Required work only after Founder decision

If Option B is approved:
1. Update the API contract and this decision record with the exact approval.
2. Update the existing resolver-failure test to expect 503 and add/retain explicit unmapped -> 403 coverage.
3. Add tests for timeout and typed unavailable/not-configured outcomes as applicable.
4. Run CI against the exact resulting commit and record workflow run IDs and job outcomes.
5. Request an independent audit only if the Founder explicitly authorizes that request.
6. Keep protected-route activation, merge, release, deployment, and runtime enablement separately gated.

If Option A is selected, revise the architecture draft and test matrix so they no longer claim 503 for thrown operational failures; document the rationale and any observability implications.

## 8. Governance boundary

- **Current status:** No decision made; this brief is not approved.
- No code or test changes are authorized by this document.
- No merge, release, deployment, publication, runtime activation, or protected-route activation is authorized.
- Existing test behavior must not be mistaken for Founder approval.
- Independent audit status must not be inferred.

## 9. Related records

- [Access Decision Contract](../architecture/access-decision-contract-v1.md) — `ARC-ACCESS-001`, v1.2-draft
- [Resolver Test Matrix](../architecture/resolver-test-matrix-v1.md) — `TST-RESOLVER-001`, v1.0-draft
- [API Scope Enforcement Policy](../contracts/api-scope-enforcement-policy-v1.md) — `API-SCOPE-001`
