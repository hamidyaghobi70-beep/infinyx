# PostgreSQL Query Cancellation Design — Draft

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Research/design only. This document does not authorize implementation, production configuration, adapter wiring, protected-route activation, merge, release, or deployment.

- Document ID: `ARC-PG-CANCEL-001`
- Version: 0.1
- Status: `DRAFT — TECHNICAL VALIDATION REQUIRED`
- Related: `ARC-ACCESS-001`; PostgreSQL Identity and Authorization Storage Contract v1
- Driver under evaluation: `pg@8.16.3` (currently installed ephemerally in CI only)

## 1. Problem statement

The current adapter accepts an `AbortSignal` and checks it before starting a database query and after the query resolves. This prevents starting work after an already-observed cancellation and prevents a late result from being returned. It does **not** interrupt a query already executing in PostgreSQL.

The required behavior is to propagate caller cancellation through the adapter and, where supported, request cancellation of the exact in-flight database operation. The adapter must still wait for the driver's query lifecycle to settle before releasing or reusing its connection.

This is separate from Resolver timeout enforcement. No production timeout value is specified or implied here.

## 2. Research findings

### 2.1 PostgreSQL server capability

PostgreSQL 16 documents `pg_cancel_backend(pid)`, which sends a cancellation signal to the current query of a backend identified by process ID. Its use is permission-gated: by default it is restricted, with documented allowances for the target role's members or roles granted `pg_signal_backend`; a non-superuser cannot cancel a superuser backend.

This establishes a server-side cancellation capability, not a complete application design. A PID-only cancellation design would need careful handling of permissions, target-session identity, and races. It is **not selected** by this draft.

### 2.2 node-postgres driver status

The CI currently installs `pg@8.16.3` ephemerally. The package metadata confirms this is the pure-JavaScript-capable node-postgres package, with optional native bindings. The public material reviewed so far does not establish a stable, documented AbortSignal contract for `PoolClient.query()` in this exact version.

Historical node-postgres maintainer discussion explains why cancellation of a running query requires an out-of-band cancellation connection: the backend does not process ordinary messages on the query's busy connection while executing that query. Historical examples and API descriptions are not sufficient evidence for the exact `8.16.3` API contract.

**Unverified:** exact exported cancellation API and behavior in the installed `pg@8.16.3` JavaScript implementation; whether the implementation safely handles a query that completes concurrently with cancellation; and how its cancellation lifecycle interacts with a checked-out `PoolClient`.

Do not infer that a newer release's behavior or a historical API example applies to `8.16.3`.

## 3. Design principles

1. Cancellation must target only the query associated with the caller's active operation.
2. Do not cancel by an untrusted or caller-supplied backend PID.
3. Do not use `pg_terminate_backend` for routine request cancellation; terminating a backend is more disruptive than canceling its current statement.
4. Prefer a driver-supported PostgreSQL protocol cancellation mechanism, if its exact behavior is verified against the pinned driver version.
5. Do not release a checked-out client to the pool while its query/cancellation lifecycle is unsettled.
6. If cancellation cannot be confirmed, never return a late identity mapping or authorization result to the canceled request.
7. Distinguish caller cancellation from database failure. A database error with no caller cancellation remains an operational failure and maps to the existing 503 policy.
8. Do not add a production timeout or copy the 5-second CI fixture settings as a production value.
9. Do not log tokens, identity values, SQL parameter values, connection strings, or cancellation secrets.

## 4. Candidate approach — pending driver verification

The candidate is to use the driver's own out-of-band query-cancellation facility, if the exact `pg@8.16.3` implementation exposes one with a verifiable contract.

Before implementation, inspect the exact package source shipped by `pg@8.16.3` and establish:

- the supported public API, not a private field or undocumented internal helper;
- whether cancellation uses the PostgreSQL CancelRequest protocol and the driver's backend key data;
- whether cancellation opens a separate short-lived connection and how it authenticates;
- whether cancellation can be issued only for the query currently associated with the checked-out client;
- how a race between query completion and cancellation is reported;
- whether the original query promise/callback settles exactly once;
- whether the connection remains safe to return to the pool after a cancellation response.

If no supported API can be established, stop and compare a narrowly scoped adapter around the PostgreSQL CancelRequest protocol with the permissioned `pg_cancel_backend` alternative. Do not implement either alternative until its security and race behavior are independently reviewed.

### 4.1 Why PID-only SQL cancellation is not the default

Calling `pg_cancel_backend(pid)` from a second connection is server-supported, but it introduces additional requirements: the application role needs the relevant signaling permission; the target PID must be tied to the exact active operation; and cancellation must not race with release/reuse of that backend. Granting `pg_signal_backend` expands the database role's authority and needs explicit least-privilege review.

A PID-only mechanism must not be added as a convenience fallback when driver cancellation fails. Failure to cancel must be surfaced as an operational limitation, not silently redirected to a broader privilege path.

## 5. Proposed lifecycle

The following is a behavioral outline, not implementation instructions or an approved algorithm:

1. Acquire one dedicated checked-out client for the identity lookup.
2. Associate the request's AbortSignal with that one in-flight query operation.
3. If already aborted, do not submit the query.
4. If the signal aborts while the query is active, invoke only the verified driver cancellation facility for that query.
5. Await settlement of both the query and cancellation attempt according to the verified driver contract.
6. Treat SQLSTATE `57014` as caller cancellation only when the caller's signal is actually aborted; otherwise retain normal operational-error handling.
7. Ensure the client is either known-safe for pool reuse or is discarded using a documented driver-supported path.
8. Remove listeners and release resources exactly once.
9. Re-check the signal before returning any result.

The exact ordering, error precedence, and connection disposal rules remain subject to driver-source inspection and integration tests.

## 6. Required verification matrix

| ID | Scenario | Required evidence |
| --- | --- | --- |
| PG-CAN-001 | Signal is aborted before query submission | No SQL query is sent; client lifecycle remains clean |
| PG-CAN-002 | Signal aborts during a long-running query | The exact query is canceled by PostgreSQL; query settles |
| PG-CAN-003 | Query completes immediately before cancellation | No unrelated or subsequent query is canceled |
| PG-CAN-004 | Cancellation request races with query completion | No double settlement, unhandled rejection, or leaked client |
| PG-CAN-005 | Query is canceled and client is returned to pool | A subsequent borrower can execute a clean query |
| PG-CAN-006 | Cancellation facility cannot connect or dispatch | No late result; cancellation failure is observable and safely handled |
| PG-CAN-007 | SQLSTATE 57014 without caller abort | Treated as query/database operational failure, not caller disconnect |
| PG-CAN-008 | Caller abort plus SQLSTATE 57014 | Caller cancellation is recognized without returning a result |
| PG-CAN-009 | Pool exhaustion during cancellation | No unbounded wait or leaked checked-out client |
| PG-CAN-010 | Repeated abort notifications | Cancellation is idempotent; resources released once |
| PG-CAN-011 | Two concurrent requests on different clients | Cancellation of one request never affects the other |
| PG-CAN-012 | Driver connection loss during query | No late result; client is not reused unsafely |
| PG-CAN-013 | Real PostgreSQL 16 CI service | Evidence confirms backend query stops, not merely that the HTTP request stops |
| PG-CAN-014 | Least-privilege database role | Cancellation works without superuser credentials or unjustified broad grants |

Tests must use a controlled long-running test query and observable database-side evidence that the backend query has stopped. An HTTP client receiving an abort error alone is insufficient evidence.

## 7. Error mapping and governance

- Caller disconnect/cancellation: do not send a response to a disconnected caller; do not return a late identity result.
- Explicitly unmapped identity: retain 403 behavior.
- Resolver/database operational failure: retain 503 behavior.
- Invalid/missing authentication: retain 401 behavior.
- Missing route scope: retain 403 behavior.

This document does not change the Founder-approved HTTP mapping. It does not set a timeout budget. It does not approve driver dependency declaration, production pool configuration, database role grants, adapter wiring, or protected-route activation.

## 8. Open questions / blockers

- Exact public cancellation API in `pg@8.16.3` is not yet verified.
- Whether that API supports the exact checked-out client/query lifecycle safely is not yet verified.
- Required network/TLS behavior for any out-of-band cancellation connection is not yet verified.
- Cancellation failure and pool-client disposal semantics are not yet verified.
- Production database role and least-privilege grants are not defined.
- No production Resolver timeout budget has been supplied.

## 9. Approval boundary

This is a research draft only. It must not be represented as approved architecture, implemented behavior, passing tests, or operational readiness. Implementation requires a separately approved design, exact pinned-driver evidence, real PostgreSQL cancellation tests, CI evidence for the resulting exact commit, and independent security review. No merge, release, tag, deployment, or runtime activation is authorized by this document.
