# Stage 4 Slice 1 — Tenant Registry PostgreSQL Persistence Design

**Status:** Proposed persistence design. D1–D8 are the owner-approved v1 policy baseline; this document does not approve concrete DDL, migrations, APIs, runtime integration, or production use.

## 1. Purpose and boundary

Define a reviewable PostgreSQL persistence model for the authoritative tenant-membership registry, including integrity constraints, lifecycle history, transaction consistency, revocation ordering, least-privilege database roles, and acceptance tests.

This is a design artifact only. It does not create tables, migrations, SQL functions, repository code, middleware, credentials, or runtime wiring.

### Inputs treated as binding

- The server-side registry is authoritative for current membership and application permissions.
- Verified identity is provider-neutral and based on a stable validated issuer + subject; provider selection remains open.
- Tenant creation, activation, suspension, closure, membership provisioning, and recovery are controlled by one designated platform owner in v1.
- Membership is owner-managed; no public invitation or tenant-admin self-service.
- Roles are fixed platform-defined bundles; no custom roles.
- Memory read, write, and delete are independently enforceable. Audit and recovery are separate capabilities.
- Every protected request/retry checks the online authoritative registry; no positive authorization cache or offline grace. Registry failure is fail-closed.
- Revocation denies later attempts. An attempt admitted before revocation may finish only within a strictly enforced operation deadline and bounded execution budget.
- Recovery is platform-owner-only, evidence-based, audited, and never blind replay.
- PostgreSQL local/self-hosted; synthetic test data only.
- Client idempotency token is an opaque retry correlation value, not identity or authority; it maps durably to one internal logical operation ID after authorization.

## 2. Domain and logical relation inventory

Names below are illustrative logical names, not approved SQL identifiers.

| Relation | Key responsibility | Important constraints |
|---|---|---|
| `tenants` | Immutable tenant identity and current lifecycle state | Immutable UUID; constrained state; no implicit activation |
| `principals` | Internal principal reference to validated issuer + subject | Unique issuer/subject pair; no email/display-name identity |
| `memberships` | One principal's membership generation in one tenant | Tenant/principal FK; constrained state; generation; version |
| `roles` | Fixed platform role catalog | Platform-owned, versioned, no tenant custom roles |
| `permissions` | Stable permission catalog | Explicit operation/resource/action vocabulary |
| `role_permissions` | Fixed role-to-permission mapping | FK constraints; no arbitrary caller-supplied grants |
| `membership_roles` | Membership-to-role assignment history | Tenant-consistent FK; effective state and audit linkage |
| `tenant_membership_events` | Append-only lifecycle and administrative evidence | Actor provenance, reason code, timestamp, correlation |
| `authorization_admissions` (conceptual) | Optional bounded in-flight admission evidence required by D6 | Stable operation link, membership version, deadline/budget, terminal state |

The final schema may combine or split relations, but must preserve the invariants below. The admission record is included as a design requirement to make D6 enforceable, not as a decision to put idempotency and audit persistence into the same table or service.

## 3. Identity and key model

### 3.1 Tenant

- Internal immutable UUID is the security key.
- Human-readable slug/display name is metadata only; it is never an authorization credential.
- Renaming a slug does not change tenant identity or reassign data.
- Suggested lifecycle: `PENDING`, `ACTIVE`, `SUSPENDED`, `CLOSED`.
- Only `ACTIVE` permits new ordinary protected operations.
- `CLOSED` blocks new operations and does not imply data purge or deletion of unresolved operations/audit evidence.

### 3.2 Principal

- Internal immutable UUID is the registry reference.
- External identity uniqueness is the validated pair `(issuer, subject)`, not email, display name, username, or request `actorId`.
- Store only the minimum identity reference needed to resolve the principal. Do not persist bearer tokens, session cookies, or raw credentials.
- Issuer normalization and subject comparison rules must be specified by the selected authentication adapter before schema freeze. Do not lowercase or otherwise rewrite subject values without provider semantics.
- Principal activation/disablement and account-linking lifecycle remain open until the authentication provider and stable identity authority are selected.

### 3.3 Membership generation and version

A membership represents one principal's authorization relationship with one tenant.

Candidate fields:
- immutable membership UUID;
- tenant UUID and principal UUID;
- monotonically increasing generation for a tenant/principal pair;
- state (`INVITED`, `ACTIVE`, `SUSPENDED`, `REVOKED`);
- authorization version / epoch, incremented on every permission-relevant mutation;
- created/updated timestamps and event references.

Required semantics:
- At most one currently effective membership generation for a tenant/principal pair.
- Revocation is terminal for that generation. Reinstatement creates a new generation or an explicitly audited successor; it must not silently erase the prior revoked state.
- Suspension/revocation and role changes increment the authorization version in the same transaction as the state change.
- Historical generations and their events remain available subject to a separately approved retention policy.
- A stale membership version must never authorize a new attempt.

A partial unique index for the effective generation is one candidate PostgreSQL mechanism; exact predicate and treatment of `INVITED`/suspended rows require DDL review.

## 4. Fixed role and permission model

The v1 role catalog is platform-defined and seeded by a controlled migration. No tenant can create or edit roles.

Candidate role mapping, subject to final mapping against the actual protected-operation catalog:
- `tenant_reader`: `memory.read`
- `tenant_contributor`: `memory.read`, `memory.write`
- `tenant_maintainer`: `memory.read`, `memory.write`, `memory.delete`

Separate capabilities:
- `tenant.manage` and `membership.manage`: platform-owner-only in v1;
- `audit.review`: separately authorized;
- `operation.recovery.inspect` and `operation.recovery.classify`: separately authorized platform-owner capability.

Constraints:
- `memory.write` never implies `memory.delete`.
- Ordinary tenant roles never imply audit review, tenant lifecycle, membership management, or recovery.
- Unknown role/permission identifiers deny by default.
- Permission catalog changes require versioned migration and explicit mapping tests; do not reinterpret an existing role silently.
- Role names are illustrative until Slice 0's full operation inventory is completed.

## 5. Relational integrity and tenant isolation

The schema must enforce, not merely conventionally expect:

1. Membership tenant and principal references are protected by foreign keys.
2. A role assignment must reference a membership and a platform-defined role.
3. Tenant consistency across membership-role assignments must be enforced with composite keys/FKs or an equivalent database constraint; application-only tenant filtering is insufficient.
4. Security-relevant identifiers are immutable after creation.
5. State values are constrained; unknown states fail closed.
6. Active/effective uniqueness is enforced in the database under concurrent inserts.
7. Lifecycle event references point to the exact tenant, principal, membership generation and actor involved.
8. No ordinary runtime role can create tenants, change membership, mutate role catalogs, or rewrite lifecycle history.
9. Registry queries always scope by immutable tenant ID and verified principal ID; caller-supplied slug or ID is only a selector.
10. Deletion is restricted. Tenant, principal, membership, and role records with audit or unresolved-operation references are not cascade-deleted.

PostgreSQL row-level security may be considered as defense in depth only after connection-pool tenant context and bypass behavior are explicitly designed. RLS must not replace explicit authorization predicates, composite constraints, or restricted DB roles.

## 6. Transaction and consistency contract

### 6.1 Authorization snapshot

For each protected attempt, the authorization decision must observe one internally consistent set of:
- tenant lifecycle state;
- principal state (once principal lifecycle is defined);
- membership state and generation;
- assigned fixed roles;
- effective permission mapping/version.

The implementation must not assemble a positive decision from unrelated stale reads. Candidate mechanisms include a single SQL statement over the normalized relations or a short transaction with explicit row locks and version checks. Exact isolation level is an implementation decision to be proven with concurrency tests; do not assume that a transaction label alone solves the revocation race.

### 6.2 Revocation ordering and D6

Required externally observable ordering:
- If revocation commits before a new attempt is admitted, that attempt is denied.
- If the attempt has already been admitted under a consistent active membership/version before revocation, it may finish only under its recorded strict deadline and bounded execution budget.
- Every later request/retry must perform fresh authentication and online authorization; after revocation it is denied before idempotency lookup.
- Revocation never deletes or rewrites unresolved operation state, creates a replacement logical ID, or replays an effect.

To make the bounded in-flight exception enforceable, the runtime design must define an admission/lease protocol, not merely record that an authorization query once returned allow. Candidate contract:
1. In one short registry transaction, validate current state/version and create a durable admission record bound to the operation's stable logical ID, tenant, principal, membership generation/version, operation definition, and server-derived deadline/budget.
2. Commit the admission before starting the effect.
3. Revocation atomically changes membership state/version. New admissions then fail.
4. An already committed admission may continue only while its immutable deadline and remaining budget are valid; runtime must check/enforce this bound at effect boundaries.
5. An admission cannot be renewed after revocation. Expired or exhausted admission cannot start a new effect attempt.
6. A lost admission-commit acknowledgement is an unknown result: resolve the same operation/admission record; do not create a new logical ID or blindly execute.

This is a proposed protocol, not a frozen design. Its transaction boundary with the idempotency mapping and durable audit operation record must be designed together before implementation. Avoid a split-transaction gap that can mint a second logical ID or admit an effect without durable evidence.

**Important:** the numeric deadline and execution budget are not selected here. D6 cannot be implemented or claimed compliant until those values are derived from the approved resource/deadline/concurrency policy and tested.

### 6.3 Concurrent state changes

- Concurrent membership/role updates serialize through a versioned row or equivalent compare-and-swap.
- Two administrators cannot create conflicting active generations.
- Concurrent role changes cannot produce a mixed permission set.
- Concurrent revoke/reactivate operations must preserve generation history and have a deterministic winning transition.
- On version conflict, retry only the bounded registry transaction with a fresh snapshot; never continue with a stale positive decision.
- Registry lock contention, timeout, deadlock, serialization failure, or unavailable database fails closed before a new effect.

## 7. Lifecycle transitions

| Entity | Allowed v1 transitions | Required controls |
|---|---|---|
| Tenant | PENDING → ACTIVE; ACTIVE → SUSPENDED/CLOSED; SUSPENDED → ACTIVE/CLOSED | Platform owner; reason; durable audit; no implicit activation |
| Membership | INVITED → ACTIVE/REVOKED; ACTIVE → SUSPENDED/REVOKED; SUSPENDED → ACTIVE/REVOKED | Platform owner; version increment; reason; generation history |
| Membership role | Assign/remove fixed role | Platform owner; permission-version change; audit event |
| Principal | Lifecycle TBD | Must not be inferred from tenant membership; provider decision required |

No public invitation, self-join, tenant-admin provisioning, or custom role management is included in v1. The `INVITED` state is retained only as a domain option; if no invitation workflow exists, implementation may omit it from initial persisted states rather than exposing a dead state.

Every successful administrative transition must atomically persist the new current state and a corresponding lifecycle event. If event persistence fails, the state change must roll back. An append-only event/outbox pattern may be used; the event must not contain raw credentials, idempotency tokens, memory values, or unnecessary personal data.

## 8. Administrative provenance and durable audit

Each lifecycle event should capture:
- immutable event ID;
- tenant ID (nullable only for platform-level events);
- target principal/membership generation where applicable;
- authenticated acting principal reference and authority source;
- action and prior/new state;
- safe reason code plus bounded operator-supplied rationale if explicitly approved;
- server timestamp;
- correlation ID / logical operation reference where relevant;
- schema/event version.

Never store raw bearer credentials, session cookies, password values, invitation tokens, raw idempotency tokens, memory payloads, or unfiltered backend errors.

The database should use a dedicated migration owner and restricted runtime roles. Runtime roles should not have UPDATE/DELETE on lifecycle event history. A trigger can reject ordinary mutation, but a PostgreSQL superuser can bypass controls; this is defense in depth, not tamper-proof evidence against host administrators.

Retention, archival, cryptographic integrity, and backup policy remain governed by their separate owner decisions and must not be invented here.

## 9. Database role and migration boundary

Candidate roles, subject to existing Stage 4 role naming and privilege review:
- migration owner: non-login or tightly controlled migration identity; owns registry schema objects;
- registry runtime reader: SELECT only on required authorization relations;
- registry admin writer: narrowly scoped procedures/permissions for owner-authorized lifecycle changes;
- audit writer: INSERT-only on lifecycle event/outbox relations;
- audit reviewer: SELECT-only, separately authorized;
- ordinary memory runtime: no tenant/membership/role mutation privileges.

Avoid granting runtime `CREATE` on schemas, table ownership, superuser, `BYPASSRLS`, or broad DDL. Security-definer functions, if selected, require fixed safe `search_path`, narrow EXECUTE grants, non-superuser ownership, and explicit argument validation.

The actual PostgreSQL local configuration, role provisioning, secret handling, and grants have not been validated by this design exercise.

## 10. Failure and availability behavior

- Registry unavailable, timeout, malformed row, unknown enum, inconsistent version, or authorization snapshot failure => deny before a new memory effect.
- No positive authorization cache, offline grace, or token-claim fallback in v1.
- A failed membership lookup is never equivalent to “no membership row” and never proves an idempotency record is absent.
- Health/liveness must be distinct from authorization readiness.
- A registry recovery event does not automatically replay denied or unresolved operations.
- Database pool exhaustion, lock wait, or retry budget exhaustion fails closed and must be observable through safe metrics without leaking identity/token/payload data.

## 11. Acceptance tests for persistence design

### Constraints and isolation
- P1: duplicate issuer/subject principal insert is rejected.
- P2: duplicate effective membership generation for a tenant/principal is rejected under concurrent insert.
- P3: membership cannot reference a nonexistent tenant/principal.
- P4: role assignment cannot cross tenant boundaries.
- P5: unknown role/permission/state fails closed.
- P6: tenant slug change does not change immutable tenant identity.
- P7: cascade deletion cannot erase membership history, audit evidence, or unresolved operation references.

### Authorization consistency and revocation
- C1: authorization reads one consistent tenant/principal/membership/role/permission version.
- C2: revocation committed before admission prevents admission.
- C3: admission committed before revocation may finish only within the enforced deadline/budget.
- C4: later retry after revocation is denied before idempotency lookup.
- C5: concurrent role change and authorization never observe a mixed role grant set.
- C6: stale version/serialization conflict causes fresh bounded read or fail-closed denial, never stale allow.
- C7: admission commit acknowledgement loss resolves the same admission and never starts a second effect.
- C8: timeout or registry outage is never interpreted as absence.

### Lifecycle and audit
- L1: only platform owner authority can perform tenant/membership transitions.
- L2: state change and lifecycle event are atomic.
- L3: audit failure rolls back lifecycle state change.
- L4: concurrent revoke/reactivate preserves generation history and deterministic state.
- L5: audit rows cannot be updated/deleted by ordinary runtime roles.
- L6: audit contains safe actor provenance/reason/time and no raw credentials/tokens/payloads.
- L7: membership revocation preserves unresolved operation and audit records.

### Least privilege and operational behavior
- R1: runtime reader cannot mutate registry.
- R2: memory runtime cannot administer tenant/membership/roles.
- R3: audit reviewer cannot mutate audit history or recover operations by implication.
- R4: database outage, lock timeout, pool exhaustion, or inconsistent snapshot denies before effect.
- R5: no positive cache/offline grace.
- R6: all tests use synthetic identities, tenants, and operation values.

These tests refine the acceptance matrix in the tenant-authority implementation plan; identifiers here are local to this document.

## 12. Open decisions and implementation gates

Still open and requiring explicit owner decision or design review:
1. Authentication provider and issuer/subject normalization contract.
2. Principal provisioning, linking, disablement, and recovery lifecycle.
3. Exact fixed role names and mapping to every registered Core operation/resource.
4. Final relation names, columns, indexes, partial uniqueness predicates, and migration layout.
5. Registry consistency mechanism and transaction isolation/locking proof.
6. Admission/lease transaction integration with durable idempotency and audit records.
7. Numeric D6 deadline, execution budget, lock timeout, statement timeout, and bounded retry policy.
8. Exact database role names, grants, function ownership, and local PostgreSQL configuration.
9. Audit retention, backup/restore and key-custody alignment.
10. Safe operator rationale format, metrics, and administrative recovery evidence contract.

### Next sequence

1. Review this persistence design against PR #96/#97/#98 and the current Core source map.
2. Resolve the D6 admission/lease contract and transaction ordering with the durable idempotency/audit design before any schema freeze.
3. Complete the full registered-operation/resource mapping and numeric resource policy.
4. Only then prepare a narrowly scoped DDL/migration proposal for explicit owner approval.
5. After schema approval, implement persistence in a separate gated slice with synthetic-only integration tests and exact-head CI.

## 13. Scope and safety boundary

- Design/documentation only; no SQL, migration, application code, workflow, credentials, or configuration changed.
- No authentication provider selected.
- No production credentials, production/customer data, hosted service, or production use.
- No runtime authorization or D6 conformance claim.
- No merge, release, or deployment authorization.
