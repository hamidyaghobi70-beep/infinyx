# INFINYX Security Boundaries

This document records security guarantees that the current Core runtime does and does not provide.

## Protected-operation input boundary

Protected-operation inputs are copied into detached, deeply frozen snapshots before validation. Validation and handler execution use the same snapshot. Snapshot creation rejects Proxy values before reflection, cycles, accessors, symbols, exotic object types, sparse arrays, custom array properties, excessive per-object property counts, excessive depth/node counts, oversized strings/keys, and snapshots exceeding the aggregate UTF-8 byte budget.

The snapshot contract is JSON-like data: plain records and dense arrays containing supported primitive values. Record snapshots intentionally have a null prototype; consumers should use `Object.hasOwn(value, key)` rather than calling an instance `hasOwnProperty` method. The per-object and aggregate budgets bound accepted snapshot content, but `Reflect.ownKeys` must still enumerate an already-created ordinary object before its property count can be checked. Enforce request-body and parser limits at the untrusted input boundary as well.

## Policy decision disclosure

The public `CoreEngine.policy.evaluate()` surface preserves Allow decisions but replaces every Deny reason with the stable message `Access denied by policy.` Evaluator-controlled denial details are not part of the public policy result.

## Agent shutdown

Agent shutdown closes admission and requests cancellation synchronously. The Core module stop hook then waits for active ModelPort operations to settle, bounded by the Core shutdown deadline. If a provider does not settle by that deadline, Core remains unresolved and a later stop attempt may retry after the provider settles.

AbortSignal cancellation remains cooperative. It cannot forcibly terminate code executing inside the host process.

## Actor identity is not authenticated by Core

ProtectedOperationCaller.actorId is caller-supplied. Core does not authenticate that identity or derive it from a trusted credential. A production integration must establish identity at a trusted authentication boundary and prevent untrusted callers from choosing actorId. Until such an integration exists, actorId must not be treated as proof of identity and the runtime must not be represented as providing authenticated authorization.

## Process isolation is not an OS sandbox

ProcessIsolatedPolicyEngine runs evaluation in a child process, but the child retains the host operating-system identity and general filesystem/network permissions unless deployment-level controls restrict them. Heap limits do not provide CPU, filesystem, network, or process-tree containment.

Do not execute hostile or untrusted evaluators on the assumption that a child process is a security sandbox. Production use with untrusted evaluators requires operating-system enforcement such as restricted identities, filesystem and network isolation, CPU/memory controls, and process-tree containment (for example, Linux namespaces/cgroups or Windows Job Objects).

## Persistence and replay boundaries

Duplicate suppression is in-memory and process-local. It is not durable replay protection and does not provide exactly-once execution. Durable audit, trusted tenant isolation, and production secret-management guarantees require separate implementations and verification.
