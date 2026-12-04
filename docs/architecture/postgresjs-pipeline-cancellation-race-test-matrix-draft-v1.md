# Postgres.js Pipeline Cancellation Race — Test Matrix

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Test design only. This document does not authorize test implementation, CI/workflow changes, production code, runtime configuration, dependency changes, driver selection, merge, release, deployment, or activation.

- Document ID: `TST-PGJS-PIPELINE-RACE-001`
- Version: 1.0
- Status: `TEST DESIGN — EXECUTION NOT AUTHORIZED`
- Candidate under examination: `postgres@4.2.0`
- Upstream tag commit: `757b6c2be80c32674ed649225e282d86d4fca076`
- Related: `ARC-PGJS-ADAPTER-001`; `ARC-PG-CANCEL-001`; `DEC-PG-POOL-ABORT-001`

## 1. Purpose

Determine whether cancellation of one Postgres.js query can cancel a different query already pipelined behind it on the same PostgreSQL connection, and whether a supported `max_pipeline: 1` configuration prevents that exposure while preserving the approved prompt queue-cancellation policy.

The upstream v4.2.0 README explicitly warns that PostgreSQL cancels whichever query is running when the CancelRequest arrives. If the target query completes immediately before the CancelRequest is processed, a query pipelined behind it may be canceled instead. Postgres.js avoids sending cancellation when the target query's result has already arrived, but the documented race remains.

The README also documents `max_pipeline` (default 100) as the maximum number of in-flight queries on one connection. Setting it to 1 is therefore a supported candidate isolation control to test, not an already-approved production setting.

## 2. Evidence basis and exact-version references

- Exact upstream tag: `v4.2.0`
- Tag commit: `757b6c2be80c32674ed649225e282d86d4fca076`
- Exact source paths reviewed:
  - `src/query.js` — `.signal()` and query cancellation attachment
  - `src/pool.js` — Pool queue, pipeline selection, `max_pipeline`, and cancellation dispatch
  - `src/connection.js` — sent/pending query state and cancellation processing
  - `src/index.js` — supported options and cancellable Pool operations
  - `README.md` — cancellation race warning and pipeline configuration
- Repository behavioral evidence already available: Stage 4 CI Run #2326, `47303710753`, artifact `15824907172`. This tested queued abort and other cancellation cases but did not close the same-connection pipeline race.

The upstream source observations are not a substitute for the proposed INFINYX fixture tests. Record exact upstream file blob SHAs and line ranges in the execution report before claiming source-level verification complete.

## 3. Safety invariants

1. A cancellation signal belongs to exactly one logical query.
2. A canceled or late result must never be returned as a successful identity mapping.
3. No unrelated query may be silently canceled, misattributed, or left pending.
4. A query waiting for Pool capacity must be withdrawable promptly under Founder-approved Option A; its SQL must never execute after abort.
5. The adapter must use only documented public APIs and supported options. No internal queue mutation, private connection hooks, or manually constructed CancelRequest.
6. Do not pass backend PIDs or cancellation secrets from application input to the driver.
7. Do not reuse a connection until the driver's query/cancellation lifecycle has settled; discard uncertain connections through supported driver behavior.
8. Test instrumentation may observe backend PID and query state from a separate observer connection, but must never use that PID to drive cancellation.
9. Preserve strict TLS and CA/hostname verification from the existing PostgreSQL fixture.
10. No arbitrary service timeout is introduced. Driver cancellation controls are not the INFINYX Resolver latency budget.

## 4. Test fixture model

Use the existing isolated PostgreSQL 16 strict-TLS fixture and exact isolated `postgres@4.2.0` package. Use a separate observer connection with the existing test role to inspect `pg_stat_activity` and test marker effects.

Each test query should carry a unique non-sensitive test marker. The observer should correlate marker, backend PID, start/finish state, and final effect. Markers must not contain real user identity data or secrets.

Run two Pool configurations as separate test cases:

- **Configuration P1:** `max_pipeline: 1` — at most one in-flight query per connection.
- **Configuration Pn:** explicit documented value greater than 1 (the candidate's documented default is 100) — permits multiple in-flight queries per connection.

Keep all other options identical between the paired configurations. Do not infer production pool size, timeout, or concurrency settings from this test.

## 5. Test matrix

| ID | Configuration | Scenario | Required observations and assertions |
| --- | --- | --- | --- |
| PIPE-RACE-001 | Pn | Long query A is active; query B is submitted and confirmed pipelined on the same backend; abort A while A is still active | Record whether A receives SQLSTATE 57014; B must be observed to settle deterministically. Any cancellation of B is a failure of isolation. |
| PIPE-RACE-002 | Pn | A completes and its result is observed by the client before A's signal is aborted; B is already pipelined | A remains fulfilled; B remains fulfilled; no cancellation side effect occurs after A's result is received. |
| PIPE-RACE-003 | Pn | Abort A at controlled completion-boundary points while B is pipelined; repeat with a bounded deterministic schedule | Record A/B outcomes for every iteration. Any B cancellation, unresolved promise, wrong result attribution, unhandled rejection, or connection reuse before settlement fails the candidate configuration. |
| PIPE-RACE-004 | P1 | A is active; B is submitted while the sole connection is at its one-query in-flight limit | Confirm B is waiting for Pool capacity and has not reached PostgreSQL. Aborting A must not cancel B. B may run only if its own signal remains active after capacity becomes available. |
| PIPE-RACE-005 | P1 | A is active; B is queued; abort B before A completes | B rejects promptly before capacity is released; observer proves B's SQL marker never reached PostgreSQL, including after A settles and the connection becomes available. |
| PIPE-RACE-006 | P1 | A is active; abort A; B is independently queued and not aborted | A settles as canceled; B subsequently executes once and succeeds; B is not mistaken for A and is not canceled by A's CancelRequest. |
| PIPE-RACE-007 | P1 and Pn | Two independent Pool connections each run a long query; abort only one | The target query cancels; the other query completes normally; both connections return to healthy service only after settlement. |
| PIPE-RACE-008 | P1 and Pn | Completion/abort race followed by a health query on the same Pool | The original promises settle exactly once; a subsequent health query succeeds; no stale cancellation leaks to the next borrower. |
| PIPE-RACE-009 | P1 and Pn | Cancellation response is unanswered or connection is lost during cancellation | Original operation rejects with the driver's documented uncertain-connection outcome; the broken connection is not reused; a fresh borrower succeeds. |
| PIPE-RACE-010 | P1 | Pool capacity exhausted by reserved connection; signal-bearing query waits, then aborts | Query rejects before reserved connection is released; SQL marker never executes. This rechecks Founder-approved Option A under P1. |
| PIPE-RACE-011 | P1 and Pn | Repeat all applicable cases with strict TLS fixture | Trusted CA and matching hostname succeed; invalid CA/hostname fail; cancellation connections remain protected by the same strict TLS policy. |
| PIPE-RACE-012 | P1 and Pn | Capture errors and logs for all cancellation paths | No tokens, identity values, SQL parameter values, connection strings, private keys, or cancellation secrets appear in logs or artifacts. |

## 6. Required evidence per test

For each case, retain:

- exact INFINYX source commit SHA and test-file Blob SHA;
- exact package version and package-lock/integrity evidence;
- Pool configuration used, with no secrets;
- CI Run ID, job ID, and operating system;
- observer evidence showing query marker, backend PID, and query lifecycle;
- original query Promise outcome and SQLSTATE/error classification;
- whether the query was queued, sent, active, completed, or canceled;
- post-settlement health-query result;
- artifact ID and SHA-256;
- explicit PASS, FAIL, or INCONCLUSIVE status.

A test is not PASS if it merely observes the caller's Promise rejecting. The observer must also prove whether the SQL reached PostgreSQL and whether an unrelated query was affected.

## 7. Decision criteria

### 7.1 Pn configuration

Pn fails the isolation gate if any controlled test shows that aborting A cancels B, leaves B unsettled, corrupts result attribution, or contaminates a later borrower. Do not waive such a result because it is an acknowledged protocol race.

### 7.2 P1 configuration

P1 passes this test gate only if:

- no second query is sent on the same connection while one is in flight;
- an independently queued B is not affected by A's CancelRequest;
- aborting queued B promptly withdraws it before SQL execution;
- all original promises settle and subsequent borrower health is proven;
- strict TLS and error-redaction checks pass.

A P1 pass does not by itself approve production configuration. Pool capacity, latency, throughput, queue behavior, and the repository's actual composition root still require review.

### 7.3 Candidate outcome

- If P1 passes and Pn fails, record P1 as the only configuration that passed this isolation test; do not silently convert that into a production setting.
- If P1 fails, Postgres.js does not satisfy this adapter's pipeline-isolation gate under the tested supported API/configuration.
- If evidence is incomplete or ambiguous, mark INCONCLUSIVE and do not advance the candidate.
- No outcome selects Postgres.js as the production driver.

## 8. Out of scope

This matrix does not authorize:

- implementing the tests or changing CI;
- adding or changing runtime dependencies;
- modifying production code or Pool settings;
- selecting a database driver;
- setting a Resolver timeout or latency budget;
- merge, release, tag, publication, deployment, or runtime activation;
- requesting an audit from Haniyeh.

PR #17 remains untouched and unrelated. Protected-route activation remains separately gated by independent audit and Founder approval.

## 9. Governance status

This is a design-only test matrix. Execution requires explicit Founder authorization. Any future result must be reported against exact commit, package, configuration, CI run, and artifact evidence. No claim may exceed the evidence.
