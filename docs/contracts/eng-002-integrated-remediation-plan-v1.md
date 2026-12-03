# ENG-002 Integrated Remediation Plan v1

Status: IMPLEMENTATION PLAN — not implementation evidence, not an audit result, and not authorization to merge or release.

Baseline under remediation: ENG-002 implementation at 13b211ac59dae5fe38e0dc6de37c78fd9ccdf2d4.
Architecture contracts:
- docs/contracts/audit-persistence-contract-v1.md
- docs/contracts/runtime-resource-capability-contract-v1.md

Governance:
- Keep PR #17 OPEN / DRAFT / HOLD.
- Do not modify ENG-002 §7: Handler, Policy, and Delegate drain continue to share one absolute monotonic deadline; Module Cleanup remains outside it.
- Do not claim criteria PASS until implementation, deterministic tests, exact-head CI, and independent criterion-level review exist.
- Do not silently add durable persistence or ambient-API sandbox guarantees to ENG-002.
- This remediation branch is separate from PR #17. No merge, release, tag, publication, deployment, or runtime activation is authorized.

## 1. Integrated dependency order

The work is one coordinated remediation stream with independently testable boundaries:

1. Establish host identity and authorization interfaces (criteria 53 and 55).
2. Implement role-to-field policy and per-read least-privilege enforcement (criterion 56).
3. Add a dedicated successful-shutdown diagnostics cleanup regression test.
4. Implement the durable Audit Persistence adapter and reconciliation path (criterion 02).
5. Implement the Runtime Resource Capability Broker and concrete resource adapters (criterion 49).
6. Run adversarial tests, update criterion traceability, run full CI, and request independent review on the exact final SHA.

Steps 1–3 are not allowed to depend on or expose the persistence store or capability broker to modules. Steps 4–5 must use the same host-owned identity and lifecycle model, while remaining separate ports.

## 2. Host identity and diagnostics authorization (53, 55, 56)

Current CoreEngine accepts a host-supplied DiagnosticsAuthorizationPort. That is an authorization seam, not proof that a real authenticated principal is established.

Required implementation:
- Provide a host-owned identity adapter that derives principal identity from a verified authentication context; never trust a caller-provided principalId by itself.
- Bind authenticated subject, runtime scope, role, and grant expiry in a signed or otherwise integrity-protected host-issued grant. The Core Engine must still validate principal, scope, role, field allowlist, and monotonic expiry on every read.
- Define an explicit role-to-field matrix. No wildcard role grants. Default is deny.
- Runtime operator and security/quality reviewer permissions must be separately enumerated and justified. A reviewer role must not implicitly gain operational mutation rights; diagnostics remain read-only.
- Revocation and identity/session expiry must be checked on every read or through a revocation mechanism with a documented, bounded freshness guarantee.
- Fail closed on missing identity provider, invalid signature/integrity, stale session, revoked grant, principal mismatch, scope mismatch, unknown role, unknown field, malformed grant, and provider error.
- Keep authorization credentials, provider clients, grant signing keys, and diagnostics API outside ModuleContext and module-facing EventBus.

Required tests:
- unauthenticated, forged principal, mismatched subject, expired session, revoked session/grant, wrong runtime scope;
- role matrix positive and negative tests for every field;
- field escalation and unknown-field requests;
- provider timeout/error and malformed responses;
- repeated reads prove revocation is rechecked;
- immutable, allowlisted snapshots; no message, stack, secret, or arbitrary property leakage;
- module context inspection proves no identity provider, grant signer, authorizer, diagnostics registry, or active invocation records escape.

Acceptance: criteria 53, 55, and 56 remain NOT PROVEN until the real host identity adapter is integrated and the full negative/positive matrix passes on the exact audited SHA.

## 2A. Initial code change — diagnostics role/field enforcement

Implemented on this architecture branch after the plan was recorded:
- `src/core/shutdown-diagnostics.ts` now exports an explicit `DIAGNOSTICS_ROLE_FIELD_MATRIX`.
- `runtime_operator` is limited to lifecycle state, blocker codes, effective drain deadline, deadline source, and observation timestamp.
- `security_quality_reviewer` may additionally read the sanitized cause descriptor (name and allowlisted code only).
- Grant field arrays must be plain arrays with bounded length; duplicate, malformed, unknown, and role-escalated fields are denied.
- `src/core/index.ts` exports the matrix.
- `test/core/shutdown-diagnostics.test.ts` now includes positive/negative role-field cases and duplicate/escalation denial.

Evidence boundary:
- This is an implementation change plus authored regression tests; tests have NOT been executed in this environment.
- No CI run has been observed for this branch/commit.
- This does not prove criteria 55 or 56 PASS until tests and exact-head CI pass and independent review accepts the criterion evidence.
- Criterion 53 remains NOT PROVEN: the production server currently constructs `CoreEngine` without a diagnostics identity provider or authorizer, and no trusted authentication/session provider is wired into the Core Engine. The existing `principalId` parameter must not be treated as authenticated identity.
- Do not interpret this matrix as proof of end-to-end Host authentication.

## 3. Diagnostics cleanup regression

Add a deterministic test that:
- creates a shutdown blocker and records its safe diagnostic cause/code;
- observes diagnostics while shutdown is unresolved, using an authorized host principal;
- allows the blocked activity to settle and successful shutdown/cleanup to complete;
- reads diagnostics again and proves stale blocker codes and cause are absent/cleared;
- verifies the snapshot remains immutable and no prior snapshot is mutated;
- proves denied callers cannot infer the cleared or prior state.

The test must not rely on arbitrary sleeps. Use deferred promises/barriers and deterministic lifecycle synchronization.

## 4. Durable Audit Persistence (02)

Implement the separate contract in audit-persistence-contract-v1.md.

Required runtime behavior:
- durable acknowledgement of admission intent before protected handler work begins;
- distinct, correlated cancellation and terminal outcome records;
- idempotent eventId handling and explicit per-operation sequence;
- no silent fallback to in-memory mode;
- documented fail-closed behavior if intent cannot be persisted;
- distinct unresolved-audit signal if outcome append fails after execution;
- crash/restart reconciliation that records unknown outcomes as unknown, never as fabricated success/failure;
- bounded, host-authorized read/reconciliation access; no module access to storage handles.

The lifecycle sink must become an awaited host port for durable mode. Existing fire-and-forget EventBus publication is not evidence of durable intent/outcome persistence. Ensure persistence latency and failure do not create a second shutdown drain deadline or change §7's shared deadline semantics.

Required tests: crash after intent, pre-admission write failure, post-execution outcome write failure, duplicate retries, ordering gaps, corrupt/unknown schema, reconciliation idempotency, scope isolation, redaction, and module-access denial.

Acceptance: criterion 02 remains NOT PROVEN until a concrete durable adapter is configured and all failure/recovery tests pass. In-memory mode may remain an explicitly named development/test mode but must never be represented as durable.

## 5. Runtime Resource Capability Broker (49)

Implement the separate contract in runtime-resource-capability-contract-v1.md.

Required runtime behavior:
- host-authenticated principal/child identity;
- broker-owned resource registry and non-transferable capability objects;
- resource- and operation-scoped grants, runtime scope, lifecycle bounds, and revocation;
- child delegation only by attenuation; no privilege amplification;
- concrete adapters for each resource type actually used by protected handlers/policy delegates;
- validation at every adapter operation; raw handles never escape;
- parent cancellation and shutdown revoke or invalidate child capabilities while settlement remains tracked by the existing shared drain barrier;
- no fallback to ambient access when a capability is missing or invalid.

Threat-model limit:
This does not sandbox arbitrary same-process code. If modules can directly access process globals, filesystem, network, native bindings, or shared ambient APIs, the implementation must document that limitation. Do not claim arbitrary-code containment without an actual isolation boundary.

Required tests: forged/stale/expired/revoked capabilities, cross-scope access, operation-level least privilege, child attenuation, cancellation/revocation, registration-before-start, settlement/drain, concurrency/disposal races, adapter failures, raw-handle escape checks, and module-context inspection.

Acceptance: criterion 49 remains NOT PROVEN until broker plus concrete adapters and adversarial tests exist. A registry or opaque identifier alone is insufficient.

## 6. Traceability and evidence

Update the ENG-002 criterion matrix only after implementation:
- criterion identifier and exact normative statement;
- source file/symbol and commit SHA;
- deterministic test name(s) and result;
- CI run URL and platform matrix;
- limitations and residual risks;
- independent reviewer disposition.

The stale section 13 table must be reconciled with current source, exact SHA, and evidence. Do not convert "implemented" to PASS without criterion-level evidence.

## 7. Exit gate

The integrated remediation is ready for independent audit only when:
- all five criteria have concrete implementation and tests;
- diagnostics cleanup regression passes;
- no change to ENG-002 §7;
- full CI is green on the exact remediation head;
- traceability maps every criterion to source and test evidence;
- no known test is skipped or flaky without documented disposition.

Independent audit and Founder approval remain separate gates. This plan itself closes zero criteria.
