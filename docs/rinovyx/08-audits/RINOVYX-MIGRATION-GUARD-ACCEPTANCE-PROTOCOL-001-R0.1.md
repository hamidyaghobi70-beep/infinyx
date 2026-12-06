# RINOVYX — Migration Guard Acceptance Protocol

- Document ID: RINOVYX-MIGRATION-GUARD-ACCEPTANCE-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY ACCEPTANCE DESIGN; NOT FOUNDER-APPROVED
- Code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Date: 2026-12-07
- Related: Migration remediation specification R0.1; rollback test matrix R0.2; dependency/concurrency audit R0.1; guard concurrency addendum R0.2.

## 1. Purpose and non-authorization

This protocol converts the migration rollback and concurrency findings into measurable acceptance evidence. It is a test specification only. It does not authorize implementation of migrations 030–037, execution of any migration, database provisioning, staging changes, merge, release or deployment.

Migration 038's separate remediation authorization does not extend to migrations 030–037.

## 2. Required environment record

Every run must record:
- PostgreSQL exact server version (`server_version` and `server_version_num`).
- node-pg-migrate exact version and lockfile integrity.
- Exact ordered migration filenames and SHA/blob identities.
- Exact CLI arguments, working directory and migration table name.
- Migration DB role name and role attributes: `rolsuper`, `rolbypassrls`, `rolcreatedb`, `rolcreaterole`.
- `SHOW transaction_isolation`, `SHOW lock_timeout`, `SHOW statement_timeout`.
- Database encoding, timezone and relevant extensions.
- Before/after migration-history rows, schema catalog snapshot and table row counts / deterministic row hashes for protected data.
- Session IDs (`pg_backend_pid()`), lock mode, `wait_event_type`, `wait_event`, SQLSTATE and elapsed duration.

No production or persistent staging database may be used for this protocol.

## 3. Deterministic two-session test harness

Use explicit synchronization barriers controlled by the test process; do not use arbitrary sleeps as the sole proof of ordering.

For each guarded migration:
1. Create an isolated disposable database and apply the real ordered migrations only through the target migration.
2. Seed dependency-valid synthetic data using the exact fixture rules in the concurrency addendum.
3. Capture the pre-run schema, protected rows, indexes/constraints/triggers and migration-history state.
4. Start Session W and Session M with separate connections.
5. Drive the writer-first and migration-first sequences using barriers.
6. Observe blocking from PostgreSQL lock state, not just a delayed promise.
7. Release barriers deterministically and collect both connection outcomes.
8. Compare full protected-row contents and relevant catalog objects with the pre-run snapshot.
9. Query both sessions after completion to prove their connections are either usable or intentionally discarded according to the error path.
10. Drop the disposable database only after evidence is collected.

Use a bounded `lock_timeout` (initial test default: 5 seconds) and a larger `statement_timeout` (initial test default: 30 seconds), configurable for slower CI runners. A timeout is a diagnostic result, not a passing safety outcome by itself. The test must show which lock was awaited and whether the transaction aborted before destructive DDL.

## 4. SQLSTATE and outcome contract

The implementation must document its chosen guard-refusal SQLSTATE and stable error identifier. Recommended contract:
- `55000` (`object_not_in_prerequisite_state`) for an intentional fail-closed refusal because protected historical data exists. A project-specific documented SQLSTATE may be used instead, but tests must assert it exactly.
- `55P03` (`lock_not_available`) is acceptable only when the test deliberately configures `lock_timeout` and proves the migration made no schema/data/history change.
- `40P01` (`deadlock_detected`) is a failure of the lock-order design for the tested intended path; the database transaction must roll back fully. A deliberately adversarial reversed-lock test may provoke this SQLSTATE to verify rollback handling, but the production migration path must not deadlock under its documented global lock order.
- `25P02` (`in_failed_sql_transaction`) may appear only as a subsequent statement error after a transaction has already failed; it is not the primary root-cause assertion.
- Never accept a generic connection reset, timeout or client-side cancellation as proof that a guard worked.

For populated-data refusal, assert:
- Migration command exits nonzero.
- Primary SQLSTATE and stable guard identifier match the documented contract.
- Migration history still records the target migration as applied.
- All protected rows are byte/value-equivalent to the pre-run snapshot.
- All target columns, constraints, indexes, triggers and functions remain as before.
- No partial DDL or partial cleanup occurred.
- A new query on the same connection succeeds if the runner retained it; if the runner discards it, assert the pool does not hand that broken connection to another borrower.

For an empty-data rollback allowed by policy, assert:
- Migration command exits successfully.
- Target migration history row is removed exactly once.
- Only the target migration's expected schema objects are removed/restored.
- Unrelated schema objects and earlier migration history remain unchanged.
- Re-running the same down command does not silently remove an additional migration or unrelated object.

## 5. Locking proof thresholds

The test is passing only if all of the following are evidenced:
- The migration acquires all required table locks before evaluating any protected-data predicate.
- Writer-first: Migration is observed waiting on a conflicting lock while W holds its uncommitted write; after W commits, the guard sees the committed row and refuses without destructive change.
- Writer-first rollback variant: after W rolls back, M may proceed only if the protected set is empty and all other invariants pass.
- Migration-first: W is observed waiting while M holds the required lock; after M commits its allowed empty rollback, W cannot successfully commit a write to an object that was removed.
- No test relies only on elapsed wall-clock time; lock wait is confirmed via PostgreSQL activity/lock views.
- The same deterministic lock ordering is used across all multi-table guard migrations.
- No successful writer result is followed by disappearance of the accepted row.

The candidate `SHARE ROW EXCLUSIVE` lock mode must be validated against the exact SQL statements and role. It is not approved merely by appearing in this document.

## 6. Per-migration refusal and preservation assertions

| Migration | Populated condition that must refuse or preserve invariant | Required preserved evidence |
|---|---|---|
| 030 | Any one of the seven financial tables contains a valid row | All seven tables, rows, triggers/functions, indexes and migration history remain |
| 031 | Payment history exists; active suspension invariant would otherwise be removed | Idempotency key/index and active-suspension uniqueness remain, or an explicitly approved equivalent policy is proven |
| 032 | Any dispute row exists, regardless of dispute state | Dispute table, rows, constraints and indexes remain |
| 033 | Any adjustment/allocation exists, or any dispute remains in `adjusted` state before narrowing the state constraint | All related rows and constraints remain; no adjusted dispute is stranded |
| 034 | Any rate-history row exists | Rate rows, uniqueness, bounds and tenant isolation remain |
| 035 | Data-bearing cutoff conversion | All valid `minimum_until` values remain at least their pre-down values and the documented legacy semantics are preserved |
| 036 | Any nonzero disputed amount exists | Nonzero values and the column/constraints remain |
| 037 | Any non-NULL submitter attribution exists | Actor attribution and separation constraints remain |

For 031, dropping the active-suspension partial unique index does not delete the suspension row; the acceptance target is preservation of the one-active-suspension invariant, not a false claim of row loss.

## 7. Required negative and positive controls

- Negative: each populated-data case refuses before destructive DDL.
- Positive: empty disposable schema can reverse the intended target migration.
- Negative: adjusted dispute without adjustment/allocation rows still blocks migration 033 from narrowing the state CHECK.
- Negative: nonzero disputed amount blocks 036 down; zero-only fixture follows the explicitly approved compatibility rule.
- Negative: non-NULL submitter attribution blocks 037 down; NULL-only fixture follows the explicitly approved compatibility rule.
- Negative: rate history cannot be updated/deleted by the intended restricted runtime role; this is separate from down-migration data guards.
- Positive: writer rollback releases locks and leaves no phantom row.
- Negative: a writer cannot commit into a table after the migration has removed it.
- Positive: a guard refusal leaves the migration runner capable of a clean subsequent read and a clean retry after the blocking data is removed under a separately controlled test.
- Negative: no future migration silently opts out of the shared transaction using `pgm.noTransaction()` or CLI flags that disable the shared transaction.

## 8. Release gate

All required cases must pass on the exact pinned runner and disposable PostgreSQL version used by CI. Evidence must include test logs, SQLSTATEs, snapshots, migration-history comparison, and the tested migration file hashes.

A test-design document, code inspection, unit test, or successful CI run that does not execute the two-session PostgreSQL scenarios is insufficient to close this gate.

**Disposition: HOLD — ACCEPTANCE CRITERIA DEFINED; IMPLEMENTATION AND EXECUTION EVIDENCE NOT PRESENT.**

No code or migration implementation, live migration, staging deployment, merge, release, provider activation or financial operation is authorized.
