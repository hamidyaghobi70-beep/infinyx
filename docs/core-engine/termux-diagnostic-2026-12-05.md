# Termux Core Engine Diagnostic — 2026-12-05

## Scope

This note records a single direct diagnostic execution of the built Core Engine on the user's private Termux environment. It is evidence from one run, not a change to engine behavior, a replacement for the test suite, or a deployment approval.

## Environment

- Platform: Android
- Architecture: ARM
- Node.js: v24.17.0
- Runtime: Termux
- Repository baseline: `release/core-engine-b01-baseline`
- Baseline commit: `a518923bff9be305a0862c83920c4233dcf84070`
- Executed artifact: built `dist/core/process-isolated-policy-engine.js` and child runner
- Evaluator fixture: `test/fixtures/policy-evaluator-fixture.mjs`

## Direct execution

A direct Node.js script instantiated `ProcessIsolatedPolicyEngine` with the fixture module URL and `timeoutMs: 1000`. It called `evaluateDetailed` with a deadline 800 ms in the future and recorded lifecycle callback timestamps relative to the start of the script.

| Lifecycle event | Elapsed time |
| --- | ---: |
| `CREATED` | 28.8 ms |
| `AUTHORIZING` | 34.5 ms |
| `RUNNING` | 462.9 ms |
| `AUTHORIZED` | 473.6 ms |
| `FINALIZING` | 474.2 ms |
| `TERMINAL` | 505.6 ms |

Observed result:

- Outcome: `COMPLETED`
- Total elapsed time reported by the script: 509.7 ms
- The evaluator's deadline-context fixture returned an allow decision.

## Interpretation and limitations

- This run demonstrates that the built process-isolated evaluator completed one direct execution on this Termux/Android ARM environment within the supplied 800 ms deadline.
- It does **not** establish that the deadline test is consistently reliable, that all Core Engine tests pass, or that the runtime is production-ready.
- The Vitest suite previously reported 384 passing tests and 1 failing test out of 385. The failing test was `ProcessIsolatedPolicyEngine > passes the bounded deadline to the child evaluator`, which returned `TIMED_OUT` instead of the expected `COMPLETED`.
- The difference between the direct run and Vitest remains unexplained. No root cause has been established and no code or test change is proposed by this diagnostic note.
- A single successful timing sample is not a substitute for repeatability testing.

## Status

Diagnostic evidence recorded. Keep the remaining Vitest failure open for investigation. This note does not authorize public exposure, deployment, or changes outside the approved Core Engine scope.
