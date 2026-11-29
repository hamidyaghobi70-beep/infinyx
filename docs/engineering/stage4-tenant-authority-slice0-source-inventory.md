# Stage 4 Tenant Authority — Slice 0 Source Inventory

Status: **Source-level inventory only; no implementation authorization.**

## 1. Scope and evidence baseline

This inventory examines the exact Core integration baseline commit `ef309b71d83a9de27df6202868ebf286f9b7288b` (the base SHA recorded for PR #93), using source and test files at that ref. It does not infer that other branches or the default branch contain the same implementation.

The default branch currently has a separate `src/core/authenticated-principal.ts` file (blob `8c478b8250d95e429cbb0c7522107c0e31536245`). That file is not present in the inspected integration baseline. It is therefore recorded as a branch-divergent artifact, not treated as integrated ingress authority for this plan. Its existence on the default branch is not evidence that the integration runtime uses it.

## 2. Verified source map

| Area | Source | Observed responsibility | Tenant authority status |
|---|---|---|---|
| Core contracts | `src/core/contracts.ts` blob `a7cfa459f175eb8f101c334c3ec56a5d660e12d9` | MemoryPort, PolicyRequest, PolicyEngine, caller/context, protected-operation contracts | Caller actorId explicitly caller-supplied; no verified principal or membership contract |
| Core composition | `src/core/core-engine.ts` blob `d8120cc84f7ab2c882371ad031bc2543f8fc23c2` | Registers operations, builds module contexts, injects module-bound GuardedMemoryPort | Memory factory is injected; no membership registry lookup |
| Protected operation | `src/core/protected-operation-executor.ts` blob `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c` | Validates caller/input, evaluates policy, creates execution UUID, invokes handler | actorId originates from caller object; invocation UUID is per attempt; no retry-stable logical ID |
| Memory boundary | `src/core/guarded-memory-port.ts` blob `bf7cd4d9cca26d13569fcfb8dadc2ca9b2a045f6` | Validates address/value, evaluates read/write/delete separately, audits decision, prefixes backend namespace by tenant | Tenant isolation is capability-scope based; no online membership/role registry check in this class |
| Default policy | `src/core/default-policy-engine.ts` blob `41a31d123f8a0ce881663f81cb8ce763729277dc` | Denies unless explicit policy injected | Fail-closed baseline |
| HTTP app | `src/api/app.ts` blob `dfa041a41f1da4043582d5b269ce5725bcfc8253` | JSON parser, rate limit, GET /health, 404 fallback, error handler | No authentication middleware or application route in inspected file |
| Server composition | `src/server.ts` blob `cdc11d6554e28a43702c5cca7d9cc663851cfe6a` | Loads config, creates CoreEngine with defaults, starts HTTP runtime | No verifier, tenant registry, or authorization repository passed at composition root |
| Agent module | `src/agent/agent-module.ts` blob `bc21dee433096252e86cf3e9d5f487f884995c0b` | Internal CoreModule; no HTTP route, memory adapter, provider, or protected operation | No tenant ingress binding in inspected module |
| Agent runtime | `src/agent/agent-runtime.ts` blob `03137638e672f9434d17752d21e82ce9a4e2b582` | Validates task ID/prompt/timeout, limits active tasks, tracks in-process task status | Task ID is agent task correlation, not authenticated principal or durable logical operation ID |

## 3. Existing permission enforcement

### GuardedMemoryPort

Observed sequence:
1. Validate address and, for writes, serialize/size-check value.
2. Build `PolicyRequest` with actorId from bound `MemoryScope`, action `memory.read`, `memory.write`, or `memory.delete`, and tenant/module/resource context.
3. Evaluate policy with a configured timeout; errors, malformed decisions, and timeout become denial.
4. Publish an audit decision; inability to audit an allow decision refuses the memory operation.
5. Call the backing MemoryPort using a tenant-prefixed namespace.

The class provides a useful enforcement point for memory operations. It does not itself validate that the actor is currently a member of the tenant, that the tenant is active, or that a fixed role grants the exact operation. Those facts must be supplied by a future authoritative policy/registry boundary.

### ProtectedOperationExecutor

Observed sequence:
1. Check Core readiness and operation handle.
2. Read caller-supplied actorId/context and snapshot context.
3. Validate input and cancellation.
4. Evaluate policy.
5. Recheck Core lifecycle/cancellation and invoke the handler.
6. Generate a fresh `randomUUID()` for `ProtectedOperationContext.operationId`.

The generated ID is per invocation. It is not stable across retries and does not provide durable idempotency. Existing object-identity duplicate suppression is in-memory only and is not durable replay protection.

The `deadlineAt` option is passed to policy evaluation. The inspected executor does not itself establish a wall-clock handler deadline timer; the handler receives an AbortSignal and must cooperate. This is not yet evidence of the strictly enforced D6 in-flight execution bound. D6 cannot be claimed implemented until the operation deadline/budget is enforced across the handler and tested under non-cooperative/late-settling behavior.

## 4. Existing test coverage discovered

- `test/core/guarded-memory-port.test.ts` blob `7f70634a5461906c0b1165168b9ecf75a77d3389`: memory serialization, tenant namespace separation, validation, policy allow/deny, audit behavior.
- `test/core/protected-operation-executor.test.ts` blob `9688022fcf43851558da422b192cba7f5c0a979d`: allow/deny, policy failures, malformed decisions, cancellation, timeout, caller context snapshot, operation handle boundaries.
- `test/api/app.test.ts` blob `fca2ad476d9416668057ba02a646b1ecf1df3af9`: health response and unknown-route 404 only.
- `test/core/core-engine.test.ts` blob `0992335a548efac5457d11d36bd2e46b1a5dc990`: Core lifecycle/module behavior.
- `test/integration/core-engine-shutdown.test.ts` blob `954d64ddfa8f76e4236229350532ad96821a86cf`: shutdown/drain behavior.

This is source/test inventory, not a claim that these tests were executed during this review.

## 5. Verified gaps against approved D1–D8

1. **D1/D2 — Tenant and membership administration:** no registry repository or owner lifecycle operations in the inspected Core integration source.
2. **D3/D4 — Fixed roles and granular capabilities:** policy actions exist for memory read/write/delete, but no authoritative fixed-role catalog or membership-to-permission evaluator is wired.
3. **D5 — Owner administrative audit:** memory access audit exists as an injected port; owner-managed tenant/membership lifecycle audit is not present in this source map.
4. **D6 — Bounded in-flight work:** protected operation has cancellation signaling and policy deadline input, but no verified handler-wide hard deadline/budget enforcement.
5. **D7 — Recovery authority:** no tenant-authority recovery operation or operator provenance boundary is present in inspected source.
6. **D8 — Online authoritative membership:** no per-request registry lookup, membership version/snapshot, or fail-closed registry repository is wired.
7. **Ingress trust:** integration baseline API has no authentication middleware; `ProtectedOperationCaller.actorId` is explicitly caller-supplied and not authenticated by Core.
8. **Idempotency:** protected-operation UUID is generated per execution; no durable mapping from scoped client token to stable logicalOperationId in this integration baseline.

## 6. Source-level implementation map for Slice 0 completion

The current source maps the future enforcement points as follows:

- HTTP authentication and verified-principal extraction: `src/api/app.ts` composition boundary, currently absent.
- Tenant selection and authoritative membership check: future ingress/application service boundary, not Core module input.
- Permission resolution: policy/repository boundary before protected operation or guarded memory effect.
- Memory read/write/delete enforcement: existing `GuardedMemoryPort.authorize()` is the current operation-level choke point.
- Protected operation authorization: existing `ProtectedOperationExecutor.execute()` is the current handler-admission choke point.
- Stable logical operation identity: absent; current `operationId` is per-attempt execution ID.
- Administrative lifecycle/audit: absent from inspected source.
- Revocation linearization: absent; requires a consistent authoritative snapshot/version at authorization time.
- D6 bounded completion: absent as a proven handler-wide enforcement contract.

## 7. Slice 0 outcome

**Source inventory completed for the specified integration baseline.** The evidence is sufficient to define the next design artifact: a source-mapped contract delta specifying exactly what ingress, authorization snapshot, policy evaluator, logical operation identity, and handler deadline interfaces must be introduced.

No code was changed. No tests were run or represented as passing. No schema, API, workflow, credential, runtime, or production setting changed. This inventory does not authorize Slice 1 or any implementation. A separate owner approval is required before the first implementation slice.

## 8. Provenance

- Inspected integration baseline: `ef309b71d83a9de27df6202868ebf286f9b7288b`.
- Related planning PR #98: `08e17e47d038a28a9d4140c7461490acf79f904c`.
- Default-branch principal file, deliberately not treated as integrated baseline: `src/core/authenticated-principal.ts`, blob `8c478b8250d95e429cbb0c7522107c0e31536245`.
