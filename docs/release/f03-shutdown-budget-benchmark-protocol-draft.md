# F-03 Shared Shutdown Budget — Benchmark Protocol Draft

**Document ID:** F03-BENCH-001  
**Status:** BENCHMARK PROTOCOL DRAFT — NOT APPROVED  
**Branch:** `remediation/core-release-hold-findings`  
**Candidate implementation:** `df405102e212424300a24cbbac1a6e37b4db8a06`  
**Selected initial budget:** 30,000 ms  
**Scope:** HTTP drain + Core drain only

## 1. Purpose and decision boundary

This protocol defines how to collect reproducible evidence for the Founder-selected 30,000 ms shared shutdown budget. It does not assert that the budget is an accepted SLO, and it does not authorize deployment, runtime activation, release, or a production load test.

The candidate implementation captures one monotonic deadline when shutdown is first requested. HTTP drain receives only the remaining time, and the same absolute deadline is passed to `CoreEngine.stop()`.

**Explicit exclusion:** Module cleanup is outside this 30,000 ms deadline under the current ENG-002 contract. Benchmark reports must not label the 30,000 ms value as a bound on total process termination or Module cleanup.

A benchmark can validate performance characteristics of a specified candidate and workload. It cannot replace exact-head CI, independent review, operational readiness, or Founder release authorization.

## 2. Preconditions — must be frozen before measured runs

The benchmark owner must complete and approve this section before collecting decision-grade measurements. No values are inferred by this draft.

| Parameter | Required declaration | Current status |
|---|---|---|
| Shutdown-latency objective | One hard 30,000 ms deadline from the first accepted shutdown request for the combined HTTP+Core drain attempt; at expiry, return an explicit bounded timeout/blocker outcome if required work remains unresolved. Module cleanup is excluded. | FOUNDER-SELECTED — benchmark verification OPEN |
| Timeout/error budget | Acceptable frequency of drain deadline expiry for each workload profile | OPEN |
| Supported host profile | Ubuntu Server 24.04 LTS; one Linux VM; 2 vCPU; 4 GiB RAM; SSD-backed persistent storage; Node.js 24 LTS; one Runtime instance; no autoscaling. Founder-selected benchmark target; actual deployment/host support must be verified before operational claims. | FOUNDER-SELECTED BENCHMARK TARGET — HOST VERIFICATION OPEN |
| Workload capacity | 50 concurrent HTTP requests; 10 concurrent Policy evaluations; 10 active Protected Handlers; 10 active child activities. Founder-selected benchmark load points, not yet proven supported capacity. | FOUNDER-SELECTED BENCHMARK TARGET — CAPACITY VALIDATION OPEN |
| Workload mix | Relative proportions and service-time distributions for each operation type | OPEN |
| Arrival model | Open-loop or closed-loop schedule, burst shape and arrival rate | OPEN |
| Sample-size rationale | Independent run count and statistical precision rationale | FOUNDER-SELECTED MINIMUM: 30 independent runs per profile; tail-percentile precision remains OPEN |
| Warm-up and measurement window | Exact durations and reset criteria | OPEN |
| Randomization | Generator version, seed and deterministic input schedule | OPEN |
| Statistical method | Confidence/uncertainty interval method and treatment of censored observations | OPEN |
| Acceptance authority | Named operational reviewer and Founder disposition | OPEN |

Do not begin decision-grade measurement while any required declaration is open. A preliminary exploratory run, if separately authorized, must be labelled exploratory and must not be used to accept the budget.

**Founder selection (2026-12-04):** The host profile and benchmark load points above are selected as the baseline for F-03 evidence. This selection authorizes recording them as benchmark parameters only; it does not certify that an existing deployment meets them, establish supported production capacity, approve a benchmark run, or authorize deployment/runtime activation.

## 3. Candidate and environment identity

Every run must record:

- Exact Git commit SHA and relevant source/test Blob SHAs.
- Exact benchmark harness SHA, generator version and dependency lockfile SHA.
- CI run ID or controlled host run ID.
- OS, architecture, CPU model/allocated quota, memory limit, storage type, Node.js and package-manager versions.
- Container/VM configuration, process limits, environment variables relevant to runtime behavior, and background load.
- Workload profile ID, seed, schedule, concurrency and operation mix.
- Wall-clock timestamps for traceability and monotonic durations for elapsed-time measurement.

CI runner results are useful for regression detection but are not automatically representative of the intended Private Alpha host. The final report must distinguish CI measurements from measurements on the declared supported host profile.

## 4. Workload profiles

Use the following profiles. Their numeric concurrency, rates, operation mix and service-time distributions must be filled from the supported-host declaration in §2; this protocol does not invent them.

| Profile | Workload before shutdown | Shutdown behavior to measure |
|---|---|---|
| P0 — Idle | No in-flight HTTP requests, policy evaluations, handlers or child activities | Baseline shutdown overhead |
| P1 — HTTP drain | In-flight requests held at controlled points in the request lifecycle | Time for HTTP drain and remaining Core budget |
| P2 — Core policy drain | Representative policy evaluations, including cooperative and slow-but-settling evaluations | Core drain duration and deadline behavior |
| P3 — Protected handlers | Representative active handlers with controlled settlement times | Cancellation-to-settlement and Core drain duration |
| P4 — Child activities | Representative child work associated with active operations | Child-activity drain and Core deadline behavior |
| P5 — Mixed supported load | Declared realistic mix of HTTP, policy, protected handlers and child activities | End-to-end shared HTTP+Core drain under supported load |
| P6 — Deadline boundary | Controlled work that intentionally remains unresolved beyond the shared deadline | Deadline enforcement, stable error classification, admission remains closed, and Module cleanup does not begin |

P6 is a safety/behavior verification profile, not a successful-latency sample. Its expected outcome is a bounded drain attempt that reports the appropriate blocker and does not perform unsafe cleanup. Do not count it as a successful completion within 30 seconds.

## 5. Measurement definitions

Use monotonic timestamps from the same process clock for elapsed-time calculations.

- **T0 — shutdown requested:** the first accepted shutdown request, immediately before the shared deadline is captured.
- **T_HTTP — HTTP drain complete:** the HTTP server close/drain promise settles, or the HTTP portion exhausts the remaining shared budget.
- **T_CORE — Core drain complete/blocked:** Core drain settles successfully or returns its bounded failure at the shared deadline.
- **T_DRAIN — shared drain elapsed:** elapsed time from T0 to the HTTP+Core drain terminal observation.
- **T_CLEANUP — Module cleanup duration:** record separately when available; it is outside the shared budget and must not be added to or silently folded into T_DRAIN.

Primary metric: `T_DRAIN = T_CORE - T0`.

Also record:
- HTTP drain duration and remaining budget handed to Core.
- Core drain duration and remaining budget at Core entry.
- Deadline expiry count and rate, with numerator and denominator.
- Shutdown error code and all observed blockers.
- Whether admission remained closed after timeout.
- Whether Module cleanup was correctly withheld when drain was unresolved.
- Event-loop delay and actual host load during each run.
- Process exit time as a separate descriptive metric, never as proof that Module cleanup is bounded by 30 seconds.

## 6. Required correctness checks

Every measured profile must be paired with correctness assertions. A low latency result is invalid if the runtime violates shutdown safety.

1. Exactly one immutable monotonic deadline is captured for a shutdown attempt.
2. HTTP drain receives only the remaining budget.
3. Core receives the same absolute deadline; it must not receive a fresh 30-second window.
4. HTTP drain plus Core drain do not intentionally exceed the shared deadline, allowing only documented timer/scheduler measurement tolerance.
5. A drain timeout does not reopen admission.
6. A protected handler or policy evaluator still unsettled at deadline remains tracked; timeout does not imply cancellation or settlement.
7. Module cleanup does not begin while required work remains unresolved.
8. No handler or policy evaluation is replayed by a later observation attempt.
9. Concurrent shutdown callers observe the same in-progress shutdown attempt according to the runtime contract.
10. The reported error code and retained causes/blockers match the approved precedence contract.

Any correctness failure invalidates that run for performance acceptance and must be reported as a failed run, not discarded as an outlier.

## 7. Statistical reporting

For every profile and host class, report:

- Number of attempted, valid, failed and censored runs.
- Median and interquartile range.
- p90/p95/p99 only when the predeclared sample-size rationale supports those estimates.
- Uncertainty intervals and the exact statistical method.
- Deadline-expiry and other error rates as numerator/denominator.
- Full raw observations, including outliers; do not silently trim or discard observations.
- Per-run IDs, seeds, environment and workload configuration.
- Any deviations, retries, harness failures or environmental interruptions.

Do not claim that a percentile is supported merely because a tool can calculate it. If the sample is too small or observations are not independent, label the percentile unavailable or exploratory.

### Founder-selected repetition and failure accounting (2026-12-04)

- Minimum sample: **30 independent runs for each profile P0–P6**. This is a minimum run-count selection, not proof that 30 samples provide adequate statistical precision for every metric.
- For P0–P5, **any timeout in an otherwise valid run makes that run a failed run** under the selected acceptance rule. Failed runs remain visible in the attempted-run denominator and failure/timeout rates; they must not be silently dropped. Do not treat a failed run as a successful latency observation.
- P6 is the deadline-boundary safety profile: a controlled timeout is expected. Its result is judged by the required safe behavior and correctness assertions, and is reported as a safety-test outcome rather than a successful within-budget latency sample.
- Invalid or incomplete runs must be reported separately with explicit reasons. They must not be hidden or silently reclassified as valid successes.
- With only 30 independent observations, p95/p99 estimates are generally not sufficiently supported for acceptance. Report median and IQR for valid latency observations, alongside all failure counts/rates; mark p95/p99 unavailable or exploratory unless a separately justified sample size and statistical method support them.

The 30-run minimum and the above failure-accounting rules are Founder-selected benchmark parameters. They do not authorize execution of the benchmark or establish F-03 as passed.

## 8. Acceptance decision

The benchmark owner must compare results to the predeclared objective and timeout/error budget from §2.

The 30,000 ms budget may be recommended for acceptance only if:

- All required supported workload profiles have valid evidence on the declared host profile.
- Correctness checks in §6 pass.
- Deadline-expiry and error rates meet the predeclared limits.
- Statistical precision is adequate under the predeclared method.
- No unsafe cleanup, untracked work, replay, or admission reopening is observed.
- Raw data and run metadata are retained and independently reproducible.

If criteria are not met, report **NOT ACCEPTED / INCONCLUSIVE** with the evidence and a bounded recommendation. Do not silently adjust the budget or create a new target from observed results. Any changed budget requires a separate explicit Founder decision and a repeat of the affected evidence.

## 9. Required evidence package

The final package must include:

1. This protocol's exact revision and Blob SHA.
2. Candidate source SHA and exact CI run IDs.
3. Frozen §2 declarations.
4. Harness source, version, configuration and seed.
5. Raw per-run results and environment manifests.
6. Analysis script/source and generated summary.
7. Failed, invalid and censored run register with reasons.
8. Correctness assertion results and logs.
9. Independent reviewer report tied to exact protocol and candidate SHAs.
10. Founder decision: ACCEPT, REVISE, or INCONCLUSIVE.

## 10. Founder-selected shutdown behavior (2026-12-04)

The Founder confirmed the following interpretation for the selected 30,000 ms shared HTTP+Core drain budget:

- The budget is one shared deadline measured from the first accepted shutdown request; HTTP drain and Core drain do not receive separate fresh 30-second windows.
- **Hard-deadline meaning:** 30,000 ms is the hard elapsed-time limit for the combined HTTP+Core drain attempt, measured from the first accepted shutdown request. It is not merely a target or percentile objective. At expiry, if required work remains unresolved, the attempt must produce an explicit, bounded timeout/blocker result; it must not wait indefinitely for that work.
- If required work remains unresolved when the shared deadline expires, shutdown must report a bounded timeout/blocker outcome explicitly.
- Unresolved work must remain tracked; timeout must not be treated as proof of cancellation, settlement, or permission to discard the work.
- Module cleanup must not begin while required work remains unresolved.
- Module cleanup remains outside the 30,000 ms shared HTTP+Core budget. The budget is not a guarantee of total process termination time.

This records the Founder-selected behavior and acceptance intent. It does not establish that the behavior has passed benchmark validation, does not authorize a benchmark run, and does not approve release or Runtime activation. The implementation and tests must be checked against these assertions during the evidence phase.

## 11. Current disposition

**F-03 remains OPEN / NOT PROVEN.**

The candidate shared HTTP+Core deadline implementation passed its recorded CI matrix at `df405102e212424300a24cbbac1a6e37b4db8a06` (run `47392755910`). That evidence verifies the tested implementation and CI checks; it is not representative-host benchmark evidence and does not establish an operational SLO.

This protocol is **BENCHMARK PROTOCOL DRAFT — NOT APPROVED**. No benchmark has been run under this protocol. No request has been sent to Haniyeh. No merge, tag, release, publication, deployment, or Runtime activation is authorized or claimed.
