# RINOVYX — Merchant Suspension Runtime R0.2

- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Revision: R0.2
- Supersedes: R0.1
- Status: IMPLEMENTATION DRAFT — AUTOMATIC SUSPENSION CODED; NOT APPROVED FOR PRODUCTION
- Scope: private MVP suspension enforcement
- Time zone: Asia/Tehran

## 1. Founder authorization and implementation boundary

Founder authorized design and implementation of automatic merchant suspension after the settlement cutoff. This revision adds a database-owned, idempotent suspension sweep and a one-shot worker command.

This authorization does not approve migration execution, worker activation, production financial execution, provider connection, merge, release or deployment.

## 2. Automatic suspension behavior

- The worker is designed to run every minute through an external scheduler.
- Each run calls `public.process_rinovyx_due_suspensions()`; it does not accept tenant IDs, settlement dates or suspension timestamps from a caller.
- The database function scans persisted statements, skips tenants with an active suspension, skips tenants with an open statement, and fails closed when a whole-statement dispute requires review.
- Only closed/overdue statements with a positive undisputed balance remaining after independently verified payments are eligible. A submitted payment claim is not treated as verified payment.
- The cutoff is derived from the next calendar midnight in `Asia/Tehran`; the minimum suspension end is exactly 24 elapsed hours after that cutoff.
- Each tenant is processed in its own database transaction, so advisory and row locks are released immediately after that tenant's audit/suspension commit. The tenant-scoped service lock is shared with commercial-operation guards and manual suspension/reactivation. The settlement-close command also takes that service lock; the settlement advisory lock is acquired before the final payment-balance recheck to serialize against finance verification.
- Suspension creation and its append-only security audit event are committed atomically. A partial failure for one tenant is isolated; the worker reports a failure count and exits non-zero so the scheduler can alert and retry on its next run.
- Repeated runs are idempotent. An already-active suspension is not duplicated. If a later unpaid statement is closed while a merchant remains suspended, the worker extends the cutoff/minimum period to the later statement and writes a separate audit event; it never shortens the suspension.
- Reactivation remains a separate owner-authorized operation requiring both the minimum suspension time to elapse and all undisputed overdue balances to be independently verified as paid.

## 3. Worker execution

Build the application once during the deployment build:

```sh
npm ci
npm run build
```

Configure the hosting platform's scheduler to run this command every minute:

```sh
npm run rinovyx:suspension:run
```

The worker uses the existing PostgreSQL connection and TLS configuration (`DATABASE_URL`, `DATABASE_SSL`, and the existing TLS CA/server-name settings where required). It does not require a new provider, external queue, or additional database credential.

Operational acceptance requires retained worker logs, alerting on non-zero exit, and confirmation that the scheduler has not silently stopped. No scheduler has been configured or activated by this change.

## 4. Explicit dependency and current limitation

The existing daily settlement close operation remains an owner-authorized API command. This worker processes persisted `closed`/`overdue` statements; it does not close a daily statement or create financial ledger entries.

Therefore, automatic suspension is implemented once a statement has been closed and its cutoff is due, but the full end-to-end midnight workflow is not yet autonomous. Automating daily statement closure is a separate financial-state transition and requires separate Founder authorization before implementation. Until then, an authorized owner must close each eligible Tehran settlement day for the automatic suspension worker to act on it.

The worker does not send reminders, contact merchants, initiate bank transfers, verify payments, or automatically reactivate accounts.

## 5. Failure and safety behavior

- Database errors do not create a suspension. A failed tenant is rolled back and retried on a later sweep.
- Open statements and whole-statement disputes fail closed; the worker does not infer non-payment.
- Only independently verified payments reduce the outstanding amount.
- The worker does not bypass the application role with a privileged database credential. Cross-tenant work is contained in two narrowly scoped `SECURITY DEFINER` database functions owned by the existing non-login finance executor role; the application role receives execute permission only.
- Candidate tenant identifiers are consumed internally by the worker and are never logged or returned to API callers. Worker logs contain aggregate counters only, including newly started, extended, skipped and failed tenant counts.
- The database migration is forward-only.

## 6. Required before pilot

1. Review and execute migration 040 through the separately approved migration process.
2. Obtain Founder authorization for automatic daily statement closure if full midnight-to-suspension automation is required.
3. Configure the scheduler only after deployment authorization; run every minute and alert on failed executions.
4. Verify PostgreSQL grants, RLS behavior, audit atomicity, concurrency, and idempotency in the target staging database.
5. Validate merchant notices, contract language, and dispute handling with legal/accounting reviewers.
6. Keep merge, release, deployment, provider connection, and real financial execution behind separate Founder approvals.
