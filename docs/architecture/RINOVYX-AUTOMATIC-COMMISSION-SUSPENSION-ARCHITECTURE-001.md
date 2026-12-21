# RINOVYX Automatic Commission Suspension Architecture 001

> **NOT IN V1 — HISTORICAL DESIGN ONLY (2026-12-20).** The 24-hour unpaid seller-commission suspension model is superseded by the buyer-deposit flow. V1 has no automatic commission suspension, overdue worker or seller-remittance timer. Do not activate this architecture.


- Document ID: RINOVYX-AUTO-SUSPENSION-ARCH-001
- Revision: 0.1.9
- Status: DRAFT — NOT APPROVED
- Founder approval: PENDING
- Runtime activation: PROHIBITED / NOT INCLUDED
- Branch: `feature/rinovyx-v0.1-product-completion`
- Scope: durable design for the 24-hour unpaid-commission suspension policy

## 1. Purpose

Define a retry-safe, auditable, tenant-isolated mechanism that can eventually suspend a merchant when an undisputed RINOVYX commission remains unpaid 24 hours after the merchant's recorded receipt of the customer's payment.

This document authorizes design only. It does not authorize a scheduler, worker process, provider, notification delivery, production migration, or operational activation.

## 2. Existing implementation facts

1. Orders expose `confirmed_at` and `fulfilled_at`. Migration 041 adds `rinovyx_order_payment_receipts`, an immutable tenant-scoped event table for seller assertions of full customer payment.
2. Commission assessment now requires a persisted payment-receipt event for the same tenant/order; the legacy caller-supplied `salePaymentConfirmed` flag is rejected. Existing assessments remain idempotently readable.
3. Daily settlement statements are grouped by Tehran calendar date and currency.
4. Manual suspension currently evaluates closed/overdue statements and anchors its cutoff to the statement settlement date. The current minimum suspension is 24 hours after that cutoff.
5. A central tenant-operation guard blocks configured commercial write permissions while a suspension is active. Commission read, payment submission, dispute handling and reactivation paths are intentionally kept available.
6. Payment submission is not payment verification. Only the separate platform-finance boundary can verify receipt and post the settlement ledger entry.
7. Existing suspension creation is idempotent per tenant through a partial unique index allowing one active suspension.

## 3. Payment-receipt event — implemented boundary

Migration 041 and `POST /store/orders/:orderId/payment-receipt` now record the authenticated store owner's assertion that the **full order total** has been received. The database sets `received_at` using `clock_timestamp()`; the client cannot supply an amount, currency, actor, or timestamp. The event stores the order total/currency snapshot, user ID, `seller_full_payment` assertion type and tenant-scoped idempotency key. The API derives `dueAt` from the database timestamp as `received_at + 24 hours`. In the same transaction, it inserts one dormant commission-suspension evaluation outbox row with that exact deadline. The row is durable work metadata only: no scheduler, worker, claim, notification, or suspension action is started.

The table is protected by forced tenant RLS, a unique receipt per order and tenant/idempotency key, a database trigger that validates order status and exact total/currency, and an append-only update/delete guard. The API requires the owner-only `order.payment.receipt.record` permission and writes its security audit event in the same transaction. A matching retry returns the original receipt; a conflicting receipt is rejected.

This V0.1 boundary records full-payment assertions only; partial customer payments are not supported by this endpoint. It is not bank verification. Commission assessment now checks for this persisted event before creating a new assessment. It does not execute a due job, suspend a merchant, or activate a worker.

## 4. Remaining policy gap — automatic suspension timing

The payment receipt timestamp and nominal 24-hour deadline are now persisted and exposed. The remaining gap is the durable evaluation path that reconciles this deadline with commission eligibility and the daily settlement lifecycle. Neither `fulfilled_at`, assessment creation time, nor the daily settlement cutoff is a safe substitute:

- fulfillment can occur after customer payment;
- commission assessment can be delayed after fulfillment;
- settlement cutoff is a calendar boundary and can shift the deadline by many hours.

Therefore automatic suspension MUST NOT be implemented by simply scheduling from `fulfilled_at`, `assessed_at`, or `settlement_date`.

The recorded event is the merchant's assertion, not independent bank/payment-provider proof. If stronger proof is required, a separately approved provider integration and verification boundary will be needed.

## 5. Proposed state and timing model

### 5.1 Payment receipt event — implemented

The event schema and endpoint described in Section 3 are implemented. The nominal deadline is database-derived. No second event or mutable order-level timestamp should be introduced. The event fields are:

- `receipt_id` UUID primary key;
- `tenant_id`, `order_id`;
- `amount_minor_units`, `currency_code`, and `currency_minor_unit_exponent` copied from the full order total;
- `received_at` set by the database, never accepted from the client;
- `recorded_by_user_id`;
- `assertion_type` constrained to `seller_full_payment`;
- `idempotency_key` unique within tenant;
- immutable `created_at` metadata.

Only the owner-authorized seller action can record receipt. Client-supplied timestamps are rejected. A matching idempotent retry returns the original event; a second conflicting receipt for the same order is rejected. Commission assessment checks the persisted event rather than trusting a request-body assertion.

### 5.2 Commission eligibility and due time

The nominal commission deadline is:

`commission_due_at = rinovyx_order_payment_receipts.received_at + INTERVAL '24 hours'`

The deadline is not reset by retries, fulfillment, settlement close, reminder delivery, or repeated API calls.

Suspension eligibility requires ALL of the following:

1. The payment-receipt event exists and its 24-hour deadline has passed.
2. The related order has become commission-eligible under the existing approved assessment rules.
3. The applicable daily statement is closed and has a positive undisputed payable balance.
4. The statement has no unresolved dispute that blocks suspension.
5. Verified payments and posted adjustments have been applied using the existing authoritative ledger rules.
6. No active suspension already exists for the tenant.

If the 24-hour deadline passes before an eligible assessment is included in a closed statement, the job remains pending/retryable; it must not invent a debt amount or suspend on an unclosed statement. Once the debt is represented by a closed statement, the worker may proceed if the original deadline has already passed.

The current manual suspension cutoff/minimum-duration policy must be reconciled with this payment-receipt deadline before implementation. In particular, the minimum 24-hour suspension duration is a separate control from the 24-hour payment deadline and must not be conflated with it.

## 6. Durable work queue / outbox — persisted, dormant

Migration 042 adds `rinovyx_commission_suspension_outbox`. A new payment-receipt event and its outbox row are inserted in the same tenant-scoped database transaction. If either insert or the audit event fails, the transaction rolls back both records.

The current row contains:

- `job_id` UUID primary key;
- `tenant_id` and `receipt_id`, with a composite foreign key to the immutable receipt;
- `job_type` constrained to `evaluate_commission_suspension`;
- `due_at` and `next_attempt_at`, both set to the database-derived receipt timestamp plus exactly 24 hours;
- `state` initially `pending`;
- bounded `attempt_count` and `max_attempts`;
- reserved lease, sanitized error-code, and completion fields for a future worker;
- creation/update timestamps.

A database trigger rejects an outbox row whose due time does not exactly match its source receipt. A unique tenant/receipt/job-type constraint prevents duplicate evaluation work. Partial indexes support future pending-work and lease-recovery queries.

The table has forced tenant RLS. The ordinary application role can INSERT only; it cannot SELECT, UPDATE, DELETE, truncate, claim, or complete work. No worker role or worker grant is provisioned in this revision. The row remains `pending` and inert until a separately reviewed worker boundary is implemented and explicitly activated. This is a durable outbox record, not a running queue consumer.

Migration 043 adds a `BEFORE UPDATE` guard for the future worker boundary. It makes job identity, source receipt, job type, original due time, maximum attempts, and creation time immutable; enforces `0 <= attempt_count <= max_attempts`; prevents `next_attempt_at` from preceding `due_at`; and constrains state transitions. A pending-to-processing claim must increment the attempt count exactly once and cannot claim an exhausted job. Processing jobs may be renewed, retried to pending, completed, cancelled, or dead-lettered without changing the attempt count. Pending jobs may be cancelled, and may be dead-lettered only after exhausting attempts. Migration 044 adds a table-level attempt ceiling and rejects a pending-to-processing claim before `next_attempt_at` has arrived. The database therefore enforces both the bounded retry count on inserts/updates and the due-time gate at the claim boundary. These are database guards only: no worker role or runtime claim capability is granted.

## 7. Worker algorithm — design only

When separately authorized and activated, a worker should:

1. Claim a bounded batch in a short transaction using `FOR UPDATE SKIP LOCKED`.
2. Set a finite lease and increment attempt count atomically.
3. Commit the claim before doing any longer processing.
4. Re-read the tenant, source event, order, statement, disputes, verified payments, and active suspension state inside a fresh transaction.
5. Acquire the same tenant service advisory lock used by suspension start/reactivation.
6. Re-evaluate every eligibility condition from authoritative database rows; never trust job payload amounts or client-supplied tenant IDs.
7. Create at most one active suspension using the existing partial unique constraint and a stable idempotency reference.
8. Write the security audit event and any permitted ledger event in the same transaction as the suspension state change.
9. Mark the job completed in that transaction.
10. On transient failure, schedule bounded exponential backoff with jitter and preserve the same idempotency key. On permanent policy/data conflict, move to cancelled or dead_letter with a sanitized reason and explicit audit evidence.
11. Recover expired processing leases safely. A worker crash must not lose a job or create a second suspension.
12. Never retry an external side effect blindly. The V0.1 suspension workflow should remain database-local; notifications are a separate outbox and approval.

No worker may use `setInterval` as its source of truth. The database queue is authoritative; polling cadence is merely an operational trigger and may be introduced only after explicit activation approval.

## 8. Race and idempotency controls

- Payment event and job creation: one transaction.
- Duplicate API request: unique tenant idempotency key.
- Multiple workers: `SKIP LOCKED` plus expiring lease.
- Duplicate suspension: tenant advisory lock plus existing one-active-suspension partial unique index.
- Concurrent payment verification/reactivation/suspension: consistent lock order and re-read under transaction.
- Payment submission does not count as payment; only verified receipt does.
- A dispute must prevent automatic suspension for the disputed amount and follow the existing dispute policy.
- Reactivation remains gated by the minimum suspension duration and all undisputed statements being verified paid.
- All state transitions must be auditable and tenant-scoped.

## 9. Failure handling and operational safety

- Database unavailable: do not suspend; retry later.
- Missing/invalid payment event: do not infer a deadline; quarantine for review.
- Statement open or absent: do not suspend; retry when settlement becomes eligible.
- Unresolved dispute: do not suspend based on the disputed amount.
- Pending payment submission: do not treat as paid; retain the existing policy response and allow the review/payment paths.
- Duplicate active suspension: return idempotent success internally; do not create another row.
- Exhausted retries: dead-letter and alert through a separately approved operational channel; never silently drop.
- Clock source: database timestamps in UTC; Tehran is used only for settlement calendar grouping, not for adding the 24-hour elapsed duration.

## 9. Required tests before activation

1. Payment-receipt event timestamp is database-generated and immutable.
2. Duplicate event request is idempotent; conflicting key reuse is rejected.
3. Event and outbox insertion roll back together.
4. No job executes before due_at; exactly-once business effect under repeated execution.
5. Worker crash before and after claim commit is recoverable.
6. Lease expiry permits safe re-claim.
7. Concurrent workers cannot create duplicate active suspensions.
8. A payment verified before evaluation prevents suspension.
9. A submitted-but-unverified payment does not count as paid.
10. Disputed balance is excluded; undisputed remainder is handled according to approved policy.
11. Open or missing statement delays action without losing the job.
12. Tenant A jobs cannot read or mutate tenant B data.
13. Suspension blocks the defined commercial writes while preserving allowed debt-resolution operations.
14. Reactivation obeys both the minimum duration and verified-payment requirements.
15. Audit rows and all state changes commit atomically.
16. Worker is not started by application boot, tests, or migrations unless an explicit runtime feature flag and deployment authorization are both present.

## 10. Activation gates

All items below require separate review/approval:

- Founder confirmation of the payment-receipt event semantics and whether merchant assertion is sufficient for V0.1;
- Founder confirmation of the exact 24-hour deadline and its interaction with the daily settlement close;
- architecture and migration review;
- PostgreSQL concurrency/RLS integration suite;
- security review of worker database privileges and service identity;
- operational runbook, monitoring, retry/dead-letter handling and recovery drill;
- explicit approval to activate a scheduler/worker in a target environment.

Until all gates pass, the system remains manual-suspension only. No background worker, scheduler, provider, or notification is activated by this document.

## 11. Current decision

**DRAFT — NOT APPROVED.**

The payment-receipt event boundary (migration 041), its owner-authorized API, and the durable dormant outbox (migration 042) are implemented on the RINOVYX product branch. Migrations 043–045 add database-enforced immutable job identity, bounded attempt counts, due-time monotonicity, legal lifecycle transitions, rejection of premature claims, a per-claim lease token, and a tenant-scoped compare-and-set transition function for renewal/retry/completion/cancellation/dead-letter. The outbox deadline is derived directly in PostgreSQL from the persisted receipt timestamp, preserving database timestamp precision. The ordinary application role retains INSERT-only access; no worker role, claim operation, scheduler, processor, or automatic suspension is enabled.

Migrations 045–046 now provide a lease-token fencing boundary, a bounded `FOR UPDATE SKIP LOCKED` claim function, and an atomic expired-lease recovery function with bounded backoff and dead-letter handling at the attempt ceiling. The functions are SECURITY INVOKER and revoked from PUBLIC and `infinyx_app`; no worker role or grant exists. PostgreSQL integration assertions seed processing fixtures to exercise renewal, stale-token rejection, retry, one-winner concurrent recovery, and exhausted-attempt dead-letter behavior. They do not yet prove a real 24-hour-due job can be claimed end-to-end. The actual worker/service process, its narrowly scoped role and grants, eligibility re-evaluation, atomic suspension+audit+completion transaction, crash drill, and operational runbook remain unimplemented. The current manual suspension cutoff is not silently reinterpreted as the Founder-defined 24-hour payment deadline. All activation gates in Section 10 remain pending, and this revision grants no runtime activation permission.

## 12. Lease ownership and crash-recovery contract — design only (revision 0.1.6)

### 12.1 Current guard limitation

Migrations 042–044 persist lease owner/expiry fields and constrain attempt counts, state transitions, and due-time claims. They do **not** yet provide a lease fencing token, prove that a processing-state update is made by the current lease owner, or require a processing-to-pending recovery transition to wait for lease expiry. The current processing-to-processing transition also does not by itself distinguish a valid renewal from an owner change. Therefore these migrations are not sufficient authorization for a live worker or a complete crash-recovery implementation.

### 12.2 Required lease identity

Before any worker is implemented, a separately reviewed migration and worker boundary MUST introduce a fresh, unguessable lease token for every successful claim (for example, a UUID generated by the database). The lease identity is the tuple:

- `job_id`;
- `locked_by` (stable worker instance identifier);
- `lease_token` (fresh per claim; never reused);
- `locked_until` (database timestamp).

The lease token is a fencing value, not a secret used as a substitute for database authorization. Every renewal, retry, completion, cancellation, or dead-letter update from a worker must match the current job ID and lease token and must require that the lease has not expired at the time the update is accepted. A stale worker whose lease expired or was replaced must affect zero rows and must not be allowed to complete or mutate the job. Worker SQL should use compare-and-set predicates; a future restricted database function boundary should enforce the same predicates independently of caller discipline.

### 12.3 Claim and renewal rules

1. Claim only rows in `pending` whose `due_at <= clock_timestamp()`, `next_attempt_at <= clock_timestamp()`, and `attempt_count < max_attempts`.
2. Claim a bounded batch with `FOR UPDATE SKIP LOCKED` in one short transaction.
3. On each successful claim, atomically increment `attempt_count` exactly once, assign a new lease token and owner, and set `locked_until` to a finite future database timestamp.
4. Commit the claim before evaluating policy or performing other work.
5. A renewal is permitted only for the same still-valid lease token and owner. Renewal may extend the expiry but may not replace the token or transfer ownership.
6. All lease timestamps use the database clock. Worker-provided timestamps are not authoritative.

### 12.4 Expired-lease recovery

An expired processing lease is recoverable only when `state = 'processing'` and `locked_until <= clock_timestamp()`. Recovery must be an atomic compare-and-set operation against the observed expired lease; it must clear the owner, token, and expiry fields.

- If `attempt_count < max_attempts`, move the row to `pending` and set `next_attempt_at` to a database-derived retry time that is not earlier than `due_at`. Apply bounded backoff; do not increment the attempt count during recovery because the failed claim already consumed that attempt.
- If `attempt_count >= max_attempts`, move directly to `dead_letter`, clear lease fields, and record a sanitized terminal error code. Do not requeue an exhausted job.
- A recovery race must have one winner. Competing recovery processes must not both requeue or dead-letter the same lease.
- A worker that resumes after recovery is stale. Its old token must no longer match and it must not be able to renew, complete, cancel, or otherwise mutate the row.

The recovery transition is not allowed merely because a worker is presumed dead; lease expiry in the database is the only recovery threshold. No manual clock override is permitted.

### 12.5 Atomic business completion

The eventual worker must re-read all policy inputs under the tenant transaction and acquire the existing tenant service advisory lock. The suspension insert (subject to the one-active-suspension constraint), security audit event, and outbox completion must commit in one database transaction. Completion must be conditional on the same valid lease token. If any step fails, the transaction rolls back and the job remains recoverable after its lease expires. The operation must remain database-local; notifications and other external effects require separate outboxes and approvals.

### 12.6 Required recovery tests before implementation approval

1. A pending job cannot be claimed before both due and next-attempt timestamps.
2. A claim increments attempts once and creates a new unique lease token.
3. Only the current token can renew or complete a processing job.
4. A stale token cannot mutate a job after lease expiry or re-claim.
5. A live, unexpired lease cannot be recovered.
6. An expired lease with attempts remaining returns to pending without a second attempt increment.
7. An expired lease at the attempt ceiling moves to dead_letter and is never re-claimed.
8. Concurrent recovery attempts have exactly one winner.
9. A worker crash after claim commit is recoverable; a crash during the completion transaction leaves neither a partial suspension nor a completed job.
10. Tenant RLS and worker privileges prevent cross-tenant reads or writes.
11. Renewal cannot change lease owner or token and cannot resurrect an expired lease.
12. The application role remains unable to read, claim, renew, recover, or complete outbox jobs.

This section is an architecture contract only. It does not add a migration, grant a worker role, implement a worker, enable a scheduler, or authorize runtime activation.

## 13. Lease-token fencing boundary — superseded by revision 0.1.8

Migration 045 introduced per-claim lease tokens and a tenant-scoped SECURITY INVOKER transition function. The original section 13 described the state before migration 046 and is retained here only as a revision-history marker. Its statements that claim and recovery functions did not exist are superseded by section 14 below.

## 14. Atomic claim and expired-lease recovery functions — implemented, dormant (revision 0.1.9)

Migration 046 adds two SECURITY INVOKER functions:

- `claim_rinovyx_commission_suspension_outbox` checks the tenant session context, validates the worker identifier, batch size (1–100), and lease duration (5–3600 seconds), then claims only due pending rows with attempts remaining. It uses `FOR UPDATE SKIP LOCKED`, increments the attempt count once, and assigns a fresh database-generated UUID token and finite lease.
- `recover_expired_rinovyx_commission_suspension_outbox` checks tenant context and a bounded batch size, selects only processing rows whose database lease has expired, and uses row locks plus compare-and-set predicates so concurrent recovery attempts have one winner. Jobs with attempts remaining return to pending with database-derived exponential backoff capped at one hour; exhausted jobs move to dead_letter with a sanitized fixed error code. Recovery does not increment attempts again.

The update guard permits an expired processing row to be recovered only through the defined pending/dead-letter shape, with all lease fields cleared, a database-future retry time, and the exact recovery error code. A stale worker cannot renew or complete after expiry. The claim and recovery functions are revoked from PUBLIC and `infinyx_app`. No worker role is created, no function grant is issued, and no scheduler or runtime process is activated. The ordinary application role remains INSERT-only.

The PostgreSQL integration test seeds processing rows as controlled fixtures because the normal payment receipt deadline is 24 hours and must not be bypassed in production. It checks renewal, stale-token rejection, retry without double-counting, concurrent recovery with one total winner, retryable recovery, exhausted-attempt dead-letter, and refusal to claim a not-yet-due job. The full CI run for PR #163 at HEAD `24a52a55ce9941e8fad50df9441cff1406cbd95e` completed successfully: PostgreSQL RLS integration, dependency security audit, Ubuntu Node 22/24, Windows Node 22/24, macOS Node 22/24, and Keycloak OIDC/PostgreSQL BFF interoperability all passed. The separate RINOVYX RTL Browser E2E run also passed. This verifies the current assertions, not a production worker or a real due-job claim through a worker identity. A real due-job claim through the production worker identity and the end-to-end suspension transaction remain future work.

F-02 therefore remains OPEN / NOT IMPLEMENTED as an operational automatic-suspension capability. This section records database primitives only and grants no worker, scheduler, provider, or runtime activation permission.

## 15. Claim-path integration and privilege assertions — added, CI pending (revision 0.1.9)

The PostgreSQL integration test now also creates a disposable confirmed order and a payment-receipt fixture whose database `received_at` is 25 hours old. It derives the outbox deadline from the persisted receipt row, then calls the real claim function concurrently from two independent database connections. The test expects exactly one total claim, one incremented attempt, and a persisted processing lease/token. This supplements the earlier seeded-state tests: it exercises the positive due-job claim path without waiting 24 hours or modifying production data.

The test also asserts the application role can INSERT outbox rows but cannot SELECT/UPDATE/DELETE them and cannot EXECUTE the claim, recovery, or lease-transition functions. These assertions are pending CI for the current branch HEAD. Until that run completes, they are test intent rather than verified evidence.

No worker role or grants have been provisioned. The claim/recovery primitives remain dormant and callable only by a separately authorized database principal. F-02 remains OPEN / NOT IMPLEMENTED as an operational capability; release remains HOLD and no activation permission is implied.


## 15. Verification record — PR #163 HEAD 24a52a55 (2026-12-09)

The CI and Browser E2E workflows for the stated HEAD completed successfully. All nine CI jobs passed: PostgreSQL RLS Integration; Dependency Security Audit; Ubuntu Node 22 and 24; Windows Node 22 and 24; macOS Node 22 and 24; and Keycloak OIDC/PostgreSQL BFF Interoperability. RINOVYX RTL Browser E2E passed separately.

This verification record is limited to the workflow checks and fixtures actually executed. It does not establish a running worker, worker-role grants, live scheduler, provider activation, real 24-hour-due claim under a worker identity, or end-to-end merchant suspension. F-02 remains OPEN / NOT IMPLEMENTED operationally. Founder approval remains PENDING and runtime activation remains PROHIBITED.


## 16. Founder policy decision — receipt deadline before settlement eligibility (2026-12-09)

**FOUNDER-APPROVED PRODUCT POLICY — F-07.**

When the receipt-based Outbox evaluation becomes due (database receipt timestamp plus 24 hours) but no authoritative overdue settlement statement is yet eligible for suspension, the job MUST NOT be completed as a final no-op and MUST NOT suspend the merchant. It remains retryable/pending and is scheduled for re-evaluation at the next authoritative settlement eligibility point. The processor must re-read current settlement statements, dispute state, verified payments, posted adjustments, and active suspension state under the tenant service lock. Only the existing authoritative suspension predicate may authorize suspension.

The 24-hour receipt deadline is an evaluation trigger, not a suspension authorization timestamp. The settlement cutoff and minimum suspension duration remain separate controls. Retry scheduling must be database-derived, bounded, and lease-fenced; it must not change the original receipt timestamp or due_at. If no eligible statement exists, the processor records/retries the no-eligibility outcome rather than completing the job. Retry exhaustion must follow the approved dead-letter/alert path and must never silently discard the obligation.

This approval resolves the product-policy choice only. It does **not** approve implementation of Migration 047, any role/owner/grant/credential provisioning, worker or processor activation, scheduler activation, provider connection, merge, deployment, or release. Those remain separately gated.

## Founder policy supersession — DEC-FIN-09 (2026-12-09)

For RINOVYX V0.1, the automatic-suspension proposal in this design is NOT authorized and must not be implemented or activated. The approved policy is a 24-hour due clock followed by manual finance review only; automatic store suspension and automated growth-service restriction are prohibited. Any future access restriction requires a separate Founder decision and operational authorization, valid notice, human review, appeal and restoration safeguards. No worker role, worker process, scheduler, claim loop or suspension action may be provisioned or activated under this V0.1 decision. This addendum supersedes any contrary draft language in this document. The outbox and lease schema remain dormant historical/design infrastructure and are not permission to execute suspension.
