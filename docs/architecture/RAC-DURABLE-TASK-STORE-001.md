# RAC Durable Task Store — Stage 2

**Status:** Implemented as a tenant-scoped persistence increment; not runtime-enabled.  
**Schema migration:** 095  
**Implementation:** `src/rac/postgres-task-repository.ts`  
**State machine:** `src/rac/task-state.ts`

## Scope

This increment adds durable task metadata and an atomic claim boundary using the PostgreSQL infrastructure already present in RINOVYX. It deliberately does not add another database, queue vendor, hosted worker, model API, or service.

The repository accepts only an existing `TenantTransaction` and a trusted `AuthenticatedPrincipal`. Tenant identity is derived from the transaction's verified context; it is never accepted from a task payload or used as authorization merely because the caller supplied a tenant ID.

## Persisted task data

The task row contains:
- task UUID, tenant ID, bounded task type, opaque domain-record reference, and idempotency key;
- state, optimistic version, attempt budget, and availability time;
- worker ID, database-generated lease token and lease expiry while claimed;
- sanitized error code and timestamps.

The queue does not persist model prompts, free-form model output, secrets, credentials, buyer contact information, or arbitrary JSON payloads. Task handlers must resolve the opaque reference through existing tenant-scoped domain services.

## Concurrency and fencing

The claim function:
- requires an established `app.tenant_id` transaction context;
- bounds batch size to 1–25 and lease duration to 15–900 seconds;
- uses `FOR UPDATE SKIP LOCKED` to avoid two workers claiming the same row;
- issues a database-generated UUID lease token;
- increments the task version but does not increment the execution attempt until the worker starts.

The update trigger enforces immutable identity, monotonic version increments, allowed transitions, attempt-count rules, and immutable lease identity while a lease is active. The table uses forced row-level security and a tenant-only policy.

## Failure semantics

- A queued/retry-wait task can be claimed only when available and below its attempt budget.
- A worker must present the current lease token for state transitions.
- A task whose lease expires before execution may return to the queue.
- A task whose lease expires while running moves to `reconciliation_required`; it is not blindly retried because an external side effect may already have occurred.
- `reconciliation_required` is terminal in this increment. A separate deterministic reconciliation protocol must be designed and tested before any such task can resume.

## Current limitations

This is not yet a running autonomous worker. In particular, it does not yet provide:
- a trusted background worker identity and tenant-safe scheduling across tenants;
- lease renewal or a periodic expired-lease recovery process;
- task transition audit events and integrity/retention policy;
- CoreModule lifecycle integration, shutdown/drain wiring, or restart recovery orchestration;
- live PostgreSQL integration evidence.

The tenant-scoped repository methods can be invoked only inside the existing authenticated tenant transaction boundary. Cross-tenant platform processing is intentionally absent until a narrowly scoped internal worker identity and authorization design exist.

## Next implementation stage

1. Define a trusted internal worker identity without fabricating a user membership or accepting tenant IDs from untrusted input.
2. Add lease renewal and bounded recovery/reconciliation scheduling.
3. Add append-only, redacted task event records separate from the task table.
4. Register the RAC worker as a CoreModule and bind startup, cancellation, and shutdown to the existing Core lifecycle.
5. Add live PostgreSQL integration tests for RLS isolation, concurrent claims, lease fencing, idempotency, crash/restart behavior, and ambiguous side effects.

No production migration, runtime activation, merge, or deployment is performed by this increment.
