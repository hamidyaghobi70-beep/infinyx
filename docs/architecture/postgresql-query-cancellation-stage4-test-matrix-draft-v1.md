# PostgreSQL Query Cancellation — Stage 4 Test Matrix

**ID:** TST-PG-CANCEL-STAGE4-001  
**Version:** 1.0  
**Status:** ARCHITECTURE DRAFT — NOT APPROVED / TEST DESIGN ONLY  
**Base implementation commit:** `9197bdcd4acb428f82decf7b9ca4eec3a0c41604`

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

## Exit criteria

Stage 4 is technically complete only when all required test cases have explicit PASS/FAIL results for both candidates, evidence artifacts are retained, and any driver-specific limitations are recorded. An independent audit and separate Founder decision remain necessary before any production selection or release authorization.
