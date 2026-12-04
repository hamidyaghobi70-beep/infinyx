# INFINYX Core — Private Alpha Release Readiness Gates

**Status: RELEASE READINESS PLAN — NOT APPROVED**  
**Decision authority:** Founder  
**As-of baseline:** `47850633d8612afbf86e3d5ede924e5b2a163d54`  
**Branch:** `remediation/core-release-hold-findings`

This checklist organizes evidence required before a future Private Alpha release decision. It is not a release approval, operational authorization, or claim that any finding is closed.

## 1. Release posture

**Current disposition: NO-GO / HOLD.**

The selected target is a Private Alpha using only trusted, reviewed in-process Handler and Policy Delegate code. Unknown, untrusted, or adversarial code must not execute inside the Runtime process. No sandbox or complete same-process isolation claim is permitted.

PR #17 remains OPEN / DRAFT / HOLD and must remain untouched unless the Founder explicitly changes that instruction. No merge, tag, release, publication, deployment, or Runtime activation is authorized.

## 2. Finding register

| Finding | Current status | Evidence required to change status |
|---|---|---|
| F-01 — Durable Audit Persistence | RUNTIME INTEGRATION CANDIDATE IMPLEMENTED; FOUNDER-SELECTED PATH RECORDED; HOST PROFILE OPEN; NOT PROVEN | Exact-head CI; startup failure and awaited intent/outcome/cancellation tests; verify selected path on persistent host volume plus filesystem/identity/permissions; backup/restore, retention, access and recovery profile; restart reconciliation workflow; independent audit |
| F-02 — Resource Capability / trust boundary | SCOPED — OPERATOR PROFILE DRAFT AND CODE-PATH EVIDENCE CANDIDATE; INDEPENDENT REVIEW PENDING | Review `docs/release/private-alpha-operator-trust-profile.md` against the exact release artifact; independently verify the host-only registration path and all transitive loading/configuration paths; retain the no-sandbox limitation; independent audit |
| F-03 — Drain deadline evidence | FOUNDER-SELECTED INITIAL BUDGET: 30,000 ms; SHARED HTTP+CORE DEADLINE IMPLEMENTATION VERIFIED BY CI AT `df405102e212424300a24cbbac1a6e37b4db8a06`; BENCHMARK VALIDATION OPEN — NOT PROVEN | Benchmark the selected 30,000 ms shared shutdown budget against representative profiles; freeze reproducible protocol and sample-size rationale; retain raw measurements and analysis; review evidence |
| F-04 — Error precedence | IMPLEMENTATION CANDIDATE; REVIEW PENDING | Verify exact four-code precedence and cause preservation at exact candidate SHA; deterministic regression tests; exact-head CI; independent review |

The Private Alpha trust-boundary decision narrows F-02's target. It does not itself close F-02.

## 3. F-01 SQLite work plan

The Founder selected file-backed SQLite as the persistence direction. The design is recorded in:

- `docs/engineering/f01-sqlite-audit-persistence-contract.md`

The existing `SQLiteVersionedMemoryStore` is a Memory adapter, not an Audit implementation. It must not be reused as proof of durable Audit semantics.

Required implementation evidence:
1. Dedicated append-only Audit schema and port, separate from Memory APIs.
2. Stable event ID and idempotent retry behavior.
3. Commit receipt returned only after successful transaction commit.
4. Explicit UNKNOWN outcome and read-back reconciliation after ambiguous commit.
5. Intent commit before handler invocation.
6. Outcome commit before successful result is returned.
7. No automatic handler replay when outcome persistence is uncertain.
8. Fail-closed admission when Audit storage is unavailable; no memory-only fallback.
9. Explicit error mapping preserving primary and Audit failures.
10. Restart, concurrency, lock, commit-acknowledgment-loss reconciliation, disk/write failure, rollback, backup/restore and retention evidence. The current test set covers restart/reopen, concurrency, lock ownership, insert rollback, and a simulated lost COMMIT acknowledgment; it does not yet prove disk-full behavior, backup/restore, or retention.
11. Documented local persistent filesystem, ownership, permissions, backup/restore owner, retention and access policy.

The Founder has authorized Runtime integration. The remediation branch now contains a candidate host-only Audit port injection, direct awaited intent/outcome/cancellation persistence, a dedicated SQLite composition root, required absolute `AUDIT_DB_PATH`, and a shutdown close hook after the protected-operation drain. The executor returns a sanitized `audit_unresolved` result when an append cannot be confirmed and does not automatically replay a Handler after an outcome failure. The optional-payload allowlist remains intentionally empty: only the typed event envelope is persisted.

The exact-head CI run is pending and must not be represented as green. The operator path/filesystem, service identity, permissions, backup/restore operations, retention, access roles, recovery owner, and restart reconciliation workflow remain unresolved. The isolated adapter's offline backup fixture is not proof of a live backup process. F-01 therefore remains OPEN / NOT PROVEN; this is a runtime integration candidate, not an accepted or closed control.

## 4. F-02 Private Alpha trust boundary

Acceptance evidence must demonstrate:
- Handler and Policy Delegate code is trusted, reviewed, and registered only through the approved internal path.
- No end-user or untrusted configuration path can inject arbitrary executable code.
- Operator documentation prohibits unknown/untrusted/adversarial in-process code.
- Runtime-controlled resources exposed to handlers remain subject to explicit capability contracts.
- Documentation and diagnostics do not claim a same-process sandbox, arbitrary-code containment, or complete isolation.

If untrusted execution becomes a requirement, it is outside this Private Alpha scope and requires a separately reviewed process/container boundary and restricted IPC design.

The operator-facing trust profile draft is recorded at `docs/release/private-alpha-operator-trust-profile.md`. Read-only source inspection found host-side pre-initialization registration, an execute-only module-facing port, no registration endpoint in the current HTTP app, and no evaluator-module selection in ordinary server configuration. These observations are candidate evidence only; they do not prove containment of arbitrary same-process code or close F-02. Independent exact-head review remains required.

## 5. F-03 benchmark gate

The execution protocol draft is recorded at `docs/release/f03-shutdown-budget-benchmark-protocol-draft.md` (Document ID `F03-BENCH-001`). It separates HTTP+Core drain from Module cleanup and defines workload profiles and measurement events. On 2026-12-04, the Founder selected a benchmark target of one Ubuntu Server 24.04 LTS Linux VM (2 vCPU, 4 GiB RAM, SSD-backed persistent storage, Node.js 24 LTS, one Runtime instance, no autoscaling) and baseline load points of 50 concurrent HTTP requests, 10 Policy evaluations, 10 Protected Handlers, and 10 child activities. These are benchmark target parameters, not verified deployment facts or proven supported capacity. Workload mix/arrival model, timeout/error budget, warm-up/window, randomization, statistical method, and host verification remain OPEN. The Founder selected the 30,000 ms shared HTTP+Core drain as a hard elapsed-time deadline from the first accepted shutdown request, with an explicit bounded timeout/blocker result at expiry if required work remains unresolved; Module cleanup is excluded. Benchmark verification of this behavior remains OPEN. The Founder selected a minimum of 30 independent runs for each profile P0–P6; adequacy for tail-percentile estimates remains OPEN. No benchmark is claimed to have run under this protocol.

**Founder decision (2026-12-04):** the initial Private Alpha shutdown budget is **30,000 ms (30 seconds)**, applied as one shared deadline from the first accepted shutdown request across HTTP drain and Core drain. The Founder further clarified that this is a **hard elapsed-time deadline** for the combined HTTP+Core drain attempt, not merely a target: if required work remains unresolved at expiry, the attempt must return an explicit bounded timeout/blocker outcome rather than wait indefinitely. HTTP drain receives only the remaining budget, and Core receives the same absolute deadline; no fresh 30-second window is granted. If required work remains unresolved at expiry, shutdown must report a bounded timeout/blocker outcome explicitly and keep the work tracked. Timeout is not proof of cancellation or settlement, and Module cleanup must not begin while required work remains unresolved. Module cleanup remains outside this 30-second HTTP+Core budget, which is not a guarantee of total process termination time. The candidate implementation captures one monotonic deadline and passes it through the HTTP/Core shutdown path. The exact candidate `df405102e212424300a24cbbac1a6e37b4db8a06` passed CI run `47392755910` (run #2544): Ubuntu, Windows, macOS, and Dependency Security Audit all succeeded, including type-check, build, unit/API tests, Private Alpha smoke, and process lifecycle tests. This verifies the implementation candidate and its CI test matrix, not a benchmark-validated SLO or proof that every workload will complete within the budget. Representative benchmark evidence and independent review remain open; F-03 is NOT CLOSED.

Do not describe the selected 30,000 ms budget as a validated operational default until the evidence below is complete.

**Founder-selected benchmark acceptance and repetition policy (2026-12-04):** Run at least **30 independent repetitions per profile P0–P6**. For P0–P5, any timeout in an otherwise valid run makes that run a failure. Failed runs remain included in attempted-run counts and timeout/failure rates; they must not be silently excluded or represented as successful latency samples. For P6, a controlled timeout is expected and must demonstrate the specified safe deadline-boundary behavior; report it as a safety outcome, not as a successful within-budget latency result. Invalid or incomplete runs must be separately enumerated with reasons. Thirty observations alone do not justify p95/p99 acceptance; report median/IQR and failure rates, and mark tail percentiles unavailable or exploratory unless a separately justified sample size supports them.

These selections define benchmark protocol parameters only. They do not authorize a benchmark run, close F-03, approve release, or authorize deployment/Runtime activation.

Before measurement, the responsible product/operations owner must define:
- shutdown-latency objective for each supported profile;
- acceptable timeout/error budget;
- workload arrival/concurrency model and representative operation/child-work mix;
- benchmark duration, warm-up, sample-size rationale, independent runs and statistical method;
- reproducible workload version/configuration and seed.

Retain raw observations, per-run identifiers, environment/runtime details, p50/p95/p99 only where sample volume supports them, uncertainty intervals, timeout/error rates, deviations and reviewer disposition. If the evidence is insufficient, report it as insufficient; do not infer an SLO.

## 6. F-04 error-precedence gate

The normative order is:
1. `POLICY_SHUTDOWN_FAILED`
2. `PROTECTED_OPERATION_SHUTDOWN_FAILED`
3. `POLICY_EVALUATION_DRAIN_TIMEOUT`
4. `PROTECTED_OPERATION_DRAIN_TIMEOUT`

Verify that:
- a rejection from `policy.shutdown()`, including a legacy `POLICY_RUNTIME_UNRESOLVED`, is surfaced as `POLICY_SHUTDOWN_FAILED`;
- only work still unsettled at the shared drain deadline produces `POLICY_EVALUATION_DRAIN_TIMEOUT`;
- the original rejection is preserved as `cause`;
- all concurrently observed blockers remain in immutable sanitized details;
- the current test injects all four blockers together and verifies the complete sorted order, immutable sanitized details, and cause-free public detail shape; explicit pairwise test cases have not been independently verified and remain a test-coverage follow-up.

## 7. Build, package and CI evidence

Before any release decision:
- Identify the exact candidate commit SHA and intended base SHA.
- Confirm the package's declared version, `private` flag, engines range, entry points, included files and package contents.
- Decide whether the artifact is private/internal only; do not infer public npm readiness.
- Run the full required CI matrix on the exact candidate SHA, including the required build, type-check, tests, smoke/lifecycle and dependency security checks.
- Record run IDs, job conclusions and artifact provenance. A previous SHA's green CI does not prove a later SHA is green.
- Check dependency/license/security notices and reproducible build provenance as applicable.

At this baseline, the package was previously observed as `private: true`, version `0.1.0`, Node `>=22.12`. Reconfirm those values on the final candidate SHA rather than treating historical observations as current evidence.

## 8. Independent review and decision record

For each finding, preserve:
- exact commit SHA and relevant Blob SHAs;
- acceptance criterion IDs;
- test commands and CI run IDs;
- raw benchmark and operational evidence where applicable;
- independent auditor's exact report and scope;
- unresolved exceptions and risk owner;
- Founder disposition.

An internal review must not be represented as independent assurance. No audit request is sent to Haniyeh unless the Founder explicitly asks.

## 9. Promotion checklist

A future release candidate may be considered only after all applicable evidence is complete:

- [ ] F-01 independently verified closed.
- [ ] F-02 Private Alpha trust-boundary evidence independently verified.
- [ ] F-03 operational deadline benchmark accepted against a predeclared SLO.
- [ ] F-04 exact error precedence independently verified.
- [ ] Package/artifact scope and distribution channel confirmed.
- [ ] Exact candidate SHA has all required CI checks green.
- [ ] Independent audit report identifies exact SHA and no unresolved release blocker.
- [ ] Founder records explicit release authorization.

Until then, disposition remains **NO-GO / HOLD**.

## 10. Governance

The remediation branch now includes an authorized Runtime integration candidate for F-01. It is not approved for release or operational activation. No merge, tag, release, publication, deployment, Runtime activation, or Production use is authorized. PR #17 remains OPEN / DRAFT / HOLD and untouched.


## F-01 operator readiness reference

The F-01 operator checklist is tracked in `docs/engineering/f01-sqlite-private-alpha-operator-readiness.md`. The Founder selected `/var/lib/infinyx/private-alpha/audit.sqlite` as the target Audit DB path on 2026-12-04. The directory, persistent volume/mount, owner identity, permissions, backup cadence, retention, access roles, and recovery criteria still require deployment verification and operational decisions.
