# Resolver Operational Failure HTTP Mapping — Decision Brief

**Decision ID:** DEC-RESOLVER-001  
**Version:** 1.2  
**Status:** APPROVED — OPTION B  
**Decision-maker:** Founder (final authority)  
**Decision date:** 2026-12-04  
**Decision authority:** Founder

## 1. Purpose

Record the Founder's explicit selection of Option B on 2026-12-04. This approval is limited to the HTTP status mapping stated below. It does not authorize merge, release, deployment, runtime activation, or protected-route activation.

## 2. Evidence and current state

- `ARC-ACCESS-001` v1.4 records the Founder-approved HTTP mapping and the unresolved Timeout Budget.
- `TST-RESOLVER-001` v1.2 records the expected behavior, exact CI evidence, and outstanding gaps.
- The implementation and test for a thrown Resolver error return/assert a generic 503 response.
- CI run `47234511852` completed successfully for code commit `eb7421a6447f12b493e2f905741fb4bd29c6aedd`; all five jobs succeeded: Ubuntu, macOS, Windows, PostgreSQL Identity Integration, and Dependency Security Audit.
- The CI result applies to that code commit only. It does not verify later documentation-only commits or any future timeout/cancellation implementation.
- No independent audit is asserted.

## 3. Founder decision

**Approved: Option B.** Resolver operational failures, including unavailable service, timeout, missing configuration, or thrown operational errors, map to **503 Service Unavailable**. An explicit unmapped identity or authorization denial maps to **403 Forbidden**. Invalid or missing authentication remains **401 Unauthorized**.

The Founder's instruction was the unambiguous selection “B” in response to the DEC-RESOLVER-001 options. This is the approval evidence recorded for this scoped decision.

## 4. Alternatives considered

The alternatives considered before the Founder decision were Option A (retain 403 for operational exceptions), Option B (503 for operational failures and 403 for explicit denial), and Option C (another 5xx status). Option B was selected. The details are retained below for decision history.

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

Option B was selected by the Founder. The public response must remain generic and must not expose internal resolver details, raw identity values, credentials, or stack traces. Operational detail belongs in appropriately redacted internal telemetry.

## 7. Approved status mapping

| Condition | Approved status |
| --- | ---: |
| Missing, invalid, or expired bearer token | 401 |
| Valid token missing required route scope | 403 |
| Resolver explicitly reports identity unmapped | 403 |
| Resolver is not configured | 503 |
| Resolver unavailable, times out, or throws an operational error | 503 |
| Successful verified mapping | Continue route handling |

A malformed or ambiguous resolver result should fail closed as an operational failure (503); typed malformed-result handling remains an implementation/test gap.

## 8. Implementation and verification follow-up

The route implementation and thrown-error test return/assert 503. The exact code snapshot `eb7421a6447f12b493e2f905741fb4bd29c6aedd` passed CI run `47234511852` with all five jobs successful. This is not a claim that timeout, cancellation, typed resolver outcomes, or later code changes are implemented or verified.

Timeout Budget is **TBD**: no service latency budget or numeric timeout value has been supplied. Do not guess or hard-code a timeout duration. Timeout enforcement, typed resolver outcomes, and cancellation behavior remain follow-up gaps. Any further code/test work must remain scoped to the approved mapping and must not be interpreted as operational activation. An independent audit request requires separate explicit authorization.

## 9. Governance boundary

- **Decision status:** Option B APPROVED by the Founder on 2026-12-04.
- Approval scope: Resolver HTTP status mapping only.
- Implementation and CI verification are separate; CI evidence is limited to the exact code SHA and run recorded above.
- No merge, release, deployment, publication, runtime activation, or protected-route activation is authorized.
- Independent audit status must not be inferred.

## 10. Related records

- [Access Decision Contract](../architecture/access-decision-contract-v1.md) — `ARC-ACCESS-001`, v1.4
- [Resolver Test Matrix](../architecture/resolver-test-matrix-v1.md) — `TST-RESOLVER-001`, v1.2
- [API Scope Enforcement Policy](../contracts/api-scope-enforcement-policy-v1.md) — `API-SCOPE-001`
