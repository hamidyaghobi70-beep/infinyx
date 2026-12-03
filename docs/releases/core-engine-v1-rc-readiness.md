# Core Engine v1 Release Candidate Readiness

Status: **NOT RELEASE-APPROVED**  
Scope: Core Engine v1 only. This checklist does not authorize merge, tag, publication, deployment, or closure of Shutdown Timeout Contract v6.2.

## Candidate and evidence baseline

- Pull request: [#128](https://github.com/hamidyaghobi70-beep/infinyx/pull/128) (Draft)
- Branch: `fix/coreengine-bounded-module-shutdown-verify-2026-12-02`
- Base branch: `integration/infinyx-core-runtime-v1`
- Base SHA: `ef309b71d83a9de27df6202868ebf286f9b7288b`
- F-01 remediation source SHA: `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d`; subsequent test-fixture correction is included in verified head `7ae5a1348e4c469412246b1078a1d971045433b9`.
- Verified PR head before this documentation refresh: `7ae5a1348e4c469412246b1078a1d971045433b9`.
- Exact-head CI run before this documentation refresh: [46909983126](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46909983126) — all four jobs succeeded. The subsequent docs-refresh head is being revalidated in run [46910475615](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46910475615).
- Ubuntu, Windows, and macOS completed type check, build, unit/API tests, Private Alpha runtime smoke test, and process lifecycle tests successfully.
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

- [x] Previous verified PR head `7ae5a1348e4c469412246b1078a1d971045433b9` passed all four CI jobs in run `46909983126`.
- [ ] Current docs-refresh PR head `345d0ecaee2e7cdd8a273f6a3fb2ab348936836c` must complete all four CI jobs in run `46910475615`.
- [x] Cross-platform CI passed on the verified candidate SHA before this documentation refresh; F-01 source baseline is `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d`; a subsequent test-fixture correction is present in `7ae5a1348e4c469412246b1078a1d971045433b9`.
- [x] Dependency Security Audit passed on previous verified head in run `46909983126`; current docs-refresh head is being revalidated in run `46910475615`.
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

2026-12-02 — Historical CI run 46858848286 on SHA `2a114fec40e3037f8be45bd06a1f024253c61dfd` is superseded by exact-head run `46909983126` on `7ae5a1348e4c469412246b1078a1d971045433b9`.


## F-01 follow-up evidence — 2026-12-02

- Haniyeh's report identified unbounded request traversal/copy in the in-process FailClosedPolicyEngine input path.
- The current candidate routes policy request snapshots through `snapshotBoundedPolicyData()` and fails closed on snapshot rejection.
- Regression tests cover string-size, aggregate-byte, depth, and container-entry limits and assert the policy evaluator is not invoked.
- Historical exact-head CI run `46894173064` on PR head `c1aa97703f4bcc8e4d9c20c53c5dd9d618a5cd21` is superseded by run `46909983126` on `7ae5a1348e4c469412246b1078a1d971045433b9`.
- Haniyeh re-review of SHA `8f4551d8bc1fbddc07f3d0e78a55ece04cc65b3d` has not yet been received. F-01 is pending independent re-review.


## Evidence refresh — 2026-12-02 (supersedes older CI snapshot)

- Verified PR head before this documentation-only refresh: `7ae5a1348e4c469412246b1078a1d971045433b9`.
- Exact-head workflow run [46909983126](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46909983126) passed all four jobs: Ubuntu, Windows, macOS, and Dependency Security Audit.
- Windows success includes the R08 fake-server fixture correction (`close()` and `closeAllConnections()`).
- The CI evidence is not native mobile validation, independent security approval, production readiness, or release authorization.
- Updating this document creates a new commit; rerun CI against the resulting PR head before designating a final candidate.


## Authoritative exact-head evidence update — 2026-12-02

This section supersedes earlier candidate-head and CI statements in this checklist.

- Exact PR head verified: `692c28b63c73b89904919a17ffb1c9b26be8d84e`.
- Exact-head GitHub Actions run: [46910854047](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46910854047) — all four jobs completed successfully: Ubuntu, Windows, macOS, and Dependency Security Audit.
- Ubuntu, Windows, and macOS each completed install, type check, build, unit/API tests, Private Alpha runtime smoke test, and process lifecycle tests successfully.
- Dependency Security Audit completed successfully.
- This verifies the exact PR head above only. Any later commit creates a new candidate SHA and requires fresh exact-head CI evidence.
- Independent Haniyeh and DeepSeek reviews remain outstanding; GitHub review metadata currently shows no submitted reviews or inline review threads.
- Shutdown Timeout Contract v6.2 HOLD, final rollback/concurrency review, release documentation, and explicit Founder approval for the final candidate SHA remain open.
- PR #128 remains Draft and unmerged. No merge, tag, publication, deployment, or release is authorized.


## Latest verified exact-head evidence — 2026-12-02

- Exact PR head before this readiness-document update: `32732028cbe0c39db7324a78d152438853e90dc1`.
- Exact-head CI run [46911138778](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46911138778) passed all four jobs: Ubuntu, Windows, macOS, and Dependency Security Audit.
- The three platform jobs passed dependency installation, type check, build, unit/API tests, Private Alpha runtime smoke test, and process lifecycle tests.
- This verifies the stated SHA only. The documentation commits now being made require fresh CI on the resulting final PR head.
- Independent Haniyeh and DeepSeek reviews, Shutdown Timeout Contract v6.2 disposition, lifecycle/rollback concurrency review, release documentation, and explicit Founder approval remain outstanding.
- PR #128 remains Draft and unmerged. No merge, tag, publication, deployment, or release is authorized.


## Current-head reconciliation — 2026-12-02

- The live PR #128 head at the start of this refresh is `2127269becf4e447837821605c513122b894d658`; older candidate-head and CI references above are historical.
- Workflow run [46913118863](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46913118863) was queued on that exact pre-refresh SHA when checked; it was not yet completed successfully.
- The latest completed successful CI run recorded before this check is [46909983126](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46909983126) on SHA `7ae5a1348e4c469412246b1078a1d971045433b9`. It does not validate subsequent commits.
- This documentation update creates a new commit, so a fresh exact-head CI run is required for the resulting PR head.
- Independent Haniyeh and DeepSeek reviews, Shutdown Timeout Contract v6.2 disposition, lifecycle/rollback concurrency review, release documentation, and explicit Founder approval remain outstanding.
- PR #128 remains Draft and unmerged. No merge, tag, publication, deployment, or release is authorized.
