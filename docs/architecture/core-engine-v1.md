# Core Engine v1

Status: **implemented source snapshot; operational and production acceptance remain separate gates.** This document describes the Core Engine code present on `main` at source snapshot `63b89f271712f54850e4ce90882323323b33a92e`. It is not a merge, release, deployment, security sign-off, or production-readiness approval.

## Purpose

Core Engine v1 is the in-process lifecycle, policy, protected-operation, memory-capability and shutdown coordination foundation inside the existing Node.js modular monolith. It is a library, not a separate service or a business-domain engine.

## Implemented source capabilities

- **Lifecycle and module registry:** explicit lifecycle states; registration is limited to the pre-initialization phase; module metadata and dependency lists are snapshotted; dependency ordering is deterministic; missing dependencies and cycles fail closed; initialize/start run in dependency order and cleanup runs in reverse order.
- **Failure cleanup:** initialization/start failures trigger rollback; cleanup ownership is shared to avoid competing cleanup paths; failed cleanup remains tracked for retry while successful cleanup is not replayed; dependency cleanup is blocked while a dependent remains unresolved.
- **Event bus:** the default event bus is asynchronous and process-local. Publishing waits for the current handler snapshot and reports handler failures. It is not a durable queue, event log, replay system, or cross-process transport.
- **Policy:** the default policy denies. The repository also includes fail-closed and child-process policy evaluation implementations with bounded evaluation, cancellation and shutdown observation. Process isolation is not a general operating-system sandbox and does not authenticate callers.
- **Policy evaluator trust boundary:** the child runner imports the configured evaluator module into the same child process that owns the parent IPC channel. Evaluator code therefore executes with that process's ambient Node.js capabilities and can access its `process` object, including the IPC send surface. The parent validates decision shape and waits for child exit, but this is not an authenticated protocol against malicious evaluator code. Treat evaluator modules and their dependency graph as trusted code. Do not load tenant-supplied or otherwise untrusted evaluator modules; doing so requires a redesigned IPC boundary that evaluator code cannot access plus operating-system-level resource and capability isolation.
- **Current child-process containment limits:** the policy runner uses Node `fork` with the host working directory, a reduced environment containing `NODE_ENV`, and a V8 `--max-old-space-size` setting. The implementation does not configure a separate OS user/group, hard total-RSS or CPU quota, filesystem/network sandbox, or explicit process-group/job-object containment. The V8 old-space setting is not a hard limit on total process memory. Termination calls target the direct child; descendant-process containment is not established by this implementation. These are verified source-level absences, not proof that a particular hosting provider lacks platform controls; deployment-level controls must be separately identified and tested.
- **Protected operations:** the composition root registers handlers before initialization; modules receive an execute-only port. The executor validates and snapshots caller/input data, evaluates policy, tracks invocation and registered child-activity settlement, records cancellation provenance, and participates in the shared shutdown drain. Child-activity tracking is a lifecycle/drain boundary, not a sandbox for ambient APIs.
- **Memory capability:** modules can receive a module-bound `GuardedMemoryPort` created by the host. The guard validates addresses and JSON values, binds tenant/actor/module scope supplied by the composition root, applies policy, and requires a separate audit decision before a backing-store effect. The optional `SQLiteVersionedMemoryStore` provides local versioned reads and atomic compare-and-set write/delete operations.
- **Protected-operation audit:** `AuditPersistencePort` is host-owned and is not exposed to modules. `SQLiteAuditPersistence` is an append-only, file-backed implementation with event-ID uniqueness and read-back reconciliation for ambiguous commit acknowledgement. It is a local single-process plaintext store, not tamper-evident storage.
- **Shutdown diagnostics:** read-only diagnostic snapshots are available only through a host-supplied authorizer, bound runtime scope, field allowlist and per-read authorization check.
- **Server runtime:** process signal/fatal-error handlers are installed before startup hooks; one shutdown promise and one exit promise coordinate concurrent shutdown requests; readiness callbacks run only after Core has started and before HTTP begins listening.

## Module contract

A module declares an identifier, version, optional dependencies, and optional initialize/start/stop hooks. It receives only its own `ModuleContext`, including the module-bound capabilities supplied by the composition root. Modules should depend on public contracts rather than importing another module's private implementation.

Registration closes when initialization begins. Modules initialize and start in dependency order and stop in reverse order. A module is tracked before its initialize hook runs so partially initialized resources can be cleaned up. A failed cleanup remains tracked; successful sibling cleanup is not repeated on a later retry.

## Shutdown and HTTP runtime contract

The current `ServerRuntime` implementation:

1. Installs SIGINT, SIGTERM, uncaught-exception and unhandled-rejection handlers before Core initialization/startup hooks.
2. Establishes one absolute monotonic shutdown deadline when shutdown is requested. The default host budget is 30 seconds.
3. Requests Core cancellation immediately, then waits for any in-flight startup hook to settle before beginning module cleanup. If startup remains unresolved at the host deadline, the runtime records an unresolved startup state and invokes the configured exit function with a non-zero code. The late-cleanup continuation is scheduled for the case where the host remains alive and the startup hook eventually settles; it is **not guaranteed in production**, because `src/server.ts` injects `process.exit`, which terminates the process before that continuation can run. The I06 integration test uses a spy exit function, so it verifies the host-stays-alive recovery path, not late cleanup after a real process exit.
4. Drains the HTTP server before calling Core stop. The same host deadline is passed into Core's protected-operation/policy drain barrier.
5. Keeps module cleanup outside the ENG-002 required-work drain deadline. If required work is unresolved, cleanup is not started merely to meet the deadline; the runtime exits non-zero and the Core state remains unresolved until safe recovery is possible.
6. Uses one shared shutdown promise and one guarded exit call for concurrent signals. Fatal errors preserve a non-zero exit code even if signal shutdown already began.

The HTTP server is configured with `headersTimeout=10s`, `requestTimeout=30s`, `keepAliveTimeout=5s`, `maxHeadersCount=100` and `maxRequestsPerSocket=1000`.

**Hard-exit limitation:** the production exit callback is `process.exit`. Once `exitOnce()` invokes it, pending JavaScript continuations and late Core cleanup do not get an opportunity to run. A shutdown deadline therefore bounds host exit; it does not guarantee post-deadline cleanup or descendant-process termination. Any requirement to finish cleanup after the deadline needs a different exit policy and real-subprocess integration tests before it can be claimed.

These controls cover the Node HTTP server path. They do not by themselves establish a complete drain protocol for upgraded or independently managed long-lived connections; any such transport needs its own explicit lifecycle integration and tests.

## Security boundaries and non-goals

- Core v1 does **not authenticate principals**. Tenant, actor and caller identity must be derived by the composition root from a trusted authenticated principal. A caller-supplied `actorId` is not proof of identity.
- Default-deny policy is not a substitute for authentication, a reviewed authorization model, or platform identity governance.
- A `GuardedMemoryPort` is only as trustworthy as the host-provided scope, policy and audit dependencies. Modules must not choose their own tenant or actor scope.
- SQLite memory and SQLite audit are local, single-process, plaintext implementations. They do not provide encryption at rest, key custody/rotation/recovery, multi-host coordination, production backup/restore, retention governance, or tamper resistance.
- The event bus is process-local and non-durable. It has no replay, dead-letter, retry, or cross-process delivery guarantee.
- Protected-operation child tracking records registered asynchronous work and waits for settlement. It does not sandbox same-process code or mediate every ambient resource/API.
- No payment gateway, wallet custody, transaction signing, external asset transfer, or automatic financial action is enabled by Core Engine itself.
- The engine does not create an HTTP endpoint or bypass the API boundary.

## Persistence and memory boundaries

The default engine does not create a memory store automatically. A host may provide a module-specific guarded-memory factory. The optional SQLite versioned store persists JSON values and per-address revisions to a local file; it is not a distributed database. Callers needing lost-update protection must use `readVersioned`, `writeIf` and `deleteIf`, not a separate legacy read-then-write sequence.

The SQLite audit adapter is a separate host-owned protected-operation audit component. It is not automatically a durable implementation of the `MemoryAuditPort` used by `GuardedMemoryPort`.

See [Memory boundary — Stage 4](../security/memory-boundary-stage4.md), [SQLite Versioned Memory operational boundaries](../engineering/sqlite-memory-operational-boundaries.md), and [Protected Operation Executor](../security/PROTECTED_OPERATION_EXECUTOR.md) for component-specific contracts and limitations.

## Test sources

The repository contains focused tests for lifecycle/module ordering, policy failure and child-process behavior, protected-operation execution, guarded memory, SQLite memory/CAS, SQLite audit persistence/reconciliation, shutdown diagnostics, server-runtime startup/shutdown and real process signals. Relevant source suites include:

- `test/core/core-engine.test.ts`
- `test/core/module-registry.test.ts`
- `test/core/protected-operation-executor.test.ts`
- `test/core/process-isolated-policy-engine-real-child.test.ts`
- `test/core/guarded-memory-port.test.ts`
- `test/core/sqlite-memory-store.test.ts`
- `test/core/sqlite-audit-persistence.test.ts`
- `test/core/sqlite-audit-commit-reconciliation.test.ts`
- `test/core/shutdown-diagnostics.test.ts`
- `test/core/server-runtime.test.ts`
- `test/integration/core-engine-shutdown.test.ts`
- `test/integration/process-signals.test.mjs`

The existence of tests is not evidence that they passed on an arbitrary commit. Only results attached to the exact candidate SHA count. At the source snapshot above, the repository CI run `53006164583` was cancelled; the separate Browser E2E run `53006164800` succeeded. No full CI or Core Engine workflow success is claimed for that snapshot from those results.

## Acceptance gates before production use

1. Run and retain the full Core Engine and repository CI matrices against the exact candidate SHA, including supported operating systems and Node versions.
2. Complete independent review of lifecycle races, protected-operation trust boundaries, policy child-process containment, memory scope derivation, audit failure semantics and shutdown recovery.
3. For any untrusted-code execution requirement, select a deployment-specific sandbox and verify OS identity separation, hard CPU/RSS limits, filesystem/network restrictions and descendant-process cleanup; do not treat V8 heap sizing as a substitute.
4. Decide and implement encryption, key custody/rotation/recovery, data classification, retention/deletion, backup/restore and operational monitoring before sensitive persistent memory or audit data is accepted.
5. Supply trusted authentication and authorization at the composition root; prove tenant and actor derivation end to end.
6. Add transport-specific drain handling if upgraded or independently managed long-lived connections are introduced.
7. Keep unresolved policy/operation work fail-closed. A timeout or unresolved result is not proof that the underlying activity stopped.

Passing tests or merging this documentation does not authorize production activation, release, deployment, external provider access, or financial operations.
