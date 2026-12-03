# ENG-002 Five-Criterion Disposition Record v1

Status: DECISION RECORD — this document determines the remediation path; it is not implementation evidence, an audit disposition, or a compliance claim.

Baseline implementation/audit context:
- Remediation baseline: 13b211ac59dae5fe38e0dc6de37c78fd9ccdf2d4
- Latest user-provided independent audit disposition for that SHA: 52 PASS, 0 proven FAIL, 5 NOT PROVEN (02, 49, 53, 55, 56); overall HOLD.
- Architecture branch: architecture/audit-persistence-resource-capabilities

## Decision summary

All five criteria remain OPEN / NOT PROVEN. They are assigned to three coordinated workstreams with explicit dependencies:

- Workstream A — host identity and authorization: 53, 55, 56.
- Workstream B — durable audit persistence: 02; depends on A's authenticated host identity and scoped authorization.
- Workstream C — Runtime resource capability broker: 49; depends on A's authenticated host identity and scoped authorization.

No criterion is closed by this decision record. No PASS may be claimed until implementation, tests, exact-head CI, and criterion-level independent review are complete.

## Criterion 02 — Durable audit intent/outcome

Disposition: SEPARATE REQUIRED CONTRACT AND IMPLEMENTATION.

Rationale:
- Current private in-memory lifecycle event sink is not durable evidence.
- Fire-and-forget event publication cannot establish durable admission intent or terminal outcome.
- The durable store must remain host-owned and unavailable to modules.

Closure gate:
1. Persist and acknowledge admission intent before handler invocation.
2. Persist correlated cancellation and terminal outcome records with idempotent event identity and explicit ordering.
3. Fail closed if intent persistence fails before admission.
4. Represent outcome-write failure after execution as unresolved/unknown; never fabricate success or failure.
5. Demonstrate crash/restart reconciliation, duplicate handling, corruption handling, and scope isolation.
6. Independent reviewer confirms the exact criterion text is met.

Until all gates pass: NOT PROVEN.

## Criterion 49 — Runtime resource capability boundary

Disposition: SEPARATE REQUIRED CONTRACT AND IMPLEMENTATION.

Rationale:
- Child activity tracking and omission of raw handles from ModuleContext do not constitute a general Runtime resource broker.
- Opaque identifiers or a registry alone are insufficient.
- Same-process ambient APIs are not sandboxed by this design.

Closure gate:
1. Host-owned broker issues non-transferable, resource- and operation-scoped capabilities.
2. Grants bind authenticated subject, runtime scope, resource, operation, expiry, and revocation state.
3. Delegation only attenuates authority.
4. Concrete adapters enforce checks at every resource operation; raw handles do not escape.
5. Missing, invalid, expired, revoked, or out-of-scope capabilities fail closed.
6. Cancellation and shutdown invalidate capabilities while preserving the existing ENG-002 shared drain behavior.
7. Adversarial tests cover forgery, escalation, cross-scope access, revocation races, and raw-handle escape.
8. Independent reviewer confirms the exact criterion text is met.

Threat-model limit: do not claim arbitrary-code containment or a same-process sandbox unless a real isolation boundary is implemented and tested.

Until all gates pass: NOT PROVEN.

## Criterion 53 — Authenticated host identity

Disposition: REQUIRED FOUNDATION FOR 02, 49, 55, AND 56.

Rationale:
- A caller-supplied principalId is not proof of identity.
- A host-supplied authorization port is only a seam until connected to a verified authentication context.

Closure gate:
1. Host adapter derives subject from a verified authentication/session context.
2. Subject and runtime scope are integrity-bound to issued grants.
3. Invalid, stale, revoked, or unavailable identity fails closed.
4. Tests cover forged principal, subject mismatch, session expiry/revocation, provider failure, and scope mismatch.
5. Modules receive no identity provider, credentials, signing keys, or authorization internals.
6. Independent reviewer confirms exact criterion text is met.

Until all gates pass: NOT PROVEN.

## Criterion 55 — Role separation and grant integrity

Disposition: REQUIRED AUTHORIZATION POLICY, NOT A NEW MODULE-FACING API.

Rationale:
- Roles must be explicit and distinct; reviewer access must not imply operational mutation authority.
- Grants must be bound to the authenticated subject and scope and validated on each read.

Closure gate:
1. Publish an explicit role-to-field permission matrix.
2. Reject unknown roles, wildcard grants, malformed or tampered grants, and subject/scope mismatch.
3. Re-check expiry and revocation on every diagnostics read, or document and test a bounded revocation freshness guarantee.
4. Test every allowed and denied role/field combination.
5. Independent reviewer confirms exact criterion text is met.

Until all gates pass: NOT PROVEN.

## Criterion 56 — Field-level least privilege

Disposition: REQUIRED ENFORCEMENT IN THE DIAGNOSTICS READ PATH.

Rationale:
- A role-level allow decision alone is not sufficient if it grants unrequested or unauthorized fields.
- Returned snapshots must be fresh, allowlisted, immutable, and free of arbitrary runtime-owned values.

Closure gate:
1. Enforce requested-field subset of grant fields on every read.
2. Deny unknown, duplicate, malformed, or escalated field requests.
3. Return only newly constructed allowlisted snapshots.
4. Redact messages, stacks, arbitrary properties, and secret-bearing values.
5. Test immutable snapshots, field escalation, stale grants, and repeated authorization checks.
6. Independent reviewer confirms exact criterion text is met.

Until all gates pass: NOT PROVEN.

## Implementation progress update

A first code-level increment has been committed on this branch:
- Explicit role-to-field matrix added to `src/core/shutdown-diagnostics.ts`.
- Runtime operators are denied the sanitized cause field; security/quality reviewers may read only the already-sanitized cause descriptor.
- Malformed, duplicate, unknown, and role-escalated grant fields fail closed.
- The policy is exported from the Core public index.
- Regression tests were authored for allowed/denied role fields and duplicate/escalated grants.

Verification state:
- The source and test files were read back from GitHub after writing.
- Tests have not been executed.
- No Actions run exists for the latest branch commit (the current CI push trigger does not include this architecture branch).
- No independent review has assessed this increment.
- Therefore 55 and 56 remain NOT PROVEN; this increment is not a PASS claim.

Criterion 53 remains blocked at the integration boundary:
- `src/server.ts` creates `new CoreEngine()` without diagnostics identity or authorization adapters.
- `src/api/app.ts` currently has no authentication/session middleware or trusted principal source.
- Do not wire a caller-supplied principal ID as a substitute. The production Host must supply a real authenticated identity/session adapter before 53 can be closed.

## Dependency and execution order

1. Complete 53: verified host identity and integrity-bound subject/scope.
2. Complete 55 and 56: explicit role matrix, field-level authorization, revocation/expiry enforcement.
3. Implement and test 02 using host-owned durable storage and reconciliation.
4. Implement and test 49 using host-owned broker and concrete resource adapters.
5. Add/verify diagnostics cleanup regression and reconcile ENG-002 traceability.
6. Run full CI on one exact final SHA.
7. Request independent criterion-level audit of that exact SHA.

Steps 3 and 4 may proceed in parallel only after the shared identity/authorization interfaces and security invariants are agreed and tested. They must remain separate ports and separate evidence sets.

## Non-negotiable invariants

- ENG-002 §7 remains unchanged: Handler, Policy, and Delegate share one absolute monotonic drain deadline; Module Cleanup is outside it.
- Do not introduce a second drain deadline for audit persistence or resource revocation.
- Do not expose audit storage, broker internals, raw resource handles, or diagnostics authorization internals to modules.
- PR #17 remains OPEN / DRAFT / HOLD pending independent audit and Founder approval.
- This branch is separate from PR #17. This record does not authorize opening a PR, merging, tagging, releasing, publishing, deploying, or activating runtime behavior.
- Do not report PASS based on documentation or implementation presence alone.

## Current outcome

| Criterion | Decision | Current status |
|---|---|---|
| 02 | Durable audit contract + implementation | NOT PROVEN |
| 49 | Runtime capability broker + adapters | NOT PROVEN |
| 53 | Verified host identity | NOT PROVEN |
| 55 | Explicit role separation and grant integrity | NOT PROVEN |
| 56 | Field-level least privilege | NOT PROVEN |

This record closes zero criteria. It establishes ownership, dependencies, and objective exit gates for all five.
