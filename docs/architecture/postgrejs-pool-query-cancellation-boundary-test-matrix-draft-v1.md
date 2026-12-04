# PostgreJS Pool Query Cancellation Boundary Test Matrix — Draft

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Test evidence only. This document does not select a driver, approve production dependencies or runtime configuration, or authorize merge, release, deployment, or activation.

- Document ID: `TST-POSTGREJS-POOL-CANCEL-001`
- Version: 1.0
- Status: `STAGE 6 EXECUTED — POOL QUERY ISOLATION CASES PASS IN BOUNDED FIXTURE; POOL ACQUISITION-WAIT OPTION A GATE STILL FAILS — NOT APPROVED`
- Candidate: `postgrejs@3.17.1`
- Exact upstream tag commit: `f83bbe0d7ed11c5e70f83a4c4974918a21851aaa`
- Tag: `v3.17.1` (annotated tag object `5f998f7c371c0fd5969eb832c35664572589c2bb`; unsigned)
- Package license: BSD-3-Clause
- Runtime: Node.js `v22.23.5`
- Database: PostgreSQL `16.16`
- TLS: ephemeral CA, hostssl-only PostgreSQL endpoint, `rejectUnauthorized: true`
- Test file: `test/postgres/postgrejs-pipeline-cancellation-race.integration.mjs`
- Test-file Blob SHA: `075d067ed7391df99dc1b8e198033e39a90ea8c4`
- CI run: [#2399 — 47318702158](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158)
- Exact tested head SHA: `4aa9c4318cdb1d99fff934b776eeff8741d422ed`
- Evidence artifact: [postgres-cancellation-stage6-postgrejs](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158/artifacts/15832592395)
- Artifact ID: `15832592395`
- Artifact ZIP SHA-256: `e72aeb364ee5482e4ab9a4aad9e25189729feed64fb44f7f9372fe87020cd84d`

## 1. Purpose and scope

Stage 6 repeats the completion-observed-before-abort and completion-boundary cases against the exact PostgreJS candidate. The test uses the documented `Pool.query(sql, { signal })` API, not private driver internals.

The test-only matrix compares:

- **P1:** `pipeline: false`, `max: 1`, `autoCommit: true`. A signal-bearing query A holds the only Pool connection; B waits for capacity and runs after A settles.
- **P4:** `pipeline: true`, `pipelineMaxQueries: 4`, `pipelineMaxConnections: 2`, `max: 2`, `autoCommit: true`. A carries an AbortSignal; B is an ordinary query. The test verifies through `pg_stat_activity` that A and B execute on distinct PostgreSQL backend PIDs.

Both candidates were installed in isolated temporary directories by Stage 0; the root application dependencies, package manifests, lockfiles, runtime wiring, and production source were not changed.

## 2. Source-grounded behavior under test

At the exact pinned tag:

- `packages/postgrejs/src/connection/pool.ts`, Blob `8fbabdf9e38b97f3c6f690735404baf45963a02c`, lines 603–619: `Pool._canPipeline(..., signal)` requires `!signal`. A Pool query carrying an AbortSignal is therefore excluded from the shared pipelined path.
- `packages/postgrejs/src/interfaces/query-options.ts`, Blob `aef71cde0dcfca264db92ae59175d92a24c91630`, lines 50–54: the public API documentation says a query carrying an AbortSignal never shares a pooled connection.
- `packages/postgrejs/src/util/abort-signal.ts`, Blob `cb1f7ac26518bded6cd8a204eb9ac5f57da473d1`, lines 28–80: cancellation is requested through the supplied callback; the operation settles from the server's actual outcome, and the signal reason is returned with the database error attached as `cause`.

Stage 6 validates the observable Pool behavior against PostgreSQL. It does not claim that a signaled query can be pipelined with another query on the same connection: the documented Pool API intentionally prevents that configuration.

## 3. Test cases

| Case | Configuration | Procedure | Pass condition |
| --- | --- | --- | --- |
| PIPE-POSTGREJS-002-P1 | P1 | Start A with a signal and B without one; observe A's result, then abort A's already-settled signal | A remains fulfilled; B fulfills |
| PIPE-POSTGREJS-002-P4 | P4 | Start A with a signal and B as a pipelined Pool query; observe A's result, then abort A's already-settled signal | A remains fulfilled; B fulfills on a distinct backend |
| PIPE-POSTGREJS-003-P1 | P1 | 18 controlled A completion/abort-boundary trials; B is queued behind A | A either fulfills or aborts with the expected caller-abort error; B always fulfills after A settles; connection remains healthy |
| PIPE-POSTGREJS-003-P4 | P4 | 18 controlled A completion/abort-boundary trials; B is active on a separate backend before A abort | A either fulfills or aborts with the expected caller-abort error; B always fulfills on its separate backend; Pool remains healthy |

A cancellation result is recognized as an AbortError with PostgreSQL SQLSTATE `57014` retained in `cause`. The independent observer uses the same strict TLS CA verification.

## 4. Stage 6 execution results

| Case | Result |
| --- | --- |
| P1 result-before-abort | **PASS — 8/8.** A and B used the same PID, with B running after A completed and the signal was aborted. |
| P4 result-before-abort | **PASS — 8/8.** A and B used distinct PIDs (`184` and `185` in the fixture). |
| P1 completion boundary | **PASS — 18/18.** A was canceled with SQLSTATE `57014` in all 18 trials; B fulfilled in all 18. B ran on the same PID only after A settled. |
| P4 completion boundary | **PASS — 18/18.** A was canceled with SQLSTATE `57014` in all 18 trials; B fulfilled in all 18. Observer evidence showed B active on a different PID before A was aborted. |

Stage 6 recorded no B rejection, no cross-query cancellation, and successful health queries after each boundary settlement. The test completed with exit code 0 and uploaded its evidence artifact.

## 5. Important qualification — Founder-approved Pool acquisition Option A

This Stage 6 result does **not** close the separate Founder-approved Option A requirement from `DEC-PG-POOL-ABORT-001`.

The earlier Stage 4 PostgreJS 3.17.1 test observed that a signal-bearing query waiting in the Pool acquisition queue did not reject promptly through the documented API. It rejected only after Pool capacity was released, although the marker proved the canceled SQL never executed. That is a safe no-execution outcome, but it does not satisfy the approved prompt acquisition-wait cancellation policy.

Accordingly:

- Stage 6: bounded query-cancellation isolation through documented `Pool.query` behavior — PASS.
- Stage 4 Option A acquisition-wait cancellation gate — FAIL on the documented API path.
- Overall PostgreJS candidate eligibility — **BLOCKED** pending a supported, independently reviewed, and tested way to promptly withdraw/reject a queued Pool acquisition without undocumented internals or unsafe queue manipulation.
- No driver selection or production implementation is approved.

## 6. CI qualification

CI run #2399 completed with four of five required jobs successful. The PostgreSQL Identity Integration job failed because the previously authorized Postgres.js Stage 5 test still reproduced its known PIPE-RACE-003 failure (P1: B canceled in 5/18; P4: B canceled in 4/18). The fixture was deliberately changed to continue to Stage 6 after recording Stage 5's nonzero exit. Stage 6 itself completed successfully and its artifact was uploaded.

This does not make the overall CI run green. Do not report CI as passing.

## 7. Governance boundary

This document records only the test-only Stage 6 result. It does not authorize:

- choosing PostgreJS or any other driver;
- adding a root application dependency or lockfile entry;
- production Pool/connection settings or runtime composition;
- implementation of an acquisition-queue workaround;
- merge, release, tag, publication, deployment, or runtime activation.

Independent audit and Founder approval remain separate gates.
