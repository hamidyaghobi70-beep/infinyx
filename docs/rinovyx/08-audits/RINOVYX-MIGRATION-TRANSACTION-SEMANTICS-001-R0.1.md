# RINOVYX — Migration Runner Transaction Semantics Audit

- Document ID: RINOVYX-MIGRATION-TX-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT RECORD; NOT FOUNDER-APPROVED
- Application baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- `package.json` blob: `56a34a770bf8d13965a0e3ae52a56d30c3779725`
- `package-lock.json` package entry: `node-pg-migrate@7.6.1`
- Upstream source reviewed: `salsita/node-pg-migrate` tag `v7.6.1`, commit `f8e491f6747cd7c0d5b6f4966dc98e79b335edc5`
- Review date: 2026-12-07

## 1. Executive finding

The repository invokes the **CLI** form of node-pg-migrate:

`"db:migrate:up": "node-pg-migrate up --migrations-dir migrations"`

The dependency is pinned to `7.6.1` in the lockfile. The upstream CLI documentation at the exact `v7.6.1` tag sets `single-transaction` default to `true`. The matching upstream `src/runner.ts` wraps the selected migration batch in `BEGIN`, applies the migrations, and issues `COMMIT`; on an exception it issues `ROLLBACK`. The upstream runner only takes this branch when `options.singleTransaction` is true.

The repository's migration command does not pass `--no-single-transaction`. No migration 030–037 file calls `pgm.noTransaction()`. Therefore, for the checked-in CLI invocation and the reviewed migration files, the supported conclusion is:

**The CLI runs the pending migration batch in one shared PostgreSQL transaction by default; a raised guard error should roll back the SQL changes and migration-history update for that batch.**

This is now supported by version-pinned upstream source and CLI documentation, not merely assumed from generic documentation.

## 2. Repository evidence

- `package.json:16`: `db:migrate:up` calls `node-pg-migrate up --migrations-dir migrations`.
- `package.json:26` and `package-lock.json`: dependency version is `7.6.1`.
- `.github/workflows/ci.yml:141-142` and `304-305`: CI invokes `npm run db:migrate:up` against disposable PostgreSQL services.
- `.github/workflows/ci.yml:166-167`: PostgreSQL security tests run after migration-up.
- The checked migration files 030–037 expose `up` and `down` but do not call `pgm.noTransaction()`.
- The current `db:migrate:check` script is JavaScript syntax validation only; it does not execute rollback semantics or verify populated-data guards.

## 3. Version-pinned upstream evidence

At upstream tag `v7.6.1`:
- `docs/src/cli.md` declares `single-transaction` default `true`, and describes rollback of all pending migrations if one fails.
- `src/runner.ts` explicitly issues `BEGIN`, runs selected migrations, then `COMMIT`; on error it logs rollback, issues `ROLLBACK`, and rethrows.
- `src/types.ts` documents `pgm.noTransaction()` as opting a migration out of transaction handling.
- Upstream tag commit: `f8e491f6747cd7c0d5b6f4966dc98e79b335edc5`.

This conclusion is specific to the CLI script in this repository. The programmatic API has separate defaults and must not be substituted for CLI behavior.

## 4. Critical distinction: atomic failure is not safe rollback

A shared transaction guarantees that a failed down migration does not leave a partial schema/data change **if PostgreSQL rolls the transaction back as expected**. It does not make a successful destructive down migration data-preserving.

Examples:
- Migration 030 down can successfully drop financial tables and their data.
- Migration 031 down can successfully remove payment idempotency history.
- Migration 032 down can successfully remove dispute records.
- Migration 034 down can successfully remove rate history.
- Migration 036 down can successfully remove disputed amounts.
- Migration 037 down can successfully remove submitter attribution.
- Migration 033 contains a guard against existing adjustment/allocation rows, but it does not protect adjusted dispute rows without corresponding adjustment records.
- Migration 035 rewrites a value before dropping a column; transactional execution prevents partial failure, but data semantics still require a populated rollback test.

Consequently, the rollback policy and migration remediation specification remain mandatory. A successful `down` on populated financial data remains prohibited.

## 5. Required proof and residual gaps

Even with the runner default established, the following evidence is still missing:
1. A disposable PostgreSQL test invokes the exact CLI script and proves a deliberate migration failure rolls back both DDL/DML and the `pgmigrations` history row.
2. Populated-data rollback guard tests for 030–037, as specified in `RINOVYX-MIGRATION-REMEDIATION-SPEC-001-R0.1.md`.
3. A negative test for 033: an `adjusted` dispute with no adjustment row must prevent rollback before its state CHECK is narrowed.
4. Confirmation that no future migration introduces `pgm.noTransaction()`, and no operational command adds `--no-single-transaction`.
5. The current CI workflow executes migration-up but has no dedicated down/rollback rehearsal job for 030–037.

## 6. Decision

- Runner transaction behavior: **CONFIRMED FOR CURRENT CLI INVOCATION**.
- Migration 030–037 rollback safety on populated data: **NOT CONFIRMED**.
- Persistent staging rollback: **FORWARD-ONLY** per the existing database rollback/recovery policy.
- Migration rollback suite: **REQUIRED BEFORE ANY DISPOSABLE ROLLBACK ACCEPTANCE**.
- Overall migration track: **HOLD — REVISE REQUIRED**.

## 7. Authorization

Read-only audit record only. It authorizes no migration execution, test/code changes, database provisioning, persistent staging changes, merge, deployment, release, provider activation or financial operation. No migration 030–037 down command may be run against persistent data. Any future code or migration changes require the appropriate separate Founder authorization.
