# RINOVYX — Commission, Settlement and Suspension Policy-to-Code Reconciliation

- Document ID: RINOVYX-FIN-RECON-001
- Revision: R0.1
- Status: READ-ONLY AUDIT — OPEN FINDINGS
- Evidence baseline: repository review at a822257c4fd3bc3f119e199c0e299d393fc8fa1c
- Financial execution: NOT AUTHORIZED

## 1. Purpose

Record material differences between the draft commercial policies and the reviewed implementation. This is a reconciliation register, not approval to operate financial workflows.

## 2. Policy baseline

The draft product policy defines a daily Tehran-time settlement cycle, verified and attributable sales, distinct disputed and undisputed amounts, linked corrections, no custody or automatic payout, and a proposed minimum 24-hour suspension period after an applicable cutoff. The 5% commission rate remains a proposed pilot default and requires contract/legal/accounting review.

## 3. Confirmed implementation observations

- Commission rates are versioned and API paths create new rules, but migration 034 does not provide a database-level immutable UPDATE/DELETE guard. This is a defense-in-depth gap; no exploit was established.
- Migration 030 creates financial tables with RLS/FORCE RLS and append-only controls, but its down migration drops financial tables, including the ledger. It is destructive and is not an acceptable operational rollback for data-bearing environments.
- Migration 033 protects adjustment lifecycle and allocations; only POSTED adjustments affect financial balances. Proposer/approver separation is enforced.
- Ledger append-only controls cover UPDATE/DELETE; a TRUNCATE guard was not established.
- Migration 037 allows nullable submitter identity for legacy rows while API validation rejects missing submitter and same-actor verification.
- The migration check script performs syntax-level checks; it does not establish semantic migration ordering or full ledger schema correctness.
- CI PostgreSQL integration uses ephemeral PostgreSQL and does not prove persistent staging backup/restore.
- No actual money transfer, collection processor or payout mechanism is implemented in the reviewed flow.

## 4. Suspension policy mismatch

The draft R0.2 policy distinguishes disputed and undisputed portions and allows the undisputed portion to remain payable. The reviewed suspension code fails closed when any statement is disputed. This is stricter than the policy and can block suspension even where an undisputed overdue balance exists.

The reviewed suspension/reactivation path is manual and Owner-only. No scheduler/background worker was found in the reviewed application areas. The reviewed order/product routes did not establish a centralized suspension guard for all new RINOVYX-sourced growth services. Existing order fulfillment must remain available; new acquisition/growth activity needs a precisely defined allow/deny matrix.

## 5. Required decisions and remediation

1. Define exact behavior for partially disputed statements and partial payments.
2. Define which operations suspension blocks: new campaigns, new attributable acquisition and growth services; preserve dashboard, statements, disputes, support and existing order fulfillment.
3. Define whether product edits, follow-up and new order entry are blocked, with explicit rationale.
4. Centralize suspension enforcement at the service boundary, not only in individual route handlers.
5. If automated suspension is later required, design an idempotent scheduler with tenant locking, audit events, bounded retries and no financial side effects.
6. Add database-level immutability protections for commission-rate rules.
7. Add Ledger TRUNCATE protection and least-privilege tests.
8. Replace destructive rollback expectations with forward-fix/restore procedures for data-bearing environments.
9. Add tests for disputed/undisputed split, partial payment, cutoff boundaries, timezone/DST assumptions, minimum elapsed suspension, reactivation and existing-order fulfillment.
10. Obtain contract, legal, tax and accounting review before any real commission execution.

## 6. Migration-specific risk register

| Migration | Finding | Required treatment |
|---|---|---|
| 030 | Financial schema down migration drops financial tables and ledger | Never use as routine rollback on data-bearing DB; require restore/forward-fix plan |
| 031 | Down removes idempotency data/structure | Treat as data-sensitive |
| 032 | Down removes dispute structures | Preserve dispute evidence; no routine rollback |
| 033 | Adjustment/allocations protections and non-empty down refusal | Retain and test protections |
| 034 | Rate rule DB immutability guard absent | Add forward migration after verifying current migration sequence |
| 035 | Down removes cutoff reference | Data/semantic risk; forward-fix preferred |
| 036 | Disputed amount consistency checks | Verify boundary and backfill cases |
| 037 | Legacy nullable submitter compatibility | Keep API fail-closed; test legacy and new rows separately |

No Migration 038 was created as part of this audit. Any new migration requires a fresh sequence check, design review, tests and separate authorization before application to a persistent environment.

## 7. Acceptance gate

Financial pilot remains blocked until policy and implementation agree, restricted-role tests pass, financial invariants are independently tested, and merchant contract/legal/accounting review is complete. No real financial operation is authorized.
