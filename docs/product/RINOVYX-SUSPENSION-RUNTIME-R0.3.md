# RINOVYX — Merchant Suspension and Daily Settlement Runtime R0.3

- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Revision: R0.3
- Supersedes: R0.2
- Status: IMPLEMENTATION DRAFT — AUTOMATIC DAILY CLOSE AND SUSPENSION CODED; NOT APPROVED FOR PRODUCTION
- Scope: private MVP financial close and suspension automation
- Time zone: Asia/Tehran

## 1. Founder authorization and implementation boundary

Founder authorized design and implementation of:
1. Automatic daily settlement statement closure after the Tehran calendar day ends.
2. Automatic merchant suspension when an eligible closed statement remains overdue after the cutoff.
3. A one-shot worker that runs both stages in order.

This authorization covers code, migration source, documentation and tests only. It does not approve migration execution outside disposable CI databases, worker/scheduler activation, production financial execution, provider connection, merge, release or deployment.

## 2. Automated daily settlement close

- The worker discovers payable commission assessments whose settlement date is earlier than the current Asia/Tehran calendar date.
- It processes each tenant/date pair in its own database transaction.
- It uses the same tenant service lock and settlement-date advisory lock as commercial guards, manual close and suspension. The lock order is service lock first, settlement lock second.
- It groups commission assessments by currency and minor-unit exponent, creates the daily statement idempotently, attaches assessment items, and closes the statement.
- Only posted commission adjustments are eligible as credits. They are allocated FIFO by posting time and adjustment ID. Allocation records remain immutable, unused credit remains available, and historical statements are not rewritten.
- Each statement close and its append-only security audit event commit atomically. Any failure rolls back that tenant/date transaction; other jobs continue and the worker exits non-zero if any job failed.
- Existing closed, settled, overdue or disputed statements are never rewritten. A disputed statement is not silently closed or altered.
- A day with no payable commission assessments does not create a zero-value statement.

## 3. Automatic suspension after close

- After the close sweep, the same worker runs the existing idempotent suspension sweep.
- A tenant is excluded from suspension while any past payable assessment is missing its corresponding closed/overdue/settled statement. The database suspension function enforces this guard itself as well as the candidate scan, so a direct invocation cannot bypass a failed close.
- Only closed/overdue statements with a positive undisputed balance remaining after independently verified payments are eligible. Submitted payment claims are not treated as verified payment.
- The payment deadline is the daily settlement cutoff: 00:00:00 Asia/Tehran at the start of the next calendar day. The statement closes at that cutoff; any undisputed unpaid balance then becomes due. Suspension starts from that cutoff once the statement is persisted as closed. The minimum suspension end is exactly 24 elapsed hours after the cutoff.
- A whole-statement dispute or any open statement fails closed and blocks suspension.
- If a later unpaid statement is closed while a merchant remains suspended, the worker extends the cutoff/minimum period to the later statement and writes a separate audit event; it never shortens the suspension.
- Reactivation remains a separate owner-authorized operation requiring both the minimum suspension time to elapse and all undisputed overdue balances to be independently verified as paid.

## 4. Worker execution

Build the application once during the deployment build:

```sh
npm ci
npm run build
```

The hosting platform scheduler is intended to run this command every minute:

```sh
npm run rinovyx:suspension:run
```

Each invocation first closes due Tehran settlement days and then evaluates suspensions. It uses the existing PostgreSQL connection and TLS configuration (DATABASE_URL, DATABASE_SSL, and existing TLS CA/server-name settings where required). It requires no external queue or new provider.

The worker emits aggregate counters only: settlement jobs checked, statements closed, settlement failures, suspension tenants checked, suspended, extended, skipped and failed. It exits non-zero on any failed job so the scheduler can alert and retry.

No scheduler has been configured or activated by this change. This worker does not enqueue or send merchant reminders; the separate reminder schedule in the settlement policy (18:00, 21:00 and 23:30 Tehran time) is not implemented in this PR, and no messaging provider is connected.

## 5. Failure, concurrency and financial safety

- Each tenant/date close is one atomic database function call; one tenant's failure does not prevent other jobs from running.
- Daily close, manual close, payment verification, suspension and commercial operations coordinate through PostgreSQL advisory locks.
- The suspension candidate scan blocks any tenant with a past payable assessment that has not been closed. This prevents suspension based on an incomplete settlement history.
- Posted credits are allocated with row locks and immutable allocation rows; duplicate worker runs cannot spend the same credit twice.
- Only independently verified payments reduce the outstanding balance. The worker never verifies or rejects payment evidence.
- Cross-tenant processing is confined to narrowly scoped SECURITY DEFINER functions owned by the existing non-login finance executor. EXECUTE is granted only to the separate NOLOGIN `infinyx_rinovyx_worker` group role; it is explicitly not granted to `infinyx_app`. The worker process must use a separately provisioned login role that is a member of `infinyx_rinovyx_worker`, with no membership in `infinyx_app` and no direct table privileges.
- Security audit events are written in the same transaction as the financial close or suspension transition.
- The migration is forward-only.

## 6. Required before pilot

1. Review and execute migrations 040 and 041 through the separately approved migration process.
2. Decide whether the policy's three daily merchant reminders remain required; if so, design and implement their idempotent scheduling/dispatch separately, with provider connection and message activation behind separate Founder authorization.
3. Provision a dedicated LOGIN role (for example `rinovyx_worker_login`) with a strong secret, grant it membership in `infinyx_rinovyx_worker`, and verify it has no `infinyx_app` membership, direct table grants, SUPERUSER or BYPASSRLS.
4. Store that credential only as the `RINOVYX_WORKER_DATABASE_URL` runtime secret; never reuse the API `DATABASE_URL` for the worker.
5. Configure the scheduler only after deployment authorization; run every minute and alert on failed executions.
6. Verify PostgreSQL grants, RLS bypass boundaries, audit atomicity, FIFO credit allocation, concurrency, retry and idempotency in the target staging database.
7. Validate merchant notices, contract language and dispute handling with legal/accounting reviewers.
8. Keep merge, release, deployment, provider connection, scheduler activation and real financial execution behind separate Founder approvals.
