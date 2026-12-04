# PostgreSQL Query Cancellation — Candidate Comparison Report

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Evidence-based comparison of isolated CI candidates only. This report does not select a driver, approve production readiness, authorize application dependency changes, production adapter implementation, runtime configuration, merge, release, deployment, publication, tagging, or protected-route activation.

- Document ID: `RPT-PG-CANCEL-CANDIDATES-001`
- Version: 1.7
- Status: `POSTGRES.JS RESERVED-LEASE PATH PASSED BOUNDED STAGES 7–10; SHARED-POOL PIPELINE PATH BLOCKED; POSTGREJS OPTION A BLOCKED; NO DRIVER SELECTED`
- Branch: `implementation/eng-002-audit-identity-capabilities`
- Related documents: `ARC-PG-CANCEL-001`; `TST-PG-CANCEL-STAGE4-001`; `TST-PGJS-PIPELINE-RACE-001`; `TST-POSTGREJS-POOL-CANCEL-001`

## 1. Decision boundary

Two exact package versions were evaluated in isolated temporary CI dependency directories against a disposable PostgreSQL 16 strict-TLS fixture:

- Postgres.js: `postgres@4.2.0`
- PostgreJS: `postgrejs@3.17.1`

Neither package was added to the application's root dependencies. Neither candidate is selected by this report. All results below are limited to the tested versions, Node.js `v22.23.5`, npm `10.9.9`, PostgreSQL `16.16`, and the recorded CI fixture.

## 2. Evidence chain

| Stage | Evidence | Result |
|---|---|---|
| Stage 0 — isolated installation | CI Run #2304; artifact ID `15792885893`; SHA-256 `feb9c895a9aaef684f90f7d82d333d33e3144ed4f1d2148877d31dffd7a4037b` | Both exact versions installed in separate temporary directories with clean `npm ci`; no production dependency change |
| Stage 1 — PostgreSQL 16 strict TLS | CI Run #2310; artifact ID `15793513609`; SHA-256 `71c32387a1d01ffeea8502ba091e7903534edb20a427902ddb01f92ef8f5b2f2` | Trusted CA/DNS SAN and IP SAN accepted; untrusted CA, wrong DNS/IP SAN, and plaintext rejected |
| Stage 2 — live query cancellation | CI Run #2310; artifact ID `15794702609`; SHA-256 `a4e74c4bf142fcf97f71e48ee89d3b5c79e67357154c8e899344dd446a756874` | Both candidates canceled active queries with SQLSTATE `57014`; same-session reuse, concurrent isolation, and explicit transaction rollback checks passed |
| Stage 3 — CancelRequest TLS observation | CI Run #2316; artifact ID `15794188987` | Proxy observed SSLRequest and PostgreSQL TLS-acceptance response `S` on candidate sockets; 12 candidate sockets observed; cancellation completed through hostssl-only endpoint with strict CA verification |
| Stage 4 — race, queue, broken connection | CI Run #2326; artifact ID `15824907172`; SHA-256 `5f003f8c09f40046aff95192b11c0d383d0c3abddd26af6ba5873c353e3fe962` | All Stage 4 cases passed for both candidates; all five required CI jobs succeeded |
| Stage 5 — Postgres.js pipeline/queue cases | CI Run #2378; [run](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47309985846); artifact ID `15828181652`; SHA-256 `ecf2eb3cf089935f9a7828bdfbd0b965c99dac616b6d95b420f78dd06c8db387` | P1 (`max_pipeline:1`): 12/12 B queries fulfilled after A cancellation; debug dispatch was delayed until A released the single Pool slot. P1 queued-B abort rejected with `57014` before A released capacity; B had no dispatch event and the marker stayed absent. Pn (`max_pipeline:4`): in 20/20 trials, the documented debug callback recorded B dispatch on A's same connection before A was aborted; B fulfilled in all 20. PIPE-RACE-001/004/005/006 passed in the bounded fixture; PIPE-RACE-002/003 remain unexecuted. All five required CI jobs passed. |
| Stage 5 — Postgres.js completion-boundary extension | CI Run #2385; [run](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984); artifact ID `15828657033`; SHA-256 `81cc3c7fc144ea049719726780b7500b33c88e08a1aaeef85236bf9fb353625f` | PIPE-RACE-002 passed 8/8. PIPE-RACE-003 failed under both settings: P1 (`max_pipeline:1`) B canceled in 4/18 trials; Pn (`max_pipeline:4`) B canceled in 5/18 trials. Every B cancellation carried SQLSTATE `57014` (“canceling statement due to user request”). The PostgreSQL CI job failed on this finding; the other four required CI jobs passed. Stage 1–4 checks in the PostgreSQL job passed. |
| Stage 5 — Postgres.js completion-boundary replication | CI Run #2399; [run](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158); same Stage 5 test path; artifact is included in the run's uploaded test evidence | PIPE-RACE-003 reproduced: P1 B canceled in 5/18 trials; P4 B canceled in 4/18 trials, each with SQLSTATE `57014`. The PostgreSQL job remains failed for this known Postgres.js finding. The job was configured to continue to Stage 6 so PostgreJS could be evaluated independently. |
| Stage 6 — PostgreJS Pool cancellation boundary | CI Run #2399; [run](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158); exact head `4aa9c4318cdb1d99fff934b776eeff8741d422ed`; test Blob `075d067ed7391df99dc1b8e198033e39a90ea8c4`; artifact ID `15832592395`; ZIP SHA-256 `e72aeb364ee5482e4ab9a4aad9e25189729feed64fb44f7f9372fe87020cd84d` | PostgreJS 3.17.1: result-before-abort P1 8/8 and P4 8/8; completion-boundary P1 18/18 and P4 18/18. A canceled with AbortError/cause SQLSTATE `57014`; B fulfilled in all 36 boundary trials. P1 B ran only after A settled on the same backend; P4 observer saw A and B on distinct backend PIDs before A abort. Stage 6 test exited 0. |

| Stage 7 — Postgres.js reserved-lease acquisition cancellation | CI Run `47324763948`; [run](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47324763948); exact head `2fd54749719e84f435526abcbc54f9f46ecc0b56`; artifact ID `15836537097` | `postgres@4.2.0` documented `reserve().signal(signal)` rejected a queued reservation promptly while the only connection remained leased; pre-aborted reservation rejected without acquisition; 20 queue-abort/release/reacquire cycles passed under strict CA-verified TLS. Stage 7 exited 0. |
| Stage 8 — reserved-lease query isolation | CI Run `47324763948`; same exact head; artifact ID `15836958204` | Two reserved leases used distinct backend sessions. Aborting Query A produced SQLSTATE `57014` only for A; Query B fulfilled on its separate lease; both leases remained healthy and Pool capacity recovered. Stage 8 exited 0. |
| Stage 9 — reserved-lease stress | CI Run `47324763948`; same exact head; artifact ID `15837288095` | 50/50 concurrent A-cancel/B-complete trials passed; saturated-Pool waiter cancellation was prompt; 25 release/abort races settled without leaked leases (12 abort wins, 13 acquire wins). Stage 9 exited 0. |
| Stage 10 — reserved-lease request lifecycle | CI Run `47324763948`; same exact head; artifact ID `15836532285`; test Blob `e295f80b3070ff0d6fcce74abc509233d49b5e56` | Four queued reservations canceled while Pool capacity remained held; four simultaneous request handlers used four distinct backend sessions; active cancellation affected only two signaled requests while ten others completed; accounting was 12 acquired, 12 released exactly once, zero active, 12 settled; Pool recovered. Stage 10 exited 0. |

Stage 7–10 and the repeated Stage 5 matrix were executed in CI Run [#2410](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47324763948), exact head `2fd54749719e84f435526abcbc54f9f46ecc0b56`. The PostgreSQL Identity Integration job remained failed only because Stage 5 PIPE-RACE-003 reproduced (P1 B canceled 5/18; P4 B canceled 6/18, SQLSTATE `57014`); Stages 6–10 exited 0. The other four required jobs (Ubuntu, Windows, macOS, Dependency Security Audit) passed. This is not a green full CI run.

Stage 4 workflow: [CI Run #2326](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47303710753)

Exact Stage 4 implementation commit: `b10f71ea58feeb2b10072e6191a55243be4169f6`.

## 3. Comparative results

| Capability / scenario | Postgres.js 4.2.0 | PostgreJS 3.17.1 | Evidence-qualified interpretation |
|---|---|---|---|
| Active query cancellation | PASS | PASS | Original operation settled with PostgreSQL cancellation; SQLSTATE `57014` observed in Stage 2 |
| Strict TLS primary connection | PASS | PASS | Tested against trusted CA and hostname verification |
| CancelRequest TLS prelude | PASS | PASS | SSLRequest observed and server TLS-acceptance response `S` recorded; successful cancellation also completed through hostssl-only endpoint |
| Concurrent cancellation isolation | PASS | PASS | Two sessions tested; cancellation of one did not disrupt the other; both were reusable |
| Transaction cancellation recovery | PASS | PASS | Canceled transaction was explicitly rolled back before reuse |
| Completion/abort race | PASS | PASS | 20 bounded rounds per driver; 6 fulfilled and 14 canceled; health query succeeded after every settlement |
| Queued query abort safety | PASS | PASS, with limitation | Aborted queued SQL did not execute after pool capacity was released |
| Immediate cancellation of pool-acquisition wait | PASS in tested queue case | FAIL in tested documented API path | Postgres.js query rejected with SQLSTATE `57014` while the reserved connection was still held. PostgreJS query remained pending during the bounded pre-release observation and rejected only after the held connection was released; its documented `Pool.acquire()` API exposes no direct AbortSignal for that wait. |
| Active backend termination | PASS | PASS | Active operation rejected; subsequent pooled query obtained a healthy session |
| Connection loss during cancellation | PASS | PASS | Original operation rejected; subsequent pooled query used a healthy session |
| Stage 5 P1 queue isolation | PASS in bounded fixture | NOT TESTED in Stage 5 | 12/12 B queries fulfilled after A cancellation; debug hook showed B dispatch only after A released the single Pool slot |
| Stage 5 P1 queued-B abort | PASS in bounded fixture | NOT TESTED in Stage 5 | B rejected with `57014` before A released Pool capacity; no B dispatch event and SQL marker remained absent |
| Stage 5 Pn same-connection pipeline case | PASS for PIPE-RACE-001 bounded schedule | NOT TESTED in Stage 5 | In 20/20 trials, debug hook recorded B dispatch on A's same connection before A abort; B fulfilled in all trials |
| Stage 5 PIPE-RACE-002 result-before-abort | PASS in bounded fixture | NOT TESTED in Stage 5 | A result was observed before abort; B fulfilled in 8/8 trials |
| Stage 5 PIPE-RACE-003 completion-boundary race | **FAIL** — P1 B canceled in 4/18; Pn B canceled in 5/18 | NOT TESTED in Stage 5 | B rejected with SQLSTATE `57014` under both `max_pipeline:1` and `max_pipeline:4`; `max_pipeline:1` alone does not prevent cross-query cancellation |
| Stage 6 PostgreJS P1 result-before-abort | NOT APPLICABLE | PASS — 8/8 | A and B used the same PID; B ran after A completed and the signal was aborted |
| Stage 6 PostgreJS P4 result-before-abort | NOT APPLICABLE | PASS — 8/8 | A and B used distinct PIDs; the signal-bearing Pool query did not share the pipelined backend |
| Stage 6 PostgreJS P1 completion-boundary | NOT APPLICABLE | PASS — 18/18 | A aborted with cause SQLSTATE `57014`; B fulfilled after A settled on the same backend |
| Stage 6 PostgreJS P4 completion-boundary | NOT APPLICABLE | PASS — 18/18 | A aborted with cause SQLSTATE `57014`; B was active on a distinct backend before abort and fulfilled in all trials |
| Stage 7 Postgres.js reserved acquisition | PASS — 20 repeated queue-abort/reacquire cycles | NOT TESTED | Documented `reserve().signal(signal)` promptly canceled queued reservations while capacity remained held; pre-abort rejected before acquisition |
| Stage 8 Postgres.js reserved-lease isolation | PASS — A canceled, B fulfilled on a distinct backend | NOT TESTED | Separate leases prevented A's cancellation from affecting B in the bounded strict-TLS fixture |
| Stage 9 Postgres.js reserved-lease stress | PASS — 50/50 isolation trials; 25 release/abort races without leaks | NOT TESTED | Saturated waiter cancellation was prompt; Pool recovered and leases were not leaked |
| Stage 10 Postgres.js request lifecycle | PASS — 12/12 settled; exactly-once release | NOT TESTED | Four active handlers had four distinct backend sessions; two signaled cancellations did not affect ten other requests; Pool recovered |
| Postgres.js shared Pool.query pipeline | **BLOCKED** — PIPE-RACE-003 fails under P1 and P4 | NOT TESTED | Do not use shared-pipeline topology for cancellation-sensitive identity lookups on the evidence available |
| Postgres.js per-request reserved-lease topology | PASS in bounded test-only Stages 7–10 | NOT TESTED | A viable architecture candidate for further adapter proof, not a production selection or readiness claim |

## 4. Findings and limitations

### 4.1 What the evidence supports

For these exact pinned versions and this CI fixture, both candidates demonstrated:
- active-query cancellation against PostgreSQL 16;
- verified TLS on primary candidate connections;
- TLS negotiation prelude observed on cancellation-triggered sockets, with successful cancellation through a TLS-required endpoint;
- cancellation isolation across concurrent sessions;
- safe observed recovery after transaction cancellation, completion races, backend termination, and connection loss;
- no execution of the aborted queued SQL in the tested pool-saturation scenario;
- Stage 5 Postgres.js P1 queue case: 12 bounded trials in which B fulfilled after A was canceled;
- Stage 5 P1 queued-B abort: rejection with SQLSTATE `57014` before A released Pool capacity, with no marker execution;
- Stage 5 Pn (`max_pipeline:4`): 20 bounded trials in which the documented Postgres.js debug callback recorded B dispatch on A's same connection before A abort; B fulfilled in all 20 trials. This is driver-level dispatch evidence, not packet-level capture;
- Stage 5 PIPE-RACE-002: A result observed before abort; B fulfilled in 8/8 trials;
- Stage 5 PIPE-RACE-003: B was canceled with SQLSTATE `57014` in 4/18 P1 and 5/18 Pn boundary trials in Run #2385; the finding reproduced in Run #2399 (5/18 P1 and 4/18 P4).
- Stage 6 PostgreJS 3.17.1: the documented Pool API passed result-before-abort (8/8 in both P1/P4) and completion-boundary isolation (18/18 in both P1/P4). P4 observer evidence showed A and B on different backend PIDs because a Pool query carrying an AbortSignal is excluded from the shared pipeline path.
- Stage 7 Postgres.js 4.2.0: documented `reserve().signal(signal)` promptly canceled a queued reservation while capacity remained held; pre-aborted reservation did not acquire a connection; 20 repeated abort/release/reacquire cycles passed.
- Stage 8: two independently reserved Postgres.js leases used distinct backend sessions; A canceled with SQLSTATE `57014`, B fulfilled, both leases remained healthy, and Pool capacity recovered.
- Stage 9: 50/50 concurrent A-cancel/B-complete trials passed; saturated Pool waiter abort was prompt; 25 release/abort races settled without leaked leases.
- Stage 10: 12 request handlers completed or canceled as signaled; four simultaneous active handlers used four distinct reserved backend sessions; only the two signaled active requests were canceled; all 12 leases were released exactly once; Pool recovered.
- Stages 7–10 were all re-executed successfully in CI Run `47324763948` on exact head `2fd54749719e84f435526abcbc54f9f46ecc0b56`; artifacts: Stage 7 `15836537097`, Stage 8 `15836958204`, Stage 9 `15837288095`, Stage 10 `15836532285`.

### 4.2 What the evidence does not establish

The evidence does not establish:
- suitability for the application's production adapter or its complete lifecycle;
- behavior across every supported platform, PostgreSQL version, network topology, proxy, or pool configuration;
- a proof that the observed boundary-race rates represent every timing, workload, or environment; the recorded failures are bounded but directly violate the tested isolation invariant;
- packet-level confirmation that PostgreSQL received B's query bytes before A completed; Stage 5 used the documented driver debug dispatch callback and same-connection correlation, not TLS decryption or packet capture;
- a documented and stable public cancellation contract beyond the exact package versions and APIs exercised;
- immediate interruption of PostgreJS's pool acquisition wait; Stage 6 did not retest or resolve this separate Option A gate;
- behavior of PostgreJS `Connection.query()` when application code manually shares one Connection; Stage 6 evaluates the documented `Pool.query()` path only;
- production operational characteristics, performance, memory behavior, or long-duration reliability;
- Resolver timeout enforcement. The approved numeric timeout budget remains unresolved;
- production adapter behavior through the actual INFINYX `PostgresHostPrincipalDirectory` and server composition; Stages 7–10 are isolated test harnesses, not the production adapter;
- production Pool sizing, queue fairness, latency, throughput, saturation behavior under representative workload, and long-duration reliability;
- root dependency selection, lockfile changes, runtime wiring, or server activation;
- independent audit approval or production readiness.


Pinned-source observation: in Postgres.js v4.2.0, `src/connection.js` Blob SHA `b212fcf3240900e19508294b486c0a15b7efed31` lines 658–692 routes cancellation of the currently active sent query through `cancelling(x)`, which delegates to `ready.cancel()` at lines 736–739. This source observation is consistent with the Stage 5 cross-query cancellation finding, but the behavioral CI evidence—not source inspection alone—is the basis for the candidate-gate failure.

Stage 3's proxy evidence records PostgreSQL's TLS-acceptance response `S` to SSLRequest; it is not a standalone packet-level proof of every aspect of TLS handshake internals. The successful cancellation over the hostssl-only endpoint with strict CA verification is corroborating evidence.

Stage 5 demonstrates a cross-query cancellation hazard at the completion boundary for Postgres.js 4.2.0 under both tested Pool configurations. B was canceled with SQLSTATE `57014` even with `max_pipeline:1`; this means the one-in-flight-query setting is not sufficient by itself to guarantee query-scoped cancellation.

## 5. Option A eligibility gate — initial evidence

The Founder approved immediate Pool-acquisition cancellation as a required policy in decision brief `DEC-PG-POOL-ABORT-001` (version 1.2). Against the existing Stage 4 test evidence:

- Postgres.js 4.2.0: **passes the tested immediate queued-query rejection case and reserved-lease acquisition-wait cancellation**. Stage 7 and Stage 10 used documented `reserve().signal(signal)` and observed queued reservation rejection while capacity remained held; Stage 10 repeated four queued cancellations in the request-lifecycle harness.
- PostgreJS 3.17.1: **does not pass the tested immediate-wait cancellation case**. The queued operation remained pending during the pre-release observation and rejected only after capacity was released.

This is a narrow candidate-gate result, not a selection. Postgres.js must still satisfy all other project-specific adapter, TLS, dependency, lifecycle, and operational gates. PostgreJS could only be reconsidered if a supported API or separately reviewed adapter-level queue mechanism meets Option A without undocumented internals or unsafe queue manipulation.

## 6. Neutral comparison — no driver selected

The evidence now distinguishes two Postgres.js topologies. The shared `Pool.unsafe()/Pool.query()` path remains BLOCKED: Stage 5 PIPE-RACE-003 reproduced under both P1 and P4, with unrelated B cancellation. The separately tested per-request reserved-lease topology passed bounded Stages 7–10 using documented `reserve().signal(signal)` and per-lease query cancellation. This is a credible architecture candidate for a production-adapter proof, not proof that the production adapter exists or is ready.

PostgreJS 3.17.1 passed the bounded documented Pool.query() isolation cases in Stage 6, but still fails the Founder-approved Option A requirement for prompt cancellation while waiting in its Pool acquisition queue. Therefore Postgres.js has a tested candidate topology that may satisfy the required cancellation semantics; PostgreJS does not yet have a demonstrated Option A path. No production driver is selected.

- Postgres.js 4.2.0 shared Pool-query/pipeline topology: BLOCKED. PIPE-RACE-003 failed under both `max_pipeline:1` and `max_pipeline:4`; in the latest run (47324763948), B was canceled in 5/18 P1 and 6/18 P4 completion-boundary trials, each with SQLSTATE `57014`. `max_pipeline:1` is not a mitigation.
- Postgres.js 4.2.0 per-request reserved-lease topology: bounded PASS. Stages 7–10 show prompt cancellation of queued `reserve().signal(signal)` calls, separate backend sessions for concurrent requests, isolation of active query cancellation, 50/50 stress isolation trials, 25 release/abort races without leaks, and a 12-request lifecycle with exactly-once lease release. This topology avoids sharing one backend session among concurrent cancellation-sensitive requests in the tested harness.
- The reserved-lease evidence does not clear the shared-pipeline failure or establish production readiness. It has not yet been implemented as the repository's concrete PostgresQueryable adapter or verified through the actual HTTP → Resolver → HostPrincipalDirectory → Postgres composition path. Pool capacity/fairness and production operational characteristics remain open.
- PostgreJS 3.17.1 passed Stage 6's documented Pool.query() isolation cases (8/8 result-before-abort and 18/18 completion-boundary under P1/P4), but Stage 4 did not demonstrate prompt cancellation of its Pool acquisition waiter. Option A remains unsatisfied for the tested documented API.
- Option A is a Founder-approved policy, not an optional product preference; this report does not waive it. The bounded Stage 7–10 Postgres.js result does not itself select a driver or production Pool configuration.
- No production dependency, driver, Pool setting, or runtime topology is selected by this report.

## 7. Required decision gates before production work

1. Confirm the required semantics for cancellation while waiting to acquire a pooled connection. If immediate acquisition cancellation is mandatory, document how each candidate meets it through a supported API.
2. Review exact-version public API guarantees, maintenance/support policy, licensing, dependency footprint, and compatibility with the repository's supported Node.js/PostgreSQL matrix.
3. Define adapter lifecycle requirements: ownership of connections, cancellation propagation, settlement before reuse, transaction rollback, pool shutdown, and error classification.
4. Obtain an explicit Founder decision selecting a candidate, if any.
5. Only after selection, prepare a separately scoped production-adapter implementation proposal and tests. Do not infer implementation authorization from this report.
6. Keep the Resolver timeout budget unresolved until an actual latency budget is supplied and approved.
7. Require independent audit of the exact implementation SHA before any protected-route activation; activation remains separately subject to Founder authorization.

## 8. Governance

This report is documentation only. It does not change application source, root dependencies, driver selection, runtime configuration, timeout values, or production behavior. It does not authorize merge, release, deployment, publication, tagging, or activation. PR #17 remains untouched and is not evidence for this candidate comparison.
