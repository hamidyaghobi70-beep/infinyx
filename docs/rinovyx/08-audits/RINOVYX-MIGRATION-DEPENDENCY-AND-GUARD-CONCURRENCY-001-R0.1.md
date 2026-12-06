# RINOVYX — Migration Dependency and Guard Concurrency Audit

- Document ID: RINOVYX-MIGRATION-DEPENDENCY-AUDIT-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT; NOT FOUNDER-APPROVED
- Code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07
- Related: Migration Rollback Remediation Specification R0.1; Migration Runner Transaction Semantics R0.1; Migration Rollback Test Matrix R0.2

## 1. Executive findings

The migration order 030 → 037 is structurally coherent for forward application and must be reversed strictly as 037 → 030. The checked-in node-pg-migrate CLI supports `down` for one migration and `down N` for N most-recent migrations; its documented CLI does not expose a documented arbitrary migration-filename selector. The previous test-matrix instruction to select a target filename directly through the CLI is therefore corrected in R0.2.

A second important issue was identified in the proposed guard strategy: a simple `IF EXISTS (...)` followed by destructive DDL is vulnerable to a concurrent-write time-of-check/time-of-use race unless the guard takes a conflicting table lock before checking. The reviewed current down migrations do not yet contain the proposed guards for most affected migrations; this is a design requirement for any future remediation, not a claim that a deployed exploit has occurred.

## 2. Migration dependency and reverse-order analysis

### Forward dependencies

- 030 creates the core financial tables, including assessments, statements, settlement items, payment submissions, suspensions, reminders and ledger.
- 031 alters payment submissions to add idempotency identity and adds the active-suspension uniqueness index.
- 032 creates disputes with foreign keys to commission assessments and settlement statements.
- 033 expands dispute states and creates adjustments and settlement adjustment allocations, both dependent on disputes and/or statements.
- 034 creates independent tenant-scoped commission-rate history.
- 035 adds the suspension cutoff reference and replaces the legacy check constraint.
- 036 adds disputed amount data to settlement statements.
- 037 adds submitter identity and the submitter/verifier separation constraint to payment submissions.

### Required reverse order

`037 → 036 → 035 → 034 → 033 → 032 → 031 → 030`

This order removes dependent columns/tables before their parent structures. In particular:
- 037 and 031 both alter payment submissions; 037 must be undone before 031.
- 036 alters settlement statements; it must be undone before 030 drops statements.
- 035 alters suspensions; it must be undone before 030 drops suspensions.
- 033 creates adjustment allocations and adjustments that depend on statements and disputes; it must be undone before 032 drops disputes and before 030 drops statements.
- 032 disputes depend on assessments/statements created by 030; 032 must be undone before 030.
- 034 is independent of the 030 table graph, but remains in chronological reverse order for the full migration chain.

The full chain must not skip a migration or disable node-pg-migrate order checks to force a rollback.

## 3. CLI target-selection correction

Pinned upstream node-pg-migrate v7.6.1 CLI documentation defines:
- `down`: one latest applied migration;
- `down N`: N latest applied migrations.

The CLI documentation does not define a documented arbitrary filename selector. Although internal runner code has a `file` option, the test plan must not assume this is an exposed supported CLI flag.

Correct per-migration test setup:
1. Create a fresh disposable PostgreSQL database.
2. Build a temporary migration directory containing the repository's ordered migration files from the initial baseline through the target migration only. Preserve their original filenames and contents.
3. Run the pinned CLI `up` against this directory to apply the chain through the target.
4. Seed dependency-valid synthetic rows in that target schema.
5. Run exactly one `down`, so the target is the latest applied migration.
6. Assert exit status, data, schema objects and `pgmigrations` history.
7. Destroy the disposable database and temporary directory.

This isolates the target migration without attempting an unsupported filename selector. It also prevents later migrations' guards from masking the target migration's own guard. For the full-chain rehearsal, use the complete migration directory and let the CLI apply strict reverse order.

## 4. Guard concurrency: time-of-check/time-of-use

A guard of the form:

`IF EXISTS (SELECT 1 FROM target_table) THEN RAISE EXCEPTION; END IF;`

followed by `DROP TABLE`, `DROP COLUMN`, or removal of an invariant is not sufficient by itself under concurrent application writes.

Example race:
1. Migration transaction checks `EXISTS` and sees no committed row.
2. Another transaction inserts a financial row and holds a RowExclusive table lock.
3. The migration attempts destructive DDL and waits for the writer.
4. The writer commits.
5. The migration's DDL proceeds and may destroy the newly committed row even though its earlier guard passed.

The node-pg-migrate shared transaction does not by itself close this race. PostgreSQL transaction atomicity protects against partial failure; it does not serialize an earlier predicate with concurrent writes.

### Required guard-lock pattern

For each table whose rows are protected by a data-preservation guard:
1. Acquire a write-conflicting table lock before running the data predicate.
2. Acquire multiple table locks in a deterministic, documented global order to reduce deadlock risk.
3. Evaluate the guard only after the lock has been acquired.
4. If rows exist, raise before any destructive DDL.
5. Keep the lock through the rest of the migration transaction.

A suitable candidate is `LOCK TABLE ... IN SHARE ROW EXCLUSIVE MODE`, which conflicts with ordinary RowExclusive writes while permitting ordinary reads. The exact lock mode and lock order must be reviewed and verified with two-session PostgreSQL tests before implementation. For the 030 guard, lock all seven financial tables in a stable order before checking any of them. For 033, lock disputes, adjustments and allocations before checking both child records and the `adjusted` dispute state. For 031, include payment submissions and suspensions if the down path removes both payment idempotency and active-suspension uniqueness protections.

A migration lock does not replace a controlled maintenance window: writes blocked by a migration may wait or fail. Operational rollout must stop or drain application writes before destructive schema changes. Persistent staging remains forward-only under current policy.

## 5. Guard coverage and lock targets

| Migration | Data/invariant predicates | Tables that must be write-locked before checking |
|---|---|---|
| 030 | Any retained row in any of the seven core financial tables | assessments, statements, settlement items, payment submissions, suspensions, reminder log, ledger |
| 031 | Any payment row; any active suspension if its uniqueness invariant is removed | payment submissions, suspensions |
| 032 | Any dispute row | disputes |
| 033 | Any adjustment row; any allocation row; any dispute still in `adjusted` state | disputes, adjustments, adjustment allocations |
| 034 | Any rate-history row before dropping the table | rate rules |
| 036 | Any nonzero disputed amount before dropping the column | settlement statements |
| 037 | Any non-NULL submitter identity before dropping the column | payment submissions |
| 035 | No distinct data-loss guard established by source inspection; DDL/UPDATE semantics still require tests | suspension table is locked by its UPDATE/ALTER operations; verify no gap if logic changes |

Locking must be part of the migration transaction and precede the relevant predicate. Tests must include a competing writer transaction to prove the guard does not pass based on a stale empty observation.

## 6. Additional acceptance tests

- DEP-01: Assert migration dependency metadata and full reverse order; do not disable check-order.
- DEP-02: For every target 030–037, build a temporary migration directory ending at that target, apply through target, seed fixtures, and execute one CLI `down`.
- CONC-030: Hold an uncommitted insert into one of the seven 030 tables while rollback begins. Rollback must wait, then refuse after the writer commits; it must not drop the row.
- CONC-031: Race a payment submission and active suspension against the 031 guard; the guard must serialize with writes and preserve the row/invariant.
- CONC-032: Race dispute creation against the 032 guard; no dispute may be inserted after the predicate and then erased.
- CONC-033: Race adjustment/allocation creation and adjusted-state transition against the 033 guard; rollback must refuse if any protected state commits first.
- CONC-034: Race rate-rule insertion against the 034 guard.
- CONC-036: Race statement disputed-amount update against the 036 guard.
- CONC-037: Race submitter attribution update against the 037 guard.
- CONC-LOCK-01: Verify deterministic lock ordering across multi-table guards and document any expected deadlock retry behavior.
- CONC-LOCK-02: Verify lock release on both guard refusal and migration failure; verify connection remains healthy.

## 7. Current disposition

- Structural reverse order: CONFIRMED BY SOURCE DEPENDENCIES.
- Arbitrary target filename selection through the documented CLI: NOT DOCUMENTED; previous test-plan wording corrected in R0.2.
- Data guard race safety in current migrations: NOT IMPLEMENTED / NOT PROVEN.
- Proposed table-lock pattern: REQUIRED DESIGN CONDITION; exact lock mode awaits disposable PostgreSQL concurrency proof.
- Populated-data rollback safety for 030–037: NOT APPROVED.
- Persistent staging rollback: FORWARD-ONLY.

**Overall: HOLD — READ-ONLY AUDIT COMPLETE; IMPLEMENTATION AND DATABASE EVIDENCE MISSING.**

## 8. Authorization boundary

This is a read-only audit record. It authorizes no source, test or migration changes, no database provisioning or execution, no persistent staging/production migration, no merge, deployment, release, provider activation or financial operation. The separate Migration 038 permission does not extend to migrations 030–037. Any implementation requires separate explicit Founder authorization.
