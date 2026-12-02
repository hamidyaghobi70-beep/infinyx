# Core Engine v1 Release Candidate Readiness

Status: **NOT RELEASE-APPROVED**  
Scope: Core Engine v1 only. This checklist does not authorize merge, tag, publication, deployment, or closure of Shutdown Timeout Contract v6.2.

## Candidate and evidence baseline

- Pull request: [#128](https://github.com/hamidyaghobi70-beep/infinyx/pull/128) (Draft)
- Branch: `fix/coreengine-bounded-module-shutdown-verify-2026-12-02`
- Base branch: `integration/infinyx-core-runtime-v1`
- Base SHA: `ef309b71d83a9de27df6202868ebf286f9b7288b`
- Current source-code SHA: `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d` (includes F-01 remediation and regression tests).
- Current PR head at this evidence snapshot: `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d`.
- Prior baseline CI runs listed below apply only to their stated historical SHAs; they are not exact-head evidence for this candidate.
- Exact-head CI run: [46893886992](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46893886992) — Ubuntu, Windows, and Dependency Security Audit succeeded; macOS remained queued at last inspection.
- Ubuntu and Windows completed type check, build, unit/API tests, Private Alpha runtime smoke test, and process lifecycle tests successfully.
- Independent review package: [core-engine-v1-independent-review-package.md](./core-engine-v1-independent-review-package.md)

Any subsequent commit, including documentation-only changes, requires a fresh exact-head CI run before it can be called the final candidate.

## Verified implementation and test evidence

- CoreEngine module cleanup has bounded stop-hook execution and phase-specific memory-drain timeout reporting.
- Guarded memory capabilities are revoked and admitted operations are drained before module cleanup is considered complete.
- Retry behavior joins in-flight cleanup rather than invoking a successfully completed module stop hook a second time.
- Lifecycle regression tests cover stop requests during initialization and startup; the accepted contract rejects those requests with `INVALID_LIFECYCLE_TRANSITION` and requires callers to retry after the transition completes.
- Product owner explicitly accepted this reject-and-retry lifecycle contract for Core Engine v1 on 2026-12-02.
- Process-isolated policy evaluator tests cover a non-cooperative evaluator, forced termination when SIGTERM is ignored, and waiting for process closure before reporting cleanup complete.
- Process integration tests cover real SIGINT/SIGTERM handling, repeated signals, IPC shutdown, and fatal process events.

These are repository test and CI observations, not an independent security certification or production deployment test.

## Release gates — all must be resolved

- [ ] Exact-head CI completed successfully on `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d` across Ubuntu, Windows, macOS, and Dependency Security Audit; current run is `46893886992` (macOS was queued at last inspection).
- [ ] Cross-platform CI passed on the exact current candidate SHA. Historical cross-platform passes do not satisfy this gate.
- [x] Dependency Security Audit passed on exact current candidate SHA in run `46893886992`.
- [x] Regression coverage exists for bounded cleanup, guarded-memory drain, lifecycle races, process termination, and bounded policy input snapshots (F-01 remediation).
- [ ] Independent technical review completed and recorded.
- [ ] Independent security review completed and recorded.
- [x] Product owner accepts the current lifecycle contract: `stop()` during `initializing` / `starting` rejects with `INVALID_LIFECYCLE_TRANSITION`; callers retry after the transition completes. Decision recorded on 2026-12-02.
- [ ] Shutdown Timeout Contract v6.2 acceptance criteria are mapped to implementation, tests, and observed evidence; HOLD disposition is recorded by authorized reviewers.
- [ ] Final review of rollback/retry behavior, deadline propagation, and process termination evidence is completed against agreed Core Engine v1 acceptance criteria.
- [ ] Release notes, supported runtime/platform matrix, known limitations, and upgrade/rollback guidance are reviewed.
- [ ] Founder explicitly approves the specific final candidate SHA for release.

## Explicit non-goals and restrictions

- This candidate is not the public INFINYX platform v1.
- Do not infer production readiness for authentication, authorization, tenant isolation, durable audit, deployment controls, or business-module operations.
- Agent tool execution remains unavailable; sensitive operations remain outside this release scope.
- Do not change package publication settings, create release tags, publish artifacts, merge, or deploy as part of this checklist.
- Keep PR #128 Draft until independent reviews and required acceptance decisions are recorded.
- Shutdown v6.2 HOLD remains open until its own acceptance and review requirements are satisfied.

## Decision record

2026-12-02 — Founder/product-owner decision: the existing reject-and-retry contract for `CoreEngine.stop()` during `initializing` or `starting` is accepted for Core Engine v1. The behavior remains intentionally non-queued; callers must retry after the active transition completes.

2026-12-02 — Exact-head CI run 46858848286 completed successfully on candidate SHA `2a114fec40e3037f8be45bd06a1f024253c61dfd`: Ubuntu, Windows, macOS, and Dependency Security Audit all passed. GitHub PR review metadata showed zero submitted reviews and zero review threads at the time of this update. Passing CI is necessary evidence, not a substitute for independent review or release authorization.


## F-01 follow-up evidence — 2026-12-02

- Haniyeh's report identified unbounded request traversal/copy in the in-process FailClosedPolicyEngine input path.
- The current candidate routes policy request snapshots through `snapshotBoundedPolicyData()` and fails closed on snapshot rejection.
- Regression tests cover string-size, aggregate-byte, depth, and container-entry limits and assert the policy evaluator is not invoked.
- Exact-head CI run `46893886992`: Ubuntu and Windows verification jobs and Dependency Security Audit succeeded; macOS was queued at last inspection. Do not mark the exact-head cross-platform gate complete until macOS succeeds.
- Haniyeh re-review of SHA `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d` has not yet been received. F-01 is pending independent re-review.
