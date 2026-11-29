# Stage 4 Tenant Authority — Owner Decision Options and Recommended Defaults

Status: **D1–D8 owner-approved as the first-version policy baseline; documentation only. Implementation remains separately gated.**

## 1. Purpose

The detailed membership-registry design (PR #96) deliberately leaves operational choices open. This companion memo turns those choices into bounded options and recommends a conservative first-version baseline.

The goal is to minimize authorization ambiguity, administrative attack surface, and implementation scope while preserving future extension paths. Each recommendation below requires explicit owner approval before it becomes a binding design decision.

## 2. Constraints carried forward

- The server-side membership registry is the authoritative source for current tenant membership and application permissions.
- Authentication remains provider-neutral; no identity provider is selected.
- Client-provided idempotency tokens are opaque retry correlation values, never authentication or authorization credentials.
- Every request/retry authenticates and authorizes before resolving an operation record.
- Unresolved operations are never blindly replayed; recovery is separate and audited.
- PostgreSQL local/self-hosted and synthetic-only test data remain the current Stage 4 direction.
- No production credentials, hosted service, production use, schema/API freeze, runtime integration, merge, release, or deployment is authorized here.

## 3. Recommended first-version decision set

### D1 — Tenant lifecycle ownership

**Recommendation:** one explicitly designated platform owner controls tenant creation, activation, suspension, closure, and administrative recovery in the first version.

Options:
- A. Single platform owner (recommended): simplest authority model; no delegated platform-admin hierarchy.
- B. Delegated platform administrators: more flexible, but requires a platform-level role hierarchy, onboarding/offboarding, and separation-of-duties policy.
- C. Self-service tenant creation: not recommended for the first version; expands abuse, provisioning, and resource-control surfaces.

Proposed guardrails:
- No implicit tenant creation from a request or tenant selector.
- Tenant creation starts in a non-active state and requires an explicit activation action.
- Tenant closure blocks new ordinary operations but does not purge data or erase unresolved operation/audit evidence.
- All lifecycle transitions record the acting principal, time, action, safe reason code, and correlation ID.

### D2 — Membership administration and invitations

**Recommendation:** platform-owner-controlled membership provisioning; defer invitations and tenant-admin self-service until an authentication provider and verified identity lifecycle are selected.

Options:
- A. Owner-managed membership (recommended for initial local/self-hosted version): members are provisioned through a trusted administrative path; no public invitation endpoint.
- B. Tenant-admin invitations: useful later, but requires a secure invitation delivery/acceptance process and a clear rule about who may invite administrators.
- C. Open/self-service join: not recommended.

Proposed guardrails:
- A tenant member cannot grant or elevate their own membership.
- Membership activation, suspension, revocation, and reinstatement are explicit audited transitions.
- Revocation does not delete membership history or unresolved operation state.
- If invitations are later introduced, use one-time bounded tokens stored as digests and bind acceptance to the intended verified principal.

### D3 — Role model

**Recommendation:** fixed, platform-defined role bundles for the first version; no custom tenant-defined roles.

Candidate tenant-scoped roles:
- `tenant_reader`: memory read.
- `tenant_contributor`: memory read and write.
- `tenant_maintainer`: memory read, write, and delete.

Administrative capabilities should remain separate from these ordinary memory roles:
- tenant lifecycle and membership provisioning: platform-owner capability;
- role assignment: platform-owner capability initially;
- audit review: separate capability, not implied by a memory role;
- unresolved-operation recovery: separate privileged capability, not implied by tenant administration or ordinary memory roles.

This avoids a generic `admin=true` permission and prevents ordinary tenant administrators from acquiring platform-wide powers. The exact role names and permission catalog must be aligned with actual Core operations before implementation.

### D4 — Permission granularity

**Recommendation:** keep memory read, write, and delete independently enforceable. Do not bundle deletion into ordinary write permission.

Proposed first-version permission families:
- `memory.read`
- `memory.write`
- `memory.delete`
- `membership.manage` (platform-owner only initially)
- `tenant.manage` (platform-owner only initially)
- `audit.review` (separately granted)
- `operation.recovery.inspect` and `operation.recovery.classify` (separately granted)

No ordinary role receives audit or recovery permissions by implication. Permission names are illustrative until mapped to actual operation definitions and resource scopes.

### D5 — Administrative separation and approval

**Recommendation:** for the initial single-owner local environment, permit the designated owner to perform administrative actions, but require reason capture and durable audit for sensitive changes. Do not invent a second approver where no independent administrator exists.

For a future multi-operator deployment:
- consider two-person approval for platform-owner transfer, emergency recovery that could change operation classification, and destructive retention/purge actions;
- keep routine membership suspension/revocation immediately effective;
- require independent review for high-impact changes where operationally feasible.

This is a staged control, not a claim that a single-person process is equivalent to dual control.

### D6 — Revocation and in-flight operations

**Recommendation:** define an authorization linearization point at the successful, consistent server-side authorization decision for each attempt.

Proposed semantics:
1. If revocation is committed before the attempt's authorization decision, the attempt is denied.
2. If an attempt was already authorized before revocation, that already-admitted attempt may finish only within a strict operation deadline and its bounded execution budget.
3. Any later request or retry must reauthenticate and reauthorize; after revocation it is denied.
4. Revocation never starts a new execution, creates a replacement logical operation ID, or replays an unresolved write/delete.
5. A denied caller receives no operation-existence or result details; separately authorized recovery handles unresolved outcomes.

Important limitation: this is not instantaneous cancellation of work already admitted. The implementation must ensure authorization reads have a consistent snapshot/version and enforce bounded operation deadlines. If the system cannot enforce that bound, it must not claim this policy is met.

Alternative B is to attempt to cancel all in-flight operations on revocation. This is more complex and cannot reliably undo a memory effect that has already occurred. It is not recommended as the baseline.

### D7 — Operator recovery authority

**Recommendation:** recovery is a separate platform-owner-only capability in the initial version, with mandatory reason, evidence reference, and durable audit record.

Allowed baseline actions:
- inspect authoritative audit and backend evidence;
- classify an operation as resolved, failed, or still unknown only when evidence supports that classification;
- preserve the original logical operation ID and execution history.

Not allowed:
- blind replay of a write/delete;
- declaring an operation absent because a lookup timed out;
- creating a new operation ID to bypass an unresolved one;
- exposing another tenant's operation state to an ordinary member.

Any action that changes memory state or retries an effect requires a separately approved recovery protocol; this memo does not authorize it.

### D8 — Registry availability and freshness

**Recommendation:** online authoritative membership/permission check on every protected request; no positive authorization cache and no offline grace in the first version. Registry timeout, inconsistent response, or unavailability fails closed before a memory effect begins.

The exact timeout and deadline must be selected from measured local behavior and the resource/deadline policy, not guessed in this memo. Separate process liveness from authorization readiness. An administrative-only degraded mode is not needed for the initial design.

## 4. Cross-cutting invariants

- Authentication and current authorization precede idempotency lookup and operation-result disclosure.
- Tenant selection is context, not authority.
- Membership/role facts for one authorization decision come from a consistent snapshot or version-checked equivalent.
- Revocation does not erase unresolved operations or audit evidence.
- A registry outage is never treated as an empty registry or permission to fall back.
- Tenant isolation is enforced in both application logic and database constraints/privileges.
- Administrative changes are auditable and do not store raw credentials, bearer tokens, invitation tokens, or idempotency tokens.
- Synthetic principals, tenants, and memberships only in automated tests.
- Retention, backup, and restore must preserve the evidence needed to prevent duplicate effects.

## 5. Decisions explicitly not recommended for the first version

- User self-service tenant creation.
- Public invitation endpoints before identity-provider and delivery contracts are selected.
- Tenant-defined custom roles.
- A generic all-powerful tenant-admin role.
- Offline authorization grace or stale-positive membership caching.
- Automatic replay of unresolved memory writes/deletes.
- Caller access to unresolved operation status after current membership is revoked.
- Runtime schema/API implementation before the owner decisions and acceptance tests are complete.

## 6. Owner decision checklist

Please approve or amend each recommendation explicitly. Silence, “continue,” or review of this memo is not approval.

| ID | Decision requested | Recommended default |
| --- | --- | --- |
| D1 | Who controls tenant lifecycle? | One designated platform owner |
| D2 | Who manages membership? | Owner-managed; invitations deferred |
| D3 | Role model? | Fixed platform-defined roles; no custom roles |
| D4 | Permission granularity? | Separate read/write/delete; audit/recovery separate |
| D5 | Administrative approval? | Single owner with reason + audit initially; consider dual control later |
| D6 | Revocation semantics? | Deny later attempts; bounded already-authorized in-flight attempt may finish |
| D7 | Recovery authority? | Platform owner only; inspect/classify, no blind replay |
| D8 | Registry availability? | Online check every request; fail closed; no cache/offline grace |

The owner may approve the whole recommended baseline or decide individual items independently. Any amendment must be reflected in the decision register and the detailed design before implementation.

## 7. Non-goals and approval boundary

This memo does not select an authentication provider, finalize principal lifecycle, define final PostgreSQL schema or grants, freeze public routes/headers/API, select numerical timeouts, define retention periods, or approve runtime integration.

It does not change code, database schema, CI, credentials, or production configuration. It does not authorize merge, release, deployment, or production use.

## 8. Provenance

Companion design:
- `docs/engineering/stage4-tenant-membership-registry-detailed-design-proposal.md`, PR #96, head `b23adc4242a68efa5bc93ec2065fccd986f24116`.

Identity authority direction:
- `docs/engineering/stage4-authentication-principal-and-tenant-authority-proposal.md`, PR #95, head `8333f302ecbf5d8542c37d0d6c54924b19e1edaa`.

This document is a recommendation package awaiting explicit owner decisions.


## 9. Owner decision record — D1 through D8 first-version baseline

**Decision date:** 2026-11-29  
**Decision authority:** INFINYX Founder/Owner  
**Decision:** The owner explicitly approved all eight recommended defaults D1–D8 as the first-version policy baseline, including the bounded in-flight-operation qualification under D6.

Approved baseline:
- **D1:** One designated platform owner controls tenant creation, activation, suspension, closure, and administrative recovery.
- **D2:** Membership is owner-managed; invitations and tenant-admin self-service are deferred.
- **D3:** Fixed platform-defined tenant roles only; no custom roles in the first version.
- **D4:** Memory read, write, and delete remain separately enforceable; audit and recovery permissions remain separate capabilities.
- **D5:** The single designated owner may perform initial administrative actions with reason capture and durable audit. This is not represented as equivalent to dual control; stronger separation may be considered for a future multi-operator deployment.
- **D6:** Revocation denies later attempts. An attempt authorized before revocation may finish only within a strict, enforced operation deadline and bounded execution budget. This is not unlimited continuation or guaranteed cancellation. If the bound cannot be enforced, the implementation must not claim conformance.
- **D7:** Recovery is platform-owner-only initially, with reason/evidence and durable audit; inspection/classification only when supported by evidence. No blind replay or effect retry is approved.
- **D8:** Every protected request performs an online authoritative membership/permission check; no positive authorization cache or offline grace in the first version; registry failure is fail-closed before a memory effect begins.

**Approval boundary:** This approves the architectural policy baseline only. It does not approve a concrete database schema, migrations, SQL grants, API/routes/headers, authentication provider, provisioning workflow implementation, numeric deadlines/timeouts, cache design beyond the stated no-positive-cache baseline, runtime wiring, production credentials/data/use, or any implementation PR merge, release, or deployment. Those require their own design/evidence and, where applicable, separate owner authorization.

**D6 implementation gate:** The numerical operation deadline and bounded execution budget remain intentionally unspecified here. They must be selected from the approved resource/deadline policy and validated before runtime implementation. Revocation semantics must be tested against concurrent authorization and revocation using a consistent snapshot/version.

This record supersedes the earlier statement in this memo that every recommendation remains unapproved. The approval applies to the eight policy defaults and their stated qualifications only.
