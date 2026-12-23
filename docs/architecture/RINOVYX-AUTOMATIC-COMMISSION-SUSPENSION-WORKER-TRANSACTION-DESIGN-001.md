# RINOVYX Automatic Commission Suspension — Worker Transaction Design

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


> **NOT IN V1 — HISTORICAL DESIGN ONLY (2026-12-20).** This worker design depends on the superseded seller-paid commission and 24-hour overdue suspension model. V1 does not run an automatic commission suspension worker. Do not provision roles, grants, schedules or workers from this design.


- Document ID: RINOVYX-WORKER-TX-DESIGN-001
- Revision: 0.2.0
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
- execute explicitly granted claim and recovery functions; lease transition must not expose a standalone completion path that bypasses atomic business processing.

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
12. A worker must be unable to mark an outbox job completed through a standalone lease-transition call without the suspension decision and audit append in the same transaction.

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

## 13. Final processing entry-point contract — revision 0.1.6

This section defines the proposed contract for the single-job processing capability. It is an API/security contract for review, not SQL implementation and not authorization to create or grant the function.

### 13.1 Logical interface

Proposed entry point:

    process_commission_suspension_job(p_tenant_id, p_job_id, p_worker_id, p_lease_token)

The exact PostgreSQL types and function owner remain subject to migration review. The function accepts only the four identifiers needed to bind the operation to a previously claimed lease. It must not accept a receipt timestamp, due timestamp, statement ID, debt amount, currency, dispute amount, suspension cutoff, audit payload, actor ID, or caller-selected outcome.

The function executes the complete operation in the caller's single database transaction. It must not open another connection, commit internally, call an external provider, or enqueue a second asynchronous side effect. The caller must treat a database error as transaction failure and roll back.

### 13.2 Input validation and authority binding

Before any business mutation, the entry point must:
1. Reject null/invalid tenant ID, job ID, worker ID or lease token; apply strict length/format bounds to worker ID.
2. Establish or verify transaction-local tenant context from the supplied tenant only after validating the persisted job under the database security boundary. A caller-supplied tenant ID is a selector, not proof of authority.
3. Lock the outbox row by the complete tuple (tenant_id, job_id) and verify job_type = evaluate_commission_suspension, state = processing, exact locked_by, exact lease token and locked_until > clock_timestamp().
4. Verify that the persisted receipt belongs to the same tenant and receipt ID referenced by the outbox row, and that the persisted due time has elapsed.
5. Reject any mismatch without exposing cross-tenant row details. A missing row, wrong tenant, wrong worker, wrong token, wrong state or expired lease must produce a fenced result and no business writes.

The tenant transaction/advisory lock order must be standardized and tested against manual suspension and commercial operations. The recommended order is: validate and lock the claimed outbox row; establish immutable system transaction context; acquire the tenant service advisory transaction lock; then lock/re-read financial facts in deterministic order. If source inspection demonstrates an opposing lock order in an existing route, the implementation must resolve the order consistently before coding rather than introduce a deadlock cycle.

### 13.3 Authoritative re-evaluation

The entry point must derive every decision from current persisted records under tenant RLS. It must re-read, as applicable:
- immutable seller payment receipt and its database-generated received_at;
- order identity, tenant and payment snapshot consistency;
- commission assessment and current settlement statement state;
- verified settlement payments and their ledger effects;
- approved disputes and posted adjustments, using only the existing authoritative ledger/statement rules;
- active suspension state and the active-suspension uniqueness invariant.

The receipt's 24-hour due time triggers evaluation only. It does not establish that commission is assessed, unpaid, undisputed, overdue or eligible for suspension. No client-provided amount or cached claim-time facts may override the database state.

Use the exact manual suspension eligibility predicate and Tehran cutoff semantics already documented in this file. An open statement, disputed balance, future cutoff, missing assessment, or insufficient positive undisputed amount must never be converted into an automatic suspension by approximation.

### 13.4 Result contract

Return one fixed, non-sensitive result shape with an enumerated outcome and stable job/suspension identifiers only. Do not return financial rows, customer data, raw SQL errors, lease tokens or cross-tenant existence information.

| Outcome | Meaning | Required persisted effect |
|---|---|---|
| suspended | Current authoritative facts qualify and a new suspension was inserted | One suspension + one dedicated system audit event + outbox completed, atomically |
| already_suspended | An active suspension already exists for this tenant | No new suspension and no duplicate success audit; complete the job idempotently under the valid lease |
| not_eligible | Evaluation completed and authoritative facts do not qualify, with no transient condition requiring recheck | Complete the job with a bounded sanitized outcome; no suspension and no success audit |
| retry_scheduled | A transient or time-dependent condition requires another evaluation | Move processing job to pending with a database-derived bounded next_attempt_at; no suspension and no success audit |
| manual_review | Policy requires human review, including unresolved dispute handling or exhausted attempts | Move to the approved terminal/manual-review state; until a dedicated state exists, use dead-letter with a fixed sanitized reason code |
| fenced_noop | Lease tuple is stale, expired or mismatched | No business mutation; stale caller cannot complete, renew or reschedule another worker's job |

Do not introduce a new outbox state in application code without a separately reviewed migration and state-machine update. If the existing schema cannot represent a required result distinctly, preserve the existing safe terminal/retry behavior and record the gap as a migration decision.

### 13.5 Atomic write sequence for eligible suspension

After revalidation and lock acquisition, the eligible path must execute this order in the same transaction:
1. Insert the suspension row using database-derived timestamps and the exact approved cutoff/minimum-duration rule.
2. Append exactly one dedicated automated-suspension audit event through the approved system transaction context. The actor user ID must be NULL; the event type/resource/outcome must match the narrow allowlist; correlation must be deterministically bound to the durable job ID.
3. Complete the outbox row with a compare-and-set that repeats tenant ID, job ID, worker ID, lease token, state = processing, and locked_until > clock_timestamp(). Set completed_at using the database clock and clear lease fields as required by the table constraints.
4. Require exactly one affected outbox row. If the final lease fence fails, raise an error so the suspension and audit insert roll back.
5. Commit only at the outer transaction boundary.

The active-suspension uniqueness constraint and a unique/idempotent audit correlation constraint (or an equivalent database-enforced deduplication mechanism) must be treated as final safeguards, not replaced by application pre-checks. The precise audit uniqueness key must be confirmed against the current audit schema before migration design.

### 13.6 Retry and terminal transitions

For a valid current lease, retry scheduling must:
- preserve the attempt count already consumed by the successful claim; never increment it in processing or recovery;
- derive retry time in PostgreSQL, enforce next_attempt_at >= due_at, and cap exponential backoff at the approved maximum;
- use only fixed, sanitized reason codes, never raw error messages or customer/payment details;
- clear lease owner/token/expiry consistently with the existing outbox state constraints;
- transition to dead-letter/manual review when attempts are exhausted or policy explicitly requires human review.

A transient database/audit failure is not a business outcome and must abort the transaction. The lease recovery mechanism, not a partially committed retry update, handles that failure. For a known business condition such as an open statement or future cutoff, the function may commit a retry transition only after a valid lease is rechecked and the state transition passes the existing guards.

Dispute behavior remains a blocking policy decision: do not automatically retry indefinitely and do not suspend disputed balances. Before implementation, Founder/product policy must choose a bounded dispute recheck schedule or manual-review terminal handling. The current draft recommends manual review unless a separately approved dispute lifecycle event explicitly requests re-evaluation.

### 13.7 Failure and rollback matrix

| Injected failure | Required result after transaction rollback |
|---|---|
| Suspension insert/constraint failure | No suspension, no success audit, no completed outbox row |
| System audit validation/insert failure | No suspension, no completed outbox row |
| Final lease compare-and-set affects zero rows | No suspension, no audit event, no completion |
| Outbox completion constraint/trigger failure | No suspension and no audit event |
| Tenant RLS or tenant binding failure | No cross-tenant read/write; no business effect |
| Process crash before outer commit | PostgreSQL rolls back all three writes |
| Commit succeeds but worker loses response | Redelivery observes completed job; no duplicate suspension or success audit |
| Lease expires during evaluation | Final fence fails; entire eligible transaction rolls back |

### 13.8 Required function-level tests

In addition to the broader privilege tests in Section 12, real-PostgreSQL tests must assert:
- exact input signature rejects nulls, malformed identifiers and out-of-bound worker IDs;
- all invalid lease tuple variants return fenced/no-op with no mutation;
- caller cannot smuggle business amounts, actor identity, tenant override or audit fields because no such parameters exist;
- receipt tenant/order mismatch and receipt not yet due cannot suspend;
- unpaid/paid/partially disputed/fully disputed/adjusted/posted-adjustment cases match the manual route's authoritative ledger predicate;
- open statement, future cutoff, no assessment and no statements never suspend prematurely;
- active suspension produces idempotent completion without a second suspension/audit;
- audit event is exactly the dedicated event, null actor, correct tenant/resource, and stable job correlation;
- each injected write failure rolls back all preceding writes;
- two concurrent jobs for one tenant and a concurrent manual suspension cannot produce duplicate active suspensions;
- duplicate delivery after committed completion is harmless;
- retry scheduling does not consume an additional attempt and respects the bounded delay;
- all behavior is tested with RLS forced and the actual proposed runtime/function-owner roles, not a superuser-only test connection.

### 13.9 Decision register and implementation gate

Still OPEN and blocking implementation:
1. Exact PostgreSQL argument/return types and whether the function is a SECURITY DEFINER wrapper over private INVOKER routines.
2. Final lock ordering verified against all existing manual and commercial transaction paths.
3. Exact authoritative sources/joins for commission assessment, verified payments, disputes and posted adjustments.
4. Audit event type, schema validation, and database-enforced idempotency key for one success event per durable job.
5. Mapping of non-eligible, dispute and retry outcomes to the existing outbox state machine and fixed reason codes.
6. Real-PostgreSQL role/ACL/RLS proof for runtime role and NOLOGIN function-owner role.

No role, function, grant, migration, credential, scheduler, processor, worker code, runtime connection, deployment or activation is authorized by this contract. Founder approval remains PENDING; PR #163 remains Draft and unmerged; release remains HOLD.

Status: PROPOSED FUNCTION CONTRACT / DRAFT — NOT APPROVED.

## 14. Manual-route source alignment — revision 0.1.7

This section corrects the proposed processing contract against direct inspection of:
- src/api/rinovyx-suspension-router.ts;
- src/core/rinovyx-daily-settlement-policy.ts;
- src/security/authorized-tenant-operation.ts;
- migrations 030–036 and 039–040;
- the platform payment-verification function and adjustment lifecycle.

Where Section 13 or earlier wording differs from this section, this source-alignment section takes precedence. It does not change product policy or authorize implementation.

### 14.1 Exact lock order

The manual suspension route and central commercial-operation guard acquire the tenant service advisory transaction lock using the key "rinovyx-service:" + tenant_id. The manual route then locks the active suspension row, followed by relevant settlement statement rows.

Required worker order:
1. Validate identifier syntax and establish transaction-local tenant RLS context inside the restricted database entry point.
2. Lock the outbox row by (tenant_id, job_id) and verify the exact processing lease tuple: worker ID, lease token and unexpired locked_until.
3. Acquire the same tenant service advisory transaction lock used by manual suspension and commercial writes.
4. Lock/re-read the active suspension row (FOR UPDATE).
5. Lock/re-read relevant settlement statements (FOR UPDATE) in the manual route's deterministic order: settlement_date ASC, currency_code ASC.
6. Re-read receipt/deadline and any necessary dispute/adjustment/payment facts under the same tenant scope.
7. Apply eligible suspension, append the audit event and complete the outbox row in the same transaction.

The outbox row lock may precede the service lock because the inspected manual and commercial paths do not acquire or wait on an outbox row. No path may acquire a financial statement lock and then attempt to acquire the tenant service advisory lock. Any future path that does so must be reviewed for a lock-order cycle before merge.

The manual route's authorization wrapper evaluates permission before taking the service lock. A worker is not a human tenant principal and must not impersonate or invoke that human wrapper; its restricted database entry point must independently enforce tenant binding and acquire the same service lock before touching shared suspension/statement state.

### 14.2 Exact manual suspension eligibility predicate

The manual route is authoritative for existing V0.1 suspension behavior. It selects tenant statements using the equivalent of:

    state IN ('open', 'closed', 'overdue', 'disputed')
    AND (state = 'disputed' OR amount_due_minor_units > disputed_amount_minor_units)

It then applies these exact outcomes:
- If any selected statement has state disputed, stop with dispute review required. This includes legacy whole-statement disputes.
- If any selected statement has state open, stop because the statement is not closed.
- From remaining selected rows, consider only closed or overdue.
- If no such rows remain, do not suspend.
- Select the newest unpaid statement by settlement_date ASC, currency_code ASC ordering and use the last row as the cutoff anchor.
- Derive cutoff from that statement's Tehran settlement date with getRinovyxSettlementCutoff.
- Do not suspend before that cutoff.
- Set minimum_until = cutoff + 24 elapsed hours. This minimum duration is not the same as the receipt's 24-hour evaluation deadline.

The worker must use this exact predicate and decision order. It must not replace it with a new balance formula or independently infer from client data whether a closed statement is paid or unpaid.

### 14.3 Payment and adjustment semantics used by the predicate

Statement state is material to the manual predicate:
- Platform verification accepts only the full remaining undisputed amount and changes the statement to settled when verified payments cover amount_due_minor_units - disputed_amount_minor_units. Settled statements are excluded from the manual suspension query.
- A submitted payment is not verified payment and does not change the payable state.
- Partial payment submission is not supported by the current tenant API.
- A line-level submitted/approved dispute increases disputed_amount_minor_units and excludes that disputed portion; it does not necessarily block suspension of a positive undisputed remainder. Only the legacy whole-statement state=disputed case blocks the entire manual suspension operation.
- Approval of a financial adjustment does not change the ledger. Only a posted adjustment appends the adjustment ledger entry.
- A posted adjustment is a future-statement credit under the current implementation; it must not be subtracted from an already closed statement unless the existing adjustment-posting path has explicitly changed that statement's disputed amount/state.

The worker must not calculate a second, divergent definition of payable balance. Its authoritative source is the current persisted statement state and exact manual predicate, with existing dispute/adjustment transitions already reflected by current database paths.

### 14.4 Receipt deadline versus suspension cutoff

The outbox due_at = received_at + 24 hours is the earliest time at which the worker may evaluate the job. It is not a replacement for the daily settlement policy.

A suspension may occur only when BOTH are true:
1. The receipt outbox deadline has elapsed; and
2. Exact manual-route eligibility checks pass, including a closed/overdue statement and its Tehran cutoff having elapsed.

If the receipt deadline has elapsed but the statement is still open, absent, disputed, or its cutoff has not arrived, the worker must not suspend. It must preserve the job for bounded re-evaluation or route it to manual review according to the existing attempt ceiling. The suspension cutoff_at and minimum_until remain anchored to the latest unpaid statement, not to receipt due_at.

### 14.5 Existing audit contract — no invented event type

The inspected manual route records suspension through the existing security-audit contract:
- event type: privileged.action;
- outcome: succeeded;
- resource type: rinovyx.merchant_suspension;
- resource ID: inserted suspension ID;
- tenant ID: affected tenant;
- correlation ID: UUID;
- actor user ID: authenticated human operator.

The current audit event model permits a null actor user ID, and the PostgreSQL audit sink accepts a tenant-scoped event with a null actor when passed the same transaction. A worker MUST NOT impersonate a human operator. Until a separately reviewed audit-schema change introduces an explicit system-origin field or event type, the proposed worker event must use the existing privileged.action type, succeeded outcome, same resource type, inserted suspension ID, actor_user_id = NULL, and correlation_id = job_id for durable job traceability. Do not invent a new event type or pass a fabricated service-user UUID.

The audit append must use the same database transaction as the suspension insert and outbox completion. The existing application sink's transaction-context wrapper is not itself the database function API; the future restricted SQL entry point must prove its direct audit insert obeys the same schema constraints and tenant RLS. A new unique audit index is not assumed. Idempotency is enforced by outbox row locking/fencing, the one-active-suspension partial unique index, and the atomic transaction. A separate audit uniqueness migration requires its own evidence and review.

### 14.6 Database clock and Tehran cutoff parity

The manual helper computes the Tehran end-of-day cutoff in application code. A database-resident worker function must not accept a caller-supplied cutoff. If cutoff is calculated in PostgreSQL, it must resolve the next local midnight in Asia/Tehran using timezone-aware conversion and add 24 elapsed hours to that instant for minimum_until.

Before migration approval, real-PostgreSQL tests must compare the database-derived cutoff against getRinovyxSettlementCutoff for representative dates, including timezone transitions and leap/calendar boundaries. Any mismatch blocks implementation until one authoritative timezone calculation is selected and the manual route is aligned. Receipt deadline, lease timestamps, suspension timestamp and minimum elapsed duration use the database clock in the worker path.

### 14.7 Corrected implementation gate

The following items remain blocking:
1. Prove exact SQL statement-state transitions after payment verification, dispute approval/rejection and adjustment posting against the manual predicate.
2. Prove lock order under concurrent manual start, reactivation, commercial write, payment verification, dispute review and adjustment posting.
3. Confirm the worker's database-only audit insert with null actor and job-ID correlation under the actual proposed function-owner role and forced RLS.
4. Prove PostgreSQL Tehran cutoff parity with the current application helper.
5. Add failure-injection and concurrency tests against the exact manual-route predicate, not a parallel worker-only interpretation.

No code, function, migration, role, grant, credential, scheduler, processor or activation is authorized by this source-alignment section. Founder approval remains PENDING, PR #163 remains Draft and unmerged, and release remains HOLD.

Status: SOURCE-ALIGNED DESIGN CORRECTION / DRAFT — NOT APPROVED.


### 14.8 Existing test evidence and unproven worker behavior

Direct inspection of the current test files establishes this coverage boundary:
- test/api/rinovyx-suspension-router.test.ts is an API-boundary suite using an intentionally unavailable database. It proves authentication, empty-body validation, rejection of caller-controlled dates/fields, and fail-closed database errors; it does not execute the suspension SQL lifecycle.
- test/security/postgres-rls.integration.test.ts contains a real-PostgreSQL end-to-end manual suspension/payment/reactivation scenario. It verifies a historical statement cutoff, minimum 24-hour duration, idempotent repeated manual start, blocked marketing mutation, preserved dashboard/statement/payment access, platform-only payment verification, and reactivation after verified payment.
- The same PostgreSQL integration suite checks that the ordinary infinyx_app role has forced-RLS outbox INSERT-only access. It does not call the outbox claim, lease-transition or expired-recovery functions.
- No current test in the inspected security/integration suites invokes claim_rinovyx_commission_suspension_outbox, transition_rinovyx_commission_suspension_outbox_lease, recover_expired_rinovyx_commission_suspension_outbox, or the proposed process function. Therefore migration-function execution, stale-token fencing, concurrent recovery and atomic suspension/audit/outbox completion remain unproven by the current test suite.

Required before worker implementation:
1. Add real-PostgreSQL tests for the three existing lease functions under the actual intended caller role and forced RLS.
2. Add manual-predicate parity tests for open statements, legacy whole-statement disputes, line-level disputed amounts, verified full payment, no remaining undisputed balance, and multiple currencies/dates.
3. Add concurrent manual-start versus worker-processing and payment-verification versus worker-processing tests, asserting one active suspension and no deadlock.
4. Add transaction failure injection for suspension insert, audit insert, and final outbox completion; each failure must leave all three effects absent.
5. Keep the current manual-path integration test as the reference oracle; worker tests must assert equivalent outcomes for identical persisted fixtures.

This test inventory is a source inspection, not a claim that the full CI suite was executed on the current branch head.


### 14.9 Lease-transition completion bypass — blocking finding

Migration 045 defines `transition_rinovyx_commission_suspension_outbox_lease(..., p_action, ...)` and accepts `complete` as a valid action. For that action, the function changes the outbox state to `completed`, sets `completed_at`, clears the lease fields, and does not require or perform a suspension insert or security-audit append.

This creates a path that conflicts with the required atomic transaction boundary: any future principal granted EXECUTE on this function could complete a validly leased job independently of the suspension decision and audit event. The function's lease-token fence proves ownership of the lease, not that the business operation and audit were committed.

Required correction before any worker EXECUTE grant:
1. Remove standalone `complete` from the lease-transition function's accepted actions, or otherwise make completion callable only from a database entry point that performs the eligibility decision, suspension insert (when eligible), audit append, and outbox completion in one transaction.
2. Keep retry/renew/cancel/dead-letter semantics separately constrained and tested; do not weaken the current lease-token and expiry checks.
3. Add a real-PostgreSQL regression test proving a lease holder cannot complete a job through the standalone transition function.
4. Add transaction-level tests proving that the dedicated processing entry point cannot commit suspension without audit, audit without suspension, or either effect without outbox completion.
5. Re-inspect function ownership, RLS and ACL after the corrective migration. Do not grant EXECUTE to any worker principal until all tests pass.

This is a source-level security finding from migration 045, not evidence of an observed production exploit. No migration or runtime change is made by this revision. Worker role creation, grants, credentials, scheduler and activation remain NOT AUTHORIZED.


### 14.10 Corrective database boundary — proposed migration 047 (design only)

The safe correction is not merely to remove the string `complete` from the accepted action list while leaving table UPDATE privileges available. The entire completion transition must be reachable only through the future atomic processing entry point.

Proposed migration boundary:
1. Replace `transition_rinovyx_commission_suspension_outbox_lease` so its public action vocabulary is limited to `renew`, `retry`, `cancel`, and `dead_letter`. Reject `complete` with SQLSTATE `22023` before any UPDATE.
2. Preserve the current exact tenant-context check, job/tenant match, worker ID, lease-token equality, unexpired lease condition, retry ceiling, sanitized error-code validation, and lease-field clearing rules.
3. Do not grant the future worker direct UPDATE on the outbox table. Claim/recovery/lease helper functions and the dedicated processor must have a reviewed owner/privilege model; SECURITY DEFINER is not automatic approval and requires a fixed safe search_path, explicit tenant binding, RLS analysis, and non-login owner.
4. The dedicated processor is the only path allowed to transition a processing job to completed. In one database transaction it must lock and fence the exact job, acquire the shared tenant service advisory lock, re-read receipt and settlement state, apply the exact manual suspension predicate, insert a suspension only when eligible, append the matching audit row, and set the outbox job completed. A no-suspension outcome may complete only after a persisted, explicit, audited or otherwise durably classified decision; the outcome contract must be specified before implementation.
5. Keep retry/recovery separate from completion. A retry may release the lease and schedule a bounded next attempt, but must never set completed_at. Recovery must continue to compare expired leases under row lock and must not consume another attempt.

The processor's return contract must distinguish at least: `suspended`, `already_suspended`, `no_eligible_balance`, `blocked_open_statement`, `blocked_dispute_review`, `cutoff_not_reached`, and `stale_lease`. Only explicitly terminal, policy-approved outcomes may complete the job. Transient database/audit failures must raise and roll back the whole transaction so recovery can retry.

### 14.11 Required regression matrix for the completion boundary

| Case | Expected result |
|---|---|
| Standalone transition action = complete | Rejected; row remains processing with original lease tuple |
| Renew with correct unexpired lease | Lease extended; token and owner unchanged |
| Retry with correct unexpired lease and attempts remaining | Pending; lease cleared; next attempt is bounded and not before due_at |
| Retry at attempt ceiling | Rejected/no row change |
| Wrong tenant context, worker ID or token | No row change |
| Expired lease | No standalone transition; recovery owns the state change |
| Eligible overdue statement | Suspension + audit + completed outbox commit together |
| Injected suspension insert failure | No suspension, audit or completion committed |
| Injected audit insert failure | No suspension or completion committed |
| Injected outbox completion failure | No suspension or audit committed |
| Existing active suspension | No duplicate suspension/audit; terminal result follows explicit idempotency policy |
| No eligible undisputed balance | No suspension; terminal classification is explicit and durable |
| Manual route races processor | One active suspension; no inconsistent audit/outbox state |
| Payment verification races processor | Result matches serial execution under the shared tenant lock |

The standalone-completion rejection test must run against real PostgreSQL after the corrective migration, using a test-only fixture that has a valid processing state and lease. It must assert both the raised SQLSTATE and that state, completed_at, locked_by, locked_until and lease_token are unchanged.

This revision records a proposed corrective design only. Migration 047 is not created or applied; no database function, table privilege, role, grant, credential, scheduler, processor or runtime behavior is changed. Founder approval remains PENDING; PR #163 remains Draft and unmerged; release remains HOLD.


### 14.12 Database object ownership and RLS execution boundary

Source inspection of migrations 041–046 and the PostgreSQL CI provisioning sequence establishes:
- The receipt and outbox tables are created without an explicit OWNER assignment. Their owner is therefore the role executing migrations.
- The trigger and lifecycle functions are likewise created without explicit OWNER assignment. Their owner is inherited from the migration execution role.
- The CI provisions `infinyx_app` as `NOLOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` before applying migrations. This proves the application role is not a superuser or RLS-bypass role in that integration environment; it does not establish a dedicated worker/function owner.
- Receipt/outbox tables use ENABLE ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY with tenant policies. This is useful defense in depth for ordinary roles, but PostgreSQL superusers and roles with BYPASSRLS remain outside row-security enforcement.
- The claim, recovery and lease-transition functions are SECURITY INVOKER and EXECUTE is revoked from PUBLIC and `infinyx_app`. No worker principal or grant is present.
- The CI PostgreSQL integration job verifies the ordinary app role's intended helper grants and runs the existing RLS suite; it does not exercise the outbox lifecycle functions under a dedicated worker role.

Blocking ownership decision before a processor migration:
1. Do not make the processor SECURITY DEFINER under the migration superuser or a BYPASSRLS owner. That would defeat the tenant isolation boundary even though the table is FORCE ROW LEVEL SECURITY.
2. Define a dedicated non-login owner role for narrowly scoped database routines, with NOSUPERUSER, NOBYPASSRLS, NOCREATEDB and NOCREATEROLE. Its ownership and schema/table/function privileges must be explicitly provisioned and asserted by migration-time tests.
3. Keep the runtime worker login role separate from the routine owner. Grant it EXECUTE only on the approved entry points; do not grant direct outbox UPDATE or broad schema privileges.
4. If SECURITY DEFINER is selected for the processor, use a fixed safe search_path, schema-qualified object references, explicit tenant context validation, explicit row predicates, and an owner subject to RLS. Verify the effective role and row-security behavior in PostgreSQL rather than assuming FORCE RLS is sufficient.
5. Add migration assertions that inspect `pg_class.relowner`, `pg_proc.proowner`, `pg_roles.rolsuper`, `pg_roles.rolbypassrls`, function `prosecdef`, ACLs and table privileges. Assert that no worker login is owner, superuser, or BYPASSRLS, and that PUBLIC/`infinyx_app` cannot execute worker entry points.
6. Run cross-tenant negative tests under the actual worker login and the function's effective owner. Include a deliberately mismatched `app.tenant_id` and verify no row is read or changed.

The current migrations' unqualified ownership is a deployment-role dependency, not proof of a production privilege escalation. The proposed dedicated owner and processor boundary are design requirements only. No role, ownership, grant, migration, credential or runtime change is made by this revision.


### 14.13 Real-PostgreSQL role-isolation test design

The current `test/security/postgres-rls.integration.test.ts` creates a per-suite login role with `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`, grants it broad tenant-domain test privileges, and uses it for the existing tenant/API scenarios. It does not provision a dedicated outbox worker login, a non-login routine owner, or execute the claim/recovery/lease lifecycle functions. The existing outbox assertions are catalog/ACL assertions under the administrative connection; they do not prove behavior under a worker identity.

The test design must use three distinct database identities, created only inside the disposable CI database:
- Migration/admin identity: applies migrations and inspects catalogs; never used as the application/worker caller in behavioral assertions.
- Routine owner: dedicated NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE role. It owns only the approved narrow routines and has only the minimum underlying object rights required by the chosen SECURITY INVOKER/DEFINER model.
- Worker login: LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE; not a member of the routine owner; no table ownership and no direct outbox UPDATE/DELETE; EXECUTE only on explicitly approved worker entry points once Founder approval exists.

The test fixture should create at least two tenants and jobs in each. Under the worker login:
1. With tenant A context, claim returns only tenant A's due rows; tenant B rows remain untouched.
2. Missing or mismatched tenant context is rejected and leaves all rows unchanged.
3. Direct SELECT/INSERT/UPDATE/DELETE against the outbox is denied unless a separately reviewed privilege is strictly required.
4. Direct invocation of claim/recovery/transition functions is denied unless that exact function is explicitly approved for the worker role.
5. A worker cannot call a function by SET ROLE to the routine owner; membership and role inheritance are absent.
6. A worker cannot alter function definitions, table ownership, policies, triggers, grants or role attributes.
7. The routine owner is verified non-login, non-superuser and NOBYPASSRLS; the worker is not owner and not BYPASSRLS.
8. Catalog assertions compare table `relowner`, routine `proowner`, `prosecdef`, ACLs, role attributes, role memberships and effective table/function privileges against an explicit allow-list.

For the proposed processor, test under the actual worker login and inspect the effective role inside the routine. A SECURITY DEFINER processor must prove its owner remains subject to RLS and cannot read or mutate another tenant even when the caller supplies a foreign tenant ID. A SECURITY INVOKER processor must prove the worker has only the minimum table privileges needed and that all writes remain protected by forced RLS. Do not combine both privilege models in one test expectation.

The first test-only stage can validate the current dormant baseline: app/PUBLIC cannot execute lifecycle functions; the current worker role does not exist; no worker grants exist; no worker login can mutate the outbox. Tests that require an enabled worker role or processor function are gated until the corrective migration, security review and explicit Founder approval. The test suite must never create production roles or grants.

This is a test plan, not an implementation authorization. No role, function, grant, credential, migration or activation is added by this revision.


### 14.14 Implemented dormant-baseline ownership assertions

The real-PostgreSQL integration test now extends the existing dormant ACL assertion for the three current lifecycle functions. It checks that:
- The app role is not the function owner and is not a member of the owner role (therefore cannot assume that owner through role membership).
- The functions remain SECURITY INVOKER.
- PUBLIC and `infinyx_app` cannot execute them.
- `infinyx_app` is neither superuser nor BYPASSRLS.
- The existing outbox table assertion continues to verify forced RLS and INSERT-only app access.

This test verifies the current dormant baseline only. It does not establish the safety of a future dedicated worker identity or processor, and it does not execute claim, recovery, lease transition or completion. Those remain gated by a reviewed corrective migration and explicit Founder approval.


## 8. Independent source review finding — revision 0.2.0

**Status: BLOCKER — design requirement is not yet enforced by Migration 045.**

The current implementation of `transition_rinovyx_commission_suspension_outbox_lease(...)` accepts `p_action = 'complete'`. With a valid tenant context, worker ID, lease token, and unexpired lease, it directly updates the outbox row to `completed`, sets `completed_at`, and clears the lease. It does not prove that the business decision was evaluated, that a suspension row was inserted when eligible, or that a security-audit event was appended.

The existing ACL revokes execution from PUBLIC and `infinyx_app`, and no worker principal/grant is provisioned. This limits present reachability but does not make the function contract safe for a future worker grant. The required control in Section 5 and verification item 12 are therefore not satisfied by the current source.

### Required corrective design

- The lease-transition function must accept only non-business lifecycle actions such as renewal, retry, cancellation, and dead-lettering, with each action retaining its existing fencing and state-transition checks.
- Standalone `complete` must be rejected at the function boundary.
- A future processing entry point must own the full transaction: verify tenant/job/lease, acquire the tenant advisory lock, re-evaluate settlement eligibility, apply the explicit non-suspension outcome or insert the suspension, append the audit event where required, and complete the outbox row atomically.
- A no-suspension outcome may complete only after the same authoritative eligibility evaluation has committed. It must not be represented as an unverified generic completion.
- PostgreSQL integration tests must attempt standalone completion using a valid lease and assert rejection/no state change. Failure-injection tests must prove no partial suspension, audit, or completion survives.
- Function ownership, SECURITY INVOKER/DEFINER decision, fixed search path, RLS behavior, role attributes, memberships, and ACLs require independent review after implementation.

### Non-authorization

This revision records a source-level finding and corrective requirements only. It does not authorize Migration 047, role/grant/credential creation, processor implementation, scheduler activation, or runtime execution. The worker remains dormant; Founder approval remains PENDING.


## 14.15 Independent source review finding F-06 — worker privilege-model mismatch

**Status: BLOCKER — the current SECURITY INVOKER routines do not satisfy the documented least-privilege worker contract.**

Source evidence:
- Migration 045 defines `transition_rinovyx_commission_suspension_outbox_lease(...)` as `SECURITY INVOKER`.
- Migration 046 defines both `claim_rinovyx_commission_suspension_outbox(...)` and `recover_expired_rinovyx_commission_suspension_outbox(...)` as `SECURITY INVOKER`.
- The routines perform SELECT/UPDATE operations on `public.rinovyx_commission_suspension_outbox`.
- The documented worker contract in this design requires EXECUTE on approved entry points but denies the worker direct table UPDATE/DELETE. The current integration assertions confirm that `infinyx_app` has no SELECT/UPDATE/DELETE and cannot EXECUTE these routines; no worker principal exists.

A future worker granted only EXECUTE cannot successfully run these SECURITY INVOKER routines unless it also receives the underlying table privileges required by the statements. Granting broad table UPDATE to the worker would contradict the stated direct-mutation boundary and expose additional columns/valid transitions to direct SQL. This is a design/privilege mismatch, not evidence of current exploitability: the routines remain unexecutable by PUBLIC and `infinyx_app`, and no worker is provisioned.

### Required decision before any worker grant

Choose and independently review exactly one privilege model:

1. **Narrow SECURITY DEFINER entry points:** a dedicated NOLOGIN, NOSUPERUSER, NOBYPASSRLS routine-owner role owns only the narrowly scoped routines; the worker gets EXECUTE only. Prove the owner remains subject to forced RLS, use a fixed safe search_path and schema-qualified references, explicitly validate tenant context, and test cross-tenant denial under the actual worker login and effective routine owner. Do not use a migration superuser/BYPASSRLS owner.
2. **SECURITY INVOKER with table privileges:** explicitly document the unavoidable direct table privileges, narrow them to the minimum possible, prove trigger and RLS controls prevent every unauthorized direct mutation, and revise the worker contract because EXECUTE-only access is not achievable under this model.

The preferred design must be selected before Migration 047 or any worker provisioning. Add real-PostgreSQL tests for function execution under the selected identity, direct table access, mismatched tenant context, role membership, function owner, ACLs, and rollback behavior. The test must inspect the effective role during routine execution; catalog assertions alone are insufficient.

### Non-authorization

F-06 is recorded as a source/design finding only. No function security mode, owner, role, grant, migration, credential, scheduler, or runtime state was changed. Migration 047 and worker activation remain on HOLD pending explicit Founder authorization.


## 14.16 Recommended least-privilege processor boundary — design proposal only

The recommended target is a small set of database entry points owned by a dedicated routine-owner role, with the worker login receiving EXECUTE only. This is a proposal for Founder review, not an approved privilege decision or migration specification.

### Identity and function boundary

- Routine owner: NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE; not owned by the migration superuser and not a member of broad application roles.
- Worker login: LOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE; no membership in the routine owner; no ownership or direct SELECT/INSERT/UPDATE/DELETE on tenant tables or the outbox.
- Worker-facing entry points should be narrowly scoped SECURITY DEFINER routines owned by that routine owner: claim due work, process one claimed job atomically, and recover expired leases. The worker receives EXECUTE only on these explicitly approved entry points.
- Existing lifecycle helpers may remain SECURITY INVOKER and be callable by the routine owner from inside the SECURITY DEFINER boundary; their direct EXECUTE must remain unavailable to PUBLIC, infinyx_app, and the worker unless individually justified. Do not grant direct table DML to make the existing INVOKER routines work.
- Every SECURITY DEFINER function must set a fixed safe search_path, schema-qualify objects, validate all inputs, use explicit tenant predicates, and be tested with FORCE RLS active. The owner must not be superuser, BYPASSRLS, table owner with RLS bypass, or member of a privileged role.

### Atomic processing transaction

A process-one-job entry point should, in one database transaction:
1. Validate the worker invocation and tenant/job/lease identity; acquire the same tenant advisory transaction lock used by the manual suspension path (rinovyx-service:<tenant_id>), then lock and re-check the outbox row and unexpired lease token.
2. Set transaction-local app.tenant_id only after deriving/validating the tenant scope; retain explicit tenant_id predicates on every read/write. The transaction must end before a pooled connection is reused.
3. Re-evaluate the authoritative financial eligibility from current settlement statements and payment verification rows. A due queue item is only a trigger to evaluate, never proof that suspension is due.
4. If the policy says suspend, insert at most one active suspension with a database-derived timestamp and the authoritative statement/cutoff/minimum-until values. Preserve idempotency under concurrent/manual suspension.
5. Append the system-originated security audit event in the same transaction (actor_user_id may be NULL under the existing schema); then complete the outbox row with a database timestamp and release the lease. A verified no-suspension result may complete only after the authoritative evaluation and its outcome are recorded.
6. If any step fails, let the entire transaction roll back: no suspension, audit event, or completion may survive independently. Retry/dead-letter state transitions remain separate non-business lifecycle operations and must retain lease fencing.

The processor must not call the existing standalone p_action='complete' path. The corrective migration must reject that action, and only the atomic processor may write completed after its decision is established.

### Policy-clock conflict — Founder decision required

The current source has two different time references:
- Migration 042 sets outbox due_at to payment receipt received_at + 24 hours.
- src/api/rinovyx-suspension-router.ts evaluates manual suspension using the latest overdue settlement statement, getRinovyxSettlementCutoff(settlement_date), the statement state/dispute checks, and the 24-hour minimum suspension period from that cutoff.

These are not interchangeable. The worker must not treat due_at as an automatic suspension timestamp. Product/Founder policy must decide what happens when the receipt-based evaluation becomes due but no eligible overdue statement exists yet: complete as a final no-op, retain/retry until the settlement cutoff, or use a separately defined policy. The current evidence does not authorize choosing among these outcomes. The processor design must also preserve the existing fail-closed behavior for disputed or open statements and must not invent a new payment-verification source.

### Required PostgreSQL verification before implementation approval

- Worker login has EXECUTE only on the approved entry points and no direct tenant-table/outbox DML; no role membership or SET ROLE path to the routine owner.
- Routine owner attributes, ownership, memberships, function prosecdef, fixed proconfig/search_path, ACLs and effective privileges match a strict allow-list.
- FORCE RLS remains active on outbox, settlement, suspension and security-audit tables; cross-tenant IDs and mismatched tenant context cannot read or mutate another tenant's rows.
- Concurrent manual and automatic suspension attempts produce one active suspension and one authoritative audit record.
- Valid-lease standalone completion is rejected with no state change.
- Failure injection after suspension insert, after audit insert, and before outbox completion proves all three writes roll back together.
- Duplicate processing, expired lease, stale token, retry exhaustion, disputed/open statement, already-paid statement, cutoff-not-reached and no-eligible-balance outcomes are tested.

Status: design proposal only. No migration, role, grant, function, credential, scheduler, processor, or runtime change is authorized or made. Founder policy decision is required for the receipt-clock versus settlement-cutoff behavior.


## 14.17 Founder-approved F-07 retry policy — policy only (2026-12-09)

Founder has approved the following behavior: when a receipt-based Outbox item reaches its nominal 24-hour due time but there is no authoritative overdue settlement statement eligible for suspension, the processor must not perform a final no-op completion and must not suspend the merchant. The job remains retryable and is scheduled for re-evaluation at the next authoritative settlement eligibility point.

At each retry, the future processor must re-read settlement statements, dispute status, verified payments, posted adjustments, and active suspension state under the same tenant advisory lock used by the manual suspension route. due_at is only an evaluation trigger. It is not sufficient authorization to suspend. The existing authoritative settlement predicate and minimum-suspension-duration rule remain controlling and distinct from the receipt-based 24-hour deadline. Retry times must be database-derived, bounded, and lease-fenced; the original receipt timestamp and original due_at are immutable.

The processor may complete the job only after a valid authoritative evaluation has established and atomically recorded its final business outcome (for example, an eligible suspension transaction). A no-eligibility result is retryable, not a final completion. Retry exhaustion follows the bounded dead-letter and separately approved alert path; it must not silently drop the obligation.

**Approval scope:** Founder approval resolves this F-07 product-policy choice only. It does not authorize Migration 047, role/owner/grant/credential provisioning, function-security changes, worker implementation or activation, scheduler activation, provider connection, merge, deployment, or release. F-05 and F-06 remain independent blockers.

## 14.18 F-05 closure specification — standalone completion must be impossible (2026-12-09)

**Independent source verification:** Migration 045 still accepts `complete` in the `p_action` allow-list. With a matching tenant context, job ID, worker ID, lease token, and unexpired lease, the function directly updates the outbox row to `completed`, sets `completed_at`, and clears lease fields. The update guard checks lease ownership/expiry and state shape only; it does not prove that the authoritative suspension predicate ran or that the suspension and security-audit writes occurred. The current revokes for PUBLIC and `infinyx_app` reduce present reachability, but do not make the future worker contract safe.

### Required corrective behavior (implementation remains gated)

1. The standalone lease-transition routine must reject `complete` at its input boundary. The expected behavior is a deterministic unsupported-action error before any row update; all existing renewal, retry, cancel, dead-letter, tenant-context and lease-token fencing must remain intact.
2. Only a dedicated process-one-job transaction may write `completed`. It must validate the tenant/job/current unexpired lease, acquire the same tenant advisory transaction lock as manual suspension, and re-evaluate the current authoritative settlement/payment/dispute/adjustment predicate.
3. If eligible, it inserts at most one active suspension, appends the corresponding system security-audit event, and completes/releases the outbox lease in that same transaction. If the approved F-07 retry condition applies (no eligible overdue statement), it must schedule a bounded retry and leave the job pending; it must not complete or suspend. A terminal non-suspension result may be completed only when a distinct, explicit policy outcome is defined and atomically recorded.
4. Any error after any one of the business writes must roll back all writes in the transaction. No suspension without audit, audit without the corresponding decision, or completion without the complete decision record may survive.

### Mandatory real-PostgreSQL regression matrix

| Scenario | Required assertion |
|---|---|
| Standalone `p_action = complete` with valid lease | Rejected; SQLSTATE is the documented unsupported-action code; state, completed_at and all lease fields unchanged |
| Wrong tenant, worker ID or lease token | No row mutation |
| Expired lease | Standalone transition cannot complete; recovery path owns expiry handling |
| Eligible overdue statement | Exactly one active suspension, one matching audit event, and completed Outbox row commit together |
| No eligible overdue statement under F-07 | No suspension and no completion; row returns to pending with DB-derived bounded retry time and cleared lease |
| Disputed/open or verified-paid statement | No suspension; fail-closed/retry outcome follows the authoritative policy and is tested explicitly |
| Inject failure after suspension insert | Suspension, audit and completion all roll back |
| Inject failure after audit append | Suspension, audit and completion all roll back |
| Inject failure immediately before Outbox completion | Suspension, audit and completion all roll back |
| Concurrent manual and automatic attempts | Shared tenant lock yields one active suspension and a consistent audit/outbox result |
| Duplicate processor invocation/stale lease token | No duplicate suspension or audit; stale invocation cannot complete |

After the corrective migration, re-audit function owner, SECURITY mode, fixed search_path, role memberships/attributes, ACLs, FORCE RLS and effective privileges. The worker must not receive direct table DML as a workaround for the current SECURITY INVOKER mismatch (F-06).

**Status:** specification only. No corrective migration was created or applied, no source function changed, and no worker identity/grant/credential, scheduler or processor was provisioned or activated. Migration 047 remains HOLD pending separate explicit Founder authorization. This section supersedes any earlier statement that Founder approval for F-05 implementation was pending; no such implementation approval is granted here.

## 14.19 F-06 current-source verification — claim/recovery INVOKER privilege gap (2026-12-09)

Migration 046 source was re-checked. Both `claim_rinovyx_commission_suspension_outbox(...)` and `recover_expired_rinovyx_commission_suspension_outbox(...)` are explicitly `SECURITY INVOKER`, use `search_path = pg_catalog, public`, and directly SELECT/UPDATE `public.rinovyx_commission_suspension_outbox`. Migration 045 lease transition is also SECURITY INVOKER and directly UPDATEs that table. Migrations 045/046 revoke EXECUTE from PUBLIC and `infinyx_app`; the existing PostgreSQL catalog test verifies those two principals cannot execute and that these functions are not SECURITY DEFINER. The test does not provision or exercise a real worker login, nor does it establish a safe worker privilege set.

**Consequence:** granting EXECUTE alone to a worker login is insufficient for these INVOKER routines to read/update the outbox. Granting direct SELECT/UPDATE to the worker would violate the stated EXECUTE-only boundary and expose lifecycle mutation outside the fenced functions. The current state is dormant and not evidence of an exposed production path; it is an implementation/provisioning blocker.

**Required decision before any grant:** choose a narrowly scoped and independently reviewed privilege boundary. The current preferred design remains a dedicated NOLOGIN, NOSUPERUSER, NOBYPASSRLS routine-owner role with tightly scoped SECURITY DEFINER entry points, plus a separate worker LOGIN that receives EXECUTE only. The routine owner must remain subject to FORCE RLS; no superuser, BYPASSRLS, table-owner bypass, privileged membership, or migration-owner shortcut is acceptable. Fixed safe search_path, schema-qualified references, explicit tenant predicates and effective-role tests are mandatory. This is still a proposal, not an approved privilege implementation.

**Required real-PostgreSQL tests:** actual worker login has only the allowlisted EXECUTE grants; cannot SELECT/INSERT/UPDATE/DELETE tenant tables or outbox directly; cannot SET ROLE or inherit the routine owner; function owner is not privileged and is subject to RLS; mismatched tenant GUC and cross-tenant job/token pairs fail closed; claim/recovery/process operations work only through narrow entry points; default ACLs do not broaden privileges; stale lease and retry-ceiling behavior remain correct.

No role, grant, function security mode, migration, credential, scheduler, or worker was changed. F-06 remains OPEN / BLOCKER; Migration 047 and worker provisioning remain HOLD.

## 19. F-07 retry-budget compatibility gap — independent source review (2026-12-09)

A further compatibility gap was identified between the Founder-approved F-07 policy and the current persisted outbox retry model:

- Migration 042 sets `max_attempts` to 12 by default (allowed range 1–50).
- Migration 046 increments `attempt_count` on every pending-to-processing claim and refuses a claim when `attempt_count >= max_attempts`.
- The existing recovery path dead-letters an expired processing lease when the attempt ceiling is reached.
- The approved F-07 policy requires a due job with no authoritative eligible overdue statement to remain retryable until the next authoritative eligibility point. The exact time until that point is not guaranteed to fit within 12 processing claims.

Therefore, repeatedly claiming and evaluating a time-not-yet-eligible job can exhaust its current attempt budget and move it to `dead_letter` before the authoritative settlement cutoff. That would contradict the approved F-07 behavior if ordinary policy deferrals consume the same finite attempt budget as failed executions.

**Design requirement (not implementation):** distinguish a successful policy deferral (`cutoff_not_reached` / no eligible statement yet) from a failed processing attempt. A policy deferral must persist a database-derived next evaluation time without treating it as a worker crash or consuming the bounded execution-failure budget. The design must still bound actual execution failures, preserve lease fencing, prevent hot polling, retain the immutable receipt/`due_at`, and ensure a future eligible job cannot be stranded. The existing state machine has no separately defined policy-deferral counter or state, so the exact representation must be specified before implementation.

Required tests: a job must survive more than 12 time-based policy deferrals without premature dead-letter; a genuine repeated worker failure must still reach the configured failure ceiling; no retry may occur before the persisted next evaluation time; and a newly eligible statement must be evaluated at the next scheduled eligibility point.

**Disposition:** F-07 product policy remains approved. Its retry-budget implementation contract is incomplete. No migration, schema, code, role, grant, worker, scheduler, or runtime change is made by this finding. This remains part of the F-05/F-06/F-07 worker-approval blocker set.


## 20. Outbox state-machine redesign contract — design only (2026-12-09)

The current migrations conflate successful claims with failed execution attempts: Migration 046 increments `attempt_count` on each pending-to-processing claim, while the Founder-approved F-07 policy requires a job to survive normal time-based eligibility deferrals until the authoritative settlement cutoff. A finite claim counter can therefore dead-letter a correctly functioning job before it becomes eligible.

### Required semantic separation

| Event | Required effect | Consumes execution-failure budget? |
|---|---|---|
| Claim pending job | Acquire fenced lease; record claim metadata | No |
| Successful policy deferral (no eligible overdue statement yet) | Release lease; persist DB-derived `next_attempt_at`; remain pending | No |
| Transient processing failure | Release/recover lease; schedule bounded retry with sanitized error code | Yes |
| Expired worker lease | Recover lease; classify as worker execution failure unless the worker had already committed a policy deferral | Yes |
| Eligible atomic processing | Commit suspension + system audit + outbox completion together | No |
| Permanent policy/manual-review outcome | Move to an explicitly approved review state; never silently discard | No |

### Proposed persisted model

Do not overload the existing `attempt_count` to represent both claims and failures. Introduce distinct, explicitly named counters/metadata in a future corrective schema: a bounded execution-failure counter and a policy-deferral/recheck counter (the latter may be observational/unbounded only if retention and abuse controls are specified). Claims and lease renewals must not consume the execution-failure budget. Keep immutable receipt identity and original `due_at`; store a database-derived `next_attempt_at` for each deferral. Add a documented maximum scheduling horizon and an operator-visible review/escalation path if the authoritative eligibility point cannot be determined safely.

### State and transition invariants

- `pending -> processing`: only a due job with `next_attempt_at <= clock_timestamp()`; claim atomically acquires a fresh token and lease. It does not count as a failure.
- `processing -> pending` policy deferral: requires the current worker ID/token and unexpired lease; records a fixed reason such as `eligibility_not_reached`, sets next evaluation from authoritative settlement cutoff, clears lease, and does not increment execution failures.
- `processing -> pending` transient failure: same lease fencing; increments execution-failure counter exactly once and applies bounded DB-derived backoff.
- `processing -> dead_letter`: only after the execution-failure budget is exhausted or an explicitly approved terminal failure; policy deferral alone can never cause this transition.
- `processing -> completed`: forbidden through the generic lease transition helper; permitted only in the atomic process-one-job transaction with authoritative decision and required audit semantics.
- Expired lease recovery must not infer that a policy deferral occurred unless that deferral was durably committed before lease release. A crash before commit is an execution failure; a committed pending deferral is not a processing lease and cannot be recovered as an expired lease.

### Verification contract

Real PostgreSQL tests must prove: more than 12 normal policy deferrals do not dead-letter the job; genuine repeated worker failures do exhaust the bounded failure budget; claim and renewal do not consume failure count; no job is claimed before persisted next_attempt_at; deferral cannot be forged without a valid current lease; stale token/worker/tenant cannot reschedule; original receipt/due_at remain immutable; lease recovery is idempotent; a due eligible statement is evaluated at the next scheduled time; and standalone completion remains rejected. Migration design must preserve FORCE RLS, tenant fencing, fixed search_path, and least-privilege worker access.

### Open product-policy boundary

The existing manual route rejects suspension when relevant statements are disputed or still open. This document preserves that rule. Whether disputed/open cases should be rechecked automatically, held for manual review, or cancelled as a terminal no-op remains an explicit product-policy decision; no automatic suspension may occur while the manual-route blockers apply.

Status: PROPOSED DESIGN ONLY. No schema, migration, code, role, grant, credential, worker, scheduler, or runtime change is authorized or performed by this section.


## 21. Authoritative clock and eligibility consistency — design requirement (2026-12-09)

Source review of `src/api/rinovyx-suspension-router.ts` shows that manual suspension and reactivation capture `new Date()` in the application process and use that value for settlement-cutoff and minimum-suspension decisions. The same route persists `suspended_at` from a separate application-process `new Date()`. In contrast, the receipt/outbox schedule and lease lifecycle are database-timestamp driven (`received_at`, `due_at`, `clock_timestamp()`). The suspension table has no database default for `suspended_at` or `minimum_until`.

This creates a clock-authority boundary: application-host clock skew or divergent runtime timezone data can make the manual and future worker decisions disagree with database-generated receipt and lease timestamps. A fast application clock can evaluate the cutoff as reached early; a slow clock can defer a valid suspension/reactivation. Capturing `now` before acquiring the tenant advisory lock also means the decision timestamp can be stale by the time the locked evaluation runs (fail-closed delay, not early authorization).

**Required design before implementation:** define one authoritative instant source for all financial eligibility decisions, preferably transaction-scoped PostgreSQL `clock_timestamp()` obtained after the tenant advisory lock. Keep Tehran calendar-date/cutoff conversion deterministic and tested against the deployed timezone-data version. Persist `suspended_at` from that same database instant, and derive minimum-until from the authoritative cutoff under the approved policy. The worker and manual route must call the same policy contract and use the same instant source. Do not mix app `Date.now()` with DB timestamps for eligibility.

**Required tests:** inject application clock skew in both directions and prove it cannot change eligibility; prove decision time is sampled after acquiring the tenant lock; verify cutoff boundaries in Asia/Tehran including date rollover; verify `suspended_at` and `minimum_until` satisfy DB constraints and policy; verify manual and worker paths produce identical outcomes for identical persisted facts and database time.

Status: design finding only. No implementation or migration is authorized by this section.

## Founder policy supersession — DEC-FIN-09 (2026-12-09)

For RINOVYX V0.1, the automatic-suspension proposal in this design is NOT authorized and must not be implemented or activated. The approved policy is a 24-hour due clock followed by manual finance review only; automatic store suspension and automated growth-service restriction are prohibited. Any future access restriction requires a separate Founder decision and operational authorization, valid notice, human review, appeal and restoration safeguards. No worker role, worker process, scheduler, claim loop or suspension action may be provisioned or activated under this V0.1 decision. This addendum supersedes any contrary draft language in this document. The outbox and lease schema remain dormant historical/design infrastructure and are not permission to execute suspension.
