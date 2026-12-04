# PostgreSQL Query Cancellation — Stage 4 Test Matrix

**ID:** TST-PG-CANCEL-STAGE4-001  
**Version:** 1.1  
**Status:** TEST MATRIX EXECUTED — CI PASS / ARCHITECTURE DRAFT — NOT APPROVED  
**Test implementation commit:** `b10f71ea58feeb2b10072e6191a55243be4169f6`

## Scope

This document defines candidate-driver test cases for the next isolated CI-only validation stage. It does not select a driver, modify production code, change application dependencies, alter runtime configuration, or authorize merge, release, deployment, or activation.

Candidates remain isolated at exact versions:
- Postgres.js `postgres@4.2.0`
- PostgreJS `postgrejs@3.17.1`

The tests must use the existing ephemeral PostgreSQL 16 strict-TLS fixture, isolated test credentials, and candidate-only temporary dependency directories. No production database or credentials may be used.

## Required test cases

| ID | Scenario | Required observation | Pass condition |
|---|---|---|---|
| S4-RACE-01 | Query completes immediately before abort is requested | Original query promise settles once; abort does not corrupt subsequent protocol state | Outcome is deterministic and documented; connection remains usable or is safely discarded |
| S4-RACE-02 | Abort is requested while completion is being observed | No double settlement, unhandled rejection, or cross-query cancellation | Original promise settles once; subsequent health query succeeds or connection is discarded |
| S4-QUEUE-01 | Pool capacity is exhausted by one active query; a second query is queued and then aborted | Queued request never reaches PostgreSQL; active query is unaffected | Queued promise rejects according to documented driver behavior; active query completes normally |
| S4-QUEUE-02 | Queued request is aborted, then capacity becomes available | No stale queued work executes after abort | Backend activity confirms canceled queued query never ran |
| S4-BROKEN-01 | Backend session is terminated during an active query | Candidate reports connection failure without treating the session as reusable | Failed connection is discarded; a fresh connection can execute a health query |
| S4-BROKEN-02 | Connection is lost during cancellation processing | No false successful reuse or silent protocol desynchronization | Candidate either safely destroys the connection or proves a clean subsequent operation on a valid session |

## Evidence requirements

For every test, retain:
- exact candidate package version;
- Node.js, npm, PostgreSQL server version and platform;
- test case identifier and deterministic outcome;
- backend PID and observed backend activity where applicable;
- whether the original query promise settled and how;
- whether the physical connection was reused or discarded;
- sanitized error class / SQLSTATE only (no secrets or raw connection strings).

A test must not pass merely because an abort signal was raised. It must observe the original operation's settlement and verify the resulting connection/pool state.

## Test-harness safeguards

1. Use only disposable PostgreSQL 16 CI services and test roles.
2. Bound every wait with a finite test deadline.
3. Ensure cleanup releases or destroys candidate connections and closes pools even after assertion failure.
4. Avoid assertions on undocumented internal driver fields unless independently verified for the exact pinned version.
5. Keep race tests repeatable; report iteration count and any nondeterministic outcome.
6. Verify queued cancellation by observing that the queued SQL never appears in `pg_stat_activity` or a dedicated test-side marker table.
7. Terminate only test-owned backend PIDs discovered by the fixture; never use broad server-wide termination.
8. Keep candidate packages outside root application dependencies.

## Explicit exclusions

This stage does not:
- choose between the two candidate drivers;
- implement or change the production PostgreSQL adapter;
- set the Resolver timeout budget;
- claim production driver cancellation readiness;
- change runtime configuration;
- merge, release, deploy, publish, tag, or activate any protected route.


## Execution evidence — CI Run #2326

**Result:** PASS for the Stage 4 candidate matrix and all five required CI jobs.

- Commit: `b10f71ea58feeb2b10072e6191a55243be4169f6`
- Workflow run: [CI #2326](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47303710753)
- Run ID: `47303710753`
- PostgreSQL Identity Integration job: SUCCESS
- Other required jobs: Ubuntu SUCCESS, Windows SUCCESS, macOS SUCCESS, Dependency Security Audit SUCCESS.
- Stage 4 evidence artifact: `postgres-cancellation-stage4`
- Artifact ID: `15824907172`
- Artifact SHA-256: `5f003f8c09f40046aff95192b11c0d383d0c3abddd26af6ba5873c353e3fe962`

Observed results for both pinned candidates:

| Test | Postgres.js 4.2.0 | PostgreJS 3.17.1 | Evidence detail |
|---|---|---|---|
| S4-RACE-01/02 | PASS | PASS | 20 bounded races per driver; fulfilled=6, cancelled=14; a health query succeeded after every settlement |
| S4-QUEUE-01/02 | PASS | PASS | Aborted queued SQL did not execute after pool capacity was released |
| S4-BROKEN-01 | PASS | PASS | Terminated active backend rejected; subsequent pooled query used a healthy session |
| S4-BROKEN-02 | PASS | PASS | Connection loss during cancellation rejected the original operation; subsequent pooled query used a healthy session |

**Driver-specific queue limitation:** PostgreJS 3.17.1's documented `Pool.acquire()` API does not expose a direct AbortSignal for acquisition-queue cancellation. In this test, the queued query's signal was aborted while capacity was held; the promise rejected after capacity was released, and the marker proved the SQL never executed. This is a verified safety outcome, not proof that the pool acquisition wait itself is immediately cancellable.

Stage 1 strict-TLS checks and Stage 2/3 live cancellation and CancelRequest TLS-observation checks also passed in the same PostgreSQL job. The Stage 3 proxy observed PostgreSQL's TLS-acceptance response on all 12 candidate sockets, and the candidate cancellation operations completed with SQLSTATE 57014 through the hostssl-only endpoint using strict CA verification.

This evidence records successful CI validation only. It does not constitute independent audit approval, candidate-driver selection, production-readiness approval, or authorization to change production code, application dependencies, runtime configuration, merge, release, deploy, publish, tag, or activate protected routes.

## Exit criteria

Stage 4 is technically complete only when all required test cases have explicit PASS/FAIL results for both candidates, evidence artifacts are retained, and any driver-specific limitations are recorded. An independent audit and separate Founder decision remain necessary before any production selection or release authorization.
