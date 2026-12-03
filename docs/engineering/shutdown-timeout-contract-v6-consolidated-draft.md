# INFINYX Shutdown Timeout Contract
## v6-aligned consolidated draft

**Document status:** DRAFT — NOT APPROVED  
**Authority:** Founder review required; Haniyeh independent final audit required  
**Architecture baseline:** v6 (last authorized architecture generation)  
**Document identity:** Consolidated shutdown contract draft; this is not a v7/v8 architecture release  
**Source clarification:** No authoritative document named “Shutdown Timeout Contract v6.2” was created or designed. No text in this draft is represented as previously approved v6.2 wording.  
**Purpose:** One consolidated, reviewable specification based on the v6 architecture baseline, INFINYX-ENG-002, the existing R0.1.0 resilience architecture, and observed Core Engine v1 code/tests.  
**Implementation status:** ENG-002-scoped source and unit-test changes are present on PR #17. Exact-head GitHub Actions run `47159140026` on PR head `36186056cf52505e40f557e8fa4c27706aa8db0a` succeeded on Ubuntu, Windows, and macOS: dependency installation, typecheck, build, unit/API tests, private-alpha runtime smoke tests, process lifecycle tests, and dependency security audit all passed. This is test-execution evidence, not full acceptance: 46 of 57 matrix cases have execution-verified test evidence; 11 remain NOT PROVEN and independent Haniyeh audit remains pending. This draft remains unapproved and authorizes no runtime activation, merge, release, tag, publication, or deployment.

---

## 1. Authority, precedence, and interpretation

1. Founder retains final authority over architecture approval, implementation authorization, operational authorization, merge, release, and deployment. These are separate decisions.
2. The v6 architecture baseline is the last authorized architecture generation for this work. This draft does not create a v7 or v8 architecture.
3. There is no official Shutdown Timeout Contract v6.2 source document. The phrase “v6.2” in earlier PR notes or discussions is not evidence that such a document existed. Those references must not be treated as an authoritative source or a missing-document blocker.
4. INFINYX-ENG-002 is a proposed technical contract, not an implementation authorization. Its 57 acceptance cases are specification criteria, not evidence that implementation or tests exist or pass.
5. INFINYX-RESILIENCE-ARCH-001-R0.1.0 supplies general reliability principles: bounded timeouts, dependency mapping, retry/replay safety, idempotency, and recovery evidence. It does not define the detailed CoreEngine shutdown protocol.
6. Where this draft makes a more specific shutdown rule than the general resilience architecture, the shutdown-specific rule controls for this scope, subject to Haniyeh review and Founder approval.
7. Any behavior not proven by repository evidence is marked proposed, unverified, or a gap. No architecture statement is evidence of implementation.
8. This draft remains DRAFT — NOT APPROVED until Haniyeh's independent audit is recorded and Founder explicitly approves the exact document revision.

## 2. Scope

This contract defines the Core Runtime shutdown boundary for:
- CoreEngine lifecycle admission closure;
- protected-operation handlers already admitted;
- policy evaluations and delegate shutdown;
- registered child activities;
- the shared drain timeout and its monotonic clock;
- module dependency order and cleanup eligibility;
- cleanup failure, rollback, retry, and idempotency boundaries;
- shutdown diagnostics and stable error semantics;
- acceptance criteria traceable to all 57 INFINYX-ENG-002 cases.

This contract does not define or authorize:
- a general operating-system sandbox for same-process JavaScript;
- forceful termination of non-cooperative code;
- durable exactly-once execution or financial transaction guarantees;
- automatic replay of an operation with an unknown external outcome;
- production deployment, external service failover, or business continuity runbooks;
- a general recovery action after partial shutdown-initiation failure;
- a globally bounded duration for the entire stop() call, including module cleanup.



## 2.1 Process-level ServerRuntime boundary

The CoreEngine contract does not replace the existing v6 process-level ServerRuntime sequence. The inspected v6 source awaits an in-flight startup promise if a signal arrives during initialize/start; drains the HTTP server first; uses a default HTTP drain timeout of 10,000 ms; closes remaining HTTP connections if that timeout expires; then invokes core.stop(); and invokes process exit once. The HTTP timeout is a separate process-level connection-drain timeout. It MUST NOT be conflated with protectedOperationShutdown.drainDeadlineMs or used as evidence that protected-operation drain or module cleanup is bounded. This records the existing interface boundary and does not authorize changing ServerRuntime.

## 3. Normative terms

- **MUST / MUST NOT:** required / prohibited for conformance.
- **SHOULD:** expected unless a documented exception is reviewed.
- **DRAIN:** wait for already-admitted work and its registered dependents to settle; it does not forcibly terminate JavaScript.
- **Drain observation:** a bounded wait over existing tracked work. It is not a new shutdown initiation or operation retry.
- **Shutdown initiation:** the one-time action that closes admission and requests cancellation/shutdown from executor and policy paths.
- **Unknown outcome:** the system cannot establish whether an operation's external side effect occurred. Unknown outcome is not success, failure, or permission to replay.
- **Cleanup:** module stop hooks and release of module-owned capabilities after the drain barrier is satisfied.
- **Rollback:** cleanup invoked after initialization or startup fails.
- **Idempotent cleanup:** repeating a cleanup hook does not duplicate external effects, or the hook reconciles prior effects before continuing. This property must be demonstrated by the module owner; it is not implied by this document.

## 4. Lifecycle and shutdown-coordinator states

CoreEngine lifecycle states and shutdown-coordinator states are distinct.

### 4.1 CoreEngine lifecycle

The v6 CoreEngine lifecycle vocabulary is exactly: created, initializing, initialized, starting, running, stopping, stopped, and failed. 'unresolved' is not a CoreEngine lifecycle state. The accepted v1 behavior remains: stop() during initializing or starting rejects with INVALID_LIFECYCLE_TRANSITION; the caller may call stop() after the active transition completes. Queued shutdown intent is not required for this compatibility stage. Drain-pending and recovery conditions belong exclusively to the internal shutdown coordinator.

The proposed shutdown coordinator MUST keep admission closed once shutdown starts. A drain timeout MUST NOT reopen the engine. Per ENG-002, the public CoreEngine lifecycle remains 'stopping' during drain timeout and sticky recovery; only successful cleanup may transition it to 'stopped'.

### 4.2 Shutdown-coordinator states

| State | Meaning | Permitted next action |
|---|---|---|
| INITIATION_FAILED | A shutdown initiation call failed or may have partially applied side effects | Enter RECOVERY_REQUIRED; retain evidence |
| DRAIN_PENDING | Initiation succeeded, but one or more tracked handlers/evaluations/children did not settle by the deadline | Observation-only stop call with a fresh observation deadline |
| DRAIN_COMPLETED | All required tracked work settled and terminal bookkeeping completed | Evaluate cleanup eligibility |
| RECOVERY_REQUIRED | Sticky blocker caused by failed/partial shutdown initiation | Observation and diagnostics only; no cleanup or implicit retry |
| CLEANUP_ELIGIBLE | Drain completed, no sticky recovery blocker, and final monotonic deadline check passed | Begin dependent-safe cleanup |
| CLEANUP_IN_PROGRESS | Module cleanup is executing in dependency-safe order | Join in-flight cleanup; do not invoke duplicate hooks |
| CLEANUP_FAILED | A module cleanup hook or module-owned resource drain failed after cleanup became eligible | Preserve dependencies and failed records; explicit cleanup retry only under §10 |
| STOPPED | All required cleanup completed successfully | Terminal success |

DRAIN_PENDING, RECOVERY_REQUIRED, and CLEANUP_FAILED are not synonyms:
- DRAIN_PENDING means work remains pending after otherwise successful initiation.
- RECOVERY_REQUIRED means the initiation boundary itself is no longer safe to repeat without a separately approved Recovery Contract.
- CLEANUP_FAILED means the drain barrier succeeded, but one or more cleanup actions failed. It does not automatically become RECOVERY_REQUIRED.

## 5. Timeout contract

### 5.1 Configured value

The proposed configuration key is protectedOperationShutdown.drainDeadlineMs.

- Unit: integer milliseconds.
- Provisional default when the property is absent: **30,000 ms**.
- Accepted range: finite safe integer from **1 through 2,147,483,647 ms**, inclusive.
- The default is provisional, not validated production policy. It MUST NOT be described as evidence-backed until representative benchmark evidence, a predeclared shutdown-latency objective, and the required reviews exist.
- An absent property selects the provisional default. An own property explicitly present with value undefined is invalid; it is not omission.
- Zero, negative, fractional, NaN, either Infinity, null, out-of-range values, and non-number values MUST be rejected before the engine enters running.
- Invalid configuration MUST fail closed with PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID; admission remains closed and no unbounded fallback is allowed.

### 5.2 Clock and deadline

1. At the synchronous start of shutdown, compute one absolute deadline from a monotonic clock, such as performance.now() + drainDeadlineMs.
2. The same absolute deadline governs the concurrent observation of:
   - admitted handler settlement;
   - registered child-activity settlement;
   - underlying policy-evaluation settlement;
   - delegate-shutdown completion, unless an independently documented termination guarantee is accepted.
3. Handler drain and policy drain MUST begin in the same synchronous shutdown-start turn. One path MUST NOT wait for the other before starting.
4. The deadline MUST NOT be restarted when one path settles. A single attempt has one budget, not sequential timeout windows. Runtime configuration changes after lifecycle enters running MUST NOT mutate the active attempt's captured absolute deadline.
5. Wall-clock changes MUST NOT affect the monotonic deadline.
6. Immediately before cleanup eligibility, compare the monotonic clock to the absolute deadline. Timer delivery alone is insufficient. If the deadline has elapsed, cleanup MUST NOT begin in that attempt even if the timer callback was delayed.
7. A drain timeout ends the caller's bounded wait; it does not terminate a handler, evaluator, child task, or delegate.
8. A later observation-only attempt may use a fresh wait deadline over the same retained work, but MUST NOT re-initiate shutdown or replay work.

### 5.3 Deadline scope limitation

The drain deadline bounds only the protected-operation/policy/child drain barrier. It does **not** establish a globally bounded stop() duration or a timeout for module cleanup. A separate module-cleanup timeout and recovery contract would be required before claiming that the entire shutdown operation is time-bounded.

PR #128-specific source at head `267a1d59a6aa0ebc581a6d3eadc4d2edb140c7cb` passes its deadline into module cleanup and memory-drain phases. That behavior is not the PR #17 base: the PR #17 base `core-engine.ts` blob is `4f46ce69af6f8e8b364a2aa086116b5a645d9921`, and it has no ENG-002 shared drain deadline implementation. The current PR #17 head implements the ENG-002 drain-only deadline. Do not attribute PR #128 cleanup-timeout behavior to PR #17 or silently expand ENG-002: §5.3 and ENG-002 §7 explicitly exclude module cleanup from this drain deadline.

## 6. Deterministic shutdown order

Every concurrent caller while one shutdown attempt is in progress MUST receive the exact same Promise object. After a drain-only attempt rejects and settles, a later observation may create a new stop Promise but MUST reuse retained operation/evaluation/child records and MUST NOT re-initiate shutdown. This rule also applies when the initialized-module set is empty: the zero-module path MUST execute the full admission-close, initiation, drain, and blocker-evaluation protocol.

Shutdown MUST follow this order:

1. **Close CoreEngine admission synchronously.** Transition out of running and make the authoritative CoreEngine lifecycle predicate deny all new admissions.
2. **Initiate executor shutdown synchronously.** Close executor admission and request cooperative cancellation of all admitted handlers. Preserve the existing invocation ID and cancellation provenance.
3. **Initiate policy shutdown synchronously in the same start-of-stop turn.** Stop new policy intake and request cancellation of in-flight evaluations. Do not await executor shutdown before initiating policy shutdown, or vice versa.
4. **Capture synchronous initiation failures.** A synchronous throw from one initiation path MUST be captured as that path's failed result and MUST NOT prevent the other path from being attempted. Partial side effects count as initiation failure.
5. **Drain concurrently.** Observe handler, child, policy-evaluator, and delegate-shutdown completion against the same absolute monotonic deadline.
6. **Retain unresolved records.** Timeout or cancellation request MUST NOT remove an unsettled invocation/evaluation/child from its owning registry.
7. **Evaluate blockers.** If any drain remains unresolved, enter DRAIN_PENDING. If any initiation failed or may have partially applied side effects, enter RECOVERY_REQUIRED.
8. **Check cleanup eligibility.** Cleanup is permitted only if every required drain has proven settlement, terminal bookkeeping is complete, no RECOVERY_REQUIRED blocker exists, and the final monotonic deadline check passes.
9. **Clean up modules.** Use dependent-first order (reverse topological startup order), respecting unresolved dependents.
10. **Complete.** Enter STOPPED only after all required cleanup succeeds. A failed cleanup enters CLEANUP_FAILED and MUST be reported.

### 6.1 Module dependency ordering

If module B depends on module A:
- A MUST initialize/start before B.
- B MUST stop/clean up before A.
- Cleanup MUST NOT proceed to A while B remains pending, cleaning, or failed.
- The dependency graph MUST be validated before lifecycle execution; unknown dependencies and cycles are errors.
- A successful dependent cleanup removes that dependent from the pending cleanup set. A failed dependent keeps its dependencies protected.
- When multiple independent modules are eligible, deterministic ordering MUST be retained and documented; no dependency edge may be violated.

The current ModuleRegistry resolves dependencies before dependents for startup, and CoreEngine walks the initialized-module list in reverse while blocking cleanup of dependencies with unresolved dependents. This is code evidence of the current ordering mechanism, not proof of all proposed shutdown invariants. The additional dependent-cleanup guard observed on PR #128 is PR-specific and MUST NOT be attributed to the v6 baseline without exact-v6 source evidence.

## 7. In-flight operation contract

### 7.1 Admission and identity

1. An operation is admitted only after an Allow decision and a final lifecycle/cancellation check.
2. The final check, active-registry insertion, and handler invocation MUST occur without an intervening await.
3. Register the invocation before calling handler code.
4. Each admitted invocation receives one unique operationId. The stable registered definition uses operationDefinitionId. They MUST NOT be conflated. The same operationId MUST be carried through handler context, lifecycle events, Audit Intent, Audit Outcome, and reconciliation lookup for that invocation. Durable audit storage may remain a separate subsystem, but correlation is mandatory.
5. Keep operationId stable across cancellation, timeout, late settlement, and reconciliation.
6. A separately authorized new operation invocation receives a new operationId. A later stop() observation is not a new invocation.
7. A late Allow result after admission closes MUST be denied; it MUST NOT start a handler.

### 7.2 Cancellation and settlement

- Caller, parent, and Runtime-shutdown cancellation are competing causes, not separate invocations.
- Preserve the first accepted cancellation cause as the immutable primary cause. Record later distinct causes as provenance; do not overwrite the primary cause.
- AbortSignal is cooperative. It is a request, not proof of termination.
- Handler records remain active until the underlying handler promise settles and terminal bookkeeping completes.
- A handler rejection is an operation outcome. Once it has settled and bookkeeping is complete, it does not by itself prevent safe cleanup.
- A timeout MUST NOT imply that external side effects did not occur.
- No module-owned resource may be released while an admitted handler or registered child can still use it.

### 7.3 Child activities and detached work

1. Work that can use Runtime-owned resources or affect an operation's outcome MUST be awaited by the handler or registered with a Runtime-owned child-activity registry before it can outlive handler control flow. Every asynchronous capability that can outlive the current call MUST register with its owning Runtime before it starts or schedules work; registration failure MUST deny the start. Capability handles MUST be scoped to the owning operation/tenant/runtime and closed when that scope ends. The same register-before-start, scope, revocation, and drain rules apply to policy evaluators and delegates.
2. Child registration MUST happen before scheduling/invoking the child.
3. A child record remains until actual settlement and terminal bookkeeping.
4. Parent handler completion does not prove child completion.
5. The drain barrier includes all registered children.
6. A timeout, AbortSignal, or wrapper Promise.race result does not remove a child record.
7. Runtime-owned resources MUST be exposed through scoped capabilities if the Runtime claims capability mediation. Raw resource handles MUST NOT escape through supported adapters.
8. Same-process JavaScript can still access ambient APIs and create unmanaged work. This contract does not claim that a TypeScript interface, lint rule, Worker thread, or in-process adapter is an operating-system sandbox. Untrusted/adversarial code requires a separately reviewed process/container isolation boundary; absent that boundary, untrusted execution is prohibited.

## 8. Policy evaluation contract

1. Pending policy evaluations are distinct from admitted handlers and are tracked by the policy shutdown path.
2. Policy shutdown MUST stop new evaluations and request cancellation of current evaluations.
3. The underlying delegate evaluation remains tracked until it actually settles, including when the wrapper's cancellation race has already returned Deny.
4. Delegate shutdown completion proves evaluator termination only if the delegate contract explicitly guarantees it and a deterministic test proves that guarantee.
5. A late Allow after shutdown begins MUST fail the final admission check.
6. If policy evaluation or delegate shutdown remains unresolved at the deadline, module cleanup is blocked.
7. A policy shutdown initiation/delegate shutdown failure is an initiation failure and sets RECOVERY_REQUIRED; later stop() calls are observation-only.
8. Policy evaluation drain timeout and policy shutdown failure use different stable error codes.

## 9. Retry, replay, and idempotency

### 9.1 Protected operations

- No automatic retry or replay of a protected handler is permitted by this contract.
- An unresolved or unknown external outcome MUST NOT trigger blind replay.
- operationId is an invocation correlation identifier, not a durable idempotency key.
- The current in-memory object-identity duplicate suppression is not durable replay protection and does not provide exactly-once semantics.
- Any durable idempotency, outbox, transaction, or reconciliation guarantee requires a separate persistence-backed contract and evidence.

### 9.2 Shutdown initiation

- Executor shutdown initiation, policy shutdown initiation, and delegate shutdown initiation are each attempted once per shutdown lifecycle.
- After a drain-only timeout with no initiation failure, a later stop() call may perform observation only over the same retained records.
- After any initiation throw, rejection, or known partial side effect, enter sticky RECOVERY_REQUIRED.
- Later stop() calls MUST NOT re-invoke the failed initiation, even if visible promises later settle.
- No retry of a failed initiation is allowed until a separate Recovery Contract is explicitly reviewed and approved by architecture/security and Founder.
- Such a Recovery Contract must reconcile prior side effects, prove safe resumption/idempotency, preserve records, and prevent duplicate terminal bookkeeping.

### 9.3 Module cleanup hooks

Module cleanup has a separate explicit-retry rule:
- No automatic retry inside one cleanup attempt.
- At most one in-flight cleanup promise per module.
- If a hook succeeds, it MUST NOT be invoked again during the same lifecycle, including when a later resource-drain phase fails.
- If a hook fails and settles, it remains pending and may be retried only by a later explicit cleanup/stop call.
- A retry MUST target only failed/pending modules; successful siblings MUST NOT rerun.
- A later caller encountering a still-running timed-out hook MUST join/observe the same in-flight cleanup promise, not start a duplicate hook.
- Cleanup hooks SHOULD be idempotent or provide reconciliation for partial external side effects. The runtime cannot infer idempotency from a Promise rejection.
- This explicit cleanup retry policy does not clear or override a sticky RECOVERY_REQUIRED shutdown-initiation blocker.

## 10. Rollback and cleanup failure

### 10.1 Initialization/startup rollback

1. If initialization or startup fails, preserve the original failure as the primary cause.
2. Roll back modules that entered initialization/started lifecycle, including the module whose hook failed after it may have partially allocated resources.
3. Execute rollback in dependent-first order.
4. Do not clean up a dependency while an unresolved dependent remains.
5. Report rollback failures alongside the original initialization/startup failure; do not silently replace the original cause.
6. A rollback failure enters CLEANUP_FAILED. The runtime MUST NOT claim a clean rollback.
7. A later explicit cleanup attempt may retry only failed/pending hooks under §9.3; it must not repeat successful hooks.

### 10.2 CLEANUP_FAILED

CLEANUP_FAILED means a cleanup action failed after cleanup became eligible. It is not DRAIN_PENDING and is not automatically RECOVERY_REQUIRED.

- Preserve the failed module state and dependency protection.
- Preserve successful cleanup records so successful hooks are not repeated.
- Preserve the original error/cause in a sanitized report.
- Require an explicit later retry decision; never retry automatically.
- If the cleanup hook may have partially affected an external system, require module-specific idempotency or reconciliation before retry.
- Do not transition to STOPPED until every required cleanup action has succeeded.

### 10.3 In-flight cleanup timeout

If a cleanup hook exceeds a caller's wait bound but remains in flight, retain its original promise and module record. A later caller must observe that same promise. It must not invoke the hook a second time while the original attempt is unresolved.

No global module-cleanup timeout value is established by this draft. The drain deadline MUST NOT be represented as a module-cleanup deadline.

## 11. Error semantics

Public stop() remains Promise<void> for compatibility. Success resolves void. Any unresolved drain, initiation failure, recovery-required state, or cleanup failure rejects. Callers branch on stable codes, not message text.

### 11.1 Proposed stable codes

| Code | Meaning | Cleanup permitted? |
|---|---|---|
| PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID | Explicit drain deadline configuration is invalid | No |
| POLICY_SHUTDOWN_FAILED | Policy/delegate shutdown initiation or execution failed | No |
| PROTECTED_OPERATION_SHUTDOWN_FAILED | Executor shutdown initiation failed or may have partially applied side effects | No |
| POLICY_EVALUATION_DRAIN_TIMEOUT | Underlying policy evaluation remains unsettled at deadline | No |
| PROTECTED_OPERATION_DRAIN_TIMEOUT | Handler/child work remains unsettled at deadline | No |
| MODULE_STOP_FAILED | Module cleanup hook failed after cleanup became eligible | Cleanup attempted; failed module remains pending |
| MODULE_STOP_TIMEOUT | Module stop hook exceeded its separately specified cleanup wait bound | Cleanup remains unresolved |
| MODULE_MEMORY_DRAIN_TIMEOUT | Module-owned memory/resource drain failed | Cleanup remains unresolved |
| MODULE_DEPENDENCY_CLEANUP_BLOCKED | A dependency cannot be cleaned while a dependent remains unresolved | Dependency cleanup prohibited |

The PR #17 base CoreErrorCode union did not contain any of the five ENG-002 shutdown-specific codes listed here. The current PR #17 head adds `PROTECTED_OPERATION_SHUTDOWN_CONFIG_INVALID`, `PROTECTED_OPERATION_SHUTDOWN_FAILED`, `PROTECTED_OPERATION_DRAIN_TIMEOUT`, `POLICY_EVALUATION_DRAIN_TIMEOUT`, and `POLICY_SHUTDOWN_FAILED`. `MODULE_STOP_FAILED` already existed on the base. `MODULE_STOP_TIMEOUT` and `MODULE_MEMORY_DRAIN_TIMEOUT` remain proposed and are not implemented by this ENG-002 change. CLEANUP_FAILED is an internal coordinator classification only, not a CoreEngine lifecycle state, ModuleLifecycleState value, or public CoreErrorCode.

### 11.2 Primary-code precedence

When multiple drain/initiation blockers are observed in one attempt, choose the primary code deterministically in this order:
1. POLICY_SHUTDOWN_FAILED
2. POLICY_DELEGATE_SHUTDOWN_FAILED
3. PROTECTED_OPERATION_SHUTDOWN_FAILED
4. POLICY_EVALUATION_DRAIN_TIMEOUT
5. PROTECTED_OPERATION_DRAIN_TIMEOUT

All simultaneously observed blockers MUST remain in sanitized immutable details. The primary code does not imply it is the only blocker.

Cleanup failures occur only after CLEANUP_ELIGIBLE and are reported separately; they do not compete with pre-cleanup drain blockers.

## 12. Diagnostics, privacy, and authorization

1. Diagnostics and durable audit records are separate products. Diagnostics are not a durable audit ledger.
2. Expose only allowlisted, immutable, privacy-minimized snapshots: coordinator state, stable blocker codes, effective drain duration/source, counts, bounded opaque invocation references when authorized, and allowlisted cause name/code.
3. Do not expose mutable maps, controllers, signals, resource handles, live invocation objects, raw caller context, operation payloads/results, secrets, credentials, private keys, arbitrary exception messages, or stack traces.
4. Snapshots MUST be deeply immutable and must not retain aliases to caller-owned or internal mutable objects. The allowed value graph is limited to primitives, plain records, and arrays composed recursively of allowed values. Reject functions, symbols, accessors/getters, class instances, non-plain prototypes, mutable collection types, cycles, and shared mutable aliases. Construct fresh data-only copies and recursively freeze every reachable record/array; shallow freezing is insufficient.
5. Diagnostics access is deny-by-default. Authentication alone is not authorization. A valid, current, explicit principal/capability/scope grant is required. Authorization MUST occur before reading or enumerating protected diagnostic data; no fallback to broader access is permitted, and denied responses MUST NOT disclose whether an out-of-scope target, invocation, tenant, or record exists.
6. Runtime Operator and Security/Quality Reviewer access is read-only and limited to explicitly assigned runtime/environment/tenant/target scope. Application Modules, Handlers, Policy Evaluators, ordinary callers, and unknown principals are denied. Expired, revoked, malformed, or unknown roles are denied. No wildcard scope, implicit inheritance, cross-tenant access, or diagnostics-to-audit permission escalation is allowed.
7. No diagnostics role gains permission to mutate runtime state, clear recovery blockers, trigger cleanup, or read durable audit records.
8. Durable audit schema, persistence guarantees, retention, reconciliation, and audit-reader permissions remain outside this contract and require a separate approved contract.

## 13. Acceptance criteria and traceability to ENG-002

The following matrix accounts for all 57 ENG-002 cases against the actual PR #17 base and current PR #17 head. No row is marked full-conformance PASS. `TEST ADDED — EXECUTION VERIFIED` means a named regression test exists in the current PR #17 head and passed in exact-head CI run `47154188458` on commit `bcad220ce49bfcdbfcaa0b95722b71710eeb2734`. This verifies execution of the named test, not full acceptance or complete traceability. `NOT PROVEN` means source/test coverage or evidence is absent or incomplete. PR #128 is treated only as a separate comparison source.

| ENG-002 | Acceptance objective | PR #17 source/test evidence | Disposition |
|---:|---|---|---|
| 01 | Distinct invocation IDs for repeated calls to one definition | UUID generated at admission; `test/core/protected-operation-executor.test.ts` — `creates a distinct UUID for each handler invocation, not the registration ID` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 02 | Stable invocation ID across cancellation/settlement/correlation | Handler context receives UUID; lifecycle-event and durable Audit Intent/Outcome/reconciliation correlation are not implemented in this PR | NOT PROVEN — audit/event correlation absent |
| 03 | Shutdown cancellation reaches a blocked admitted handler | Executor `beginShutdown()` aborts active invocation controllers; `test/core/core-engine.test.ts` — `waits for an admitted handler to settle before module cleanup` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 04 | Stop remains pending and cleanup blocked while handler is unsettled | Executor drain barrier gates cleanup; same handler-drain test | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 05 | Cooperative handler settles before cleanup | Handler-drain test releases handler after shutdown signal and checks cleanup ordering | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 06 | Non-cooperative handler times out; cleanup remains blocked | Monotonic drain timeout and `PROTECTED_OPERATION_DRAIN_TIMEOUT`; `uses a bounded drain observation and later observes late handler settlement without replay` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 07 | Late settlement is tracked once; no handler replay | Retained invocation promise/map; late-settlement observation test | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 08 | Late Allow cannot cross closed admission | `waits for the underlying policy delegate after its wrapper has returned Deny` asserts the handler call count remains zero after late Allow | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 09 | Concurrent stop callers share one promise | Shared `stopPromise`; handler-drain test asserts Promise identity | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 10 | Every concurrent active handler is drained | `drains every concurrently admitted handler before cleanup` holds two handlers independently and asserts cleanup waits for both | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 11 | Handler rejection is recorded; safe cleanup may continue | Handler returns `{status: failed}`; error-classification test distinguishes it from `MODULE_STOP_FAILED` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 12 | Drain timeout does not trigger automatic replay/re-initiation | Observation-only later stop; late handler test asserts handler called once | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 13 | Handler cancellation begins without waiting for delegate shutdown | `aborts handlers before delegate shutdown and keeps delegate failure sticky with active work` asserts handler signal is aborted before delegate shutdown executes | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 14 | Wrapper cancellation is not treated as underlying evaluator termination | `activeDelegates` retains underlying evaluation; policy unit test `does not treat wrapper cancellation as delegate settlement` and CoreEngine policy-drain test | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 15 | Zero-module fast path still drains active work | Zero-module path no longer bypasses drain; `drains the zero-module path instead of reporting premature success` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 16 | Policy shutdown failure/timeout blocks cleanup | Policy-wrapper initiation failure, delegate shutdown failure, and delegate-drain timeout have separate error codes and regression tests | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 17 | Registry removal occurs only after settlement and terminal bookkeeping | New concurrent-invocation regression asserts active count 0→2→1→0 while each handler is held pending and after its execution result settles | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 18 | Handler drain timeout rejects with exact stable code | Handler timeout test asserts `PROTECTED_OPERATION_DRAIN_TIMEOUT` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 19 | Policy drain timeout and policy shutdown failure use distinct exact codes | Integration tests assert `POLICY_EVALUATION_DRAIN_TIMEOUT`, `POLICY_SHUTDOWN_FAILED`, and `POLICY_DELEGATE_SHUTDOWN_FAILED` separately | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 20 | Later observation after late settlement does not invoke handler again | Late-settlement observation test asserts handler call count remains one | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 21 | Handler failure is distinct from module cleanup failure | Error-classification test checks handler `{status: failed}` versus CoreError `MODULE_STOP_FAILED` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 22 | Timed-out stop can be observed later without stale rejected promise or reopened admission | Timeout observation test asserts lifecycle remains `stopping`, new admission is denied, and later stop returns a distinct observation Promise | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 23 | Handler and policy paths share one absolute monotonic deadline | `uses one shared monotonic budget for concurrent handler and policy-delegate drains` keeps both paths pending against one 10 ms barrier | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 24 | Wall-clock changes do not affect deadline | `captures the configured deadline and ignores later config mutation and wall-clock jumps` changes wall time while the monotonic drain remains pending | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 25 | Simultaneous blockers use precedence and retain all blocker details | Recovery blockers are retained internally and a primary error is selected by precedence; no immutable aggregate exposing every simultaneous blocker is implemented | NOT PROVEN — blocker detail aggregation absent |
| 26 | Delegate shutdown rejection plus active handlers blocks cleanup and preserves records | `aborts handlers before delegate shutdown and keeps delegate failure sticky with active work` keeps a handler active while delegate shutdown fails and cleanup remains blocked | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 27 | Delegate failure creates sticky RECOVERY_REQUIRED; no re-initiation | Sticky recovery list; `keeps policy delegate shutdown failure sticky and never re-initiates it` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 28 | Synchronous failure in either initiation path does not prevent the other path being attempted | `attempts policy shutdown after synchronous executor initiation failure and makes recovery sticky` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 29 | Executor initiation failure has exact code and sticky recovery gate | Same executor-initiation failure test asserts `PROTECTED_OPERATION_SHUTDOWN_FAILED` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 30 | Partial executor side effects retain all records and keep admission closed | Partial-initiation test calls the real executor shutdown (closing admission and aborting active handler), then throws; retained handler is settled later while sticky recovery continues to block cleanup | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 31 | Later stop after partial initiation failure does not retry initiation | Executor-initiation failure test asserts one call after repeated stop | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 32 | Omitted deadline selects provisional default and reports source | 30,000 ms default implemented; effective-source diagnostics are not implemented | NOT PROVEN — diagnostics absent |
| 33 | Minimum 1 ms override is accepted | Deadline config boundary test covers 1 | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 34 | Maximum 2,147,483,647 ms override is accepted without overflow | Deadline config boundary test covers maximum | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 35 | Interior override is preserved and reported unchanged | New regression verifies an interior 137 ms override is retained without coercion; diagnostic reporting remains absent | NOT PROVEN — preservation test executed; reporting absent |
| 36 | Zero is rejected before running | Invalid-config table test asserts stable config code | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 37 | Negative value is rejected before running | Invalid-config table test asserts stable config code | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 38 | Fractional value is rejected without coercion | Invalid-config table test asserts stable config code | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 39 | NaN is rejected | Invalid-config table test asserts stable config code | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 40 | Positive/negative Infinity are rejected | Invalid-config table test covers both infinities | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 41 | Explicit null is rejected, not treated as omission | Invalid-config table test asserts stable config code | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 42 | Below/above range values are rejected | Invalid-config table test covers both range violations | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 43 | Non-number values are rejected without coercion | Invalid-config table test covers string input | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 44 | Omission differs from explicitly invalid value | Test covers absent property default and own `undefined` rejection | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 45 | Invalid config returns exact code and keeps admission closed | Constructor throws exact code before an engine can enter running; no post-construction admission assertion possible | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 46 | Effective duration and source appear in sanitized diagnostics | No shutdown diagnostics surface/source fields implemented | NOT PROVEN — diagnostics absent |
| 47 | Runtime reconfiguration cannot mutate an active deadline | `captures the configured deadline and ignores later config mutation and wall-clock jumps` mutates the caller-owned config after running begins and verifies the captured deadline remains active | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 48 | Own property set to undefined is invalid; absent property uses default | Configuration test distinguishes absent object from own undefined property | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 49 | Child registration-before-start, retained settlement, capability mediation, ambient-API limitation | Handler and policy-evaluator child-activity registries track child settlement and cooperative cancellation; complete Runtime-owned resource capability mediation and ambient-API containment are not implemented | NOT PROVEN — capability mediation/containment incomplete |
| 50 | Delayed timer callback cannot bypass final monotonic deadline check | Final `performance.now() >= deadline` check exists; `blocks cleanup when the final monotonic check reaches the deadline exactly` asserts cleanup is blocked at equality | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 51 | Competing cancellation sources preserve primary and later provenance | Policy evaluation records the first stop reason and AbortController preserves its first abort reason; subsequent competing causes are not separately recorded | NOT PROVEN — provenance incomplete |
| 52 | Partial initiation failure enters sticky recovery and blocks cleanup/retry | Partial-initiation test simulates side effects before throw, then asserts sticky error and no cleanup/re-initiation after handler settlement | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |
| 53 | Diagnostics allowlist, redaction, immutability, and access boundary | No diagnostics API/authorization boundary implemented | NOT PROVEN — implementation absent |
| 54 | Deep immutability and no reference escape for diagnostic snapshots | Policy-request snapshots are separate; no shutdown diagnostics snapshot exists | NOT PROVEN — implementation absent |
| 55 | Diagnostics authorization is deny-by-default | No diagnostics authorization endpoint or policy | NOT PROVEN — implementation absent |
| 56 | Least-privilege role matrix and revocation boundary | No diagnostics role/scope enforcement implemented | NOT PROVEN — implementation absent |
| 57 | Exact policy drain, policy-wrapper, and delegate-shutdown error spellings remain distinct | CoreError union adds exact literals; integration tests assert `POLICY_EVALUATION_DRAIN_TIMEOUT`, `POLICY_SHUTDOWN_FAILED`, and `POLICY_DELEGATE_SHUTDOWN_FAILED` | TEST ADDED — EXECUTION VERIFIED (CI 47159140026) |

### 13.0 Traceability interpretation

The 57-row matrix is a requirement inventory, not a complete bidirectional traceability matrix. A row is not test-proven merely because a related test file exists. Full closure requires, for each ENG-002 case, the exact source section/paragraph, contract section, exact test file and test name, source/test Blob SHA, tested commit SHA, and successful CI Run ID. If any element is absent, the row remains TRACEABILITY INCOMPLETE or EXECUTION BLOCKED. Text coverage, source alignment, test coverage, and exact-commit execution evidence are separate statuses and MUST NOT be collapsed into one PASS.

### 13.1 Evidence references

Evidence is separated by PR and exact ref:

**PR #17 actual base**
- Base commit: `683074174c140ee67620ee98ba5d55ecfbdef006`
- `src/core/core-engine.ts`: `4f46ce69af6f8e8b364a2aa086116b5a645d9921`
- `src/core/protected-operation-executor.ts`: `9df3530035b71a44ba7762f35883b39a0a88daca`
- `src/core/fail-closed-policy-engine.ts`: `41fe5526e1b47a92790d921a913b1bcaf8cc72f9`
- `src/core/core-error.ts`: `89e46c6f9c7e189808d663e7a53cc36c573d5446`
- `test/core/core-engine.test.ts`: `b72a05ac898ac4b44e68ee0a91979b4ebc647984`
- `test/core/protected-operation-executor.test.ts`: `edb591b2dcb089badfabb51998848de2a562e24f`
- `test/core/fail-closed-policy-engine.test.ts`: `f2fe803a15e17346dc65e28accc91a7687e8f5dc`

**PR #17 implementation snapshot before this document refresh**
- Code/test commit: `ffdb1cbeb16285da4ba76239e60ae0771342c31e`
- `src/core/core-engine.ts`: `5eec0e84ee99e6aafca836da2436bae1fcf1fbb5`
- `src/core/protected-operation-executor.ts`: `257dc142ea4e7dde3d7f807d15de24ec7dabe774`
- `src/core/fail-closed-policy-engine.ts`: `774cc9725869c3f6ba6b645f38b53fd9b407fbbb`
- `src/core/core-error.ts`: `0f2b258d2a565dfd6bc84287dc5efad848cdf799`
- `src/core/contracts.ts`: `eee217cc427ca1e74847e4580cb0a5a58ac52940`
- `test/core/core-engine.test.ts`: `4a84150477122a9a6fcd3bb33368a9a9fb96f4a7`
- `test/core/protected-operation-executor.test.ts`: `d6f35a729a32a4569902e06ce1ffb64cf7b6f31f`
- `test/core/fail-closed-policy-engine.test.ts`: `c978b4d72c285a9c2513348e1b25b732d75e9cb5`

**PR #128 — comparison only, not PR #17 base**
- PR #128 head: `267a1d59a6aa0ebc581a6d3eadc4d2edb140c7cb`
- PR #128 base: `ef309b71d83a9de27df6202868ebf286f9b7288b`
- `src/core/core-engine.ts`: `28cbd0f2c77d8a086a7680104f68268dd024973a`
- `src/core/protected-operation-executor.ts`: `24caf9e704ff7ee1b9d4b81affacafe11ff6cb40`
- `src/core/fail-closed-policy-engine.ts`: `764a3e4be900244a30d11bf433bd8548ba91c641`
- `test/core/core-engine.test.ts`: `b9232b7059c0640ab2dea186cc1ae6d7400dfd54`
- `test/core/protected-operation-executor.test.ts`: `a9de3bb921b1e2e06e185717fb3363faf488377d`

PR #128 evidence is not substituted for PR #17 evidence. Current exact-head workflow run `47154188458` on `bcad220ce49bfcdbfcaa0b95722b71710eeb2734` completed successfully on Ubuntu, Windows, and macOS. Typecheck, build, unit/API tests, private-alpha runtime smoke tests, process lifecycle tests, and dependency security audit all passed. Earlier runs are historical only and are not the execution reference for the current matrix. No Haniyeh review submission is recorded; Haniyeh's independent final audit remains PENDING.

### 13.2 Supplemental cleanup/rollback acceptance checks

These are additional checks required by this consolidated contract; they are not renumbered ENG-002 cases:
- SUP-CLEANUP-01: cleanup follows dependent-first reverse topological order.
- SUP-CLEANUP-02: a failed dependent blocks cleanup of its dependency.
- SUP-CLEANUP-03: successful hooks never rerun after a sibling failure or memory-drain failure.
- SUP-CLEANUP-04: an in-flight timed-out hook is joined, not invoked twice.
- SUP-CLEANUP-05: a settled failed hook is retried only after an explicit caller decision.
- SUP-CLEANUP-06: a hook with partial external effects cannot be retried without idempotency/reconciliation evidence.
- SUP-ROLLBACK-01: failed initialize/start retains the original cause and rolls back eligible modules in dependency-safe order.
- SUP-ROLLBACK-02: rollback failure is reported as CLEANUP_FAILED; the engine never claims clean rollback.
- SUP-ROLLBACK-03: rollback retry preserves successful cleanup and retries only failed/pending hooks.

## 14. Benchmark and evidence requirements

Before the provisional 30,000 ms default can be accepted as a final operational default:
1. Define shutdown-latency objectives and acceptable timeout/error budgets before measuring.
2. Define representative workload profiles: no active work, typical/high supported concurrency, child activities, realistic policy latency, cooperative cancellation, and controlled unresolved work.
3. Freeze workload schedule, arrival model, generator version, random seed/input schedule, warm-up, measurement window, sample-size rationale, and statistical method before the first measured run.
4. Retain raw observations and per-run identifiers; report sample count, median, IQR, supported tail percentiles, uncertainty intervals, timeout/error numerators and denominators, event-loop delay, actual load, and environment details.
5. Do not silently discard outliers or present unsupported p95/p99 estimates.
6. Retain the 30,000 ms value only if the predeclared objectives are met without unsafe cleanup or untracked work. Otherwise propose one evidence-backed adjustment within this same draft-review cycle; do not create an open-ended version chain.
7. A benchmark is evidence about a candidate value, not proof of runtime implementation or production SLA.

## 15. Review request to Haniyeh

**Requested disposition:** APPROVE, REQUEST CHANGES, or INCONCLUSIVE.

Haniyeh is asked to independently review this exact document revision and cited repository evidence without relying on Parvaneh's conclusions as proof. Parvaneh cannot issue, simulate, or self-attribute Haniyeh's independent disposition. Until a report authored/submitted by Haniyeh is available with exact revision and evidence, the independent-audit gate remains PENDING. The report must include:
1. exact document revision/hash and code SHA reviewed;
2. disposition and scope;
3. findings with severity, section/case number, rationale, and required correction;
4. review of timeout scope and monotonic-deadline semantics;
5. review of shutdown initiation ordering and sticky recovery;
6. review of dependency ordering, rollback, cleanup retry, and idempotency;
7. review of all 57 ENG-002 traceability rows, identifying missing, duplicated, ambiguous, or incorrectly mapped criteria;
8. distinction between observed code/tests and proposed requirements;
9. unresolved risks and explicit non-goals;
10. conflict/independence disclosure.

A generic approval without exact revision and case-level reasoning is insufficient. No Haniyeh review is claimed to have been submitted or received by this document. This is a review-ready package, not an audit result.


## 15.1 Consolidated correction record

| Audit finding | Correction in this same v6 draft | Remaining status |
|---|---|---|
| F-02 operation/audit correlation | operationId to Audit Intent, Audit Outcome, and reconciliation correlation is normative in §7.1 | Runtime proof blocked |
| F-09 exact shared stop Promise | Exact Promise identity and later observation semantics are explicit in §4/§6 | Exact-head test/CI proof blocked |
| F-15 zero-module drain bypass | Zero-module path is explicitly subject to full drain protocol in §6 | Dedicated test/CI proof blocked |
| F-22 lifecycle mismatch | v6 lifecycle excludes unresolved; stopping is retained through drain/recovery | Exact-head implementation proof blocked |
| F-47 active deadline reconfiguration | Active absolute deadline is immutable after running begins in §5.2 | Runtime/test proof blocked |
| F-49 capability mediation | Register-before-start, scoped closure, and policy/delegate parity are explicit in §7.3 | Runtime/test proof blocked |
| F-53 diagnostics contract | Specification is distinguished from unverified runtime enforcement | Runtime proof blocked |
| F-54 deep immutability | Allowed graph, accessors, cycles, aliases, and recursive freezing are specified in §12 | Runtime/test proof blocked |
| F-55 deny-by-default | Authorization-before-read, no fallback, and non-disclosure are specified in §12 | Runtime/test proof blocked |
| F-56 least privilege | Explicit role/scope matrix, no wildcard, revocation, and audit separation are specified in §12 | Runtime/test proof blocked |

Additional corrections: §2.1 records the v6 ServerRuntime boundary and separate HTTP timeout; §5.2 clarifies monotonic deadline precedence; §6.1 distinguishes v6 behavior from PR-specific enhancements; §11 corrects existing-versus-proposed error-code classification and labels CLEANUP_FAILED as internal/proposed; §13 narrows traceability claims. This correction record is superseded by the PR #17 implementation snapshot and 57-row evidence matrix in §13. Named regression tests have now executed successfully in exact-head CI run `47154188458` on `bcad220ce49bfcdbfcaa0b95722b71710eeb2734`; 12 cases remain NOT PROVEN and no full-conformance PASS is claimed.

## 16. Approval gates and final disposition

This document remains **DRAFT — NOT APPROVED**.

Required gates:
1. Haniyeh independent audit of the exact document revision.
2. Resolution of all Critical/High findings or explicit Founder acceptance of residual risk.
3. Founder approval of the exact document revision/hash.
4. Exact-head unit/integration test execution and successful required-platform CI.
5. Separate evidence and approval before merge, release, tag, publication, or deployment.

**Current disposition:** ENG-002-scoped source and test changes are present on PR #17. The 45 TEST ADDED rows have exact-head execution evidence from CI run `47154188458` on `bcad220ce49bfcdbfcaa0b95722b71710eeb2734`; 12 cases remain NOT PROVEN and no full-conformance PASS is claimed. Haniyeh's independent audit remains pending. This document remains DRAFT — NOT APPROVED; no merge, release, tag, publication, deployment, or runtime activation is authorized or claimed.

## Exact-head source and test blob evidence

Tested commit: `bcad220ce49bfcdbfcaa0b95722b71710eeb2734`  
GitHub Actions run: `47154188458` — SUCCESS on Ubuntu, Windows, and macOS.

Source blobs:
- `src/core/contracts.ts` — `76ab758e79e98f72f78bb4624ed01c28f7448540`
- `src/core/core-engine.ts` — `b122633b28261cedb015ef8723103b6bbefc61d4`
- `src/core/core-error.ts` — `052ba165dcf3ce2ac085984a39980a9de5c43843`
- `src/core/fail-closed-policy-engine.ts` — `02b61ca32693986900637deb890fa4110d4bddea`
- `src/core/protected-operation-executor.ts` — `fba536c97d88fdd43d91f1cea336b31205e0157e`

Test blobs:
- `test/core/core-engine.test.ts` — `63eccefdc2e48755b468752bca63d62f76bdd949`
- `test/core/core-engine-policy-runtime.test.ts` — `25b55ac879365991209298a6705270fea3cfb74a`
- `test/core/fail-closed-policy-engine.test.ts` — `2382c62381d95d421e53352fc544f169f0abb03f`
- `test/core/protected-operation-executor.test.ts` — `195b0c15b0cd6b7faea17bb846049e41664771ab`
- `test/core/child-activity-drain.test.ts` — `d856b3f3d4045b69e2da341e3770634883c2eb93`
- `test/core/startup-signal-handling.test.ts` — `afb287ddc02a6ecf1c807a5cdfd6559a20cf5ecd`
- `test/core/process-isolated-policy-engine-real-child.test.ts` — `9de2143dcc380c13f42c681dcb8115174374cf36`



### 13.1 Follow-up source inspection (2026-12-03)

A targeted read of the current PR head confirms several distinctions that must remain explicit in the acceptance matrix:

- Case 17 now has an execution-verified concurrent-invocation regression: active count transitions 0→2→1→0 as two held handlers settle. This verifies the externally exposed count lifecycle and settlement-linked removal.
- Case 25 has internal blocker retention and deterministic primary-error precedence, but no immutable aggregate that exposes every simultaneous blocker.
- Case 35 now has an execution-verified assertion that an interior 137 ms value is retained without coercion. Diagnostic reporting remains absent, so the complete criterion remains NOT PROVEN.
- Case 51 preserves the first cancellation reason; it does not retain a provenance history for later competing cancellation sources.
- Case 49 has Handler and Policy child-activity registries. This does not establish a general capability broker, resource mediation, or ambient-API containment.

These findings combine source inspection with the explicitly identified regression evidence above. Case 17 is now execution-verified; case 35 remains NOT PROVEN because diagnostic reporting is still absent. The other open cases remain NOT PROVEN and none of this substitutes for independent audit.
