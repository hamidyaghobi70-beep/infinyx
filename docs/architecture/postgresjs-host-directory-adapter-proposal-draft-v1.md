# Postgres.js Host Directory Adapter — Proposal

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design proposal only. This document does not select Postgres.js as the production driver and does not authorize implementation, dependency changes, runtime wiring, CI changes, merge, release, deployment, or activation.

- Document ID: `ARC-PGJS-ADAPTER-001`
- Version: 1.0
- Status: `PROPOSAL — TECHNICAL VALIDATION REQUIRED`
- Candidate: `postgres@4.2.0`
- Related: `ARC-ACCESS-001`; `ARC-PG-CANCEL-001`; `DEC-PG-POOL-ABORT-001`; `RPT-PG-CANCEL-CANDIDATES-001`

## 1. Purpose and decision boundary

Define a narrow candidate adapter shape for the existing host-principal directory boundary, using the exact Postgres.js 4.2.0 candidate already exercised in the isolated CI fixture.

The Founder-approved Option A policy requires an AbortSignal to promptly withdraw/reject a request waiting for a Pool connection. The Stage 4 test for Postgres.js 4.2.0 held a reserved connection, queued a signal-bearing query, aborted it, and observed rejection with SQLSTATE `57014` before releasing the reserved connection. This is positive evidence for that exact queue case and version. It is not a general production guarantee or driver selection.

All production changes remain separately gated.

## 2. Proposed adapter boundary

Keep infrastructure details inside a Postgres.js-backed implementation of the host-directory port.

Conceptual responsibilities:

- Accept only the verified issuer/subject pair and the request AbortSignal from the Resolver boundary.
- Construct a parameterized lookup query; never interpolate identity values into SQL text.
- Submit the operation through the driver's Pool-aware query API with the caller's AbortSignal attached to that query.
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

Prefer the documented per-query AbortSignal path on the Postgres.js query object (the exact candidate test uses the query's `.signal(signal)` API). Let the driver own acquisition, queue withdrawal, active-query cancellation, and its connection lifecycle. Avoid building a second application-level acquisition queue around the driver's Pool unless a separately reviewed design proves it necessary.

The Stage 4 harness used a reserved connection to saturate the Pool and observed the queued Postgres.js query reject before that reservation was released. Preserve that assertion as a regression test against the exact pinned version.

### 3.3 Pipelining constraint

The exact candidate research records that cancellation races can affect queries already pipelined behind the target operation. Therefore:

- Do not assume that independent calls are isolated merely because they carry different AbortSignals.
- Before implementation, establish the exact Postgres.js 4.2.0 scheduling/pipeline behavior used by the adapter.
- The adapter's lookup execution model must prevent an unrelated operation from sharing a cancellation-sensitive pipeline unless the exact configuration and concurrency semantics are documented and integration-tested.
- Do not invent a Pool or pipeline setting in this proposal. Pin and test the exact supported option before any implementation decision.

## 4. Active-query lifecycle

For an active lookup:

1. Associate the caller's AbortSignal with exactly that query operation.
2. On abort, let the driver's supported cancellation mechanism issue the protocol cancellation for that operation.
3. Await the original query's terminal outcome; cancellation dispatch alone is not proof that the database operation stopped.
4. Do not return a late mapping after cancellation.
5. Do not manually release or reuse a driver-owned connection while its query/cancellation lifecycle is unsettled.
6. If the driver reports that cancellation could not be completed safely and destroys the connection, allow the driver to discard it; do not attempt to return that connection to service.
7. Ensure application-level listeners and resources are cleaned up exactly once.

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

Do not use a manual Pool reservation for a simple one-statement lookup merely to gain access to connection internals.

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

## 9. Remaining blockers and open questions

1. Founder has not selected Postgres.js or authorized adding it as a runtime dependency.
2. The exact transitive dependency graph must be pinned and reviewed in the context of a separately authorized prototype.
3. Pipeline isolation strategy must be grounded in exact-version API/configuration evidence and tests.
4. The repository's current host-directory port and composition root must be inspected before proposing any interface adaptation.
5. Resolver numeric timeout remains TBD. No timeout value may be guessed or copied from driver defaults.
6. Independent audit and Founder approval remain required before any protected-route activation.

## 10. Governance

This document is design-only. It does not select Postgres.js, approve a runtime dependency, authorize code or CI changes, change timeout policy, or approve production readiness. It does not authorize merge, release, tagging, publication, deployment, or runtime activation. PR #17 remains untouched and unrelated to this work.
