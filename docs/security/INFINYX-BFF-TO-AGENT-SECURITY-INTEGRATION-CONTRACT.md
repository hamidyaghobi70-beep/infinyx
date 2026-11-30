# INFINYX — BFF to Agent Security Integration Contract

**Document ID:** INFINYX-SEC-AGENT-001  
**Version:** 1.0  
**Date:** 2026-11-30  
**Status:** IMPLEMENTATION CONTRACT — NOT OPERATIONAL APPROVAL

## 1. Objective

Establish one enforceable security path for executing an INFINYX Agent through the Web BFF.

Required flow:

`HTTP Request → BFF Session Validation → Authenticated Principal → Tenant Authorization → Trusted Agent Invocation → Core Protected Operation → Agent Runtime`

No component's isolated existence is sufficient evidence of integration. The complete request path must be connected and tested.

## 2. Security invariants

1. No Agent execution without a verified principal and authorized Tenant context.
2. Client-supplied `actorId`, `userId`, `tenantId`, role, or permission claims are never trusted as proof.
3. Every invocation is bound to one principal, Tenant, operation, resource scope, correlation ID, deadline, and cancellation signal.
4. Any missing, invalid, expired, revoked, or unavailable security context results in denial.
5. No public or alternate path may bypass Core Protected Operation and call Agent Runtime directly.
6. Tenant data access must use server-established Tenant context and least-privilege database credentials.
7. Request context must not be stored in mutable process-global state or shared across concurrent requests.
8. Audit records must identify actor, Tenant, operation, authorization decision, outcome, and correlation ID without recording secrets.

## 3. Required component contracts

### A. Web BFF

- Validate opaque server-side session, expiry, revocation, and account status.
- Resolve internal user identity from trusted server-side session data.
- Enforce CSRF protection for cookie-authenticated state-changing requests.
- Never expose session secrets or access tokens to browser code.
- Reject missing, expired, revoked, or invalid sessions.

### B. Authenticated Principal

Construct an immutable principal from verified evidence. Bind internal actor ID, session reference, authentication time, expiry, and revocation/freshness metadata.

A plain `userId` is not proof of authentication.

### C. Tenant Authorization

- Resolve active membership for the authenticated principal and selected Tenant.
- Resolve effective roles and permissions from trusted records.
- Authorize the requested operation and resource, not merely Tenant membership.
- Reject suspended, revoked, expired, or insufficient memberships.
- Bind the authorization result to the exact principal, Tenant, operation, and authorization version.

Use short database transactions. Do not hold membership locks during long AI/provider calls.

New requests after revocation must be denied. Sensitive writes must re-check authorization in their write transaction. In-flight cancellation behavior must be explicitly defined and tested.

### D. Trusted Agent Invocation

Only the trusted server composition root may create this capability.

It must bind:

- verified principal;
- authorized Tenant;
- operation/resource scope;
- authorization freshness/version;
- correlation ID;
- deadline and cancellation signal.

The capability must be runtime-unforgeable, not merely a TypeScript interface or structural type. A private factory with private identity tracking, such as a module-private WeakSet, is an acceptable approach.

Pass it explicitly through the request path. Do not use a mutable singleton provider to infer the current request.

### E. Agent and Core

- Public Agent entrypoints must require the trusted capability or become internal.
- All Agent execution must pass through Core Protected Operation.
- `AgentRuntime.execute` must not be reachable through a public bypass.
- Protected handlers must receive trusted actor/Tenant context, not only an operation ID and AbortSignal.
- Missing protected-operation capability must never trigger fallback to direct execution.
- Registration rollback and shutdown behavior must remain correct.

### F. Tenant Data and Audit

- Repositories must require verified Tenant context.
- Client-supplied Tenant IDs must never directly determine SQL access.
- Inventory RLS coverage table-by-table.
- Use least-privilege database roles.
- A custom `app.tenant_id` session setting alone is not an independent security boundary against arbitrary SQL under the same role.
- Audit allow, deny, failure, cancellation, and outcome-unknown results.
- Define idempotency behavior to prevent duplicate business effects.

## 4. Implementation work packages

| ID | Work |
|---|---|
| WP-01 | Repository-wide composition-root and symbol inventory |
| WP-02 | BFF session-to-principal adapter |
| WP-03 | Tenant membership and operation authorization |
| WP-04 | Runtime-unforgeable invocation capability |
| WP-05 | Agent/Core Protected Operation enforcement |
| WP-06 | Tenant-scoped repositories, RLS and DB-role verification |
| WP-07 | Audit and idempotency |
| WP-08 | End-to-end and adversarial security tests |
| WP-09 | Exact-SHA implementation evidence package |

## 5. Mandatory acceptance tests

- T-01: Missing session → deny before Agent.
- T-02: Invalid, expired, or revoked session → deny.
- T-03: Disabled account → deny.
- T-04: Forged actor/user identity → cannot change principal.
- T-05: Tenant without active membership → deny.
- T-06: Suspended or revoked membership → deny new invocation.
- T-07: Insufficient operation/resource permission → deny.
- T-08: Tenant substitution across request fields → no cross-Tenant access.
- T-09: Concurrent requests → no context contamination.
- T-10: Missing or forged invocation capability → deny.
- T-11: Direct Agent Runtime bypass → unavailable.
- T-12: Protected Operation or policy unavailable → fail closed.
- T-13: Revocation before sensitive write → write denied.
- T-14: Revocation during model execution → defined cancellation behavior; sensitive writes denied.
- T-15: Reused database connection → no previous Tenant context.
- T-16: Cross-Tenant SQL/RLS access → denied under actual runtime DB role.
- T-17: Failed Agent registration → protected operation rolled back.
- T-18: Duplicate idempotency key → no duplicate business effect.
- T-19: Audit outcomes → correlated, without secrets.
- T-20: Non-cooperative provider → fail-closed timeout and explicit unresolved state.

Tests must exercise the actual HTTP-to-Agent composition root, not just isolated helpers.

## 6. PR integration rules

1. Re-read live branch and PR heads before implementation.
2. PR #61 is a reference candidate, not an automatically applicable patch.
3. PR #79's direct Agent Runtime path must be addressed on the selected current Core base.
4. PR #70 and #71 components must be explicitly connected through a trusted composition root.
5. Preserve existing Core architecture; no rewrite from zero.
6. Use a dedicated feature branch and PR. Do not merge to main.
7. Report exact paths and SHAs before resolving any conflict that would weaken a security invariant.

## 7. Proane handoff requirements

Before implementation, provide:

- exact base branch and SHA;
- exact PR heads and base relationships;
- repository-wide symbol and composition-root inventory;
- file-by-file change plan;
- proposed API signatures;
- mapping of T-01 through T-20 to test files;
- schema/migration requirements;
- risks and unresolved decisions.

After implementation, provide:

- feature branch and PR URL;
- exact head SHA;
- changed-file inventory;
- test commands and results;
- proof that no direct Agent bypass remains;
- Tenant isolation evidence under the actual runtime DB role;
- known limitations.

## 8. Non-authorizations

This contract does not authorize production activation, real customer data, live merchant accounts, production credentials, external side effects, merge, release, deployment, or weakening fail-closed controls.

## 9. Disposition

Implementation contract ready for technical handoff.

**Security gate:** OPEN — NOT ACCEPTED.  
**Operational status:** NOT AUTHORIZED.

Acceptance requires implementation evidence at an exact commit SHA. This document alone does not close any security gate.
