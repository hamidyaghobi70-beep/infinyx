# Resolver Operational Failure HTTP Mapping — Decision Brief

**Decision ID:** DEC-RESOLVER-001  
**Version:** 1.1  
**Status:** APPROVED — OPTION B  
**Decision-maker:** Founder (final authority)  
**Decision date:** 2026-12-04
**Decision authority:** Founder

## 1. Purpose

Record the Founder’s explicit selection of Option B on 2026-12-04. This approval is limited to the HTTP status mapping stated below. It does not authorize merge, release, deployment, runtime activation, or protected-route activation.

## 2. Evidence and current state

- `ARC-ACCESS-001` v1.2-draft proposes HTTP 503 for resolver outcomes `not_configured` and `unavailable`, while an explicit unmapped identity maps to 403.
- `TST-RESOLVER-001` v1.0-draft records this as a contract conflict.
- The current `test/api/app.test.ts` includes a test in which a thrown host identity directory failure is expected to return 403. That test name and expectation encode the existing behavior; they are not proof that the behavior is the intended contract.
- No current CI result or independent audit is asserted by this brief.

## 3. Founder decision

**Approved: Option B.** Resolver operational failures, including unavailable service, timeout, missing configuration, or thrown operational errors, map to **503 Service Unavailable**. An explicit unmapped identity or authorization denial maps to **403 Forbidden**. Invalid or missing authentication remains **401 Unauthorized**.

The Founder’s instruction was the unambiguous selection “B” in response to the DEC-RESOLVER-001 options. This is the approval evidence recorded for this scoped decision.

## 4. Decision question

When authentication and required route-scope checks have succeeded, but the host identity resolver cannot complete its operational work, which public HTTP status should the API return?

## 5. Options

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

## 6. Technical rationale

**Recommend Option B:** return 503 for operational inability to complete resolver work, and reserve 403 for an explicit unmapped identity or authorization denial.

The public response should remain generic and must not expose internal resolver details, raw identity values, credentials, or stack traces. Operational detail belongs in appropriately redacted internal telemetry.

This is a technical recommendation, not an approval.

## 7. Approved status mapping

| Condition | Approved status |
| --- | ---: |
| Missing, invalid, or expired bearer token | 401 |
| Valid token missing required route scope | 403 |
| Resolver explicitly reports identity unmapped | 403 |
| Resolver is not configured | 503 |
| Resolver unavailable, times out, or throws an operational error | 503 |
| Successful verified mapping | Continue route handling |

A malformed or ambiguous resolver result should fail closed as an operational failure (503), unless the Founder approves a more specific contract.

## 8. Implementation and verification follow-up

The route implementation and thrown-error test have been updated to return/assert 503. CI remains unverified for the resulting commit. Timeout enforcement, typed resolver outcomes, and cancellation behavior remain follow-up gaps. Any further code/test work must remain scoped to this approved mapping and must not be interpreted as operational activation. An independent audit request requires separate explicit authorization.

## 9. Governance boundary

- **Decision status:** Option B APPROVED by the Founder on 2026-12-04.
- Approval scope: Resolver HTTP status mapping only.
- Implementation and CI verification are separate; CI is not yet verified.
- No merge, release, deployment, publication, runtime activation, or protected-route activation is authorized.
- Independent audit status must not be inferred.

## 10. Related records

- [Access Decision Contract](../architecture/access-decision-contract-v1.md) — `ARC-ACCESS-001`, v1.3
- [Resolver Test Matrix](../architecture/resolver-test-matrix-v1.md) — `TST-RESOLVER-001`, v1.1
- [API Scope Enforcement Policy](../contracts/api-scope-enforcement-policy-v1.md) — `API-SCOPE-001`
