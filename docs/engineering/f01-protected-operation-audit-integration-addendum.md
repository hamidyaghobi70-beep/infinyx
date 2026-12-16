# F-01 — Protected Operation Executor Integration Addendum

**Status: RUNTIME INTEGRATION CANDIDATE IMPLEMENTED — CI VERIFICATION PENDING; NOT APPROVED**  
**Scope:** Private Alpha; trusted, reviewed in-process Handler and Policy Delegate code only  
**Parent contract:** `docs/engineering/f01-sqlite-audit-persistence-contract.md`  
**Implementation candidate:** branch `remediation/core-release-hold-findings`, candidate head at integration snapshot `e7bfaf4af2cc28495ee1f1e28166bac599c2e86f`

This addendum records the Audit integration design and the authorized implementation candidate. It does not constitute independent approval or authorize merge, release, deployment, or activation.

## 1. Verified current code path

At the inspected source blobs:

- `src/core/protected-operation-executor.ts` — blob `2cb7e8d80c19f8ef54463dd7a62b1d77e4e3e96d`
  - `publishLifecycleEvent()` calls `events.publish(...).catch(() => undefined)`; persistence/delivery failure is swallowed.
  - After policy allow, `execute()` creates an `operationId`, inserts an `ActiveInvocation`, emits `protected-operation.intent` without awaiting it, then invokes the Handler in the same execution path.
  - Handler success/failure emits an unawaited outcome event, then returns `executed` / `failed`.
  - The active invocation is removed in `finally`, regardless of lifecycle-event publication success.
- `src/core/core-engine.ts` — blob `870d22d5bbc9abada138185eaf2f1eef1c0635e2`
  - The composition root constructs `ProtectedOperationExecutor` with a private lifecycle `EventBusPort`, defaulting to `InMemoryEventBus`.
  - No dedicated Audit persistence port is passed to the executor.
- `src/core/contracts.ts` — blob `c1edc84b3afcc20ea538f7957cdc9a1334b060a4`
  - `ProtectedOperationResult` currently has only `executed`, `denied`, and `failed` variants.
- `src/core/core-error.ts` — blob `205054688d6c6ff4077d2a2d4fc7a097102744a4`
  - The Core error union has no Audit-persistence-specific code.

These facts mean the existing EventBus is a correlation/notification mechanism, not the durable Audit acknowledgement boundary.

## 2. Proposed integration boundary

Add a host-only `AuditPersistencePort` to the Core composition boundary and inject it directly into `ProtectedOperationExecutor`. Do not expose it through `ModuleContext`, `ProtectedOperationPort`, Handler context, or the ordinary module-facing EventBus.

The EventBus may remain for non-authoritative notifications and diagnostics. It must not be used as evidence that an Audit record committed. A lifecycle EventBus publication failure must not mask or replace an Audit persistence result.

The Audit adapter owns:
- stable event ID allocation before each append attempt;
- schema/allowlist validation;
- SQLite transaction and commit receipt;
- idempotent retry and read-back reconciliation;
- explicit failure classification;
- a single-writer lifecycle and close operation.

The executor owns:
- the operation lifecycle and stable `operationId`;
- the rule that Handler admission follows a confirmed intent receipt;
- the rule that a terminal result follows a confirmed outcome receipt;
- retention of unresolved in-flight state until the relevant append/reconciliation work settles;
- preserving the Handler result/error separately from any Audit failure.

## 3. Required execution sequence

1. Complete caller validation and Policy authorization as today.
2. Allocate `operationId` and stable intent `eventId`; register the active invocation before any Handler code can run.
3. Await Audit append for `protected-operation.intent`.
4. Invoke the Handler only after a confirmed commit receipt. If intent append is failed or UNKNOWN, do not invoke the Handler and return a non-success result that identifies the operation and Audit failure state.
5. Capture the Handler's success value or normalized failure. Do not persist raw input, output, credentials, or arbitrary exception objects.
6. Allocate a stable outcome `eventId` and await Audit append for the terminal outcome.
7. Return `executed` only after a confirmed successful outcome receipt. Return the ordinary Handler-failed result only after a confirmed failed-outcome receipt.
8. If outcome append is failed or UNKNOWN after the Handler has run, return a distinct unresolved Audit result with the same `operationId`; never automatically replay the Handler. Reconcile using the same outcome `eventId`.
9. Remove the active invocation only after the terminal Audit state is confirmed or an explicitly represented unresolved state has been retained by the host's recovery mechanism. Never silently discard an unresolved append.

## 4. Result and error semantics to settle before implementation

The current public result union is too small to express the post-side-effect uncertainty safely. The implementation proposal should add a dedicated discriminated result for Audit uncertainty, conceptually:

- `status: "audit_unresolved"`
- `operationId`
- `phase: "intent" | "outcome" | "cancellation"`
- `auditState: "failed" | "unknown"`
- a bounded, sanitized failure code/category

This is a conceptual shape, not an approved API. It must not contain raw database errors or event payloads.

A separate Core error code may be useful for host-level startup/health reporting, but it must not be inserted into the shutdown blocker precedence list merely because it concerns persistence. In particular:

- F-04's four normative shutdown blocker codes and their precedence remain unchanged.
- `AUDIT_PERSISTENCE_UNRESOLVED` is an operation/audit-state classification, not a shutdown blocker and not a replacement for `POLICY_SHUTDOWN_FAILED`, `PROTECTED_OPERATION_SHUTDOWN_FAILED`, `POLICY_EVALUATION_DRAIN_TIMEOUT`, or `PROTECTED_OPERATION_DRAIN_TIMEOUT`.
- If Handler execution fails and outcome persistence also fails, preserve both facts independently: the Handler outcome is failed, while its Audit record is unresolved. Do not collapse the two into a generic Handler failure.
- If an intent append fails before Handler admission, no Handler error exists; the Handler must remain uninvoked.

## 5. Cancellation and shutdown interaction

Abort listeners are synchronous notification points; they cannot await SQLite I/O. They should synchronously capture the cancellation cause and enqueue/launch a stable cancellation append through the host-owned Audit writer. The active invocation must remain tracked while its terminal audit work is pending.

The existing drain waits for active invocations. The proposed integration should keep an invocation active until its terminal Audit outcome has either been confirmed or explicitly represented as unresolved. This naturally makes the in-flight operation's audit completion part of that invocation's settlement.

Do not silently expand or rewrite the normative shutdown error precedence. Before implementation, verify that:
- the shared monotonic drain deadline still has one authoritative owner;
- timeout classification continues to use the existing F-04 precedence;
- a failed cancellation append is surfaced as unresolved Audit state, not misreported as a new shutdown blocker;
- Audit storage close ordering is specified separately and does not create an unbounded shutdown wait;
- no new protected operation is admitted while the Audit subsystem is unavailable.

If multiple cancellation causes occur, retain the existing immutable cancellation provenance. Each distinct persisted cancellation fact needs a stable event identity and idempotent append semantics. The exact policy for coalescing multiple causes into one event versus separate events must be finalized before implementation; do not silently drop later causes.

## 6. Startup, health, and recovery

- Core must not enter the state in which protected operations can execute unless the dedicated Audit store has opened and passed its readiness checks.
- No in-memory fallback is permitted.
- If storage becomes unavailable after startup, close protected-operation admission. Existing operations retain their IDs and must expose unresolved audit state if their required append cannot be confirmed.
- On restart, reconciliation uses persisted event IDs and operation IDs. It must not infer that a Handler did or did not perform an external side effect solely from a missing outcome row.
- A post-side-effect missing outcome remains an explicit uncertainty requiring operator/application-level reconciliation; do not automatically rerun it.
- Read/reconciliation access is host-only and separately authorized. No module or Handler gets raw database access.

## 7. Additional acceptance tests mapped to executor behavior

| ID | Scenario | Required result |
|---|---|---|
| E01 | Intent append is delayed | Handler has not started before the receipt resolves |
| E02 | Intent append rejects | Handler invocation count remains zero |
| E03 | Intent append returns UNKNOWN | Handler invocation count remains zero; same event ID is reconciled |
| E04 | Intent receipt succeeds | Handler starts exactly once with the registered operation ID |
| E05 | Handler succeeds; outcome receipt succeeds | Caller receives executed result only after receipt |
| E06 | Handler fails; failed-outcome receipt succeeds | Caller receives failed result after receipt |
| E07 | Handler performs side effect; outcome append rejects | Caller receives audit_unresolved; no Handler replay |
| E08 | Handler fails and outcome append rejects | Handler failure and Audit uncertainty remain separately observable |
| E09 | Cancellation occurs while Handler is active | Cause is captured synchronously; append is tracked; operation does not settle before terminal audit disposition |
| E10 | Audit store fails during runtime | New operation admission closes; no in-memory fallback |
| E11 | Audit append fails while shutdown drain is active | Existing F-04 timeout precedence remains unchanged |
| E12 | Process restarts after uncertain COMMIT | Same event ID is reconciled; no blind new ID or Handler replay |
| E13 | EventBus notification fails but Audit commit succeeds | Durable Audit result remains authoritative; notification failure does not erase it |
| E14 | Audit commit succeeds but process exits before caller receives result | Restart reconciliation finds the stable event; no claim of exactly-once external side effects |

All tests must run against the exact candidate SHA and record Node and SQLite versions. E14 must be documented as an at-least-once/uncertain caller-observation boundary: durable audit cannot by itself guarantee exactly-once external side effects.

## 8. Open design decisions (must be resolved before code)

1. Exact discriminated result shape and compatibility strategy for existing callers.
2. Whether startup opens and verifies Audit storage before Core initialization, and which host owns that lifecycle.
3. How Audit writer failure changes readiness/admission atomically.
4. Cancellation event granularity and coalescing semantics.
5. How unresolved post-side-effect operations are retained and exposed after process restart.
6. Bounded close behavior and its relationship to the existing shutdown deadline.
7. Operator path, filesystem, backup/restore, retention, access, and recovery profile.

## 9. Governance

This addendum is a design proposal only. It does not authorize implementation or tests that modify runtime behavior. The separate SQLite Audit persistence contract remains **ARCHITECTURE DRAFT — NOT APPROVED**. F-01 remains OPEN.

F-02 remains scoped to trusted, reviewed in-process Private Alpha code; no sandbox or arbitrary-code isolation claim is permitted. F-03 remains open pending an explicit latency objective and representative benchmark. F-04 implementation remains pending independent review of its exact candidate SHA.

PR #17 must remain OPEN / DRAFT / HOLD and untouched. No Haniyeh request is sent. No merge, release, tag, publication, deployment, Runtime activation, or Production use is authorized.


## 10. Runtime integration implementation snapshot

**Candidate head:** `e7bfaf4af2cc28495ee1f1e28166bac599c2e86f`  
**Verification:** CI run `47383283685` was queued when this snapshot was recorded; no test-pass claim is made.

The following candidate changes are present on the remediation branch:

- `src/core/contracts.ts`: adds the sanitized `audit_unresolved` protected-operation result with operation ID, event ID, phase, failure state/code, and optional handler outcome.
- `src/core/core-engine.ts`: accepts a host-only `AuditPersistencePort` and passes it directly to the executor. It is not exposed through module context or handler capabilities.
- `src/core/protected-operation-executor.ts`: persists intent before Handler admission; persists terminal outcome before returning; serializes cancellation appends ahead of terminal outcome; retains active invocation until queued Audit work settles. An intent failure prevents Handler invocation. An outcome/cancellation failure returns `audit_unresolved`; the Handler is never automatically replayed.
- `src/core/private-alpha-core.ts`: creates the dedicated SQLite writer and registers its close hook with Core shutdown, after the protected-operation drain.
- `src/server.ts` and `src/core/config.ts`: the active server composition now requires an absolute `AUDIT_DB_PATH`; SQLite opens before HTTP startup, and there is no in-memory fallback.
- `test/core/protected-operation-audit.integration.test.ts`: adds end-to-end SQLite composition, delayed intent acknowledgement, intent failure, uncertain outcome, and cancellation persistence-failure tests.
- `.github/workflows/ci.yml`: supplies a runner-local temporary Audit database path to the Private Alpha runtime smoke test.

The ordinary EventBus remains best-effort notification only. It is not used as the durable Audit acknowledgement boundary. Audit records currently contain only the typed envelope and an empty payload, consistent with the intentionally empty optional-payload allowlist.

### Remaining F-01 gaps

- CI for the exact candidate must complete successfully; the queued run is not evidence of success.
- The absolute database path is now required by configuration, but the Founder/operator must still select the actual persistent filesystem, service identity, permissions, free-space alert, backup/restore profile, retention, access roles, and recovery owner.
- Existing backup evidence is an offline closed-database copy fixture only. It does not prove a live backup procedure or scheduled operations.
- The adapter's host-only read method exists, but no operator-facing restart reconciliation workflow or recovery procedure is approved.
- Audit close is performed during module cleanup after the existing drain barrier; bounded close-timeout behavior has not been independently specified or measured.
- Independent review of this exact candidate SHA remains pending.

F-01 therefore remains **OPEN / NOT PROVEN**. This implementation snapshot is not a release approval. The repository remains **NO-GO / HOLD** until all applicable gates, exact-head CI, operational decisions, and independent review are complete.
