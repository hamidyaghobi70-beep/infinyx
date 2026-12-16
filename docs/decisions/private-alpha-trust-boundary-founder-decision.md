# INFINYX Core — Private Alpha Trust Boundary

**Decision owner:** Founder  
**Decision date:** 2026-12-04  
**Status:** FOUNDER DECISION — SCOPE SET; INDEPENDENT AUDIT PENDING  
**Applies to:** Core Release Readiness remediation, based on PR #17 target `13b211ac59dae5fe38e0dc6de37c78fd9ccdf2d4`

## Decision

The current release target is **Private Alpha**. Protected-operation Handlers and Policy Delegates may execute in the same Runtime process only when they are trusted, reviewed application code.

Execution of unknown, untrusted, or adversarial Handlers or Policy Delegates inside the Runtime process is prohibited.

This stage makes no claim of a sandbox, arbitrary-code containment, or complete process isolation. Runtime-controlled resources remain subject to the existing explicit capability and authorization contracts; ordinary same-process ambient APIs are not represented as technically contained by this decision.

## Acceptance criteria for F-02

F-02 may be considered scoped for this Private Alpha target only when exact-head evidence establishes all of the following:

1. The Private Alpha trust profile is documented in release/operator materials.
2. Handler and Policy Delegate registration is restricted to trusted, reviewed application code under the project's existing admission and authorization controls.
3. No public API, configuration path, or operational procedure invites or permits unknown/untrusted code to execute in-process.
4. Diagnostics and release claims explicitly state that this is not a sandbox and does not provide arbitrary same-process ambient API isolation.
5. The independent auditor verifies the exact target SHA and records whether this narrowed trust boundary is acceptable for Private Alpha.

A scoped acceptance is not a claim that the general Resource Capability Broker or process isolation has been implemented.

## Governance

This decision does not close F-02 by itself and does not authorize merge, tag, release, public publication, deployment, runtime activation, or changes to PR #17. F-01, F-03, and F-04 remain independently gated by their own evidence and review. The Founder retains final release authority.
