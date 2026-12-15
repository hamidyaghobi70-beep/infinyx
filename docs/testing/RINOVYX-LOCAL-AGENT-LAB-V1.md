# RINOVYX Local Agent Lab (V1)

## Purpose

An offline-first, extensible lab for repeatable experiments against implemented RINOVYX foundations. The deterministic unit harness runs in Vitest; the Linux OS execution backend launches approved test commands in a separate bubblewrap namespace. It is not a public application server and does not connect to production data or external model services.

## Commands

- `npm run lab` — open the lab suite in watch mode for iterative experiments.
- `npm run lab:run` — run every lab scenario once and exit.
- `npm run test:lab` — alias for the one-shot lab run.
- `npm run test:lab:watch` — keep the lab suite open in Vitest watch mode for rapid experiment iteration.
- `npm test` — run the full unit-test suite.
- `npm run typecheck` — run the repository TypeScript check.

Node.js `>=22.12.0` is required.

## Lab capabilities

- Generic named scenario runner: run any trusted module fixture (agent, commerce, storage, policy or future modules) with an ID, description and typed result. Each scenario receives its own cancellation signal, deterministic event sequence and cleanup registry; cleanup runs in reverse order even after scenario failure.
- Scripted ModelPort: deterministic responses, simulated provider errors, deferred responses and sequence-numbered traces. Trace ordering does not depend on wall-clock timestamps.
- Fault injection: pre-dispatch cancellation, non-cooperative timeout, provider failure and oversized output.
- Synthetic commerce workspace: isolated demo stores, product inventory, order lifecycle transitions, cancellation/restock, event traces and reset between experiments. It has no payment, shipping, messaging or production persistence side effects.
- Crash/restart simulation: close and reopen a temporary SQLite task store and verify interrupted work becomes `unresolved`, never auto-replayed.
- Multi-persona smoke tests for the currently implemented HANA, HAMID and RINA task scopes.
- Tenant/persona task metadata isolation using the real namespace adapter and identical task IDs across scopes; optimistic revision conflict checks.
- Smart Marketing Agent draft-only authority checks.
- Every fixture uses synthetic identifiers and prompts. Temporary databases are deleted after each test.

## Independent OS-isolated platform

The platform layer adds disposable mode-0700 workspaces, atomic synthetic fixture creation, a scenario catalog with stable IDs/groups, a process runner that owns workspace lifecycle, and a module lifecycle harness. Module adapters are registered independently, started in dependency order, and stopped in reverse order; partial startup is rolled back, and failed shutdowns remain retryable. The graph planner rejects missing dependencies and cycles.

On Linux, `BubblewrapLabBackend` is the OS execution adapter. It fails closed unless both bubblewrap and prlimit are available. It starts commands without a shell, uses private user/PID/IPC/UTS/network namespaces, drops capabilities, mounts runtime and declared source paths read-only, exposes only the temporary workspace as writable, clears inherited environment variables, and enforces address-space, CPU-time, process-count, open-file, file-size, wall-time and output limits. Other operating systems currently support the catalog and workspace tests but do not claim OS-level isolation.

The backend is defense-in-depth for trusted, repository-owned test scenarios. Construct it with the managed workspace root and explicit approved source roots; writable workspaces must be descendants of that root, and read-only mounts must be descendants of approved roots. It is not a claim that arbitrary hostile code is safe to run. No production secrets, database sockets, host home directory, credentials or host network namespace are shared. Full-system scenarios must be assembled from explicit module adapters and synthetic data; a module is not considered integrated merely because it appears in a graph.

Commands:
- `npm run lab:catalog` — list stable scenario IDs; append a group name to filter, for example `npm run lab:catalog -- full-system`.
- `npm run lab:scenario -- full-system-lifecycle` — run one registered scenario suite by ID.
- `npm run lab:platform` — iterate on platform tests.
- `npm run test:lab:platform` — run platform tests once.
- `npm run lab:run` — run all lab suites once.

## Extend the lab

1. Add a `*.test.ts` scenario under `test/lab/`.
2. Use `runLabScenario({ id, description, run })` for named experiments.
3. Inject a `ScriptedModelPort` into `createLabRuntime` to simulate success, failure or delayed model behavior.
4. For non-agent modules, use generic `runLabScenario<T>` and return any typed fixture result; emit ordered events with `context.emit`, register cleanup with `context.addCleanup`, and use `context.signal` for cooperative cancellation.
5. For process-level experiments, create a `LabWorkspaceManager`, configure `BubblewrapLabBackend` with its workspace root and an explicit repository source root, then call `LabProcessRunner.run`. The runner creates and destroys a fresh workspace for every run.
6. For integrated product scenarios, register only implemented test adapters with `LabSystemHarness`; model dependencies explicitly and assert startup, cross-module behavior, rollback and reverse-order shutdown.
7. Run one focused suite with `npx vitest run test/lab/<scenario-file>.test.ts`.
8. Add synthetic fixtures only. Never load real tenant, seller, buyer, bank or production credentials into the lab.

## Isolation boundary

- No public listener, hosted model, external queue, network integration, production database or real credentials.
- No seller-panel route or bank adapter is imported.
- No real publish, message send, refund, payout, settlement or pricing side effect is available.
- This is a trusted test-code sandbox, not an arbitrary untrusted-code execution service. Do not execute unknown scripts or user-supplied binaries inside the developer process.

## Current implementation boundary

The harness tests the current runtime, task metadata, namespace and marketing permission foundations. The current HANA/HAMID/RINA tests use deterministic test doubles; they do not imply that separate production model engines or trusted production composition-root wiring are complete. Future domain modules can add their own synthetic adapters and scenario suites as those modules become available.
