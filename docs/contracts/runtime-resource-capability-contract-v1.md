# Runtime Resource Capability Contract v1

Status: PROPOSED — architecture contract only; not an implementation or sandbox claim.

Related requirement: ENG-002 criterion 49.
Scope: mediated access to Runtime-owned resources by protected handlers and policy delegates.
Non-goal: claiming isolation of arbitrary same-process JavaScript or containment of ambient Node.js/process APIs. This contract does not create a security sandbox.

## 1. Security model

The host is the authority for resource creation, ownership, capability issuance, attenuation, revocation, and disposal. A module or child operation receives only explicit capability objects for resources it is authorized to use. Possession of a capability grants only the operations and resource scope encoded by that capability.

The design MUST state its threat model. Same-process code with ambient access to process globals, filesystem, network, native bindings, or shared mutable objects is not sandboxed merely because Runtime resource handles are omitted from ModuleContext.

## 2. Capability identity and scope

Every capability MUST be bound to:
- an unguessable capability identifier;
- a principal/module/child identity and parent operation identity;
- a specific resource identity and resource type;
- an explicit operation set (for example read, write, close);
- a runtime scope;
- an issuance time and monotonic expiry or lifecycle bound;
- revocation state and provenance.

Capabilities MUST be non-transferable by default. Any delegation must be explicit, bounded, and attenuated: a child capability cannot exceed the parent's resource scope or operation set. Unknown resource types and operations MUST be denied.

## 3. Broker responsibilities

A host-owned broker MUST:
1. authenticate the requesting execution context using host-established identity, not caller-supplied labels alone;
2. resolve the resource from a host registry;
3. issue the minimum capability required;
4. validate capability, scope, operation, and lifecycle on every use;
5. reject stale, forged, revoked, cross-scope, and over-broad capabilities;
6. revoke child capabilities when the parent is cancelled, drained, or disposed according to the defined lifecycle;
7. track outstanding leases/operations so shutdown drain can await settlement;
8. prevent raw adapter handles from escaping to module-facing APIs.

## 4. Adapter boundary

Each Runtime-owned resource type MUST have a narrow adapter implementing only the permitted operations. Adapters MUST validate the capability at the boundary and MUST NOT return the underlying raw handle. Resource-specific adapters must define concurrency, cancellation, timeout, disposal, and error-redaction semantics.

A broker without concrete resource adapters is not sufficient evidence of mediation.

## 5. Lifecycle and shutdown

Capability issuance MUST be closed when shutdown admission closes. Existing child operations remain tracked until settled or the applicable shared ENG-002 drain deadline expires. Capability revocation MUST NOT introduce a second independent drain deadline or alter ENG-002 §7. Module Cleanup remains outside the shared drain deadline.

Cancellation provenance and settlement state MUST remain observable to host diagnostics without exposing internal registries or raw resource handles to modules.

## 6. Failure behavior

The broker and adapters MUST fail closed on unknown identity, unknown capability, invalid scope, unsupported operation, expired lease, revocation, or malformed request. Failure MUST NOT fall back to ambient access or a raw resource handle.

## 7. Required verification

Tests MUST cover:
- unauthorized and cross-scope resource access;
- operation-level least privilege;
- child capability attenuation (no privilege amplification);
- forged, stale, expired, and revoked capability rejection;
- parent cancellation and shutdown revocation;
- register-before-start and drain settlement;
- adapter proof that raw handles never escape;
- concurrent use and disposal races;
- adapter failures and cancellation propagation;
- module-facing context inspection for absence of broker, registry, and raw handles.

A separate threat-model review MUST explicitly assess ambient APIs and same-process code. If those remain reachable, documentation MUST state that the system is not a sandbox and criterion 49 cannot be interpreted as arbitrary-code containment.

## 8. Acceptance criteria

Criterion 49 may be marked PASS only after the broker, concrete Runtime resource adapters, lifecycle/revocation integration, threat model, and adversarial tests are implemented and independently reviewed on an exact commit SHA.

Until then: NOT PROVEN. This document alone does not close criterion 49.
