# PostgreSQL Query Cancellation Isolation — Decision Draft

> **ARCHITECTURE DECISION DRAFT — NOT APPROVED**
>
> This document records a proposed invariant and architecture direction only. It does not authorize production implementation, driver selection, dependency changes, runtime wiring, merge, release, deployment, or activation.

- Document ID: DEC-PG-CANCEL-ISOLATION-001
- Version: 1.0
- Status: PROPOSED — NOT APPROVED
- Related: ARC-PG-LEASE-SCHEDULER-001; TST-PGJS-PIPELINE-RACE-001; DEC-PG-POOL-ABORT-001

## 1. Context and evidence

Testing of exact candidate versions and fixture patterns produced materially different results:

- **Postgres.js 4.2.0, ordinary shared-Pool query path:** Stage 5 reproduced cross-query cancellation at the completion boundary. Query B was rejected with SQLSTATE `57014` while Query A was being cancelled. The behavior reproduced under both P1 and P4 test settings.
- **Postgres.js 4.2.0, independent reserved leases:** Stages 8 and 9 passed isolation and stress checks. Canceling A did not cancel B on a separate lease/backend.
- **Private adapter prototype:** Stages 12 and 13 passed bounded admission, waiting-request cancellation, active-query cancellation, independent-lease isolation, completion/abort races, and shutdown-drain checks.

Stage 13 evidence:
- CI run: [47357781725](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47357781725)
- Tested head SHA: `d0fd0299e5f74e757ef2e9c8f47641dba2567454`
- Artifact ID: `15852948236`
- Artifact SHA-256: `571c4b9dd9c1c9077443fe9dcdf09c8e20eb4aefb00974b5b8fc45ed9f6fcea2`

The Stage 13 artifact reports:
- Active query A cancelled through the exact private adapter while independent query B fulfilled on a distinct backend.
- 25 completion/abort races settled exactly once (12 fulfilled, 13 cancelled); 24 leases acquired and released.
- Adapter close drained active work, released its lease exactly once, closed the Pool, and rejected later work.

**CI qualification:** Run #2460 concluded `failure`. Windows, macOS, Ubuntu, and Dependency Security Audit jobs succeeded; PostgreSQL Identity Integration failed in its combined Stage 1/2 fixture step. The Stage 13 harness itself exited successfully. The separate Stage 5 shared-Pool cancellation failure remains a blocker. This document does not claim that the overall CI run was green.

These results apply only to the exact versions, patterns, and fixtures tested. They do not establish general driver safety or production readiness.

## 2. Proposed invariant

When independently cancellable operations are supported, cancellation of operation A MUST NOT cancel or otherwise disrupt operation B.

To preserve this invariant, independently cancellable active operations MUST NOT share the same physical PostgreSQL connection.

## 3. Proposed architecture

1. A private adapter owns Pool construction, the Pool, and every reserved lease.
2. Callers receive only a constrained query interface and an idempotent close capability. Raw Pool, reserve, and lease handles MUST NOT escape.
3. A bounded FIFO admission scheduler controls access to available capacity.
4. An AbortSignal MUST promptly remove a request waiting for admission, before lease acquisition or SQL execution.
5. Each admitted cancellable operation receives an independently reserved lease.
6. The lease and admission permit remain held until the original query promise settles and the lease's protocol state is known.
7. Cancellation, completion, release, and shutdown transitions MUST settle and release resources exactly once.
8. Adapter shutdown MUST reject new work, settle waiting work, drain active work according to a separately approved shutdown policy, and close the privately owned Pool.
9. Identity and diagnostics operations MUST both pass through the adapter's ownership and capacity boundary. Their queue/lane policy remains to be approved.

## 4. Prohibited assumptions

- A shared physical connection provides independent cancellation isolation.
- A successful CancelRequest handshake alone proves that only the intended query was cancelled.
- A passing test-only adapter prototype establishes production readiness.
- A passing isolated stage means the entire CI workflow passed.
- A candidate driver is selected merely because its reserved-lease tests passed.
- Waiting-request cancellation proves cancellation of in-progress connection establishment.

## 5. Design constraints

- Use only documented, version-pinned driver APIs.
- Do not use undocumented driver internals, mutate internal queues, or expose raw driver objects.
- Do not return a lease or permit before the original operation settles.
- Discard a lease when protocol/connection health is uncertain; do not return it as healthy.
- Preserve strict TLS verification for primary and cancellation-related connections.
- Keep verified identity inputs and parameterized SQL boundaries unchanged.
- Do not log raw identity values, tokens, credentials, connection strings, or cancellation secrets.
- Keep Resolver public error mapping governed by the separately approved Resolver policy.
- Do not infer queue bounds, active capacity, shutdown timeout, or Resolver timeout values.

## 6. Open decisions and verification gates

Before production implementation can be considered:

1. Select a driver through a separate explicit decision.
2. Approve Pool capacity and queue bounds.
3. Approve shutdown and drain semantics.
4. Approve diagnostics scheduling policy (shared FIFO, bounded logical lanes, or separate Pool).
5. Set the Resolver/query timeout budget; no numeric value is assumed here.
6. Verify exclusive Pool ownership in the actual server composition root.
7. Verify default-off activation, resolver installation, failure cleanup, and lifecycle close integration.
8. Add server-entry integration tests for disabled and enabled activation and for absence of raw Pool escape.
9. Run the complete CI suite successfully on the exact proposed implementation SHA.
10. Obtain independent audit evidence.
11. Obtain explicit Founder authorization for implementation and, separately, any activation.

## 7. Decision boundary

This document proposes an architectural invariant and design direction only.

It does NOT select Postgres.js or PostgreJS, authorize production code changes, add dependencies, change lockfiles, wire the runtime, approve Pool settings, approve timeout values, or establish production readiness.

Merge, release, tag, publication, deployment, and Protected Route activation remain separately gated and are not authorized.
