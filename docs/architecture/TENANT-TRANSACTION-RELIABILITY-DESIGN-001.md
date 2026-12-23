# INFINYX — Tenant Transaction Reliability Design

**Document ID:** TENANT-TRANSACTION-RELIABILITY-DESIGN-001  
**Revision:** R0.7.0  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY  
**Target branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Release status:** HOLD

> **RINOVYX V1 controlling finance override — 2026-12-23:** The seller-paid commission receivable, assessment, statement, payment-submission, daily settlement, suspension, dispute and adjustment model described in the historical commission sections and route inventories below is superseded and is not part of the active product. The active model is a 7% buyer-paid platform deposit: after actual receipt is verified, the full 7% is RINOVYX revenue; the seller independently receives the remaining 93% directly from the buyer. RINOVYX does not receive or settle the seller's 93%, nor manage seller-side shipping or fulfilment terms. Platform finance is limited to buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. The old commission/dispute/adjustment/suspension routers and worker are unmounted or deleted; migration 158 revokes application execution on legacy seller-remittance functions and table privileges. Historical migration files and audit descriptions remain only to preserve upgrade history; they are not current implementation instructions. For current behavior, use `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and the canonical 2026-12-20 decision register with the 2026-12-23 founder override.


## 1. Purpose

Define a safe evolution path for the shared tenant transaction boundary in `src/persistence/tenant-transaction.ts`. The design addresses typed internal database failure classification, explicit transaction isolation, bounded whole-transaction retries, and ambiguous commit outcomes.

This is a design artifact only. It does not authorize code changes, schema or role changes, migration creation/execution, database connection, provider calls, deployment, or release.

## 2. Existing implementation facts

Source inspection at the current branch head confirms:

- `withTenantTransaction` obtains one client, issues plain `BEGIN`, sets transaction-local `app.tenant_id`, validates active membership, invokes the callback, commits or rolls back, and releases the client.
- Application query failures are caught and replaced with `TenantPersistenceError`; the original PostgreSQL error and SQLSTATE are not retained in the exposed error.
- Control-query failures are also normalized. The current helper does not expose an isolation-level option or a retry policy.
- The helper's callback is arbitrary application code. A retry would invoke that callback more than once unless its contract explicitly forbids external side effects.
- A failure while awaiting `COMMIT` is not equivalent to a known rollback. The server may have committed even if the client did not receive confirmation.

These observations come from source inspection, not a live PostgreSQL integration run.

## 3. Design principles

1. Preserve the public, sanitized persistence error boundary. Raw SQL, constraint names, database messages, and connection details must not leak to API responses.
2. Retain only a minimal, allowlisted internal failure classification needed for safe control flow.
3. Never infer retryability from message text.
4. Retry only a complete transaction, on a fresh transaction attempt, after a definitive server response that the transaction was aborted for an allowlisted transient reason.
5. Never automatically retry an ambiguous commit outcome.
6. A retryable callback must be database-only and replay-safe. Provider calls, email, queue publication, filesystem writes, and other external side effects must remain outside the retried callback or use a separately designed transactional outbox.
7. Keep tenant binding, membership validation, RLS context setup, rollback, and connection lifecycle inside the shared boundary.
8. Do not let callers provide arbitrary SQL fragments or arbitrary isolation strings.

## 4. Internal failure classification

The shared persistence layer may introduce a non-exported or narrowly exported internal error type carrying a small classification, for example:

- `serialization_failure` — SQLSTATE `40001`
- `deadlock_detected` — SQLSTATE `40P01`
- `connection_failure` — recognized connection/protocol failure; not automatically retryable by default
- `constraint_violation` — non-retryable by default; expected unique conflicts must be handled explicitly by the repository operation
- `unknown_database_failure` — fail closed

The raw driver error may be inspected only inside the persistence boundary. The resulting error should expose no SQL text, parameter values, schema names, constraint names, or raw driver message. Existing callers that only need a generic `TenantPersistenceError` should continue to receive a sanitized compatibility surface.

The allowlist must be explicit and tested. Do not classify every class-23 error, every class-08 error, or every `TenantPersistenceError` as retryable.

## 5. Isolation configuration

The current plain `BEGIN` uses the database/session default; the helper does not establish a documented isolation contract.

For the refund reservation flow, the existing design assumes READ COMMITTED semantics: after acquiring the original payment row lock, the reservation aggregate is read in a subsequent statement so it observes rows committed by a transaction that was ahead in the lock queue.

Proposed direction, subject to security and compatibility review:

- Add a closed TypeScript union of supported isolation levels, not a free-form string.
- Keep the default explicit and documented for existing call sites; do not silently change existing behavior without an impact review.
- Permit the refund path to request READ COMMITTED only after confirming that this matches the database's intended default and RLS/application-role behavior.
- Apply the selected isolation level as part of transaction startup using a fixed, validated SQL form before tenant-scoped application queries.
- Reject unsupported values before acquiring a connection.

No isolation change is approved by this document.

## 6. Retry ownership and semantics

If retries are approved, the shared transaction runner should own them so each attempt gets a fresh connection and repeats the entire sequence:

1. Acquire a client.
2. Begin a new transaction with the approved isolation level.
3. Establish tenant-local RLS context.
4. Revalidate membership.
5. Run the complete database-only callback.
6. Commit.
7. Release the client.

Initial candidate allowlist: `40001` and `40P01` only, and only when the failure is known to have occurred before a successful commit. A small finite attempt limit and bounded backoff with jitter may be considered; exact values require load and latency review. Exhaustion must return a sanitized retry-exhausted failure.

Do not retry:
- validation, authentication, or authorization failures;
- CAS/version conflicts or domain rejections;
- arbitrary unique/check/foreign-key violations;
- unclassified persistence errors;
- connection loss or timeout during COMMIT where commit status is unknown.

The callback contract must state that it can run more than once when retry mode is enabled. Any application callback that cannot meet this requirement must use the no-retry transaction mode.

## 7. Commit outcome and connection disposal

The transaction runner must distinguish:

- **Known commit success:** return the callback result.
- **Known transaction abort before commit:** rollback if appropriate; retry only if the exact internal classification is allowlisted and retry budget remains.
- **Commit outcome unknown:** do not retry. Mark the client for destruction, return a sanitized outcome-unknown error, and require the caller to resolve the business operation using a stable idempotency identity or a fresh read.
- **Rollback failure / broken protocol state:** destroy the client rather than returning it to the pool.

A failed COMMIT response must not be treated as proof that the transaction rolled back. A subsequent read/reconciliation must use a new connection and the domain's idempotency key.

## 8. Tenant and authorization invariants

Every attempt must independently:
- validate the authenticated principal;
- validate the tenant identifier;
- begin a fresh transaction;
- set transaction-local `app.tenant_id`;
- validate active membership and capture its current generation/version;
- create a new transaction facade and context binding;
- invalidate the facade/context after completion;
- rollback on failure and release or destroy the client safely.

No retry may reuse a previous transaction object, tenant context, client, or membership result.

## 9. API shape for later implementation review

Illustrative shape only; not an approved API:

```ts
type TenantIsolationLevel =
  | "read committed"
  | "repeatable read"
  | "serializable";

interface TenantTransactionOptions {
  readonly isolationLevel?: TenantIsolationLevel;
  readonly retry?: {
    readonly maxAttempts: number;
    readonly retryOn: readonly ("serialization_failure" | "deadlock_detected")[];
  };
}
```

The eventual API should prefer named, policy-controlled presets over caller-supplied retry codes or unbounded numeric settings. The shared helper should validate options before opening a connection. The exact public signature remains open.

## 10. Required tests before implementation acceptance

Unit/fake-client tests:
- SQLSTATE allowlist maps only recognized codes to internal classifications.
- Raw database messages and SQL are not exposed through sanitized errors.
- Retry creates a new client and reruns BEGIN, tenant binding, membership validation, callback, and commit.
- Each attempt gets a distinct transaction facade/context; old facades fail after attempt completion.
- Retry budget is bounded.
- Authentication, membership denial, CAS conflict, and arbitrary constraint errors are not retried.
- Callback invocation count proves the documented at-least-once callback behavior under retries.
- Commit failure with unknown outcome is never retried and destroys the client.
- Rollback failure destroys the client.
- Failed BEGIN or broken connection is not returned to the pool.

PostgreSQL integration tests using disposable PostgreSQL and the actual non-owner application role:
- deterministic serialization failure and deadlock classification;
- isolation-level behavior for payment-row locking and subsequent aggregate reads;
- tenant RLS context is re-established on every retry;
- membership revocation/version behavior across attempts;
- commit-ambiguity recovery through domain idempotency, without replaying provider I/O;
- rollback and connection disposal behavior.

Fake query clients are not evidence of PostgreSQL isolation, RLS, locking, or commit semantics.

## 11. Compatibility and rollout

Before any implementation:
1. Inventory all callers of `withTenantTransaction` and `withInvitationTenantTransaction`.
2. Determine whether any callback currently performs external side effects or assumes exactly-once invocation.
3. Preserve existing call-site behavior by default; enable retry only for explicitly opted-in database-only workflows.
4. Review whether invitation transactions need the same isolation/error behavior or should remain on a separate policy.
5. Review observability requirements without logging sensitive SQL, parameters, or tenant data.
6. Run the full existing test suite and the new focused unit/integration tests.
7. Perform an independent review of pool disposal, transaction state, and error normalization.

## 12. Open decisions

- Exact allowlisted SQLSTATE set and driver error extraction strategy.
- Whether a typed internal error can be introduced without breaking callers.
- Default isolation level and whether any existing caller relies on session configuration.
- Whether retry policy belongs in a shared runner or a narrower specialized transaction wrapper.
- Retry attempt count/backoff limits.
- Treatment of ambiguous COMMIT failures and the exact domain reconciliation interface.
- Whether invitation transaction handling should share the same policy.
- Test database provisioning and CI integration strategy.

## 13. Explicit non-authorization

This document does not authorize:
- editing `src/persistence/tenant-transaction.ts` or any caller;
- changing transaction isolation, database roles, ownership, grants, RLS, or SECURITY DEFINER/INVOKER;
- creating or executing migrations, schema objects, indexes, or constraints;
- provisioning or connecting a persistent database;
- implementing the subscription refund PostgreSQL adapter;
- connecting providers or performing refunds, payouts, collections, or other financial operations;
- activating workers/schedulers, endpoints, deployments, releases, or customer onboarding.

All implementation and operational actions remain HOLD pending explicit Founder approval.

## 14. Consumer compatibility audit — source review

The following direct consumers were inspected at the reviewed branch head:

- `src/security/authorized-tenant-operation.ts`
- `src/persistence/tenant-membership.ts`
- `src/security/tenant-authorization.ts`
- `src/subscriptions/postgres-subscription-unit-of-work.ts`
- `src/subscriptions/postgres-subscription-payment-unit-of-work.ts`
- `src/persistence/postgres-pool-adapter.ts`
- `src/security/security-audit.ts`

### 14.1 Generic callback is not globally replay-safe

`withTenantTransaction` accepts an arbitrary async callback. The authorized-operation wrapper passes its own `input.execute` callback through this boundary. The subscription unit-of-work adapters likewise accept arbitrary `work` callbacks and execute them inside the transaction.

The current type contracts do not constrain callbacks to database-only work, and TypeScript cannot prove absence of external effects. Therefore, enabling retries globally or changing the default behavior would be unsafe and potentially breaking.

**Required constraint:** retain no-retry behavior as the default. Any future retry-capable entry point must be opt-in and limited to a reviewed callback contract whose implementation performs only transaction-bound database operations and deterministic in-memory computation. Do not infer safety merely because a callback is passed a `TenantTransaction`.

### 14.2 Security audit sink requires explicit transactional semantics

`SecurityAuditSink.append(event, transaction?)` accepts an optional transaction. `runAuthorizedTenantOperation` calls audit logic from within its tenant transaction and may call the sink with that transaction; membership-bootstrap denial invokes the sink after the tenant transaction has been rolled back and the client released.

The interface alone does not prove that every sink implementation is transaction-bound or replay-safe. Before any retry is enabled for this wrapper, each concrete sink implementation must be inspected and classified. A sink that writes to a separate store or performs an external side effect must not be called from a retryable callback unless a separately approved idempotent outbox design guarantees correctness.

### 14.3 Subscription adapters are structurally transaction-bound but callback safety is caller-dependent

Both PostgreSQL subscription unit-of-work adapters create the domain transaction facade from the authenticated tenant transaction and invoke the supplied `work` callback before the shared transaction commits. Their adapter methods issue tenant-scoped SQL and append audit rows through the same transaction facade.

This is compatible with a future database-only retry mode only when the application callback is itself free of provider I/O, external audit sinks, queue publication, and other non-transactional effects. The refund service and command service inspected here use the supplied unit of work for domain reads/writes and do not call a payment provider; this source-level observation does not certify every future caller.

### 14.4 Invitation transaction

The invitation transaction helper has a separate callback signature and does not expose the ordinary tenant membership context. It must remain outside any new retry behavior until its call sites and token-consumption semantics are independently reviewed. Do not couple its behavior to a general tenant transaction retry change.

### 14.5 Pool adapter and client disposal

`src/persistence/postgres-pool-adapter.ts` maps the helper's destroy flag to the node-postgres `client.release(error)` disposal path. A future ambiguous-COMMIT or rollback-failure path should continue to destroy the client rather than return it to the pool. Integration tests must verify this behavior against the actual pool implementation.

### 14.6 Compatibility decision

The consumer audit rejects a transparent, global retry retrofit. The safe future direction is a separate, explicit retry policy/entry point for narrowly reviewed database-only workflows, with the existing no-retry helper behavior preserved for all other callers. No code changes are authorized by this finding.

This section records source-level compatibility findings only; it is not proof of runtime sink behavior, PostgreSQL behavior, or test execution.

## 15. Existing test and implementation gap — COMMIT failure

### 15.1 Evidence reviewed

- `test/security/tenant-transaction.test.ts` covers normal commit ordering, callback failure and rollback, query-error sanitization, swallowed query failures, rollback failure client disposal, tenant-context setup failure, and invitation token lookup/denial.
- The test file does not currently exercise a failure returned by `COMMIT` for either transaction helper.
- `src/persistence/tenant-transaction.ts` uses a shared `controlQuery` helper. It marks a transaction failed when `COMMIT` fails, but only marks the client for destruction when `BEGIN` fails. The catch path then attempts `ROLLBACK`; if that rollback succeeds, the client can be released without the destroy flag.
- The invitation helper follows the same essential pattern: a failed `COMMIT` triggers a rollback attempt, but does not itself mark the client for destruction.
- `src/persistence/postgres-pool-adapter.ts` supports destruction through `client.release(error)` when the helper passes the destroy flag.

### 15.2 Risk

A failed COMMIT response can represent an unknown outcome: the database may have committed even though the client did not receive confirmation. Treating this as an ordinary pre-commit failure, attempting rollback, and returning the connection to the pool does not establish whether the transaction committed and may return a connection with uncertain protocol/transaction state.

This is distinct from a definitive SQLSTATE indicating that PostgreSQL aborted the transaction before commit. The current helper also sanitizes database errors and does not preserve SQLSTATE, so callers cannot safely infer the outcome from the public error.

### 15.3 Required behavior for a future implementation

1. Distinguish the COMMIT control statement from BEGIN and ordinary query failures.
2. On any COMMIT failure whose outcome is not authoritatively known, mark the client for destruction unconditionally; do not return it to the pool as healthy.
3. Surface a sanitized, distinct unknown-commit-outcome result so callers know not to retry the operation blindly.
4. Do not automatically retry the transaction or replay its callback after an ambiguous COMMIT.
5. Reconcile through a fresh tenant-scoped read using the operation's idempotency key or another domain-level durable identity.
6. Add tests for COMMIT failure with successful rollback attempt, COMMIT failure with rollback failure, and both ordinary and invitation transaction helpers. Assert that the client is destroyed in every ambiguous-COMMIT case and that callback execution is never repeated.
7. Add PostgreSQL integration coverage for a dropped/failed client response around COMMIT where feasible; fake-client tests alone cannot prove server commit outcome semantics.

### 15.4 Scope and authorization

This is a source-level finding and a required remediation specification only. No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. Implementation remains unauthorized pending explicit Founder approval.

## 16. Control-statement failure taxonomy

This section defines the required observable contract for a future helper revision. It does not prescribe a code patch or authorize implementation.

| Phase | What is known | Required client handling | Public result / retry rule |
|---|---|---|---|
| Pool connect | No transaction callback has started; a client may not have been acquired | If acquisition fails, no release is possible unless the pool returned a client | Sanitized persistence-unavailable result; no callback retry by default |
| `BEGIN` failure | Transaction start was not confirmed; protocol/connection state may be uncertain | Destroy the acquired client | Sanitized begin failure; callback must not run; no automatic retry by default |
| Tenant context setup failure | `BEGIN` succeeded, tenant context did not | Attempt rollback; destroy client if rollback fails | Sanitized persistence failure; callback must not run |
| Membership lookup failure | Transaction and tenant context exist, authorization decision is not established | Roll back; destroy client if rollback fails | Sanitized persistence failure; never reinterpret as authorization denial |
| Membership denied | Authorization was definitively not granted | Roll back; release healthy client only if rollback succeeds; run any global denial audit only after release | Authorization denial; no retry |
| Work callback/domain failure | Callback started; callback may have performed arbitrary effects | Invalidate transaction facade, attempt rollback, destroy client if rollback fails | Preserve safe domain error or sanitized DB failure; never replay callback automatically |
| Transaction-bound query failure | Database operation failed; SQLSTATE may be useful internally | Mark transaction failed; rollback; destroy client if rollback fails | Sanitized persistence error; do not let callback swallowing the query error turn transaction into success |
| `COMMIT` success | Server confirmed commit | Release healthy client | Return callback result |
| `COMMIT` failure with authoritative PostgreSQL error response | Server returned a protocol-level error; SQLSTATE may establish a definitive abort for a specifically reviewed code | Destroy client regardless; do not issue a second transaction on it | Return a typed sanitized commit failure with internal classification; any retry must be separately authorized and only for an allowlisted definitive-abort class and replay-safe callback |
| `COMMIT` failure without authoritative server response (network loss, timeout, protocol failure) | Commit outcome is unknown | Destroy client unconditionally; do not treat rollback attempt as proof that commit did not occur | Distinct unknown-commit-outcome result; no retry; reconcile with durable idempotency identity |
| `ROLLBACK` failure | Transaction cleanup is not confirmed | Destroy client unconditionally | Preserve primary failure classification while recording cleanup failure internally; never return client as healthy |

### 16.1 Error information boundary

The current `TenantPersistenceError` intentionally hides raw database details. A future implementation may retain a narrow internal classification (for example, SQLSTATE, phase, and transport-vs-server-response) for retry policy and observability, but must not expose raw SQL, parameter values, provider payloads, connection strings, or driver messages through public errors or logs.

Do not infer SQLSTATE from message text. Read a driver-provided code only when it is structurally present and validate it against the expected SQLSTATE format. Keep the original driver error private to the persistence boundary. The public error should expose only a stable code/name and safe correlation reference, if available.

### 16.2 COMMIT and ROLLBACK ordering

After a COMMIT request fails, client destruction is unconditional. A best-effort ROLLBACK may be considered only as protocol cleanup if the connection is still usable, but it cannot change an unknown outcome into a known abort and must never cause the client to be returned as healthy. For transport/protocol failures, do not send further commands; destroy immediately.

A ROLLBACK failure always destroys the client. If the operation already has a primary error, cleanup failure must not replace that primary public error; retain both classifications internally without leaking driver details.

### 16.3 Retry eligibility is not implied by SQLSTATE alone

The existing design's candidate retry codes remain `40001` (serialization failure) and `40P01` (deadlock detected), but these are only candidates for a separately approved retry runner. A retry decision requires all of the following: authoritative server error response, failure known to have aborted the transaction, error code explicitly allowlisted for that phase, bounded attempts, a fresh connection, tenant and membership revalidation, and a callback contract independently reviewed as database-only and replay-safe. No retries for connection acquisition, BEGIN ambiguity, authorization/domain failures, arbitrary constraints, unknown COMMIT outcomes, or cleanup failures.

### 16.4 Required test matrix

Extend the existing fake-client tests for both ordinary and invitation helpers to assert: BEGIN failure destroys and does not invoke work; context setup and membership lookup failures roll back; membership denial callback runs only after release; callback/query failures roll back; swallowed query failure still fails; rollback failure destroys while preserving the primary error; COMMIT failure destroys even when a subsequent fake rollback succeeds; COMMIT failure plus rollback failure destroys; COMMIT callback is invoked exactly once; and invitation helper has equivalent COMMIT/ROLLBACK assertions.

Add focused tests for safe SQLSTATE extraction and sanitization, distinguishing a server error response from a transport error without relying on message text. Fake clients cannot establish PostgreSQL's actual commit outcome or pool protocol behavior; retain the separate disposable-PostgreSQL integration requirements.

### 16.5 Scope

This taxonomy is a draft design contract only. No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. Implementation remains subject to explicit Founder authorization.

## 17. PostgreSQL integration-test plan

### 17.1 Test boundary and isolation

Add a dedicated opt-in Vitest integration suite for the tenant transaction helpers, backed by a disposable PostgreSQL database or isolated schema/database created for the test run. The suite must not run against shared development, staging, or production data. It must use the real `pg` Pool adapter and actual database roles/RLS policies; fake-client tests remain unit tests only.

The repository currently exposes `test:postgres`, but its configured file list does not include a tenant-transaction helper integration suite. The existing PostgreSQL RLS integration suite is a useful fixture/reference, not evidence that the helper's COMMIT-failure behavior has been tested. Any new test command must be opt-in and require an explicitly supplied disposable database connection; no migration is to be run against an existing environment as part of this design work.

### 17.2 Deterministic database scenarios

1. **Tenant isolation:** two tenants and two principals; verify context is transaction-local, membership is checked inside the transaction, cross-tenant rows remain inaccessible, and pooled connection reuse does not leak `app.tenant_id`.
2. **Membership serialization:** concurrently revoke/suspend membership and start a tenant operation; verify the `FOR SHARE` lock gives the documented linearization behavior.
3. **Definitive transaction abort:** induce a constraint violation inside the transaction and verify rollback, no partial writes, and no callback replay.
4. **Deadlock:** use two real sessions with deliberately reversed row-lock order; assert one transaction receives SQLSTATE `40P01`, then verify the helper does not retry today. This test is characterization, not authorization to add retries.
5. **Serialization failure:** under an explicitly selected SERIALIZABLE transaction in a test-only harness, create a reproducible write-skew conflict; assert SQLSTATE `40001` and current no-retry behavior. Do not silently change the production helper's isolation level.
6. **Rollback failure/connection loss:** terminate the backend or sever the client while a transaction is open; verify the client is not reused and the pool replaces it.
7. **Invitation flow:** verify token-hash lookup, tenant context binding, one-time acceptance semantics, and rollback on denial/failure using the real invitation tables/functions.
8. **Audit atomicity:** tenant-scoped audit insert and domain write either commit together or roll back together; global denial audit occurs only after the tenant transaction releases its client.

### 17.3 Ambiguous COMMIT fault injection

A normal SQL error raised before COMMIT is not a substitute for a lost COMMIT acknowledgement. Use a controllable TCP proxy/fault-injection harness between the application and disposable PostgreSQL instance. It must support two independently asserted cases:

- **Commit applied, acknowledgement dropped:** allow the COMMIT request to reach PostgreSQL, allow PostgreSQL to commit, then drop the server response before the client receives it. Reconcile from a fresh connection using a stable idempotency/domain key; assert the write exists exactly once, the application reports unknown outcome, the failed client is discarded, and no callback replay occurs.
- **Commit not applied, connection dropped before request reaches server:** drop the connection before PostgreSQL receives COMMIT. Assert the application still reports unknown outcome (the client cannot prove non-application from its own transport failure), the connection is discarded, and reconciliation finds no committed row.

The test harness must record which fault point was activated and independently inspect durable state from a separate connection. It must not infer commit outcome from the application's thrown error. If the selected proxy cannot prove packet direction/order, the test is not valid evidence and must be marked inconclusive.

### 17.4 Pool disposal assertions

After each ambiguous/failed-connection scenario, acquire a new client and prove it is a different backend session (for example, compare `pg_backend_pid()`). Verify the discarded backend is not returned to the idle pool. Assert pool counters and client lifecycle where the pg version exposes reliable metrics; do not make the test depend solely on an internal counter without a behavioral backend-session assertion.

### 17.5 Acceptance criteria

The integration suite is accepted only when it demonstrates: no cross-tenant context leakage; membership lock behavior; no implicit retry; explicit distinction between known abort and unknown commit outcome; client disposal after uncertain protocol state; exactly-once reconciliation using a stable idempotency identity; and atomic audit/domain writes. CI status and test results must be tied to the exact commit SHA and test database configuration. This plan itself is not proof that any scenario has been executed.

## 18. Additional COMMIT ambiguity finding — global PostgreSQL security audit sink

Source inspection of `src/security/postgres-security-audit-sink.ts` found a second instance of the same commit ambiguity class outside `withTenantTransaction`. For global events (`event.tenantId === null`), the sink owns a separate BEGIN / tenant-context-clear / INSERT / COMMIT transaction. If COMMIT throws while `transactionOpen` remains true, the catch block attempts ROLLBACK; `destroyClient` is set only when that rollback throws. If rollback returns successfully after a lost COMMIT acknowledgement, the sink may release the client as healthy even though the event may already have committed.

This is not repaired by the tenant helper because the global audit path uses the raw `pg` pool directly. It also has a reconciliation gap: `recordSecurityAuditEvent` creates a fresh random event ID for each call, and the sink's public `append` interface does not expose a stable caller-supplied idempotency identity or a read-after-unknown-commit operation. A caller that retries the audit operation can therefore create a second event rather than confirm the first one.

Required design response: classify this sink's COMMIT transport ambiguity separately; unconditionally discard the client after a COMMIT error; define stable audit event identity at the caller boundary for retry/reconciliation; and add fault-injection tests for applied-but-unacknowledged and not-applied COMMIT cases. Do not retrofit generic retries into the sink. Review all raw BEGIN/COMMIT-owning adapters for the same pattern before declaring the transaction reliability work complete.

### 18.1 Global audit sink unit-test gap

The source-level review also shows that the existing PostgreSQL audit sink unit test must be checked for COMMIT-failure coverage. A passing fake-client test cannot prove PostgreSQL commit ambiguity; it can only assert the sink's local release/disposal decision. The required assertions are: COMMIT failure always discards the client even if ROLLBACK appears to succeed; ROLLBACK failure also discards; the original safe error classification is preserved; and no automatic second append occurs.

### 18.2 Scope

Sections 17–18 are draft design and audit findings only. No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. The findings do not authorize implementation or database operations.

## 19. Confirmed unit-test inventory — global audit COMMIT

The current `test/security/postgres-security-audit-sink.test.ts` covers tenant-scoped audit insertion, rejection without a trusted tenant transaction, tenant/actor context mismatch, successful global-event insertion, sanitized global INSERT failure with rollback, and client disposal when rollback fails.

It does **not** cover a global audit `COMMIT` failure. In particular, there is no assertion that the client is discarded when COMMIT throws but a subsequent ROLLBACK succeeds. The existing fake pool also does not model “server committed, acknowledgement lost”; that remains a separate proxy-backed PostgreSQL integration scenario described in section 17.3.

This confirms the section 18 finding as a test gap, not merely a theoretical recommendation. No test was executed or modified during this review.

## 20. Expanded raw transaction-owner inventory

A source-tree scan at the reviewed PR head found three additional direct transaction owners beyond the tenant helper and global PostgreSQL security audit sink:

| Component | Backend / scope | Source-level behavior | Review disposition |
|---|---|---|---|
| `listActiveUserWorkspaces` in `src/persistence/workspace-directory.ts` | PostgreSQL, read-only workspace directory | Owns `BEGIN READ ONLY`, sets user context, queries active memberships, then COMMIT; catch attempts ROLLBACK. A failed COMMIT is not separately classified and a successful best-effort rollback leaves `destroyClient` false. | Confirmed additional ambiguous-COMMIT client-reuse gap. |
| `PostgresSecurityAuditSink.append` global-event path | PostgreSQL, global security audit | Owns BEGIN / empty tenant context / INSERT / COMMIT; catch attempts ROLLBACK and destroys only if rollback fails. | Confirmed gap already documented in sections 18–19. |
| `SQLiteAuditPersistence.append` | Local SQLite audit store | Uses stable event ID, marks commit start, attempts read-back reconciliation after a COMMIT-stage exception, returns already-committed for matching durable event, and returns AUDIT_COMMIT_UNKNOWN when reconciliation cannot establish the outcome. | Positive design example; not a PostgreSQL Pool client-disposal issue. |

The subscription PostgreSQL unit-of-work adapters and refund repositories inspected in this pass delegate transaction ownership to `withTenantTransaction` or perform queries through an injected transaction/repository abstraction; no additional direct BEGIN/COMMIT owner was found in those inspected files. This is a bounded source scan, not a proof that no other transaction owner exists anywhere in the repository. Future scans must include all source and test directories and raw SQL assembled indirectly.

### 20.1 Workspace directory test gap

`test/persistence/workspace-directory.test.ts` covers the successful read-only transaction, invalid principal rejection, query failure rollback, and rollback-failure client destruction. It does not cover COMMIT failure. Its fake client should eventually assert that a COMMIT error causes client destruction even if a follow-up ROLLBACK reports success, and that the operation is not replayed. This is a unit-test requirement only; no test was changed or executed.

### 20.2 SQLite audit reconciliation — existing positive evidence

Unlike the PostgreSQL sink, SQLite audit persistence already has a dedicated `test/core/sqlite-audit-commit-reconciliation.test.ts`. Its injected fault runs after SQLite has executed COMMIT and then throws to simulate a lost acknowledgement; the test asserts the same stable event ID is read back and returned as `already_committed`. The implementation also reports `AUDIT_COMMIT_UNKNOWN` if reconciliation cannot establish a matching row. This is useful evidence for stable-identity reconciliation design, but it is a deterministic SQLite adapter test, not proof of PostgreSQL network-failure behavior or process/power-loss durability.

### 20.3 Revised transaction-owner closure criteria

Before this workstream can be considered source-audit complete, inspect every direct transaction owner, including read-only transactions, for all of: COMMIT failure classification; unconditional disposal where connection protocol state is uncertain; stable idempotency identity and reconciliation where the operation can be retried; no automatic callback replay; and tests for COMMIT failure followed by apparently successful ROLLBACK. At minimum, current known PostgreSQL gaps include the tenant and invitation helpers, the global security audit sink, and workspace directory listing.

This section is source-review evidence only. No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed.

## 21. Expanded transaction-owner findings — session creation and tenant onboarding

The follow-up source scan found two further PostgreSQL transaction owners and clarified a BEGIN-failure gap in one previously reviewed owner.

| Component | BEGIN failure | COMMIT failure + apparently successful ROLLBACK | Existing focused test coverage |
|---|---|---|---|
| `PostgresWebSessionStore.create` in `src/web/session-store.ts` | `transactionStarted` remains false, so `releaseError` remains undefined and the acquired client is released without disposal. | `transactionStarted` remains true; rollback success leaves `releaseError` undefined, so the client may return to the pool despite unknown commit outcome. | `test/security/session-store.test.ts` covers rollback failure disposal, but not BEGIN or COMMIT failure disposal. |
| `createTenantRouter` POST `/tenant` in `src/api/tenant-router.ts` | Catch enters the `transactionOpen === false` branch and sets `destroyClient` true. | `transactionOpen` remains true; if rollback succeeds, `destroyClient` remains false. | `test/api/tenant-router.test.ts` covers the successful path and transaction query order; no BEGIN/COMMIT failure disposal test was found in the inspected file. |
| `PostgresSecurityAuditSink.append` global path | If BEGIN fails, `transactionOpen` remains false and catch does not set `destroyClient`; the acquired client is released without disposal. | If COMMIT fails and rollback succeeds, `destroyClient` remains false. | Existing test covers rollback failure, not BEGIN or COMMIT failure disposal. |
| `listActiveUserWorkspaces` | BEGIN failure explicitly sets `destroyClient` true. | COMMIT failure followed by successful rollback leaves `destroyClient` false. | Existing test covers rollback failure, not BEGIN or COMMIT failure disposal. |

### 21.1 Session creation risk boundary

Session creation inserts a durable session row and stores encrypted provider token material within the transaction. An unknown COMMIT result must not be treated as a definite failure followed by blind re-execution: doing so can create duplicate logical sessions or return an error while a usable session has already been persisted. A future recovery design must define stable session identity/idempotency semantics and a safe read-after-unknown-commit path. The session identifier is hashed for storage, so reconciliation must use the same derived hash without logging or exposing the raw session secret.

### 21.2 Tenant onboarding risk boundary

Tenant onboarding writes the tenant, initial owner membership, and privileged security audit event in one transaction. The response is sent only after COMMIT returns, which is correct for the success path. When COMMIT outcome is unknown, returning 503 does not prove that onboarding failed. A client retry may create a second tenant because the route currently generates a new tenant UUID per request. A future design needs a stable onboarding idempotency identity and tenant-scoped reconciliation before retry; do not assume tenant name or user ID alone is a unique request identity.

### 21.3 SQLite memory store

`SQLiteVersionedMemoryStore.#transaction` uses synchronous SQLite BEGIN IMMEDIATE / work / COMMIT and attempts ROLLBACK on any exception. It has no explicit commit-stage classification or durable read-back reconciliation comparable to `SQLiteAuditPersistence`. Unlike PostgreSQL pooled clients, there is no client-release-to-pool issue here, but a commit-stage exception can still leave the caller uncertain whether the write became durable. This needs a separate local-SQLite failure model and fault-injection review; do not automatically reuse PostgreSQL network semantics or assume the SQLite audit adapter's reconciliation contract applies to memory-store operations.

### 21.4 Current source-audit list

The confirmed PostgreSQL transaction owners with commit or begin cleanup concerns now include: tenant transaction helper (including invitation helper), global security audit sink, workspace directory, web session creation, and tenant onboarding. Subscription unit-of-work adapters delegate to the tenant helper. SQLite audit persistence has stable event-ID reconciliation tests. SQLite memory persistence has a separate unresolved commit-stage classification/reconciliation question. This is a source-level inventory at the reviewed PR head, not a claim that every possible indirect transaction owner in the repository has been exhaustively ruled out.

No code, tests, SQL, migrations, roles, grants, RLS, providers, or runtime behavior were changed. This audit does not authorize implementation.

## 22. Platform finance transaction owner — additional source-scan finding

A broader source scan at the reviewed PR head found another direct PostgreSQL transaction owner: `withPlatformTransaction` in `src/api/platform-finance-router.ts`. Multiple platform-finance routes use this shared wrapper for privileged finance reads and mutations.

### 22.1 Failure handling

The wrapper acquires a pooled client, issues `BEGIN`, clears tenant context, sets the authenticated user context, authorizes the platform permission, and invokes a route-specific database operation. It then commits before returning the result or sending the success response.

Two connection-lifecycle gaps are visible in the inspected implementation:

- **BEGIN failure:** the local `open` flag remains false. The catch block does not mark the client for destruction, and `finally` calls `client.release(undefined)`. The acquired client can therefore return to the pool after a failed BEGIN.
- **COMMIT failure:** the `open` flag remains true when COMMIT throws. The catch block attempts ROLLBACK; if that command appears to succeed, it sets `open = false`. The final release then does not destroy the client, even though the COMMIT outcome may be unknown.

The same COMMIT ambiguity applies to the authorization-denial branch: it records the denial event and commits it before returning the concealed 404 response. A failed COMMIT followed by a successful-looking ROLLBACK still does not prove that the denial event was not committed.

### 22.2 Existing test coverage

The inspected `test/api/platform-finance-router.test.ts` covers unauthenticated access, rejection before connection acquisition, malformed identifiers, and the fresh-MFA step-up path. The MFA test verifies an explicit ROLLBACK on the denied step-up path. No focused assertion was found for BEGIN failure disposal, COMMIT failure disposal, or COMMIT failure followed by a successful-looking ROLLBACK.

This is a source/test inspection result only. No test was executed or modified.

### 22.3 Required design response

1. Treat BEGIN failure as a connection-disposal condition unless the driver contract proves the connection remains safe for reuse.
2. Treat every uncertain COMMIT failure as an unconditional client-disposal condition; a subsequent ROLLBACK must not clear that condition.
3. Preserve the sanitized API error boundary and distinguish known abort from unknown commit outcome internally.
4. For finance mutations, require stable domain idempotency/reconciliation identities before any caller can safely retry after an unknown outcome. Do not infer that a 503 means the financial mutation did not commit.
5. Add unit tests for failed BEGIN, failed COMMIT with apparent ROLLBACK success, failed COMMIT with ROLLBACK failure, and exactly-once route callback execution.
6. Add disposable-PostgreSQL fault-injection coverage for applied-but-unacknowledged and not-applied COMMIT cases, verifying durable state from a separate connection.

### 22.4 Expanded source-scan disposition

The reviewed `src/` TypeScript/JavaScript files were inspected in bounded batches for direct transaction-control statements and transaction-owner call patterns. In addition to the owners already listed in section 21, this pass identified `withPlatformTransaction`. The following reviewed paths either delegate transaction ownership or did not expose another direct BEGIN/COMMIT owner in the inspected source: subscription unit-of-work consumers, platform authorization helpers, API route modules other than tenant onboarding and platform finance, and the inspected web/OIDC support modules.

This remains a bounded lexical/source scan, not a formal proof that dynamically assembled SQL, indirect driver wrappers, native modules, or every future code path cannot own transactions. A final closure pass must also inspect all test fixtures and any non-TypeScript database adapters.

No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. This section is DRAFT — NOT APPROVED — DESIGN ONLY and does not authorize implementation.

## 23. Stable operation identity and unknown-outcome reconciliation — cross-owner review

This section records a source-level review of the operation identities and retry/reconciliation boundaries for the direct transaction owners already identified. It does not authorize implementation or establish that a caller may retry after an unknown COMMIT.

### 23.1 Platform finance mutations

The platform-finance routes address a payment submission by its stable UUID path parameter and invoke the database functions `platform_verify_payment` and `platform_reject_payment` using that same resource identity. The API response also distinguishes already-verified/already-rejected outcomes when those are returned by the database function.

This gives the operation a stable domain resource reference, but the route inspection alone does not prove that the database functions are idempotent under every concurrent/replayed request, that their full side effects are deduplicated, or that an unknown COMMIT can be safely reconciled. The function definitions and PostgreSQL concurrency/fault-injection tests must be inspected before approving retry behavior. The reject route additionally accepts a reason; a replay with a different reason must not silently rewrite the original decision or audit evidence.

Required closure:
- inspect the exact SQL function bodies and constraints for both mutations;
- prove repeated and concurrent calls against one payment-submission UUID return one stable terminal outcome and do not duplicate ledger, statement, or audit effects;
- define how the caller retrieves the authoritative result after an unknown COMMIT without replaying the mutation blindly;
- test applied-but-unacknowledged and not-applied COMMIT outcomes against disposable PostgreSQL.

### 23.2 Tenant onboarding

The POST `/tenant` route generates a fresh `tenantId` and `correlationId` on every request. It inserts the tenant, owner membership, and security audit event atomically, but the request contract has no caller-supplied idempotency identity and the inspected test covers only the successful transaction path.

Consequently, a retry after an unknown COMMIT can create a second tenant with a new UUID. A tenant name, owner user ID, or correlation ID generated inside the handler is not a safe substitute for a stable client operation identity. The existing unique tenant ID does not deduplicate two requests because each request creates a different ID.

Required closure:
- define a bounded, authenticated onboarding idempotency key and request fingerprint;
- persist the key, resulting tenant ID, and final outcome atomically with onboarding;
- on replay, return the original tenant result only when the request fingerprint matches; reject key reuse with different input;
- reconcile by the stable key after unknown COMMIT before considering a new create operation;
- add duplicate, concurrent, key-mismatch, and lost-COMMIT-ack PostgreSQL tests.

### 23.3 Web session creation

The OIDC callback creates a new opaque random session ID before calling `PostgresWebSessionStore.create`; the database stores only its hash as the primary key. On a create error, the OIDC callback makes a best-effort local revoke using that same session ID and returns an error. This is a useful cleanup attempt, but it is not a durable reconciliation protocol: if COMMIT succeeded and its acknowledgement was lost, then revoke can itself be unavailable or fail, leaving an unannounced active session row. A later login callback generates a different random session ID and cannot discover the earlier result by operation identity.

The session ID is a stable identity within one callback attempt, but it is not a caller-replay key shared across retries. The create test inspected covers rollback-failure disposal; no focused BEGIN failure, COMMIT failure with successful-looking ROLLBACK, or read-back reconciliation test was found. The session schema's hashed session identifier primary key prevents duplicate rows for the same secret, but does not by itself reconcile an unknown callback outcome.

Required closure:
- classify BEGIN failure and uncertain COMMIT separately and unconditionally discard an uncertain pooled client;
- decide whether the callback can safely read back by the same session hash after an unknown COMMIT, without exposing/logging the raw session secret;
- make cleanup/reconciliation outcome explicit rather than relying only on best-effort revoke;
- add tests for lost COMMIT acknowledgement, failed cleanup, and assurance that no cookie is issued before durable creation is confirmed.

### 23.4 SQLite versioned memory

`SQLiteVersionedMemoryStore` uses the composite logical address `(namespace, key)` as its primary key and exposes version-based compare-and-swap through `writeIf` and `deleteIf`. Those operations protect against stale concurrent updates; legacy `write` and `delete` intentionally operate on the current version. The transaction closure performs only synchronous local SQLite reads/writes and does not invoke a provider or other external side effect.

The inspected tests cover rollback after an injected mutation failure, CAS contention, tombstones, and persistence after reopening. They do not inject a failure at the COMMIT boundary or prove whether a COMMIT-stage exception can be reconciled. The address plus expected version is useful for state inspection, but it is not a unique operation ID: an equal value may have been written by another operation, and legacy writes do not carry a caller idempotency key.

Required closure:
- document the exact Node SQLite/SQLite engine behavior when synchronous COMMIT throws, including whether the transaction remains active;
- add a commit-stage fault-injection test and read-back from a newly opened connection where feasible;
- if callers need exactly-once operation outcomes, add an operation identity/result record in the same local transaction rather than inferring completion solely from value equality;
- keep this local SQLite failure model separate from PostgreSQL pooled-connection disposal semantics.

### 23.5 Test and evidence disposition

At the reviewed PR head, the inspected tests for platform finance, tenant onboarding, web session creation, and SQLite memory cover selected success, validation, rollback, authorization, and concurrency cases. They do not close the specific BEGIN/COMMIT unknown-outcome gaps described above. No test suite was executed during this review; these are source and test-file inspection findings, not runtime verification.

The exact SQL definitions and constraints behind platform finance mutations are now reviewed in section 24. Onboarding and web-session identity/reconciliation contracts are specified in section 25. Remaining evidence gaps are runtime PostgreSQL lost-ack fault injection for those paths and the local SQLite COMMIT fault model. No transparent retries should be added outside the explicit, stable-identity reconciliation contracts while those tests remain outstanding.

No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY and does not authorize implementation.

## 24. Platform finance SQL mutation idempotency — definition-level verification

The exact function bodies in `migrations/039_platform_staff_authorization.cjs` and the relevant table constraints in migrations 030 and 031 were inspected after section 23.

### 24.1 Payment verification

`public.platform_verify_payment(actor, payment_submission_id)`:
- resolves the payment submission and its statement;
- acquires a transaction-scoped advisory lock keyed by tenant and settlement date;
- re-reads and locks both the payment submission and statement with `FOR UPDATE`;
- returns `already_verified` before writing any additional state, ledger, or audit event when the payment is already verified;
- otherwise accepts only the submitted state and the expected actor/statement/currency/remaining-balance conditions;
- changes the payment to verified, updates the statement, inserts one ledger entry, and inserts one security audit event in the caller's transaction.

The ledger uses the deterministic key `settlement-verified:<statement_id>:<payment_submission_id>`; migration 030 enforces `UNIQUE (tenant_id, idempotency_key)`. The payment submission itself has a stable UUID primary key. Migration 031 also enforces a unique `(tenant_id, idempotency_key)` for submission creation.

This supports same-resource replay semantics: after an applied-but-unacknowledged COMMIT, a retry using the same payment-submission UUID should observe `already_verified` and must not create a second ledger or audit effect. If the first transaction did not commit, the same UUID can still be processed from its persisted submitted state. The advisory and row locks serialize competing decisions for the settlement.

### 24.2 Payment rejection

`public.platform_reject_payment(actor, payment_submission_id, reason)`:
- validates the actor, permission, and reason;
- acquires the same tenant/settlement advisory lock and locks the payment row;
- returns `already_rejected` before another write or audit event when the submission is already rejected;
- only transitions a submitted payment to rejected, storing the trimmed reason and one audit event in the same transaction.

A replay with a different reason does not overwrite the original reason because the already-rejected branch returns before mutation. However, it also does not report a payload-fingerprint mismatch; the API currently reports the same already-rejected result. A future contract may return a distinct conflict when a replay changes the reason, without rewriting the original decision.

### 24.3 Conclusion and remaining boundary

The database function bodies and uniqueness constraints provide meaningful domain-level deduplication for repeated verify/reject commands when the same payment-submission UUID is reused. This closes the specific uncertainty raised in section 23.1 about whether the SQL functions had been inspected; it does not close the connection lifecycle defect in `withPlatformTransaction`.

An uncertain COMMIT must still cause unconditional pooled-client disposal. The caller may then safely reconcile by reissuing the same domain command against the same payment-submission UUID and interpreting `already_verified` / `already_rejected` as the persisted terminal outcome. A new payment-submission UUID must not be generated for a retry of the same business operation.

The SQL function inspection is static evidence. No PostgreSQL integration or fault-injection test was executed in this review. Existing route tests inspected do not prove applied-but-unacknowledged COMMIT behavior. The next verification requirement remains a disposable-PostgreSQL test that drops the COMMIT acknowledgement, retries the same payment-submission UUID, and confirms one state transition, one ledger entry, and one audit event.

No source code, tests, SQL, roles, grants, RLS, migrations, providers, or runtime behavior were changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY and does not authorize implementation.

## 25. Onboarding and web-session recovery contracts

This section converts the source findings from sections 23 and 24 into explicit design requirements. It is a design proposal only; it does not authorize endpoint, schema, migration, test, or runtime changes.

### 25.1 Tenant onboarding — durable idempotency contract

The current `POST /tenant` handler accepts only `name`, `timezone`, and `currencyCode`, generates a new tenant UUID and correlation UUID for every request, and commits tenant, owner membership, and audit event together. It has no caller-stable operation key. Therefore, a retry after an unknown COMMIT can create a second store.

Proposed request contract:
- accept an `Idempotency-Key` header for this create operation only; require a bounded, high-entropy opaque value and reject malformed or oversized values before database acquisition;
- scope uniqueness to the authenticated owner identity and operation type; never trust an owner identifier supplied by the body;
- normalize the accepted request fields first, then compute a canonical request fingerprint from the normalized name, timezone, and currency code;
- persist only a cryptographic hash of the idempotency key and the request fingerprint; do not log the raw key;
- persist the resulting tenant ID and completed response identity in the same database transaction as the tenant, owner membership, and success audit event.

Proposed transaction flow:
1. Begin a transaction and establish the authenticated actor context.
2. Acquire a transaction-scoped advisory lock derived from actor identity and key hash. A database uniqueness constraint remains the final correctness guard; the advisory lock only serializes same-key attempts.
3. Look up the existing operation record. If present and its fingerprint matches, return the previously committed tenant ID and role without creating anything. If the fingerprint differs, return a stable idempotency-key conflict and do not mutate the original result.
4. If absent, create the tenant, owner membership, success audit event, and idempotency result row atomically.
5. On a COMMIT transport/protocol/timeout error, destroy the acquired client unconditionally. Reconcile using a fresh connection and the same actor/key hash. If the record is found with the same fingerprint, return the original tenant result. If the key is still contended, wait/retry the lookup within a bounded deadline. If the result remains unprovable, return an explicit retryable/unknown outcome and require the caller to reuse the same key; never silently mint a new key or tenant ID.

The operation record should be immutable after completion. A key reused with different normalized input must never be treated as a second create request. Retention and expiry must exceed the maximum client retry/reconciliation window and be explicitly designed before implementation; no retention duration is assumed here.

### 25.2 Tenant onboarding — connection lifecycle

The current route correctly marks a failed BEGIN for disposal through its catch path, but on COMMIT failure it attempts ROLLBACK and can leave `destroyClient` false if that rollback appears successful. That is not sufficient evidence that the server did not commit.

Required behavior:
- BEGIN failure: discard the acquired client unless the driver explicitly guarantees a clean reusable state for that failure class;
- COMMIT failure: classify as definitive server abort only when structured driver/server evidence proves it; otherwise treat as unknown outcome and discard the client regardless of ROLLBACK's apparent success;
- ROLLBACK failure: discard the client and preserve the original transaction failure classification;
- no automatic creation retry with a newly generated tenant ID.

### 25.3 Web session creation — same-attempt reconciliation

The OIDC callback generates one opaque session ID, passes it to `PostgresWebSessionStore.create`, and sends the session cookie only after create resolves successfully. If create throws, the callback performs best-effort revocation using that same ID and sends no session cookie. This is fail-closed at the browser boundary, but cleanup is not a durable COMMIT reconciliation protocol.

The session table's primary key is `session_id_hash`, so the same opaque session ID already supplies a stable identity within one callback attempt. Proposed recovery:
- calculate the session hash once and use that same hash for insertion and any read-back; never log or expose the raw session ID;
- on COMMIT acknowledgement loss, dispose the transaction client and use a fresh connection to read by the same session hash;
- treat the create as successful only if the row exists and all immutable expected fields match the attempted session: user, issuer, subject, CSRF hash, encrypted token bundle, lifecycle version, security generation, and expiry bounds;
- if no row is visible or the read-back is unavailable/ambiguous, do not issue the cookie. Attempt revocation by the same hash/opaque ID as cleanup, but retain an explicit unknown result if cleanup cannot be confirmed;
- never generate a second session ID to retry the same callback operation.

The encrypted token bundle should be compared as stored bytes or by a deliberately defined integrity-safe representation; do not decrypt and log token contents for reconciliation. Read-back must also verify the session remains unrevoked and within its validity window before the callback issues the cookie.

### 25.4 Web session creation — connection lifecycle correction

In `PostgresWebSessionStore.create`, `transactionStarted` becomes true only after BEGIN succeeds. If BEGIN fails, the catch path currently releases the acquired client without a release error. If COMMIT fails and the subsequent ROLLBACK appears successful, the catch path also leaves the release error unset. Both paths need explicit lifecycle classification.

Required behavior:
- failed BEGIN after acquisition: destroy the client unless a documented driver guarantee establishes a clean state;
- any COMMIT failure without authoritative proof of abort: destroy the client immediately, irrespective of a later ROLLBACK response;
- a successful ROLLBACK after a known pre-COMMIT statement failure may permit normal release only when the connection is known healthy;
- keep session reconciliation separate from pool disposal: confirming the row from a new connection does not make the original connection reusable.

### 25.5 OIDC login transaction semantics

The login transaction store uses a one-time state hash and browser-binding hash. Its `create` is a single autocommit INSERT; an acknowledgement loss can leave an unreachable pending row because the browser-binding cookie and redirect are sent only after create resolves. This is an availability/cleanup issue, bounded by the row expiry and purge behavior, not a reason to replay or expose the original state.

Its `consume` is a single conditional UPDATE that atomically sets `consumed_at` and returns the encrypted payload. If the acknowledgement is lost after the UPDATE commits, the callback must fail closed; a second consume must not make the one-time state reusable. The user can start a fresh login. Do not add replay semantics to OIDC state consumption.

### 25.6 Verification requirements and evidence status

Required tests before implementation approval:
- onboarding: same key/same payload returns one tenant; same key/different payload conflicts; concurrent same-key requests create one tenant; lost COMMIT acknowledgement reconciles to the original tenant; a proven rollback allows the same key to create exactly one tenant;
- onboarding pool lifecycle: BEGIN failure disposal; COMMIT failure disposal even when ROLLBACK appears successful; rollback failure disposal;
- sessions: BEGIN failure disposal; COMMIT failure disposal even when ROLLBACK appears successful; applied-but-unacknowledged COMMIT read-back confirms the same session; nonmatching or unavailable read-back never issues a cookie; failed cleanup leaves no cookie and reports an unknown/failed outcome;
- PostgreSQL fault injection: independently verify durable state from a new connection for both commit-applied/ack-dropped and commit-not-applied cases;
- OIDC state: consume acknowledgement loss never permits a second consume or callback replay.

Current inspected tests include the tenant onboarding happy path and session rollback-failure disposal. They do not cover the specific onboarding idempotency, BEGIN failure, COMMIT acknowledgement-loss, or session read-back cases above. No tests were executed during this review.

No source code, tests, SQL, schema, roles, grants, RLS, migrations, providers, or runtime behavior were changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY and does not authorize implementation.

## 26. SQLite Versioned Memory — COMMIT ambiguity and recovery design

This section records a source-level review of `SQLiteVersionedMemoryStore`, its contract, guarded wrapper, and tests. This adapter is a synchronous, file-backed, single-process SQLite store using `DatabaseSync`, DELETE journaling, FULL synchronous mode, and EXCLUSIVE locking. It is not a PostgreSQL pooled connection and must not inherit PostgreSQL-specific disposal assumptions.

### 26.1 Current transaction behavior

The private transaction helper executes `BEGIN IMMEDIATE`, invokes the supplied synchronous closure, and executes `COMMIT`. If any operation throws, it attempts `ROLLBACK`, ignores any rollback error, and rethrows the original error.

Consequences:
- A mutation failure before COMMIT normally rolls back and leaves the prior value/version intact; the existing trigger-injection test covers this ordinary statement-failure path.
- If the COMMIT call throws after SQLite has durably committed (for example, an injected lost acknowledgement after the underlying `exec("COMMIT;")` returned), the public method rejects even though the value/version may have changed. The current catch then attempts ROLLBACK, which cannot undo an already completed transaction.
- If COMMIT fails before taking effect and ROLLBACK also fails, the helper suppresses the rollback error and returns the store to callers as if it were still usable. There is no poisoned/failed connection state and no explicit recovery boundary.
- The adapter has no operation identity/result table and no read-back reconciliation path comparable to `SQLiteAuditPersistence`.

### 26.2 What versioning does and does not guarantee

The composite `(namespace, key)` primary key, monotonic version, tombstones, and atomic compare-and-set correctly prevent stale versioned writes from overwriting a newer revision. The current tests cover CAS contention, tombstones, legacy mutation version increments, reopen persistence, and rollback after an injected statement failure.

However, a version is a concurrency revision, not an operation ID:
- After an applied-but-unacknowledged `writeIf`, retrying with the old expected version returns `conflict`; it does not prove whether this exact caller's value was committed or another operation advanced the revision.
- Repeating legacy `write` after an ambiguous COMMIT may increment the version again, even if the first write was committed.
- Repeating legacy `delete` can be a no-op after a committed delete, but it cannot return the original deletion result or identify which operation caused the tombstone.
- Equality of the current value is not proof of operation identity; another operation may have written the same value.

### 26.3 Scope and consumer review

The reviewed tree shows `SQLiteVersionedMemoryStore` as an opt-in adapter and `GuardedMemoryPort` as the policy/audit wrapper. The Core Engine injects a module-scoped guarded memory capability when configured. The reviewed source paths do not establish a production runtime consumer that depends on exactly-once mutation outcomes from this SQLite adapter. The generic memory contract itself does not carry a caller operation ID.

Accordingly, this is a real adapter-level correctness gap, but its production impact and required compatibility level remain unproven until the deployment wiring and all memory consumers are reviewed. Do not infer that SQLite Memory is currently the authoritative store for financial, subscription, commission, or tenant state.

### 26.4 Proposed recovery contract

For any operation that requires a definitive result after an ambiguous COMMIT, add an opt-in operation-aware API rather than pretending a version number is an idempotency key. The operation identity must be generated by the caller and reused for every retry of the same logical mutation.

Proposed operation record:
- `operation_id` as a caller-stable opaque identifier;
- canonical request fingerprint covering operation kind, namespace, key, expected version (if any), and canonical serialized value;
- terminal result (written/deleted/conflict/not_found) and resulting version;
- uniqueness on `operation_id`;
- operation result row written in the same SQLite transaction as the memory mutation.

Proposed behavior:
1. Begin the transaction and look up the operation ID.
2. If it exists with the same fingerprint, return the recorded result without reapplying the mutation.
3. If it exists with a different fingerprint, return an operation-ID conflict without changing memory.
4. If absent, perform the mutation and persist its result atomically with the operation record.
5. If COMMIT throws, perform a same-process read-back using the same operation ID. If the matching record is present, return the recorded result. If absent and the transaction is known rolled back, the same operation ID may be retried. If the outcome cannot be established, return a typed unknown result and require the same operation ID on retry.

The legacy `write`/`delete` and existing CAS methods must not be silently advertised as exactly-once. Either retain their current weaker contract and document ambiguous-COMMIT behavior, or add explicit operation-aware methods through a separately reviewed interface revision. Do not change all MemoryPort consumers implicitly.

### 26.5 Poisoned-connection behavior

If rollback fails, or if the SQLite connection's transaction state cannot be established after a transaction-control error:
- mark the store instance poisoned before returning control to the caller;
- reject all subsequent reads and writes through that instance;
- attempt controlled close only as a recovery action, not as proof that the transaction was rolled back;
- do not clear the in-process open-path guard or create a replacement instance until close/reopen behavior is proven safe;
- surface a sanitized typed storage-unavailable/transaction-unknown error while preserving the original failure as a cause for internal diagnostics;
- require recovery through a newly opened connection and durable-state inspection, not by continuing to use the uncertain handle.

The exact Node `DatabaseSync` and SQLite engine behavior for COMMIT failure, ROLLBACK failure, and close while a transaction remains active must be verified against the supported Node runtime before implementation. No assumption is made here that close always succeeds or that it is equivalent to a successful rollback.

### 26.6 Required tests

The existing memory tests do not inject a failure at the COMMIT boundary. Add focused tests using the established `node:sqlite` mock technique from `sqlite-audit-commit-reconciliation.test.ts`, while preserving independent file-backed read-back where possible:
- COMMIT executes successfully and then throws: operation-aware mutation reconciles to the recorded result exactly once;
- COMMIT throws before execution and ROLLBACK succeeds: durable state remains unchanged and same operation ID can be retried;
- COMMIT throws and ROLLBACK throws: instance becomes poisoned and rejects every subsequent operation;
- read-back failure: return unknown, do not blindly replay under a new operation ID;
- same operation ID/same fingerprint: return the original result without a second version increment;
- same operation ID/different fingerprint: conflict without mutation;
- concurrent/reentrant same operation ID behavior is defined and tested within the single-process execution model;
- close/reopen after each injected failure verifies durable state and confirms no stale transaction is reused.

No test was executed during this review. The source/test findings above are static inspection only; the proposed scenarios are not claimed as passing.

No source code, tests, schema, migrations, runtime wiring, or storage behavior were changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY and does not authorize implementation.

## 27. Transaction-owner closure matrix and remediation order

This matrix consolidates the source-level transaction-owner inventory recorded in sections 15–26. It is a bounded review of the identified TypeScript transaction owners and selected tests, not a proof that no indirect, dynamically constructed, native, or non-TypeScript transaction owner exists.

| Transaction owner | Current COMMIT/connection finding | Operation identity / reconciliation | Evidence status |
|---|---|---|---|
| src/persistence/tenant-transaction.ts — tenant and invitation helpers | Failed COMMIT may be followed by successful-looking ROLLBACK and normal pool release; failed BEGIN disposal behavior differs from the required conservative boundary. | Arbitrary callback; no transparent retry. Callback may not be replay-safe. Invitation token consumption needs separate semantic review. | Source reviewed; helper tests lack failed-COMMIT cases. |
| src/security/postgres-security-audit-sink.ts — global audit append | COMMIT ambiguity may leave an uncertain pooled client reusable. | Global event ID is generated inside the append path; caller-level stable reconciliation identity is not exposed by the reviewed interface. | Source and unit tests reviewed; COMMIT failure case absent. |
| src/persistence/workspace-directory.ts — workspace listing | COMMIT failure followed by successful-looking ROLLBACK can return an uncertain client. | Read-only operation; no mutation replay, but connection disposal still required. | Source and tests reviewed; COMMIT failure case absent. |
| src/web/session-store.ts — web session create | BEGIN failure and ambiguous COMMIT paths may release the acquired client without destruction. | Same random session ID exists within one callback attempt; read-back reconciliation by session hash is not implemented. OIDC callback does not issue cookie before create resolves and attempts best-effort revoke on failure. | Source and test reviewed; rollback-failure disposal exists; BEGIN/COMMIT/read-back tests absent. |
| src/api/tenant-router.ts — tenant onboarding | Ambiguous COMMIT can be followed by successful-looking ROLLBACK and normal release. | New tenant and correlation IDs generated per request; no client-stable onboarding idempotency key. | Source and happy-path test reviewed; idempotency and COMMIT fault tests absent. |
| src/api/platform-finance-router.ts — platform finance transaction wrapper | BEGIN failure and ambiguous COMMIT can release uncertain client. | Verify/reject SQL functions use stable payment-submission identity and row/advisory locks; deterministic ledger key protects verification effects. This does not repair pool lifecycle. | Route, SQL definitions, constraints and unit tests reviewed; PostgreSQL lost-ack integration evidence absent. |
| src/core/sqlite-audit-persistence.ts — local audit append | Synchronous SQLite; no PostgreSQL pool. COMMIT-stage errors trigger same-connection read-back. | Stable event ID, content comparison and the already_committed result provide a useful operation-aware pattern. | Source and injected post-COMMIT-throw test reviewed; test is SQLite simulation, not PostgreSQL evidence. |
| src/core/sqlite-memory-store.ts — local versioned memory | COMMIT exceptions reject despite possible durable write; ROLLBACK errors are swallowed; no poisoned-instance state. | CAS version is not an operation ID; legacy write can increment twice after blind replay. | Source and unit tests reviewed; no COMMIT fault test. |
| Subscription UoW and refund persistence | Delegate transaction ownership to the tenant transaction helper / persistence abstractions in the inspected paths. | Callback replay safety and external side effects must be assessed at each caller; no global retry is approved. | Selected sources reviewed; not every caller in the repository has been formally closed. |

### 27.1 Cross-cutting acceptance criteria

No PostgreSQL transaction owner is considered closed until:
- every acquired-client failure path classifies BEGIN, statement, COMMIT, and ROLLBACK outcomes separately;
- any ambiguous COMMIT destroys the original client irrespective of a later ROLLBACK response;
- only authoritative server evidence may classify a COMMIT as definitively aborted;
- no generic transaction wrapper automatically replays arbitrary callbacks;
- mutation callers use a stable business-operation identity and have a documented reconciliation query/result;
- PostgreSQL fault injection proves both commit-applied/ack-dropped and commit-not-applied outcomes using an independent connection;
- audit and ledger effects are proven atomic and deduplicated under replay.

No SQLite transaction owner is considered closed until:
- COMMIT and ROLLBACK error behavior is fault-injected against the supported Node/SQLite runtime;
- the connection is made unusable after an unresolvable transaction state;
- operation-aware APIs reconcile by stable operation ID where exactly-once result semantics are required;
- local SQLite tests are not presented as proof of PostgreSQL pool disposal or distributed durability.

### 27.2 Remediation order

Recommended order for a separately authorized implementation program:
1. Correct and test shared PostgreSQL connection lifecycle primitives, including tenant and invitation helpers.
2. Correct global audit, workspace directory, web session, tenant onboarding, and platform finance transaction owners so uncertain connections are always discarded.
3. Add onboarding idempotency and session read-back reconciliation contracts before exposing retries to callers.
4. Add PostgreSQL fault-injection coverage for the shared helper and every independent transaction owner.
5. Add SQLite Memory poisoned-connection handling and operation-aware mutation support only after confirming actual runtime consumers and compatibility needs.
6. Perform a second independent source/test audit, then a final integrated audit before any release approval.

### 27.3 Closure status

The transaction-owner inventory is substantially consolidated but is not implementation-ready as a single patch and is not release-cleared. Remaining evidence gaps include PostgreSQL fault-injection execution, SQLite Memory COMMIT/ROLLBACK fault tests, caller-level callback side-effect review, and the bounded-scan limitation described above.

No code, tests, migrations, schema, roles, grants, RLS, provider, financial operation, runtime behavior, merge, release, or deployment was changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY. Founder approval and separate implementation authorization are still required.

## 28. Caller-level side-effect and replay-safety audit

This section reviews selected application callers at the current PR branch revision. The objective is to distinguish database-only transaction callbacks from callbacks that cross a network/provider boundary, and to avoid treating every retryable exception as permission to replay arbitrary work.

### 28.1 Tenant authorization wrapper and current route callers

`runAuthorizedTenantOperation` accepts an arbitrary asynchronous `execute(transaction)` callback. The inspected callers in `src/api/tenant-router.ts` use it for:
- tenant profile and member-list reads;
- membership status changes, including audit inserts and a version-fenced update.

These selected callbacks perform SQL through the transaction facade and do not call an external provider or publish an external message. The membership mutation and its audit record are written in the same transaction. This makes the inspected callbacks database-only in source, but does not make them safe for blind replay: correlation IDs, generated audit IDs, and response semantics may differ on a second application-level request. No generic replay is approved.

The wrapper's membership-denial callback writes a global audit event after the tenant transaction has rolled back and released its connection. That is intentionally outside the tenant transaction to avoid pool starvation. It is a second database operation, not an external side effect; its own global audit transaction still has the COMMIT ambiguity already documented in section 18.

### 28.2 Subscription lifecycle callers

`subscription-service.ts` coordinates pure lifecycle transitions, reads, compare-and-swap updates, and audit inserts through a repository port. The service explicitly performs no provider, HTTP, database, or financial I/O itself. The PostgreSQL unit-of-work adapter delegates to `withTenantTransaction` and accepts an arbitrary callback, but its repository operations are SQL-only and append audit in the same transaction.

Important limitations:
- The inspected PostgreSQL subscription adapter is explicitly dormant and requires proposed tables; it is not wired to an API route.
- `createPending` inserts a caller-supplied subscription ID and audit event but the reviewed contract does not define a separate stable request idempotency key. Repeating a create with a new subscription ID after an ambiguous outcome could create a second logical subscription if the eventual schema/cardinality constraints permit it.
- CAS versioning prevents stale updates but is not a durable record of the caller's original command result. After unknown COMMIT, a retry may see version conflict without proving whether that exact command committed.
- No caller-side provider handoff was found in the reviewed lifecycle service.

### 28.3 Subscription payment processing

`processSubscriptionPayment` performs event claiming, invoice reconciliation, invoice-paid transition, payment-event state change, subscription CAS, and audit append inside one tenant transaction. The reviewed PostgreSQL payment adapter performs SQL only; it does not contact a payment provider.

Positive source evidence:
- provider event identity is scoped by provider namespace, provider account, and provider event ID;
- a canonical payload fingerprint detects reuse of the same provider event identity with different payload;
- duplicate event claims return the existing persisted state rather than repeating invoice/subscription mutation;
- invoice state, payment-event state, subscription state, and audit append share one database transaction.

Limits:
- the event must already have been authenticated by a trusted billing boundary; this module does not authenticate provider signatures;
- the PostgreSQL payment adapter is explicitly dormant and depends on proposed schema, including the payload fingerprint column;
- retryable version conflicts are thrown from inside the callback, but no generic retry loop is implemented here;
- after ambiguous COMMIT, the same provider event identity is a potential reconciliation key, but a real PostgreSQL lost-ack integration test is still required to prove the claim and all associated writes are atomic under the actual RLS-enabled database role.

### 28.4 Subscription refund workflow

The refund request application service explicitly records intent and reserves amounts only. It does not contact a provider, mutate an invoice/subscription, or write the commission ledger. The refund command service also does not contact providers or move funds. The workflow is a pure state machine; provider result is accepted only as a value marked as coming from a trusted provider boundary.

Positive source evidence:
- request creation requires a tenant-scoped idempotency key and compares a canonical payload fingerprint;
- it checks for an existing key before and after locking the original payment;
- cumulative partial-refund reservations are serialized by locking the original payment row;
- request, idempotency identity, and initial audit are required to be inserted atomically by the repository contract;
- state updates use expected-version CAS and append audit in the same transaction.

Limits:
- the reviewed tree contains the repository port and application services, but no production PostgreSQL refund adapter was identified in this bounded scan;
- no real provider handoff implementation was identified; states such as handoff_started and unknown_outcome are workflow contracts, not proof of an implemented provider boundary;
- because the persistence port accepts an arbitrary callback, its eventual adapter must retain the no-external-I/O-inside-transaction rule;
- request idempotency does not by itself reconcile an ambiguous COMMIT until a concrete adapter implements the unique constraint and same-key read-back behavior.

### 28.5 Web session refresh — confirmed external side-effect boundary

`PostgresWebSessionStore.getUsableAccessToken` is materially different from the subscription database-only callbacks:
1. It reserves a refresh attempt in PostgreSQL and commits that reservation before making the network call.
2. It invokes the supplied `refresh(refreshToken)` callback after the database operation, with no checked-out PostgreSQL client or open transaction.
3. On provider failure or invalid response, it attempts to revoke the session and clear the reservation.
4. On successful refresh, it persists the new encrypted token bundle only if the same reservation ID and prior encrypted bundle still match.
5. If persistence is uncertain, it deliberately keeps the reservation because the provider may have rotated a single-use refresh token; it does not blindly call the provider again with the old token.

This is a sound separation of database transaction and external provider I/O, and it avoids unsafe automatic replay. However, a persistence failure after provider token rotation can leave a durable refresh reservation and an outcome requiring explicit recovery. The reviewed code does not establish an automated provider-side reconciliation protocol for that state. A recovery design must use provider-specific token-rotation semantics and must never assume the old refresh token remains reusable.

### 28.6 Tenant onboarding and invitation boundary

The tenant onboarding route performs tenant, owner-membership, and audit inserts in one manually managed PostgreSQL transaction; no external provider call is present. However, tenant and correlation UUIDs are generated per HTTP request, and no caller idempotency key is accepted. If COMMIT applies but its acknowledgement is lost, the response is 503 and a repeated request can create a second tenant with a new ID. This is a confirmed request-level duplicate risk, separate from the uncertain-client release defect.

The invitation transaction helper accepts an arbitrary callback and resolves tenant identity from the invitation token hash inside the transaction. The bounded source scan did not close the invitation consumer's token-consumption semantics or prove that every invitation callback is SQL-only. Do not retry invitation acceptance automatically until the token's one-time consume/update semantics, membership insert, audit write, and lost-ack behavior are reviewed together.

### 28.7 Replay-safety classification

| Caller / operation | External I/O inside DB transaction? | Stable identity / deduplication | Current replay classification |
|---|---|---|---|
| Tenant profile/member reads | No, SQL only | Read identity only | No need for automatic replay; reconnect and reauthorize if caller retries. |
| Membership status update | No, SQL + audit | Membership ID and version fence; request-level idempotency not defined | Do not replay generic callback; reconcile membership state and audit. |
| Subscription lifecycle CAS | No, SQL + audit | Aggregate ID + version; no durable command-result record | Not safe to claim exactly-once command result. |
| Subscription payment event | No provider I/O in transaction | Provider/account/event identity + payload fingerprint | Candidate for same-event reconciliation after DB integration proof; no generic callback retry. |
| Refund request | No provider I/O in transaction | Tenant idempotency key + payload fingerprint in port contract | Candidate for same-key replay only after a production adapter and uniqueness/reconciliation tests exist. |
| Refund provider handoff | No implementation found | Workflow has unknown_outcome state, but no concrete provider idempotency contract found | Not authorized / not proven safe to retry. |
| Web session refresh | Provider refresh occurs after durable DB reservation | Per-attempt reservation ID and encrypted-bundle CAS | Never retry old refresh token blindly; preserve reservation on uncertain persistence and require provider-specific recovery. |
| Tenant onboarding | No external I/O | New random tenant ID per request; no request idempotency | Duplicate risk after ambiguous COMMIT; same caller key and request fingerprint required. |
| Invitation acceptance | Consumer semantics not closed | Token hash is stable input; one-time consume behavior not yet evidenced end-to-end | Hold automatic retry pending consumer and SQL-function review. |

### 28.8 Required next evidence

Before implementation authorization:
- inspect every invitation accept route/service and the SQL function or conditional update that consumes the invitation;
- identify all production wiring for subscription and refund adapters and confirm whether proposed schema is still dormant;
- define stable command/request identities for subscription create and lifecycle commands where exactly-once response semantics are required;
- define provider-specific recovery for session refresh after a rotated token and uncertain persistence;
- implement PostgreSQL lost-ack tests for tenant onboarding, subscription payment event claim, refund request, and tenant transaction connection disposal;
- ensure all external provider calls remain outside database transactions and are driven by durable outbox/handoff state with provider idempotency where supported.

This review is static source inspection only. No tests were executed, no provider was called, and no runtime behavior was changed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 29. Invitation acceptance closure and dormant subscription/refund wiring

### 29.1 Invitation schema and SQL function evidence

The reviewed `migrations/003_tenant_invitations.cjs` defines:
- a unique token-hash identity and tenant-scoped invitation record;
- pending-to-accepted/revoked/expired state transitions with version increment;
- mandatory matching audit row for every status transition, enforced by a deferred constraint trigger;
- an RLS-protected invitation delivery outbox;
- `lookup_tenant_for_invitation_token(bytea)`, a SECURITY DEFINER lookup function that returns the tenant ID for a token hash.

The lookup function only resolves tenant scope. It does not consume the token, lock the invitation, check pending status/expiry, create membership, mark accepted, or append acceptance audit. The migration's trigger and constraints require a correct consumer to perform the status transition and audit insert atomically, but they do not themselves implement acceptance.

### 29.2 Invitation consumer status

The current source tree contains `withInvitationTenantTransaction`, its cryptographic token helpers, the migration and unit tests for token-based tenant resolution. The bounded tree scan did not identify an invitation acceptance route/service or a production caller of `withInvitationTenantTransaction`. The inspected helper tests only verify tenant resolution, transaction query scope, and denial when token lookup returns no tenant; they do not prove end-to-end token consumption, membership creation, or acceptance audit.

Therefore, invitation acceptance is not merely an unreviewed callback: in this branch scan, the complete acceptance consumer was not found. This may indicate an intentionally dormant capability or a consumer located outside the scanned TypeScript source set; neither possibility is assumed as fact. No acceptance endpoint or workflow should be represented as operational based on the helper and schema alone.

### 29.3 Required acceptance contract if the feature is activated

A future acceptance transaction must, in one tenant-scoped transaction:
1. Resolve tenant from the token hash using the approved boundary.
2. Lock the exact invitation row and verify status is pending, expiry is in the future, identity binding is valid, and role is permitted.
3. Verify the authenticated user's identity against the invitation's normalized identity fingerprint using the correct key version.
4. Create or reactivate the membership according to an explicit membership-generation policy; do not infer this policy from the invitation schema.
5. Insert the successful acceptance audit event and update invitation status/version/accepted metadata atomically.
6. Enforce a single successful consumer under concurrency; a second attempt must fail closed and must not create a second membership generation.
7. On ambiguous COMMIT, discard the original client and reconcile on a fresh connection by the same invitation ID/token hash and resulting membership/audit identity. Never mint a replacement invitation or silently repeat acceptance.
8. Define how a lost acknowledgement is reported to the user when the invitation has already been consumed; the response must not expose the token or invitee identity.

Required tests include simultaneous acceptance attempts, expired/revoked/accepted token rejection, identity mismatch, membership uniqueness/generation, audit atomicity, definitive rollback, commit-applied/ack-dropped, commit-not-applied, and connection disposal.

### 29.4 Subscription/refund runtime wiring

The branch tree includes subscription and refund domain services and PostgreSQL unit-of-work adapters, but the inspected API router set contains no subscription/refund router, and the subscription adapter comments explicitly state that the proposed schema is required and the adapter is not wired to an API route. The payment adapter similarly identifies itself as dormant. The refund repository is an interface/port; no production PostgreSQL refund adapter was found in the bounded source scan.

Accordingly:
- the subscription/payment/refund services should be treated as architecture/domain code, not evidence of an active customer billing path;
- no provider connection, subscription charge, refund handoff, commission-ledger mutation, or financial workflow is established by these modules;
- the presence of idempotency and CAS logic in application services does not establish database uniqueness or lost-ack safety until a real adapter and PostgreSQL integration tests exist;
- any future wiring must separately approve schema/migration work, provider trust boundary, payment/refund state machine, outbox, reconciliation, and operational controls.

### 29.5 Review conclusion

Invitation acceptance is not closed end-to-end in the current bounded source review. Subscription and refund runtime wiring is not established in the inspected API tree. These are capability/evidence gaps, not authorization to implement them.

No code, tests, schema, migration, provider, endpoint, worker, or runtime behavior was changed. No tests were executed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 30. Commission receipt and suspension outbox end-to-end audit

### 30.1 Seller receipt is the durable trigger, not bank verification

The order API's `POST /store/orders/:orderId/payment-receipt` accepts a bounded caller idempotency key and locks the order row. It records a seller assertion that the full customer payment was received; the database owns `received_at`. The route explicitly states that this is not bank verification.

The receipt transaction:
- rejects orders that are neither confirmed nor fulfilled;
- looks up an existing receipt by order ID or idempotency key and returns the original receipt only when both order and key match;
- inserts the receipt with amount/currency copied from the order;
- inserts one durable suspension-evaluation outbox row with `due_at = received_at + 24 hours`;
- appends the security audit event in the same tenant transaction.

The receipt table's uniqueness constraints and the outbox unique key `(tenant_id, receipt_id, job_type)` are intended to prevent duplicate receipt/evaluation identities. Since receipt, outbox row, and audit are in one transaction, a definitive rollback should leave none of them; an applied-but-unacknowledged COMMIT requires read-back by the same order/idempotency identity. The route has no explicit transaction-level read-back path, and the generic tenant helper still has the uncertain-client disposal defect documented earlier.

### 30.2 Outbox is durable but not operationally activated

Migrations 042–046 define a progressively hardened outbox:
- tenant RLS and an immutable receipt/job identity;
- a database-enforced due time exactly 24 hours after receipt;
- bounded attempt count, claim timing and terminal transitions;
- `FOR UPDATE SKIP LOCKED` batch claiming;
- finite leases and per-claim lease tokens;
- lease-fenced renew/retry/complete/cancel/dead-letter transitions;
- expired-lease recovery with bounded exponential backoff and dead-lettering.

However, the current source tree contains no worker/scheduler implementation for this outbox. The authenticated API router mounts the order and manual suspension routers, but does not mount a worker (nor should an HTTP router itself activate one). Migration 045 revokes the lease-transition function from PUBLIC and `infinyx_app`; migration 046 similarly revokes claim and recovery functions from PUBLIC and `infinyx_app`. The reviewed migrations do not grant those functions to a separately named worker role, and no worker role provisioning or worker adapter was found in the bounded migration/source scan.

The order route comments explicitly describe the inserted job as durable but dormant and state that no worker, scheduler, or automatic suspension starts on insertion. The manual suspension router likewise documents that no scheduler/background worker is started. Therefore the 24-hour outbox is a prepared durable mechanism, not an active automatic suspension system.

### 30.3 Current tests do not close the end-to-end contract

The inspected `test/api/rinovyx-order-router.test.ts` covers authentication, request validation, order creation and audit insertion; it has no payment-receipt/outbox test. The commission router tests cover API boundary validation and unavailable/disabled operations, not assessment or settlement transaction behavior. The suspension router tests cover request validation and authentication boundary behavior, not actual suspension transitions. The bounded test-tree scan found no dedicated outbox worker, claim/lease, recovery, or PostgreSQL lost-ack integration suite.

This is a test-coverage finding from the inspected branch tree, not a claim that no external operational test exists.

### 30.4 Critical separation of financial states

The following states must remain distinct:
1. Customer says payment was received — seller assertion/receipt.
2. Commission assessment — internal calculation from an eligible fulfilled order and approved rate.
3. Daily statement — aggregation and close of payable commission.
4. Store pays INFINYX — currently represented by seller-submitted payment evidence and a separately controlled platform verification flow.
5. Suspension — a policy enforcement action after the authoritative due/cutoff conditions are met.

A seller receipt must never be treated as proof that the store paid INFINYX. Likewise, the outbox's 24-hour evaluation due time is anchored to the customer's payment receipt, whereas the suspension router's eligibility is derived from persisted settlement statements and the settlement cutoff policy. Those are distinct clocks and business events; any automatic worker must not equate them without an approved policy and a complete reconciliation model.

### 30.5 Required closure before automatic suspension

Before enabling any worker or scheduler:
- define the exact authoritative event that starts the merchant's 24-hour commission-payment deadline and prove it matches the agreed business policy;
- reconcile the receipt-relative outbox due time with statement-close, payment-submission, verified-payment, dispute, grace, and suspension-cutoff rules;
- provision a least-privilege dedicated worker role and explicitly grant only the required claim/recovery/transition functions and table access;
- implement a worker with durable job identity, lease-token fencing, bounded attempts, observability, alerting and dead-letter review;
- make the worker's suspension decision idempotent against current statement/payment/dispute state under the same tenant/service lock;
- prove that stale workers cannot complete or mutate jobs after lease expiry/reclaim;
- prove that worker crash after side effect but before outbox completion cannot create duplicate suspension or inconsistent audit;
- add PostgreSQL integration tests for concurrent claims, lease expiry/reclaim, stale lease token, retry exhaustion, receipt/outbox atomicity, COMMIT lost acknowledgement, dispute and verified-payment races;
- keep worker activation, provider access, and automatic enforcement disabled until separate Founder approval.

No worker, scheduler, role, grant, migration, provider, payment, or suspension operation was created or activated. No tests were executed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 31. Commission ledger versus subscription billing ledger

### 31.1 Existing commission ledger boundary

Migration 030 creates `rinovyx_financial_ledger` as a tenant-scoped append-only table. It rejects UPDATE and DELETE and has a tenant-scoped unique idempotency key. Its allowed entry types are commission assessment, commission adjustment, settlement verification, and suspension lifecycle entries. The commission router writes a positive `commission_assessed` entry in the same tenant transaction as a new assessment; the deterministic key is `commission-assessed:<orderId>`. The adjustment-post route writes a negative `commission_adjusted` entry using `commission-adjustment-posted:<adjustmentId>`. The platform payment-verification path uses the stable payment-submission identity and a deterministic settlement-verification key, as documented in the earlier platform-finance review.

This is useful append-only commission history, but it is not evidence of a complete double-entry accounting ledger. The inspected table stores one signed amount per entry and does not define balanced debit/credit accounts, journal batches, or a trial-balance invariant. Do not describe it as double-entry accounting.

### 31.2 Commission assessment and payment-submission idempotency

Commission assessment is protected by unique `(tenant_id, order_id)`; the route re-reads the existing assessment after a conflict. Assessment and its ledger entry are in one tenant transaction. A retry after an ambiguous COMMIT can therefore reconcile by the stable order identity, provided the transaction helper's uncertain-client disposal defect is corrected and the caller repeats the same order command.

Store payment submissions have a stable caller idempotency key, unique within tenant. Migration 037 adds `submitted_by_user_id` and a constraint preventing a known submitter from verifying their own submission. Legacy rows with NULL submitter identity fail closed in the reviewed verification logic. The platform verification command uses the same payment-submission UUID on replay and checks its persisted state before writing another ledger entry.

These guards do not replace explicit unknown-COMMIT reconciliation or safe pool-client disposal. The transaction-owner gaps from earlier sections remain applicable.

### 31.3 Adjustment proposal replay does not compare request payload

The adjustment-proposal route derives its idempotency key from the dispute ID and returns an existing adjustment when one is already present. It does not accept a caller-supplied idempotency key or compare a canonical fingerprint of the requested amount and reason against the existing proposal. A retry with changed amount/reason can therefore receive the existing adjustment as an idempotent result rather than a payload-conflict response.

The unique dispute constraint prevents a second adjustment for the same dispute, and the proposed/approved/posted state machine plus separate approval/post actors are useful controls. However, the replay contract should distinguish an exact replay from reuse of the same dispute identity with changed terms. Before implementation changes, define whether the existing proposal is immutable and return a stable conflict when the caller's normalized amount/reason differs.

### 31.4 Subscription payment event processing is dormant and is not a ledger

The proposed subscription schema defines immutable provider-event identity constraints and a payload fingerprint. The PostgreSQL payment UoW claims a provider event, reconciles it against a frozen invoice amount/currency/period, conditionally marks the invoice paid, updates payment-event state, and transitions the subscription with a CAS plus audit append in one tenant transaction.

The adapter comments explicitly say it is dormant, requires the proposed schema, and is not wired to an API or provider. The pure reconciliation module explicitly does not authenticate provider signatures; its input must already come from a trusted billing boundary. A type named `TrustedSubscriptionPaymentEvent` is not itself proof of provider authenticity.

The subscription payment processor routes authenticated reversal/refund events to `review_required`; it does not reverse invoice status, post a refund ledger entry, or change commission ledger balances. This is fail-closed handling, not a completed refund/reversal workflow.

Most importantly, the subscription schema draft does not define a separate immutable subscription financial ledger or journal. Payment events are event records; invoice status is an operational state; subscription audit events are lifecycle history. None is a substitute for a subscription billing ledger recording receivable, payment, refund, reversal, and balance movements.

### 31.5 Required financial separation

Keep these bounded domains independent:
- Commission ledger: amounts owed by a store to INFINYX for eligible sales, adjustments, and verified settlement of those amounts.
- Subscription billing ledger: plan invoices, subscription payments, refunds, reversals, credits and outstanding subscription balance.
- Customer order/payment records: seller-asserted customer receipts and order-level sales data; not proof that the store paid INFINYX.
- Provider event inbox: authenticated provider event identity, immutable payload fingerprint and processing outcome; not itself a financial ledger.

A subscription payment must never reduce commission debt. A commission settlement must never mark a subscription invoice paid. A customer payment receipt must never be treated as either of those payments. Any cross-domain promotion, suspension, or entitlement change must be an explicit, separately authorized business rule with its own audit and idempotency identity.

### 31.6 Required closure before subscription billing activation

Before registering or executing subscription migrations, connecting a provider, or activating payment processing:
- decide subscription cardinality, plan/price publication, billing intervals, invoice numbering, taxes, refunds, proration, cancellation and retention;
- design a dedicated append-only subscription billing ledger with explicit account semantics, immutable journal identity, currency/exponent rules, and a provable balance invariant;
- define the exact mapping from provider event to invoice and ledger postings, including duplicate, out-of-order, reversal, refund, partial refund, chargeback and unknown-outcome cases;
- require provider signature verification, merchant-account binding and replay-window checks in a concrete trusted adapter; never accept a client-supplied authenticity flag;
- reconcile invoice, payment event, subscription state, audit event and ledger postings atomically or through a separately designed outbox/saga with explicit unknown states;
- give every command a stable idempotency identity and canonical payload fingerprint; changed payload under the same identity must return conflict;
- fix PostgreSQL COMMIT ambiguity/client disposal before relying on transaction retry or claiming exactly-once effects;
- add real PostgreSQL integration tests for duplicate/concurrent provider events, cross-tenant identity collision, lost COMMIT acknowledgement, invoice-paid race, subscription CAS race, reversal/refund review, and ledger balance invariants.

No subscription ledger, migration, provider integration, financial operation, worker, or runtime activation was created. No tests were executed. This section remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 32. Subscription billing subledger architecture

### 32.1 Scope and separation

This section proposes a dedicated subscription billing subledger. It is not a replacement for the existing commission ledger and does not authorize accounting, tax, pricing, provider, schema, or operational decisions.

The existing schema draft already contains immutable plan/price versions, tenant-scoped subscriptions and invoices, and provider payment-event identity/fingerprint fields. It does not contain a subscription journal, chart of accounts, debit/credit lines, payment allocation records, or refund/reversal postings. Invoice status and provider-event state must not be used as the authoritative financial balance.

Maintain four separate domains:
1. Subscription billing subledger — what the store owes for platform plans and what has been collected, credited, refunded, or reversed.
2. Commission subledger — amounts due to INFINYX from store sales and verified settlement of those amounts.
3. Order/customer payment records — the store's customer-side sales and seller-asserted receipts.
4. Provider event inbox — authenticated provider messages and processing/reconciliation state.

No journal may post across these domains implicitly. A subscription payment cannot reduce commission debt; commission settlement cannot pay a subscription invoice; a customer receipt is neither.

### 32.2 Journal model and invariants

Proposed logical records:
- Billing account: stable tenant/store billing identity, platform legal entity, billing currency policy, lifecycle state.
- Account definition: immutable account code/version, account class, normal balance, currency policy, and permitted posting purpose.
- Journal: immutable journal ID, tenant/billing account, source type and stable source ID, effective/recorded timestamps, currency and exponent, accounting-policy version, correlation ID, and reversal reference when applicable.
- Journal line: immutable line ID, journal ID, account code, debit minor units, credit minor units, currency and exponent, with exactly one of debit/credit positive.
- Posting command: stable idempotency key, canonical payload fingerprint, command type, result journal ID and durable outcome.
- Allocation: immutable mapping from payment/refund/credit to one or more invoice balances; never infer allocation from current invoice status.
- Reconciliation record: provider account, provider transaction/refund reference, observed amount/currency, matched internal identity, status, and reviewer evidence.

Core invariants:
- Every posted journal has at least two lines and total debits equal total credits per currency and exponent.
- No journal mixes currencies or minor-unit exponents. FX, if ever supported, requires explicit paired currency legs and a separately approved FX policy; no implicit conversion.
- All amounts are integer minor units within database range. No floating-point arithmetic.
- Posted journals and lines are append-only. Corrections use linked reversal and replacement journals, never UPDATE/DELETE.
- Unique source identity and idempotency key prevent duplicate posting. Same key plus same canonical fingerprint returns the original result; same key plus changed fingerprint returns a stable conflict.
- Draft/unposted commands do not affect balances. Only a committed posted journal changes the subledger balance.
- Journal, lines, source-state transition, allocation, audit event, and command result commit atomically in one database transaction, or use a specifically designed outbox/reconciliation protocol with explicit unknown outcome.
- Balance queries derive from posted journal lines or a verifiable projection rebuilt from them. A cached balance is not the source of truth.
- Tenant isolation applies to all tenant-owned journal, line, allocation, command, and reconciliation rows. Cross-tenant provider-event uniqueness must not disclose another tenant's data.

The database must enforce balancing at the journal-post boundary (for example, a deferred constraint trigger or a single hardened posting routine). Application-only balance checks are insufficient.

### 32.3 Account classes and candidate posting map

The following are account classes, not approved account codes or an accounting/tax opinion:
- Accounts receivable — issued subscription invoices not yet settled.
- Payment processor clearing — funds reported captured by a provider but not yet reconciled to bank settlement.
- Bank/cash — only after a separately trusted bank settlement/reconciliation source exists.
- Contract liability/deferred subscription consideration — where applicable under the approved revenue-recognition policy.
- Subscription revenue — only when recognition criteria and timing are approved.
- Tax payable — where legally applicable and supported by an approved tax calculation.
- Refund payable / customer credit liability — only for obligations actually recognized under the approved refund policy.
- Processing fee expense and processor-fee payable/clearing — if provider fee evidence is available and separately reconciled.
- Chargeback/dispute receivable or loss accounts — only after the relevant policy and evidence model are approved.

Candidate event mapping:
- Invoice issue: debit Accounts Receivable; credit the approved consideration account(s), with tax separately credited where applicable. Whether the credit is contract liability or recognized revenue is unresolved and must be set by accounting policy.
- Successful verified collection: debit Processor Clearing; credit Accounts Receivable, limited to the invoice/payment allocation amount.
- Provider payout to bank: debit Bank/Cash; credit Processor Clearing only after independently matched settlement evidence. A webhook saying “payment succeeded” is not bank settlement.
- Refund success: debit the appropriate refund liability/contra-revenue or other policy-defined account; credit Processor Clearing. The exact debit depends on the original posting and approved accounting policy. A refund request or handoff alone creates no cash movement journal.
- Reversal/chargeback: post a linked compensating journal based on verified provider/bank evidence and policy; never erase the original payment journal.
- Provider fee: record separately from gross customer payment; never silently net fees against invoice principal.
- Credit note/price correction: issue an immutable credit document and linked journal; do not rewrite the original invoice or journal.

No candidate mapping is approved for production until accounting, tax, legal entity, and jurisdiction policies are decided.

### 32.4 Invoice, payment, and subscription lifecycle

Keep separate state machines:
- Invoice: draft -> issued -> partially_paid / paid; or void / uncollectible, subject to immutable credit-note and collection rules.
- Payment attempt/event: received -> authenticated -> matched -> applied, or rejected / review_required / unknown_outcome; provider capture, payout and bank settlement are distinct facts.
- Refund: requested -> approved -> handoff_started -> succeeded / failed / unknown_outcome, with reconciliation before retry after unknown outcome.
- Subscription: pending_payment -> active and later renewal/cancel/expiry states, driven only by the approved entitlement policy.

A paid invoice does not by itself prove that a subscription transition is valid. Conversely, subscription entitlement must not be activated merely because an untrusted callback claims success. The payment application transaction must atomically record the verified payment event, allocation, journal posting, invoice balance/status update, subscription transition when eligible, and audit event. If any part fails, the transaction must roll back or enter an explicit recoverable unknown state; it must never leave a paid invoice without its required journal/allocation.

Partial payments require explicit allocations and outstanding balance calculation. Overpayments must be represented as unapplied customer credit/refund liability according to approved policy, not silently discarded or treated as commission credit. Multiple invoices paid by one provider transaction require deterministic allocation rules and one provider transaction identity linked to all allocations.

### 32.5 Refund, reversal, and chargeback controls

- Refund requests reserve the refundable amount under a lock on the original captured payment identity. Concurrent partial refunds must not exceed the verified captured amount less prior successful refunds and other active reservations.
- Approval and provider handoff are separate. Before external handoff, persist a stable refund command identity and outbox intent.
- Provider I/O occurs outside the database transaction. Never hold a database transaction open during a network call.
- After handoff, timeout/network loss is UNKNOWN_OUTCOME. Do not retry the provider request with a new identity. Query/reconcile using the same provider idempotency identity and provider refund reference.
- Only verified provider success creates the refund journal and reduces the refundable balance. A requested/approved/handoff_started refund does not move ledger balances.
- A reversal/refund event must reference the original payment event and original journal. Duplicate or out-of-order events are stored and reconciled without duplicating postings.
- Chargebacks and disputes require their own states, deadlines, evidence, and accounting mapping. They must not be conflated with a merchant's commission debt or platform suspension.
- Refunds do not automatically reverse commission assessments; any commission adjustment is a separate, explicit commission-domain decision with its own audit and idempotency identity.

### 32.6 Provider trust and reconciliation

The current schema's provider namespace/account/event ID and payload fingerprint are useful deduplication controls, but the fingerprint is not signature verification. The `TrustedSubscriptionPaymentEvent` type and the literal `trusted_provider_boundary` are contracts, not cryptographic evidence.

A future provider adapter must verify signatures using provider-specific rules, bind events to the configured merchant account, enforce timestamp/replay policy, validate amount/currency/reference, protect secrets, and persist the raw or securely retained canonical evidence under a retention policy. Never accept provider authenticity from a browser, store client, or caller-supplied boolean/string.

Maintain separate reconciliation for:
- provider payment capture vs internal payment event and invoice allocation;
- provider payout batch vs processor clearing balance and bank statement;
- provider refund vs original payment and refund journal;
- fees, chargebacks, reversals, duplicates and unmatched events.

Unmatched or contradictory evidence enters review_required; it must not silently alter invoices, subscriptions, or ledger balances.

### 32.7 Required implementation and approval gates

Before schema/migration work or provider activation:
- approve subscription cardinality, market/legal entity, billing currency and interval, invoice numbering, tax, price-change, cancellation, trial/grace, proration, credit-note, refund, chargeback, retention and revenue-recognition policies;
- approve account classes, account codes, normal balances, journal source types and posting mappings with a qualified accounting owner;
- settle whether one tenant can have multiple subscriptions and how a billing account maps to tenant/store identity;
- define invoice/payment allocation semantics, partial/overpayment handling, and whether multiple invoices may share one provider transaction;
- design immutable journal/line schema, balanced-posting enforcement, source uniqueness, RLS, least-privilege posting boundary, audit, retention and archival;
- fix the previously documented PostgreSQL BEGIN/COMMIT failure disposal and unknown-COMMIT reconciliation defects before claiming exactly-once financial posting;
- build real PostgreSQL integration tests for balanced and unbalanced journal rejection, concurrent same-key posting, payload mismatch, tenant isolation, duplicate/out-of-order provider events, partial payments, partial refunds, lost COMMIT acknowledgement, provider timeout after handoff, payout reconciliation, reversal/chargeback and journal reversal;
- keep the subscription provider adapter, workers, scheduler, migrations, financial operations and customer-facing activation disabled until separate Founder approval.

No schema or migration was created or executed. No provider, worker, scheduler, journal posting, financial operation, or test was activated or run. This section remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 33. Subscription lifecycle and entitlement orchestration

### 33.1 Independent state domains

The subscription lifecycle must not collapse distinct business facts into one status field. Model and transition these state domains independently:
1. Subscription contract state: whether a subscription agreement is pending, active, scheduled to cancel, cancelled, expired, or administratively suspended.
2. Invoice state: whether a billing document is draft, issued, partially paid, paid, void, or uncollectible under the approved policy.
3. Payment state: whether an attempt/event is pending, authenticated, matched, applied, rejected, disputed, reversed, or unresolved.
4. Entitlement state: which product capabilities are currently granted, limited, scheduled, or denied for the tenant.
5. Access restriction state: which independent enforcement holds currently prevent some or all operations (subscription non-payment, commission non-settlement, security, legal/platform action, or manual review).

A payment event does not directly mutate entitlements. It is reconciled to an invoice and financial posting first; a separately validated subscription transition then causes a versioned entitlement decision. Likewise, a subscription status label alone is not proof that the required invoice/payment evidence exists.

### 33.2 Proposed subscription state machine

Candidate states:
- `pending_payment`: contract/plan selection is recorded, but required initial payment has not been verified and applied. Workspace registration may exist, while paid operational capabilities remain unavailable.
- `active`: required payment/contract conditions are satisfied and the subscription is within its effective service period.
- `past_due`: an issued invoice remains unpaid after its due point. Whether this state starts immediately at due time or after a grace interval is an unresolved policy decision.
- `cancel_scheduled`: cancellation is accepted for a future effective boundary; current service remains governed by the already-paid period and explicit cancellation policy.
- `cancelled`: cancellation has become effective; historical invoices and journal entries remain unchanged.
- `expired`: the subscription service period ended without an approved renewal.
- `suspended`: an authorized subscription-specific enforcement decision restricts service. This state must retain its cause and must not be overloaded to represent commission or security restrictions.

Candidate transitions:
- plan selected -> `pending_payment`;
- verified and applied initial payment -> `active`, only if the subscription is eligible and its period/plan snapshot is valid;
- renewal invoice issued -> current active period remains unchanged; successful renewal payment extends the next period under the approved period policy;
- invoice becomes overdue -> `past_due` only under the approved due/grace rule;
- cancellation request -> `cancel_scheduled` or `cancelled`, depending on the approved cancellation timing;
- service period ends without renewal -> `expired`, unless a separately approved grace/renewal policy applies;
- subscription-specific enforcement -> `suspended`; lifting that enforcement returns to the state justified by current invoice/period facts, not automatically to `active`.

Every transition must validate the expected prior state and version, record actor/reason/effective time/policy version, append an immutable audit event, and be idempotent under a stable command identity. Invalid or stale transitions return a typed conflict and do not partially change entitlement.

### 33.3 Plan selection and immutable commercial snapshots

The existing schema draft models versioned plan, price and entitlement-set records. Preserve that model:
- A published plan version and price version are immutable commercial snapshots. A later price or feature change creates a new version.
- At subscription creation or an approved plan change, persist the exact plan version, price version, entitlement-set version, market, currency, minor-unit exponent, billing interval, and effective period that govern the subscription.
- Do not resolve historic invoices or periods against the current catalog. An invoice must retain the exact price/tax calculation snapshot used when it was issued.
- Draft or retired plan versions cannot be newly selected unless an explicit migration/exception policy permits it. Existing subscriptions continue to reference their historical version until an authorized transition.
- A catalog publication is not a subscription migration. It must not silently change current customers' price, commission rate, entitlements, or billing period.
- The current Basic/Professional/Pro/Business tier names do not settle prices, quotas, feature matrices, trial terms, or billing intervals. These remain Founder/business decisions.

### 33.4 Entitlement calculation and enforcement

Entitlements should be calculated from a versioned, auditable decision rather than copied ad hoc into API handlers:
- Inputs: tenant identity, subscription identity and state, effective period, immutable plan/entitlement version, verified payment/invoice facts, approved grace/cancellation policy, and all active access holds.
- Output: a versioned entitlement snapshot with explicit capability keys, typed values/limits, effective-from/effective-until timestamps, source subscription/version, decision reason, and policy version.
- Deny by default for unknown capability keys, missing/invalid snapshots, stale version, expired validity, tenant mismatch, or unresolved subscription state.
- Recompute on a committed lifecycle event or policy-defined boundary; never rely only on a browser-provided plan label or cached client state.
- Enforcement must occur server-side at each protected operation boundary. UI hiding is not authorization.
- Define capability semantics explicitly: boolean feature, bounded integer quota, rate/usage limit, or text/config value. Units and counting windows must be part of the entitlement definition.
- Usage counters and reservations need their own atomic, tenant-scoped idempotent controls. A plan quota check followed by an unreserved operation is vulnerable to concurrent overuse.
- A downgrade must not retroactively delete data or silently truncate usage. Define over-limit behavior, read/export access, write restrictions, retention and recovery before activating downgrades.
- Operational entitlement denial must be distinguishable from authentication failure, tenant membership denial, security lock, and commission enforcement.

### 33.5 Upgrade, downgrade, renewal and cancellation

Upgrade and downgrade timing are policy decisions, not implementation defaults. The architecture must support explicit effective boundaries:
- Immediate upgrade: if approved, create a new plan/price/entitlement snapshot with a precisely defined proration or supplemental invoice. Do not overwrite the prior period or invoice.
- Period-boundary upgrade: schedule a versioned plan change for the next period; current entitlements remain until that boundary.
- Downgrade: normally schedule for a future boundary unless an explicit immediate policy exists. Preserve the historical plan snapshot and define how current usage above the new limit is handled.
- Renewal: create a distinct invoice for a specific service period, using the price version applicable under the approved renewal-price policy. Do not mutate a previously issued invoice.
- Cancellation: distinguish request time, scheduled effective time, and effective cancellation time. Define treatment of prepaid unused service, refund eligibility, access after cancellation, and whether renewal attempts stop immediately.
- Failed renewal: preserve the previous paid period and apply only the approved past-due/grace/suspension sequence. A failed or timed-out attempt is not proof that no provider capture occurred.
- Reactivation: create a new explicit lifecycle command and entitlement decision. Do not erase cancellation, suspension, invoice or journal history.

Proration formula, tax treatment, trial conversion, grace length, renewal retries, cancellation refund, price grandfathering and effective-time conventions remain OPEN and require Founder/business/accounting approval.

### 33.6 Separate enforcement holds and restoration

Do not use one `suspended` boolean for every reason. Maintain independent, auditable restriction records with:
- hold ID and tenant;
- domain/reason code (subscription billing, commission settlement, security, legal/platform, manual review);
- scope (specific capability set, write restriction, or full operational block);
- source reference and policy version;
- created/effective time, actor/system identity, expiry/review time if applicable;
- status and immutable lift/release event.

Effective access is the intersection of currently granted entitlements and all applicable active restrictions. Lifting one hold must not lift another. A subscription payment may resolve a subscription-billing hold only after payment reconciliation and policy evaluation; it must not clear a commission hold. Commission settlement may resolve a commission hold only through the commission domain's verified settlement flow; it must not activate an unpaid subscription.

Restoration must be computed from current authoritative facts under a tenant-scoped lock or equivalent concurrency-safe mechanism. Avoid a stale worker clearing a newer hold or restoring access after a second restriction was added.

### 33.7 Transaction and event choreography

A future lifecycle command should follow this pattern:
1. Authenticate actor and resolve tenant/principal; validate command scope.
2. Require a stable command idempotency key and canonical request fingerprint.
3. Begin a tenant-scoped transaction; lock or version-check the subscription and relevant invoice/payment/allocation records.
4. Revalidate current state, expected version, effective period and policy version.
5. Apply the domain transition, append immutable subscription audit, and persist an outbox event in the same transaction.
6. For a financial event, also require the appropriate balanced subscription journal and allocation in that same atomic boundary.
7. Commit. On ambiguous COMMIT, destroy the uncertain connection and reconcile using the same command/event identity; never mint a new identity or blindly replay an external side effect.
8. Process downstream entitlement projection/cache invalidation from the durable outbox with idempotent, version-fenced consumers.
9. Record consumer outcome and reconcile missed/duplicate/out-of-order events. The authoritative subscription/entitlement decision remains recoverable from durable records.

Provider network calls, email, notifications, analytics and other external effects must not run inside the database transaction. They require durable outbox intent, bounded retry, dead-letter/alert handling and explicit unknown-outcome reconciliation. No worker is implied to exist merely because an outbox contract is documented.

### 33.8 Required scenarios and acceptance criteria

Before implementation, define and later test at least:
- initial registration without payment: account exists, paid entitlements are not granted;
- verified initial payment: one invoice allocation, one balanced journal, one subscription transition and one entitlement version;
- duplicate payment webhook: no duplicate invoice allocation, journal or entitlement transition;
- same provider event identity with changed payload: conflict and security audit, no financial mutation;
- payment event for wrong tenant/account/currency/amount/invoice: reject or review without activation;
- provider timeout after possible capture: unknown outcome, no blind second charge, same identity reconciliation;
- renewal success, renewal failure, late payment and payment received after expiry;
- cancellation before and at period boundary, duplicate cancellation command and stale-version command;
- immediate/scheduled upgrade and downgrade, price version change, and quota already exceeded;
- subscription restriction plus independent commission/security hold; resolving one must leave the others active;
- concurrent entitlement recomputation, out-of-order outbox delivery and stale consumer attempting to overwrite a newer version;
- tenant isolation, missing entitlement snapshot, expired snapshot, and unknown capability key fail closed;
- database BEGIN/COMMIT/ROLLBACK faults, connection disposal, unknown commit reconciliation and outbox crash/replay.

Acceptance requires a single authoritative transition history, no entitlement granted from untrusted payment evidence, no duplicate financial posting, no cross-domain hold clearing, deterministic same-key replay, version-fenced consumers, and recoverable reconciliation for every ambiguous external/database outcome.

### 33.9 Open decisions and release gates

The following require explicit Founder/business/accounting/legal decisions before implementation:
- one active subscription per tenant vs multiple concurrent subscriptions; treatment of add-ons and separate stores;
- whether account creation is allowed before payment and the exact restricted pre-payment capabilities;
- plan price, market/currency, billing interval, invoice due policy, tax, invoice numbering and legal entity;
- trial availability/conversion, grace duration, renewal schedule/retry policy, cancellation timing, refund and proration rules;
- price grandfathering and when a published plan version applies to existing customers;
- downgrade over-limit behavior, quotas, usage windows and data retention;
- exact entitlement keys, values, units and API enforcement points;
- restriction scopes, precedence, notices, manual review and restoration rules across subscription and commission domains;
- event retention, outbox worker role, operational alerting, reconciliation ownership and support procedures.

This section is architecture-only. No lifecycle implementation, entitlement enforcement, access hold, migration, provider integration, worker, scheduler, financial operation, or test execution is authorized or performed. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.


## 34. Plan Entitlement Matrix and Usage Enforcement Architecture

### 34.1 Purpose and separation of concerns

The four plan identities (Basic, Professional, Pro and Business) are packaging identities, not hard-coded authorization roles. A plan version describes a published commercial package; an entitlement snapshot describes the effective capabilities for one tenant and subscription period; usage records describe measured consumption. These are separate records with explicit provenance and versioning.

The entitlement decision must be server-side and deny by default. UI visibility is advisory only and is never an authorization boundary. Every protected API/use case must evaluate the effective capability from an authoritative server-side decision or a short-lived, version-fenced projection whose freshness and revocation behavior are defined. Unknown capability keys, missing plan versions, missing or stale snapshots, inactive subscriptions and unresolved billing state fail closed for paid capabilities. Public/account-recovery and other explicitly approved pre-payment capabilities may be separately allow-listed; no such list is approved here.

### 34.2 Entitlement taxonomy

Represent entitlements as typed definitions rather than plan-name conditionals. The catalog should support at least:
- boolean feature capability (enabled/disabled);
- bounded quantity (integer or fixed-precision decimal with a declared unit);
- rate limit (maximum operations per time window, with a defined window and enforcement key);
- capacity limit (concurrent seats, connected channels, active campaigns or other named resources);
- policy capability (an enumerated mode/version, never arbitrary client text).

Each definition needs a stable key, data type, unit, scope (tenant, user, resource or integration), aggregation rule, reset/window semantics where applicable, enforcement points, default-deny behavior, and compatibility/deprecation policy. A value of zero, unlimited, not-applicable and absent must be distinct; do not overload null or zero to mean unlimited.

### 34.3 Draft packaging matrix (no numeric commitments)

The following is a packaging hypothesis for product review, not an approved promise that every capability is already built or release-ready. Exact keys, quotas, pricing, billing period, availability and commission relationship remain OPEN.

| Capability family | Basic | Professional | Pro | Business |
|---|---|---|---|---|
| Core workspace and essential sales workflow | Candidate baseline | Candidate baseline | Candidate baseline | Candidate baseline |
| AI-assisted sales and customer support | Limited package candidate | Expanded package candidate | Advanced package candidate | Highest package candidate |
| Analytics and reporting depth | Essential | Expanded | Advanced | Advanced / multi-workspace candidate |
| Team seats and role delegation | Minimal | Expanded | Larger team | Organization-level candidate |
| Connected channels and integrations | Limited | Expanded | Advanced | Organization-level candidate |
| Automation and campaign capacity | Limited | Expanded | Advanced | Highest package candidate |
| Audit, export and administration | Essential | Expanded | Advanced | Organization-level candidate |
| Support and service commitments | Standard policy TBD | Priority candidate | Higher priority candidate | Business service candidate |

This matrix must be reconciled against the actual V0.1 roadmap and implementation inventory before publication. Do not represent candidate packaging as shipped functionality. Do not infer a commission discount, rate, waiver or settlement privilege from a subscription tier; commission agreement remains a separately versioned domain.

### 34.4 Effective entitlement resolution

Resolve effective access from a deterministic tuple: tenant, subscription identity, subscription state, immutable plan version, billing/payment state, effective period, approved overrides and active independent restriction records. Record the source/version of every override and its actor, reason, effective interval and audit reference. Precedence must be explicit: security/legal/platform restrictions can narrow access independently; subscription state determines paid-plan eligibility; a manual override cannot silently bypass a higher-priority restriction. No plan entitlement may clear a commission, security or legal hold.

A snapshot is a projection, not the source of commercial truth. It must carry tenant ID, subscription ID, plan-version ID, entitlement-catalog version, subscription version, generated-at and effective-until timestamps, plus a deterministic fingerprint. Consumers must reject snapshots older than the authoritative version or outside the allowed freshness window. Cache invalidation and event delivery are at-least-once; consumers must be idempotent and version-fenced. For high-risk operations, re-check authoritative state inside the operation's transaction rather than relying solely on a cache.

### 34.5 Usage metering and quota enforcement

For each metered capability, define an authoritative usage event with stable event identity, tenant and scope, capability key, quantity, unit, occurred-at time, recorded-at time, source reference and canonical payload fingerprint. Prevent duplicate counting with a uniqueness constraint over the domain event identity. Corrections must be append-only adjustment events with reason and audit trail; never rewrite historical usage silently.

Distinguish at least:
- instantaneous capacity (for example, concurrent active resources), checked atomically against current state;
- cumulative period usage (for example, operations per billing period), accumulated from idempotent usage events;
- rolling-window rate limits, enforced with a concurrency-safe counter/token-bucket or equivalent mechanism;
- billable metering, which requires a separate approved pricing and invoicing policy and must not be inferred from an entitlement quota.

Quota check and resource creation must share one atomic boundary or use a reservation protocol with expiry, idempotency and reconciliation. A read-then-write check without locking/reservation is race-prone. Reservations need a unique operation identity, bounded lifetime, explicit consume/release/expire transitions and recovery for abandoned reservations. Define whether rejected attempts count toward usage; leave this OPEN until product/security approval.

### 34.6 Boundary and abuse controls

The server must derive tenant identity from authenticated principal/membership context, never from a client-supplied tenant ID alone. Every usage write and quota check must be tenant-scoped and covered by database isolation/RLS where applicable. Apply request-size and numeric bounds, validate units and time windows, reject negative or non-finite quantities, and avoid client clock authority for billing periods. Rate-limit keys must include the intended actor/tenant/resource scope to prevent both cross-tenant interference and quota bypass. Administrative overrides require least privilege, step-up where appropriate, reason capture, expiry and audit.

### 34.7 Failure behavior and reconciliation

If entitlement resolution is unavailable, stale or contradictory, fail closed for paid/high-risk capabilities while preserving only explicitly approved safe account functions. If usage metering is unavailable, do not silently grant unlimited usage. The product must choose per capability whether to reject, reserve, or enter a bounded degraded mode; this is an explicit policy decision, not a generic fallback. Reconcile usage events against source domain records, detect gaps/duplicates, and alert on drift. A replay must reuse the same event identity and fingerprint; same identity with changed content is a conflict requiring review.

### 34.8 Required verification scenarios

Before implementation, test plan-version immutability; effective-date boundaries; inactive, unpaid, expired and cancelled subscription states; unknown/missing entitlement; stale snapshot and out-of-order events; independent commission/security holds; concurrent requests at a quota boundary; duplicate and conflicting usage events; reservation expiry/recovery; tenant isolation; manual override expiry and audit; clock skew; cache outage; and reconciliation after database/worker failures. Include property-based or invariant tests for non-negative usage, no duplicate event counting, and no stale snapshot widening access. Real PostgreSQL integration tests are required for locking, RLS and transaction behavior; unit tests alone do not prove these properties.

### 34.9 Decisions required before implementation or commercial publication

Founder/product/security/accounting decisions remain OPEN for: exact entitlement keys and feature availability; numeric limits and units per plan; reset periods and timezone semantics; whether over-limit requests are blocked, queued or charged; treatment of failed/rejected attempts; seat and resource counting rules; add-on packaging; trial/pre-payment access; grace and downgrade behavior when existing usage exceeds a new limit; override authority and duration; usage retention and export; billable metering and its pricing; and any relationship (if any) between plan tier and commission terms.

This section is architecture-only. It does not authorize code changes, migrations, database roles/grants/RLS changes, provider connections, worker/scheduler activation, pricing publication, financial operations, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 35. Plan Change, Upgrade/Downgrade and Price-Difference Architecture

### 35.1 Core invariants

A plan change is a versioned commercial command, not an in-place edit to the current subscription. Preserve the historical plan version, price version, billing period, invoice, payment allocation, entitlement decision and audit history. A change creates a new effective-dated subscription phase or plan assignment and never rewrites a previously issued invoice or posted journal.

Separate four outcomes:
- requested change: the customer has submitted an instruction;
- accepted/scheduled change: policy and eligibility checks passed and an effective time is recorded;
- financially settled change: any required payment, credit or invoice adjustment is confirmed and reconciled;
- effective access change: the entitlement resolver applies the new plan version at its approved effective boundary.

These outcomes may occur at different times. A request being accepted does not prove payment, and a payment event does not by itself prove that the requested plan change is eligible or effective.

### 35.2 Change command and immutable quote

Every plan-change request must carry a stable idempotency key scoped to tenant, subscription and command type, plus a canonical request fingerprint. The command records the requested target plan/version, requested effective mode, current subscription version, actor, timestamp and policy version. Same key and same fingerprint returns the original outcome; same key with changed target or terms returns a stable conflict. Concurrent changes must serialize or fail on a subscription-version mismatch; do not silently let the last request win.

Before accepting a change that has financial consequences, create an immutable quote containing:
- current subscription and plan-version identity;
- target plan and immutable target price-version identity;
- current billing period boundaries and currency;
- calculation policy/version and effective-time basis;
- line-level charge, credit, tax and rounding components where applicable;
- quote creation/expiry time and a fingerprint of all inputs;
- resulting amount due or credit, clearly distinguished from a settled amount.

A quote is an estimate/offer, not a journal posting, invoice payment, provider capture or entitlement grant. If any pricing input or relevant subscription state changes before confirmation, expire the quote and require a newly calculated quote rather than mutating it.

### 35.3 Upgrade timing models

Support the architecture for two policy choices without selecting one:
1. Immediate upgrade: a new plan phase may become effective only after eligibility checks and any required financial confirmation. If the policy requires a charge, paid entitlements must not widen before the required payment is authoritatively confirmed and reconciled.
2. Period-boundary upgrade: record the accepted target plan/version to take effect at the next approved billing boundary; current entitlements remain tied to the current phase until then.

If immediate access is allowed before collection, that is a credit-risk/business policy and requires explicit approval, limits and audit. It must not emerge accidentally from UI behavior or an optimistic provider response. A timeout after possible capture is UNKNOWN_OUTCOME: do not issue a second charge or activate paid access until reconciliation by the same payment/command identity resolves the result.

### 35.4 Downgrade timing and over-limit state

A downgrade should normally be scheduled at a defined future boundary unless an explicitly approved policy states otherwise. Until the effective timestamp, current plan entitlements remain authoritative. At the boundary, recompute access using the target plan version and current usage.

If existing usage exceeds the new plan's capacity, do not delete customer data or silently choose which resources to disable. Apply an explicitly approved over-limit policy, such as block creation of additional resources while preserving existing data, guided customer remediation, or a separately approved grandfathering window. The selected policy must define which operations remain available, how the customer is notified, and how restoration occurs after usage falls within limits. The default architecture recommendation is fail closed for new over-limit consumption while preserving read/export and remediation capabilities only if explicitly approved.

### 35.5 Proration, credits and billing documents

Proration is a policy-controlled calculation, not a universal formula. The system must support a versioned calculation strategy but must not hard-code whether it uses remaining seconds, days, billing-cycle fractions, unused prepaid value, or another basis. Define rounding at currency minor-unit precision and persist the exact inputs and calculation output for audit/reproduction.

Potential financial outcomes include:
- incremental charge for an upgrade;
- credit balance or credit note for a downgrade;
- no immediate financial adjustment with a future-period change;
- tax adjustment where legally required.

Which outcome applies, whether credit is refundable or non-refundable, whether taxes are recalculated, and how partial periods are treated remain OPEN. A credit note is not a cash refund. A refund is a separate approved workflow with provider outcome reconciliation and compensating journal entries. Never delete or edit an issued invoice to represent a plan change; issue a linked adjustment/credit document according to approved accounting policy.

### 35.6 Atomicity and ledger choreography

A confirmed plan change should atomically persist the domain transition, immutable audit record, quote/confirmation reference, invoice or credit-document reference when applicable, balanced subscription journal posting when financially due, and durable outbox event. If payment collection is external, persist the payment intent/outbox first, perform provider I/O outside the database transaction, then reconcile the verified provider outcome in a separate idempotent command. Do not hold a database transaction open across provider network calls.

For an unknown database COMMIT outcome, destroy the uncertain connection and reconcile by the same stable command identity on a fresh connection. For an unknown provider outcome, reconcile by the same provider payment identity; never generate a second payment intent merely because the first response timed out. Commission assessment, commission settlement and commission ledger entries remain entirely outside this choreography.

### 35.7 Entitlement transition and concurrency

The entitlement snapshot must identify the subscription phase and plan version from which it was derived. Publish a new snapshot only after the corresponding change is effective under policy. Use monotonically increasing subscription/entitlement versions and reject stale outbox deliveries or cache writes. A delayed downgrade event must not overwrite a later upgrade; a delayed upgrade event must not restore access after a newer suspension or security restriction.

At the effective boundary, evaluate subscription state, payment status, all independent active holds and current policy under a concurrency-safe tenant-scoped operation. Effective access is the intersection of plan entitlements and all applicable restrictions. Resolving a subscription payment hold cannot clear a commission/security/legal hold.

### 35.8 Required verification scenarios

Before implementation, test: duplicate same-key requests; same key with changed target; concurrent upgrade and downgrade; stale subscription version; quote expiry; price-version change after quote; immediate upgrade with confirmed, failed and unknown payment; scheduled change at exact period boundary; cancellation racing with upgrade; downgrade with usage above new limits; proration rounding at minor-unit boundaries; credit note versus cash refund; duplicate/out-of-order provider events; unknown COMMIT reconciliation; stale entitlement projection; simultaneous commission and subscription holds; tenant isolation; and audit/journal atomicity.

Acceptance requires immutable historical pricing and invoices, deterministic idempotent command outcomes, no paid entitlement before its approved financial gate, no duplicate charge or journal, no cross-domain financial netting, version-fenced entitlement updates and a reproducible quote calculation.

### 35.9 Decisions requiring Founder and finance/legal approval

OPEN decisions include immediate versus period-boundary upgrades; downgrade effective time; whether mid-cycle changes are permitted; proration basis and rounding; refundability and expiry of credits; tax and credit-note treatment; payment due timing; treatment of failed/unknown collection; whether any access is granted before payment; downgrade-over-limit behavior; cancellation interaction; price grandfathering; and applicable invoice/legal requirements. These decisions must be recorded as versioned policy before implementation.

This section is architecture-only. It does not authorize code changes, migrations, provider connections, payment collection, refunds, journal postings, worker/scheduler activation, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 36. Subscription Renewal, Dunning and Payment Recovery Architecture

### 36.1 Independent lifecycle dimensions

Do not compress renewal into a single boolean or infer subscription status from the latest provider response. Maintain distinct, auditable state dimensions:
- subscription lifecycle: active, cancellation-scheduled, cancelled, expired or other explicitly defined domain states;
- invoice lifecycle: draft, issued, due, partially-paid, paid, voided or disputed, subject to approved accounting policy;
- payment attempt lifecycle: created, submitted, pending, succeeded, failed, cancelled or unknown-outcome;
- collection policy lifecycle: not-due, due, retry-scheduled, grace, exhausted or manual-review;
- entitlement state: derived from subscription, invoice/payment facts and independent holds.

Exact state names and transitions require domain review. An invoice being due does not itself prove a payment failed; a timeout does not prove a charge failed; a provider success response does not activate access until authenticated, correlated and reconciled.

### 36.2 Renewal schedule and immutable billing obligation

A renewal obligation must be derived from the subscription's persisted plan/price version and approved billing period. Persist the period start/end, currency, amount, tax components where applicable, invoice identity, policy version and deterministic renewal command identity. Do not recompute a historical invoice from the current catalog price. Price changes apply only according to an approved effective-date/grandfathering policy.

Renewal scheduling must be idempotent. A unique domain key for tenant, subscription, period and renewal type prevents duplicate invoice obligations. The scheduler/worker must claim due work using a durable lease or equivalent concurrency-safe mechanism, with bounded lease duration, fencing token, attempt count and recoverable expiry. No worker is implied to exist by this design.

### 36.3 Payment attempt identity and duplicate-charge prevention

Separate the invoice/renewal obligation from each payment attempt. A payment attempt must have a stable internal ID and immutable reference to invoice, tenant, provider namespace, merchant account, amount, currency and idempotency identity. Retries after a definitive decline may create a new attempt only under approved policy; they must not create a new invoice obligation for the same billing period.

Use provider idempotency keys where supported, derived from a stable internal attempt identity and persisted before external handoff. Reuse the same provider key for retries of the same logical attempt when the provider contract guarantees idempotency. Do not assume every provider offers durable idempotency or identical retention windows; record provider-specific guarantees and limitations. Never create a second logical attempt while the first attempt is pending or UNKNOWN_OUTCOME until reconciliation has established whether the first could have charged.

Provider calls occur outside database transactions. Persist intent and outbox atomically first; then perform the provider handoff. Record request correlation and a privacy-safe response summary. Do not log card data, credentials, access tokens or unnecessary personal data.

### 36.4 Provider event authentication and reconciliation

A provider event is trusted only after cryptographic signature verification (or the provider's documented equivalent), timestamp/replay-window checks, merchant-account binding, environment validation and correlation to the expected internal payment attempt. A typed object or callback parameter is not proof of authenticity.

Persist the provider event inbox identity and canonical payload fingerprint. Same provider namespace/account/event ID with the same fingerprint is a duplicate and must be idempotent. Same identity with changed payload is a security/consistency conflict requiring quarantine and review. Validate tenant, invoice, attempt, amount, currency and expected state before accepting a financial transition.

Out-of-order events must not regress state. A late failure event cannot overwrite a verified success; a late success after a terminal local timeout must enter reconciliation rather than being discarded. Provider query/reconciliation APIs, signed webhooks and settlement reports are distinct evidence sources; their precedence and conflict handling require a provider-specific policy.

### 36.5 Failure classification and retry policy

Classify outcomes before retry:
- definitive decline or provider-confirmed non-capture: may be eligible for a new attempt under approved retry policy;
- transient transport failure before handoff is proven: retry the same persisted attempt only if provider idempotency contract makes this safe;
- timeout/network loss after possible handoff: UNKNOWN_OUTCOME; reconcile using the same attempt/provider key and do not issue a second charge;
- authentication/signature/account/amount/currency mismatch: fail closed, quarantine and alert; no automatic retry;
- provider pending/processing: preserve pending state and poll or await authenticated events under bounded schedule;
- database COMMIT ambiguity: destroy uncertain connection and reconcile durable state using the same command/event identity on a fresh connection.

Retry policy must define eligible error classes, maximum attempts, exponential backoff with jitter, minimum/maximum intervals, total retry horizon, provider rate limits, quiet hours if relevant, and terminal escalation. These values are OPEN; do not invent them. Manual retry must be an audited command and must not bypass UNKNOWN_OUTCOME reconciliation.

### 36.6 Grace, access and restriction policy

Grace is a business policy, not an automatic consequence of a failed payment. Define its start event, duration, eligible failure classes, permitted capabilities, customer notices and terminal outcome. Do not extend grace on every duplicate webhook or retry. Persist a single authoritative grace window per invoice/subscription period with policy version and immutable start/end.

During grace, entitlement behavior must be explicit and capability-specific. If policy permits continued operation, represent it as a bounded grace entitlement state; do not mark the invoice paid or subscription financially settled. At grace expiry, apply only the subscription-billing restriction scope approved by Founder. Commission, security, legal and manual-review holds remain independent. A successful reconciled subscription payment may lift only the matching subscription hold; recompute effective access against all other holds and current subscription facts.

### 36.7 Renewal transaction choreography

A safe future renewal flow is:
1. Identify due subscription period from authoritative database time and immutable subscription/price version.
2. Claim renewal obligation with a lease/fencing token and verify no active unresolved payment attempt.
3. Create or retrieve the unique invoice and payment intent using stable identities.
4. Commit invoice/attempt/outbox intent and audit atomically.
5. Call provider outside the transaction with the persisted provider idempotency key.
6. Store the handoff outcome; if ambiguous, mark UNKNOWN_OUTCOME and reconcile without a new charge.
7. On authenticated, correlated success, atomically allocate payment to invoice, post balanced subscription journal, transition invoice/payment/subscription as policy allows, append audit and outbox.
8. On definitive failure, schedule the next eligible attempt or grace transition under policy; do not post a payment journal.
9. Update entitlement projection through version-fenced, idempotent outbox consumer.
10. Reconcile invoices, attempts, provider events, journal postings and provider settlement reports; surface unresolved differences for manual review.

Every step must be resumable after process crash. The worker must never infer that a provider call did not occur merely because its local response record is missing.

### 36.8 Required verification scenarios

Before implementation, test duplicate scheduler claims; lease expiry and stale worker fencing; concurrent renewals for the same period; price change after invoice issuance; provider idempotency key reuse; provider timeout before/after possible capture; duplicate and conflicting webhook identities; invalid signature, replay, wrong merchant account, wrong amount/currency/tenant; out-of-order success/failure events; pending-to-success and pending-to-failure transitions; late success after grace/hold; database COMMIT acknowledgement loss; worker crash after provider handoff; retry budget exhaustion; manual retry while outcome unknown; partial payment if supported; invoice allocation uniqueness; journal balance and uniqueness; and independent commission/security restrictions.

Acceptance requires at most one invoice obligation per subscription period, no duplicate charge from retry, no paid state from untrusted evidence, no blind retry of unknown outcomes, balanced and unique journal postings, deterministic event replay, bounded dunning, recoverable worker leases and auditable manual intervention.

### 36.9 Decisions and activation gates

Founder/business/finance/legal/provider decisions remain OPEN for: billing interval and renewal anchor; invoice due date; grace duration and permitted features; retry classes/count/backoff/horizon; payment method storage and provider tokenization; provider idempotency guarantees; payment-attempt expiry; dunning notices and channels; taxes/fees/partial payments; manual review thresholds; suspension scope and reactivation policy; settlement reconciliation cadence; data retention; operational alerting and support ownership.

This section is architecture-only. It does not authorize provider selection/connection, payment collection, retry execution, refund, schema/migration, roles/grants/RLS changes, worker/scheduler activation, customer notification, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 37. Subscription Cancellation, Refund and Financial Closure Architecture

### 37.1 Separate customer intent from financial and access outcomes

Cancellation is a versioned domain command, not a direct deletion or an immediate assumption that all obligations are settled. Persist separately:
- cancellation request and its actor, reason category, timestamp and idempotency identity;
- cancellation effective time and whether it is immediate or period-end;
- subscription lifecycle outcome;
- invoice and outstanding-balance state;
- payment/refund/credit state;
- entitlement and restriction state;
- audit and customer-notification obligations.

A cancellation request may be accepted while access remains active through a paid-through date, or may take effect immediately under an approved policy. These outcomes must not be conflated. A pending cancellation must not silently erase an outstanding invoice, commission debt, dispute, or refund obligation.

### 37.2 Cancellation command and race control

The command must carry a stable tenant-scoped idempotency key and canonical payload fingerprint. Same key and same fingerprint returns the original command result; same key with changed reason, effective date or target conflicts. Use subscription version fencing and a row/aggregate lock to serialize cancellation against renewal, plan change, payment success, refund and reactivation.

Define explicit precedence for races:
- cancellation accepted before renewal invoice creation may suppress that renewal only if policy and invoice state permit;
- if an invoice has already been issued, cancellation does not erase it; void/credit treatment requires a separate authorized accounting transition;
- if payment succeeds concurrently, reconcile the payment against the immutable invoice before deciding any refund or credit;
- a late provider success after cancellation must still be recorded and reconciled, not discarded;
- duplicate cancellation commands must not create duplicate refunds, credits, journal postings or notifications.

Every transition must append audit evidence and emit a durable outbox event in the same transaction as its authoritative state change. External provider calls and notifications remain outside the transaction.

### 37.3 Cancellation timing and access policy

The following policy choices remain OPEN: immediate cancellation versus end-of-period cancellation; whether cancellation is reversible before its effective time; treatment of trial periods; renewal cutoff; treatment of unpaid invoices; and whether any unused time produces a credit or refund.

Access must be derived from effective subscription facts and independently evaluated holds. Cancellation scheduled for period end does not itself mean access is already revoked. Effective cancellation must not remove tenant data or prevent lawful export, invoice retrieval, dispute handling or support access where policy requires those capabilities. Any read-only or export window requires explicit product, legal and security approval. No default retention or grace duration is implied here.

### 37.4 Refund, credit and void are different operations

Model distinct financial commands:
- **Void**: cancel an eligible unfinalized invoice/payment authorization according to accounting and provider rules; never rewrite an issued financial record silently.
- **Credit note / account credit**: record a non-cash liability or customer credit under an approved policy; it is not a cash refund.
- **Refund**: initiate a separate provider-side return of captured funds, with its own request identity, provider handoff, result reconciliation and journal postings.
- **Charge reversal / chargeback**: record provider or bank-originated reversal evidence and route it through a dedicated dispute/reconciliation policy; do not treat it as an ordinary customer refund.

Refund eligibility, calculation, deadlines, partial-refund support, fees, tax treatment, original payment allocation and residual balance are OPEN decisions. Do not infer that cancellation automatically entitles a customer to a refund. Never refund more than the reconciled refundable captured amount less prior successful refunds and other approved deductions.

### 37.5 Refund request and provider handoff

A refund request must reference the original settled payment and invoice, tenant, currency, amount, reason category, actor, policy version and stable idempotency identity. Enforce cumulative refund limits while locking the original payment allocation or using an equivalent serializable reservation. Multiple partial refunds must be serialized so concurrent requests cannot exceed the refundable balance.

Persist a refund intent and outbox event atomically before calling a provider. The external call occurs outside the transaction. Use provider idempotency where supported and persist the provider key before handoff. A timeout after possible provider acceptance becomes UNKNOWN_OUTCOME; do not issue another refund request with a new identity. Reconcile the original provider refund intent by its existing key/reference, then record success, definitive failure or manual review.

A refund request is not proof that money was returned. Only authenticated, correlated provider evidence and subsequent reconciliation may move it to a confirmed state. If the provider cannot reliably query refund status, unresolved cases require a documented manual reconciliation path.

### 37.6 Immutable subscription journal treatment

Cancellation, invoice void, credit note, refund, chargeback and payment-fee adjustments must produce explicit balanced journal batches under the approved chart of accounts. Never edit or delete prior journal lines. Correct mistakes with compensating entries linked to the original journal and command. Every batch must balance independently per currency and have a unique source-command identity.

The commission ledger remains separate. Subscription refunds or credits must not reverse commission assessments, commission settlements or customer-order receipts. Conversely, commission adjustments must not alter subscription invoices or subscription refund balances. Any cross-domain consequence must be an explicit, separately authorized policy command with its own identity, audit and accounting treatment.

### 37.7 Financial account closure and tenant data lifecycle

Closing a subscription is not the same as closing a financial account, deleting a tenant or erasing legally retained records. Define separate states and commands for:
- subscription cancellation/expiry;
- tenant operational closure;
- financial account closure after reconciliation;
- data export and retention/legal hold;
- eventual deletion or anonymization where lawful.

Financial closure must verify that all invoices, payments, refunds, credits, chargebacks, disputes and provider events are reconciled; no unresolved UNKNOWN_OUTCOME remains; journal batches balance; and any outstanding receivable/payable is explicitly resolved, transferred or recorded under an approved policy. A zero balance alone is insufficient if provider settlement or dispute evidence remains unresolved.

Do not delete immutable audit/journal evidence to achieve account closure. Retention periods, privacy erasure exceptions, legal holds, tax records and archival access require legal and jurisdiction-specific decisions.

### 37.8 Required verification scenarios

Before implementation, test idempotent cancellation and changed-payload conflict; cancellation/renewal race in both orderings; payment success racing cancellation; late success after cancellation; duplicate refund commands; concurrent partial refunds; cumulative refund cap; refund timeout after provider acceptance; provider duplicate/conflicting refund events; invalid signatures and merchant-account mismatch; credit note versus cash refund accounting; void eligibility; chargeback versus refund separation; compensating journal correctness; per-currency journal balancing; unknown outcome preventing closure; unresolved dispute preventing financial closure; cross-tenant isolation; lost database COMMIT acknowledgement; stale worker fencing; and preservation of commission-ledger independence.

Acceptance requires no silent deletion or rewriting of financial history, no duplicate refund, no refund above the reconciled refundable amount, no financial closure with unresolved outcomes, no access change from an unverified event, and no accidental coupling between subscription billing and commission accounting.

### 37.9 Founder and legal decision register

Founder/finance/legal decisions remain OPEN for cancellation timing, reversal window, refund eligibility and formula, partial refund rules, tax and fee treatment, invoice void/credit-note rules, chargeback handling, outstanding balance collection, paid-through access, post-cancellation read/export capabilities, tenant closure, retention/deletion, financial closure criteria, notification obligations and jurisdictional compliance.

This section is architecture-only. It does not authorize cancellation execution, refund initiation, credit issuance, provider connection, payment operation, ledger posting, schema/migration, worker activation, tenant closure, data deletion, customer notification, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 38. Subscription Financial Reconciliation and Exception Management

### 38.1 Reconciliation is an independent control plane

Reconciliation compares independently persisted business obligations, internal payment attempts, provider transactions/settlements and immutable subscription journal entries. It is not a substitute for provider authentication, payment processing or accounting controls. A successful webhook alone does not prove settlement into the merchant's bank account; a bank settlement line alone does not identify the correct invoice without reliable correlation.

Maintain separate reconciliation dimensions:
- invoice-to-payment allocation;
- payment-attempt-to-provider transaction;
- provider transaction-to-settlement/payout;
- refund intent-to-provider refund and settlement;
- subscription state-to-financial facts;
- journal source command-to-balanced journal batch;
- internal receivable/payable balances-to-approved external statements.

### 38.2 Stable identities and source evidence

Each reconciliation item must retain source namespace, merchant account, environment, currency, provider object ID, internal invoice/payment/refund ID, event identity, source timestamp, ingestion timestamp, amount, status and canonical source fingerprint. Preserve raw provider payload only where legally and operationally necessary, encrypted and access-controlled; otherwise retain a minimized normalized record plus cryptographic digest and retrieval reference.

Never match records solely by amount and approximate timestamp when a stable provider or internal reference exists. Ambiguous matches must be classified as exceptions for review, not silently auto-assigned. Reconciliation must be tenant-safe and merchant-account scoped; provider IDs may not be globally unique across accounts or environments.

### 38.3 Matching and variance classification

Define deterministic matching rules for exact identity first, then explicitly approved fallback keys. Classify at least:
- exact match;
- internal payment with no provider evidence;
- provider capture with no internal payment;
- amount or currency mismatch;
- duplicate provider transaction;
- missing or duplicate invoice allocation;
- refund amount/status mismatch;
- settlement fee or net/gross difference;
- timing/pending settlement;
- reversal, chargeback or dispute;
- journal missing, duplicated or unbalanced;
- stale or conflicting lifecycle state;
- unknown outcome requiring provider query or manual evidence.

A variance must retain its original evidence, classification, first-seen time, latest-seen time, assigned owner/queue, severity, status, resolution command and full audit history. Re-running reconciliation must be idempotent and must not create new financial postings merely because the same mismatch is observed again.

### 38.4 Reconciliation run and snapshot semantics

Each run has a stable run ID, scope, merchant account, period/window, source watermark, policy version, start/end times and completion status. Persist a reproducible snapshot of inputs or immutable references to the exact source records and fingerprints. Late-arriving events must create a subsequent run or controlled delta, never rewrite the historical evidence of a completed run.

Use bounded pagination and provider rate limits. Track incomplete source retrieval explicitly; a partial provider API response must never be labeled a complete reconciliation. Reconciliation workers require durable leases, fencing, bounded retries and observable checkpoints. A stale worker cannot finalize or resolve exceptions owned by a newer lease.

### 38.5 Resolution and journal safeguards

Reconciliation findings do not directly mutate invoices, subscriptions, payment attempts or journals. A resolution is a separate authorized command with stable idempotency identity, canonical fingerprint, actor, evidence, reason and policy version. It may:
- link previously unallocated evidence to an existing transaction;
- correct a non-financial projection from authoritative facts;
- create an approved compensating journal;
- move an item to dispute/manual review;
- record a documented write-off or adjustment only under separately approved accounting authority.

Never edit or delete prior journal lines. Never auto-write-off a difference solely because it is old, small or below a threshold unless an explicit approved policy defines the authority, threshold, account, currency and audit requirements. A journal correction must be balanced and linked to the original source and variance.

### 38.6 Operational queues and escalation

Define severity and response ownership for unresolved captures, unexplained settlement differences, duplicate charges, missing refunds, amount/currency mismatches, invalid provider signatures, unbalanced journals and aged UNKNOWN_OUTCOME cases. Queue states should distinguish new, investigating, waiting-provider, waiting-customer, resolved and escalated. Every manual action is attributable and auditable.

Alerting thresholds, service-level objectives, staffing, support hours and escalation routes are OPEN operational decisions. Avoid exposing sensitive payment details in alerts; use internal references and least-privilege access. A dashboard is a projection, not the authoritative financial record.

### 38.7 Access control, privacy and audit

Only designated finance/reconciliation roles may view sensitive financial evidence or issue resolution commands. Separate read, annotate, resolve, approve and execute permissions; high-risk journal adjustments and write-offs require maker-checker approval where policy mandates. Tenant-facing support access must be constrained to authorized tenant scope and minimized data.

Record who accessed or changed exception status, what evidence was considered, the prior and resulting values, approval chain and command identity. Protect provider credentials and personal/payment data; do not store PAN/CVV or raw authentication secrets. Retention and deletion must follow approved legal policy without erasing required immutable financial/audit evidence.

### 38.8 Required verification scenarios

Before implementation, test incomplete provider pagination; repeated identical runs; late-arriving capture/refund/chargeback; duplicate provider object IDs across merchant accounts; exact and ambiguous matching; amount/currency mismatch; source outage; stale watermark; provider rate limiting; worker lease expiry and stale fencing; concurrent exception resolution; replayed resolution command; same key changed fingerprint; manual write-off approval; balanced compensating journal; no journal mutation from observation alone; tenant isolation; access-role separation; and reproducibility of historical runs.

Acceptance requires complete-source status to be explicit, deterministic matching, no silent auto-resolution of ambiguous evidence, no financial mutation from reconciliation observation, balanced audited corrections, and reproducible exception history.

### 38.9 Decisions and authorization boundary

Founder/finance/legal/provider decisions remain OPEN for reconciliation frequency, source-of-truth precedence, match fallback rules, materiality thresholds, exception aging, write-off authority, maker-checker thresholds, alert severity, operational ownership, data retention and regulatory reporting.

This section is architecture-only. It does not authorize provider access, bank connectivity, financial reconciliation execution, write-offs, journal postings, schema/migration, roles/grants/RLS changes, worker activation, customer communication, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 39. Subscription Billing Security, Authorization and Abuse Controls

### 39.1 Trust boundaries

Treat browser/mobile clients, tenant administrators, platform operators, background workers, payment providers, webhook endpoints and internal billing services as separate trust zones. Client-supplied plan IDs, prices, amounts, tenant IDs, invoice states, payment outcomes, entitlement claims and timestamps are untrusted input. The server derives tenant scope from authenticated principal and authorized membership; it never trusts a tenant identifier supplied only in request data.

Provider events are untrusted until signature verification, merchant-account/environment validation, replay checks and correlation succeed. Internal worker messages are also untrusted unless authenticated and authorized under a dedicated machine identity with bounded scope.

### 39.2 Authentication and authorization

Every billing command must require an authenticated principal and an explicit permission check for the target tenant and operation. Distinguish tenant owner, billing administrator, finance operator, support read-only, platform finance approver, reconciliation operator and machine worker capabilities. Exact role names and permission mapping remain OPEN and must align with the repository's canonical identity/membership model before implementation.

Enforce object-level authorization for every invoice, payment, refund, subscription, event and reconciliation record. Do not infer authority from possession of an opaque ID. Cross-tenant access must fail closed and must not reveal whether another tenant's financial object exists. Platform-wide privileges require separate authorization, reason capture and audit.

### 39.3 Pricing and command integrity

All amounts, currency, tax components, plan entitlements and price versions are computed or validated server-side from immutable published catalog versions. Reject client attempts to override authoritative totals or downgrade an invoice amount. Use integer minor units or an explicitly defined decimal representation with currency exponent rules; floating-point arithmetic is prohibited for financial amounts.

Every state-changing billing command uses a stable idempotency identity, canonical payload fingerprint, tenant scope, actor identity and policy version. Same key with changed payload is a conflict. Apply request size limits, schema validation, rate limits and replay protection. Avoid exposing internal provider keys, raw payloads or detailed security failure reasons to untrusted clients.

### 39.4 Secrets and payment data

Provider credentials must be stored in an approved secret-management boundary, never in source control, client bundles, ordinary logs, architecture documents or tenant-readable settings. Rotate and revoke credentials through an audited operational process. Separate credentials by environment and merchant account; test credentials must not authorize live charges.

Use provider-hosted/tokenized payment collection where possible. Do not store primary account numbers, CVV/CVC, PIN data or raw payment authentication secrets. Store only provider tokens/references and minimum metadata required for reconciliation, subject to provider contract and legal review. Protect tokens as secrets and prevent them from being exposed in URLs, analytics, crash reports or support exports.

### 39.5 Webhook endpoint hardening

Webhook ingress must validate provider signature over the exact raw request bytes according to provider specification, enforce timestamp/replay window, merchant account and environment, and cap body size. Parse only after signature validation where required by the provider's scheme. Persist verified event identity/fingerprint before acknowledging durable acceptance. Return provider-compatible responses without leaking tenant or financial details.

Do not use webhook delivery as the sole mechanism for final settlement reconciliation. Duplicate delivery must be safe; invalid signatures must not mutate financial state; same event identity with changed content must be quarantined. Key rotation and overlapping verification keys require explicit provider-specific policy.

### 39.6 Least privilege for workers and data access

Schedulers and workers receive dedicated machine identities and narrowly scoped database privileges. They must not inherit broad application or owner roles. Claim, renew, complete, retry, dead-letter and reconciliation transitions require lease-token fencing and explicit function/table grants. A worker must not be able to alter immutable ledger history, bypass tenant isolation or initiate arbitrary refunds.

Use row-level security or equivalent tenant enforcement consistently, including background jobs and administrative paths. Security-definer functions require fixed safe search paths, minimal execute grants, explicit tenant derivation and documented ownership. Migration and role/grant design require a separate review and approval; this section creates none.

### 39.7 Abuse detection and operational safeguards

Apply tenant- and actor-scoped rate limits to quote generation, checkout initiation, payment-method changes, cancellation, refund requests, webhook retries where exposed, and support actions. Detect repeated failed payment attempts, idempotency-key conflicts, anomalous refund velocity, mismatched merchant accounts, signature failures and unusual privilege use.

High-risk actions may require step-up authentication, cooling-off period or maker-checker approval under approved policy. Do not lock a tenant solely from an unverified payment event or noisy signal. Security restrictions remain independent from subscription and commission restrictions and must be explainable through an audited reason code.

### 39.8 Security logging and incident response

Log security-relevant command identity, actor, tenant scope, authorization decision, provider event reference, correlation ID, outcome and reason code. Exclude credentials, payment secrets, raw authentication headers and unnecessary personal data. Protect logs from unauthorized modification and define retention/access policy.

Define incident procedures for leaked provider credentials, forged/replayed webhook, cross-tenant disclosure, duplicate charge/refund, compromised worker identity, journal tampering attempt and unauthorized plan/price change. Procedures must include containment, credential revocation, evidence preservation, reconciliation, customer/regulatory notification assessment and controlled recovery. Ownership and response targets remain OPEN.

### 39.9 Required verification scenarios

Before implementation, test tenant-ID spoofing; cross-tenant object enumeration; membership revocation during billing command; role downgrade during session; unauthorized refund/cancel/price publication; client amount tampering; currency exponent/overflow boundaries; idempotency fingerprint mismatch; webhook invalid signature/replay/wrong account/wrong environment; secret leakage in logs; worker over-privilege; stale lease token; RLS bypass attempts; security-definer search-path safety; rate-limit evasion; maker-checker separation; and audit completeness under database failure.

Acceptance requires server-derived tenant scope, deny-by-default authorization, no client authority over financial facts, protected provider secrets, no sensitive payment data storage, authenticated webhook evidence, least-privilege workers and complete security auditability.

### 39.10 Approval boundary

Founder/security/legal/provider decisions remain OPEN for canonical role mapping, step-up authentication, refund approval thresholds, rate limits, webhook replay window, secret-management provider, token retention, incident severity and notification obligations, log retention, worker identity and database grant design.

This section is architecture-only. It does not authorize credential creation/rotation, provider connection, payment operations, role/grant/RLS changes, migration, worker activation, security policy deployment, production enforcement, release or deployment. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 40. Billing Architecture Readiness, Release Gates and Founder Decision Register

### 40.1 Readiness is evidence-based, not document-count based

Completing architecture sections does not establish implementation readiness, operational readiness, financial correctness or permission to launch. Readiness must be assessed against traceable evidence: approved policies, reviewed designs, implemented controls, reproducible tests, operational ownership, provider certification and production safeguards. A checklist item without evidence remains NOT VERIFIED.

Maintain separate statuses for architecture drafted, architecture reviewed, Founder-approved policy, implementation authorized, implementation complete, security reviewed, finance/legal reviewed, test evidence accepted, operationally ready and production release approved. No status automatically implies the next.

### 40.2 Required architecture baselines

Before implementation authorization, consolidate and resolve:
- canonical tenant/principal/membership authorization model;
- subscription cardinality and lifecycle state machine;
- published plan/price versioning and effective-date policy;
- entitlement catalogue, limits, metering and over-limit behavior;
- invoice identity, numbering, period and tax policy;
- subscription journal chart of accounts and balancing rules;
- payment provider trust boundary, event inbox and idempotency guarantees;
- renewal, dunning, grace and cancellation policies;
- refund, credit, chargeback and dispute treatment;
- commission/subscription financial separation and any explicit cross-domain rules;
- worker/outbox identities, leases, privileges and recovery;
- reconciliation, exception ownership and closure criteria;
- retention, privacy, legal invoice and customer notification requirements.

Conflicts between sections or existing repository contracts must be resolved in a versioned decision record before implementation. Do not silently choose a policy merely to make a workflow executable.

### 40.3 Implementation authorization packet

Any request to implement must identify exact repository, branch, base commit, scope, files/modules, migration range, API surface, provider/environment, test plan, rollback plan and explicit exclusions. It must also state whether authorization covers code only or separately includes schema/migrations, role/grant/RLS changes, provider sandbox access, live provider access, worker activation, financial operations, customer communications, deployment or release.

A broad statement such as "start implementation" must not be interpreted as authorization for live payments, refunds, provider credentials, production workers or deployment. Each high-impact capability requires explicit permission at its boundary.

### 40.4 Minimum verification and review gates

Before any production consideration, require:
1. Static/source review against approved architecture and threat model.
2. Unit and property-based tests for state transitions, money arithmetic, idempotency and journal balance.
3. Real database integration tests for transaction isolation, RLS, locking, uniqueness, lost COMMIT acknowledgement and worker lease fencing.
4. Provider sandbox contract tests for authentication, idempotency, timeout, duplicate/out-of-order events, refunds and reconciliation.
5. Cross-tenant and privilege-boundary security tests.
6. Failure-injection tests for process crash before/after handoff, database outage, queue duplication and provider unavailability.
7. Migration forward/rollback or safe-recovery review with data-volume and lock assessment.
8. Observability, alerting, runbooks, support ownership and incident response evidence.
9. Finance/legal review of invoice, tax, refund, retention and jurisdiction-specific obligations.
10. Independent final integrated audit with exact commit, test-run IDs, migration state, workflow evidence and unresolved findings.

A green CI result alone is insufficient. A successful sandbox payment alone is insufficient. A source-level design or mock test alone is insufficient.

### 40.5 Rollout and containment strategy

If separately authorized after all gates, use a staged rollout: isolated development, provider sandbox, internal controlled test tenant, limited non-production pilot, then explicitly approved production cohort. Each stage requires entry/exit criteria, data isolation, monitoring, rollback/containment and a named owner. Do not activate automated renewals, retries, refunds or suspension globally by default.

Feature flags must default off for unapproved financial automation. A kill switch must stop new handoffs without deleting pending intents or suppressing reconciliation. In-flight unknown outcomes must remain visible and recoverable. Rollback must not reverse immutable journal history or create duplicate provider operations.

### 40.6 Operational ownership and service objectives

Assign accountable owners for billing policy, provider integration, finance reconciliation, security incidents, worker operations, customer support and legal/privacy obligations. Define service objectives for renewal processing, webhook ingestion, unknown-outcome resolution, reconciliation completion, exception aging and customer response. Targets, staffing and support hours are OPEN and require explicit approval.

Operational dashboards are derived views. The authoritative record remains the immutable domain, event, invoice and journal data. Every manual intervention must be attributable, reasoned, idempotent where applicable and independently auditable.

### 40.7 Consolidated Founder decision register

The following remain unresolved and require explicit Founder direction, with finance/legal/security/provider input where appropriate:
- subscription count/cardinality per tenant and billing account ownership;
- plan names, price, currency, billing interval, tax and grandfathering;
- trial, prepayment and access-before-payment rules;
- quotas, usage metering, reset windows and over-limit behavior;
- upgrade/downgrade timing and proration;
- renewal anchor, invoice due date, retries and grace duration;
- payment provider, merchant account, idempotency and settlement evidence;
- cancellation timing, unused value, refund/credit/void rules;
- chargeback, dispute, write-off and outstanding balance handling;
- entitlement behavior under each independent hold;
- customer notifications, data retention, export and deletion;
- worker privileges, operational ownership, alerting and escalation;
- legal jurisdiction, tax invoices and regulatory obligations;
- exact implementation scope and separately authorized operational capabilities.

No financial values, timelines, retries, access exceptions or legal conclusions are invented by this design.

### 40.8 Current disposition

Sections 26–40 are architecture proposals and repository observations with explicitly bounded evidence. They do not collectively constitute Founder approval, implementation authorization, provider selection, payment authorization, migration approval, role/grant/RLS approval, worker activation, customer onboarding, production enforcement, release or deployment. All unresolved policies remain OPEN; this document remains DRAFT — NOT APPROVED — DESIGN ONLY.

The next action requiring Founder input is to review and decide the policy items in section 40.7. Until then, architecture work may continue only where it does not presuppose those decisions; implementation and operational activation remain blocked.

## 41. Integrated Architecture Audit — Sections 26–40

### 41.1 Audit scope and evidence boundary

This review covers the structure and cross-section consistency of sections 26–40 in this document at the reviewed source revision. It checks stated transaction boundaries, commission/subscription separation, lifecycle and financial controls, provider trust, reconciliation, security and approval gates. It is a document-level architecture audit, not a fresh exhaustive source-code audit of every repository caller, migration, database object or deployed environment.

The reviewed document revision is R0.2.0. The exact reviewed source commit before this audit entry is `49f4cf87042c161359b853634d0ed5c57066fa1e`. Findings inherited from earlier source inspections remain bounded by the paths and tests explicitly named in their respective sections. No new runtime test or PostgreSQL/provider experiment is claimed here.

### 41.2 Cross-section consistency findings

**A. Transaction and ambiguous-outcome handling — CONSISTENT, IMPLEMENTATION GAP OPEN.** Sections 26–28 distinguish SQLite memory/audit behavior from PostgreSQL pooled transaction behavior and identify COMMIT ambiguity as a separate outcome from definitive rollback. Sections 35–38 consistently require stable command/provider identities, fresh-connection reconciliation for uncertain PostgreSQL outcomes, and no blind replay or duplicate external handoff. Section 41 does not infer that the proposed recovery behavior has been implemented.

**B. Commission and subscription financial separation — CONSISTENT.** Sections 30–31 distinguish seller-asserted customer payment, commission assessment/settlement and the commission ledger from subscription invoices, payment attempts, refunds and the proposed subscription journal. Sections 32 and 37–38 preserve that separation. The 24-hour commission suspension-evaluation clock is not a subscription invoice due date, renewal interval or grace period. No automatic cross-ledger netting is authorized.

**C. Subscription lifecycle and entitlement behavior — CONSISTENT AT POLICY-DRAFT LEVEL.** Sections 33–36 distinguish subscription state, immutable plan/price snapshots, entitlements, plan changes, renewal invoices and payment attempts. Sections 35–37 correctly keep requested, accepted/scheduled, financially settled and effective access outcomes separate. Independent commission, security, legal and manual holds are not cleared merely by subscription payment.

**D. Provider trust and financial evidence — CONSISTENT.** Sections 28, 31 and 36–39 do not treat a typed event or webhook as authenticated evidence. Signature/account/environment/replay validation, immutable event identity, payload fingerprinting, amount/currency correlation and settlement reconciliation remain required. Provider success, invoice settlement and bank payout are not treated as interchangeable facts.

**E. Cancellation, refund and reconciliation — CONSISTENT.** Section 37 distinguishes void, credit, refund and chargeback; section 38 treats reconciliation as observation and exception management rather than an implicit financial mutation. Corrections require separately authorized commands and balanced compensating journal entries. A refund request is not a confirmed refund.

**F. Security and authorization — CONSISTENT, CANONICAL ROLE MAPPING OPEN.** Section 39's proposed capabilities are explicitly not canonical repository roles. It requires mapping to the existing principal/membership model before implementation and keeps least-privilege worker grants, RLS and secret-management as approval-gated work.

**G. Approval and release governance — CONSISTENT.** Sections 26–40 repeatedly preserve DRAFT / NOT APPROVED / DESIGN ONLY and HOLD boundaries. Section 40 correctly states that architecture completeness, green CI, sandbox success or a document count does not itself grant implementation or production permission.

### 41.3 Findings requiring closure before implementation

1. **Canonical identity and tenant authorization:** reconcile the proposed billing roles and machine identities with the repository's actual principal, membership, tenant-context and platform-operator model. The role names in section 39 are capability concepts, not approved role definitions.
2. **Transaction owner remediation:** close every material owner in the section 27 matrix, including COMMIT/BEGIN/ROLLBACK disposal behavior, stable command identity, read-back/reconciliation and caller replay safety. Selected-caller audits in sections 28–29 are not proof that all repository callers are closed.
3. **Commission suspension worker:** section 30 records a durable but dormant outbox and missing separately provisioned worker privilege path in the reviewed tree. Do not treat section 39's generic least-privilege worker design as evidence that the commission worker exists or is authorized.
4. **Subscription billing persistence:** the reviewed subscription/payment adapters remain dormant and the subscription journal/schema/provider integration is not established as active. A balanced chart of accounts, journal schema, invoice identity and payment allocation rules still require a consolidated design and approval.
5. **Command and event identity catalogue:** define one canonical registry of idempotency scope, canonical fingerprint rules, provider event identity, retention window, result replay semantics and conflict handling. The same principle appears across sections, but per-command contracts must be normalized before implementation.
6. **Lifecycle transition catalogue:** consolidate subscription, invoice, payment attempt, collection/grace, cancellation, refund, dispute and entitlement transitions into one authoritative transition matrix with guards, actors, emitted events and terminal/unknown states. Current sections are conceptually aligned but distributed.
7. **Financial policy decisions:** Founder/finance/legal must decide price publication, billing period, tax, proration, renewal due date, retry and grace policy, cancellation timing, refunds/credits, chargebacks, write-offs, retention and jurisdictional invoice obligations.
8. **Provider-specific contract:** provider choice, merchant-account topology, idempotency guarantees, webhook signature scheme, event ordering, refund query capability, settlement evidence and rate limits remain unresolved. Generic architecture cannot replace a provider contract review.
9. **Operational ownership:** name accountable owners and service objectives for dunning, unknown outcomes, reconciliation exceptions, manual financial approvals, security incidents and customer support before any operational activation.
10. **Verification evidence:** required PostgreSQL integration, provider sandbox, fault-injection, cross-tenant security, money arithmetic, journal-balance and end-to-end worker tests are specifications only. They have not been established as passing by this document audit.

### 41.4 Structural/documentation corrections

- Revision metadata was stale at R0.1.0 despite the document having grown through section 40; this integrated audit advances the document label to R0.2.0.
- Sections 26–40 have sequential top-level numbering with no duplicate section number detected in the reviewed document.
- Each reviewed section retains the draft/non-authorization boundary. The document header remains DRAFT — NOT APPROVED — DESIGN ONLY and Release status HOLD.
- Repeated controls such as idempotency, unknown outcomes, tenant isolation and outbox atomicity are intentional cross-cutting invariants, but implementation should consume a single canonical contract rather than independently reimplementing slightly different versions in each subsystem.

### 41.5 Integrated audit disposition

**Architecture consistency:** PASS WITH OPEN ITEMS. No direct cross-section contradiction was identified in the reviewed sections 26–40. The major domain boundaries are aligned: SQLite versus PostgreSQL transaction semantics; commission versus subscription finance; invoice versus payment attempt versus provider settlement; subscription access versus independent holds; and cancellation versus refund/credit/void/chargeback.

**Implementation readiness:** NOT READY. The unresolved items in section 41.3 are material dependencies, not cosmetic documentation tasks.

**Runtime/test readiness:** NOT VERIFIED BY THIS AUDIT. No test execution, database experiment, provider test, worker activation or production evidence is claimed.

**Founder approval:** PENDING. No policy in sections 26–41 is promoted to an approved commercial or financial rule by this audit.

**Authorization:** HOLD. This audit authorizes no source-code changes, tests or migrations, schema/role/grant/RLS changes, provider connection, payment/refund/settlement, worker/scheduler activation, customer communications, production enforcement, merge, release or deployment.

### 41.6 Next safe sequence

Continue architecture-only work in this order:
1. Produce a canonical domain glossary and state-transition matrix for subscription, invoice, payment attempt, collection, entitlement, cancellation and refund.
2. Produce a single command/event idempotency catalogue with exact identity scope and unknown-outcome recovery rules.
3. Produce a dependency/ownership matrix linking each open policy to the responsible Founder, finance, legal, security or engineering decision.
4. Reconcile these artifacts against the repository's current source and migration evidence without modifying runtime code.
5. Present only the consolidated Founder decisions that block implementation; do not ask for approval on routine documentation steps.

Implementation and operational activation remain blocked until separately and explicitly authorized by the Founder.

## 42. Canonical Billing Glossary and Domain State-Transition Matrix

### 42.1 Purpose and authority

This section consolidates terminology and candidate state boundaries used across sections 31–41. It is a normalization artifact, not a replacement for approved domain policies or provider-specific contracts. Where a state name or transition differs from an existing source contract, the existing source must be inspected and a versioned decision recorded before implementation. No state label in this section is approved for runtime use merely by appearing here.

### 42.2 Canonical domain glossary

| Term | Canonical meaning | Must not be confused with |
|---|---|---|
| Plan | A product packaging definition and entitlement catalogue entry. | A price, subscription, invoice or payment. |
| Price version | Immutable commercial terms effective for a defined publication/effective period, including currency and billing interval. | The mutable current catalog display value. |
| Subscription | Tenant's versioned agreement to a plan and billing cadence. | Tenant account, invoice or payment method. |
| Subscription period | The immutable start/end interval to which a subscription charge and entitlement evaluation relate. | A fixed number of days unless the approved interval policy explicitly defines that. |
| Quote | A time-bounded calculation of proposed commercial terms. | Issued invoice, payment authorization or entitlement grant. |
| Invoice | A durable financial demand/obligation with immutable issued terms and lifecycle. | Payment attempt, provider event or journal. |
| Payment attempt | One logical attempt to collect an invoice amount through a payment method/provider. | The invoice itself or proof of settlement. |
| Provider event | A provider-originated message with authenticated source identity and payload fingerprint after trust checks. | A financial journal entry or proof of bank payout. |
| Payment allocation | The controlled application of a confirmed payment amount to an invoice or receivable. | Provider authorization or settlement payout. |
| Settlement | Reconciled transfer/payout evidence from a provider or financial institution under a defined source policy. | A webhook or invoice-paid flag alone. |
| Subscription journal | Immutable, balanced accounting entries for subscription receivables, collections, refunds, credits and reversals. | Commission ledger, invoice status or audit log. |
| Commission ledger | Separate immutable record of commission assessments, adjustments and verified settlements. | Subscription receivable/payable or seller's customer receipts. |
| Entitlement | A capability/limit resolved from subscription, plan version, usage and policy. | Payment status or a restriction hold. |
| Restriction hold | An independent reasoned restriction such as commission, security, legal or manual review. | Subscription cancellation or an invoice state. |
| Grace period | A policy-bounded collection interval with explicitly defined access behavior. | Payment success or invoice settlement. |
| Refund | A separate request and provider-side return of previously captured funds. | Credit note, void, chargeback or cancellation. |
| Credit note/account credit | An accounting credit under approved policy. | Cash returned to the original payment instrument. |
| Void | Cancellation of an eligible unfinalized invoice/authorization under accounting/provider rules. | Rewriting an issued invoice or refunding captured funds. |
| Chargeback/reversal | A provider/bank-originated reversal or dispute flow. | Ordinary customer-requested refund. |
| Reconciliation exception | A classified mismatch between internal records and external evidence. | An automatic permission to mutate financial records. |
| UNKNOWN_OUTCOME | A durable state where an external/database operation may have taken effect but authoritative confirmation is unavailable. | Failed, declined, rolled back or safe-to-retry. |

### 42.3 Candidate state domains and transitions

The following matrix separates aggregates. Exact enum values, terminal states, transition guards and event names require implementation-level contract review.

| Aggregate | Candidate progression | Guard / invariant |
|---|---|---|
| Subscription | pending → active → cancellation_scheduled → cancelled / expired | Activation requires the approved activation gate; cancellation timing is policy-driven; historical periods remain immutable. |
| Plan change | requested → quoted → accepted/scheduled → effective / rejected / expired | Quote fingerprint and expiry validated; effective change is version-fenced and cannot rewrite issued invoices. |
| Invoice | draft → issued → due → paid / partially_paid / voided / disputed | Issued terms immutable; payment allocation is bounded by outstanding amount; dispute is not equivalent to paid. |
| Payment attempt | created → submitted → pending → succeeded / failed / cancelled / unknown_outcome | Provider handoff identity persists before network call; unknown outcome blocks blind duplicate attempts. |
| Collection | not_due → due → retry_scheduled / grace → recovered / exhausted / manual_review | Retry/grace policy versioned; duplicate events do not extend deadlines; definitive failure differs from timeout. |
| Refund | requested → reserved → submitted → pending → succeeded / failed / unknown_outcome / review_required | Cumulative refundable balance locked/reserved; provider result authenticated and reconciled; no duplicate handoff. |
| Credit | proposed → approved → posted / rejected | Credit is not cash; posting requires separate authority and balanced journal. |
| Reconciliation exception | detected → investigating → waiting_external / escalated → resolved / accepted_variance | Observation alone never posts money; resolution command is idempotent, authorized and evidence-linked. |
| Entitlement projection | pending → current / stale → recomputed | Derived from authoritative subscription, payment, usage and hold facts; version-fenced; never the sole financial source of truth. |
| Restriction hold | proposed → active → released / expired | Hold type, scope, actor, reason and policy are explicit; resolving one hold does not clear another. |

### 42.4 Cross-aggregate transition rules

1. A quote may create an invoice only through an authorized acceptance/issuance command; quote expiry or price-version change invalidates the old quote according to policy.
2. Invoice issuance creates a financial obligation; it does not prove payment, provider capture or entitlement activation.
3. Payment-attempt success must be authenticated and correlated before payment allocation. Invoice paid status and journal posting must be atomic or recoverable through an explicitly designed outbox/saga.
4. Provider authorization, capture, settlement/payout and invoice allocation remain separate facts. Provider-specific contracts determine which evidence can authorize each transition.
5. Subscription activation/renewal and entitlement updates must use the approved financial/access gate. A payment event must not directly clear commission, security, legal or manual holds.
6. Cancellation changes subscription lifecycle according to its effective-time policy; it does not erase invoices, payments, journal entries, commission obligations or disputes.
7. Refund success creates a compensating financial effect linked to the original payment; it does not rewrite the original payment or automatically reinstate a cancelled subscription.
8. Chargeback/reversal events enter their dedicated dispute/reconciliation path; they must not be silently mapped to ordinary refund or cancellation.
9. Reconciliation may identify a correction but cannot itself mutate an invoice, payment or journal. A separate approved resolution command is required.
10. Every command and event consumer must define duplicate replay, changed-payload conflict, out-of-order delivery, stale version, timeout/unknown outcome and tenant isolation behavior.

### 42.5 Invariants shared across all aggregates

- Every tenant-owned object is scoped from authenticated principal/membership or a trusted machine identity, never solely from client-supplied tenant ID.
- Financial amounts use integer minor units or an explicitly approved exact-decimal model; currency exponent and rounding are explicit.
- Issued invoices and posted journal entries are immutable; corrections use linked compensating records.
- Idempotency identity is scoped to a documented command/provider namespace and bound to a canonical payload fingerprint.
- An unknown outcome is not a failure and is not permission to retry with a new identity.
- Provider I/O, email and other external side effects do not execute inside a transaction callback that may be replayed.
- Database state transition, audit and outbox intent are atomic where they share a database boundary; external delivery is separately idempotent and recoverable.
- Entitlement is a derived capability decision; financial facts and independent restriction holds remain authoritative.
- Commission accounting and subscription billing accounting remain separate unless a separately approved explicit cross-domain journal/command is designed.
- No state transition is activated merely because its architecture is documented.

### 42.6 Unresolved semantics

The following cannot be finalized by this glossary: exact state enum spellings; whether partial payment is supported; invoice due-date semantics; authorization-versus-capture model; payment allocation order; grace and retry timing; subscription cardinality; immediate versus period-end cancellation; refund/credit/void eligibility; chargeback accounting; settlement source precedence; terminal/manual-review states; entitlement behavior during dispute; and data retention. These require Founder and relevant finance/legal/provider decisions.

### 42.7 Verification obligations

Before implementation, convert each row into transition tests that prove allowed and rejected edges, authorization, audit/outbox atomicity, idempotent replay, changed-fingerprint conflict, out-of-order event handling, concurrency/version fencing, lost-COMMIT recovery, journal balance, tenant isolation and projection rebuild. Include model/property-based tests for prohibited transitions and invariant preservation across random event orderings. These are test requirements, not evidence that tests have been run.

### 42.8 Status and authorization boundary

This canonical glossary and matrix are DRAFT — NOT APPROVED — DESIGN ONLY. They do not authorize enum/API/schema changes, migrations, roles/grants/RLS changes, provider integration, payment/refund operations, worker activation, customer communication, production enforcement, release or deployment.

## 43. Canonical Command, Event Identity and Idempotency Catalogue

### 43.1 Identity contract

Every state-changing command and externally delivered event must declare an identity contract before implementation. The contract records: identity owner; namespace; tenant or merchant-account scope; stable key source; canonical payload fields; fingerprint algorithm/version; retention and uniqueness horizon; exact replay response; changed-payload conflict; concurrent-claim behavior; unknown-outcome recovery; and audit/outbox effects.

An idempotency key is not a substitute for authorization, business uniqueness, optimistic concurrency, provider idempotency or financial constraints. Each control addresses a different failure mode and may be required simultaneously.

### 43.2 Canonical identity categories

| Operation category | Candidate stable identity scope | Canonical payload fields to bind | Required replay behavior |
|---|---|---|---|
| Subscription create | Tenant + caller command key | Plan/price version, billing account, requested start, actor | Same key/fingerprint returns original subscription result; changed payload conflicts. |
| Plan change / quote acceptance | Tenant + change command key | Subscription ID/version, target plan/price version, effective timing, quote fingerprint | Exact replay returns same change; stale version or changed target conflicts. |
| Renewal invoice creation | Tenant + subscription + immutable period + renewal kind | Subscription version, period boundaries, price version, currency, amount/tax snapshot | Unique invoice obligation; repeated scheduler execution returns same invoice. |
| Payment attempt creation | Tenant + invoice + internal attempt ID | Amount, currency, provider namespace/account, payment method token reference, attempt policy | Same attempt returns existing handoff state; unresolved attempt blocks a second logical attempt. |
| Provider payment request | Provider namespace + merchant account + persisted provider idempotency key | Internal attempt ID, amount, currency, invoice reference | Reuse only under documented provider guarantee; timeout is UNKNOWN_OUTCOME, not a new key. |
| Provider event ingestion | Provider namespace + merchant account + environment + provider event ID | Canonical authenticated event payload, event type, referenced object, amount/currency | Same fingerprint is duplicate; same identity with changed fingerprint is quarantined conflict. |
| Payment allocation | Tenant + confirmed payment identity + invoice allocation identity | Invoice ID, payment ID, amount, currency, allocation order/policy | Exact replay returns same allocation; cumulative allocation cannot exceed applicable amount. |
| Refund request | Tenant + original payment + caller refund command key | Amount, currency, reason, original payment, policy version | Same request returns original refund; changed amount/reason conflicts; concurrent requests reserve balance atomically. |
| Provider refund request | Provider namespace + merchant account + refund attempt key | Internal refund ID, original provider payment ID, amount, currency | Same provider request identity is reconciled; no new request while outcome unknown. |
| Cancellation | Tenant + subscription + cancellation command key | Subscription version, reason category, requested effective time | Exact replay returns same scheduled/effective outcome; changed terms conflict. |
| Credit/void/chargeback resolution | Tenant + source document/event + resolution command key | Source ID, action type, amount/currency if applicable, reason, approval | Each distinct authorized resolution has one immutable result and linked journal effect. |
| Reconciliation run | Source account + period/window + run command identity | Source watermark, scope, policy version, source completeness | Repeat run is reproducible or creates a controlled delta; no duplicate financial posting. |
| Reconciliation resolution | Tenant/merchant account + exception ID + resolution command key | Resolution type, evidence references, target records, approval | Exact replay returns same resolution; conflicting resolution requires explicit supersession workflow. |
| Entitlement projection | Tenant + aggregate version + projection type | Subscription/hold/usage source versions, policy version | Reprocessing same source versions is a no-op; stale projection cannot overwrite newer state. |
| Commission payment receipt | Tenant + order + seller-supplied idempotency key | Order ID, key, expected order identity | Preserve existing order/key matching rules; seller assertion remains distinct from bank verification. |
| Commission assessment/adjustment/settlement | Existing commission domain identity and explicit command identity | Order/dispute/payment-submission identity, amount, currency, adjustment reason | Keep commission keys and journal/ledger effects separate from subscription billing keys. |

This table proposes identity scopes, not new database constraints. Each row must be reconciled with existing source contracts before implementation.

### 43.3 Canonical fingerprint rules

A fingerprint must be calculated from a versioned canonical representation, not raw JSON serialization or client-supplied hash. The canonicalization specification must define:
- field inclusion and exclusion;
- normalized identifiers and enum values;
- exact monetary representation and currency;
- timestamp/time-zone normalization;
- null versus omitted field semantics;
- array ordering where order is meaningful;
- Unicode/text normalization where text is part of identity;
- algorithm and canonicalization version;
- treatment of secret/token references without storing secret material.

The fingerprint must bind every field whose change would alter the business meaning of the command. Server-derived fields (authenticated tenant, actor, provider account, price version and policy version) must be included where they constrain the operation. Do not include ephemeral transport metadata that may differ on a legitimate retry.

### 43.4 Claim, execute and result persistence

For database-backed commands, the idempotency claim, authoritative domain transition, audit record, durable result and outbox intent should commit atomically where they share a database. A concurrent request with the same identity must wait, return the committed result, or receive a bounded in-progress response; it must not execute a second business effect.

For provider handoffs, persist the internal operation and provider idempotency identity before network I/O. External response persistence is a subsequent transition. If the process crashes after handoff or the response is lost, recovery queries/reuses the same provider identity under that provider's documented semantics. Never infer that the provider did nothing from the absence of a local response row.

### 43.5 Retention and key reuse

Idempotency retention must cover the full period in which a retry, webhook replay, reconciliation or customer dispute can legitimately recur. Exact durations remain OPEN and must consider provider retention limits, invoice/dispute lifecycle, legal record retention and data minimization.

After detailed result data expires, retain a minimal tombstone or immutable identity record for as long as needed to prevent unsafe key reuse. Do not silently recycle an identity while a related invoice, payment, refund, journal or dispute remains unresolved. Provider event retention and command-result retention may differ but must be explicitly documented.

### 43.6 Error/result taxonomy

Every operation contract must distinguish:
- completed success with durable result;
- exact duplicate with original result;
- in-progress operation with bounded retry guidance;
- stable conflict due to changed payload;
- stale version/domain precondition failure;
- definitive rejection/decline;
- definitive rollback/abort;
- UNKNOWN_OUTCOME requiring reconciliation with the same identity;
- terminal manual-review state;
- retryable infrastructure failure only where the operation is proven not to have taken effect.

Public API responses remain sanitized. Internal observability may use allowlisted reason codes and correlation references, never raw provider credentials, payment secrets, SQL, or unnecessary personal data.

### 43.7 Cross-domain isolation

Idempotency namespaces must not permit accidental collision or financial netting between:
- customer order payment receipts;
- commission assessment and commission settlement;
- subscription invoice collection;
- subscription refunds/credits/chargebacks;
- provider event inbox;
- entitlement projection and restriction holds.

A shared infrastructure library may implement canonical fingerprinting or result persistence, but each domain owns its identity semantics and authorization. A commission key cannot satisfy a subscription invoice command, and a provider event ID cannot be used as a caller's cancellation key.

### 43.8 Required verification

For every catalogue row, tests must cover same-key/same-payload replay, same-key/changed-payload conflict, concurrent duplicate requests, crash before and after durable claim, crash after external handoff, lost database COMMIT acknowledgement, provider timeout after possible capture, retention/tombstone behavior, tenant/account namespace collision, stale aggregate version, duplicate/out-of-order event delivery, and audit/outbox/journal uniqueness.

Provider-specific tests must prove the actual idempotency window and query/recovery semantics; mocks or generic interfaces do not establish provider guarantees. Database tests must use the actual application role and relevant constraints/RLS.

### 43.9 Decisions and authorization boundary

OPEN decisions include fingerprint algorithm/canonicalization version, key format, per-operation retention horizons, in-progress response semantics, provider key strategy, tombstone retention, caller key length/entropy, command ownership and exact API error mapping. Existing commission identity behavior must be preserved unless a separate approved remediation is specified.

This catalogue is DRAFT — NOT APPROVED — DESIGN ONLY. It authorizes no code, API, schema, migration, role/grant/RLS, provider, payment, refund, worker, production, release or deployment change.

## 44. Architecture Dependency, Decision Ownership and Approval Matrix

### 44.1 Purpose

This matrix converts the open items in sections 40–43 into explicit decision ownership and dependency order. It does not assign named individuals or imply that a function/role currently exists in the organization. "Owner" means the accountable decision function to be designated by the Founder.

### 44.2 Decision and dependency matrix

| ID | Decision / artifact | Accountable decision function | Required contributors | Blocks | Evidence required to close |
|---|---|---|---|---|---|
| GOV-01 | Canonical tenant, principal, membership and platform-operator authorization model | Founder / platform governance | Security, backend architecture | All tenant billing APIs, support access, workers | Approved identity map, object-level permission matrix, cross-tenant threat review |
| FIN-01 | Subscription cardinality and billing-account ownership | Founder / product | Finance, backend architecture | Subscription creation, renewal identity, invoice ownership | Approved cardinality rule and uniqueness semantics |
| COM-01 | Plan catalogue, price versions, currency and publication/effective dates | Founder / commercial | Finance, legal, product | Quotes, invoices, plan changes, renewal | Versioned commercial policy and approved price publication process |
| ENT-01 | Entitlement definitions, quota values, usage windows and over-limit behavior | Founder / product | Engineering, support, security | Runtime access enforcement and packaging | Approved plan matrix, limit semantics, over-limit capability matrix |
| INV-01 | Invoice numbering, periods, due dates, tax and legal document requirements | Finance / legal, approved by Founder | Product, backend architecture | Invoice issuance and accounts receivable | Jurisdiction-reviewed invoice specification and period policy |
| ACC-01 | Subscription chart of accounts, journal batches, currency balancing and posting map | Finance, approved by Founder | Accounting/legal, backend architecture | Payment allocation, refund, credit, chargeback, closure | Approved account map, debit/credit rules, reconciliation invariants |
| PAY-01 | Provider selection, merchant account model and provider contract | Founder / finance | Security, legal, engineering | Payment collection, refunds, webhook trust, settlement | Provider capability assessment, sandbox contract, idempotency and query guarantees |
| PAY-02 | Payment authorization/capture/allocation and partial-payment policy | Finance, approved by Founder | Provider, product, backend architecture | Invoice paid state and entitlement gate | Explicit payment lifecycle and allocation policy |
| REN-01 | Renewal anchor, retry classes/count/backoff and dunning policy | Founder / finance | Provider, support, legal | Automatic renewal and collection worker | Versioned retry/grace policy and customer notice schedule |
| GRACE-01 | Grace duration and allowed capabilities during grace | Founder / product | Finance, support, legal, security | Subscription restriction and entitlement behavior | Capability-level access matrix and bounded grace definition |
| CAN-01 | Cancellation timing, reversal window and paid-through behavior | Founder / product | Finance, legal, support | Cancellation execution and renewal race handling | Approved cancellation state/transition policy |
| REF-01 | Refund, partial refund, credit, void, fee and tax policy | Finance / legal, approved by Founder | Provider, support, backend architecture | Refund operations and financial closure | Eligibility/formula/limits, provider refund behavior, journal posting map |
| DSP-01 | Chargeback, reversal, dispute and write-off authority | Finance / legal, approved by Founder | Provider, security, support | Exception resolution and closure | Dispute state machine, evidence standard, approval matrix |
| IDEM-01 | Canonical command/event identity and retention rules | Backend architecture | Security, provider, finance | Safe retry, duplicate prevention and recovery | Per-command contract, fingerprint spec, retention and conflict behavior |
| TX-01 | Transaction-owner COMMIT ambiguity remediation | Backend engineering | Security, database operations | Safe persistence and financial commands | Caller inventory, source fix authorization, real PostgreSQL fault-injection tests |
| WRK-01 | Worker identities, database privileges, lease model and kill switch | Security / platform operations | Database operations, backend engineering | Outbox, renewal, dunning, reconciliation automation | Least-privilege role model, grant review, runbook and recovery tests |
| REC-01 | Reconciliation sources, precedence, match rules and exception SLAs | Finance / reconciliation | Provider, support, engineering | Financial closure and exception operations | Source completeness contract, deterministic matching, owner/SLA matrix |
| PRIV-01 | Data retention, deletion, export and legal hold | Legal / privacy, approved by Founder | Security, support, finance | Tenant closure and records lifecycle | Jurisdictional retention schedule and deletion exception policy |
| SEC-01 | Step-up authentication, rate limits, secrets and incident response | Security | Founder, engineering, provider | Sensitive billing commands and production readiness | Threat model, secret lifecycle, incident playbooks and tests |
| OPS-01 | Support ownership, alerting, service objectives and manual approvals | Founder / operations | Finance, support, security, engineering | Any automated financial operations | Named owners, escalation paths, service targets and runbooks |
| REL-01 | Exact implementation, sandbox, production and release authorization | Founder | Engineering, security, finance, legal | Each high-impact execution boundary | Scoped written authorization naming branch/commit/scope/environment/exclusions |

### 44.3 Dependency order

The safe dependency sequence is:

1. GOV-01 identity and tenant authorization baseline.
2. FIN-01 subscription/billing-account cardinality.
3. COM-01 and ENT-01 commercial catalog and entitlement semantics.
4. INV-01 and ACC-01 invoice/accounting model.
5. PAY-01 and PAY-02 provider and payment lifecycle contract.
6. IDEM-01 and TX-01 command identity and transaction recovery contracts.
7. REN-01, GRACE-01, CAN-01, REF-01 and DSP-01 lifecycle/financial policies.
8. WRK-01 and REC-01 worker and reconciliation operational model.
9. PRIV-01, SEC-01 and OPS-01 privacy/security/operations readiness.
10. REL-01 scoped implementation authorization, followed by separate verification and release approvals.

This is a dependency proposal. Parallel design/review is possible, but a downstream implementation must not assume an unresolved upstream decision.

### 44.4 Decision record requirements

Each closed decision must have a stable decision ID, version, status, decision owner, approver, date, rationale, alternatives considered, affected sections/contracts, effective date and supersession link. A decision marked "approved" must include the exact Founder approval evidence and scope. Verbal assumptions, draft notes and implementation convenience do not close a decision.

Where finance, legal, security or provider input is required, record that review separately from Founder approval. Founder approval does not replace jurisdiction-specific legal/accounting review or technical verification.

### 44.5 Current blockers and approval packet

The material implementation blockers are GOV-01, FIN-01, COM-01, ENT-01, INV-01, ACC-01, PAY-01, PAY-02, IDEM-01, TX-01, WRK-01 and the lifecycle policy group REN-01/GRACE-01/CAN-01/REF-01/DSP-01. Operational readiness additionally requires REC-01, PRIV-01, SEC-01 and OPS-01.

No decision is marked approved in this matrix. It is a preparation artifact to make the eventual Founder review finite and traceable. The next Founder-facing request should present only decisions that are genuinely required to unblock the next authorized stage, not ask for blanket approval of the entire architecture.

### 44.6 Status and authorization boundary

This matrix is DRAFT — NOT APPROVED — DESIGN ONLY. It does not assign organizational roles, authorize financial policy, create access privileges, approve schema/migrations, connect providers, initiate payments/refunds, activate workers, communicate with customers, enforce production behavior, merge, release or deploy.

## 45. Founder Decision Packet — Prioritized Policy Proposals

### 45.1 Purpose and decision discipline

This packet turns the open items in sections 40–44 into a small, ordered set of decisions. It is a recommendation for review, not an approval record. No proposal below is treated as selected until the Founder explicitly confirms it and the decision is registered with scope and version.

To avoid coupling commercial choices to unsafe implementation assumptions, separate product packaging, accounting policy, provider mechanics, access enforcement and operational activation. A decision in one group does not approve another group.

### 45.2 Priority 0 — decisions required before billing implementation design is frozen

**P0-A — Subscription cardinality and billing owner**
- Proposed default: one active paid subscription per tenant billing account; permit multiple users/memberships under that tenant without separate subscriptions.
- Keep billing account identity distinct from user identity and tenant membership.
- If multi-store or multi-brand billing is needed, model it as an explicit billing-account hierarchy rather than silently allowing duplicate subscriptions.
- Decision required: confirm whether the tenant is the billing unit for V0.1 or whether one tenant can own multiple separately billed stores.

**P0-B — Commercial catalog and immutable price versions**
- Proposed default: Basic, Professional, Pro and Business are packaging names only until each has an approved versioned price, currency, billing interval, tax treatment and entitlement matrix.
- Publish immutable price versions with effective dates; existing subscriptions retain their agreed price version unless an explicit migration/renewal policy is approved.
- No client-supplied amount is authoritative.
- Decision required: approve the catalog structure and whether V0.1 starts with one currency and one billing interval.

**P0-C — Payment and activation gate**
- Proposed default: no paid entitlement activation until the required payment evidence is authenticated and correlated to the issued invoice; do not treat a client callback or unverified webhook as payment.
- If a provider cannot guarantee idempotent collection or queryable payment-intent status, do not enable automatic retry for ambiguous outcomes.
- Decision required: choose the acceptable payment evidence and whether any trial/manual comp/credit path is permitted.

**P0-D — Commission/subscription separation**
- Proposed default: keep subscription invoices/journal and commission receivable/ledger independent; do not offset one against the other.
- A subscription payment cannot clear commission debt; a commission settlement cannot pay a subscription invoice.
- Decision required: confirm this as a permanent accounting boundary for V0.1.

### 45.3 Priority 1 — lifecycle policy decisions

**P1-A — Renewal and collection**
- Proposed default: create one renewal invoice per subscription-period-price-version identity; keep the original period boundaries stable and never derive a new period by repeatedly adding a fixed number of days.
- Use bounded retries only for definitive failures that are safe to retry; timeout or lost response becomes UNKNOWN_OUTCOME and is reconciled using the same provider identity.
- Decision required: renewal anchor, invoice due date, retry count/backoff, notification schedule and grace duration.

**P1-B — Grace and access**
- Proposed default: define a finite grace period explicitly; during grace, preserve data and essential read/export/billing-recovery functions while blocking new paid-capacity consumption only if the product and legal policy approve that behavior.
- Security, legal, manual and commission holds remain independent.
- Decision required: exact duration and capability matrix; no implicit grace is assumed.

**P1-C — Upgrade, downgrade and cancellation**
- Proposed default: upgrade becomes effective only after required financial settlement; downgrade and ordinary cancellation take effect at the next period boundary unless law or a separately approved customer-protection rule requires otherwise.
- Do not rewrite issued invoices or delete customer data when reducing entitlements.
- Decision required: immediate versus scheduled changes, proration, cancellation timing, unused-value treatment and grandfathering.

**P1-D — Refund, credit and dispute**
- Proposed default: separate cash refund, account credit, invoice void and chargeback/reversal; require explicit authority and a compensating journal entry for each posted financial effect.
- Decision required: eligibility, partial refund rules, fees/tax treatment, approval thresholds, dispute/write-off authority and provider capabilities.

### 45.4 Priority 2 — technical and operational policy decisions

**P2-A — Identity and privilege model**
- Proposed default: derive tenant scope from authenticated principal and canonical membership; support machine workers with dedicated least-privilege identities; prohibit ID-only authorization.
- Decision required: confirm canonical owner/admin/finance/support/platform capabilities against the existing repository identity model.

**P2-B — Idempotency and retention**
- Proposed default: stable command identity plus versioned canonical payload fingerprint; changed payload under the same key is a conflict; preserve tombstones while related financial obligations can recur.
- Decision required: key scope, retention horizons, exact replay response and provider-specific idempotency guarantees.

**P2-C — Reconciliation and operations**
- Proposed default: reconcile provider events, invoices, allocations, journal entries and payout evidence; unresolved mismatches enter owned exception queues and never self-correct by silently changing money.
- Decision required: source precedence, exception owners, service targets, manual approval and escalation rules.

**P2-D — Privacy, security and jurisdiction**
- Proposed default: store only tokenized provider references and minimum required billing metadata; define retention and legal holds before production; keep secrets out of application logs and tenant-visible data.
- Decision required: operating jurisdiction, legal invoice/tax obligations, retention schedule, incident notification and provider compliance constraints.

### 45.5 Recommended order of Founder review

The first review should resolve only four decisions: P0-A subscription billing unit; P0-B initial catalog/currency/interval model; P0-C activation evidence; and P0-D permanent separation of subscription and commission accounting. These decisions define the minimum commercial and financial boundary without requiring a provider or production commitment.

After P0 decisions, proceed to P1 lifecycle policy, then P2 technical/operational policy. Provider selection and production authorization remain separate decisions and must not be inferred from acceptance of these proposals.

### 45.6 Decision recording format

For every decision, record:
- decision ID and version;
- exact approved option and any exclusions;
- approving authority and approval evidence;
- finance/legal/security review status where required;
- effective date and applicable release;
- impacted sections, APIs, data contracts and tests;
- superseded decision reference, if any.

A partial approval must be recorded as partial. Silence, "continue", approval of architecture documentation or approval of a product concept does not approve financial policy or implementation.

### 45.7 Current status and authorization boundary

All proposals in this packet are PROPOSED — PENDING FOUNDER DECISION. No price, currency, billing interval, retry/grace duration, tax, refund rule or access exception is configured or approved by this section.

This packet authorizes no source-code implementation, schema or migration, role/grant/RLS change, provider connection, payment/refund/settlement, worker activation, customer communication, production enforcement, merge, release or deployment. Document status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 46. Repository Evidence Matrix — Implemented, Dormant, Design-Only and Missing

### 46.1 Review basis and confidence

This matrix is based on read-only inspection of the PR #177 head `c777626947f67c80e1d5c7285d0b1d42128bfa0d`, its recursive Git tree, the source and migration files listed below, and the authenticated router/server composition. It is a bounded repository inspection, not a live database inspection, migration-history query, deployment inspection or exhaustive proof that no code exists outside the inspected tree.

Status vocabulary:
- **SOURCE IMPLEMENTED:** executable source or migration exists in the reviewed tree. This does not prove deployment, runtime activation or production correctness.
- **DORMANT / NOT WIRED:** domain/service/adapter code exists, but no production route/provider/worker wiring was found in the reviewed composition.
- **DESIGN ONLY:** documented contract or proposed schema exists, but no executable migration/runtime implementation was found.
- **NOT FOUND IN BOUNDED SCAN:** no matching runtime component was found in the inspected repository tree/composition. This is not a claim about external systems.
- **TEST FILE EXISTS — NOT RUN HERE:** a test file exists; this review did not execute it or infer a passing result.

### 46.2 Evidence matrix

| Domain/capability | Repository evidence at reviewed head | Classification | Current conclusion |
|---|---|---|---|
| Plan identities | `src/subscriptions/plan-catalog.ts` defines Basic, Professional, Pro and Business. All four entries are draft; price version, entitlement version and effective dates are null. | SOURCE IMPLEMENTED | Plan names exist, but no plan is purchasable. |
| Plan pricing/catalog persistence | `docs/architecture/RINOVYX-SUBSCRIPTION-SCHEMA-DRAFT-001.sql` proposes plan and price version tables; it explicitly says REVIEW ARTIFACT ONLY and NOT A MIGRATION. No subscription migration exists in the reviewed `migrations/` tree through 046. | DESIGN ONLY | No deployed price catalogue or published price evidence established. |
| Entitlement evaluation | `src/subscriptions/entitlements.ts` contains a server-side pure evaluator that denies missing, inactive, mismatched or invalid snapshots. | SOURCE IMPLEMENTED / DORMANT | Evaluator exists; a trusted persisted snapshot loader and enforcement at product API boundaries were not found in the reviewed router composition. |
| Subscription lifecycle | `src/subscriptions/subscription-lifecycle.ts` defines pure transitions for pending payment, active, past due, cancellation scheduled, cancelled, expired and suspended. | SOURCE IMPLEMENTED / DORMANT | Domain transitions exist; this is not a live subscription service or automatic billing lifecycle. |
| Subscription command service and repository port | `subscription-service.ts` and `subscription-repository.ts` define tenant-scoped command orchestration and persistence contracts. | SOURCE IMPLEMENTED / DORMANT | A service contract exists, but route/production caller was not found in the authenticated API composition. |
| PostgreSQL subscription adapter | `postgres-subscription-unit-of-work.ts` implements tenant-bound SQL and CAS/audit operations; its header says the adapter is not wired to an API route and requires proposed tables. | DORMANT / NOT WIRED | It cannot establish active subscription persistence in the current deployment. |
| Subscription invoice issuance | Draft SQL defines invoice records and frozen amounts/periods. No invoice issuance route/service or subscription invoice migration was found in the bounded tree. | DESIGN ONLY | No evidence of live invoice generation, numbering or collection. |
| Renewal scheduling and invoice creation | Lifecycle can accept a trusted renewal payment, but no renewal scheduler, renewal invoice creator or dunning worker was found in the inspected tree. | NOT FOUND IN BOUNDED SCAN | Automatic renewal is not implemented by the reviewed repository evidence. |
| Subscription payment reconciliation | `subscription-payment-reconciliation.ts` validates a normalized trusted event against invoice tenant, status, amount, currency, exponent and timestamps. It explicitly does not authenticate provider signatures. | SOURCE IMPLEMENTED / DORMANT | Pure reconciliation logic exists; trusted provider authentication must precede it. |
| Subscription payment processor | `subscription-payment-processor.ts` claims provider-event identity, reconciles the invoice, marks it paid, updates event state and CAS-transitions the subscription with audit. | SOURCE IMPLEMENTED / DORMANT | Application orchestration exists; it is not a provider integration or proof of cash settlement. |
| PostgreSQL payment UoW | `postgres-subscription-payment-unit-of-work.ts` contains tenant-scoped persistence, provider event uniqueness/fingerprint handling and invoice/subscription/audit writes. Its header states it is dormant and not wired to API/provider. | DORMANT / NOT WIRED | Fake-client tests exist, but no deployed schema, route or provider boundary is established. |
| Subscription journal / double-entry ledger | The schema draft reviewed defines invoices, payment events and subscription audit events, but no balanced subscription journal/account/line model. Commission migration 030 creates a separate signed append-only commission ledger. | DESIGN GAP | Subscription invoice/payment state is not a subscription accounting ledger. Commission ledger must not be repurposed. |
| Refund workflow and request creation | `subscription-refund-workflow.ts`, `subscription-refund-service.ts`, `subscription-refund-command-service.ts` and a persistence port exist. The service reserves amounts and records intent; it does not contact a provider or move funds. | SOURCE IMPLEMENTED / DORMANT | Internal refund-request logic exists, not an executable refund operation. |
| Refund persistence adapter | `subscription-refund-repository.ts` defines a port; no PostgreSQL refund adapter or refund tables/migration were found. The refund persistence design explicitly says no adapter/schema/API/provider handoff exists. | DESIGN ONLY | Refund requests are not established as durably persisted in PostgreSQL. |
| Subscription billing API | `src/api/rinovyx-authenticated-router.ts` mounts tenant, store, customer, order, marketing, commission, suspension, dispute, adjustment and platform-finance routers. No subscription, invoice, payment or refund router is mounted there. | NOT FOUND IN BOUNDED SCAN | Subscription billing services are not exposed through the reviewed authenticated API router. |
| Tenant authorization | `src/security/tenant-authorization.ts` implements default-deny permissions and owner/admin/manager/editor/viewer mappings. Commission mutation permissions are owner-only for non-read operations; no subscription billing permission set is defined there. | SOURCE IMPLEMENTED | Existing tenant roles are real repository contracts; proposed billing capabilities still need explicit mapping to them. |
| Seller payment receipt | Migration 041 creates immutable, tenant-scoped seller payment receipt evidence with RLS and uniqueness by tenant/order and tenant/idempotency key. The order router contains the receipt endpoint and the authenticated router mounts the order router. | SOURCE IMPLEMENTED | This is seller attestation of customer payment, not bank/provider verification or proof the seller paid INFINYX. |
| Commission assessment and ledger | Migration 030 defines commission assessments, daily statements and an append-only signed commission ledger; the commission router creates assessment and ledger entry in one tenant operation. | SOURCE IMPLEMENTED | Commission ledger is append-only but is not a complete double-entry subscription ledger. |
| Commission adjustment workflow | Migration 033 defines immutable adjustment terms and proposed → approved → posted controls, with distinct proposer/approver/poster constraints and settlement allocations. | SOURCE IMPLEMENTED | This belongs to commission accounting and does not implement subscription refunds/credits. |
| Commission 24-hour suspension outbox | Migrations 042–046 define receipt-relative 24-hour due time, tenant RLS, immutable job identity, bounded attempts, claim/recovery functions and lease-token fencing. | SOURCE IMPLEMENTED | Durable queue schema/contracts exist; they do not prove a worker consumes the queue. |
| Commission suspension worker | The reviewed tree has the outbox migrations and a manual suspension router, but no matching worker/scheduler runtime file or worker startup registration was found. Migrations 045–046 revoke transition/claim/recovery functions from PUBLIC and `infinyx_app`; no dedicated worker-role provisioning/grants were found in the bounded migration scan. | NOT FOUND IN BOUNDED SCAN | Automatic suspension is not established as active. The mounted router exposes manual owner-authorized suspension/re-activation commands. |
| Subscription vs commission separation | Commission ledger and manual suspension paths are implemented separately; subscription billing is currently draft/dormant. | SOURCE / DESIGN BOUNDARY | No cross-ledger netting path was found in the reviewed subscription services. Preserve the separation. |
| Tests | Focused test files exist for plan catalog, entitlements, lifecycle, subscription UoW, payment processor/UoW, refund workflow/service and commission routes. | TEST FILE EXISTS — NOT RUN HERE | Test-file presence is not passing evidence. No test command was executed for this review. |

### 46.3 Material gaps and contradictions to resolve

1. **No live subscription billing path:** the plan catalogue, entitlement evaluator, lifecycle, payment processor and refund services are source artifacts, but the authenticated router does not mount a subscription billing route and the relevant PostgreSQL adapters are explicitly dormant.
2. **No subscription schema migration:** the proposed SQL file is explicitly not a migration. The migration tree reviewed ends at commission suspension migrations 042–046; no subscription schema migration was found.
3. **No invoice/renewal engine:** payment reconciliation assumes an issued invoice already exists. No invoice issuance or renewal scheduling mechanism was found.
4. **No subscription accounting journal:** marking an invoice paid and recording a provider event/audit does not create a balanced accounting journal. This must be designed before subscription billing can be financially reconciled.
5. **No trusted provider integration:** the normalized event type and `authenticity: "verified"` value are application inputs, not cryptographic proof. No webhook signature verification or provider adapter was found in the subscription module or mounted router.
6. **Refund boundary incomplete:** refund request creation and transitions exist, but no PostgreSQL adapter, migration, approval policy implementation, API route or provider handoff was found.
7. **Entitlement enforcement incomplete:** pure feature evaluation exists, but no verified snapshot loading/projection and enforcement wiring was found in the reviewed product routes. A plan code alone does not grant access.
8. **Commission worker boundary incomplete:** migrations define secure queue transitions, but no dedicated worker identity/role grant or runtime consumer was found. Do not equate durable outbox with automated suspension.
9. **Authorization mapping incomplete:** canonical tenant permissions include commission capabilities but not subscription billing/refund/price administration permissions. Proposed role labels in section 39 are not current approved roles.
10. **COMMIT ambiguity remains a cross-cutting gate:** the presence of transaction helpers and unit tests does not establish end-to-end recovery after a real PostgreSQL COMMIT acknowledgement loss for subscription, payment, refund or commission callers.

### 46.4 Readiness classification

- **Commission foundation:** SOURCE IMPLEMENTED for seller-attested receipt, commission assessment/statement/ledger, adjustment controls and durable suspension outbox schema. Automatic suspension worker remains NOT FOUND IN BOUNDED SCAN; manual suspension endpoints exist.
- **Subscription commercial catalog:** SOURCE IMPLEMENTED as draft identifiers only; purchasability is blocked because every plan is draft and price/entitlement/effective versions are absent.
- **Subscription lifecycle and payment domain:** SOURCE IMPLEMENTED as pure logic and dormant persistence/application components; NOT WIRED to the authenticated API/provider; subscription schema remains DESIGN ONLY.
- **Refund domain:** SOURCE IMPLEMENTED as pure workflow/request orchestration and persistence interface; PostgreSQL persistence/provider handoff are DESIGN ONLY or NOT FOUND IN BOUNDED SCAN.
- **Subscription production readiness:** NOT READY.
- **Commission automation readiness:** NOT READY for automatic worker execution.
- **Tests and deployment readiness:** NOT VERIFIED by this review.

### 46.5 Required next safe work

1. Reconcile the subscription schema draft with actual source contracts and produce a normalized, non-executable schema review; do not create a migration.
2. Design the missing subscription journal and invoice/renewal issuance contracts, including balanced postings and provider settlement evidence.
3. Map subscription/refund permissions onto the canonical identity/membership model without changing roles or grants.
4. Define the trusted provider boundary and exact verification contract without connecting a provider.
5. Produce an entitlement enforcement map showing each protected API operation, required entitlement and authoritative snapshot source.
6. Produce a worker deployment/privilege design for commission outbox processing without provisioning roles or starting a worker.
7. Prepare a test evidence plan distinguishing pure unit, fake-adapter, real PostgreSQL/RLS, provider sandbox and fault-injection evidence.

### 46.6 Authorization boundary

This matrix is read-only repository evidence plus architecture analysis. It authorizes no code change, test execution, migration creation or execution, database/role/grant/RLS change, provider connection, payment/refund/settlement, worker activation, customer communication, production enforcement, merge, release or deployment. The document remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 47. Subscription Schema-to-Code Reconciliation — Constraint and Contract Findings

### 47.1 Review scope

Compared the non-executable SQL review artifact `docs/architecture/RINOVYX-SUBSCRIPTION-SCHEMA-DRAFT-001.sql` with:
- `src/subscriptions/subscription-repository.ts`
- `src/subscriptions/subscription-lifecycle.ts`
- `src/subscriptions/postgres-subscription-unit-of-work.ts`
- `src/subscriptions/subscription-payment-processor.ts`
- `src/subscriptions/postgres-subscription-payment-unit-of-work.ts`
- `src/subscriptions/plan-catalog.ts`
- `src/subscriptions/entitlements.ts`
- `src/subscriptions/subscription-refund-repository.ts`
- `docs/architecture/RINOVYX-SUBSCRIPTION-REFUND-PERSISTENCE-DESIGN-001.md`

This is a static contract review at the PR #177 head recorded in this commit. SQL was not executed, no migration was created, no database was queried, and no test was run. Line references below refer to the SQL review artifact, not a deployed database.

### 47.2 Findings requiring schema revision before any migration proposal

| ID | SQL evidence | Finding | Required design closure | Severity |
|---|---|---|---|---|
| SCH-01 | Lines 72–83: entitlement grants reference a definition with `value_kind`, but the CHECK only enforces exactly one non-NULL value column. | A boolean definition can be paired with an integer/text value and still satisfy the constraint. The database does not enforce the declared value kind. | Add a type-consistency invariant, preferably through a normalized typed-value model or a carefully reviewed constraint/trigger strategy. Include invalid-type negative tests. | BLOCKER |
| SCH-02 | Lines 97–110: subscription period columns may both be NULL for every status. | The schema permits an `active` subscription without a period. Lifecycle logic and entitlement effective windows require meaningful period boundaries. | Define status-dependent period invariants, including pending-payment, active, past-due, cancellation, expired and suspended states. Keep any intentional exception explicit. | BLOCKER |
| SCH-03 | Lines 117–150: invoice status, issue/due/paid timestamps and totals are only partially constrained. | An `issued` invoice can have no `issued_at`; a `paid` invoice only requires `paid_at`; no DB transition guard protects issued commercial terms from later mutation. | Define invoice issue/finalization invariants and immutable commercial columns after issuance. Specify allowed status transitions and the authorized correction path. | BLOCKER |
| SCH-04 | Lines 131–150: subtotal, tax and total are non-negative and arithmetically related, but tax treatment is only a nullable version string. | The model does not yet preserve a sufficiently explicit tax breakdown/rounding basis or a complete jurisdiction decision record. | Close tax jurisdiction, inclusion/exclusion, rounding, exemption and invoice correction policy before the schema is considered finance-ready. | BLOCKER — POLICY |
| SCH-05 | Lines 153–188: payment event amount/currency/exponent are nullable independently; verified state requires only `verified_at`. | A row can be marked verified without the amount/currency evidence needed by reconciliation. Event-type and state combinations are not constrained. | Require complete immutable monetary evidence for financially meaningful verified events; define valid event-type/state combinations and reversal/refund evidence rules. | BLOCKER |
| SCH-06 | Lines 167–180 and 244–247: payment payload fingerprint exists, but the SQL explicitly omits append-only enforcement. | The table is described as payment evidence/event history, yet UPDATE/DELETE immutability is not enforced by this artifact. State transitions are performed by UPDATE in the current adapter. | Choose and document either immutable raw-event inbox plus separate mutable processing projection, or an explicitly versioned state-history model. Do not label mutable rows append-only. | BLOCKER |
| SCH-07 | Lines 190–205 and 244–247: audit versions only require resulting version >= previous version; append-only enforcement is absent. | Database constraints permit a no-op or multi-version jump, and do not prevent audit update/delete. | Require exactly one aggregate version increment for each transition and enforce append-only audit semantics with a reviewed database boundary. | BLOCKER |
| SCH-08 | Lines 117–150: invoice has unique tenant invoice number but no unique subscription-period/invoice-kind identity. | Concurrent or replayed renewal issuance could create multiple invoices for the same subscription and billing period unless an application-only idempotency protocol is added elsewhere. | Define immutable invoice purpose/kind and a unique period identity, with a stable command key and explicit handling for corrections/credit notes. | BLOCKER |
| SCH-09 | Lines 86–115 and 244–254: one-active-subscription uniqueness is deliberately absent; source identity currently equates store ID with tenant ID. | The current schema assumes one tenant is one store, while the product's future multi-store/multi-brand hierarchy remains unresolved. A uniqueness constraint cannot be safely selected until this unit is decided. | Resolve billing-account/store/workspace cardinality and ownership model first. Then define the correct partial uniqueness/exclusion rule. | FOUNDER POLICY GATE |
| SCH-10 | Lines 17–70: global plan/price/entitlement catalog has no publication-overlap or immutable-version enforcement; catalog RLS/admin boundary is deliberately absent. | Version rows can theoretically overlap effective windows or be mutated unless separate privileged code/database controls are added. | Define publication transaction, non-overlap rule, immutability enforcement, platform admin principal and read-only tenant access. | BLOCKER |
| SCH-11 | Lines 217–242: tenant RLS is drafted for tenant-owned relations, while platform catalog access is not specified. | The draft does not yet state a complete role/grant model or prove that the real application role is subject to FORCE RLS. | Map policies to the actual runtime database roles and transaction-local tenant context; define grants/revokes and test under the effective non-owner role. | BLOCKER |
| SCH-12 | Payment-event uniqueness at lines 182–186 is provider/account/event scoped globally, while adapter duplicate handling performs a tenant-filtered lookup. | The code intentionally treats an identity collision that is invisible under RLS as a generic conflict. The global uniqueness key and tenant privacy behavior must be tested against actual PostgreSQL RLS and conflict semantics. | Preserve non-disclosure while verifying real PostgreSQL behavior for same-tenant replay, cross-tenant identity collision and changed-payload collision. | BLOCKER — DB VERIFICATION |
| SCH-13 | Lines 244–254 and refund design sections 30–65: refund relations are absent from the subscription schema. | The refund repository port has no corresponding persistence schema in the current artifact. | Reconcile refund request, idempotency, payment reservation, audit and provider-result references in a separate schema proposal. | DESIGN GAP |
| SCH-14 | Schema contains invoices and payment events but no subscription journal/account/line tables. | Invoice status and provider-event evidence are not a balanced accounting ledger and cannot alone support trial balance, allocations, credits and reversals. | Design the subscription billing journal and posting rules independently from the commission ledger. | DESIGN GAP |
| SCH-15 | Candidate indexes at lines 207–215 are not backed by query-plan evidence. | Index coverage and write amplification have not been validated against real query patterns or realistic data volume. | Produce query inventory and EXPLAIN/ANALYZE evidence in a controlled database review before migration approval. | VERIFICATION GATE |

### 47.3 Source-to-schema alignment

1. **Subscription aggregate:** the repository and payment adapters read/write `tenant_id`, `subscription_id`, `store_id`, plan/price version, lifecycle status, period boundaries, cancellation flag, version and update time. These columns are represented in the draft. Both adapters explicitly describe themselves as dormant/not wired.
2. **Identity assumption:** the draft enforces `store_id = tenant_id`. This matches the stated current identity assumption, but it is not a future multi-store model. Do not remove this check or introduce a new store table without a separately reviewed identity decision.
3. **Payment processor:** the processor expects an authenticated/verified normalized event, an issued invoice, a verified tenant, amount/currency/period reconciliation, provider identity and fingerprint replay protection. The SQL represents many of these fields but does not by itself authenticate the provider or enforce complete verified-event evidence.
4. **Payment adapter behavior:** the adapter claims a provider event with `ON CONFLICT`, compares its fingerprint under tenant scope, marks the invoice paid, changes payment event state, CAS-updates the subscription and appends audit in a tenant transaction. This code depends on the draft table names/columns and therefore remains blocked on schema review and real PostgreSQL/RLS verification.
5. **Plan catalog:** the runtime catalogue keeps all four plans in draft with null price and entitlement references. This correctly prevents purchase today; the SQL draft's ability to represent published rows does not mean any plan is approved or published.
6. **Entitlements:** the pure evaluator consumes a trusted server-side snapshot and denies missing, inactive, tenant-mismatched or invalid snapshots. No repository-backed snapshot loader or API enforcement integration was established in this review. The SQL grant type-consistency gap (SCH-01) must be resolved before snapshots can be treated as authoritative.
7. **Refunds:** the current code exposes a refund persistence port, not a PostgreSQL adapter. The separate refund design proposes request and audit relations, but those relations are not in the subscription schema artifact. No refund provider handoff is established.
8. **Commission separation:** nothing in this reconciliation authorizes subscription payment, refund, credit or journal activity to offset or mutate the commission ledger. Commission and subscription accounting remain separate domains.

### 47.4 Migration-readiness decision

- Schema artifact quality: **REVISE REQUIRED**.
- Source-contract alignment: **PARTIAL** — core subscription and payment adapter columns are represented, but critical invariants are absent or weaker than the application contract.
- PostgreSQL/RLS correctness: **NOT VERIFIED**.
- Financial accounting completeness: **NOT READY** — no subscription journal, refund persistence or settled tax model.
- Production wiring: **NOT READY** — subscription/payment adapters remain dormant and no billing API/provider path was found in the reviewed composition.
- Migration 047: **NOT AUTHORIZED and MUST NOT BE CREATED OR EXECUTED**.

### 47.5 Recommended order of closure

1. Resolve the billing-account/store cardinality and identity model (SCH-09).
2. Close plan/price publication and immutable catalog administration (SCH-10).
3. Correct entitlement type integrity and subscription period invariants (SCH-01, SCH-02).
4. Close invoice issuance, period idempotency, immutability and tax policy (SCH-03, SCH-04, SCH-08).
5. Separate raw provider event evidence from mutable processing state, and close verified-event invariants (SCH-05, SCH-06, SCH-12).
6. Close aggregate audit append-only/version invariants (SCH-07).
7. Define actual runtime roles, grants and tenant RLS verification (SCH-11).
8. Add the separate subscription journal and refund persistence design (SCH-13, SCH-14).
9. Validate indexes and all constraints against a disposable PostgreSQL test environment only after separate test authorization (SCH-15).

### 47.6 Authorization boundary

This section is static architecture/schema analysis only. It does not amend the SQL schema artifact, create a migration, execute SQL, run tests, alter database objects/roles/grants/RLS, connect a provider, initiate a payment/refund, activate a worker, or authorize production use. Status remains DRAFT — NOT APPROVED — DESIGN ONLY.

## 48. Subscription Persistence Remediation Blueprint — Target Model Before Migration

### 48.1 Objective

Translate the SCH-01…SCH-15 findings into a coherent target persistence model. This is a logical architecture blueprint, not executable SQL. It intentionally leaves Founder/product/finance decisions unresolved and does not authorize Migration 047.

### 48.2 Proposed separation of persistence responsibilities

| Persistence component | Responsibility | Mutability rule |
|---|---|---|
| Platform plan/price catalog | Published plan, price and entitlement-set versions | Versioned; published versions immutable; administrative publication is separately authorized |
| Subscription aggregate | Current lifecycle projection, selected immutable commercial versions, effective period and aggregate version | Controlled state transitions with CAS and matching audit |
| Invoice | Frozen commercial obligation, tax/period snapshot and due/issue metadata | Commercial fields immutable after issue; corrections through explicit void/credit/replacement records |
| Provider event inbox | Original provider event identity, normalized immutable payload fingerprint and received evidence | Append-only; duplicate identity with changed payload is conflict |
| Payment processing projection | Verification/reconciliation state and processing outcome for each inbox event | Mutable only through versioned, audited state transitions |
| Subscription billing journal | Balanced debit/credit postings, allocations and compensating entries | Append-only; corrections use reversing/compensating journals |
| Refund request aggregate | Internal request, reserved amount, approval and handoff state | Versioned state machine with stable idempotency identity |
| Refund provider evidence | Authenticated provider refund event/result | Append-only; unknown outcomes remain reserved until reconciled |
| Subscription audit history | Actor, action, reason, correlation and aggregate version transition | Append-only and transactionally coupled to state changes |
| Entitlement projection | Effective tenant/store capabilities derived from authoritative subscription and approved grants | Rebuildable projection; never a source of commercial truth |

The provider event inbox and its processing projection are deliberately separate. This avoids calling a row append-only while mutating its verification state in place.

### 48.3 Constraint remediation contracts

**Catalog and entitlement typing**
- A grant must be constrained to the value type declared by its entitlement definition. The target relational contract should make the pair `(entitlement_key, value_kind)` referenceable, or use a normalized typed-value relation; a simple count-of-non-null-columns check is insufficient.
- Published plan/price/entitlement versions must have immutable content and non-overlapping effective windows within the approved market/plan scope.
- Catalog publication must atomically verify that the plan references a published price and a complete entitlement-set version.
- Platform catalog writes must use a distinct privileged administrative boundary; tenant application roles remain read-only.

**Subscription aggregate**
- Keep `tenant_id` as the security boundary. Keep `store_id = tenant_id` only while the current one-tenant/one-store identity decision remains in force.
- Active and period-bearing lifecycle states must require valid start/end boundaries. Pending-payment may have no current paid period. Other state-specific rules must be explicit rather than inferred.
- Every successful transition increments aggregate version by exactly one and appends one matching audit event in the same transaction.
- Subscription cardinality must be enforced only after the billing-account/store hierarchy is approved. Until then, do not invent a partial unique index.

**Invoice**
- Separate draft construction from issue/finalization. Issue must freeze plan version, price version, currency/exponent, line/tax calculation snapshot, totals, billing period and due date.
- Issued invoice commercial fields cannot be edited. A void, credit note, replacement invoice or refund is a new linked record/command, not a rewrite of history.
- Add an explicit invoice kind and stable period identity so only one invoice of a given kind can exist for a subscription billing period, subject to the approved correction model.
- Enforce required timestamps for issued/paid/void/refunded states and define a legal transition graph.
- Tax remains policy-blocked until jurisdiction, registration, rounding, exemption and invoice correction rules are approved.

**Provider events and payment processing**
- Preserve provider namespace/account/event identity uniqueness and immutable payload fingerprint.
- Persist the received provider event before applying business effects. Authenticity verification must be performed by a trusted provider boundary over the original request bytes and configured merchant/account/environment; a caller-supplied `verified` label is not proof.
- A verified payment result must carry complete positive/allowed amount, currency, exponent, invoice identity and verification evidence. Event type and processing state combinations must be validated.
- Raw evidence remains immutable. Verification/reconciliation state transitions belong in a separate processing record or append-only transition history.
- Reversals/refunds do not rewrite the original successful event. They create new evidence and explicit financial correction commands.
- A provider event, invoice settlement, subscription transition, journal posting and audit must have a single defined atomicity/outbox boundary. Ambiguous COMMIT must reconcile by stable operation identity; it must never create a new payment attempt automatically.

**Journal and refund**
- Subscription journal entries must balance per currency within each posted journal batch. Journal lines must reference a stable source command and support immutable reversals.
- Subscription journal accounts and posting rules are independent from the commission ledger and commission settlement.
- Refund reservation must lock the original verified payment, calculate all active reservations under the same serialization boundary, and persist request + idempotency + audit atomically.
- `unknown_outcome` remains reserved against the original payment until authoritative provider reconciliation resolves it.
- Refund provider handoff occurs outside database transactions. The handoff marker is persisted first; no blind replay follows an ambiguous provider result.

### 48.4 Tenant isolation and privileged access

- Apply FORCE RLS to every tenant-owned relation, including invoice, subscription, provider event/projection, journal, refund and audit records.
- Use explicit tenant predicates in every repository query in addition to RLS.
- Use composite tenant-scoped foreign keys for all references between tenant-owned aggregates.
- Catalog relations require a separately defined platform read/write role model; tenant application roles cannot publish or mutate catalog versions.
- No role name, grant, revoke, ownership change, SECURITY DEFINER routine or bypass-RLS privilege is assumed by this blueprint.
- Validate the effective runtime principal, transaction-local `app.tenant_id`, connection-pool reset behavior and cross-tenant denial using real PostgreSQL roles before any migration approval.

### 48.5 Decision dependencies — do not hardcode yet

| Decision | Blocks |
|---|---|
| FIN-01: one subscription per tenant/store vs multiple subscriptions under a billing account | Cardinality constraints, aggregate ownership and invoice uniqueness scope |
| COM-01: market, currency, interval and approved price catalog | Price publication, invoice snapshots and tax basis |
| ENT-01: exact entitlement keys, units, quotas and reset semantics | Typed entitlement definitions and usage persistence |
| INV-01: invoice numbering, tax, issue and correction policy | Invoice schema and immutable lifecycle |
| ACC-01: subscription chart of accounts and posting rules | Journal schema and payment/refund posting |
| PAY-01/PAY-02: provider, merchant/account model and payment capture evidence | Provider inbox trust boundary and reconciliation |
| REN-01/GRACE-01: renewal, retries, due date and access during past-due | Renewal uniqueness, invoice schedule and lifecycle transitions |
| REF-01/DSP-01: refund, credit, void and dispute policy | Refund tables, journal corrections and evidence transitions |
| GOV-01/SEC-01/WRK-01: identity, permissions and worker principals | RLS, grants, service authorization and background processing |

No default value is silently selected for these decisions. Existing proposal options in section 45 remain pending Founder decision.

### 48.6 Implementation sequencing after policy closure

1. Freeze the canonical identity and billing-account model.
2. Finalize catalog, entitlement and invoice policy contracts.
3. Complete a logical ERD and state-transition specification, including provider event inbox/projection and subscription journal.
4. Complete a privilege/RLS threat model against actual application and worker roles.
5. Produce a migration candidate in a separate review artifact only after explicit implementation authorization.
6. Independently review SQL, rollback/forward compatibility, data retention and lock/index behavior.
7. Execute migration and integration tests only under a separately approved test authorization and isolated database.
8. Wire API/provider/worker components only under explicit implementation and operational authorization.
9. Require Hanieh's final integrated audit and Founder release approval before production use.

### 48.7 Readiness result

The target persistence model is now structurally defined at the architecture level, but it is **not implementation-ready** until the decision dependencies and constraint contracts are closed. The current SQL remains a review draft and must not be treated as migration-ready.

### 48.8 Authorization boundary

Documentation and architecture only. No source code, SQL artifact, migration, database, role, grant, RLS policy, provider, payment, refund, worker, test environment, production system, merge, release or deployment was changed or activated. DRAFT — NOT APPROVED — DESIGN ONLY.

## 49. Subscription Logical ERD and Aggregate Ownership Map

### 49.1 Purpose and modelling rules

This logical model converts sections 47–48 into an entity/ownership map for later review. It is not a physical schema, migration, approved cardinality policy or implementation instruction.

- Platform catalog entities are global and platform-administered.
- Commercial/financial records are tenant-scoped and must carry tenant identity through every relationship.
- Provider raw evidence, its processing projection, invoice state and accounting postings are separate concepts.
- Commission records remain outside this model.
- BillingAccount and Store/Workspace are shown as unresolved domain concepts; the current repository still assumes `store_id = tenant_id`.

### 49.2 Logical relationship diagram

```mermaid
erDiagram
  PLAN_VERSION }o--|| ENTITLEMENT_SET_VERSION : selects
  PLAN_VERSION ||--o{ PRICE_VERSION : priced_as
  ENTITLEMENT_SET_VERSION ||--o{ ENTITLEMENT_GRANT : contains
  ENTITLEMENT_DEFINITION ||--o{ ENTITLEMENT_GRANT : types

  TENANT ||--o{ SUBSCRIPTION : owns_under_current_model
  SUBSCRIPTION }o--|| PLAN_VERSION : snapshots
  SUBSCRIPTION }o--|| PRICE_VERSION : snapshots
  SUBSCRIPTION ||--o{ INVOICE : billed_by
  SUBSCRIPTION ||--o{ SUBSCRIPTION_AUDIT : records
  INVOICE ||--o{ PROVIDER_EVENT_INBOX : receives_evidence
  PROVIDER_EVENT_INBOX ||--o| PAYMENT_EVENT_PROJECTION : processed_as
  SUBSCRIPTION ||--o{ BILLING_JOURNAL : posts
  INVOICE ||--o{ BILLING_JOURNAL : source_for
  BILLING_JOURNAL ||--|{ BILLING_JOURNAL_LINE : balances
  PROVIDER_EVENT_INBOX ||--o{ REFUND_REQUEST : original_payment
  REFUND_REQUEST ||--o{ REFUND_AUDIT : records
  REFUND_REQUEST ||--o{ REFUND_PROVIDER_EVIDENCE : reconciled_by

  TENANT {
    string tenant_id PK
  }
  PLAN_VERSION {
    string plan_version_id PK
    string plan_code
    int version_number
    string publication_state
  }
  PRICE_VERSION {
    string price_version_id PK
    string plan_version_id FK
    string currency_code
    string billing_interval
    string publication_state
  }
  ENTITLEMENT_SET_VERSION {
    string entitlement_set_version_id PK
    int version_number
  }
  ENTITLEMENT_DEFINITION {
    string entitlement_key PK
    string value_kind
  }
  ENTITLEMENT_GRANT {
    string entitlement_set_version_id FK
    string entitlement_key FK
    string typed_value
  }
  SUBSCRIPTION {
    string tenant_id PK
    string subscription_id PK
    string plan_version_id FK
    string price_version_id FK
    string status
    int version
  }
  INVOICE {
    string tenant_id PK
    string invoice_id PK
    string subscription_id FK
    string period_identity
    string status
    bigint total_minor_units
  }
  PROVIDER_EVENT_INBOX {
    string tenant_id PK
    string payment_event_id PK
    string provider_identity
    string payload_fingerprint
  }
  PAYMENT_EVENT_PROJECTION {
    string tenant_id PK
    string payment_event_id PK
    string verification_state
    int version
  }
  SUBSCRIPTION_AUDIT {
    string tenant_id PK
    string event_id PK
    string subscription_id FK
    int previous_version
    int resulting_version
  }
  BILLING_JOURNAL {
    string tenant_id PK
    string journal_id PK
    string source_command_id
    string status
  }
  BILLING_JOURNAL_LINE {
    string tenant_id PK
    string journal_id FK
    string account_code
    string currency_code
    bigint debit_minor_units
    bigint credit_minor_units
  }
  REFUND_REQUEST {
    string tenant_id PK
    string refund_request_id PK
    string original_payment_event_id FK
    string status
    bigint amount_minor_units
  }
  REFUND_AUDIT {
    string tenant_id PK
    string event_id PK
    string refund_request_id FK
  }
  REFUND_PROVIDER_EVIDENCE {
    string tenant_id PK
    string evidence_id PK
    string refund_request_id FK
    string provider_identity
  }
```

### 49.3 Aggregate ownership and transaction boundaries

| Aggregate / record group | Authoritative owner | Atomic write boundary | Cross-aggregate rule |
|---|---|---|---|
| Plan/price/entitlement catalog | Platform catalog administration | One catalog publication transaction | Published versions immutable; tenant cannot write |
| Subscription | Tenant subscription service | Subscription CAS + audit + outbox/journal references as required | Must use authenticated tenant and approved plan/price versions |
| Invoice | Subscription billing service | Invoice issue + frozen commercial snapshot + audit + journal/outbox as specified | Issued commercial terms never overwritten |
| Provider event inbox | Trusted provider ingress boundary | Durable event identity + immutable raw/normalized evidence | Does not itself activate subscription |
| Payment projection | Payment reconciliation service | Versioned verification/processing transition | Must reference inbox evidence; no client-authored verified state |
| Subscription journal | Billing accounting service | Balanced journal batch + source identity + audit | No posting into commission ledger |
| Refund request | Refund command service | Original-payment lock + reservation + idempotency + audit | Unknown outcome continues to reserve available refund amount |
| Refund provider evidence | Trusted refund provider boundary | Evidence append + refund projection/journal reconciliation | Never blindly replay ambiguous handoff |
| Entitlement projection | Server-side entitlement resolver | Rebuild/update from authoritative subscription/catalog state | Projection is not commercial source of truth |

### 49.4 Identity and cardinality caveats

1. **Tenant vs store:** current repository and SQL draft use tenant as store identity. This diagram does not create a Store entity or permit multiple stores under one tenant.
2. **Billing account:** whether a billing account is identical to tenant, owns one store, or owns multiple stores remains open under FIN-01. If distinct, it must be modelled as an explicit aggregate with authorized tenant/store membership and invoice ownership; do not infer it from user ID.
3. **Subscription cardinality:** the diagram's Tenant-to-Subscription relationship is deliberately one-to-many as a neutral logical possibility, not an approved commercial rule. The eventual uniqueness rule must follow FIN-01.
4. **Provider event identity:** global provider/account/event identity may be unique across tenants while reads remain tenant-scoped and non-disclosing. Verify conflict behavior under actual RLS.
5. **Journal source identity:** every posted journal must reference one stable source command and be idempotent. A single source may create multiple balanced journal batches only where explicit correction/reversal semantics require it.
6. **Refund relation:** a refund request references the original verified payment evidence; it does not directly mutate the invoice, subscription or commission ledger. Financial effects require explicit journal commands.

### 49.5 Unresolved relationship decisions

- FIN-01 determines whether Subscription belongs directly to Tenant or to a new BillingAccount aggregate.
- GOV-01 determines the canonical actor/principal and tenant membership relationship for every command.
- PAY-01 determines provider namespace/account ownership and event identity scope.
- ACC-01 determines journal batch, account and line structure.
- REF-01 determines refund-to-credit-note/invoice correction relationships.
- PRIV-01 determines retention, deletion restriction and lawful anonymization behavior.

### 49.6 Model acceptance checklist

Before any physical schema is proposed:
- Every tenant-owned foreign key must carry tenant identity.
- Every financial mutation must have a stable command identity and immutable audit evidence.
- Every posted journal must balance per currency.
- Every issued invoice must retain a frozen commercial snapshot.
- Every provider event must be authenticated before trusted reconciliation.
- Every refund must reserve against the original verified payment under one serialization boundary.
- Every entitlement must be derived from a trusted server-side source.
- No relation or posting may couple subscription billing to commission settlement.
- Effective RLS, grants and role ownership must be proven using real database roles.
- All unresolved Founder decisions remain open until explicitly recorded.

### 49.7 Authorization boundary

Logical ERD and aggregate design only. No physical schema, SQL, migration, API, database, role, grant, provider, financial operation, worker, test, release or deployment was created or activated. DRAFT — NOT APPROVED — DESIGN ONLY.


---

## 50. Tenant isolation, RLS and authorization threat matrix

**Revision:** R0.8.0  
**Review basis:** read-only source inspection at commit `a115c94f12c601b3d63696e92235d995f1ee6e09`.  
**Scope:** tenant identity, authenticated principal, membership, role-to-permission policy, transaction-local context, PostgreSQL RLS, privileged platform finance access, audit evidence, and worker boundaries.  
**Status:** architecture/security review only. This section does not certify a live database or production deployment.

### 50.1 Executive assessment

The repository contains a meaningful application-layer tenant authorization boundary: trusted principals are created from verified identity/session objects; the tenant transaction resolves and locks active membership; the caller-supplied tenant identifier is treated as a selector rather than proof of access; role permissions are default-deny; and selected tenant-owned tables use ENABLE plus FORCE ROW LEVEL SECURITY with transaction-local `app.tenant_id`.

That is **implemented source evidence**, not proof of effective isolation. The review did not connect to a database, inspect effective runtime role membership, inspect deployed grants/owners, execute cross-tenant adversarial queries, or validate every table and every migration against the live schema. RLS policy presence in migration files must not be reported as production isolation proof.

**Overall classification: PARTIAL — source-level tenant authorization exists; database-role and runtime isolation remain unverified.** No production-readiness conclusion is made.

### 50.2 Evidence inventory

| Control surface | Source evidence reviewed | Source classification |
|---|---|---|
| Trusted principal | `src/core/authenticated-principal.ts`; `src/api/authenticated-app.ts`; `src/api/rinovyx-app.ts` | SOURCE IMPLEMENTED |
| Authenticated API composition | `src/api/rinovyx-authenticated-router.ts`; `src/server.ts` | SOURCE IMPLEMENTED; runtime activation depends on configuration |
| Tenant transaction | `src/persistence/tenant-transaction.ts` | SOURCE IMPLEMENTED |
| Membership snapshot | `src/persistence/tenant-membership.ts` | SOURCE IMPLEMENTED |
| Role/permission map | `src/security/tenant-authorization.ts` | SOURCE IMPLEMENTED |
| Authorized operation wrapper | `src/security/authorized-tenant-operation.ts` | SOURCE IMPLEMENTED |
| Tenant-scoped audit | `src/security/postgres-security-audit-sink.ts`; migrations 020 and 021 | SOURCE IMPLEMENTED |
| Tenant RLS policies | migrations 001, 003, 027, 028, 030, 041, 042 and 039 (platform staff relations) | PARTIAL — migration evidence only |
| Platform finance privileged boundary | migration 039 | SOURCE IMPLEMENTED; effective grants/role ownership require database verification |
| Runtime DB identity / role membership | `src/persistence/postgres-pool-config.ts` | NOT VERIFIED — connection string is supplied externally; effective role is not asserted by the inspected pool code |
| Live RLS behavior / bypass testing | No database session or test evidence was available in this review | NOT VERIFIED |
| Worker/service database identity | Outbox migrations 042–046 reviewed by name; no live worker-role execution evidence in this bounded review | NOT VERIFIED |

### 50.3 Threat matrix

| ID | Threat / failure mode | Existing control and evidence | Classification | Required closure evidence |
|---|---|---|---|---|
| TIS-01 | Client supplies another tenant ID and gains access | `withTenantTransaction` treats tenant ID as a selector, establishes the transaction context, and reads active membership for the verified internal user under `FOR SHARE`. `authorizeTenantPermission` compares the locked membership tenant with the resource tenant. | SOURCE IMPLEMENTED | Cross-tenant API tests using two real tenants and two principals; verify non-disclosing response behavior. |
| TIS-02 | Forged request object impersonates an authenticated user | `isAuthenticatedPrincipal` accepts only objects carrying a module-private WeakSet marker. Web-session principal creation requires a verified session object; authenticated app composition installs session authentication before the RINOVYX router. | SOURCE IMPLEMENTED | End-to-end session/OIDC tests and deployed cookie, origin, CSRF and audience configuration review. |
| TIS-03 | Stale or inactive membership remains authorized | Membership is selected with status active and locked `FOR SHARE`; generation, version, role and membership ID are captured in the transaction context. Lifecycle migrations enforce versioned status transitions and audit evidence. | SOURCE IMPLEMENTED | Concurrent membership-revocation tests under the deployed isolation and connection configuration. |
| TIS-04 | Unknown permission or role silently grants access | `evaluateTenantPermission` rejects unknown permission keys and returns false when a role map has no matching grant. The authorization wrapper checks membership, tenant equality and permission before domain execution. | SOURCE IMPLEMENTED | Exhaustive permission-matrix tests, including unknown role/permission inputs and every route-to-permission mapping. |
| TIS-05 | A role receives broader rights than intended | Owner/admin/manager/editor/viewer mappings are explicit. Admin excludes security audit read, commission mutations, integration management and receipt recording; manager/editor/viewer receive narrower allowlists. | SOURCE IMPLEMENTED; policy semantics need Founder review | Approve a permission-to-role matrix for the commercial operating model and test every route. |
| TIS-06 | Tenant transaction context leaks through a pooled connection | Tenant ID is set with `set_config(..., true)` after BEGIN, so the value is transaction-local. The transaction facade is invalidated and removed from its WeakMap context before client release. | SOURCE IMPLEMENTED | Pool-reuse tests: tenant A then tenant B then no-context query on the same physical connection; prove no residual setting or facade use. |
| TIS-07 | Tenant RLS is disabled, not forced, or missing from a tenant-owned table | Several migrations explicitly enable and force RLS and bind tenant rows to `current_setting('app.tenant_id', true)`. The review did not enumerate every table and every effective policy in a live database. | PARTIAL | Automated schema inventory comparing every tenant-owned table to ENABLE/FORCE, policies, grants, ownership and tenant-aware foreign keys; run against every supported environment. |
| TIS-08 | Application role bypasses RLS | Migration 039 defines `infinyx_app` as NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE and NOREPLICATION, and rejects an existing role with unsafe attributes. | SOURCE IMPLEMENTED at migration level | Query `pg_roles`, role memberships, `current_user`, `session_user`, `current_setting('role')`, table owners and effective privileges in the deployed database. Confirm the actual DATABASE_URL principal cannot inherit or SET ROLE to a bypass role. |
| TIS-09 | RLS custom setting is treated as a secret or unforgeable identity | The application sets `app.tenant_id` transaction-locally, but a PostgreSQL custom GUC is not itself an authenticated identity token. A database principal able to issue arbitrary SQL may set a different value. | DESIGN RISK / NOT CLOSED | Treat RLS as defense in depth, not protection against arbitrary SQL execution under the application credential. Restrict SQL construction, eliminate injection paths, minimize DB privileges, and separately test the threat model for a compromised application credential. Consider a database-enforced context mechanism whose setter cannot be freely invoked by the application role, if the threat model requires that stronger boundary. |
| TIS-10 | Privileged platform finance access becomes a tenant bypass | Migration 039 isolates a NOLOGIN platform finance executor with BYPASSRLS and transfers ownership of narrowly named SECURITY DEFINER functions to it. Functions check `app.user_id`, active staff/account state and permission assignments; PUBLIC execution is revoked and the application group role receives explicit function EXECUTE grants. | SOURCE IMPLEMENTED; high-impact privileged boundary | Verify function owner, SECURITY DEFINER search_path, EXECUTE grants, role memberships, session user context, function behavior and audit output in a real database. Prove no direct table grants let `infinyx_app` bypass the functions. |
| TIS-11 | Tenant data is exposed through platform-wide reads | Platform finance functions intentionally query cross-tenant settlement data behind distinct platform permissions and SECURITY DEFINER checks. This is a privileged platform function, not a tenant API capability. | SOURCE IMPLEMENTED; policy-sensitive | Founder-approved platform-finance access matrix, separation-of-duties tests and audit review. Confirm tenant roles cannot call or infer these functions. |
| TIS-12 | Security denial audit is rolled back with the rejected operation | Permission denials are recorded in the tenant transaction and returned as a denial outcome; the wrapper rejects after the transaction commits. Membership bootstrap denial is recorded globally only after the tenant transaction is rolled back and its client released. | SOURCE IMPLEMENTED | Fault-injection tests for audit insert failure, transaction commit failure, pool size one and denial persistence. |
| TIS-13 | Tenant audit or financial evidence is altered after creation | Migrations 020/021 provide append-only audit triggers; migration 030 protects the commission ledger; migration 041 protects payment receipt evidence. | SOURCE IMPLEMENTED for reviewed relations | Verify ownership and grants prevent TRUNCATE/trigger disable/owner-level mutation; extend the inventory to every audit and financial evidence table. |
| TIS-14 | Cross-tenant references are created by mixing identifiers | Several reviewed tables use composite tenant-aware foreign keys, including commission assessment/order/campaign and settlement item/statement/assessment relations. | PARTIAL | Full relational inventory; every tenant-owned FK must include tenant identity or prove a deliberate global reference. |
| TIS-15 | Invitation-token lookup crosses tenant RLS without a controlled privileged boundary | Migration 003 defines a SECURITY DEFINER token-hash lookup, fixes search_path and revokes PUBLIC execution; invitation acceptance calls the function before setting tenant-local context. The complete effective EXECUTE grant and function-owner path must be verified. | BLOCKED pending privilege-path verification | Inspect all later grants and the live function ACL/owner; prove only the intended application role can execute it and that token hash lookup returns no tenant data beyond the minimum tenant selector. |
| TIS-16 | App code or a background worker uses an overprivileged database role | The inspected pool factory accepts externally supplied DATABASE_URL and does not itself assert the effective database role. Outbox tables have RLS and restricted write grants in reviewed migrations, but no worker runtime role was established here. | NOT VERIFIED | Identify every API, migration, worker and operator credential; verify login attributes, memberships, grants, ownership and role separation. Worker activation remains separately gated. |
| TIS-17 | Platform or tenant permission changes are not attributable | Membership and platform staff lifecycle migrations add audit constraints/triggers; authorization denials have a security audit sink. | SOURCE IMPLEMENTED; end-to-end coverage unknown | Verify all role assignment, permission catalog and owner-transfer paths produce immutable, correlated audit records. |
| TIS-18 | A route bypasses the shared authorization wrapper | The authenticated router composes many child routers and documents their independent enforcement. This bounded review inspected commission and order entry points but not every child route and every database query. | PARTIAL | Route inventory mapping every endpoint to principal source, tenant transaction, permission, suspension rule, audit and SQL tenant predicate. |

### 50.4 Material findings requiring closure

**F-50-01 — RLS context is a transaction-scoped application assertion, not an unforgeable database identity.**  
The current pattern is useful and materially reduces accidental cross-tenant access. It does not, by itself, prevent arbitrary SQL executed under the application database credential from changing a custom GUC. SQL injection or a compromised application credential can therefore undermine the RLS selector. The threat model must explicitly state this limitation; do not describe the GUC as cryptographic or caller-proof isolation.

**F-50-02 — Effective database principal is externally configured and not attested by the pool.**  
Migration 039 creates or validates a safe NOLOGIN `infinyx_app` group role, but `DATABASE_URL` supplies the connection identity and the inspected pool code does not assert the connected role or prove its memberships. Migration success does not prove the deployed login role inherits only the intended application privileges. This is a release-blocking verification item.

**F-50-03 — BYPASSRLS finance executor is a high-impact privileged boundary.**  
The executor is NOLOGIN and its privileges are mediated by narrowly named SECURITY DEFINER functions with actor/permission checks. This is a defensible pattern only if ownership, function ACLs, search_path, role memberships, and all underlying table grants are verified in the deployed database. A single unsafe function or inherited role can expose all tenant finance records.

**F-50-04 — Invitation token lookup needs a complete function ACL proof.**  
The migration revokes PUBLIC access to the SECURITY DEFINER lookup, while application code calls it before tenant context is established. The intended application EXECUTE grant and effective function owner must be traced across all migrations and confirmed in the live database. Until then, classify the privileged entry path as blocked for release verification, not as proven available or proven exploitable.

**F-50-05 — Source inspection is not a substitute for live adversarial isolation tests.**  
The review has not run PostgreSQL with the actual application login, a tenant-A/tenant-B dataset, an empty tenant context, a reused pooled connection, a worker identity, or a platform finance identity. No RLS, grants, or tenant isolation test is marked PASS.

### 50.5 Required verification protocol before release

The following is a test plan, not permission to execute it against production:

1. **Role inventory:** capture `pg_roles`, `pg_auth_members`, `session_user`, `current_user`, role settings, table owners, function owners and effective table/function ACLs for every runtime credential.
2. **RLS inventory:** for every tenant-owned table, capture `relrowsecurity`, `relforcerowsecurity`, policies, owner, grants and tenant-aware foreign keys. Include views, partitions, SECURITY DEFINER functions and triggers.
3. **Cross-tenant matrix:** with two real tenants, prove tenant A cannot read, update, delete, insert into or reference tenant B data through every API and direct application-role query.
4. **Context lifecycle:** prove transaction-local tenant and user settings do not survive commit, rollback, failed BEGIN, failed COMMIT, connection destruction or pool reuse.
5. **Role escalation:** prove the app login cannot SET ROLE, inherit, assume, or obtain the platform executor or any owner/BYPASSRLS role.
6. **Privileged function review:** enumerate all SECURITY DEFINER functions; validate fixed search_path, minimal owner privileges, PUBLIC revocation, explicit EXECUTE grants, actor binding and denial audit.
7. **Worker separation:** prove each outbox worker has only the minimum claim/complete permissions and cannot invoke tenant-facing or platform-finance privileged functions.
8. **Failure injection:** audit sink failure, membership revocation race, stale membership generation, transaction rollback failure, ambiguous COMMIT, and unauthorized function execution must fail closed.
9. **Evidence retention:** preserve SQL output, test version, schema migration version, role identity and commit SHA in a security verification report. Redact secrets and personal data.

### 50.6 Acceptance gates

| Gate | Required outcome | Current state |
|---|---|---|
| G-50-A Principal provenance | Only verified session/OIDC identity can create a trusted principal | SOURCE IMPLEMENTED; end-to-end verification pending |
| G-50-B Membership and permission | Active tenant membership and explicit permission required for every tenant operation | SOURCE IMPLEMENTED; complete route matrix pending |
| G-50-C RLS schema coverage | Every tenant-owned table has correct ENABLE/FORCE and policy | NOT VERIFIED |
| G-50-D Runtime role | API login is non-superuser, non-owner, non-BYPASSRLS and least-privileged | NOT VERIFIED |
| G-50-E GUC threat model | Custom GUC limitation is documented and mitigated in the SQL-injection/credential-compromise threat model | OPEN |
| G-50-F Platform finance boundary | Executor/function ownership, ACLs and actor checks are proven in database | NOT VERIFIED |
| G-50-G Invitation lookup | Function owner and exact EXECUTE grants are proven | BLOCKED |
| G-50-H Adversarial tests | Cross-tenant and pooled-connection tests pass against the real application role | NOT RUN |
| G-50-I Worker identity | Worker credentials and outbox permissions are isolated and proven | NOT VERIFIED |
| G-50-J Audit durability | Denial and privileged action evidence survives expected failure paths | SOURCE IMPLEMENTED; failure-injection tests pending |

**Section 50 disposition: REVISE REQUIRED / NOT RELEASE-READY.** Application-level authorization controls are present in source, but the effective database security boundary has not been proven. G-50-C through G-50-J remain open. No finding in this section authorizes a migration, database role/grant change, provider action, payment action, worker activation, merge or deployment.

### 50.7 Authorization boundary

This is a static read-only review and architecture record only. No source code, SQL migration, database schema, role, grant, provider, financial operation, worker, test execution, release or deployment was changed or activated. Existing document status remains **DRAFT — NOT APPROVED — DESIGN ONLY**.


---

## 51. Tenant security closure plan and verification evidence matrix

**Revision:** R0.9.0  
**Parent review:** Section 50, R0.8.0.  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY.  
**Purpose:** convert the Section 50 findings into a dependency-ordered closure plan. This section defines work packages and acceptance evidence; it does not authorize execution.

### 51.1 Closure order

| Order | Work package | Priority | Dependency | Deliverable | Exit condition |
|---|---|---|---|---|---|
| SEC-51-A | Invitation lookup privilege trace | P0 — release blocker | Exact migration history and live function ACL | Function owner, SECURITY DEFINER status, fixed search_path, PUBLIC ACL, app-role EXECUTE grant and caller path report | The application call is proven executable only by the intended principal, with no broader tenant data exposure |
| SEC-51-B | Runtime database identity proof | P0 — release blocker | Staging DB access and exact runtime credential inventory | Role/membership/owner/BYPASSRLS report for API, migration, operator, platform executor and worker credentials | API login cannot become owner, superuser, platform executor or any bypass role |
| SEC-51-C | Complete RLS coverage inventory | P0 — release blocker | Migration inventory and deployed schema snapshot | Table/view/partition/policy/grant matrix | Every tenant-owned relation has intentional RLS, FORCE RLS where required, correct policy and least-privilege grants |
| SEC-51-D | Platform finance executor review | P0 — release blocker | SEC-51-B and SEC-51-C | SECURITY DEFINER function inventory and adversarial authorization report | Every privileged function has safe owner, search_path, ACL, actor binding, permission check and durable audit |
| SEC-51-E | SQL-injection and GUC threat-model closure | P1 — security architecture | Agreed application/database threat model | Threat model decision and mitigation design | Custom GUC is explicitly treated as mutable by the DB session; required residual-risk controls are accepted |
| SEC-51-F | Tenant route authorization inventory | P1 — security architecture | Complete route list at fixed commit | Route-to-principal/tenant/permission/suspension/audit/SQL-scope matrix | Every route has one traceable enforcement path; no direct tenant SQL path is unaccounted for |
| SEC-51-G | Pool and transaction adversarial tests | P1 — verification | Test DB with same role as staging | Automated isolation, context cleanup, concurrency and failure-injection results | Cross-tenant access and stale-context tests pass under real pool reuse |
| SEC-51-H | Worker identity and outbox authorization | P1 — execution boundary | Worker inventory and role model | Worker-to-table/function privilege matrix | Each worker has only the required claim/complete scope; no implicit API or platform-finance privilege |
| SEC-51-I | Evidence package and independent review | P2 — final gate | SEC-51-A through SEC-51-H | Versioned security evidence bundle tied to commit and schema version | All P0/P1 findings closed or explicitly accepted by Founder with documented residual risk |

### 51.2 Required artifacts per work package

**SEC-51-A — Invitation lookup**
- Full migration search for every CREATE/ALTER/GRANT/REVOKE concerning `lookup_tenant_for_invitation_token(bytea)`.
- Exact database output for `pg_proc.proowner`, `prosecdef`, `proconfig`, `proacl`, and effective EXECUTE privileges.
- Caller trace from `withInvitationTenantTransaction` to the active database login.
- Negative tests for PUBLIC, unrelated tenant users and unrelated application roles.

**SEC-51-B — Runtime identity**
- Credential inventory by workload; no secret values in the report.
- `pg_roles` attributes and recursive `pg_auth_members` membership closure.
- Effective `session_user`, `current_user`, role and ownership for API and worker sessions.
- Proof that the API credential cannot SET ROLE or inherit platform executor, schema owner or migration-owner privileges.

**SEC-51-C — RLS coverage**
- Inventory all tenant-bearing tables, partitions, views, materialized views and functions.
- Compare each relation's owner, RLS enabled/forced flags, policies, grants and tenant-aware FK constraints.
- Identify any privileged view/function that reads tenant tables outside the caller's RLS scope.
- Explicitly classify global catalog tables and platform-only tables so they are not incorrectly treated as tenant data.

**SEC-51-D — Platform finance**
- Enumerate every SECURITY DEFINER function, not only functions created by migration 039.
- Validate the function owner is the dedicated NOLOGIN executor and that the executor has no unnecessary schema/table rights.
- Validate fixed search_path, argument validation, actor/session binding, role permission, row locking, idempotency and audit behavior.
- Prove application code cannot directly update settlement payment or statement rows or insert arbitrary commission ledger entries.

**SEC-51-E — GUC threat model**
- State that `app.tenant_id` and `app.user_id` are session settings, not independently authenticated claims.
- Distinguish accidental application query bugs from arbitrary SQL execution and credential compromise.
- If stronger DB-enforced tenant context is required, prepare a separate design for a restricted context setter or per-tenant credential/role strategy. Do not choose one without security and operational review.
- No security control may rely on hiding a GUC name or assuming an ordinary application role cannot call `set_config`.

**SEC-51-F — Route matrix**
For every authenticated route, record:
1. authentication middleware and trusted principal accessor;
2. tenant selector source and validation;
3. membership verification and transaction entry point;
4. exact permission key and role allowlist;
5. suspension policy, if applicable;
6. audit event and correlation identity;
7. tenant predicates and RLS-protected relations touched;
8. external side effects, outbox identity and idempotency boundary;
9. negative tests for missing, inactive, cross-tenant and underprivileged callers.

### 51.3 Evidence quality levels

| Level | Meaning | May be called PASS? |
|---|---|---|
| E0 — Design statement | Architecture document or implementation claim | No |
| E1 — Source evidence | Exact code/migration at a pinned commit | No; source alignment only |
| E2 — Static database definition | Migration/schema/ACL definitions inspected, not deployed | No; definition coverage only |
| E3 — Live database observation | Query output from the actual target database and runtime role | Only for the observed environment and timestamp |
| E4 — Adversarial verification | Reproducible tests against the actual runtime role and representative data | Yes, limited to the tested controls and version |
| E5 — Independent closure | Reviewer other than the implementer validates E3/E4 artifacts and residual risks | Required for final security acceptance |

No Section 50 finding currently has E3 or E4 evidence attached. The current work is primarily E1/E2.

### 51.4 Permission boundary and sequencing

The following may proceed as read-only source review and documentation: migration text search, route inventory, static grant/function inventory, source-to-route trace, and test-plan preparation.

The following require a separate explicit Founder authorization before execution: connecting to a target database; running SQL against staging or production; creating or altering roles/grants/owners/policies/functions; adding or executing a migration; changing runtime credentials; running worker processes; performing payment or settlement operations; enabling production routes; merging, releasing or deploying.

If a source-level gap is found, record the exact file and proposed correction first. Do not silently repair it through a migration or code change under this architecture-only authorization.

### 51.5 Exit decision

Tenant isolation is not accepted for release until all P0 work packages have E3/E4 evidence and all P1 work packages have either E4 evidence or a Founder-approved, time-bounded residual-risk record. E5 independent review is required before final integrated security acceptance.

**Section 51 disposition: PLAN DEFINED — EXECUTION NOT AUTHORIZED.** Section 50 remains REVISE REQUIRED / NOT RELEASE-READY. The subscription and commission ledgers remain separate. No migration, code, role, grant, database, provider, financial operation, worker, release or deployment action is authorized by this plan.


---

## 52. Authenticated API route-to-authorization coverage map

**Revision:** R1.0.0  
**Review basis:** static inspection of the authenticated API router modules at commit `b500bacb52cbc8f1bc76c8cf84093220c7d73d49`.  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY.  
**Scope limitation:** route declarations and shared authorization entry points were inspected. This is not a complete SQL/data-flow audit of every handler, nor an executed authorization test report.

### 52.1 Router composition

The authenticated router composes the following tenant and platform modules behind the authenticated API application:

| Module | Main route family | Observed enforcement entry | Static result |
|---|---|---|---|
| `platform-finance-router.ts` | `/finance/*` | Dedicated platform transaction + SECURITY DEFINER authorization functions | SPECIAL PRIVILEGED PATH |
| `tenant-router.ts` | `/tenant/*` | Bootstrap-specific transaction for tenant creation; shared authorized operation for tenant profile/membership routes | MIXED PATH |
| `rinovyx-workspace-router.ts` | `/workspaces` | Active-user directory service with a separate directory pool path | SPECIAL DIRECTORY PATH |
| `rinovyx-dashboard-router.ts` | dashboard routes | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-store-router.ts` | store profile and products | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-customer-router.ts` | customers and lead conversion | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-follow-up-router.ts` | follow-up list/create/update and agent suggestion | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-order-router.ts` | order read/write, lifecycle, payment receipt | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-marketing-router.ts` | campaign CRUD and draft generation | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-marketing-agent-router.ts` | marketing plan and performance | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-analytics-agent-router.ts` | analytics summary | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-sales-assistant-router.ts` | sales reply suggestion | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-commission-router.ts` | commission assessment, statements and payment submissions | `runAuthorizedTenantOperation`; selected endpoints hard-disabled | SHARED TENANT GUARD |
| `rinovyx-suspension-router.ts` | merchant suspension start/reactivation | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-dispute-router.ts` | dispute submit/review/read | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |
| `rinovyx-adjustment-router.ts` | adjustment propose/approve/post/read | `runAuthorizedTenantOperation` | SHARED TENANT GUARD |

The standard tenant operation path is consistent at the router boundary: authenticated principal, tenant selector, explicit permission key, audit context, transaction wrapper, and tenant-owned SQL callback. The three special paths—platform finance, tenant bootstrap and workspace directory—must remain explicit exceptions with their own security tests. They must not be treated as automatically covered by the shared wrapper.

### 52.2 Permission mapping observed in route declarations

| Domain operation | Permission key observed | Role-policy implication |
|---|---|---|
| Tenant/store read | `tenant.read` | Owner, admin, manager, editor and viewer |
| Tenant settings update | `tenant.settings.manage` | Owner and admin |
| Tenant member read | `tenant.members.read` | Owner, admin, manager, editor and viewer |
| Tenant member lifecycle | `tenant.members.manage` | Owner and admin |
| Customer read | `customer.read` | All tenant roles |
| Customer create/update/archive/convert | `customer.create` / `customer.update` | Owner, admin, manager and editor, subject to exact route action |
| Follow-up read / agent suggestion | `customer.read` | All tenant roles |
| Follow-up create/update | `customer.followup.manage` | Owner, admin and editor; manager is not included by the current map |
| Product read | `product.read` | All tenant roles |
| Product create/update/archive | `product.create` / `product.update` | Owner, admin, manager and editor |
| Order read | `order.read` | All tenant roles |
| Order create/update/cancel | `order.create` / `order.update` / `order.cancel` | Owner, admin and manager; editor has create/update but not cancel |
| Seller payment receipt record | `order.payment.receipt.record` | Owner only under the current ADMIN filter and other role allowlists |
| Marketing read/manage | `marketing.read` / `marketing.manage` | Read is broad; manage is owner/admin/manager/editor |
| Sales reply suggestion | `sales.reply.suggest` | Owner, admin and manager |
| Analytics/dashboard | `report.read` | All tenant roles |
| Commission read | `commission.read` | All tenant roles |
| Commission assessment, suspension and reactivation | `commission.manage` | Owner only under the current role map |
| Dispute submit/review | `commission.dispute.submit` / `commission.dispute.review` | Owner only under the current role map |
| Adjustment proposal/approval/post | `commission.adjustment.propose` / `commission.manage` | Owner only under the current role map |

The role implications above are derived from the source permission arrays, not a Founder-approved product access policy. The manager omission for follow-up management and the owner-only financial actions require explicit product/security acceptance before launch. The owner-only restriction for seller payment receipt recording is consistent with the current ADMIN exclusion but must be confirmed against the intended merchant operating model.

### 52.3 Intentionally disabled tenant endpoints

The commission router returns an unavailable response for merchant commission-rate mutation. The tenant-facing commission payment-submission verification/rejection routes are also hard-disabled; verification and rejection are provided through the separate platform-finance boundary. These are fail-closed source behaviors and must not be represented as operational payment processing availability.

The platform finance routes include settlement listing, payment-submission listing/detail, verification and rejection. Their authorization is not derived from tenant role permissions; it is based on platform staff roles and the dedicated privileged function boundary described in Section 50.

### 52.4 Special-path controls and open questions

**API authentication:** `createAuthenticatedApiApp` composes the OIDC BFF, PostgreSQL session store and session-auth middleware before mounting the authenticated router. `server.ts` activates this composition only when the authenticated API configuration flag is enabled and performs schema readiness checks before server startup. Runtime flag state and deployed secrets were not inspected.

**Tenant creation:** `tenant-router.ts` uses a bootstrap-specific transaction and sets transaction-local `app.user_id` and `app.tenant_id` before inserting the new tenant and owner membership. This path requires dedicated tests proving that the user context comes only from the verified principal, the tenant identifier is server-generated, the first owner membership is atomic, and a caller cannot create membership in an existing tenant through this bootstrap route.

**Workspace directory:** `rinovyx-workspace-router.ts` delegates to an active-user workspace directory service rather than the ordinary tenant transaction wrapper. The directory path must prove that the verified internal user ID is the only directory selector and that the permissive SELECT policies introduced by migration 027 cannot be used for writes or cross-user discovery.

**Platform finance:** `platform-finance-router.ts` sets an empty tenant context and a verified `app.user_id` inside a dedicated transaction, then calls named platform SECURITY DEFINER functions. It must be tested with an unprivileged tenant user, inactive staff, revoked staff assignment, missing permission, self-submitted payment and a valid independent verifier/reviewer.

### 52.5 Route coverage findings

| ID | Finding | Classification | Required next evidence |
|---|---|---|---|
| ROUTE-52-01 | The majority of tenant domain routers use the shared `runAuthorizedTenantOperation` path and declare explicit permission keys. | SOURCE IMPLEMENTED | Full handler-to-SQL trace and negative route tests |
| ROUTE-52-02 | Platform finance, tenant bootstrap and workspace directory are special paths and are not covered by the standard wrapper. | SOURCE IMPLEMENTED | Dedicated threat tests for each path |
| ROUTE-52-03 | Current role policy makes commission mutations and merchant suspension owner-only; receipt capture is owner-only; follow-up management excludes manager. | SOURCE IMPLEMENTED; PRODUCT POLICY NOT APPROVED | Founder approval of the merchant role/permission matrix |
| ROUTE-52-04 | Some commission mutation/verification routes are deliberately unavailable in the tenant API and must not be exposed as working features. | SOURCE IMPLEMENTED | Route contract tests and API capability documentation |
| ROUTE-52-05 | Router composition includes all inspected modules, but route declarations alone do not prove every SQL statement is tenant-filtered or every callback avoids external side effects. | PARTIAL | Complete route/SQL/side-effect matrix and integration tests |
| ROUTE-52-06 | The workspace directory's helper implementation and the invitation lookup ACL need separate exact-source and database privilege verification. | NOT VERIFIED / BLOCKED | SEC-51-A, SEC-51-B, SEC-51-C and SEC-51-H evidence |

### 52.6 Acceptance gates

- Every route has a stable permission key or a documented, independently tested privileged path.
- Every role-to-permission mapping is approved by the Founder and tested as an exhaustive matrix.
- Every route's tenant selector is treated as untrusted input and matched to the transaction's verified tenant.
- Every special path has dedicated tests and a documented trust boundary.
- Every tenant SQL statement is either tenant-scoped directly or protected by a verified RLS policy; no route relies on route-level authorization alone.
- Every external side effect is idempotent and isolated behind the approved outbox/provider boundary.
- Disabled endpoints remain unavailable until a separate authorization and implementation decision is approved.
- The final report includes exact commit SHA, database schema version and test environment.

**Section 52 disposition: STATIC ROUTE MAP COMPLETE — SECURITY COVERAGE PARTIAL.** The route-to-permission inventory is established at source level. Founder policy approval, complete handler-to-SQL tracing, special-path verification and adversarial tests remain open. No route, permission, source code, database, role, grant, provider, payment operation, worker, release or deployment was changed or activated.

### 52.7 Authorization boundary

This section is a static source review and architecture record only. Existing document status remains **DRAFT — NOT APPROVED — DESIGN ONLY**.


---

## 53. Privileged database function and workspace-directory review

**Revision:** R1.1.0  
**Review commit:** `2c2e126ee9d88001b494653f370f7228eb195464`.  
**Evidence class:** E1/E2 — pinned source and migration definitions only.  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY.

### 53.1 SECURITY DEFINER inventory in the bounded source set

| Function | Defined in | Owner assignment / ACL observed | Purpose | Review result |
|---|---|---|---|---|
| `lookup_tenant_for_invitation_token(bytea)` | Migration 003 | SECURITY DEFINER; fixed `pg_catalog, public` search_path; PUBLIC revoked; explicit owner and application EXECUTE grant not established in the reviewed definition | Resolve tenant selector from invitation token hash before tenant context exists | BLOCKED — effective caller privilege path must be proven |
| `platform_check_permission(uuid,text)` | Migration 039 | Owner assigned to `infinyx_platform_finance_executor`; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Check active platform staff and role permission against transaction-local actor ID | SOURCE IMPLEMENTED; live role and ACL proof pending |
| `platform_record_authorization_denial(uuid,text,text)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Append platform authorization denial event | SOURCE IMPLEMENTED; audit-abuse and durability tests pending |
| `platform_verify_payment(uuid,uuid)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Verify eligible platform payment submission and post its finance effects | HIGH-IMPACT PRIVILEGED PATH; database verification pending |
| `platform_reject_payment(uuid,uuid,text)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Reject eligible platform payment submission | HIGH-IMPACT PRIVILEGED PATH; database verification pending |
| `platform_list_payment_submissions(uuid)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Read platform payment submissions | CROSS-TENANT READ PATH; database verification pending |
| `platform_get_payment_submission(uuid,uuid)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Read a specific platform payment submission | CROSS-TENANT READ PATH; database verification pending |
| `platform_list_settlements(uuid)` | Migration 039 | Same executor owner; PUBLIC revoked; EXECUTE granted to `infinyx_app` | Read platform-wide settlements | CROSS-TENANT READ PATH; database verification pending |
| `audit_platform_staff_security_change()` | Migration 039 | SECURITY DEFINER; executor owner; PUBLIC revoked; trigger invocation | Write staff/role assignment audit events | SOURCE IMPLEMENTED; trigger and owner verification pending |
| `revoke_platform_staff_sessions()` | Migration 039 | SECURITY DEFINER; executor owner; PUBLIC revoked; trigger invocation | Revoke sessions and increment user security generation after staff access changes | SOURCE IMPLEMENTED; trigger and owner verification pending |

The inventory above covers the SECURITY DEFINER functions found in the two specifically inspected migration files and their directly related router/transaction paths. It is not a repository-wide proof that no other SECURITY DEFINER function exists. A full migration-wide and live-catalog inventory remains required.

### 53.2 Invitation lookup — privilege path unresolved

Migration 003 creates `lookup_tenant_for_invitation_token(bytea)` as SECURITY DEFINER, fixes its search path, returns only the tenant identifier associated with the supplied token hash, and revokes all privileges from PUBLIC. The invitation transaction calls this function after BEGIN and before setting `app.tenant_id`; the token hash is required to be a 32-byte Buffer and is supplied as a bound parameter.

**Critical unresolved point:** the inspected definition does not itself grant EXECUTE to `infinyx_app` or another named application role. The bounded review has not established a later grant, the function owner in the deployed database, or the actual login-to-group-role membership path. Therefore the source call path is visible, but successful execution under the intended production credential is not proven.

Required closure:
1. Trace every migration after 003 for CREATE/ALTER/GRANT/REVOKE affecting this exact function signature.
2. Query the deployed `pg_proc` owner, `prosecdef`, `proconfig`, `proacl` and effective privileges.
3. Identify the exact login role used by the API and prove its only relevant path to EXECUTE.
4. Test invalid, expired, consumed, revoked and cross-tenant invitation tokens using that exact role.
5. Confirm that no token-derived response reveals membership or tenant data beyond the minimum required to accept the invitation.

Until these artifacts exist, classify invitation acceptance as **BLOCKED FOR SECURITY RELEASE VERIFICATION**, not as confirmed broken and not as proven safe.

### 53.3 Platform finance executor — least-privilege review

Migration 039 creates `infinyx_platform_finance_executor` as NOLOGIN, NOSUPERUSER, NOBYPASS-independent except that it explicitly has BYPASSRLS, and without database creation, role creation or replication attributes. The role receives column-scoped update privileges for payment submissions and settlement statements, selected reads, ledger inserts, audit inserts, and the minimum session-revocation column privileges visible in the migration. The SECURITY DEFINER functions are assigned to this role. PUBLIC execution is revoked and the functions are granted to the NOLOGIN `infinyx_app` group role.

Positive design properties:
- The executor is not intended to authenticate directly.
- The app group role is explicitly created or validated as NOLOGIN, NOSUPERUSER, NOBYPASSRLS, NOCREATEDB, NOCREATEROLE and NOREPLICATION.
- Platform functions bind their actor argument to transaction-local `app.user_id`.
- Finance functions independently check active user account, active staff status and the relevant platform permission.
- Function search_path is fixed to `pg_catalog, public`.
- The executor's schema CREATE privilege is revoked after function ownership is assigned.
- Function PUBLIC ACLs are revoked.

Residual high-impact risks:
- BYPASSRLS makes the executor a database-wide privilege boundary. Any function owned by it must be reviewed as privileged code, including functions not in migration 039.
- The application login's role memberships and ability to SET ROLE are not visible in source and have not been checked against the live database.
- Function owner privileges and all underlying table grants have not been queried from the deployed catalog.
- The exact behavior of platform finance functions under RLS, triggers, concurrent verification, duplicate submissions and transaction failure has not been exercised against PostgreSQL.
- The source migration alone cannot prove that the actual application connection cannot obtain owner or executor privileges through another role membership.

**Disposition:** defensible source-level separation pattern, but not accepted as a proven database security boundary until SEC-51-B, SEC-51-C and SEC-51-D have E3/E4 evidence.

### 53.4 Platform denial-audit function — caller scope

The denial-audit function checks that the supplied actor matches `app.user_id`, and constrains permission and reason values to enumerated sets. The authenticated platform finance router invokes it after the platform permission check denies access, then commits the denial event before returning a non-disclosing response.

The function is executable by `infinyx_app`; it does not independently require that the actor be an active platform staff member or hold the permission named in the denial event. This is consistent with recording denials for unauthorized callers, but it means the database function itself is an audit-write primitive available to the application group role when the actor GUC is set.

Required controls:
- Keep the function's accepted permission/reason vocabulary closed and bounded.
- Ensure only the trusted API path can set the actor context in normal operation; retain the Section 50 warning that a custom GUC is mutable by arbitrary SQL under the same DB credential.
- Apply rate limits and alerting for denial-event volume.
- Test that denial-audit failure fails closed and that forged or repeated events cannot suppress, overwrite or impersonate successful privileged actions.
- Verify append-only ownership and grants on the audit table.

Classification: **SOURCE IMPLEMENTED — ABUSE RESISTANCE NOT VERIFIED.**

### 53.5 Workspace directory path

The `GET /workspaces` route:
- requires a trusted authenticated principal;
- sets no-store response headers;
- delegates to `listActiveUserWorkspaces`;
- uses `BEGIN READ ONLY`;
- sets `app.user_id` transaction-locally from the verified principal;
- binds that user ID as a SQL parameter;
- selects only active memberships and joins the tenant display name;
- exposes no generic query callback for writes;
- commits or rolls back and releases the pooled client.

This is a deliberately cross-tenant read of the authenticated user's own active workspace list, rather than a tenant-selected operation. It is reasonable only if the membership RLS policy is keyed to the trusted `app.user_id`, the runtime login has no broader direct read path, and the directory query cannot be reused as a general tenant discovery endpoint.

Open evidence:
- exact deployed RLS policy on `tenant_memberships` and `tenants`;
- effective grants for the API login;
- negative tests for user A attempting to list user B's memberships;
- pooled-connection context reset and no-context behavior;
- verification that inactive, revoked and pending memberships are never returned.

Classification: **SOURCE IMPLEMENTED — DATABASE POLICY AND ADVERSARIAL TESTS NOT VERIFIED.**

### 53.6 New closure findings

| ID | Finding | Priority | Current classification | Closure |
|---|---|---|---|---|
| PRIV-53-01 | Invitation token lookup has PUBLIC revoked, but its intended application EXECUTE grant and effective owner path are not established by the inspected migration. | P0 | BLOCKED | Full migration grant trace plus live function ACL and role-membership evidence |
| PRIV-53-02 | The platform finance executor is a BYPASSRLS function owner with cross-tenant financial read/write privileges. | P0 | SOURCE DESIGN PRESENT; LIVE BOUNDARY UNVERIFIED | Enumerate all executor-owned functions, grants, memberships and direct table privileges in target DB |
| PRIV-53-03 | The platform denial-audit function is executable by the application group role and validates actor GUC plus bounded values, not active staff authorization. | P1 | SOURCE IMPLEMENTED; ABUSE RESISTANCE UNVERIFIED | Threat test, rate limit, append-only proof and audit failure injection |
| PRIV-53-04 | Workspace directory is a cross-tenant user-scoped read relying on `app.user_id` and RLS rather than tenant transaction context. | P1 | SOURCE IMPLEMENTED; RLS DEPENDENCY UNVERIFIED | Two-user adversarial test and live policy/grant inspection |
| PRIV-53-05 | The inspected migration set is not yet a complete repository-wide SECURITY DEFINER inventory. | P0 | PARTIAL | Exhaustive migration scan plus live `pg_proc` inventory, including triggers and views |

### 53.7 Required database evidence queries (plan only)

The following query families must be run only in an explicitly authorized non-production verification environment first. They are not executed by this review.

- Function catalog: `pg_proc`, `pg_namespace`, owner role, `prosecdef`, `proconfig`, argument identity and ACL.
- Role graph: `pg_roles`, `pg_auth_members`, role inheritance and SET options, login identity and session identity.
- Effective privileges: `has_function_privilege`, `has_table_privilege`, schema privileges and column privileges for every runtime credential.
- RLS: `pg_class.relrowsecurity`, `relforcerowsecurity`, `pg_policy`, relation owner and partition membership.
- Trigger inventory: `pg_trigger`, trigger function owner, enabled state and referenced relation.
- Session identity: `session_user`, `current_user`, `current_setting('role')`, `app.user_id` and `app.tenant_id` across pool reuse.

The report must capture the environment identifier, schema migration version, query timestamp, runtime role identity and exact source commit. Credentials and personal data must be excluded.

### 53.8 Section disposition

**PRIVILEGED DATABASE REVIEW: REVISE REQUIRED — NOT RELEASE-READY.** The source contains explicit privileged-function patterns and a distinct platform executor, but the invitation lookup grant path, full SECURITY DEFINER inventory, live role graph, effective ACLs, RLS behavior and adversarial tests remain unproven.

No database connection, SQL execution, migration, role/grant change, source-code change, provider action, financial operation, worker activation, merge, release or deployment occurred. Section 53 does not authorize any of those actions.


---

## 54. Subscription entitlement enforcement and runtime integration review

**Revision:** R1.2.0  
**Review commit:** `efc8b34e8f5615c3cb3a6cc86f886ed26f54d919`.  
**Scope:** plan publication, entitlement evaluator, subscription persistence ports, authenticated API composition and RINOVYX route enforcement.  
**Evidence class:** E1 — pinned source inspection.  
**Status:** DRAFT — NOT APPROVED — DESIGN ONLY.

### 54.1 Executive result

The repository contains a fail-closed plan identity catalog and a pure server-side feature entitlement evaluator. However, the four plans are all draft, have no price version or entitlement-set version, and are not purchasable. The entitlement evaluator accepts a trusted snapshot as an input but the inspected subscription repository does not expose an entitlement-snapshot loading operation. The authenticated RINOVYX API router does not mount a subscription router, and the inspected domain routers do not invoke `assertFeatureEntitled`.

**Disposition: SUBSCRIPTION FEATURE GATING IS DESIGN/DOMAIN FOUNDATION ONLY — NOT ACTIVE IN THE AUTHENTICATED STORE API.** This is consistent with the current PR description; it must not be represented as a completed subscription paywall or active plan enforcement.

### 54.2 Source evidence

| Component | Pinned source | Observed behavior | Classification |
|---|---|---|---|
| Plan identity catalog | `src/subscriptions/plan-catalog.ts` | Basic, Professional, Pro and Business are hard-coded as draft; priceVersionId, entitlementSetVersionId and effective windows are null | SOURCE IMPLEMENTED; NO PLAN PUBLISHED |
| Plan availability guard | `evaluatePlanAvailability`, `assertPlanPurchasable` | Fail-closed on draft/retired state, missing price, missing entitlement set and invalid/effective windows | SOURCE IMPLEMENTED |
| Feature evaluator | `src/subscriptions/entitlements.ts` | Validates feature key, trusted snapshot shape, store identity, active status, entitlement-set ID and effective time window | SOURCE IMPLEMENTED; PURE DOMAIN FUNCTION |
| Feature assertion | `assertFeatureEntitled` | Throws a typed denial when evaluator rejects the supplied snapshot | SOURCE IMPLEMENTED; NO ROUTE CALL OBSERVED |
| Subscription repository port | `src/subscriptions/subscription-repository.ts` | Tenant-scoped aggregate read/create-pending/compare-and-swap with audit boundary | SOURCE IMPLEMENTED |
| Subscription service | `src/subscriptions/subscription-service.ts` | Applies subscription lifecycle commands through a unit of work | SOURCE IMPLEMENTED |
| PostgreSQL subscription UoW | `src/subscriptions/postgres-subscription-unit-of-work.ts` | Reads and mutates subscription aggregate under tenant-scoped transaction | SOURCE IMPLEMENTED; depends on proposed subscription schema |
| Subscription payment UoW | `src/subscriptions/postgres-subscription-payment-unit-of-work.ts` | File explicitly describes adapter as dormant and dependent on proposed schema/payment-event tables | DORMANT / DESIGN-DEPENDENT |
| Authenticated router composition | `src/api/rinovyx-authenticated-router.ts` | Mounts tenant, workspace, dashboard, store, customer, follow-up, order, marketing, agent, commission, suspension, dispute and adjustment routers; no subscription router is mounted | SOURCE IMPLEMENTED; SUBSCRIPTION ROUTE ABSENT |
| Store domain routes | `src/api/rinovyx-store-router.ts` and other inspected RINOVYX routers | Shared tenant authorization is present; no entitlement assertion call was observed in the bounded router set | PARTIAL — AUTHORIZATION EXISTS, SUBSCRIPTION GATE NOT OBSERVED |

### 54.3 Missing runtime chain

A production subscription entitlement check requires a complete trusted chain:

1. Authenticate the user and resolve the active tenant membership.
2. Load the tenant's authoritative subscription aggregate inside the same trusted tenant scope.
3. Resolve immutable plan, price and entitlement-set versions effective for the subscription period.
4. Build the entitlement snapshot on the server; never accept plan code, feature list, status or dates from client input.
5. Call `assertFeatureEntitled` for the exact feature required by the route or operation.
6. Deny by default when subscription, snapshot, entitlement set, effective window or feature is missing/invalid.
7. Record a security/business audit event without leaking another tenant's subscription state.
8. Re-evaluate entitlement at the mutation boundary for sensitive actions; do not rely only on a UI visibility check.
9. Define explicit grace, suspension, cancellation, refund and dispute semantics before allowing state transitions to change access.
10. Test tenant mismatch, stale cache, concurrent renewal, expired period, pending payment, payment reversal, missing entitlement and unknown feature.

The inspected source provides portions of steps 1, 5 and the subscription aggregate persistence boundary. It does not establish the complete chain as an active API control.

### 54.4 Separation from commission

Subscription entitlement state and commission collection remain separate domains:
- A paid subscription plan grants only its approved product capabilities.
- Commission debt, seller receipt attestation, settlement, disputes and adjustments must not be interpreted as subscription payment or entitlement evidence.
- Subscription payment success must not automatically clear a commission balance.
- Commission suspension must not be silently substituted for subscription expiration or grace-period policy.
- Any cross-domain access restriction must be expressed as an explicit policy with separate source event, actor, reason and audit record.

No shared balance, journal, payment status or provider event is accepted as authoritative for both domains.

### 54.5 Product and architecture decisions still required

| ID | Decision | Why it blocks activation | Current state |
|---|---|---|---|
| SUB-54-01 | Authoritative store-to-billing-account identity | Prevents billing one workspace while granting another workspace access | OPEN |
| SUB-54-02 | Subscription cardinality and replacement policy | Determines whether one store can have multiple active subscriptions, add-ons or scheduled changes | OPEN |
| SUB-54-03 | Exact plan feature matrix and immutable entitlement versions | Determines what Basic, Professional, Pro and Business actually grant | OPEN |
| SUB-54-04 | Price, currency, tax and billing interval | Required before any plan can be purchasable | OPEN |
| SUB-54-05 | Grace, overdue, cancellation, pause and reactivation policy | Determines access during payment failure and subscription lifecycle changes | OPEN |
| SUB-54-06 | Entitlement snapshot source, cache and invalidation | Prevents stale or client-forged access decisions | OPEN |
| SUB-54-07 | Route-to-feature mapping | Ensures each paid capability is checked at the correct API/domain boundary | OPEN |
| SUB-54-08 | Subscription payment verification and refund authority | Prevents unverified events from granting/revoking paid access | OPEN |
| SUB-54-09 | Existing customer migration and trial policy | Prevents accidental loss or free grant of access during rollout | OPEN |
| SUB-54-10 | Founder approval of commercial role and plan policy | Architecture must not silently choose business rules | PENDING |

### 54.6 Release acceptance gates

| Gate | Acceptance evidence | Current state |
|---|---|---|
| ENT-54-A | Approved plan/feature matrix with immutable version IDs | NOT READY |
| ENT-54-B | Published price and entitlement versions with valid effective windows | NOT READY |
| ENT-54-C | Trusted server-side entitlement snapshot loader | NOT FOUND IN BOUNDED SOURCE REVIEW |
| ENT-54-D | Every protected API/domain operation mapped to a feature key | NOT READY |
| ENT-54-E | Entitlement enforcement runs at server-side operation boundary | NOT OBSERVED IN ROUTER COMPOSITION |
| ENT-54-F | Cache invalidation and renewal/expiry concurrency behavior | NOT VERIFIED |
| ENT-54-G | Separate subscription and commission accounting/access policies | DESIGN PRINCIPLE DOCUMENTED; IMPLEMENTATION NOT VERIFIED |
| ENT-54-H | Adversarial multi-tenant and lifecycle tests | NOT RUN IN THIS REVIEW |
| ENT-54-I | Founder approval of commercial and access policy | PENDING |

### 54.7 Next safe work package

The next architecture-only deliverable is a **Route-to-Feature Entitlement Matrix**. It should map each current authenticated route and domain command to one of:
- included in all active plans;
- plan-gated by an explicit feature key;
- internal/platform-only;
- not included in V0.1;
- disabled pending a separate approval.

This matrix must not assign features to plan tiers or invent quotas/prices. Those are Founder commercial decisions. Once the mapping is approved, a separate implementation authorization is required before adding repository loaders, middleware, route guards, migrations, tests that alter runtime code, or activation wiring.

**Section 54 disposition: DESIGN FOUNDATION PRESENT — RUNTIME ENFORCEMENT NOT ACTIVE — NOT RELEASE-READY.** No plan has been published or made purchasable. No subscription gate was wired into a route. No code, migration, database, role, grant, provider, payment, worker, release or deployment was changed or activated.
