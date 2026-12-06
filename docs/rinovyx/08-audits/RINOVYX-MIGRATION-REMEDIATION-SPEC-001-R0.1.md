# RINOVYX — Migration Rollback Remediation Specification

- Document ID: RINOVYX-MIGRATION-REMEDIATION-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY TECHNICAL SPECIFICATION; NOT FOUNDER-APPROVED
- Code evidence baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Documentation branch: `docs/rinovyx-documentation-reorganization`
- Review date: 2026-12-07

## 1. Purpose and limits

This specification translates the rollback findings into migration-specific, fail-closed acceptance requirements. It is based on direct reads of migrations 030–037 at the exact code baseline above and the existing database rollback policy. It does not change code or migrations and does not authorize implementation, migration execution, merge, staging provisioning, deployment or release.

The repository policy already prohibits destructive down migrations against retained data and requires persistent staging to be forward-migration-only. The following requirements strengthen that policy with executable guards and tests.

## 2. Migration-by-migration requirements

### 030 — Daily settlement ledger

**Evidence:** `migrations/030_rinovyx_daily_settlement_ledger.cjs`, blob `44308f4e7ae5986e646d6c09b9233ad7be89fcb1`.

The down path drops seven financial tables: commission assessments, daily settlement statements, settlement items, payment submissions, merchant suspensions, settlement reminder log and financial ledger. No data-presence check precedes these drops.

**Required correction:** At the very beginning of down, run one fail-closed precondition that checks all seven tables for retained rows. If any table contains a row, raise an explicit exception directing operators to a forward corrective migration or verified restore. Do not drop indexes, triggers, functions, or tables before this precondition succeeds.

**Required tests:**
- Seed at least one row in each affected table (using dependency-valid synthetic fixtures); down must refuse.
- After refusal, verify every seeded row, table, trigger and index remains present.
- Empty disposable database: down succeeds and leaves no migration-owned objects.
- Test a partially populated database, not only the all-tables-populated case.

### 031 — Settlement idempotency guards

**Evidence:** `migrations/031_rinovyx_settlement_idempotency_guards.cjs`, blob `4718a39146e694f5e4561a8b0314c88a61824d25`.

The down path removes the unique payment idempotency index and drops the `idempotency_key` column. This erases the durable request identity and weakens duplicate-submission protection. It also removes the one-active-suspension-per-tenant index.

**Required correction:** Refuse rollback if any payment submission exists. Do not silently remove idempotency keys from historical payment records. Separately assess active suspension rows before removing the partial unique index; if the down path is permitted to remove the invariant, require proof that no active suspension exists or preserve the invariant in another reviewed way.

**Required tests:**
- Existing payment rows, including legacy-backfilled keys, cause refusal; verify keys and unique index remain.
- Active suspension fixture causes the documented refusal or proves the invariant remains enforced.
- Empty disposable schema rollback succeeds.

### 032 — Commission disputes

**Evidence:** `migrations/032_rinovyx_commission_disputes.cjs`, blob `4e39ddd6a41edacff4e8c74af3e8ed1ddfb6e3e0`.

The down path drops dispute indexes and the complete dispute table without checking whether dispute history exists.

**Required correction:** Refuse rollback when any dispute row exists. The guard must be local to migration 032; relying on migration 033's adjustment-table guard is insufficient because disputes may exist without adjustment rows.

**Required tests:**
- Submitted, approved and rejected dispute fixtures each cause refusal.
- Verify dispute rows and indexes remain after refusal.
- Empty disposable schema rollback succeeds.

### 033 — Financial adjustments

**Evidence:** `migrations/033_rinovyx_financial_adjustments.cjs`, blob `4e92a329a3c89cc659ff18a772c585f4cc2c9265`.

The down path correctly refuses when adjustment or allocation rows exist. It then restores the dispute state constraints to exclude `adjusted`.

**Additional acceptance requirement:** Before changing the dispute constraints, explicitly check that no dispute row remains in state `adjusted`. The current adjustment-table guard alone does not prove this state is absent: the dispute table's own CHECK constraint permits `adjusted`, and the database does not encode a reverse requirement that every adjusted dispute must have an adjustment row.

**Required tests:**
- Populated adjustment and allocation tables cause refusal.
- An `adjusted` dispute row with empty adjustment tables causes refusal before constraint alteration.
- Empty adjustments/allocations and no adjusted disputes permit rollback.
- Verify the guard preserves the existing good behavior and does not weaken immutability triggers.

### 034 — Store commission rate rules

**Evidence:** `migrations/034_rinovyx_store_commission_rate_rules.cjs`, blob `5ce48e223e165190051f535678e74771b7bb121c`.

The down path drops the complete rate-history table without a data guard. The up path establishes tenant RLS, uniqueness and rate bounds, but no database trigger preventing UPDATE/DELETE.

**Required correction:** Refuse rollback if any rate-rule row exists. Add database-level immutable-history protection, or provide independently verified runtime grants that make UPDATE/DELETE and privilege escalation impossible. The choice must be proven against the actual restricted application-role model, not only a test role with limited grants.

**Required tests:**
- Populated table causes down refusal; row count and values remain.
- UPDATE and DELETE are rejected under the intended application role.
- INSERT of a new version remains possible under the approved append path.
- Cross-tenant RLS tests remain green.

### 035 — Suspension cutoff reference

**Evidence:** `migrations/035_rinovyx_suspension_cutoff_reference.cjs`, blob `38e3e3b8f15415d6637699a3e7ed4616b61ffb20`.

The down path raises `minimum_until` to at least `suspended_at` before dropping `cutoff_at`, then restores the legacy check. Under the current up-path constraint `minimum_until >= cutoff_at`, this expression should not shorten or alter a valid row. No direct destructive data-loss defect was established.

**Required tests:** Seed rows where `cutoff_at = suspended_at` and where `cutoff_at > suspended_at`; verify down preserves `minimum_until`, `suspended_at`, `lifted_at` and the legacy invariant. Include null/edge and timestamp precision cases where schema permits.

### 036 — Disputed statement amounts

**Evidence:** `migrations/036_rinovyx_disputed_statement_amounts.cjs`, blob `47f63447f1bc4c2575371eb09bc371e4c28900b2`.

The down path drops the disputed-amount constraints and column. Nonzero values would be irretrievably lost.

**Required correction:** Refuse rollback if any statement has `disputed_amount_minor_units <> 0`. Zero-only rows may be rolled back because the value is the declared default and contains no distinct business information.

**Required tests:** Nonzero values cause refusal and remain unchanged; all-zero values permit rollback; verify statement amount and other columns are unchanged.

### 037 — Payment submitter separation

**Evidence:** `migrations/037_rinovyx_payment_submitter_separation.cjs`, blob `d97bf14d74fc8a6d7b6d2e0976fedf46f293dddb`.

The down path removes `submitted_by_user_id` and the submitter/verifier separation constraint. Populated submitter identity is audit evidence and must not be silently erased.

**Required correction:** Refuse rollback if any payment submission has a non-NULL `submitted_by_user_id`. If all values are NULL, dropping the column does not erase attribution that the migration successfully recorded; nevertheless, confirm the intended legacy behavior before permitting rollback.

**Required tests:** A populated submitter identity causes refusal and remains; NULL-only rows permit rollback; existing verifier data remains unchanged.

## 3. Cross-migration execution requirements

1. Every guard must run before the first destructive DDL statement in its own down migration.
2. A failed guard must leave the migration version unchanged and the complete pre-rollback schema/data intact. Verify this behavior rather than assuming migration-runner transaction defaults.
3. The complete rollback chain must be tested in reverse order on a disposable PostgreSQL database. A successful isolated down test does not prove the full chain.
4. Include independent fixtures for each guard. A single fixture containing every table's data can mask missing per-migration guards.
5. Run the full up chain again after the permitted empty-database rollback and verify constraints, indexes, triggers, functions and RLS policies.
6. Persistent staging remains forward-only under the current policy. These guards do not authorize routine rollback on staging.
7. Backup/restore rehearsal and forward-correction procedures remain separate acceptance gates.

## 4. Priority

**P0 — data preservation:** 030, 032, 034; 031 for retained payment/idempotency history; 036 when nonzero disputed amounts exist; 037 when submitter attribution exists; 033's adjusted-dispute precondition.

**P1 — invariant and semantic verification:** 031 active-suspension uniqueness behavior; 035 data-bearing rollback semantics; full reverse-chain and re-application rehearsal.

## 5. Authorization boundary

This is a read-only technical specification. It does not authorize any code or migration edit. The separately granted Migration 038 remediation permission does not extend to migrations 030–037. Any implementation outside that scope requires explicit Founder approval. No migration may be run against persistent staging or production under this document. No merge, deployment, release, paid service, provider activation or financial operation is authorized.
