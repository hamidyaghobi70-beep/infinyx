# RINOVYX — Migration Rollback Test Matrix

- Document ID: RINOVYX-MIGRATION-ROLLBACK-TEST-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY TEST DESIGN; NOT FOUNDER-APPROVED
- Code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Runner audit: `RINOVYX-MIGRATION-TRANSACTION-SEMANTICS-001 R0.1`
- Remediation specification: `RINOVYX-MIGRATION-REMEDIATION-001 R0.1`
- Review date: 2026-12-07
- Dependency and concurrency audit: `RINOVYX-MIGRATION-DEPENDENCY-AUDIT-001 R0.1`

## 1. Purpose

This matrix turns the migration rollback requirements into executable acceptance scenarios. It is a test design only: no test code, migration, or application code has been changed. All database scenarios must run against disposable PostgreSQL databases containing synthetic data only.

## 2. Test environment and isolation

1. Use the same PostgreSQL major version as CI (currently PostgreSQL 16).
2. Start from the exact application baseline and run the checked-in `npm run db:migrate:up` CLI command to create a fully migrated disposable database.
3. For each populated-data guard scenario, create a fresh database from a known migrated baseline (restore a fixture snapshot or recreate it). Do not reuse a database after a failed or successful down test.
4. For a target-specific test, create a temporary migration directory containing the original ordered migration files only through the target migration. Apply that directory with the pinned CLI, seed fixtures, then run one `down` so the target is the latest applied migration. The documented CLI supports `down` and `down N`; do not assume an arbitrary filename selector. Capture exit status, stderr, database schema, data, and `pgmigrations` contents before and after.
5. Never run these tests against persistent staging or production. Do not use customer or live financial data.
6. Tests that assert an expected refusal must prove the migration history row remains present and all pre-test data and schema objects remain intact.
7. A test is not passing merely because the CLI exits non-zero: it must prove no partial DDL/DML or migration-history mutation occurred.

## 3. Runner atomicity scenarios

| ID | Scenario | Procedure | Required assertions |
|---|---|---|---|
| TX-01 | Shared transaction success | Create a disposable temporary migration directory with two fixture migrations; first creates a table and inserts a marker, second creates another table. Run the exact pinned CLI command with that directory. | Both tables and marker exist; both migration history entries exist. |
| TX-02 | Failure after prior migration succeeds | First fixture migration creates table A and inserts a marker. Second fixture migration creates table B and then deliberately raises a PostgreSQL exception. Run the exact pinned CLI command. | CLI exits non-zero; table A and B are absent; marker absent; neither fixture migration is recorded as applied; database remains connectable. |
| TX-03 | Failure within one migration after partial statements | One fixture migration executes a valid CREATE/INSERT followed by a deliberate failing statement. | No partial table/data remains; migration history row absent. |
| TX-04 | Explicit opt-out detection | Static test scans all repository migration files for `pgm.noTransaction()`; inspect package scripts/workflows for `--no-single-transaction`. | No migration opts out and no checked-in operational command disables the shared transaction. A future occurrence fails the guard test pending separate review. |

The fixture directory must be created in a temporary OS directory and removed in test cleanup. The test must spawn the installed `node_modules/.bin/node-pg-migrate` executable rather than simulate transaction behavior with a hand-written BEGIN/ROLLBACK wrapper.

## 4. Per-migration populated-data refusal matrix

Every case starts from a fresh disposable database. Construct a temporary migration directory from the repository's original ordered migration files through the target migration only; apply it with the pinned CLI, then seed minimum dependency-valid rows and run one `down` (the target is now the latest applied migration). This avoids relying on an arbitrary filename selector that is not documented by the pinned CLI and prevents later migrations' guards from masking the target. Before running, snapshot relevant rows and object definitions.

| ID | Target | Synthetic data fixture | Expected refusal | Post-refusal proof |
|---|---|---|---|---|
| RB-030-A | 030 | One row in commission assessments only | Guard rejects | Assessment row and all seven migration-owned tables, indexes, ledger trigger/function, and migration history remain. |
| RB-030-B | 030 | Separate fresh DB for each remaining table: statement, settlement item, payment submission, suspension, reminder, ledger | Each table independently trips guard | The seeded row and all seven tables remain. This prevents a missing per-table predicate being masked by a single combined fixture. |
| RB-031-A | 031 | One payment submission with its idempotency key | Guard rejects | Key value, unique index, shape constraint, and migration history remain. |
| RB-031-B | 031 | No payment rows, but one active suspension | Guard rejects unless the active-suspension uniqueness invariant is preserved by the down migration | Active suspension and one-active-suspension protection remain. |
| RB-032-A | 032 | One submitted dispute | Guard rejects | Dispute row and all dispute indexes remain. |
| RB-032-B | 032 | Separate approved and rejected dispute fixtures | Each state trips guard | State, review metadata, row and indexes remain. |
| RB-033-A | 033 | One adjustment row, no allocation | Existing guard rejects | Adjustment row, triggers, functions, dispute constraints and migration history remain. |
| RB-033-B | 033 | One allocation row with valid adjustment and statement parents | Existing guard rejects | Allocation, adjustment and all related objects remain. |
| RB-033-C | 033 | One dispute in state `adjusted`, with zero adjustment and allocation rows | Additional guard must reject | Dispute remains adjusted; original CHECK constraints remain unchanged; migration history remains. |
| RB-034-A | 034 | One commission rate-rule history row | Guard rejects | Rate row, index, RLS/policy and migration history remain. |
| RB-035-A | 035 | Suspension with `cutoff_at = suspended_at` and a valid minimum time | Down is permitted in disposable test | `minimum_until`, `suspended_at`, `lifted_at` unchanged; cutoff column removed; legacy CHECK restored. |
| RB-035-B | 035 | Suspension with `cutoff_at > suspended_at` and `minimum_until = cutoff_at` | Down is permitted only if no valid value is shortened | `minimum_until` remains at least the prior value; timestamp precision and other fields unchanged; legacy CHECK restored. |
| RB-036-A | 036 | Statement with nonzero disputed amount | Guard must reject | Disputed amount and statement row remain; column/constraints and migration history remain. |
| RB-036-B | 036 | Multiple statements with disputed amount zero | Down is permitted in disposable test | All non-disputed statement fields unchanged; only the zero-valued column and its constraints removed. |
| RB-037-A | 037 | Payment row with non-NULL submitter identity | Guard must reject | Submitter ID, verifier ID, separation constraint and migration history remain. |
| RB-037-B | 037 | Payment rows with NULL submitter IDs only | Down is permitted in disposable test after legacy behavior is accepted | Payment and verifier fields remain unchanged; only submitter column and separation constraint removed. |

**Important:** 030, 031, 032, 034, 036 and 037 currently lack the required data-preservation guards. Their expected refusal cases are intentionally **failing acceptance criteria until implementation is separately authorized and verified**. 033-C is also an expected failing case until the adjusted-dispute precondition exists. Do not misreport these as passing tests.

## 5. Guard concurrency scenarios

A data-preservation guard must serialize with writes. A plain `IF EXISTS` followed by destructive DDL is vulnerable to a time-of-check/time-of-use race: a concurrent insert can commit after the predicate and before the destructive DDL obtains its lock. The migration transaction alone does not prevent this.

| ID | Scenario | Procedure | Required assertions |
|---|---|---|---|
| CONC-030 | Core financial tables | Hold an uncommitted insert into one protected 030 table; start down concurrently. | Guard waits for writer, then sees committed row and refuses; row and schema remain. |
| CONC-031 | Payment/suspension invariants | Race payment submission and active suspension writes against down. | Guard serializes with writes and does not erase committed rows or uniqueness invariant. |
| CONC-032 | Dispute creation | Race dispute insert against down. | No committed dispute can appear after a stale empty predicate and then be dropped. |
| CONC-033 | Adjustment/dispute state | Race adjustment/allocation inserts and `adjusted` state transition against down. | Guard refuses if protected state commits first; all three tables are protected. |
| CONC-034 | Rate history | Race rate-rule insertion against down. | Guard cannot pass on a stale empty observation and erase the committed rate. |
| CONC-036 | Disputed amount | Race disputed-amount update against down. | Nonzero committed value is preserved and causes refusal. |
| CONC-037 | Submitter attribution | Race submitter attribution update against down. | Non-NULL committed attribution is preserved and causes refusal. |
| CONC-LOCK-01 | Multi-table lock order | Run competing guarded operations with documented deterministic table-lock order. | No unreviewed lock-order inversion; expected deadlock/retry behavior documented. |

Candidate implementation pattern: acquire write-conflicting table locks (for example, `SHARE ROW EXCLUSIVE`) on all guarded tables in a deterministic order before evaluating predicates; keep locks through the migration transaction. Exact lock mode and ordering require disposable PostgreSQL concurrency proof. For 030 lock all seven tables before checking any; for 033 lock disputes, adjustments and allocations before both child-row and `adjusted`-state checks. A controlled maintenance window/drain remains required; database locks do not replace operational write quiescence.

## 6. Empty-database reverse-chain and re-apply

| ID | Scenario | Procedure | Required assertions |
|---|---|---|---|
| CHAIN-01 | Full reverse chain | On a fresh disposable DB, run the exact CLI down command for all applied migrations in reverse order. | Every migration is unapplied in valid reverse order; no dependency failure; migration history is empty; all migration-owned objects are absent. |
| CHAIN-02 | Full re-apply | On the same now-empty disposable DB, run exact `npm run db:migrate:up`. | All migrations apply; expected tables, columns, indexes, constraints, triggers, functions, policies and forced RLS are present. |
| CHAIN-03 | Repeatability | Repeat CHAIN-01 and CHAIN-02 on a separate fresh disposable DB. | No order-dependent or leftover-object failures. |
| CHAIN-04 | CI integration | Add the rollback suite as a separate CI job using its own PostgreSQL service/database, after ordinary migration-up integration. | CI artifact records PostgreSQL version, Node/npm version, migration CLI version, command, exit status, and scenario results. No persistent credentials or database endpoints are used. |

Do not combine the populated refusal scenarios with the empty full-chain rollback database. They have different fixtures and acceptance purposes.

## 7. Required schema/data snapshots

For each refusal test, compare before/after:
- target table row counts and primary business fields;
- all seven financial tables for migration 030;
- index names and definitions, constraints, triggers, functions, RLS enable/force flags and policies owned by the target migration;
- `pgmigrations` name/run timestamp rows;
- database connectivity after the failed CLI process.

The snapshot should be generated from PostgreSQL catalogs and explicit fixture queries, not from expected migration source strings alone.

## 8. Execution order and gates

1. Implement fail-closed guards only after separate Founder authorization for migrations 030–037.
2. Implement tests for each guard independently.
3. Run TX-01..04 to prove the exact pinned CLI behavior and detect opt-outs.
4. Run RB cases on fresh disposable databases. Cases marked as currently missing guards must remain red until corrected.
5. Run CHAIN-01..04 only after all populated-data guard requirements are implemented and the empty reverse chain is dependency-safe.
6. Have an independent reviewer inspect test source, SQL catalog assertions, CI logs and exact commit SHA.
7. Update the remediation specification with observed results; do not infer PASS from test design or CI syntax checks.

## 9. Current evidence and disposition

- Runner: node-pg-migrate 7.6.1 CLI uses `single-transaction=true` by default in the pinned upstream version; current repository command does not opt out.
- CLI down selection: documented `down` and `down N` operate on latest applied migration(s); arbitrary filename selection is not documented. Target tests now apply only through the target and run one `down`.
- Reverse dependency order is 037 → 036 → 035 → 034 → 033 → 032 → 031 → 030.
- Data guard concurrency: a predicate without a prior write-conflicting lock is not race-safe; table-lock and two-session concurrency tests are required.
- Existing CI runs migration-up against disposable PostgreSQL 16 services, but does not currently provide a dedicated down/rollback rehearsal job for 030–037.
- Existing `db:migrate:check` performs JavaScript syntax checks only; it is not a rollback safety test.
- Existing migrations 030, 031, 032, 034, 036 and 037 have no populated-data down guards in the reviewed baseline.
- Migration 033 guards adjustment/allocation rows but not adjusted dispute rows without matching adjustment records.
- Migration 035 requires data-bearing semantic tests; no direct destructive loss was established by the source review.

**Overall status: HOLD — TEST DESIGN READY; IMPLEMENTATION AND EXECUTION EVIDENCE MISSING.**

R0.2 corrects the target-selection method for the pinned CLI and adds mandatory concurrency/race scenarios. No database tests have been run.

## 10. Authorization boundary

This document authorizes no code/test/migration implementation or execution. The previously granted Migration 038 remediation scope does not authorize edits to migrations 030–037. Any implementation requires separate explicit Founder authorization. All database tests described here must use disposable PostgreSQL and synthetic data only. No persistent staging or production migration, database provisioning, deployment, merge, release, provider activation or financial operation is authorized.
