# PostgreSQL Cancellable Lease Scheduler — Design Proposal

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design and test plan only. No production code, application dependency, lockfile, driver selection, runtime wiring, Pool configuration, merge, release, deployment, or activation is authorized by this document.

- Document ID: ARC-PG-LEASE-SCHEDULER-001
- Version: 1.0
- Status: DESIGN PROPOSAL — REPOSITORY INTEGRATION AND PROTOTYPE NOT AUTHORIZED
- Candidate evidence: postgres@4.2.0 isolated CI fixture only; not selected
- Related: ARC-PG-QUERY-SIGNAL-001; ARC-PGJS-ADAPTER-001; TST-PGJS-PIPELINE-RACE-001; DEC-PG-POOL-ABORT-001

## 1. Problem statement

The Founder-approved Pool-acquisition policy (Option A) requires a waiting request to be promptly withdrawn when its caller aborts, and requires that canceled SQL never execute later.

The isolated evidence has two important, non-interchangeable results:

- Postgres.js 4.2.0 reserve().signal(signal) passed the Stage 7 queued-reservation, pre-aborted-signal, and 20 release/abort-race checks.
- Stage 8 and Stage 9 showed that two independently reserved leases can run concurrently: canceling query A did not cancel query B. Stage 9 passed 50/50 A-cancel/B-complete trials, Pool saturation cancellation, and 25/25 release/abort races without leaked capacity.
- The ordinary shared-Pool query path still fails Stage 5 PIPE-RACE-003: at the completion boundary, cancellation of A also canceled B in 5/18 P1 trials and 4/18 P4 trials in the latest inspected rerun (CI Run 47323943228, Stage 5 artifact 15837181754). The latest Stage 9 evidence is artifact 15836596307.

This proposal explores an adapter-owned scheduling boundary plus one reserved lease per active request. It does not claim the design is implemented or proven in production.

## 2. Proposed ownership boundary

A single adapter instance must be the exclusive owner of the candidate driver's Pool and every path that can acquire or use a connection.

Required invariant:

> No query, transaction, reservation, health check, shutdown hook, or auxiliary component may bypass the adapter's admission scheduler and acquire a Pool connection directly.

If repository composition cannot enforce this invariant, stop: the scheduler cannot guarantee its capacity accounting or isolation.

The current repository has an injected PostgresApplicationPool consumed by both PostgresHostPrincipalDirectory and PostgresDiagnosticsAuthorizer. The identity query is the signal-bearing path; diagnostics currently uses the same port without a request signal. A future adapter must preserve the existing two-argument diagnostics call while ensuring it also uses the adapter-owned lifecycle. This document does not decide whether diagnostics shares the same scheduler, uses a separately bounded lane, or requires a different Pool; that is an explicit design question for a prototype review.

## 3. Conceptual lifecycle

The adapter maintains a bounded FIFO admission queue and a fixed number of active lease permits. A permit is an adapter-owned accounting token, not a PostgreSQL connection or backend identifier.

1. **WAITING** — request is in the adapter FIFO and has no Pool operation in flight.
2. **CANCELLED** — caller aborts while waiting; remove the exact waiter, reject promptly, and never call the driver's reserve API for it.
3. **PERMIT-ASSIGNED** — scheduler atomically assigns one free permit to the waiter. The abort listener and permit assignment must share one serialized state transition so neither can win twice.
4. **RESERVING** — adapter calls the driver's documented reservation API with the same caller AbortSignal. This second signal boundary protects the driver-level acquisition window and pre-aborted races.
5. **LEASED** — one dedicated reserved lease belongs exclusively to this request. No other request may issue SQL through that lease.
6. **RUNNING** — the request's SQL is executed only on its lease, with the caller signal attached to the query.
7. **SETTLING** — abort or normal completion has occurred; await the original query promise and the driver's cancellation/connection lifecycle. Do not return the lease or permit early.
8. **RELEASED** — if the driver confirms the lease remains healthy, release it exactly once. If connection health is uncertain or the driver destroys it, do not reuse it.
9. **PERMIT-RETURNED** — return the scheduler permit exactly once and wake the next eligible waiter.
10. **CLOSED** — shutdown rejects new/waiting work, aborts or drains active work according to a separately approved shutdown policy, and closes the Pool only after owned leases settle.

The exact ordering of cancellation, reservation resolution, lease release, and permit return is a prototype acceptance question. State transitions must be idempotent and observable in tests without exposing secrets or raw identity values.

## 4. Cancellation and race rules

- An already-aborted signal must reject before admission and before any Pool reservation is attempted.
- A WAITING request canceled before permit assignment is removed from the FIFO immediately; it must never reserve a connection or execute SQL.
- If permit assignment wins the race, the request transitions once to RESERVING and the same signal is passed to the documented driver reservation API. If abort wins first, no reservation call is made.
- Abort during RESERVING must settle the reservation promptly. A late lease resolution after cancellation must be released or discarded safely and must never execute the request's SQL.
- Abort during RUNNING targets only the query on that request's exclusive lease. The adapter awaits the original query's terminal outcome before releasing the lease.
- The permit is not returned merely because AbortSignal fired or a cancellation request was sent.
- A query that completes before abort remains completed; a later abort must not retroactively fail it or affect another lease.
- Release, abort, query completion, connection failure, and shutdown races must not double-release a lease, double-return a permit, or strand queue waiters.
- A lease with uncertain protocol state is discarded, never returned as healthy.
- Do not use caller-supplied backend PID values, pg_cancel_backend, pg_terminate_backend, undocumented driver internals, or direct mutation of a driver's internal queue.

## 5. Capacity and queue semantics

The scheduler's active-permit limit must be no greater than the exclusively owned driver's usable Pool capacity. Every acquisition path must pass through the scheduler. No unaccounted reservation may consume capacity.

The design must define and test:
- maximum active permits;
- maximum waiting queue length and deterministic overflow behavior;
- FIFO fairness (or a documented alternative);
- whether diagnostics queries share the same admission queue;
- behavior when Pool connection creation is slow or fails;
- behavior when a lease is lost while work is active;
- shutdown behavior with waiting and active requests.

The scheduler does not cancel an in-progress TCP/TLS connection creation unless the driver's supported API explicitly provides that guarantee. That behavior remains a separate unresolved boundary; do not describe waiter cancellation as proof of connection-establishment cancellation.

## 6. Security and observability

- Continue to pass only verified issuer and subject to the parameterized host lookup.
- Do not pass raw access tokens, Authorization headers, or unverified claims into the adapter.
- Never interpolate identity values into SQL.
- Do not log issuer/subject, raw SQL parameters, credentials, connection strings, or cancellation secrets.
- Correlation IDs may be used for bounded diagnostics, but must be validated and must not become authorization inputs.
- Public error mapping remains governed by the approved Resolver policy; driver-specific errors must not leak through the API.
- Queue metrics may include wait duration, queue depth, state counts, and opaque operation IDs, subject to approved retention and privacy policy.

## 7. Required prototype test matrix (not yet executed)

| ID | Scenario | Required assertion |
|---|---|---|
| SCH-001 | Pre-aborted request | Rejects promptly; no permit, reserve call, or SQL |
| SCH-002 | Abort while WAITING | Waiter removed promptly; no later reserve or SQL after capacity opens |
| SCH-003 | FIFO admission | Surviving waiters receive permits in documented order |
| SCH-004 | Abort vs permit assignment | Exactly one transition wins; no double permit or stranded waiter |
| SCH-005 | Abort while RESERVING | Driver reservation settles promptly; late lease cannot run SQL and is safely released/discarded |
| SCH-006 | Abort active query A while B uses another lease | A receives cancellation; B fulfills; backend sessions are distinct |
| SCH-007 | Completion immediately before abort | Completed query remains fulfilled; no cross-request cancellation |
| SCH-008 | Release/abort stress | At least 100 bounded races; no leaked/double-released leases or permits |
| SCH-009 | Saturated queue | Canceled queued SQL never executes after capacity is released |
| SCH-010 | Queue overflow | Deterministic bounded rejection; no hidden unbounded memory growth |
| SCH-011 | Connection creation failure | Permit is returned exactly once; next waiter progresses |
| SCH-012 | Active connection loss | Original operation rejects; failed lease is discarded; pool recovers |
| SCH-013 | Shutdown with waiters and active leases | No new work; waiters settle; active lifecycle drains or aborts per approved policy |
| SCH-014 | Diagnostics coexistence | Existing two-argument call remains compatible and cannot bypass ownership/capacity accounting |
| SCH-015 | TLS | All primary and cancellation-related connections retain strict CA and hostname verification |
| SCH-016 | Redaction | No credentials, raw identity values, tokens, or cancellation secrets in logs/artifacts |

A passing bounded fixture is necessary but not sufficient. A later independent audit must inspect exact adapter source, driver API/version, TLS behavior, pool ownership, failure cleanup, and the repository composition root.

## 8. Blocking questions before any prototype

1. Can the repository composition root guarantee exclusive ownership of the Pool and prevent every bypass path?
2. Should diagnostics share the scheduler, use a separately bounded lane, or use another adapter instance?
3. What are the approved maximum active operations and queue bound? No values are inferred here.
4. What is the approved shutdown policy for active identity lookups?
5. Does the exact pinned driver's reservation API provide the required cancellation semantics for every RESERVING race, not just the tested steady-state queue case?
6. How are slow connection creation and connection-establishment cancellation handled without leaking permits?
7. What timeout budget applies to Resolver work? It remains TBD and must not be guessed.

## 9. Decision boundary

This document records a design direction for review only. It does not:
- select Postgres.js or any other driver;
- approve a production scheduler or adapter;
- authorize source-code changes, application dependencies, lockfiles, CI changes, or runtime wiring;
- approve Pool sizing, queue limits, or timeout values;
- establish production readiness;
- authorize merge, release, tag, publication, deployment, or Protected Route activation.

Next eligible step, if separately authorized: a docs/design review against the actual composition root and a test-only scheduler prototype plan. Any executable prototype scope must be approved separately before code or CI changes.
