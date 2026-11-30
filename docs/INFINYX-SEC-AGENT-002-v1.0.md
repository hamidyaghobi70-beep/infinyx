# INFINYX-SEC-AGENT-002
## Integration Design & Security Traceability

- **Version:** 1.0
- **Date:** 2026-11-30
- **Repository:** `hamidyaghobi70-beep/infinyx`
- **Baseline:** `INFINYX-SEC-AGENT-001 v1.0`
- **Status:** `DESIGN BASELINE — PENDING TECHNICAL VALIDATION`
- **Review type:** Architecture Design + Security Traceability
- **Scope:** Web BFF → Authentication → Tenant Authorization → Agent Invocation → Core Protected Operation

> This is a design baseline, not a security approval, implementation authorization, or permission to activate Agent. All findings inherited from the preceding Read-only report remain subject to fresh source and GitHub verification.

## 1. Purpose and boundaries

Define a fail-closed, traceable integration path between Web BFF, authenticated identity, tenant authorization, Agent invocation, and Core protected operations.

This document does **not** authorize source changes, commits beyond this document registration, merges, releases, deployments, production data access, external seller-account connections, or Agent activation. No security control may be bypassed or weakened.

## 2. Baseline and evidence

The preceding Read-only report recorded the following baseline; these values are historical report inputs, not claims about the live repository state at document-registration time:

| Item | Reported value |
|---|---|
| Core branch | `integration/infinyx-core-runtime-v1` |
| Core SHA | `a1f60af194d53e5452ba52cf3be914eb90a62764` |
| PR #61 head | `c2ed8076957060ca80dd7b47fb9f22700c439825` |
| PR #70 head | `00754a36a4e7bf4b1ac6c9685a79f2b3d00354f2` |
| PR #71 head | `fec1facf2917a2288bec1ca010d8b1e3e76bde65` |
| PR #79 head | `23859a44961ed7fb2f3138ea0af1c59e8322e9ff` |

Reported PR bases: #61 → `integration/infinyx-core-runtime-v1`; #70 → `feat/pr1-project-foundation`; #71 → `feat/pr2-tenant-membership-foundation`; #79 → `fix/infinyx-audit-remediations` (reported base SHA `79a2ea69b462d20012065929150a9033eb442611`). The earlier report described all four as Open/Draft. Re-fetch branch heads, PR metadata, ancestry, diffs, and CI evidence before relying on any of these values.

Reported architectural observations:
- Core startup: `src/server.ts`, with runtime lifecycle in `src/core/server-runtime.ts` and API composition in `src/api/app.ts`.
- Separate Web BFF startup: `src/web/main.ts`, with application composition in `src/web/application.ts`.
- AgentModule was not reported as registered in the primary Core composition root.
- A verified bridge from Web Session to Core Principal, and a production path connecting tenant membership to Agent execution, were not established by the earlier review.
- Principal contracts differ between PR #61 and PR #70.
- PR #79 uses a different base and requires explicit compatibility analysis.

These are report-derived observations and must be revalidated against the exact target SHA.

## 3. Security architecture and trust boundaries

Keep three concepts independent:

### 3.1 AuthenticatedPrincipal

Represents a server-verified internal identity, not a tenant grant. The canonical contract should be based on an internal user identity and include verified issuer/subject/audience, expiry, authentication time, and server-side session/revocation references as required by the implementation.

External JWT/OIDC identity and Web Session are evidence sources, not themselves an Agent execution principal. Principal creation must be restricted to trusted authentication code. A plain object with matching fields must not be sufficient to forge one; retain the existing runtime authenticity mechanism (e.g. private WeakSet or an equivalent robust design).

### 3.2 AuthorizedTenantContext

Represents a Principal's verified access to one tenant, derived from active membership and policy. It should bind tenant, membership identity/version, role/effective permissions, and validity metadata. A tenant ID supplied by a client is only a requested selection, never proof of access.

### 3.3 TrustedAgentInvocation

Represents narrowly scoped permission to invoke one operation against one resource. It must bind a valid Principal, AuthorizedTenantContext, operation/resource, request and correlation identifiers, cancellation semantics, and idempotency key where side effects are possible. It must be minted only by trusted server-side code, be non-forgeable, short-lived, and not transferable across requests.

Authentication, tenant authorization, and Agent execution remain separate gates:
- Valid Session does not imply tenant membership.
- Active membership does not imply permission for every operation.
- `actorId` does not prove authentication.
- `tenantId` does not prove authorization.
- Registering an Agent does not authorize an invocation.

## 4. Canonical Principal and PR #61/#70 compatibility

Do not merge the PR #61 Principal contract (reported to include `tenantId`) with PR #70's internal-user-oriented contract (reported to include `userId`) without resolving their semantic difference.

Design decision:
1. Use Internal User as the canonical identity subject.
2. Keep tenant authorization outside the base Principal.
3. Treat tenant claims in external tokens, if present, only as claims requiring server-side verification—not as standalone grants.
4. Preserve signature, issuer, audience, expiry, revocation, and runtime-authenticity checks.
5. Reject forged, expired, revoked, wrong-issuer, or wrong-audience Principals.
6. Client-controlled tenant changes must never change identity or confer access.

Acceptance requires explicit tests for each rejection case and proof that no fallback accepts an ordinary unverified object.

## 5. Server-side Session-to-Principal bridge

Target flow:

`HTTP Request → Session Cookie → Session Store → Session Validation → Account Validation → Internal Identity Resolution → AuthenticatedPrincipal`

The bridge must execute server-side and consume trusted Session Store/application results. Never trust `userId`, `actorId`, `tenantId`, roles, or scopes supplied by the browser. A public session endpoint response (e.g. `authenticated`, `userId`, `csrfToken`) is not itself a Core Principal. Do not expose token bundles to the browser or pass unnecessary secrets to Agent.

Validate Session existence, cookie integrity, expiry/revocation, account status, internal-user association, and CSRF/Origin requirements. Session Store, database, identity resolver, or verification failure must result in `DENY — NO AGENT EXECUTION`; no fallback to client-supplied identity is permitted.

## 6. Tenant authorization and database isolation

Target flow:

`AuthenticatedPrincipal → Tenant Selection → Membership Resolution → Role/Permission Resolution → Operation Authorization`

Use tenant transactions for short database work only. Do not keep a tenant transaction open across a long AI-provider call.

Recommended sequence:
1. Resolve verified Principal.
2. Open a short tenant-scoped transaction.
3. Verify active membership and resolve role/policy.
4. Authorize the requested operation.
5. Create a request-bound AuthorizedTenantContext.
6. Commit/release the transaction.
7. Mint TrustedAgentInvocation.
8. Execute Agent.
9. Re-check membership and authorization before sensitive writes.
10. Record outcome and audit evidence.

Membership revocation before invocation must deny execution. Revocation during execution must prevent new operations and cause sensitive writes to re-check current authorization. Cancellation behavior must be explicit and auditable. AI output must not automatically cause financial or commercial state changes.

PostgreSQL RLS must be retained, but a setting such as `app.tenant_id` is not by itself a complete security boundary against arbitrary SQL executed under the same database role. Verify actual runtime database roles, least privilege, table grants, connection-pool reuse, transaction-local context cleanup, cross-tenant access under the real restricted application role, and sensitive-table access. Repositories must not authorize access solely because a caller supplied a tenant ID.

## 7. Trusted invocation and Agent enforcement

Trusted invocation should be minted by a trusted factory and bound to the exact Principal, authorized tenant, operation, resource, and request. A private factory plus private runtime identity registry (for example WeakSet) is one candidate pattern, subject to validation against the actual codebase.

A caller provider must be request-scoped and sourced only from verified server context—not mutable global/singleton state or user input. Missing context must fail closed.

All public Agent entry points must enforce the capability. There must be no public bypass such as direct `AgentModule.execute(request) → AgentRuntime.execute(request)` without protected-operation authorization. Agent execution must enter through Core's protected operation path. No direct-execution fallback is allowed when capability validation fails.

Registration must be atomic: protected-operation registration and module registration either both succeed or roll back. Lifecycle, drain, shutdown, and in-flight cancellation must be covered.

## 8. Composition-root target

Reported composition points to revalidate:
- `src/server.ts`
- `src/core/server-runtime.ts`
- `src/api/app.ts`
- `src/web/main.ts`
- `src/web/application.ts`

Compose dependencies explicitly in a trusted layer. Conceptual order:
1. Configuration and secret providers.
2. Database pool and restricted database role.
3. Identity resolver.
4. Session adapter.
5. Tenant authorization service.
6. CoreEngine.
7. Trusted invocation factory.
8. AgentModule with explicit dependencies.
9. Atomic registration of Agent and protected operation.
10. HTTP request handler wired to the invocation flow.
11. Lifecycle and shutdown wiring.
12. Execution enablement only after all security gates pass.

Request path:

`HTTP → CSRF/Origin/Request Validation → Session Resolution → AuthenticatedPrincipal → Membership/Role → Operation Authorization → TrustedAgentInvocation → Core Protected Operation → AgentModule → AgentRuntime → Tenant-scoped Repository → Audit/Outcome`

## 9. PR integration plan (not a merge order)

- **A — Baseline:** refresh exact branch heads, PR bases/heads, ancestry, changed-file lists, and CI results.
- **B — PR #79:** inspect its actual diff against the chosen Core baseline; preserve valid hardening, test compatibility, and prevent security regressions.
- **C — PR #61:** validate protected operation, atomic registration, caller provider, lifecycle/shutdown, and absence of direct Agent bypass against the hardened Core.
- **D — PR #70:** settle canonical Principal, internal-user mapping, membership lifecycle, role resolution, tenant transactions, RLS, and pool isolation.
- **E — PR #71:** validate OIDC BFF, session store/revocation, CSRF, cookie security, Session-to-Principal bridge, and actual composition-root wiring.
- **F — Integration:** only after independent validation, design a coherent integration branch connecting authentication, tenant authorization, trusted invocation, protected operation, Agent runtime, and audit.

No PR is approved for merge merely by appearing in this sequence. Stop integration for unresolved Principal mismatch, forgeable actor/tenant context, Agent bypass, missing membership checks, weak RLS/pool isolation, non-atomic registration, missing required tests, failed build/typecheck/CI, or SHA drift.

## 10. Security traceability matrix T-01…T-20

Status vocabulary:
- `NOT VERIFIED`: insufficient evidence.
- `SOURCE EVIDENCE`: relevant source logic located.
- `TEST EVIDENCE`: a corresponding test exists.
- `EXECUTION VERIFIED`: test actually ran successfully against a named SHA.
- `ACCEPTED`: acceptance criteria and evidence are complete.

File existence alone is not execution evidence.

| ID | Security requirement | Acceptance test | Required evidence | Baseline |
|---|---|---|---|---|
| T-01 | No execution without Session | Missing cookie denied | BFF test + execution result | NOT VERIFIED |
| T-02 | Invalid Session rejected | Expired/revoked/invalid Session denied | Session Store test | NOT VERIFIED |
| T-03 | Inactive account rejected | Disabled/locked account cannot invoke Agent | Account validation test | NOT VERIFIED |
| T-04 | Identity spoofing prevented | Client `userId`/`actorId` ignored or rejected | Principal bridge test | NOT VERIFIED |
| T-05 | Membership required | Non-member cannot access selected tenant | Membership integration test | NOT VERIFIED |
| T-06 | Membership lifecycle enforced | Revoked/suspended/expired membership denied | Lifecycle test | NOT VERIFIED |
| T-07 | Role/policy enforced | Insufficient role cannot invoke operation | Authorization policy test | NOT VERIFIED |
| T-08 | Cross-tenant isolation | Tenant substitution cannot access other tenant data | RLS integration test | NOT VERIFIED |
| T-09 | Concurrent request isolation | Different actor/tenant requests share no context | Concurrency integration test | NOT VERIFIED |
| T-10 | Capability authenticity | Forged/missing/expired capability denied | Trusted invocation test | NOT VERIFIED |
| T-11 | No Agent bypass | Direct Runtime/Module access without capability blocked | Public API + bypass test | NOT VERIFIED |
| T-12 | Core fail-closed | Policy/Core unavailable means no execution | Protected operation failure test | NOT VERIFIED |
| T-13 | Revocation before write | Revoked membership blocks sensitive write | Transaction integration test | NOT VERIFIED |
| T-14 | Revocation during AI execution | Cancellation contract enforced; sensitive write re-authorized | Cancellation + write test | NOT VERIFIED |
| T-15 | Pool context cleanup | Reused connection cannot inherit prior tenant context | PostgreSQL pool test | NOT VERIFIED |
| T-16 | Real RLS enforcement | Cross-tenant SQL denied under actual app role | Restricted-role PostgreSQL test | NOT VERIFIED |
| T-17 | Atomic registration | Module registration failure rolls back protected operation | Registration failure test | NOT VERIFIED |
| T-18 | Idempotency | Duplicate key causes no duplicate business side effect | Idempotency integration test | NOT VERIFIED |
| T-19 | Safe audit | Actor/tenant/operation/outcome recorded without secrets | Audit integration test | NOT VERIFIED |
| T-20 | Uncooperative provider | Timeout/non-cooperation cannot cause unsafe execution or invalid settlement | Runtime termination/settlement test | NOT VERIFIED |

For every T-ID, record: (1) exact requirement, (2) source file/function, (3) test file/name, (4) command/CI run/result/SHA, and (5) acceptance decision plus residual limitations.

A test on a different SHA does not prove the target SHA. Unit mocks do not prove PostgreSQL isolation. A rejection assertion alone does not prove absence of side effects. Agent tests alone do not prove Session or tenant security.

## 11. Additional test package

Authentication: issuer/audience, expiry, JWKS rotation, forged Principal, Session revocation, disabled account, CSRF/Origin.

Tenant: membership-version and role changes, revocation, concurrent tenant requests, pool reuse, rollback, restricted DB role, cross-tenant SQL.

Agent: capability forgery/absence/expiry, operation/resource substitution, direct Runtime bypass, atomic registration failure, shutdown during execution, cancellation during provider call.

Business side effects: duplicate order prevention, evidence-based sales attribution, client tampering with amount/commission, blocking writes after authorization revocation, audit of order/commission changes, and separation of AI proposals from approval/recording.

## 12. Work packages and dependencies

| Package | Scope | Deliverable |
|---|---|---|
| WP-01 | Baseline verification | Verified SHA and PR graph |
| WP-02 | Principal contract | Canonical identity contract |
| WP-03 | Session bridge | Trusted server-side adapter |
| WP-04 | Tenant authorization | Membership and role resolution |
| WP-05 | Trusted invocation | Non-forgeable scoped capability |
| WP-06 | Core/Agent enforcement | No bypass; protected path enforced |
| WP-07 | Tenant data boundary | RLS and repository enforcement |
| WP-08 | Audit/idempotency | Safe audit and duplicate-effect prevention |
| WP-09 | Traceability | T-01…T-20 evidence matrix |
| WP-10 | Integration validation | Full tests on final integration SHA |

Dependency order: WP-01 → WP-02 → WP-03 → WP-04 → WP-05 → WP-06. WP-07 and WP-08 are required before operational acceptance of sensitive paths. WP-09 is maintained continuously. WP-10 occurs only after the integrated revision is frozen.

## 13. Security gates

**Gate 0 — Baseline:** exact SHA, PR base/head, shared-file and ancestry analysis, and CI evidence verified.

**Gate 1 — Identity:** canonical Principal, valid Session bridge, anti-forgery, and Session revocation proven.

**Gate 2 — Tenant authorization:** membership/role from trusted source, request-bound tenant context, RLS under actual restricted role, and revocation enforcement proven.

**Gate 3 — Agent invocation:** trusted capability, no direct bypass, protected operation mandatory, and atomic registration proven.

**Gate 4 — Security tests:** T-01…T-20 traceable and executed on target SHA; PostgreSQL/integration tests pass; no unresolved Critical/High findings.

**Gate 5 — Final security acceptance:** source and execution evidence reviewed, residual risks documented, independent audit completed, and separate acceptance decision issued.

Passing a gate closes only that gate; it does not authorize release or production deployment.

## 14. Risks and open decisions

| Topic | Risk | Required decision/evidence |
|---|---|---|
| PR #61/#70 Principal | Identity/tenant semantic mismatch | Canonical contract |
| Session bridge | Agent invocation without verified identity | Trusted adapter |
| Tenant membership | Access without membership check | Authorization service |
| Role-to-policy | Unauthorized operation | Explicit policy mapping |
| Trusted invocation | Forged caller/context | Runtime capability |
| Composition root | Unsafe registration/execution path | Composition design |
| PR #79 | Core change conflict | Actual diff and ancestry analysis |
| PostgreSQL RLS | Overstated protection from session setting | Restricted-role verification |
| T-01…T-20 | No execution proof | Completed traceability |
| Provider timeout | Uncooperative in-flight work | Termination/settlement proof |

## 15. Implementation handoff requirements

Before any implementation authorization, provide:
1. Exact selected base SHA.
2. Fresh PR #61/#70/#71/#79 heads.
3. Commit ancestry and dependency graph.
4. Complete shared-file/conflict inventory.
5. Final Principal and Invocation API contracts.
6. File-by-file change plan.
7. Mapping of each change to WP and T-ID.
8. Database role/migration plan.
9. Test commands and execution plan.
10. Risks and rollback plan.

After separately authorized implementation, deliver branch/PR and head SHA, source-change inventory, typecheck/build results, unit/integration/PostgreSQL results, Agent-bypass evidence, completed traceability matrix, and unresolved limitations.

## 16. Final design decision

**Security status: `BLOCKED`.**  
**Design status: `DESIGN BASELINE — PENDING TECHNICAL VALIDATION`.**

Decisions:
1. Authentication, tenant authorization, and Agent invocation remain separate boundaries.
2. Canonical Principal is based on Internal User.
3. Tenant access derives from verified membership, not client claims.
4. Web Session reaches Principal only through a server-side bridge.
5. Agent execution requires Trusted Invocation and Core Protected Operation.
6. Public direct AgentRuntime execution is prohibited.
7. Tenant transactions do not remain open during AI-provider calls.
8. Sensitive writes re-check authorization and tenant context.
9. RLS and least-privilege DB roles remain mandatory and require real evidence.
10. PR integration follows verified compatibility, not presumed merge order.
11. T-01…T-20 require source, test, and execution evidence.
12. No gate is closed by code or test-file existence alone.

| Action | Authorization |
|---|---|
| Architecture design / traceability / Read-only audit | Allowed |
| Source changes | NOT AUTHORIZED |
| Commit/push beyond registration of this document | NOT AUTHORIZED |
| Merge | NOT AUTHORIZED |
| Release/deploy | NOT AUTHORIZED |
| Agent activation | NOT AUTHORIZED |

**Conclusion:** The integration remains blocked until the complete Session → Principal → Tenant Authorization → Trusted Agent Invocation chain is demonstrated and the relevant gates pass. This document records a design baseline only; it is not proof of implementation or security acceptance.

## 17. Registration note

This document is registered as a documentation artifact on the documentation branch. The repository change is limited to this file; no application source, PR, merge, release, deployment, or Agent runtime was changed or activated.
