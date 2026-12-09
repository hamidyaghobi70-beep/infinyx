# RINOVYX Automatic Commission Suspension — Worker Transaction Design

- Document ID: RINOVYX-WORKER-TX-DESIGN-001
- Revision: 0.1.4
- Status: DRAFT — NOT APPROVED
- Founder Approval: PENDING
- Runtime Activation: NOT AUTHORIZED
- Related PR: #163
- Scope: design only; no worker role, grant, scheduler, processor, or provider is created or activated.

## 1. Purpose and boundary

Define the atomic processing boundary for an already-claimed `evaluate_commission_suspension` outbox job. The worker must re-evaluate current settlement facts; a 24-hour-old customer-payment receipt is only the durable trigger to evaluate, not proof that a commission balance is unpaid or eligible for suspension.

The existing manual suspension route remains the behavioral reference. The worker must not weaken dispute handling, settlement cutoff rules, tenant isolation, or the active-suspension uniqueness invariant.

## 2. Required transaction boundary

One job is processed in one PostgreSQL transaction using a separately provisioned, least-privilege worker principal (not `infinyx_app`):

1. `BEGIN`; set transaction-local `app.tenant_id` from the tenant attached to the claimed job. Never accept tenant identity from an external message without matching it to the persisted outbox row.
2. Acquire the same tenant advisory transaction lock used by commercial writes and manual suspension: `pg_advisory_xact_lock(hashtextextended('rinovyx-service:' || tenant_id, 0))`.
3. Select the outbox row by both tenant and job ID `FOR UPDATE`. Require `state='processing'`, matching `locked_by`, matching lease token, and `locked_until > clock_timestamp()`. A stale, expired, or mismatched lease must produce no business mutation.
4. Verify the referenced immutable payment receipt and that the database-derived `due_at` has elapsed. Re-read current settlement state; never rely on values captured at claim time.
5. Lock all relevant settlement statements in deterministic `settlement_date, currency_code, statement_id` order, using the same eligibility predicate as the manual route:
   - states considered: `open`, `closed`, `overdue`, `disputed`;
   - a disputed statement blocks automatic suspension;
   - an open statement prevents suspension until it is closed;
   - only closed/overdue statements satisfying the existing manual-route predicate `amount_due_minor_units > disputed_amount_minor_units` are candidates. Do not replace this with a positive gross balance check.
6. Check for an existing active suspension under the same tenant lock. If one exists, do not create another.
7. Evaluate the newest unpaid eligible statement's Tehran settlement cutoff. Compute the instant for midnight after the settlement date using the IANA zone `Asia/Tehran` (equivalent PostgreSQL expression: `((settlement_date + 1)::timestamp AT TIME ZONE 'Asia/Tehran')`). The minimum suspension end is cutoff plus an elapsed 24 hours.
8. If suspension is eligible, insert exactly one `rinovyx_merchant_service_suspensions` row with `cutoff_at`, `suspended_at`, and `minimum_until`; append one `privileged.action / succeeded` security audit event with resource type `rinovyx.merchant_suspension` and the new suspension ID. The audit API permits a null user actor; do not fabricate a human `actorUserId` for a system worker. Use the outbox job UUID as the correlation ID only if the audit correlation semantics are approved for this purpose; mark the outbox job `completed` and set `completed_at`. These three writes must commit or roll back together.
9. Commit. Any failure to append the audit event must roll back the suspension and outbox completion. No best-effort or out-of-transaction audit write is acceptable.

## 3. Non-suspension outcomes

The implementation must use explicit, tested outcomes rather than treating every evaluation as a suspension:

| Condition | Required behavior |
|---|---|
| Active suspension already exists | Complete the job idempotently; do not insert another suspension or duplicate audit event. |
| No positive undisputed closed/overdue balance | Complete with no suspension. |
| A statement is still open | Do not suspend; retry after a bounded delay while attempts remain, otherwise dead-letter for operator review. |
| Any relevant statement is disputed | Do not suspend; retry only under a separately approved dispute-recheck policy, otherwise leave for manual review. This policy choice remains OPEN. |
| Newest unpaid statement cutoff is in the future | Retry no earlier than the exact cutoff instant. |
| Lease token/owner mismatch or lease expired | No business writes; return a fenced/no-op result so a stale worker cannot act. |
| Database/audit failure | Roll back all business writes; allow lease recovery/retry to handle the job. |

Retries must preserve the existing bounded attempt policy and database-derived backoff. They must not increment `attempt_count` a second time; only a successful pending-to-processing claim consumes an attempt. Exhausted jobs become `dead_letter` with a fixed sanitized reason code.

## 4. Concurrency and idempotency

- The tenant advisory lock serializes this transaction against manual suspension/reactivation and suspension-blocked commercial operations.
- The outbox row lock plus lease-token compare-and-set fences concurrent or stale workers.
- The active-suspension partial unique index remains the final duplicate-prevention boundary.
- Lock settlement statements in stable order to reduce deadlock risk.
- The suspension insert, security audit insert, and outbox completion update are one transaction. A crash before commit leaves none of them committed; a crash after commit is recognized as completed on the next read.
- Do not use an external provider or network call inside this transaction.

## 5. Database privilege design — future work only

A future worker role must be a distinct non-login role or service identity with only the privileges required to:
- read the payment receipt and relevant settlement rows within tenant RLS;
- read/lock and update only the outbox lifecycle fields needed for its own claimed jobs;
- insert suspension rows;
- insert the corresponding security audit event;
- execute explicitly granted claim, recovery, and transition functions.

It must not inherit platform-finance executor privileges, bypass RLS, modify ledger entries, edit payment receipts, change tenant membership, or access unrelated tenant data. The current migrations intentionally create no worker role and grant no worker execution privileges. `infinyx_app` remains INSERT-only on the outbox and cannot execute claim/recovery/transition functions.

The exact role membership, RLS policy, column-level grants, function ownership, and connection-secret delivery require a separate security review before any role is created.

## 6. Required verification before approval

1. Due receipt with positive undisputed overdue balance: suspension, audit event, and outbox completion commit atomically.
2. Injected audit insert failure: no suspension and no completed outbox state remain.
3. Injected suspension insert failure: no audit event and no completed outbox state remain.
4. Duplicate delivery after successful commit: no duplicate suspension or audit event.
5. Two workers processing the same tenant/job: one valid lease holder; one committed outcome.
6. Stale token, expired lease, wrong worker ID, wrong tenant context: no business mutation.
7. Open statement, disputed statement, zero balance, no statements, and future cutoff: no premature suspension; expected retry/terminal outcome.
8. Manual suspension races worker: exactly one active suspension and consistent audit evidence.
9. Worker races customer/order commercial writes: tenant advisory lock preserves the suspension enforcement boundary.
10. Tehran date-boundary tests include DST rule changes and year/month boundaries.
11. Current PR CI must pass on the exact final commit, including PostgreSQL integration, Keycloak/BFF, supported Node/OS matrix, security audit, and Browser E2E.

## 7. Explicit non-authorization

This document is a draft design only. It does not authorize implementation of a live worker, creation of credentials/roles/grants, scheduler activation, deployment, release, or automatic merchant suspension. Founder approval is required before the worker boundary is implemented or activated. PR #163 remains open and Draft; release remains HOLD.


## 8. Source alignment note — revision 0.1.1

The existing manual suspension route is the source-of-truth behavior for eligibility. Its SQL considers statement states `open`, `closed`, `overdue`, and `disputed`, and selects rows where the state is disputed or `amount_due_minor_units > disputed_amount_minor_units`. It rejects the whole evaluation if any selected statement is disputed or any selected statement remains open. It then considers closed/overdue rows and anchors the cutoff to the newest eligible statement. The worker must reuse this exact predicate and ordering, not an approximate balance calculation.

The manual route also passes the active transaction into `recordSecurityAuditEvent`; the audit sink therefore participates in the same transaction. The worker must preserve that property. The audit event schema allows `actorUserId` to be absent/null, so a system worker must not impersonate a store owner or platform staff member. The correlation-ID convention for system-originated events is still a design decision and must be settled before implementation.


## 9. Blocking architecture gap — system tenant transaction and audit context

Direct source inspection found that the current tenant audit sink cannot yet be reused by a background system worker without an additional supported system-transaction design:

- `PostgresSecurityAuditSink.append` requires a `TenantTransaction` for every event with a non-null tenant ID.
- It calls `getTenantTransactionContext(transaction)`, which only recognizes transaction objects registered by the current user-membership transaction helper.
- That helper requires a valid authenticated human principal and an active tenant membership, and records a human `userId` in its private transaction context.
- The sink permits `actorUserId = null` without comparing a human actor, but this does not remove the requirement for a registered tenant transaction context.

Therefore, the earlier statement that a null actor alone makes the existing sink worker-compatible was incomplete. A worker cannot construct an accepted transaction object itself, cannot fabricate a human principal, and must not bypass RLS or write the audit row on a separate connection.

Before implementation, choose and independently review one explicit system-transaction mechanism. Candidate design: a dedicated internal system transaction helper that (a) is not exported through public request paths, (b) establishes tenant RLS context only after validating the claimed outbox row and lease under the database transaction, (c) registers a distinct system context type in the transaction-context registry, (d) allows the audit sink to accept that system context only for explicitly enumerated system-originated event types/resources, (e) forces `actor_user_id IS NULL`, and (f) uses a non-user system identity/correlation convention. Database role and function privileges remain separate, least-privilege review items. No service identity, worker role, or grant is authorized by this design draft.

Required tests for this boundary:
1. A user transaction context cannot be relabeled as system context.
2. A system context cannot append arbitrary event types or arbitrary resource types.
3. A system context cannot set a non-null actor user ID.
4. A system context cannot change tenant ID after transaction creation.
5. An unregistered or expired system transaction cannot append audit events.
6. Tenant RLS remains active and cross-tenant rows remain invisible.
7. Audit insertion failure aborts the same transaction as suspension and outbox completion.

Status: BLOCKING / DESIGN DECISION REQUIRED. Worker implementation and activation remain unauthorized.

## 10. Proposed system transaction boundary — design proposal, not implementation

### 10.1 Context model

Do not overload the current human `TenantTransactionContext`. Introduce a distinct internal system context type in the persistence boundary, held in the same private WeakMap/registry and distinguishable by a closed discriminant (for example `kind: "system"`). A transaction is accepted as system-scoped only if it was created by the dedicated internal factory; callers cannot construct or register a context themselves.

The factory must:
- be module-private to the worker/persistence composition root; it must not be exported from request-facing API modules.
- accept a validated claimed job identity (tenant ID, job ID, worker ID, lease token) rather than an arbitrary tenant selector.
- open one database transaction, establish the RLS tenant setting, and re-read/lock the outbox row using all four identifiers plus `state = 'processing'` and an unexpired lease.
- refuse to register the context unless the database confirms exactly one matching row and the receipt belongs to the same tenant.
- bind the context to the transaction object and immutable tenant/job/lease identity; reject use after commit/rollback and reject any tenant mismatch.
- never create an `AuthenticatedPrincipal`, membership, or human user ID.

The lease validation is a transaction-entry check, not a substitute for final compare-and-set. The final outbox completion must still be fenced by the same lease token and occur in the business transaction.

### 10.2 Database role and RLS boundary

A future worker database role is a separate approval item. If approved, it must be a non-owner, non-superuser, non-`BYPASSRLS` role with only the exact table/function privileges required by the worker. It must not inherit `infinyx_app` or a broad migration/admin role. No credential or grant is created by this proposal.

RLS remains enabled and forced on every tenant-owned table touched by the worker. The tenant GUC must be set transaction-locally only after the system process has authenticated to the database and validated the claimed job. The worker must not accept tenant IDs from HTTP/request input. Database role authentication proves the service class; the lease tuple proves authority over the particular job; RLS scopes every row access. These are separate controls and none replaces the others.

The existing outbox claim/recovery functions are SECURITY INVOKER and require tenant session context. Their execution is currently revoked from PUBLIC and `infinyx_app`. Any future grant must be made only to the separately approved worker role, after privilege tests prove that the role cannot access unrelated tenant data or mutate unrelated rows. The existing application role must remain unable to SELECT/UPDATE/DELETE outbox rows or execute claim/recovery/transition functions.

### 10.3 Audit event policy

The current `SECURITY_AUDIT_EVENT_TYPES` list does not contain a worker suspension event. Do not reuse `privileged.action` as an unrestricted generic escape hatch.

Add one narrowly named event type only after its schema contract is approved (proposed: `merchant.suspension.automated`). For system-context appends, enforce all of the following in the audit boundary, not merely in worker call sites:
- event type exactly the approved automated suspension event;
- outcome exactly `succeeded` for the committed suspension event;
- tenant ID equals the immutable system transaction tenant;
- actor user ID is always null;
- resource type exactly `rinovyx.merchant_suspension`;
- resource ID is the suspension row created in this same transaction;
- correlation ID is a UUID derived from the durable outbox job ID (or a separately specified deterministic UUID mapping), never a user or request correlation ID;
- occurred-at time is database-derived for persistence, or validated against a database timestamp contract; it must not be supplied by an untrusted job payload.

A system transaction must not be able to append `tenant.access.denied`, authentication/session events, membership changes, arbitrary `privileged.action` records, or any event with a human actor. Human-context behavior remains unchanged.

The current sink's tenant-context check should be refactored to validate a closed context union. The system branch must validate the event allowlist and immutable context before using the exact same transaction object for INSERT. It must not acquire a separate pool connection or commit independently.

### 10.4 Atomic processing contract

Within the one system transaction:
1. Acquire the same `rinovyx-service:<tenant_id>` advisory transaction lock used by manual suspension and protected commercial writes.
2. Re-read receipt, order, closed statements, disputes, verified payments, posted adjustments and active suspension state under tenant RLS.
3. Re-evaluate eligibility from persisted rows; do not trust claimed payload fields.
4. Insert one suspension row only if eligibility still holds.
5. Append exactly one approved system audit event through the same transaction.
6. Complete the outbox row with a compare-and-set on tenant, job, worker, lease token and unexpired lease.
7. Commit all three effects together. If audit insertion or outbox completion fails, roll back the suspension insert as well.

If eligibility no longer holds, do not insert a suspension or success audit. Transition the job to a policy-defined retry/cancel state using the same current lease and record only a bounded, sanitized outcome. The policy for open statements, disputed balances and not-yet-assessed commissions must be finalized before coding terminal transitions.

### 10.5 Required security and concurrency tests

- Human transaction cannot be cast, relabeled or passed as a system transaction.
- A caller-created object or stale transaction cannot enter the system registry.
- System context cannot append any event other than the approved automated suspension event.
- System context cannot supply a human actor, a different tenant, a different resource type, or a non-job correlation ID.
- A claimed job with wrong tenant, worker ID, token, state or expired lease cannot open a system transaction.
- A valid lease that expires before final completion cannot complete the job or create a suspension.
- Tenant RLS applies to every read and write; cross-tenant receipt, statement and suspension identifiers are rejected.
- Ordinary `infinyx_app` cannot claim, read, renew, recover or complete outbox jobs.
- Audit failure rolls back suspension and outbox completion.
- Outbox completion failure rolls back suspension and audit.
- Suspension insert failure creates neither audit nor completed outbox state.
- Two concurrent workers/manual suspension paths produce at most one active suspension and one success audit.
- Duplicate delivery after commit is a no-op and does not create a second audit event.
- Correlation ID is stable across retries for the same durable job.

Status: PROPOSED DESIGN ONLY. No code, role, grant, credential, scheduler or runtime worker is created or authorized by this section.

## 11. Worker database-role contract and privilege verification plan

This section specifies the target privilege boundary only. It does not create a PostgreSQL role, password, secret, grant, policy, or runtime connection.

### 11.1 Role topology

- Use one dedicated runtime role for this worker class, separate from `infinyx_app`, migration owner, administrator, and all human/platform roles.
- The runtime role must be a non-owner, non-superuser, non-`BYPASSRLS` role. It must not be a member of a broader role and must not be able to `SET ROLE` into one.
- It must not inherit privileges from `infinyx_app`; no shared credential or connection pool may cross the application/worker boundary.
- The role must not have database/schema creation, role management, replication, bypass-RLS, trigger, truncate, references, or unrestricted function execution privileges.
- Schema usage and table/function privileges must be granted object-by-object. Do not grant `ALL` on schema, tables, sequences or functions.
- The worker must connect only through a separately provisioned secret and dedicated pool. Secret creation/rotation and production connection are later operational approvals, not part of this design.

### 11.2 Minimum capability inventory

Subject to exact schema inspection and PostgreSQL privilege tests, the intended capability set is:

| Object class | Intended capability | Explicit exclusions |
|---|---|---|
| Outbox | SELECT only for tenant-scoped claimed job details; state changes only through lease-fenced operations | no arbitrary UPDATE/DELETE/TRUNCATE |
| Receipt/order | SELECT required persisted facts for eligibility | no INSERT/UPDATE/DELETE |
| Statements/payments/disputes/ledger/adjustments | SELECT only fields required for debt re-evaluation | no financial mutation |
| Merchant suspensions | INSERT one eligible suspension; SELECT active state | no UPDATE/DELETE; lifting remains a separate authorized flow |
| Security audit | INSERT only the dedicated automated event through the approved transaction boundary | no SELECT/UPDATE/DELETE; no generic event writer |
| Claim/recovery/lease functions | EXECUTE only exact approved signatures | no PUBLIC or `infinyx_app` execution; no unrelated function execution |
| Other schema objects | none | no default privileges that silently broaden access |

The current outbox claim/recovery/transition functions are SECURITY INVOKER. Their use therefore requires underlying object privileges and RLS policies that are deliberately designed for the worker role. If a narrower SECURITY DEFINER function is later proposed, it requires a separate security review: fixed search_path, owner isolation, strict argument validation, explicit tenant binding, no dynamic SQL, and revoked PUBLIC execution. Do not silently convert the existing functions to SECURITY DEFINER.

The role's ability to INSERT a suspension must be constrained by database constraints/triggers and the reviewed transaction boundary; table INSERT permission alone is not an authorization policy. The worker must not receive permission to lift suspensions or alter ledger/payment records.

### 11.3 Mandatory privilege tests (real PostgreSQL)

Tests must query PostgreSQL catalogs and verify both positive and negative privileges for the exact runtime role:
- `rolsuper = false`, `rolbypassrls = false`, `rolcreaterole = false`, `rolcreatedb = false`.
- `pg_has_role(worker_role, 'infinyx_app', 'MEMBER') = false` and no path to any owner/admin role.
- `has_table_privilege` true only for the explicitly approved SELECT/INSERT capabilities; false for outbox UPDATE/DELETE/TRUNCATE, financial-table writes, suspension UPDATE/DELETE, and audit UPDATE/DELETE.
- `has_function_privilege` true only for the exact claim/recovery/lease signatures; false for unrelated privileged functions and for PUBLIC/`infinyx_app` where execution is meant to be revoked.
- `has_schema_privilege` is limited to schema USAGE; no CREATE.
- `pg_default_acl` inspection proves no future default grant expands the worker's access.
- RLS enabled and forced for every tenant table used; worker is not owner and cannot bypass policies.
- Under tenant A context, tenant B rows cannot be read or mutated even when their UUIDs are known.
- Missing tenant context, null tenant, mismatched tenant parameter, expired lease and wrong lease token all fail closed.
- Application role cannot inherit worker capabilities or invoke worker-only functions.
- A role with the worker name but without the separately provisioned secret cannot be used by the application process; credential lifecycle remains an operations control.

### 11.4 CI isolation

Privilege tests must provision disposable roles in an isolated PostgreSQL instance as a migration/admin test fixture, then drop them at fixture teardown. They must never connect to or mutate production. CI must report the exact migration HEAD and role ACL assertions. The test suite must fail if a privilege is broader than the allowlist, not merely if required privileges are missing.

No worker role or grant is authorized by this document. The next implementation gate is a reviewed migration and real-PostgreSQL test plan, followed by explicit Founder approval for any role/grant change. Scheduler, credential provisioning, worker activation, deployment and release remain separate gates.

### 11.5 Open decisions before migration

1. Confirm whether claim/recovery/transition functions remain SECURITY INVOKER or are replaced with narrowly reviewed SECURITY DEFINER wrappers.
2. Confirm the exact columns/tables required for statement, payment, dispute, adjustment and active-suspension re-evaluation.
3. Confirm the narrowest feasible audit INSERT path while preserving same-transaction atomicity and immutable audit rows.
4. Confirm whether the worker role is provisioned only in non-production first; production role creation requires separate explicit approval.
5. Confirm the deterministic job-to-correlation UUID mapping and idempotency uniqueness for the automated suspension audit event.

Status: DESIGN CONTRACT ONLY / NOT APPROVED FOR ROLE OR GRANT IMPLEMENTATION.


## 12. Privilege-boundary decision proposal — revision 0.1.5

### 12.1 Finding from migrations 042–046

The current migrations intentionally grant `infinyx_app` INSERT only on the outbox and revoke its direct UPDATE/DELETE/TRUNCATE privileges. The claim, recovery and lease-transition functions are `SECURITY INVOKER`; their execution is revoked from PUBLIC and `infinyx_app`. No worker role or grant exists.

Consequently, the current database state is safely dormant, but it is not yet an executable worker privilege model. A future worker cannot invoke these functions until an explicit grant is designed, and an INVOKER function requires its caller to hold the underlying table privileges. Granting broad direct UPDATE to the worker merely to make these functions work would undermine the intended function-only boundary.

### 12.2 Recommended direction for review

Prefer a narrow database capability API rather than granting the runtime worker general table mutation:

1. Keep the runtime worker role separate, `NOINHERIT`, non-owner, non-superuser and `NOBYPASSRLS`; it receives no direct outbox UPDATE/DELETE/TRUNCATE and no direct financial-table writes.
2. Introduce a dedicated `NOLOGIN` function-owner role, also non-owner of the protected tables and `NOBYPASSRLS`. It receives only the minimum object/column privileges needed by the reviewed functions. It must not be granted to the runtime role and must not be usable with `SET ROLE` by the application role.
3. Expose only narrowly scoped `SECURITY DEFINER` entry points to the worker: claim a bounded batch, recover expired leases, renew/release a lease, read the minimum claimed-job facts, and process one job atomically. Each entry point must use a fixed safe `search_path`, fully qualified object names, strict argument validation, tenant/job binding, and lease-token fencing.
4. Keep the existing SECURITY INVOKER functions private implementation details if they remain useful. A SECURITY DEFINER wrapper may call them only after the function-owner role's exact privileges and RLS behavior have been proven. Do not convert a generic function to DEFINER merely to bypass permission errors.
5. The final processing entry point must re-read all authoritative settlement/payment/dispute/adjustment/suspension facts, acquire the existing tenant advisory lock, and atomically perform eligible suspension insert + dedicated system audit append + lease-fenced outbox completion. It must not accept caller-supplied debt amounts or arbitrary audit payloads.
6. The worker receives EXECUTE only on the approved entry points. It must not receive general SELECT across tenant tables; any required job data should be returned through a narrow, tenant- and lease-bound result contract.

### 12.3 Required PostgreSQL proof before migration approval

Use a disposable PostgreSQL instance and assert all of the following from catalogs and actual sessions:

- Runtime role cannot SELECT/UPDATE the outbox directly and cannot write suspension, audit, payment, statement, ledger, dispute or adjustment tables.
- Runtime role cannot SET ROLE to the function owner, application role, migration owner or administrator.
- Function owner is NOLOGIN, not table owner, not superuser and not BYPASSRLS; its grants are limited to the exact functions' requirements.
- PUBLIC and `infinyx_app` cannot execute worker entry points; runtime worker can execute only the allowlisted signatures.
- Tenant context absent, null, mismatched, or changed to another tenant cannot disclose or mutate another tenant's data through an entry point.
- Wrong worker ID, wrong job ID, stale/expired lease token, replayed token and cross-tenant job/token pairs fail closed.
- Direct SQL attempts by the runtime role fail even when it knows valid UUIDs and lease tokens.
- Concurrent claims/recovery have one winner; duplicate delivery cannot create duplicate suspension or audit effects.
- Injected audit failure rolls back suspension and outbox completion together; injected suspension failure leaves no success audit or completed job.
- Default privileges, PUBLIC grants, inherited role memberships and schema CREATE privileges are checked, not assumed.

### 12.4 Explicit non-decisions

This proposal does not authorize creating either role, changing migrations, granting EXECUTE, changing function security modes, provisioning credentials, connecting a worker, enabling a scheduler, or activating processing. Those require a separate migration review and explicit Founder authorization.

Status: PROPOSED SECURITY DESIGN / DRAFT — NOT APPROVED.
