# Stage 4 Tenant Membership Registry — Detailed Design Proposal

Status: **Proposed; architecture direction only; no schema, API, provisioning workflow, role model, runtime integration, or production authorization approved.**

## 1. Purpose and scope

This document turns the owner-approved tenant-authority direction into a reviewable implementation design without prematurely committing to a database schema or public API.

The server-side membership registry is authoritative for current tenant membership and application permissions. Validated identity establishes the principal; a tenant selector only identifies the requested context. Neither a token claim nor possession of an idempotency token grants tenant access.

This proposal covers:
- registry domain and relational modeling options;
- tenant and membership lifecycle;
- administrative authority and separation of duties;
- permission evaluation and resource scope;
- revocation freshness and cache policy;
- registry outage behavior;
- unresolved-operation handling after access changes;
- acceptance tests and remaining owner decisions.

It does not select an authentication provider, define final SQL/API contracts, create schema or middleware, or authorize runtime integration.

## 2. Approved inputs and constraints

The design preserves these already-approved directions:
1. A provider-neutral verified-principal boundary; no provider has been selected.
2. A hybrid identity/tenant model: verified identity may carry a tenant-selection hint, but the server-side registry is authoritative for current membership and application permissions.
3. The client supplies an opaque idempotency token per logical request and reuses it on retries. The server scopes and durably maps it to one internal logical operation ID.
4. Every retry re-authenticates and re-authorizes before resolving the scoped operation record.
5. Local/self-hosted PostgreSQL is the current database direction; automated tests use synthetic identities and tenants only.
6. No production credentials, real customer data, hosted dependency, merge, release, or deployment is part of this proposal.

## 3. Domain model

Keep the following concepts distinct. They may map to separate tables or another durable representation after schema review.

### 3.1 Tenant

A tenant is an application-owned isolation boundary with:
- immutable internal tenant ID;
- stable, non-secret tenant reference/slug if externally needed;
- lifecycle state;
- creation and state-transition metadata;
- optional display metadata kept separate from security identity.

Tenant display name or slug is not an authorization credential. Renaming a tenant must not change its immutable ID or silently transfer its data.

Suggested lifecycle states:
- `PENDING`: created but not yet available for normal member operations;
- `ACTIVE`: normal authorized operations may be considered;
- `SUSPENDED`: ordinary tenant operations are denied;
- `CLOSED`: permanently unavailable for new operations; retained records follow approved retention policy.

Do not physically delete a tenant while it has unresolved operation records, retained audit evidence, or data whose ownership would become ambiguous. Any eventual deletion/purge is a separately governed retention operation, not a membership toggle.

### 3.2 Principal

A principal is the application’s stable internal reference to a successfully authenticated subject. The external identity key is the validated issuer + stable subject pair, not email, display name, or mutable username.

The registry may reference an internal principal UUID. It must not accept a principal UUID supplied by a request as proof of identity. Principal lifecycle (provisioning, linking, disabling, recovery) remains coupled to the still-unselected authentication mechanism and requires its own owner decision.

### 3.3 Membership

A membership connects one principal to one tenant and carries lifecycle state plus authorization assignments.

Suggested states:
- `INVITED`: invitation issued but not accepted/activated;
- `ACTIVE`: membership may authorize operations subject to current permissions;
- `SUSPENDED`: temporarily blocked;
- `REVOKED`: access withdrawn; terminal for that membership record.

Reinstatement should be an explicit audited transition. Prefer a new membership generation or a deliberate reactivation event over silently rewriting historical membership facts. A revoked membership must never become active merely because an old token, session, or idempotency key is replayed.

A uniqueness rule should prevent multiple simultaneously active memberships for the same principal/tenant pair. Historical membership generations may be retained for audit and recovery.

### 3.4 Role and permission assignment

Keep role definitions separate from membership state:
- a role is a named bundle of permissions;
- a permission is an explicit action on a resource class or operation definition;
- a membership-role assignment is tenant-scoped and time-bounded/auditable;
- optional resource constraints must be explicit and server-enforced.

Do not encode permissions as arbitrary caller-provided strings or trust role claims from a token as the authoritative application grant.

## 4. Relational design direction (not final schema)

For PostgreSQL, the recommended starting point is a normalized relational model with explicit foreign keys and tenant-scoped uniqueness. Candidate logical relations:

| Logical relation | Responsibility |
| --- | --- |
| `tenants` | Immutable tenant identity and current lifecycle state |
| `principals` | Internal principal reference and validated issuer/subject identity key |
| `memberships` | Principal-to-tenant relationship and current lifecycle state |
| `roles` | Tenant-scoped or platform-defined role definitions |
| `permissions` | Stable permission catalog |
| `role_permissions` | Role-to-permission grants |
| `membership_roles` | Current and historical role assignments |
| `membership_events` | Auditable invitations, activations, suspensions, revocations, and changes |

This is a conceptual inventory, not approved table names or DDL. The final design must decide whether roles are tenant-defined, platform-defined, or a constrained combination; whether membership history is event-sourced or represented with temporal rows; and how platform-level administration is represented.

Required invariants:
1. Every membership references exactly one existing tenant and one existing principal.
2. A principal cannot gain access from a tenant selector, token claim, or idempotency token alone.
3. Active membership and permission checks are tenant-scoped.
4. Cross-tenant foreign-key and query paths cannot accidentally associate a role or assignment with another tenant.
5. Security-sensitive state changes have actor, timestamp, reason/classification, and correlation metadata, without storing raw credentials or unnecessary personal data.
6. Historical evidence is not overwritten by routine state updates.
7. Database constraints and restricted database roles provide defense in depth; application filtering alone is insufficient.
8. Registry writes are performed only by a narrowly authorized administrative/service boundary, not by ordinary memory-operation modules.

## 5. Tenant lifecycle and administrative ownership

The following is the proposed lifecycle; ownership and exact workflows remain open.

### 5.1 Tenant creation

- Tenant creation is an explicit administrative action.
- The creator must be authenticated and hold a platform-level tenant-provisioning permission.
- Creation produces a `PENDING` tenant with a stable internal ID.
- Activation requires a separate explicit step or policy gate; do not make an unverified requester's first tenant selection auto-create a tenant.
- Creation and activation events are audited.

### 5.2 Invitations and membership activation

- An administrator with tenant membership-management authority invites a principal using a provider-neutral identity reference or a separately verified invitation flow.
- An invitation is scoped to exactly one tenant and has bounded validity.
- Invitation acceptance requires successful authentication of the intended principal and a current, unexpired invitation.
- Invitation tokens, if used, are one-time, high-entropy, stored only as a suitable digest, and never treated as a login credential.
- Replaying an invitation cannot create duplicate active memberships.
- Invitation delivery and email-address ownership are not specified because no identity provider or messaging service has been selected.

### 5.3 Suspension and revocation

- Suspension blocks ordinary access while preserving membership history.
- Revocation is an explicit audited state transition.
- Every protected request and retry observes current membership state under the approved freshness policy.
- Revocation does not delete unresolved operation/idempotency/audit records and does not trigger replay.
- A membership grant after revocation requires an explicit new administrative decision and auditable transition; it must not silently restore prior role grants unless policy explicitly says so.

### 5.4 Tenant suspension and closure

- Tenant suspension blocks ordinary tenant-scoped operations regardless of an individual's active membership.
- Tenant closure blocks new operations and normal member access.
- Unresolved operations remain retained and visible only through separately authorized recovery procedures.
- Data retention/purge must follow the separate approved retention and backup policies; tenant closure is not a shortcut around them.

### 5.5 Separation of duties

Recommended administrative capabilities should be distinct:
- platform tenant provisioning;
- tenant membership administration;
- role/permission administration;
- security/audit review;
- unresolved-operation recovery.

A single owner may initially hold multiple capabilities in a local development environment, but the model should not require the same actor to both grant access and approve sensitive recovery. High-risk changes should support reason capture and independent review when the operational model permits it.

No self-service tenant creation, public invitation endpoint, or default administrator account is authorized by this proposal.

## 6. Authorization model

### 6.1 Recommended starting model: RBAC with explicit operation permissions

Start with role-based access control (RBAC), but make the underlying permission catalog explicit and stable. Avoid an unbounded, ad-hoc role/permission language in the first runtime version.

A permission should identify at least:
- action (for example, memory read, memory write, memory delete, membership administration, role administration, tenant administration, audit review, recovery classification);
- resource class or operation definition;
- scope (tenant-wide or a narrowly defined resource scope).

The final permission vocabulary must be derived from actual Core operations and API surfaces, not invented independently of the codebase.

Suggested separation:
- ordinary memory permissions: read, write, delete, each independently granted;
- tenant administration: invite, activate, suspend, revoke membership;
- role administration: assign/remove approved roles, with stricter authority than ordinary member access;
- audit review: read audit metadata under privacy constraints;
- recovery: inspect/classify unresolved operations under a dedicated audited procedure.

A generic `admin=true` flag is not sufficient. A role named “owner” or “admin” must resolve to explicit grants and scope.

### 6.2 Authorization decision

For every protected request:
1. Verify authentication and resolve the stable principal.
2. Resolve the requested tenant selector to an internal tenant.
3. Check tenant state is `ACTIVE`.
4. Check membership is `ACTIVE`.
5. Resolve current role assignments and effective permissions.
6. Authorize the requested operation definition, action, and resource.
7. Only after authorization, resolve the scoped idempotency mapping and operation state.
8. Do not start a memory effect while any required decision or durable lookup is unavailable or unresolved.

The decision must be server-created and immutable for the duration of that attempt. Membership, tenant state, and role/permission facts must not be assembled from mutually inconsistent snapshots; use a transactionally consistent read or a version/generation check that detects intervening changes. Feature modules cannot add permissions, change tenant scope, or supply an alternate principal.

### 6.3 Deny by default

- Missing, unknown, malformed, ambiguous, or stale authorization facts deny access.
- No implicit permission inheritance across tenants.
- No permission inferred from tenant creation, invitation delivery, token claims, or previous successful requests.
- Unknown operation definitions are denied until explicitly mapped to permissions.
- Permission changes affect subsequent requests according to the approved freshness policy.

## 7. Revocation freshness and caching

**Recommendation for the first implementation: online authoritative check on every protected request; no positive membership/permission cache initially.**

This is the simplest correctness model for revocation and retry safety. It makes membership removal and permission changes effective at the next request that successfully reaches the authority.

If performance later requires caching, it must be a separate reviewed change with:
- explicit maximum staleness;
- invalidation on membership, tenant, and role changes;
- a version/generation mechanism preventing stale grants from surviving revocation;
- bounded TTL and memory use;
- fail-closed behavior when freshness cannot be established;
- tests for revocation racing with retries and concurrent operations.

Do not use a cache whose stale positive entry can authorize a retry after revocation. A cache hit is not proof of current membership unless the invalidation/freshness protocol is demonstrated.

An online check cannot retroactively cancel an already-authorized in-flight request. The runtime contract must separately define the authorization linearization point: whether a request authorized immediately before revocation may complete, and how long an in-flight operation may continue. This requires an owner decision and bounded execution deadlines; do not imply instantaneous cancellation.

## 8. Registry availability and failure semantics

The membership registry is a security authority, not an optional enrichment service.

Recommended behavior:
- Registry unavailable, timeout, malformed result, or inconsistent state: fail closed.
- Never interpret lookup failure as “no membership record, therefore create one”.
- Never fall back to token tenant claims, caller-supplied actor/tenant fields, a stale positive cache, or a local permissive mode.
- Do not begin a memory read/write/delete when current authorization cannot be established.
- Return a generic availability/authorization failure without revealing whether another principal or tenant exists.
- Record only safe diagnostic classifications and correlation IDs; do not log credentials, raw tokens, memory values, or full request payloads.

Health reporting may distinguish process health from authorization-authority readiness. A process can be alive while protected operations are unavailable because the registry cannot be reached. Readiness semantics and any administrative-only degraded mode require a separate decision.

No offline authorization grace period is recommended for the initial design.

## 9. Unresolved operations after membership changes

This section is critical to preserving the approved idempotency and `MEMORY_OUTCOME_UNKNOWN` contracts.

If membership or tenant access is revoked while an operation is unresolved:
- the caller must authenticate and pass current authorization before ordinary status lookup;
- lack of current access must not reveal operation existence or result;
- the unresolved durable operation remains retained;
- the system must not create a new logical operation ID for the same scoped token because access was revoked;
- no memory write/delete is automatically retried or replayed;
- restoration of membership does not itself trigger effect replay;
- any recovery path is a separate privileged operation, with explicit operator identity, reason, evidence, and durable audit.

The exact policy for a formerly authorized caller who is now denied access but needs to learn whether an earlier operation completed remains an owner decision. A safe default is to disclose no operation details to that caller and route recovery through a separately authorized operator process.

Operator recovery may inspect authoritative audit/backend evidence and classify an operation. It must not treat an unavailable registry or ambiguous backend result as proof that the effect did not occur.

## 10. Privacy and audit minimization

The registry should store only identity and authorization facts required for its function.

- Keep external issuer/subject identity references separate from display/profile attributes.
- Do not store bearer tokens, session secrets, raw invitation tokens, or raw idempotency tokens.
- Avoid copying email/profile attributes into audit events unless a justified operational requirement is approved.
- Record state transitions with internal principal/tenant references, actor reference, timestamp, action, safe reason code, and correlation ID.
- Restrict audit visibility; tenant administrators should not automatically gain platform-wide audit access.
- Define retention and deletion together with the existing Stage 4 retention, durable audit, and backup/restore proposals.

## 11. Security and concurrency requirements

Before runtime integration, demonstrate:
1. Concurrent invitation acceptance creates at most one active membership.
2. Concurrent role changes do not produce a partially applied permission set, and each authorization decision observes one consistent snapshot or detects a version change.
3. Membership revocation racing with a retry follows one documented authorization linearization rule.
4. Tenant suspension denies all ordinary tenant operations, including retries.
5. A registry timeout never falls back to cached positive authorization.
6. A cross-tenant selector cannot read membership, role, or operation existence from another tenant.
7. Ordinary memory modules cannot write membership or role records.
8. Administrative state transitions are auditable and protected from unauthorized mutation.
9. A restored registry and operation registry cannot forget unresolved operations in a way that permits duplicate effects.
10. No recovery path blindly replays a memory write/delete.

Use transaction boundaries and uniqueness constraints for concurrent state changes. Do not claim exactly-once memory effects or atomicity across the membership database, audit database, and memory backend without a separately proven design.

## 12. Acceptance criteria before runtime integration

- [ ] Stable principal identity comes only from a verified authentication boundary.
- [ ] Tenant membership and permissions are resolved from the server-side registry.
- [ ] Tenant claims and caller-supplied tenant/principal fields cannot grant access.
- [ ] Tenant, membership, and role lifecycle states have explicit allowed transitions.
- [ ] Tenant provisioning and membership administration are authenticated, authorized, and audited.
- [ ] Permission catalog maps actual operation definitions to explicit actions and scopes.
- [ ] Read, write, and delete permissions are independently expressible.
- [ ] Cross-tenant access and existence disclosure are prevented.
- [ ] Revocation and permission changes have a documented freshness/linearization contract.
- [ ] Tenant, membership, and role facts used for one authorization decision come from a consistent snapshot or a version-checked equivalent.
- [ ] Registry outage fails closed and causes no memory effect.
- [ ] No stale positive cache or offline grace period is used by default.
- [ ] Revocation does not delete unresolved operation records or trigger replay.
- [ ] Operator recovery is separately authorized and audited.
- [ ] Invitations, membership changes, and role updates are concurrency-safe.
- [ ] All automated tests use synthetic principals, tenants, and memberships.
- [ ] Retention and restore behavior is consistent with Stage 4 policies.

## 13. Owner decisions required

The owner must explicitly decide the following before schema/API design is frozen or runtime integration begins:

1. **Tenant lifecycle ownership:** who may create, activate, suspend, close, and recover a tenant; whether one owner or delegated platform administrators perform these actions.
2. **Membership administration:** who may invite, activate, suspend, revoke, and reinstate members; whether tenant administrators may manage other administrators.
3. **Invitation model:** whether invitations exist in the first version, and the verified identity/delivery/expiry/acceptance contract.
4. **Role model:** platform-defined roles, tenant-defined roles, or a constrained hybrid; whether custom roles are permitted.
5. **Permission granularity:** exact operation/resource permission vocabulary, including whether read/write/delete and audit/recovery are separate.
6. **Administrative separation:** which high-risk actions require a second approver or independent review.
7. **Revocation linearization:** whether an already-authorized in-flight operation may complete after a membership/tenant revocation, and the maximum allowed execution window.
8. **Operator recovery authority:** who may inspect/classify unresolved operations after revocation and what evidence/action is allowed.
9. **Availability policy:** acceptable registry timeout/deadline and whether any administrative-only degraded mode is needed. No protected-operation offline grace is recommended.
10. **Retention and privacy:** membership history, invitation metadata, and administrative audit retention, aligned with the broader Stage 4 policy.

The recommendation to perform an online membership/permission check on every protected request, with no positive cache or offline grace in the first implementation, is a proposed default—not an owner-approved operational setting.

## 14. Explicit non-goals

This proposal does not:
- select an authentication provider or hosted identity service;
- define final PostgreSQL DDL, indexes, RLS policies, or database grants;
- define final HTTP routes, headers, request/response schemas, or SDK behavior;
- implement tenant provisioning, invitation, or membership administration;
- implement role/permission middleware or a local authentication bypass;
- add a registry cache or offline authorization mode;
- wire identity/tenant context into Core or MemoryPort;
- change the audit adapter or idempotency mapping;
- authorize merge, release, deployment, production credentials, or production use.

## 15. Source and decision provenance

This proposal follows the owner-approved direction recorded in:
- `docs/engineering/stage4-authentication-principal-and-tenant-authority-proposal.md`, PR #95, head `8333f302ecbf5d8542c37d0d6c54924b19e1edaa`;
- `docs/engineering/stage4-trusted-ingress-and-idempotency-proposal.md`, PR #94, head `684c5dbedeb4cb5ea4594d3e03a5a53ee7d12b60`.

The owner-approved decisions are limited to client-provided retry-stable idempotency tokens and the server-side membership registry as authoritative tenant membership/permission source. All operational choices listed in Section 13 remain open.

This is a documentation proposal. It is not a schema, API, implementation, test result, or production-readiness statement.
