# Core Engine v1 Release Gate Matrix

Status: **NOT RELEASE-APPROVED**  
Purpose: Consolidate the evidence and outstanding decisions required before a Core Engine v1 release.  
Scope: Core Engine v1 release candidate only. This document does not authorize merge, tag, publication, deployment, or release.

## Evidence baseline

- Repository: `hamidyaghobi70-beep/infinyx`
- Candidate PR: [#128](https://github.com/hamidyaghobi70-beep/infinyx/pull/128) — observed open and Draft on 2026-12-03.
- Candidate branch: `fix/coreengine-bounded-module-shutdown-verify-2026-12-02`
- Candidate source SHA inspected: `7dad740422988adeee696a7942f1cfe68766cadc`
- Exact-SHA workflow run observed: [46913485323](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/46913485323), completed with conclusion `success`.
- The run metadata observed here identifies one workflow named `CI`; this alone does not establish that every release gate or every required platform/security job is satisfied.
- Review metadata for PR #128 returned zero submitted reviews and zero review threads at the time of inspection.

All evidence is SHA-specific. Any later commit requires fresh verification against the resulting exact head.

## Gate matrix

| ID | Release gate | Current disposition | Required evidence / closure condition |
|---|---|---|---|
| RG-01 | Exact candidate identity | PARTIAL | Record the final candidate SHA, base SHA, PR, and release scope. Recheck immediately before approval. |
| RG-02 | Cross-platform CI | PARTIAL / REVERIFY | Obtain successful exact-head results for every required platform job (Ubuntu, Windows, macOS) and confirm install, type check, build, unit/API tests, runtime smoke tests, and process lifecycle tests. |
| RG-03 | Dependency security audit | PARTIAL / REVERIFY | Obtain a successful security-audit result on the same final candidate SHA. |
| RG-04 | Independent technical review | OPEN | Receive a separate, evidence-based review identifying exact SHA, inspected paths, findings, test gaps, residual risks, and disposition. |
| RG-05 | Independent security review | OPEN | Receive a separate security review covering trust boundaries, hostile inputs, resource exhaustion, cancellation, process lifecycle, and capability revocation. |
| RG-06 | F-01 bounded policy-input remediation re-review | OPEN | Obtain independent re-review of the bounded snapshot remediation and its regression tests on the exact source SHA. |
| RG-07 | Shutdown Timeout Contract v6.2 | HOLD / OPEN | Locate the authoritative v6.2 normative contract; map each requirement to implementation, tests, and observed evidence; obtain the required authorized HOLD/acceptance disposition. Do not infer criteria from summaries. |
| RG-08 | Lifecycle, rollback, retry, and concurrency | OPEN | Complete final review against the accepted Core Engine v1 lifecycle decision, including partial startup rollback, repeated/concurrent stop, deadline propagation, and retry after partial cleanup. |
| RG-09 | Process termination / containment limits | OPEN RISK | Resolve or explicitly disposition process-containment requirements (including descendant processes and OS-specific behavior). A kill request is not proof that a process tree has exited. See [Issue #29](https://github.com/hamidyaghobi70-beep/infinyx/issues/29). |
| RG-10 | Release documentation | OPEN | Review release notes, supported runtime/platform matrix, known limitations, upgrade guidance, and rollback guidance. |
| RG-11 | Product scope and non-goals | DOCUMENTED / VERIFY | Confirm the release remains Core Engine v1 only; do not infer public platform readiness, production authz, tenant isolation, durable audit, deployment controls, or Agent tool availability. |
| RG-12 | Final owner authorization | OPEN | Obtain explicit approval naming the exact final candidate SHA and the permitted release action. |

## Known decisions and constraints

- The product owner accepted the v1 behavior that `CoreEngine.stop()` during `initializing` or `starting` rejects with `INVALID_LIFECYCLE_TRANSITION`; callers retry after the active transition completes. This is a deliberate reject-and-retry contract, not queued shutdown.
- PR #128 must remain Draft until independent reviews and release gates are resolved.
- Passing CI is evidence of the jobs that actually ran; it is not independent security certification, production validation, or release authorization.
- Process isolation is not equivalent to a general OS sandbox.
- No merge, release tag, package publication, deployment, or closure of Shutdown Timeout Contract v6.2 is authorized by this matrix.

## Related records

- [Core Engine v1 RC readiness checklist](../releases/core-engine-v1-rc-readiness.md)
- [Core Engine v1 independent review package](../releases/core-engine-v1-independent-review-package.md)
- [Process containment issue #29](https://github.com/hamidyaghobi70-beep/infinyx/issues/29)
- [Independent review issue #5](https://github.com/hamidyaghobi70-beep/infinyx/issues/5)

## Update protocol

1. Recheck the live PR head and exact-head CI before changing any gate to PASS.
2. Cite the exact commit SHA, workflow run, review, issue decision, or document supporting each status change.
3. Keep UNKNOWN distinct from PASS; missing evidence is not a pass.
4. Do not close a gate based only on an earlier SHA or an unverified narrative.
5. Record the reviewer/decision authority and date for each accepted risk or exception.
