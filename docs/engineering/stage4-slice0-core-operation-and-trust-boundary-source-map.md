# Stage 4 Slice 0 — Core Operation and Trust-Boundary Source Map

**Status:** Source-level mapping complete for the inspected Core/HTTP boundary. Documentation only. No runtime implementation or approval for the next slice.

## 1. Inspection provenance

The inspected source snapshot is commit `08e17e47d038a28a9d4140c7461490acf79f904c` (the Stage 4 tenant-authority acceptance-plan head). The following exact file blobs were fetched from that commit:

| File | Blob SHA |
|---|---|
| `src/api/app.ts` | `dfa041a41f1da4043582d5b269ce5725bcfc8253` |
| `src/server.ts` | `cdc11d6554e28a43702c5cca7d9cc663851cfe6a` |
| `src/core/core-engine.ts` | `d8120cc84f7ab2c882371ad031bc2543f8fc23c2` |
| `src/core/contracts.ts` | `a7cfa459f175eb8f101c334c3ec56a5d660e12d9` |
| `src/core/protected-operation-executor.ts` | `903d8828dec3fc4d417b1aa8ef99aa0d5c8fcd6c` |
| `src/core/guarded-memory-port.ts` | `bf7cd4d9cca26d13569fcfb8dadc2ca9b2a045f6` |
| `src/core/in-memory-memory-store.ts` | `ba4420f1ee2b86623754551d34b75abcc0b88084` |
| `src/core/server-runtime.ts` | `ec6b233c1346e03491a158b888a2161681e87ca9` |
| `src/core/index.ts` | `a1edc6462623df5a6a76ec2728c54490ddf86dd8` |

This is a bounded source review of these files, not a repository-wide proof that no other authentication or operation paths exist.

## 2. HTTP ingress and composition root

### `src/api/app.ts`

Observed middleware/routes:
- disables `x-powered-by`;
- Express JSON parser with 100 KiB limit;
- global `express-rate-limit` (100 requests / 15 minutes);
- `GET /health`;
- generic 404 fallback;
- error handler.

No authentication middleware, verified-principal resolver, tenant selector, membership authorization, protected application route, or idempotency-token handling appears in this file.

### `src/server.ts`

The composition root currently does:
- `const core = new CoreEngine()`;
- passes that Core instance to `startServerRuntime`;
- binds the server using configured host and port.

No identity provider, principal resolver, tenant registry/repository, durable audit adapter, or memory-store factory is passed to the Core constructor here. The HTTP runtime handles lifecycle and graceful shutdown; it does not establish request identity.

**Implication:** the approved trust model has no verified ingress implementation in this composition path yet. Do not treat request fields, headers, or `actorId` as trusted identity.

## 3. Protected Core operations

### `src/core/contracts.ts`

- `ProtectedOperationCaller` contains `actorId` and optional policy context. Its own comment explicitly says actorId is caller-supplied and not authenticated by Core.
- `ProtectedOperationContext.operationId` is documented as unique for the invocation; the executor creates it per admitted execution. It is not the approved retry-stable logical operation ID.
- `operationDefinitionId` identifies the registered operation definition.
- `MemoryPort` exposes only `read`, `write`, and `delete`; none accepts principal, tenant, authorization proof, logical operation ID, or execution context.
- `ModuleContext` exposes protected operations and optionally a memory capability.

### `src/core/protected-operation-executor.ts`

Observed execution sequence:
1. rejects if Core is not accepting/running;
2. resolves the opaque registered operation handle;
3. reads caller actor/context and snapshots policy context;
4. validates policy request and input;
5. checks cancellation;
6. performs per-process duplicate suppression using object identity in a `WeakMap`;
7. evaluates policy;
8. rechecks lifecycle/cancellation and decision;
9. admits handler and generates a fresh `randomUUID()` invocation ID;
10. runs handler and returns executed/failed/denied status.

The `WeakMap` guard is explicitly in-memory and per-process. It is not durable idempotency, does not correlate distinct HTTP retry requests, and does not survive restart. The generated invocation ID is per attempt, not stable across retries.

**Trust gap:** the executor validates the shape of `actorId`, but does not authenticate its origin or resolve current tenant membership. Policy evaluation alone cannot convert caller-supplied identity into a verified principal.

## 4. Guarded memory boundary

### `src/core/guarded-memory-port.ts`

- `MemoryScope` is fixed at construction and contains `tenantId`, `actorId`, and `moduleId`.
- The source comment says the composition root must issue this identity binding from an authenticated principal; Core v1 itself does not authenticate.
- Constructor validates and freezes the scope and freezes the guarded capability.
- Every read/write/delete validates its address; write also serializes and bounds value size.
- Each operation evaluates policy using `actorId`, action `memory.read|write|delete`, a tenant-namespaced resource, and tenant/module/namespace attributes.
- Decision audit is published before backend access; allowed access fails closed if decision audit publication is unavailable.
- Backend failures produce best-effort failure audit.
- Timeout helpers bound waiting but do not cancel the underlying work.
- The interface has no stable logical operation ID or execution ID, and the current audit events do not encode the durable reconciliation contract approved in the Stage 4 proposals.

The tenant namespace is derived from the fixed scope, not from a caller-supplied address. This is a useful isolation primitive, but it is only as trustworthy as the code that constructs the scope.

### `src/core/core-engine.ts`

- `CoreEngineOptions.memory` is a factory `(moduleId) => GuardedMemoryPort`.
- `createContext` rejects anything other than a `GuardedMemoryPort` whose `scopeModuleId` matches the receiving module.
- It caches one guarded capability per module ID and exposes it through the frozen `ModuleContext`.
- However, the current server composition calls `new CoreEngine()` without a memory factory, so this server path does not supply a memory capability to modules.
- Protected operations and guarded memory are separate boundaries; the executor does not automatically attach the memory scope to protected operation identity.

### `src/core/in-memory-memory-store.ts`

The provided reference store is explicitly documented as non-durable, unencrypted, and for tests/local composition only. It is not a production persistence implementation.

## 5. Operation and authorization map

| Surface | Operations found in inspected contracts | Current enforcement | Missing for approved v1 authority |
|---|---|---|---|
| Protected operation executor | Registered operation action/resource + handler | Policy evaluation; caller-supplied actorId; per-process request-object duplicate guard | Verified principal, authoritative tenant membership, permission lookup before idempotency resolution, durable retry-stable logical ID |
| Guarded memory capability | read / write / delete | Fixed constructor scope; tenant namespace; policy per action; decision audit before store | Trusted request-to-scope issuance, registry-backed current authorization, stable operation identity, durable outcome reconciliation |
| HTTP ingress | health endpoint only | Rate limit, JSON size limit, error/404 handling | Authentication, tenant selection, membership/permission enforcement, protected route and idempotency protocol |
| Server composition | Core construction and lifecycle | Core startup/shutdown | Trusted identity and tenant-authority dependencies; durable audit and persistence wiring |

## 6. Recommended integration seam (design recommendation, not implementation approval)

1. Keep authentication and tenant membership outside module-controlled input. A trusted ingress/composition layer should produce an immutable verified request context only after credential validation and the online authoritative registry check.
2. Re-check current membership and exact operation permission on every attempt, before looking up any idempotency record. A tenant selector is only a selector, never authority.
3. Bind the client-provided idempotency token to the verified principal, tenant, stable operation-definition identity, and a versioned canonical request fingerprint. Persist the mapping to one internal logical operation UUID. Keep the executor's current invocation UUID concept distinct as a per-attempt execution ID.
4. Pass a narrowly scoped immutable capability/context from the trusted composition boundary to the operation and memory boundaries. Modules must not be able to set or replace principal, tenant, or logical operation identity.
5. Treat unresolved outcomes as resolution-only. Do not rerun write/delete effects because a lookup or audit acknowledgement is unavailable.
6. Preserve the existing Promise-based MemoryPort API until the separately approved outcome-unknown contract is deliberately integrated and tested.

The exact mechanism for consistent registry snapshots, revocation races, and the bounded in-flight D6 exception must be designed and tested before implementation. The current source does not establish these guarantees.

## 7. Findings and stop conditions

### Confirmed gaps
- No authenticated application ingress is present in the inspected `app.ts`.
- Current server composition constructs Core without memory or identity/tenant authority dependencies.
- Core trusts caller-supplied `actorId` as a policy attribute; it does not verify it.
- The protected-operation invocation ID is generated per execution attempt.
- Duplicate suppression is per-process object identity only, not durable idempotency.
- Guarded memory scope is constructor-bound, but trusted issuance is an external composition responsibility not implemented in the inspected server path.
- Durable tenant membership, registry consistency, durable audit runtime wiring, and retry resolution are not present in these inspected seams.

### Not established by this bounded review
- Whether other modules or packages introduce separate ingress/authentication paths elsewhere in the repository.
- Full inventory of all registered protected operation definitions and every direct MemoryPort callsite.
- Production database wiring, if any, outside the inspected server composition.
- Operational numeric deadline, quota, retention, key custody, and recovery values.

### Slice 0 exit assessment
The source map confirms that the approved architecture is not yet wired into the inspected HTTP/Core composition path. The smallest safe next work is **Slice 1: registry persistence design**, still documentation/design only, covering schema constraints, transaction/snapshot semantics, revocation versioning, owner-managed lifecycle, and testable consistency guarantees. Do not implement ingress or change runtime behavior until those contracts and the explicit implementation gate are approved.

## 8. Scope and safety boundary

- Documentation/source review only.
- No source code, runtime, schema, migration, workflow, credentials, or configuration changed.
- Synthetic test data only; local/self-hosted direction remains in force.
- No production authorization, merge, release, or deployment is implied.
