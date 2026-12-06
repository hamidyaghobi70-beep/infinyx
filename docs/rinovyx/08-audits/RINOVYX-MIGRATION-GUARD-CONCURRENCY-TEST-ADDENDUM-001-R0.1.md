# RINOVYX — Migration Guard Concurrency Test Addendum

- Document ID: RINOVYX-MIGRATION-GUARD-CONCURRENCY-ADDENDUM-001
- Revision: R0.2
- Status: DRAFT — READ-ONLY TEST DESIGN; NOT FOUNDER-APPROVED
- Exact code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07
- Related: Migration Rollback Test Matrix R0.2; Migration Dependency and Guard Concurrency Audit R0.1

## 1. Purpose and correction

This addendum records a deeper source-level pass over the exact migration filenames and their down functions. It tightens the two-session test design. It does not implement or execute tests, alter migrations, or provision a database.

The exact files in the audited baseline are:

- `migrations/030_rinovyx_daily_settlement_ledger.cjs`
- `migrations/031_rinovyx_settlement_idempotency_guards.cjs`
- `migrations/032_rinovyx_commission_disputes.cjs`
- `migrations/033_rinovyx_financial_adjustments.cjs`
- `migrations/034_rinovyx_store_commission_rate_rules.cjs`
- `migrations/035_rinovyx_suspension_cutoff_reference.cjs`
- `migrations/036_rinovyx_disputed_statement_amounts.cjs`
- `migrations/037_rinovyx_payment_submitter_separation.cjs`

The seven tables created by 030 are:
1. `rinovyx_commission_assessments`
2. `rinovyx_daily_settlement_statements`
3. `rinovyx_daily_settlement_items`
4. `rinovyx_settlement_payment_submissions`
5. `rinovyx_merchant_service_suspensions`
6. `rinovyx_settlement_reminder_log`
7. `rinovyx_financial_ledger`

Earlier shorthand labels such as “assessment/statement/item/payment/suspension/reminder/ledger” refer to these exact names. All tests and implementation reviews must use the exact identifiers above.

## 2. Exact down-path observations

- 030 drops all seven financial tables, the ledger immutability trigger/function, and indexes without a populated-data guard.
- 031 drops the one-active-suspension partial unique index, payment idempotency unique index, idempotency shape constraint and idempotency column without a guard.
- 032 drops the dispute indexes and dispute table without a populated-data guard.
- 033 checks for adjustment and allocation rows before dropping those structures, but does not check for dispute rows still in state `adjusted` before restoring the narrower dispute-state constraints.
- 034 drops the rate-rule index and table without a populated-data guard or immutable-history trigger in its up migration.
- 035 raises `minimum_until` to at least `suspended_at`, then drops the cutoff constraint/column and restores the legacy check. Given the up constraint `minimum_until >= cutoff_at`, and the up-path backfill `cutoff_at = suspended_at`, source inspection does not establish direct shortening of a valid value. Data-bearing tests remain required.
- 036 drops the nonnegative/within-due constraints and `disputed_amount_minor_units` without checking for nonzero values.
- 037 drops the submitter/verifier separation constraint and `submitted_by_user_id` without checking for populated attribution.

## 3. Two-session concurrency protocol

The existing matrix's writer-first scenario is necessary but insufficient. Add both orderings for every guarded table set:

### Writer obtains its write lock first
1. Session W begins a transaction and inserts/updates a valid synthetic row in a protected table without committing.
2. Session M starts the target down migration and attempts to acquire the proposed table lock.
3. Assert M blocks while W is open.
4. W commits.
5. M acquires its lock, evaluates the guard using a fresh statement snapshot under the intended isolation level, detects the committed protected state and aborts before destructive DDL.
6. Assert the row, schema, constraints/indexes, and migration-history row remain.

Repeat with W rolling back. M may then proceed only if the table is truly empty and no other protected invariant remains.

### Migration obtains its lock first
1. Session M begins the target down migration and acquires all required write-conflicting table locks before evaluating any data predicate.
2. Assert the predicate sees the expected empty fixture and M retains its locks through DDL and transaction completion.
3. Session W attempts a protected insert/update and must block.
4. M completes and commits.
5. W must fail cleanly because the relevant table/column/constraint no longer exists, or be rejected by an explicitly preserved invariant. It must not report a successful commit of data that was silently erased.
6. Assert no row was accepted and subsequently lost.

Run these cases with the exact migration runner and transaction isolation configured for the production invocation. Record `SHOW transaction_isolation`, lock waits, SQLSTATEs, exit statuses, and catalog/data snapshots. Do not assume the default isolation level without recording it.

## 4. Locking acceptance conditions

- A plain `IF EXISTS` predicate followed by destructive DDL is not accepted as concurrency-safe.
- A candidate lock is `SHARE ROW EXCLUSIVE`, which conflicts with ordinary `ROW EXCLUSIVE` write locks. This remains a candidate, not a proven final implementation.
- Acquire locks before the predicate, in one deterministic global order across all guarded migrations. The order must be written into the SQL and asserted by tests.
- For 030, acquire locks for all seven tables before checking any table. Do not check one table and then acquire the next lock; otherwise the proof is harder and the protected set is not frozen as a unit.
- For 031, lock payment submissions and suspensions before checking payment-history and active-suspension invariants.
- For 032, lock disputes before checking for any dispute row.
- For 033, lock disputes, adjustments and allocations before checking adjustment/allocation rows and the `adjusted` dispute state.
- For 034, lock rate rules before checking history rows.
- For 036, lock settlement statements before checking for nonzero disputed amounts.
- For 037, lock payment submissions before checking non-NULL submitter attribution.
- The migration transaction must retain locks until commit/rollback. On guard refusal, verify all locks release and the connection remains healthy.
- Run a deadlock test with two transactions requesting overlapping guarded table sets in deliberately reversed order. The implementation must use a consistent order; if a deadlock is intentionally induced by the test, verify PostgreSQL aborts one transaction and no destructive partial change survives.

## 5. Important invariant distinction for 031

A populated active-suspension row is not itself deleted by dropping the partial unique index. The risk is removal of the database-enforced “one active suspension per tenant” invariant, allowing future duplicate active rows.

Therefore RB-031-B must be interpreted as an invariant-preservation test, not a simple data-loss test:
- Either the down migration refuses while active suspensions exist; or
- it preserves equivalent uniqueness enforcement through a compatible constraint/index; or
- a separate, explicit rollback policy accepts the invariant loss with a verified application-level replacement and documented operational approval.

The default acceptance recommendation is fail closed until one of these is approved. Do not claim that the existing row is lost merely because its index is dropped.

## 6. Test harness constraints

- Build each target-specific temporary migration directory from the exact ordered source files through the target, retaining original filenames. Apply through the target, seed dependency-valid synthetic rows, then run one `down`.
- Include all prior migrations needed to create tenant, order, campaign, statement, and related parent rows. Do not construct an incomplete migration subset that bypasses real foreign-key prerequisites.
- Seed rows in FK dependency order. For 030 table-isolation tests, use separate fresh databases per table so each protected table independently trips the guard.
- Test with the actual migration database role and record role attributes, including superuser/BYPASSRLS status. Do not infer runtime or migration role permissions from the integration-test role.
- Capture exact PostgreSQL major/minor version, node-pg-migrate version, transaction isolation, lock mode, migration command, SQLSTATE, and before/after catalog/data snapshots.
- Use disposable PostgreSQL and synthetic data only. No persistent staging or production execution.

## 7. Disposition

Source inspection confirms the exact down-paths and table identifiers listed above. It does not prove any lock implementation because no such guard implementation exists in the audited baseline and no PostgreSQL concurrency test has been executed.

**Status: HOLD — SOURCE REVIEW COMPLETE; CONCURRENCY IMPLEMENTATION AND TWO-SESSION EXECUTION EVIDENCE MISSING.**

No migration, test, application code, database, deployment, merge, release, provider or financial operation is authorized by this document. The separate Migration 038 authorization does not extend to migrations 030–037.


## 8. Dependency-valid synthetic fixture graph

The following minimum fixture graph is derived from the exact migration 001, 023, 026, 029 and 030–037 definitions. Use fixed deterministic UUIDs and one synthetic tenant per isolated database. The actual tests must satisfy all constraints and triggers, not merely insert rows with disabled constraints.

### Parent setup

1. Insert one tenant row in `tenants` with a stable text ID. This satisfies tenant FKs and RLS context.
2. Create one order in `orders` for that tenant. A draft order can use no customer, no campaign, zero subtotal/total and valid currency fields; no product/order-item rows are required merely to satisfy migration 030's assessment FK.
3. Create one assessment in `rinovyx_commission_assessments` referencing the tenant/order composite key. Set `campaign_id = NULL` unless a campaign-specific case is explicitly being tested. Use valid currency exponent, nonnegative eligible amount/commission and rate 0–10000.
4. Create one settlement statement in `rinovyx_daily_settlement_statements` for the tenant and currency. Set `amount_due_minor_units` to a valid nonnegative amount and use a unique tenant/date/currency tuple.

### 030 independent table fixtures

Run each case in a separate fresh database, with the common parent setup above where required:

- Assessment: tenant + order + assessment.
- Statement: tenant + statement.
- Settlement item: tenant + order + assessment + statement + one item referencing both.
- Payment submission: tenant + statement + one valid submitted payment; for 031-era tests also supply valid idempotency key.
- Suspension: tenant + statement + one suspension with `minimum_until >= suspended_at`; after migration 035, also supply `cutoff_at <= minimum_until`.
- Reminder log: tenant + one valid reminder with allowed kind/state and unique idempotency key.
- Ledger: tenant + one nonzero amount, valid entry type/currency, unique idempotency key and object-valued metadata. Do not attempt UPDATE/DELETE because migration 030's append-only trigger rejects mutation.

### 031–037 fixtures

- 031 payment idempotency: create a valid payment submission and set a nonblank key of 1–200 characters. For the active-suspension invariant case, create one active suspension (`lifted_at IS NULL`) and no payment submission.
- 032 disputes: create the assessment and optionally a statement first; insert dispute with valid reason code, description length at least 20, prior state `payable`, and either submitted review shape (no reviewer fields) or approved/rejected shape (reviewer, timestamp and reason all present).
- 033 adjustment: create a submitted/approved dispute as appropriate, then a valid adjustment with required proposer and immutable terms. For allocation, create a statement and adjustment, then an allocation with positive amount. For the adjusted-dispute-without-adjustment negative case, set dispute state to `adjusted` with valid review metadata and intentionally create no adjustment/allocation row.
- 034 rate history: tenant plus one rate row with version > 0, rate 0–10000 and reason length 5–500.
- 035 cutoff semantics: create suspension with `minimum_until >= cutoff_at`; test both equality and a future cutoff with minimum time at or after it.
- 036 disputed amount: create statement with `amount_due_minor_units` large enough for the test; test nonzero amount within due and zero amount separately.
- 037 submitter attribution: create payment row with valid submitted/verified state shape. Test non-NULL submitter distinct from verifier, and NULL submitter separately. The CHECK permits NULL submitter even when verifier is set, so this fixture must reflect the actual legacy compatibility semantics.

### Fixture integrity controls

- Do not disable triggers, foreign keys, CHECK constraints, RLS or unique indexes to make a fixture easier.
- Use the migration role or a dedicated fixture role with explicitly recorded privileges. If a privileged fixture role is required to seed tenant-scoped tables, record that distinction; do not treat the fixture role as proof of runtime authorization.
- For each row, record the exact parent keys and the migration that introduced each required column/constraint.
- Keep each populated-data refusal test isolated; do not allow a fixture row for one test to accidentally trigger an earlier guard and mask the intended predicate.
- For the 030 per-table coverage, use separate databases or clean snapshots so exactly one of the seven target tables is populated (apart from the required parent rows outside the seven).
