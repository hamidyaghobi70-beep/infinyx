# RINOVYX V0.1 Durable AI Usage and Spend Ledger — Draft

Status: ARCHITECTURE DRAFT — NOT APPROVED — NOT ENABLED

This document defines the minimum shared accounting boundary required before any external model provider can be activated for RINOVYX V0.1. It does not configure a provider, create credentials, transfer customer data, incur spend, or authorize deployment or migration execution.

## 1. Current state and reason for this design

The optional OpenAI-compatible adapter currently enforces process-local request and token ceilings. Those counters reset on process restart and UTC day rollover, are not shared across instances, and do not express provider currency cost. They are defense-in-depth controls only.

The runtime must continue using the deterministic local agents and DisabledModelPort until durable accounting, provider pricing, per-tenant limits, an operational kill switch, privacy controls, and staging verification are complete.

## 2. Required accounting invariants

1. A tenant's spend reservation and daily budget check must be atomic across concurrent API instances.
2. A request must have a tenant-scoped idempotency key. Replays must return the existing reservation/result and must never reserve or charge twice.
3. A reservation must be persisted before network dispatch. The reservation must cover the maximum configured input and output cost for the selected provider, model, pricing version, and request limits.
4. The dispatch boundary is explicit. Before dispatch, a failed request may release its reservation. After dispatch, timeout, connection loss, process crash, or ambiguous provider outcome must become UNKNOWN_OUTCOME; do not release the reserved maximum until reconciliation establishes the actual usage or confirms no billable request occurred.
5. A provider response is billable only when its provider identity, model identity, pricing version, currency, and input/output usage are validated. Missing or inconsistent usage fails closed.
6. Actual cost is calculated with integer arithmetic and conservative ceiling rounding. Floating-point currency arithmetic is prohibited.
7. Usage and pricing history are append-only. Corrections are compensating events; historical usage is never edited or deleted.
8. No prompt, customer message, access token, API key, or raw provider response is stored in the accounting ledger. Store only bounded metadata, request hash, usage quantities, and outcome codes.
9. Tenant isolation is enforced by PostgreSQL RLS and tenant-scoped keys. Platform-wide kill-switch authority is separate from merchant tenant authority.
10. Seller review remains mandatory for customer-facing output. Model output cannot directly send messages, publish campaigns, change prices, or execute commercial actions.

## 3. Proposed data model (names are provisional)

### 3.1 Immutable provider pricing versions

A platform-controlled pricing table should contain:
- provider_key and model_key;
- pricing_version and effective_from/effective_until, with a database constraint or controlled publication transaction preventing overlapping active versions for the same provider/model/currency;
- currency_code and currency_minor_unit_exponent;
- input_price_per_million_tokens_minor_units;
- output_price_per_million_tokens_minor_units;
- source/reference and approval metadata;
- immutable version identity.

Pricing must be explicitly approved before activation. Unknown model, missing price, expired price, unsupported currency, or ambiguous effective date means no dispatch. Never infer a price from a model name or silently use a default.

### 3.2 Tenant AI budget policy

A tenant-scoped policy should define:
- enabled/disabled state;
- daily and monthly spend ceilings in one explicitly selected currency;
- maximum requests and input/output token ceilings;
- allowed provider/model/pricing versions;
- effective dates and version;
- authorized approver and audit reference.

No tenant policy is implicitly enabled. A missing, expired, or inconsistent policy fails closed. A tenant budget must not be silently converted across currencies; currency conversion requires an approved, versioned source and policy.

### 3.3 Request reservation

A reservation record should include:
- reservation_id, tenant_id, operation_class, idempotency_key;
- canonicalization_version and request_hash_version, so retries remain stable across future serializer changes;
- provider_key, model_key, pricing_version;
- request_hash, bounded request metadata, created_at;
- reserved input/output token ceilings and reserved maximum cost;
- state: RESERVED, DISPATCH_AUTHORIZED, DISPATCHED, SETTLED, RELEASED, UNKNOWN_OUTCOME, or RECONCILIATION_REQUIRED;
- dispatch authorization epoch, dispatch and completion timestamps;
- correlation identifier and bounded error code.

Unique constraint: (tenant_id, operation_class, idempotency_key). This matches the operation-scoped idempotency contract and prevents accidental collisions between distinct operation classes. The reservation row must not contain prompt text or customer identifiers beyond the minimum internal reference needed for audit.

### 3.4 Append-only usage events

An immutable event stream should record reservation, dispatch authorization, dispatch attempt, settlement, release, unknown outcome, reconciliation, and administrative adjustment. Each event must reference tenant_id and reservation_id, carry a unique idempotency key, timestamp, event type, and bounded JSON metadata. Enforce append-only behavior with database privileges and mutation-rejection triggers.

Actual usage records input_tokens, output_tokens, cost_minor_units, currency, pricing_version, and provider request identifier only when safe and available. A provider request identifier is metadata, not proof of successful billing by itself.

### 3.5 Daily and monthly budget accounting

Budget checks must use a transactionally maintained tenant-period aggregate or an equivalently safe ledger-derived lock strategy. The reservation and aggregate increment must commit in the same database transaction. Settlement replaces the reservation amount with actual cost atomically; release decrements reserved exposure only when release is proven safe.

The accounting timezone and period boundary must be explicit and consistent. Do not mix UTC adapter counters with Tehran business-day settlement concepts. AI usage billing periods are a separate policy decision and must be versioned.

## 4. Request lifecycle

1. Validate tenant identity, agent permission, policy status, provider/model allowlist, pricing version, prompt size, output ceiling, and kill-switch state.
2. Calculate a conservative maximum cost using integer arithmetic.
3. In one database transaction, lock the tenant-period budget, verify limits, create the idempotent reservation, append the RESERVED event, and increase reserved exposure.
4. Commit before dispatch.
5. In a second database transaction, atomically verify that the reservation is still RESERVED and the current platform control epoch equals the captured epoch; if the kill switch is active or the epoch changed, deny dispatch. Otherwise transition to DISPATCH_AUTHORIZED and append the corresponding event. This is the durable authorization boundary, not proof that bytes reached the provider.
6. Invoke the provider at most once for a reservation unless the provider's idempotency contract is explicitly verified and a stable provider idempotency key derived from reservation_id is reused. Do not perform automatic retries for providers without proven idempotency semantics.
7. Record DISPATCHED only as an observation that the network handoff was attempted; it must not be interpreted as proof that the provider accepted or billed the request.
8. Validate the response and reported usage. Calculate actual cost from the pinned pricing version.
9. In one transaction, append the settlement event, write immutable actual usage, reduce reserved exposure, increase consumed exposure, and mark SETTLED.
10. If a request fails before dispatch authorization, append RELEASED and remove reserved exposure. After DISPATCH_AUTHORIZED, any process crash, timeout, connection loss, or uncertainty about whether the handoff occurred must become UNKNOWN_OUTCOME and retain the full reserved exposure. Do not retry automatically in this state.
11. Reconciliation is idempotent, auditable, bounded, and cannot exceed the original reservation without a new explicit authorization.

## 5. Security and operations

- Use a dedicated least-privilege database role or narrowly scoped SECURITY DEFINER functions; do not grant broad table mutation rights to the API role.
- Apply ENABLE and FORCE ROW LEVEL SECURITY to tenant-owned records. Every tenant-owned foreign key and uniqueness boundary must include tenant_id where needed to prevent cross-tenant references.
- Platform pricing, global provider enablement, and kill-switch administration require platform-staff permissions and independent audit.
- Secrets are injected through the deployment secret manager and never persisted in plaintext database rows, logs, PR descriptions, or telemetry.
- The kill switch must prevent new reservations and new dispatch authorizations. A monotonic platform control epoch must be checked atomically when a RESERVED request transitions to DISPATCH_AUTHORIZED; a stale reservation from an earlier epoch cannot obtain dispatch authorization after the switch changes.
- A dispatch authorization already committed before the kill-switch transition is considered in flight and cannot be assumed cancellable at the provider. The switch must not erase or rewrite those reservations; ambiguous outcomes remain UNKNOWN_OUTCOME and retain reserved exposure.
- Monitor reserved exposure, settled cost, unknown outcomes, budget denials, provider failures, and reconciliation age. Alerting failure must not disable enforcement.
- Provider calls use HTTPS, bounded deadlines, bounded concurrency, strict response limits, no automatic retries unless idempotency semantics are proven, and an explicit egress allowlist.
- Data minimization must be defined per agent task before any customer text is sent externally. No sensitive or unnecessary customer data is sent by default.

## 6. Required tests before activation

- Concurrent reservations at the exact tenant budget boundary across multiple DB connections and application instances.
- Duplicate idempotency keys, transaction rollback, process crash before dispatch, crash after dispatch authorization, crash after network handoff, timeout, and ambiguous network outcome.
- Correct integer rounding, pricing-version pinning, effective-date boundaries, currency mismatch, and missing pricing.
- Tenant RLS isolation, cross-tenant foreign-key rejection, API-role least privilege, and platform-staff separation.
- Kill-switch behavior during new requests and in-flight requests, including stale authorization attempts.
- Settlement/release/reconciliation idempotency and append-only enforcement.
- Multi-instance daily/monthly limit enforcement and timezone-boundary tests.
- Prompt/data minimization and log/telemetry redaction tests.
- Seller approval remains required and no agent route can directly send or publish provider output.

## 7. Decisions still required from Founder

The following are intentionally unresolved:
- approved provider(s), model(s), and permitted deployment region;
- pricing source and currency for accounting;
- per-tenant daily/monthly spend ceiling and request/token quotas;
- whether any pilot tenant may use external AI at all;
- approved data categories and retention rules for provider processing;
- AI budget period timezone and reset boundary;
- platform authority permitted to enable/disable providers and modify approved pricing.

No rate, currency, quota, provider, or tenant default may be invented in code. Until these decisions and independent security review are complete, external AI remains disabled.

## 8. Non-authorization

This draft is not approval to merge, execute a migration, provision credentials, connect a provider, send customer data, incur model spend, deploy, activate a worker, or begin a pilot. Those actions require their respective explicit approvals and verified staging evidence.

## 9. Required idempotency and accounting clarifications

- The idempotency key is scoped to the authenticated tenant and the operation class. The canonical request hash must cover every input that can change provider execution or cost, including provider/model, pinned pricing version, normalized prompt payload hash, input/output ceilings, and relevant generation parameters.
- If an existing (tenant_id, operation_class, idempotency_key) reservation is found with the same canonical request hash, return its existing state/result without creating another reservation or dispatch. If the hash differs, reject with a stable conflict response (for example, HTTP 409 idempotency_key_reused) and do not disclose the prior request payload or result.
- Hash canonicalization must be deterministic and versioned. A canonicalization-version change must not silently make an old key appear to represent a new request.
- Cost calculation must specify the exact integer formula and overflow behavior. Use a sufficiently wide exact numeric intermediate for token_count × price_per_million and apply ceiling division by 1,000,000 separately for input and output before summing. Reject overflow, negative values, and currency/exponent mismatch; never fall back to floating point.
- The period aggregate key must include tenant_id, currency_code, period_kind, period_start, and policy_version (or an equivalent immutable policy identity). Store reserved_minor_units and settled_minor_units separately; enforce non-negative values and overflow-safe updates. Reserved and settled exposure must remain separately observable. Currency conversion is prohibited unless a separately approved, versioned FX policy exists.
- The dispatch protocol must document the crash windows between persisting DISPATCHED and invoking the network client. If the implementation cannot prove that dispatch did not occur, it must retain the reservation as UNKNOWN_OUTCOME. A provider request ID alone is insufficient evidence to release or settle.
- Reconciliation must define its evidence sources and authorized actor. If provider-side usage cannot be retrieved or independently verified, retain the conservative reserved exposure and require a separately audited manual resolution; never auto-release solely because a timeout elapsed.
- The schema must enforce tenant-scoped foreign keys for reservations, events, pricing references, and aggregates where applicable. Append-only event enforcement must include UPDATE/DELETE denial for the runtime roles, with narrowly scoped owner-controlled corrective paths.
- The API contract must define safe retry behavior for RESERVED, DISPATCHED, SETTLED, RELEASED, and UNKNOWN_OUTCOME states, including which states can be resumed and which must return a pending/conflict response.

## 10. Dispatch crash-window contract (required implementation rule)

The durable reservation and dispatch protocol must distinguish permission to send from evidence that sending occurred:

- RESERVED means budget exposure is committed, but no provider dispatch is authorized.
- DISPATCH_AUTHORIZED is written in a committed transaction that checks the current kill-switch state and monotonic control epoch. Only the worker that wins this transition may attempt the handoff.
- DISPATCHED records that the network handoff was attempted. It is not evidence of provider acceptance, successful completion, or billable usage.
- The worker must never reclaim and send a DISPATCH_AUTHORIZED or DISPATCHED reservation merely because a lease expired. A lease timeout cannot prove that the earlier worker did not send.
- A crash after DISPATCH_AUTHORIZED but before a provable handoff is UNKNOWN_OUTCOME. A crash after handoff but before recording the response is also UNKNOWN_OUTCOME. Both retain the full reservation pending reconciliation.
- For a provider with verified idempotency support, a retry may be considered only with the exact same provider idempotency key, request body identity, and within the provider's documented idempotency retention window. Otherwise, no automatic retry is permitted.
- A reservation may be RELEASED after authorization only with independent evidence that no provider handoff occurred and no billable request can exist. Absence of a locally recorded provider request ID is not such evidence.
- Reconciliation must use provider-side usage/status evidence or a separately authorized, independently reviewed manual resolution. Time elapsed, worker restart, or an empty local response field is never sufficient by itself.

These rules intentionally favor bounded financial exposure over automatic recovery. They may leave a reservation in UNKNOWN_OUTCOME until evidence is available; the system must expose and alert on that state rather than silently release it.

## 11. Transaction locking and idempotency race contract

The implementation must make concurrent request admission deterministic across database connections and application instances:

- Resolve the authenticated tenant and validate the operation class before accepting an idempotency key. Never accept tenant_id from an untrusted request body as the accounting identity.
- Use a single documented lock order for all ledger write paths: platform control row (only when the operation needs a consistent control snapshot), tenant-period aggregate rows in stable sorted key order, then the reservation row, then append-only event insertion. Every transaction touching more than one of these resources must follow the same order to reduce deadlocks.
- Reservation creation must rely on the database unique constraint for (tenant_id, operation_class, idempotency_key), not a prior application-level SELECT. Concurrent first submissions may race; exactly one insert may win. The losing transaction must read the committed winner in a fresh transaction and compare the canonical request hash before returning the existing state or a stable 409 idempotency_key_reused response.
- A uniqueness conflict must not continue with a second budget increment or event append. Reservation insert and aggregate increment must be one transaction so rollback leaves neither side effect.
- The budget aggregate row must be created race-safely and then locked with SELECT ... FOR UPDATE (or an equivalently proven serializable strategy). All competing reservations for the same tenant/currency/period/policy key must serialize through that row. If the aggregate cannot be locked or updated safely, deny admission; never bypass the budget check.
- For multi-currency policies, maintain separate aggregates per currency and prohibit implicit conversion or cross-currency summation. A policy must specify which currency budget applies to each provider pricing version.
- The kill-switch epoch update and dispatch authorization must serialize on the same platform-control row. The authorization transaction must lock/read the authoritative row and conditionally transition only a RESERVED reservation whose captured epoch equals the current epoch and whose provider-enabled flag remains true. A kill-switch update must increment the epoch in the same transaction that disables dispatch. This gives a clear ordering: authorization committed first is in-flight; kill switch committed first blocks authorization.
- Any serialization failure, deadlock victim, lock timeout, uniqueness ambiguity, or database connectivity failure before a confirmed commit returns a safe retryable/pending response and performs no provider call. The caller must reuse the same idempotency key. Never infer commit success from a lost connection.
- Add database-level checks for non-negative counters, bounded token counts, valid state values, and non-negative reserved/settled monetary amounts. State transitions must be enforced through narrow functions or conditional updates; the API role must not be able to set arbitrary states or edit historical events directly.

These are implementation requirements, not a claim that the current adapter already satisfies them. They must be demonstrated by concurrent PostgreSQL integration tests before external AI can be enabled.


## 12. PostgreSQL implementation review constraints (cross-checked against current RINOVYX migrations)

The existing finance and settlement migrations provide useful patterns, but the AI ledger must not reuse the finance executor role or inherit finance permissions.

- Create a dedicated non-login AI ledger executor role with NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, and NOBYPASSRLS. Do not grant it membership to the finance executor or worker roles.
- Keep the ordinary API role without direct INSERT/UPDATE/DELETE privileges on ledger, reservation, pricing, policy, aggregate, event, or control tables. Expose narrowly scoped database functions for reservation, dispatch authorization, settlement, release, and reconciliation.
- Tenant-owned AI tables must use ENABLE ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY. Policies must bind tenant_id to the authenticated transaction context. Every foreign key crossing tenant-owned records must include tenant_id in the referenced key.
- Security-definer functions must pin search_path to pg_catalog and the required schema, validate the authenticated tenant context, validate operation-specific arguments, and be owned by the dedicated AI role. Revoke function execution from PUBLIC and grant only the required function signatures to the runtime role.
- Do not copy the existing finance executor's BYPASSRLS privilege into the AI subsystem. If a platform-wide control operation genuinely requires cross-tenant visibility, isolate it behind a separate platform-control function and independently audited permission; do not broaden the tenant ledger executor.
- The platform kill-switch record and monotonic control epoch must be updated only by an independently authorized platform operator. Tenant API credentials cannot modify the switch, pricing publication, provider allowlists, or tenant budget policy.
- Immutable event tables must deny UPDATE and DELETE to runtime roles. Corrections are compensating events; a migration owner or narrowly authorized audited correction path must not become a general runtime bypass.
- Use exact numeric/integer arithmetic with explicit bounds before casting to PostgreSQL bigint. Aggregate updates, reservation state transitions, and event insertion must share one transaction. Add uniqueness constraints and foreign keys for tenant + operation + idempotency key, tenant + reservation + event idempotency key, and tenant + currency + period + policy version.
- Migration must be forward-only and preflight required identity/tenant/audit foundations, role nonexistence, and conflicting schema objects. Migration CI must test fresh install, existing populated database upgrade, RLS under the actual runtime role, grants, and denied cross-tenant access. Migration execution remains separately gated and is not authorized by this architecture draft.

### Review disposition

Architecture direction is acceptable for continued draft design only. It is not implementation approval. The critical design boundary is that the AI accounting subsystem has its own least-privilege role and functions, with no inherited finance-worker or finance-verifier authority. Implementation should begin only after the data model, transaction contracts, and test matrix are converted into a separately reviewed migration/runtime plan.


## 13. Normative reservation state-transition matrix

Only the following transitions are permitted. Enforce them in database functions or conditional state updates; reject every unlisted transition.

| Current state | Permitted next state | Required condition |
|---|---|---|
| RESERVED | DISPATCH_AUTHORIZED | Atomic kill-switch/provider-enabled/epoch check succeeds; budget reservation is committed |
| RESERVED | RELEASED | Provider dispatch has not been authorized and no handoff was attempted |
| DISPATCH_AUTHORIZED | DISPATCHED | The single authorized worker records that it attempted the network handoff |
| DISPATCH_AUTHORIZED | UNKNOWN_OUTCOME | Worker crash, timeout, lost connection, or any uncertainty about whether handoff occurred |
| DISPATCH_AUTHORIZED | RELEASED | Only independent evidence proves no handoff occurred and no billable provider request can exist |
| DISPATCHED | SETTLED | Provider identity, model, pinned pricing, currency, and usage are validated; settlement commits atomically |
| DISPATCHED | UNKNOWN_OUTCOME | Response/usage is missing, malformed, contradictory, or otherwise ambiguous |
| UNKNOWN_OUTCOME | SETTLED | Authoritative provider-side evidence establishes billable usage and validates the pinned pricing |
| UNKNOWN_OUTCOME | RELEASED | Independent authoritative evidence establishes that no billable request occurred; elapsed time alone is insufficient |
| UNKNOWN_OUTCOME | RECONCILIATION_REQUIRED | Automated evidence sources cannot resolve the outcome and an authorized manual review is required |
| RECONCILIATION_REQUIRED | SETTLED | Independently reviewed evidence validates billable usage and settlement |
| RECONCILIATION_REQUIRED | RELEASED | Independently reviewed evidence proves no billable request occurred |

SETTLED and RELEASED are terminal states. Corrections after settlement must be compensating ledger events and must not reopen or rewrite the reservation. A reconciliation decision must record evidence class, evidence reference, actor identity, timestamp, and decision reason without storing prompts, customer messages, credentials, or raw provider responses.

A state transition and its corresponding append-only event, aggregate adjustment, and usage record (when applicable) must commit in one database transaction. If any component fails, the entire transaction rolls back. No application caller may directly mutate the state column or append events outside the approved transition functions.


## 14. Concrete PostgreSQL schema blueprint (draft, not executable SQL)

The following logical schema is the implementation target. Physical names, column types, and migration numbering must be reconciled with the current repository before authoring a migration. No production schema is changed by this document.

### 14.1 Platform-controlled tables

- `ai_platform_control`: singleton key, provider_dispatch_enabled, monotonically increasing control_epoch, updated_at, updated_by. Exactly one authoritative row. Tenant roles cannot read or mutate this table directly.
- `ai_provider_pricing_versions`: immutable provider/model/version, currency and minor-unit exponent, input/output price per million tokens, effective interval, source reference, approval actor and timestamp, publication state. Enforce non-negative prices, valid currency/exponent, unique version identity, and no overlapping published effective intervals for a provider/model/currency.
- `ai_provider_allowlist`: immutable or versioned provider/model/region capability policy. Activation is explicit and platform-controlled; a missing allowlist row denies dispatch.

### 14.2 Tenant-owned tables

- `ai_tenant_budget_policies`: tenant_id, immutable policy_version, currency, daily/monthly limits, request/token ceilings, provider/model allowlist references, enabled flag, effective interval, approver and audit reference. Policy changes create a new version; never rewrite a policy used by a reservation.
- `ai_usage_reservations`: tenant_id, reservation_id, operation_class, idempotency_key, canonicalization_version, request_hash, provider/model/pricing version, budget_policy_version, period keys, input/output token ceilings, reserved cost by currency, state, captured control_epoch, timestamps, bounded error code. Unique (tenant_id, operation_class, idempotency_key). Include tenant-scoped unique keys needed by composite foreign keys.
- `ai_usage_events`: tenant_id, event_id, reservation_id, event_type, event_idempotency_key, actor class/id, occurred_at, evidence class/reference, bounded metadata. Unique (tenant_id, reservation_id, event_idempotency_key); FK (tenant_id, reservation_id) to the reservation. Append-only for runtime roles.
- `ai_usage_records`: tenant_id, usage_id, reservation_id, provider/model/pricing version, input/output tokens, input/output cost minor units, total cost minor units, currency, provider request reference (if safe), settled_at. Unique (tenant_id, reservation_id); one successful settlement per reservation.
- `ai_budget_period_aggregates`: tenant_id, currency, period_kind, period_start, policy_version, reserved_minor_units, settled_minor_units, reserved_requests, settled_requests, updated_at. Unique over the full aggregate key. Enforce all counters non-negative and bounded.
- `ai_reconciliation_cases` (if needed as a separate operational queue): tenant_id, reservation_id, case_state, evidence classification/reference, assigned actor, resolution actor/time, resolution reason. Do not duplicate financial amounts as a second source of truth; reference the reservation and append-only events.

All tenant-owned primary/unique keys referenced by another tenant-owned table must include tenant_id. Use restrictive deletion behavior; tenant deletion must not cascade-delete financial/accounting history. Retention or erasure must use a separately approved anonymization policy that preserves accounting integrity.

### 14.3 Database function boundary

Expose narrow functions rather than granting table writes to API/worker roles. Exact SQL signatures are finalized only after the existing identity and tenant transaction context are verified.

- `ai_reserve_usage(...)`: validates authenticated tenant context, active budget policy, provider/model/pricing eligibility, period boundaries and limits; calculates exact maximum cost; inserts reservation/event and increments reserved aggregates atomically. Returns reservation ID and state only.
- `ai_authorize_dispatch(reservation_id)`: locks authoritative control row and reservation in the prescribed order; checks enabled flag and captured epoch; conditionally transitions RESERVED to DISPATCH_AUTHORIZED and appends event atomically. Returns a one-time authorization result; no direct provider call occurs inside PostgreSQL.
- `ai_mark_dispatch_attempted(reservation_id, attempt_metadata)`: records the authorized worker's attempt as DISPATCHED. It must not create a second attempt or imply provider acceptance.
- `ai_mark_unknown_outcome(reservation_id, bounded_reason)`: transitions an eligible post-authorization state to UNKNOWN_OUTCOME while retaining reserved exposure.
- `ai_settle_usage(reservation_id, validated_usage, provider_evidence)`: validates pinned provider/model/pricing/currency and token ceilings; computes cost using exact numeric intermediates; atomically appends event, inserts usage record, moves reserved to settled aggregate exposure, and marks SETTLED.
- `ai_release_reservation(reservation_id, evidence)`: only permits pre-authorization release or post-authorization release with independently verifiable no-billable-request evidence. Atomically appends event and reduces reserved exposure.
- `ai_open_reconciliation_case(reservation_id, reason)` and `ai_resolve_reconciliation_case(...)`: restrict manual resolution to a separately authorized independent reviewer, require evidence reference and actor, and route outcomes through settlement/release functions. Manual action cannot directly edit states or aggregates.
- `ai_publish_pricing_version(...)`, `ai_publish_tenant_budget_policy(...)`, and `ai_set_platform_control(...)`: platform-staff-only operations with independent audit. Tenant API and AI executor roles cannot invoke these.

Every function must validate caller identity/tenant context itself; do not rely solely on router-level authorization. Security-definer functions pin search_path, use schema-qualified references, reject null/invalid arguments, and have explicit PUBLIC revocations and narrowly scoped grants.

### 14.4 Exact monetary arithmetic

For each dimension, compute with an exact wide numeric intermediate:
`ceil(token_count * price_per_million_minor_units / 1,000,000)`.
Compute input and output separately, then sum. Validate token counts and prices before multiplication, check the result against configured bounds before conversion to bigint, and reject overflow. Do not round down, use floating point, or silently saturate. The database and application must use the same test vectors.

### 14.5 Period aggregation

Daily and monthly periods are distinct rows. A reservation increments reserved exposure in every applicable period aggregate in one transaction; settlement moves the corresponding reserved exposure to settled exposure in those same aggregates. Release removes reserved exposure only. If daily and monthly policy boundaries use different timezone rules, calculate and persist both period_start values at reservation time from the immutable policy version. Later policy changes must not move an existing reservation between periods.

### 14.6 Migration sequence proposal

1. Preflight: verify existing tenant identity context, API role names, migration conventions, schema ownership, RLS helper functions, and audit event patterns. Fail if expected roles or objects conflict.
2. Create dedicated AI non-login executor role and required schema objects; do not grant finance role membership or BYPASSRLS.
3. Create platform control, pricing, allowlist, tenant policy, reservation, event, usage, aggregate, and optional reconciliation tables with checks, composite keys, and restrictive foreign keys.
4. Enable and FORCE RLS on every tenant-owned table; add policies tied to the verified transaction tenant context.
5. Create append-only enforcement and narrow SECURITY DEFINER functions; revoke PUBLIC and broad table/function privileges; grant only exact required signatures.
6. Add rollback-safe, forward-only migration validation and tests against fresh and populated databases.
7. Add repository integration layer and tests only after schema/role contracts are reviewed. Keep the runtime adapter disconnected until durable ledger tests and Founder decisions pass.
8. Run migration only in an explicitly approved staging environment; production execution is a separate approval.

### 14.7 Required acceptance evidence

The implementation PR must attach:
- schema diff and role/grant matrix;
- proof that the API role has no direct table writes and the AI executor is NOBYPASSRLS;
- RLS tests executed as the actual API and AI runtime roles, including cross-tenant denial;
- concurrent PostgreSQL tests with independent connections for duplicate idempotency keys, exact budget-boundary admission, daily/monthly aggregate updates, and kill-switch/dispatch races;
- crash-window tests proving that DISPATCH_AUTHORIZED/DISPATCHED reservations are never reclaimed for blind resend;
- exact arithmetic test vectors for rounding, overflow, negative inputs, currency mismatch, and pricing-version pinning;
- append-only and invalid-state-transition denial tests;
- populated-database upgrade and fresh-install migration tests;
- redaction tests proving prompts, customer content, secrets, and raw provider responses are absent from ledger rows, logs, and telemetry.

## 15. Review checklist and current disposition

- [x] Durable reservation precedes dispatch.
- [x] Tenant + operation scoped idempotency and canonical request hash.
- [x] Budget reservation and aggregate updates are atomic by contract.
- [x] UNKNOWN_OUTCOME retains conservative reserved exposure.
- [x] Kill-switch epoch fences stale dispatch authorization.
- [x] Immutable pricing and usage history.
- [x] Exact integer monetary arithmetic and overflow rejection.
- [x] Explicit reservation state-transition matrix.
- [x] Dedicated AI role; no inherited finance executor/BYPASSRLS privileges.
- [x] RLS, tenant-scoped foreign keys, append-only enforcement.
- [x] Migration sequence and required integration acceptance evidence.
- [x] Physical schema names and tenant-context mechanism verified against current repository implementation (see Repository-specific mapping below).
- [x] Exact database role names, ownership, grants and migration conventions verified against current repository (see Repository-specific mapping below).
- [ ] Independent security review of concrete SQL and SECURITY DEFINER functions.
- [ ] Founder decisions on provider, pricing currency/source, quotas, data policy, timezone and activation authority.
- [ ] Implementation and multi-connection PostgreSQL evidence.

Disposition: COMPLETE FOR ARCHITECTURE DRAFTING; NOT APPROVED FOR IMPLEMENTATION OR ACTIVATION. The remaining unchecked items require repository-specific verification, independent review, or Founder decisions. Do not represent this draft as a production-ready schema or as completed implementation.


## 16. Repository-specific mapping — verified against current source

This section records source-backed implementation facts so a later migration plan does not invent local conventions. It does not approve the schema or authorize implementation.

### Identity and tenant context
- The canonical tenant RLS context currently used by the repository is the transaction-local PostgreSQL setting `app.tenant_id`; the foundational tenant policies compare tenant columns against `current_setting('app.tenant_id', true)`.
- Tenant-owned tables use `ENABLE ROW LEVEL SECURITY` and `FORCE ROW LEVEL SECURITY`. New AI tenant tables must follow both settings and use the same established tenant context, but database functions must still validate the authenticated caller and tenant rather than trusting an arbitrary request-supplied tenant ID.
- The current API database group role is `infinyx_app`, created/validated as `NOLOGIN NOBYPASSRLS`. The deployed login is expected to be a separately provisioned member of that group.

### Existing privileged roles — do not reuse
- `infinyx_platform_finance_executor` is a dedicated finance SECURITY DEFINER owner with `BYPASSRLS`; it is strictly out of bounds for AI accounting.
- `infinyx_rinovyx_worker` is a separate `NOLOGIN NOBYPASSRLS` group for the RINOVYX settlement/suspension worker. It has only the explicitly granted worker-function execution boundary and must not be reused for AI.
- The AI subsystem therefore needs its own dedicated role boundary, separate from the API, finance executor, and RINOVYX settlement worker. The proposed AI role must remain `NOBYPASSRLS`; no membership inheritance from either privileged role is permitted.

### Audit and migration conventions
- The established append-only audit table is `public.security_audit_events`; migration 020 installs mutation rejection and forced RLS. New AI events should be separately tenant-scoped and append-only, with any platform-level administrative audit routed through a narrowly scoped, independently authorized boundary.
- The repository uses `node-pg-migrate` CommonJS migration files under `migrations/`, numbered sequentially through migration 041 on the reviewed RINOVYX branch. The package scripts explicitly validate migration source files and keep migration execution separate from server startup.
- Existing RINOVYX cross-tenant workers demonstrate that the API role must not receive EXECUTE on cross-tenant worker functions. Their separate worker login is provisioned outside application startup. AI background processing must follow an equally explicit and independently reviewed privilege design.

### Consequence for the implementation plan
- Tenant-scoped reservation and usage functions should execute only under the authenticated tenant context and the dedicated AI role, with RLS enforced.
- Platform pricing publication and global kill-switch mutation are platform-control operations; they must not be bundled into the tenant API function grants or delegated to the ordinary AI executor.
- If a future worker must reconcile multiple tenants, its narrow cross-tenant capability must be designed and tested explicitly without granting `BYPASSRLS`; a caller-supplied tenant identifier alone is not an authorization mechanism.
- The concrete migration plan must specify function ownership, caller validation, RLS behavior under `FORCE ROW LEVEL SECURITY`, and exact grants before SQL is authored. This is a design gate, not permission to create or run the migration.
