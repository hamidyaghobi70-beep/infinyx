# Core Engine v1 Release Candidate Readiness

Status: **NOT RELEASE-APPROVED**  
Scope: Core Engine v1 only. This checklist does not authorize a merge, tag, publication, deployment, or closure of Shutdown Timeout Contract v6.2.

## Candidate baseline

- Pull request: #128 (Draft)
- Branch: `fix/coreengine-bounded-module-shutdown-verify-2026-12-02`
- Base branch: `integration/infinyx-core-runtime-v1`
- Base SHA: `ef309b71d83a9de27df6202868ebf286f9b7288b`
- Latest verified candidate head before this decision-record commit: `2a468f0b6d5895084bd62a6172a3231ed9702a1f`
- Exact-head GitHub Actions run: [46851062308](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46851062308)
- Exact-head CI result: all four jobs completed successfully (Dependency Security Audit, macOS, Ubuntu, Windows).
- This checklist update will create a new candidate SHA and therefore requires another exact-head CI run.

The baseline above is an evidence snapshot. Any subsequent commit changes the candidate SHA and requires fresh exact-head CI evidence.

## Verified implementation and test evidence

- CoreEngine module cleanup has bounded stop-hook execution and phase-specific memory-drain timeout reporting.
- Guarded memory capabilities are revoked and admitted operations are drained before module cleanup is considered complete.
- Retry behavior joins in-flight cleanup rather than invoking the module stop hook a second time.
- Lifecycle regression tests cover stop requests during initialization and startup; the current contract rejects those requests with `INVALID_LIFECYCLE_TRANSITION` and requires the caller to retry after the transition completes.
- Process-isolated policy evaluator tests cover a non-cooperative evaluator, forced termination when SIGTERM is ignored, and waiting for process termination before reporting cleanup complete.
- Process integration tests cover real SIGINT/SIGTERM handling, repeated signals, IPC shutdown, and fatal process events.
- The exact-head CI run listed above passed all four required jobs.

These statements describe repository tests and CI evidence, not an independent security certification or production deployment test.

## Release gates — all must be resolved

- [x] Exact-head CI passed on the recorded candidate SHA.
- [x] Cross-platform CI jobs passed (Ubuntu, Windows, macOS).
- [x] Dependency Security Audit job passed.
- [x] Regression coverage exists for bounded cleanup, guarded-memory drain, lifecycle races, and process termination.
- [ ] Independent technical review completed and recorded.
- [ ] Independent security review completed and recorded.
- [x] Product owner accepts the current lifecycle contract: `stop()` during `initializing` / `starting` rejects with `INVALID_LIFECYCLE_TRANSITION`; callers retry after the transition completes. Decision recorded on 2026-12-02.
- [ ] Shutdown Timeout Contract v6.2 acceptance criteria are mapped to implementation, tests, and observed evidence; HOLD disposition is recorded by the authorized reviewers.
- [ ] Final review of rollback/retry behavior, deadline propagation, and process termination evidence is completed against the agreed Core Engine v1 acceptance criteria.
- [ ] Release notes, supported runtime/platform matrix, known limitations, and upgrade/rollback guidance are reviewed.
- [ ] Founder explicitly approves the specific candidate SHA for release.

## Explicit non-goals and restrictions

- This candidate is not the public INFINYX platform v1.
- Do not infer production readiness for authentication, authorization, tenant isolation, durable audit, deployment controls, or business-module operations.
- Agent tool execution remains unavailable; sensitive operations remain outside this release scope.
- Do not change package publication settings, create release tags, publish artifacts, merge, or deploy as part of this readiness checklist.
- Keep PR #128 in Draft until independent review and the required acceptance decisions are recorded.
- The Shutdown v6.2 HOLD remains open until its own acceptance and review requirements are satisfied.

## Decision record

2026-12-02 — Founder/product-owner decision: the existing reject-and-retry contract for `CoreEngine.stop()` during `initializing` or `starting` is accepted for Core Engine v1. The behavior remains intentionally non-queued; callers must retry after the active transition completes.

No independent PR reviews or inline review threads were present at the time of this update. Passing CI is necessary evidence, but is not a substitute for independent review, or release authorization.
