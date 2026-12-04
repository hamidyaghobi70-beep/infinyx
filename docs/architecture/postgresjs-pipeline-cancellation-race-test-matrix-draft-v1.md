# Postgres.js Pipeline Cancellation Race — Test Matrix

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Test design and bounded Stage 5 execution record only. This document does not authorize production code, runtime configuration, application dependency changes, driver selection, merge, release, deployment, or activation.

- Document ID: `TST-PGJS-PIPELINE-RACE-001`
- Version: 1.3
- Status: `PARTIAL EXECUTION — PIPE-RACE-003 FAILS FOR P1 AND Pn; POSTGRES.JS CANCELLATION ISOLATION GATE BLOCKED — ARCHITECTURE DRAFT — NOT APPROVED`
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

The upstream source observations are not a substitute for the INFINYX fixture tests. The Stage 5 execution used the documented `debug` callback as a driver-dispatch observer: exact upstream README blob `6bb9eac68a4a42398e562d4cbc71e28e4dd53ac3` (option documentation at line 1309); `src/connection.js` blob `b212fcf3240900e19508294b486c0a15b7efed31` (query writer/debug callback at lines 524–540 and socket output flush at lines 120–127); `src/pool.js` blob `1bb2a1d4c8a113abcdc046966d56ef5258d6640c` (Pool placement and run path at lines 169–229). The callback records driver dispatch to a connection; it is not packet-level TLS decryption or independent capture of bytes received by PostgreSQL.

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
| PIPE-RACE-003 | P1 and Pn | Abort A at controlled completion-boundary points while B is queued (P1) or pipelined (Pn); repeat with a bounded deterministic schedule | Record A/B outcomes for every iteration. Any B cancellation, unresolved promise, wrong result attribution, unhandled rejection, or connection reuse before settlement fails the candidate configuration. |
| PIPE-RACE-004 | P1 | A is active; B is submitted while the sole connection is at its one-query in-flight limit | Confirm B is waiting for Pool capacity and has not reached PostgreSQL. Aborting A must not cancel B. B may run only if its own signal remains active after capacity becomes available. |
| PIPE-RACE-005 | P1 | A is active; B is queued; abort B before A completes | B rejects promptly before capacity is released; observer proves B's SQL marker never reached PostgreSQL, including after A settles and the connection becomes available. |
| PIPE-RACE-006 | P1 | A is active; abort A; B is independently queued and not aborted | A settles as canceled; B subsequently executes once and succeeds; B is not mistaken for A and is not canceled by A's CancelRequest. |
| PIPE-RACE-007 | P1 and Pn | Two independent Pool connections each run a long query; abort only one | The target query cancels; the other query completes normally; both connections return to healthy service only after settlement. |
| PIPE-RACE-008 | P1 and Pn | Completion/abort race followed by a health query on the same Pool | The original promises settle exactly once; a subsequent health query succeeds; no stale cancellation leaks to the next borrower. |
| PIPE-RACE-009 | P1 and Pn | Cancellation response is unanswered or connection is lost during cancellation | Original operation rejects with the driver's documented uncertain-connection outcome; the broken connection is not reused; a fresh borrower succeeds. |
| PIPE-RACE-010 | P1 | Pool capacity exhausted by reserved connection; signal-bearing query waits, then aborts | Query rejects before reserved connection is released; SQL marker never executes. This rechecks Founder-approved Option A under P1. |
| PIPE-RACE-011 | P1 and Pn | Repeat all applicable cases with strict TLS fixture | Trusted CA and matching hostname succeed; invalid CA/hostname fail; cancellation connections remain protected by the same strict TLS policy. |
| PIPE-RACE-012 | P1 and Pn | Capture errors and logs for all cancellation paths | No tokens, identity values, SQL parameter values, connection strings, private keys, or cancellation secrets appear in logs or artifacts. |

## 6. Stage 5 execution record

**ARCHITECTURE DRAFT — NOT APPROVED.** This section records test evidence only; it is not a driver-selection or production-configuration decision.

- CI run: [#2385 — 47311059984](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984)
- Exact tested head SHA: `d7ad03daeab940d96c0a780ce51b2c98ca81783b`
- Test file: `test/postgres/pipeline-cancellation-race.integration.mjs`
- Test-file Blob SHA: `a22d5b9052a3d19d9255caecc74d1df7f86a51b6`
- Candidate: `postgres@4.2.0`; upstream tag commit `757b6c2be80c32674ed649225e282d86d4fca076`
- Environment: Node.js `v22.23.5`; PostgreSQL `16.16`; strict TLS hostssl fixture; independent observer using verified TLS.
- CI outcome: 4/5 jobs SUCCESS. PostgreSQL Identity Integration failed because the Stage 5 test detected cross-query cancellation in PIPE-RACE-003. The preceding Stage 1–4 checks in that job passed.
- Evidence artifact: [postgres-cancellation-stage5-pipeline-race](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984/artifacts/15828657033)
- Artifact ID: `15828657033`
- Artifact ZIP SHA-256: `81cc3c7fc144ea049719726780b7500b33c88e08a1aaeef85236bf9fb353625f`

### Dispatch instrumentation

The harness configured Postgres.js's documented `debug(connectionId, query, ...)` callback and persisted each A/B dispatch event. A preflight query mapped the driver's connection ID to the backend PID observed independently through `pg_stat_activity`. The assertions required A and B to share that connection ID. For Pn, B's dispatch event was recorded before A's abort. For P1, B remained queued while A was active and was dispatched only after the Pool slot was released.

This is supported driver-level dispatch evidence from the exact pinned source path. It is not a decrypted packet capture or a standalone observation of PostgreSQL receiving the bytes.

### Observed results

| Configuration / case | Bounded result | Evidence-qualified status |
| --- | --- | --- |
| P1 — `max_pipeline: 1`, 12 trials | A canceled with SQLSTATE `57014`; B fulfilled in all 12 trials; B dispatch occurred only after A cancellation released the single Pool slot | PASS for PIPE-RACE-004/006 in the tested schedule |
| Pn — `max_pipeline: 4`, 20 trials | A canceled with SQLSTATE `57014`; B dispatch was recorded on A's same connection before A abort; B fulfilled in all 20 trials | PASS for PIPE-RACE-001 in the bounded schedule |
| Pn — completion observed before abort, 8 trials | A's result was observed before abort; B had already been dispatched on the same connection and fulfilled in all 8 trials | PASS for PIPE-RACE-002 |
| P1 — completion-boundary race, 18 trials | A: 6 fulfilled / 12 canceled. B: 14 fulfilled / **4 canceled** with SQLSTATE `57014` | **FAIL — PIPE-RACE-003** |
| Pn — completion-boundary race, 18 trials | A: 6 fulfilled / 12 canceled. B: 13 fulfilled / **5 canceled** with SQLSTATE `57014` | **FAIL — PIPE-RACE-003** |
| P1 — queued B abort | B rejected with SQLSTATE `57014` before A released Pool capacity; B had no dispatch event and the marker row remained absent | PASS for PIPE-RACE-005 |

The critical finding is that the next query B was canceled with SQLSTATE `57014` in the controlled completion-boundary schedule under **both** P1 and Pn. In P1, B had not yet reached the driver's dispatch hook at the time the abort was requested, but it was dispatched after A's outcome while the cancellation request was still able to affect the backend's current statement. In Pn, B had already been dispatched on the same connection before A's abort. This demonstrates that `max_pipeline: 1` alone does not close the cross-query cancellation race in the tested Pool lifecycle.

PIPE-RACE-007 through PIPE-RACE-012 were not executed as part of this Stage 5 run; related scenarios have separate Stage 2/Stage 4 evidence where identified in the candidate comparison report. The complete matrix remains open, and the Postgres.js cancellation-isolation gate is BLOCKED by PIPE-RACE-003.

No production Pool setting, driver selection, dependency change, or runtime activation is approved by these results.


## 7. Required evidence per test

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

## 8. Decision criteria

### 8.1 Pn configuration

PIPE-RACE-001 and PIPE-RACE-002 passed in their bounded schedules. PIPE-RACE-003 failed: B was canceled in 5/18 Pn boundary trials with SQLSTATE `57014`. The Pn isolation gate is BLOCKED. Do not waive this result because it is an acknowledged protocol race.

### 8.2 P1 configuration

The bounded Stage 5 queue cases PIPE-RACE-004/005/006 passed, but PIPE-RACE-003 failed: B was canceled in 4/18 P1 boundary trials with SQLSTATE `57014`. The P1 isolation gate is BLOCKED; `max_pipeline: 1` is not sufficient. P1 passes the full test gate only if:

- no second query is sent on the same connection while one is in flight;
- an independently queued B is not affected by A's CancelRequest;
- aborting queued B promptly withdraws it before SQL execution;
- all original promises settle and subsequent borrower health is proven;
- strict TLS and error-redaction checks pass.

A P1 pass does not by itself approve production configuration. Pool capacity, latency, throughput, queue behavior, and the repository's actual composition root still require review.

### 8.3 Candidate outcome

- P1 and Pn both failed PIPE-RACE-003 in the tested supported API/configurations. Postgres.js does not currently satisfy this adapter's query-isolation gate on the evidence available.
- Any future mitigation must prevent a CancelRequest for A from reaching a subsequent B on the same backend. A production fix, adapter workaround, or driver change is not authorized by this test result.
- If evidence is incomplete or ambiguous, mark INCONCLUSIVE and do not advance the candidate.
- No outcome selects Postgres.js as the production driver.

## 9. Out of scope

This matrix does not authorize:

- implementing the tests or changing CI;
- adding or changing runtime dependencies;
- modifying production code or Pool settings;
- selecting a database driver;
- setting a Resolver timeout or latency budget;
- merge, release, tag, publication, deployment, or runtime activation;
- requesting an audit from Haniyeh.

PR #17 remains untouched and unrelated. Protected-route activation remains separately gated by independent audit and Founder approval.

## 10. Governance status

This document includes the bounded Stage 5 execution record above. Further test work for the remaining unexecuted matrix cases requires a separately scoped authorization. Any future result must be reported against exact commit, package, configuration, CI run, and artifact evidence. No claim may exceed the evidence.
