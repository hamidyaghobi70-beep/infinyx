# RINOVYX Session Revocation Outbox Consumer and Retry Gap R0.1

- **ID:** RINOVYX-SESSION-REVOCATION-OUTBOX-GAP-001
- **Revision:** R0.1
- **Date:** 2026-12-07
- **Status:** DRAFT — READ-ONLY SOURCE AUDIT; HOLD; NOT FOUNDER-APPROVED
- **Baseline:** PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`

## 1. Executive finding

**HOLD — the repository defines durable session-revocation requests and database-owned completion functions, but the inspected source tree does not establish an active in-repository consumer, scheduler, retry loop or operational recovery path.**

The account-security lifecycle trigger creates an Outbox request in the same database transaction as the status transition. Session access is deliberately denied while a matching request remains incomplete. Migration 015 defines functions that revoke the user's web sessions and mark the request complete atomically. However, the exact PR #143 source tree contains no located application call site for either completion function and no located worker/job/scheduler that drains the queue. This is a source-tree finding, not proof that no external process exists.

If no external consumer is deployed and correctly privileged, a pending row remains pending and the session-store barriers continue to reject session creation/access. This is a fail-closed security behavior, but it can become a persistent account lockout / availability failure.

## 2. Database production path

### 2.1 Account security outbox

Migration 013 creates `user_account_session_revocation_outbox` with:
- a UUID primary key and a restrictive FK to `users`;
- a unique FK to the originating account-security event;
- `requested_at`, nullable `completed_at`, nonnegative `attempts`, and nullable constrained `last_error_code`;
- one-pending-row-per-user partial unique index and a pending-time index;
- an update guard that prevents identity/request metadata changes, attempt-count rollback, and reopening a completed row.

The migration replaces `record_user_account_security_transition()` with a SECURITY DEFINER trigger function. On transitions to `suspended` or `disabled`, it writes the security event and inserts a pending Outbox row in the same transaction.

Migration 014 replaces that trigger function again: every account-security transition, including recovery back to `active`, creates a revocation request unless one is already pending. The SQL comment explicitly describes reuse of a pre-existing pending request. Consequently, reactivation does not bypass an uncompleted revocation barrier.

### 2.2 Identity outbox

Migration 010 also creates `identity_session_revocation_outbox` with a similar one-pending-row-per-user invariant and update guard. The session store checks this table alongside the account-security outbox. The producer/caller lifecycle for this identity outbox must be treated separately from the account-security trigger path; this audit does not infer a producer merely from the table's existence.

## 3. Completion function semantics

Migration 015 defines:
- `complete_identity_session_revocation(uuid, uuid)`;
- `complete_user_account_session_revocation(uuid, uuid)`.

Each function:
1. selects the matching pending row by both Outbox ID and user ID using `FOR UPDATE`;
2. returns false when no matching pending row exists;
3. revokes all currently unrevoked `web_sessions` for the target user;
4. sets `completed_at`, increments `attempts`, clears `last_error_code`, and returns the update result.

The row lock serializes competing completion calls for the same Outbox row. Under PostgreSQL transaction semantics, the session updates and completion marker participate in the caller's transaction; a transaction failure should roll both back. This source review does not substitute for PostgreSQL failure-injection and two-session race tests.

The functions are SECURITY DEFINER with pinned `search_path`; PUBLIC execution is revoked. Migration 015 conditionally grants EXECUTE to role `infinyx_app` only if that role exists at migration time. It also grants that role limited Outbox column updates for `attempts` and `last_error_code`, while withholding direct updates to completion state. The effective deployed ACL, function owner, role membership and exact Runtime identity remain unverified.

## 4. Session-store fail-closed barriers

In `src/web/session-store.ts`, the inspected session paths include `NOT EXISTS` checks against both pending Outbox tables (`completed_at IS NULL`). These checks appear in session creation, active-session lookup/touch and refresh persistence paths. A pending row therefore blocks new sessions and ongoing use/refresh through these guarded paths until completion.

This behavior prevents a stale session from being accepted while revocation is outstanding. It also means an unconsumed Outbox request can deny service indefinitely; there is no timeout-based bypass, which is appropriate for security but requires a reliable consumer and operational alerting.

## 5. Consumer, retry and poison-message evidence

The PR #143 repository tree was inspected for source files and worker/job/scheduler candidates. No in-repository consumer call site for either completion function, and no Outbox-draining worker or scheduler, was located in the reviewed source tree. The earlier security-definer/outbox caller inventory likewise recorded no in-repository worker/job/scheduler evidence. This does not rule out an external deployment component; no live environment or external service inventory was available.

The schema contains `attempts` and `last_error_code`, but the completion functions increment attempts only on successful completion and clear the error code. No inspected function implements failure recording, retry scheduling, exponential backoff, max-attempt handling, dead-letter/poison-row handling, lease ownership, or stale-work recovery. No source-level mechanism was found that advances those fields after a failed completion attempt.

The inspected session-store tests verify fail-closed behavior when a pending account-security Outbox row exists and check that identity/account pending barriers are included in SQL. They do not demonstrate:
- a worker claiming and completing a pending row;
- retries after transient database failure;
- permanent failure / poison-row alerting and operator recovery;
- two concurrent completion callers and exactly-one-success behavior against real PostgreSQL;
- rollback of both session revocation and Outbox completion under injected failure;
- behavior after process termination between claim, revocation and completion;
- successful operation under the exact least-privilege Runtime/worker role.

## 6. Required closure gates

1. Identify and document the intended consumer owner: in-process worker, separate worker service, or externally managed job. Do not assume one exists.
2. If an external consumer is intended, provide its repository/version, deployment identity, polling/claim strategy, transaction behavior, retry policy, monitoring and operational ownership.
3. Define safe concurrency/claim semantics. Preserve row-level serialization and ensure no pending row can be silently skipped or concurrently processed with unsafe side effects.
4. Define bounded retry/backoff, error-code taxonomy, alert thresholds, poison-row handling and manual recovery that does not clear the security barrier without proving all sessions revoked.
5. Add PostgreSQL integration tests for successful completion, duplicate/concurrent completion, injected failure rollback, process interruption, transient retry and permanent failure recovery.
6. Verify the exact function owner, pinned search_path, PUBLIC revoke, `infinyx_app` existence at migration time, effective EXECUTE ACL, table column ACLs, role memberships and the actual consumer's database identity from catalog evidence.
7. Verify that account reactivation remains blocked while a pending revocation exists and becomes usable only after successful completion.
8. Trace the identity outbox's actual producer and consumer independently; do not treat the account-security trigger as proof of identity-outbox production.
9. Add operational monitoring for oldest pending age, pending count, attempt/error distribution and completion latency. Alert before persistent pending rows cause prolonged user lockout.

## 7. Decision

**HOLD — OUTBOX CONSUMER / RETRY / RUNTIME PRIVILEGE NOT APPROVED.**

The fail-closed session barriers are a positive security control, but the end-to-end completion and recovery lifecycle is not proven by the inspected repository evidence. No live database was queried. No code, migration, grant, role, worker, deployment or runtime configuration was changed. No PR was merged and no operational action was performed.

## 8. Evidence reviewed

- `migrations/010_external_identity_link_workflow.cjs` — identity-session revocation Outbox schema and update guard.
- `migrations/012_user_account_security_lifecycle.cjs` — account-security lifecycle and transition-audit trigger foundation.
- `migrations/013_account_session_revocation_outbox.cjs` — account Outbox schema and transition-trigger producer.
- `migrations/014_account_recovery_workflow.cjs` — every account-security transition enqueues/reuses a pending revocation request.
- `migrations/015_database_owned_session_revocation_completion.cjs` — database-owned completion functions and conditional Runtime grants.
- `src/web/session-store.ts` — pending-Outbox barriers across session operations.
- `test/security/session-store.test.ts` and `test/security/session-store-refresh.integration.test.ts` — fail-closed pending-barrier and refresh behavior; no completion-worker lifecycle demonstrated.
- `test/security/postgres-rls.integration.test.ts` — inspected account/merchant suspension test paths; no Outbox consumer completion test identified.
- Exact source baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`.
