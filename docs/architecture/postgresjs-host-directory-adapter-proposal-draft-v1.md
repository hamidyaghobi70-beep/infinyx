# Postgres.js Host Directory Adapter — Proposal

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design proposal only. This document does not select Postgres.js as the production driver and does not authorize implementation, dependency changes, runtime wiring, CI changes, merge, release, deployment, or activation.

- Document ID: `ARC-PGJS-ADAPTER-001`
- Version: 1.4
- Status: `RESERVED-LEASE TOPOLOGY PASSED BOUNDED STAGES 7–10; SHARED-POOL PIPELINE TOPOLOGY BLOCKED; PRODUCTION ADAPTER UNIMPLEMENTED — NOT APPROVED`
- Candidate: `postgres@4.2.0`
- Related: `ARC-ACCESS-001`; `ARC-PG-CANCEL-001`; `DEC-PG-POOL-ABORT-001`; `RPT-PG-CANCEL-CANDIDATES-001`; `TST-PGJS-PIPELINE-RACE-001`

## 1. Purpose and decision boundary

Define a narrow candidate adapter shape for the existing host-principal directory boundary, using the exact Postgres.js 4.2.0 candidate already exercised in the isolated CI fixture.

The Founder-approved Option A policy requires an AbortSignal to promptly withdraw/reject a request waiting for Pool capacity. Stage 5 PIPE-RACE-003 proves that the shared Pool-query/pipeline topology is unsafe: an unrelated B query was canceled at the A/B completion boundary under both `max_pipeline:1` and `max_pipeline:4`. Stages 7–10 then tested a distinct topology: one documented reserved lease per request, with the caller signal applied both to `reserve()` and to the lease query. That bounded test-only topology passed queued acquisition cancellation, cross-lease isolation, stress, and request-lifecycle checks. This proposal is updated to describe that reserved-lease topology as a candidate for further adapter proof. It remains an unapproved design; no production adapter, dependency selection, or runtime wiring exists.

All production changes remain separately gated.

## 2. Proposed adapter boundary

Keep infrastructure details inside a Postgres.js-backed implementation of the host-directory port.

Conceptual responsibilities:

- Accept only the verified issuer/subject pair and the request AbortSignal from the Resolver boundary.
- Construct a parameterized lookup query; never interpolate identity values into SQL text.
- Acquire one dedicated lease for the lifetime of this identity request using the documented `sql.reserve().signal(signal)` path.
- Execute the single parameterized identity lookup on that lease and attach the same caller AbortSignal to the query through `.signal(signal)`.
- Await the original query's terminal outcome, then release the lease exactly once in a `finally` path; do not share the lease with another request.
- Return only the stable opaque internal principal reference required by the Resolver.
- Do not expose the driver, SQL rows, connection objects, backend PID, cancellation secrets, or raw database errors to the Resolver.
- Re-check cancellation before returning a resolved mapping; a late result must not be used after caller cancellation.

The current repository adapter/port must be inspected at the implementation-planning stage to confirm exact method names and return types. This proposal deliberately does not invent or alter a TypeScript interface.

## 3. Pool acquisition and cancellation model

### 3.1 Required policy

- An already-aborted signal must prevent query submission.
- If the query is waiting for Pool capacity, abort must promptly withdraw/reject the queued operation.
- Queued SQL must never execute after cancellation.
- No undocumented driver internals, manual mutation of internal queues, or unsafe queue manipulation may be used.
- The adapter must not hold a manually checked-out connection while waiting for an unrelated operation unless that ownership is explicitly required and separately verified.

### 3.2 Candidate mechanism

For cancellation-sensitive identity lookups, use one documented reserved lease per request:

1. `const lease = await sql.reserve().signal(signal)` — the caller signal applies while waiting for Pool capacity.
2. Execute the one identity lookup on that lease and attach the same signal to the query: `await lease.unsafe(sqlText, values).signal(signal)`.
3. Await the original query's terminal outcome before releasing the lease.
4. Release exactly once in `finally`; never hand a lease to another request while the original query/cancellation lifecycle is unsettled.
5. Do not issue concurrent cancellation-sensitive requests on the same reserved lease.

This is not a second application-level acquisition queue and uses documented driver APIs. The isolated test harness passed the acquisition and lifecycle cases in Stages 7–10. This evidence is limited to `postgres@4.2.0` and the recorded PostgreSQL 16 strict-TLS fixture; it is not a production adapter implementation.

### 3.3 Pipelining constraint

The Postgres.js cancellation documentation explains that a CancelRequest targets whatever query is active on the backend when the request arrives. A later query already pipelined behind the canceled query can therefore be affected by a timing race. The same documentation says Postgres.js avoids sending cancellation once the target query's result has arrived, and pauses further writes on that connection while cancellation is being processed; this reduces, but does not eliminate, the already-pipelined-query case.

The documentation also defines a query as waiting for a Pool connection when all connections are reserved, inside transactions, or at their `max_pipeline` in-flight limit. This distinction matters: an operation genuinely waiting in the Pool queue can be withdrawn before submission, while an operation already pipelined on a backend is a different cancellation state.

Therefore:

- Do not use shared Pool-query/pipeline execution for cancellation-sensitive identity lookups on the current evidence. PIPE-RACE-003 failed even with `max_pipeline:1`.
- Keep one reserved lease per active identity request so concurrent requests use distinct backend sessions; do not share a lease across requests.
- Preserve the exact signal on both reservation acquisition and the lease query.
- The bounded Stage 8–10 tests must remain regression tests: A cancellation must not affect B on another lease; queued reservation abort must not execute SQL later; every acquired lease must be released exactly once.
- A production adapter proof must repeat the completion-boundary tests through the actual HostPrincipalDirectory and composition path, not only the isolated harness.
- Measure the capacity effect of one reserved connection per active lookup, including Pool saturation, queue fairness, latency, and shutdown. No production Pool size or concurrency limit is selected here.
- Do not invent settings, mutate driver internals, or bypass documented APIs.

### 3.4 Supported cancellation surface — evidence and qualification

The public Postgres.js README describes per-query `.signal(AbortSignal)`: a query still waiting for a Pool connection is rejected without being sent; a running query receives a PostgreSQL CancelRequest. It also documents `queue_timeout`, `query_timeout`, and `cancel_timeout` as distinct driver controls. The v4.2.0 release notes additionally state that pending `sql.begin` and `sql.reserve` requests can be removed from the connection queue by `.cancel()` or `.signal()`, with rejection using SQLSTATE `57014` before the transaction callback runs or a connection is handed over.

The exact Stage 4 test evidence is narrower and remains important: for the pinned `postgres@4.2.0` candidate, the queued signal-bearing query rejected before the test released its reserved connection. That is a direct repository-fixture observation of the required Option A behavior for the tested query path. The upstream public documentation and v4.2.0 release notes corroborate that this is an intended supported API, rather than an undocumented queue manipulation.

Qualification: the README link below tracks the upstream default branch and is not, by itself, immutable proof of the v4.2.0 tagged documentation. The release-note entry is version-specific; the repository Stage 4 run is the pinned-package behavioral evidence. Before a prototype is authorized, archive or inspect the exact v4.2.0 README/source/type declarations and record their immutable upstream commit/tag references.

References:
- Postgres.js cancellation documentation: https://github.com/porsager/postgres#canceling-queries-in-progress
- Postgres.js v4.2.0 release notes: https://whatsnew.fyi/product/postgres-js/releases/v4.2.0
- Stage 4 CI Run #2326: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47303710753
- Stage 7–10 CI Run `47324763948`: https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47324763948

## 4. Active-query lifecycle

For one request-scoped reserved lease:

1. Call `sql.reserve().signal(signal)`; an already-aborted or subsequently aborted caller must not acquire/retain a lease.
2. Once acquired, re-check the signal before submitting SQL.
3. Submit the one parameterized lookup on the lease and attach the same signal with `.signal(signal)`.
4. On abort, let the driver's supported cancellation mechanism settle the original query; do not return a late mapping.
5. Await the original query's terminal outcome before releasing the lease.
6. Release the lease exactly once, including error and cancellation paths. Never release a connection while its query/cancellation lifecycle is unsettled.
7. Do not share the lease with another request. A concurrent request must obtain its own lease.
8. If the driver reports that cancellation could not be completed safely and destroys the connection, allow the driver to discard it; do not return it to service.

The driver's documented `cancel_timeout` behavior is a driver-level bound for an unanswered cancellation, not the INFINYX Resolver timeout budget. It must not be copied into service timeout policy or represented as Founder-approved latency configuration.

## 5. Error and HTTP outcome boundary

The adapter should preserve the existing approved Resolver mapping without leaking driver-specific details:

| Condition | Adapter/Resolver treatment | Public HTTP result |
| --- | --- | --- |
| Caller signal aborted | Stop work; no mapping returned; propagate caller-cancellation semantics | Do not reinterpret as identity denial |
| Query returns a mapping and caller is not aborted | Return opaque internal principal reference | Continue route |
| No mapping exists | Explicit unmapped result | 403 |
| Database unavailable, TLS failure, connection loss, cancellation infrastructure failure without caller abort | Operational dependency failure; redact internal details | 503 |
| SQLSTATE `57014` without caller abort | Query/operational failure, not caller cancellation | 503 |
| SQLSTATE `57014` with caller abort | Caller cancellation, not unmapped identity | No authorization result |

The approved 401/403/503 mapping is unchanged. The adapter must never convert a transport or database error into an unmapped identity.

## 6. Transaction and connection ownership

The identity lookup should be a single parameterized query and should not open an explicit transaction unless the actual schema/query contract requires one.

If a future operation does use an explicit transaction:

- cancellation of a statement must be followed by awaiting the original statement's settlement;
- the transaction must be rolled back before its connection can be used for unrelated work;
- rollback must not race the still-pending statement;
- any uncertain/broken connection must be discarded through a supported driver path;
- tests must prove exactly-once cleanup and subsequent borrower health.

A request-scoped reservation is proposed here only as an explicit cancellation-isolation boundary, not to expose connection internals. Hold it only for the single identity lookup and its cancellation settlement; release exactly once. Do not hold it across unrelated application work, external calls, or user interaction.

## 7. TLS and configuration requirements

The candidate must use certificate and hostname verification, with a fail-closed configuration. The exact candidate research identifies `verify-full` as an appropriate verified mode; modes such as `require`, `prefer`, or `allow` are not substitutes for server identity verification.

Before implementation, prove for the exact candidate and repository configuration:

- trusted CA plus matching DNS SAN succeeds;
- untrusted CA fails;
- wrong DNS SAN fails;
- matching IP SAN succeeds where IP addressing is supported;
- wrong IP SAN fails;
- plaintext fallback is rejected;
- cancellation-triggered CancelRequest connections obey the same TLS verification policy.

No credentials, connection strings, or certificate private material may appear in logs or CI artifacts.

## 8. Required proof-of-concept verification

The following are gates for a separately authorized prototype, not claims that they have all passed:

| ID | Scenario | Required assertion |
| --- | --- | --- |
| PGJS-ADP-001 | Signal already aborted | No SQL reaches PostgreSQL |
| PGJS-ADP-002 | Pool saturated; query queued; caller aborts | Query promise rejects promptly before capacity is released; queued SQL never executes |
| PGJS-ADP-003 | Active long-running query aborted | PostgreSQL observes cancellation; original query settles |
| PGJS-ADP-004 | Completion immediately before/after abort | No unrelated query is canceled; no unhandled rejection or double cleanup |
| PGJS-ADP-005 | Concurrent callers | Cancellation of one lookup cannot affect another |
| PGJS-ADP-006 | Cancellation and pipelining | No already-pipelined unrelated lookup is affected; exact scheduling configuration is captured |
| PGJS-ADP-007 | SQLSTATE 57014 without caller abort | Classified as operational failure |
| PGJS-ADP-008 | Caller abort plus SQLSTATE 57014 | No mapping returned; caller cancellation preserved |
| PGJS-ADP-009 | Cancellation unanswered / connection destroyed | Broken connection is not reused; next borrower is healthy |
| PGJS-ADP-010 | Explicit transaction, if used | Original query settles, rollback completes, then reuse is allowed |
| PGJS-ADP-011 | Strict TLS matrix | CA, DNS/IP SAN, and plaintext-rejection checks all pass |
| PGJS-ADP-012 | Error/log inspection | No token, identity value, SQL parameter, connection string, or cancellation secret is logged |
| PGJS-ADP-013 | Supported CI matrix | Exact pinned package graph passes required OS and PostgreSQL CI jobs |

Every result must be tied to the exact source SHA, package lock/graph, CI Run ID, and retained evidence artifact.

### 8.2 Reserved-lease topology — bounded test evidence

CI Run [#2410 — 47324763948](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47324763948), exact test head `2fd54749719e84f435526abcbc54f9f46ecc0b56`, exercised the documented Postgres.js 4.2.0 reserved-lease path under strict CA-verified TLS:

- **Stage 7** (artifact `15836537097`): `reserve().signal(signal)` rejected a queued reservation while the only Pool connection remained leased; a pre-aborted signal acquired no lease; 20 abort/release/reacquire cycles passed.
- **Stage 8** (artifact `15836958204`): two leases used distinct backend sessions; aborting A produced SQLSTATE `57014` only on A, B fulfilled on its separate lease, both leases remained healthy, and Pool capacity recovered.
- **Stage 9** (artifact `15837288095`): 50/50 concurrent A-cancel/B-complete trials passed; a saturated Pool waiter aborted promptly; 25 release/abort races settled without leaked leases (12 abort wins, 13 acquire wins).
- **Stage 10** (artifact `15836532285`; test Blob `e295f80b3070ff0d6fcce74abc509233d49b5e56`): four queued reservations canceled while capacity remained held; four simultaneous request handlers used four distinct backend sessions; active cancellation affected only two signaled requests while ten others completed; 12 leases were acquired and released exactly once; zero requests remained active; Pool recovered.

The PostgreSQL Identity Integration job in this run still failed because the separate Stage 5 shared-pipeline test reproduced PIPE-RACE-003 (P1 B canceled in 5/18 and P4 B canceled in 6/18, SQLSTATE `57014`). Stages 7–10 themselves exited 0; the other four required CI jobs passed. This is not a green full CI run.

**Interpretation:** the reserved-lease topology is a bounded, evidence-backed mitigation candidate for the shared-pipeline hazard. It does not erase the Stage 5 failure and does not prove the actual INFINYX production adapter, HTTP composition, pool sizing, or runtime lifecycle.

## 8.1 Stage 5 completion-boundary finding — candidate blocked

Stage 5 CI Run [#2385 — 47311059984](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984), exact test head `d7ad03daeab940d96c0a780ce51b2c98ca81783b`, artifact ID `15828657033`, recorded:

- PIPE-RACE-002 passed in 8/8 trials: A's result was observed before abort and already-dispatched B remained fulfilled.
- PIPE-RACE-003 failed under P1 (`max_pipeline:1`): B was canceled with SQLSTATE `57014` in 4/18 completion-boundary trials.
- PIPE-RACE-003 failed under Pn (`max_pipeline:4`): B was canceled with SQLSTATE `57014` in 5/18 completion-boundary trials.
- The cancellation error was PostgreSQL's `57014` “canceling statement due to user request”.
- The PostgreSQL CI job failed on this finding; the other four required CI jobs passed. Stage 1–4 checks in the PostgreSQL job passed.

This evidence shows that `max_pipeline:1` alone does not guarantee that a CancelRequest for query A cannot cancel the next query B on the same backend. The candidate must not advance to production adapter implementation on this proposal. A future mitigation must be supported by exact-version API/source evidence and a repeated test that closes the boundary race without private driver internals, unsafe Pool manipulation, or an unapproved production setting.

## 9. Remaining blockers and open questions

1. Founder has not selected Postgres.js or authorized adding it as a runtime dependency.
2. The exact transitive dependency graph must be pinned and reviewed in the context of a separately authorized prototype.
3. **Shared Pool-query topology BLOCKED:** Stage 5 PIPE-RACE-003 failed under both P1 and P4. Do not use shared Pool-query/pipeline execution for cancellation-sensitive identity requests. Stages 7–10 passed for a separate per-request reserved-lease topology, which is now the proposed candidate path; actual adapter and HTTP-composition verification remain outstanding and no production implementation is authorized.
4. The repository's current host-directory port and composition root must be inspected before proposing any interface adaptation.
5. The dedicated pipeline-race matrix remains applicable to the shared Pool-query path: PIPE-RACE-003 failed for both P1 and P4. The reserved-lease tests are separate and do not change that result.
6. Resolver numeric timeout remains TBD. No timeout value may be guessed or copied from driver defaults.
7. Independent audit and Founder approval remain required before any protected-route activation.

## 10. Governance

This document is a design-only reserved-lease candidate and remains NOT APPROVED. The shared Pool-query/pipeline topology is blocked by Stage 5; the per-request reserved-lease topology passed bounded Stages 7–10 but has not been implemented through the production adapter or actual HTTP composition. It does not select Postgres.js, approve a runtime dependency, authorize production code changes, change timeout policy, or approve production readiness. The prior test-only CI authorization does not extend to production implementation or mitigation work. It does not authorize merge, release, tagging, publication, deployment, or runtime activation. PR #17 remains untouched and unrelated to this work.
