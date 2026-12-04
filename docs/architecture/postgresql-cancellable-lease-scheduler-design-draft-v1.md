# PostgreSQL Cancellable Lease Scheduler — Design Proposal

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design and test plan only. No production code, application dependency, lockfile, driver selection, runtime wiring, Pool configuration, merge, release, deployment, or activation is authorized by this document.

- Document ID: ARC-PG-LEASE-SCHEDULER-001
- Version: 1.7
- Status: STAGES 12–13 TEST-ONLY PRIVATE ADAPTER PROTOTYPE PASSED; SERVER WIRING AND PRODUCTION READINESS NOT VERIFIED; PRODUCTION NOT APPROVED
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

## 7. Prototype test matrix and Stage 12 execution evidence

Stage 12 was executed as a test-only CI prototype on exact Postgres.js 4.2.0 using an ephemeral candidate installation. No root dependency, lockfile, production source, runtime wiring, driver selection, or production Pool configuration was changed.

- CI run: [47354480172](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47354480172)
- Tested head SHA: `c289c8aca60b6edf8723b4bfd6d173390602f1e3`
- Stage 12 artifact ID: `15850964557` (`postgres-cancellation-stage12-private-adapter-scheduler`)
- Artifact result: `RESULT: Stage 12 private Pool adapter and shared FIFO scheduler prototype passed`.
- Verified in the artifact: no raw Pool/reserve/lease handle escaped; real CoreEngine diagnostics and HostPrincipalDirectory identity calls used one bounded FIFO queue; a waiting request was removed before lease acquisition or SQL execution; overflow was bounded; all 12 acquired leases were released exactly once and reported strict TLS; failed composition closed the private Pool and repeated close was safe; successful close was idempotent and rejected later work.
- The Stage 12 test itself exited 0. The PostgreSQL CI job and overall run remained failed because the separate Stage 5 Postgres.js shared-Pool PIPE-RACE-003 test reproduced cross-query cancellation. The later Run #2460 (47357781725), on exact test SHA `d0fd0299e5f74e757ef2e9c8f47641dba2567454`, reproduced B cancellation in 2/18 P1 and 2/18 P4 completion-boundary trials (SQLSTATE `57014`); Stages 6–13 reported exit 0 in that run.

This is bounded fixture evidence for the prototype, not proof of production readiness, not a driver selection, and not approval to wire the adapter into the server. Stage 12's `cancelled: 0` coverage gap was closed by Stage 13's direct active-SQL cancellation through the exact private adapter wrapper, documented in Section 12 below.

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

This document records a design direction and bounded test-only prototype evidence for review only. It does not:
- select Postgres.js or any other driver;
- approve a production scheduler or adapter;
- authorize source-code changes, application dependencies, lockfiles, CI changes, or runtime wiring;
- approve Pool sizing, queue limits, or timeout values;
- establish production readiness;
- authorize merge, release, tag, publication, deployment, or Protected Route activation.

Stage 13 has completed the direct active-query cancellation, independent-lease, completion/abort-race, and active-close checks through this exact private adapter. The next eligible task is a read-only root-cause/design review of the still-failing Stage 5 ordinary shared-Pool PIPE-RACE-003 behavior. Any new test-only experiment requires a separately defined and explicit authorization; production implementation, dependency changes, runtime wiring, driver selection, and activation each require separate explicit authorization.


## 10. Repository composition-root inspection — exact branch evidence

Read-only inspection was completed against branch head `f639477266fb2d6f5dd364e075806b7103df3d56` before this document update.

| File | Blob SHA | Verified finding |
|---|---|---|
| `src/server.ts` | `cc6ab6ef0523b095acc215c749c06910106db3f7` | Active entry point constructs bare `new CoreEngine()`; it does not call PostgreSQL activation/composition or install the host identity resolver. |
| `src/api/postgres-server-composition.ts` | `87dff5e49f437ee7e0b126d19341399d15c0f805` | Factory accepts an externally created pool and passes the same object to both `PostgresHostPrincipalDirectory` and `PostgresDiagnosticsAuthorizer`; it does not own Pool creation or prevent external references/bypass access. |
| `src/api/postgres-activation.ts` | `c5b47baaef35875d9559286c83f7373cdff26ea9` | Default-off helper accepts an arbitrary injected pool factory; no driver is bound and no adapter-owned scheduler exists. |
| `src/api/postgres-identity-authorization.ts` | `d1d493bfd5fd54a762d191829a140952733cd7b3` | Identity directory forwards the request signal to the query port; diagnostics authorizer uses the same query port without a signal. |
| `src/api/app.ts` | `ec67c5b57b36862963905b6e3e1eb10b77fb7411` | Host resolver is installed only through the mutable `configureApiHostIdentityResolver` hook; the inspected server entry point does not call it. HTTP disconnect signal is passed to the configured resolver. |
| `src/core/server-runtime.ts` | `d224ca571889fab4d09bc091f66d0a08f41fbb60` | Existing `afterCoreStop` host-resource hook closes resources only after CoreEngine.stop() succeeds; independent host-resource close timeout exists. This is a useful lifecycle seam, not proof that PostgreSQL is wired into it. |
| `test/api/postgres-server-composition.test.ts` | `07d47ecd6950c5ad707cb4bfba4d11ec71b8e6e2` | Tests one injected pool used by identity and diagnostics; does not prove exclusive ownership or block direct Pool access. |
| `test/api/postgres-activation.test.ts` | `f281d6c5b0260220708f54e3730250c6410ea9a2` | Verifies default-off behavior and URL validation; does not test the actual server entry point or resolver installation. |
| `package.json` | `283a6143ed5c162d8376aeec605e473f2c1cb3a9` | No PostgreSQL driver is declared as an application runtime dependency. |

### Finding

**Exclusive Pool ownership is not currently established.** The current composition API receives a caller-owned Pool object, and the same reference is exposed to two consumers. The caller can retain that reference and use it outside any future scheduler. The active server does not yet invoke this composition path, so there is no production Pool instance whose ownership can be inspected or proven.

The existing `afterCoreStop` hook is a suitable lifecycle integration point in principle: after HTTP drain and successful CoreEngine.stop(), it can close host resources. But the active `src/server.ts` currently does not supply that hook or a PostgreSQL composition. The future adapter must own Pool construction privately, expose only narrow query/close capabilities, install the host resolver only under explicit default-off activation, and pass its close operation to `afterCoreStop`. No direct Pool handle should escape the adapter factory.

Diagnostics is a second consumer of the same injected Pool today. A scheduler implementation must account for its queries too; otherwise diagnostics can bypass admission limits and consume connections behind the scheduler. Whether diagnostics shares the same queue or uses a separately bounded lane remains unresolved and must be decided before prototype implementation.

### Updated prototype blockers

1. Define an adapter factory that creates and privately retains the Pool; do not accept a pre-created externally retained Pool as the public adapter boundary.
2. Expose a narrow query interface and an idempotent close operation, not the raw Pool or reserved connection object.
3. Ensure both identity and diagnostics operations are accounted for by the same ownership/capacity policy, or define and test a separate bounded diagnostics lane.
4. Integrate the composition only through the explicit default-off activation helper; install the resolver via `configureApiHostIdentityResolver` only when activation succeeds.
5. Connect adapter close to `ServerRuntimeOptions.afterCoreStop`; preserve the existing rule that host resources are not closed if CoreEngine.stop() fails.
6. Add server-entry integration tests proving default-off means no Pool creation/resolver installation, enabled mode uses one privately owned adapter, shutdown closes it after CoreEngine.stop(), and no raw Pool escape exists.
7. Do not select a driver, define queue/pool capacities, set a timeout, or change runtime wiring until separately authorized.

**Conclusion:** the scheduler concept remains technically plausible, but its strongest invariant—exclusive Pool ownership—is not satisfied by the current repository composition surface. Stages 12–13 provide a test-only private-adapter prototype, not server integration. The remaining work is design/review of production ownership and activation boundaries, not an assumption that the prototype is production-ready.


## 11. Diagnostics scheduling choices

The inspected composition constructs both `PostgresHostPrincipalDirectory` and `PostgresDiagnosticsAuthorizer` over the same injected query object. Diagnostics authorization currently has no caller AbortSignal parameter and catches database errors as a denied grant. It must not be allowed to acquire a connection outside the adapter's accounting boundary.

Three designs are viable in principle:

| Option | Description | Advantages | Costs / risks |
|---|---|---|---|
| A — One shared FIFO scheduler | Identity and diagnostics operations enter one bounded admission queue; each admitted operation receives its own reserved lease. | Simplest exclusive-ownership invariant; one capacity ledger; no hidden Pool bypass; least implementation surface. | A burst of diagnostics reads can delay identity lookups; FIFO head-of-line behavior needs explicit acceptance limits. |
| B — One scheduler with bounded lanes | Identity and diagnostics have separate logical queues and explicit quotas/priority, but share one private Pool and one global permit ledger. | Can reserve admission capacity for identity while still bounding total Pool use. | More state and fairness rules; priority starvation and quota borrowing must be specified and stress-tested. |
| C — Separate private Pools | Adapter owns two independent Pools, one per workload. | Strong workload isolation and independent queueing. | More connections and operational configuration; two TLS/pool lifecycles; total connection budget must be approved; doubles health/shutdown paths. |

### Design recommendation for a first prototype (not a decision)

Use **Option A — one shared FIFO scheduler** as the smallest prototype surface, unless a documented product requirement demands diagnostics priority. It gives the clearest initial proof that every database operation is accounted for and that no workload can bypass the lease owner. Do not infer queue capacity, active permits, timeout, or production Pool size from this recommendation.

The prototype must include a contention test where diagnostics requests arrive ahead of and behind identity requests. If measured or required latency/fairness makes FIFO unacceptable, stop and present Option B as a separate design decision; do not silently add priority behavior. Option C should be considered only if a separate connection budget and operational ownership are explicitly approved.

### Port boundary implications

- Keep `PostgresQueryable.query(text, values?, signal?)` as the narrow operation contract for consumers.
- Do not expose `reserve()`, a raw driver Pool, a raw reserved connection, or driver-specific result/error types to Identity or CoreEngine.
- The private adapter owns admission, reserve, query, settlement, release/discard, and close.
- Diagnostics retains its existing two-argument query call; the adapter treats an omitted signal as an operation without caller cancellation, but it still passes through the same scheduler and receives an internal lifecycle signal for shutdown only if that shutdown policy is separately defined.
- Identity's caller AbortSignal remains exact and is honored while WAITING, RESERVING, and RUNNING.
- Diagnostics currently converts operational query failures into an absent grant. This behavior is unchanged by the scheduler proposal; changing its authorization/error semantics is out of scope and would require separate review.
- The adapter factory must return only the narrow query port and an idempotent `close()`. Composition may retain these capabilities, but the raw Pool and lease handles remain unreachable to callers.

### Prototype acceptance additions

| ID | Scenario | Required assertion |
|---|---|---|
| SCH-017 | Diagnostics uses shared scheduler | Diagnostics query consumes a permit and cannot bypass queue accounting |
| SCH-018 | Identity/diagnostics contention | FIFO order is deterministic; neither workload causes unbounded starvation |
| SCH-019 | Diagnostics has no caller signal | Query remains bounded by scheduler/Pool lifecycle and is settled before close |
| SCH-020 | Adapter factory encapsulation | Public return value exposes no Pool, reserve method, or raw lease |
| SCH-021 | Close idempotency | Repeated close calls share one close operation; no double Pool close |
| SCH-022 | Shutdown after CoreEngine.stop | Server runtime closes adapter exactly once after successful CoreEngine.stop |
| SCH-023 | CoreEngine.stop failure | Adapter is not closed while admitted handlers may still use it |
| SCH-024 | Default-off server integration | Disabled activation creates no Pool and installs no host resolver |

These additions remain design-only. Option A is a prototype recommendation, not Founder approval or production policy.


## 12. Stage 13 — active-query cancellation through the exact private adapter

Stage 13 extended the test-only private adapter fixture to exercise active SQL cancellation through the exact wrapper created in Stage 12. No production source, application dependency, root lockfile, runtime wiring, driver selection, Pool settings, merge, release, deployment, or activation was changed.

- CI run: [47357781725](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47357781725) (Run #2460)
- Tested head SHA: `d0fd0299e5f74e757ef2e9c8f47641dba2567454`
- Stage 13 artifact ID: `15852948236` (`postgres-cancellation-stage13-private-adapter-active`)
- Artifact SHA-256: `571c4b9dd9c1c9077443fe9dcdf09c8e20eb4aefb00974b5b8fc45ed9f6fcea2`
- Artifact result: `RESULT: Stage 13 private adapter active cancellation checks passed`.

Verified artifact assertions:

1. Active query A was canceled through the private adapter; independent query B fulfilled on a distinct backend PID. Both leases settled, both TLS sessions were verified, and capacity recovered.
2. Twenty-five completion/abort boundary races settled exactly once: 12 fulfilled and 13 canceled; 24 leases acquired and 24 released.
3. Closing the adapter during active work drained the operation, released its lease exactly once, closed the Pool, and rejected later work.

The isolation counters report acquired=2, released=2, tlsVerified=2, waiting=0, active=0. The close counters report acquired=1, released=1, active=0.

**CI qualification:** Run #2460 completed with overall conclusion `failure`. Windows, macOS, Ubuntu, and Dependency Security Audit jobs succeeded; PostgreSQL Identity Integration failed in its combined Stage 1/2 fixture step. The Stage 13 artifact nevertheless exists for this exact head SHA and records all Stage 13 assertions as passing. This does not clear the separate known Stage 5 Postgres.js shared-Pool PIPE-RACE-003 failure, which remains a blocking candidate gate. Do not describe the overall CI run as green.

Stage 13 closes the specific Stage 12 coverage gap for active SQL cancellation through the private adapter wrapper. The later Run #2460 log confirms the PostgreSQL job failed because Stage 5 PIPE-RACE-003 reproduced on the ordinary shared-Pool path: B was canceled in 2/18 P1 and 2/18 P4 boundary trials, both with SQLSTATE `57014`; the Stage 12/13 harness itself exited 0. This does not establish server-entry wiring, production exclusive Pool ownership, a selected driver, production readiness, or authorization to implement or activate the adapter. The proposal remains **ARCHITECTURE DRAFT — NOT APPROVED**.
