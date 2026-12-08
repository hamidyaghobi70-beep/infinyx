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
- pricing_version and effective_from/effective_until;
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
- reservation_id, tenant_id, idempotency_key;
- provider_key, model_key, pricing_version;
- request_hash, bounded request metadata, created_at;
- reserved input/output token ceilings and reserved maximum cost;
- state: RESERVED, DISPATCHED, SETTLED, RELEASED, UNKNOWN_OUTCOME, or RECONCILIATION_REQUIRED;
- dispatch and completion timestamps;
- correlation identifier and bounded error code.

Unique constraint: (tenant_id, idempotency_key). The reservation row must not contain prompt text or customer identifiers beyond the minimum internal reference needed for audit.

### 3.4 Append-only usage events

An immutable event stream should record reservation, dispatch, settlement, release, unknown outcome, reconciliation, and administrative adjustment. Each event must reference tenant_id and reservation_id, carry a unique idempotency key, timestamp, event type, and bounded JSON metadata. Enforce append-only behavior with database privileges and mutation-rejection triggers.

Actual usage records input_tokens, output_tokens, cost_minor_units, currency, pricing_version, and provider request identifier only when safe and available. A provider request identifier is metadata, not proof of successful billing by itself.

### 3.5 Daily and monthly budget accounting

Budget checks must use a transactionally maintained tenant-period aggregate or an equivalently safe ledger-derived lock strategy. The reservation and aggregate increment must commit in the same database transaction. Settlement replaces the reservation amount with actual cost atomically; release decrements reserved exposure only when release is proven safe.

The accounting timezone and period boundary must be explicit and consistent. Do not mix UTC adapter counters with Tehran business-day settlement concepts. AI usage billing periods are a separate policy decision and must be versioned.

## 4. Request lifecycle

1. Validate tenant identity, agent permission, policy status, provider/model allowlist, pricing version, prompt size, output ceiling, and kill-switch state.
2. Calculate a conservative maximum cost using integer arithmetic.
3. In one database transaction, lock the tenant-period budget, verify limits, create the idempotent reservation, append the RESERVED event, and increase reserved exposure.
4. Commit before dispatch.
5. Mark DISPATCHED and append the dispatch event before or atomically with the controlled network handoff. The implementation must define the exact crash boundary; if it cannot prove whether dispatch occurred, classify the reservation UNKNOWN_OUTCOME.
6. Validate the response and reported usage. Calculate actual cost from the pinned pricing version.
7. In one transaction, append the settlement event, write immutable actual usage, reduce reserved exposure, increase consumed exposure, and mark SETTLED.
8. If the request provably never left the process, append RELEASED and remove reserved exposure. If outcome is ambiguous, retain the reserved exposure and queue reconciliation.
9. Reconciliation is idempotent, auditable, bounded, and cannot exceed the original reservation without a new explicit authorization.

## 5. Security and operations

- Use a dedicated least-privilege database role or narrowly scoped SECURITY DEFINER functions; do not grant broad table mutation rights to the API role.
- Apply ENABLE and FORCE ROW LEVEL SECURITY to tenant-owned records. Every tenant-owned foreign key and uniqueness boundary must include tenant_id where needed to prevent cross-tenant references.
- Platform pricing, global provider enablement, and kill-switch administration require platform-staff permissions and independent audit.
- Secrets are injected through the deployment secret manager and never persisted in plaintext database rows, logs, PR descriptions, or telemetry.
- The kill switch must stop new reservations and dispatches immediately. It must not erase or rewrite in-flight reservations or accounting history.
- Monitor reserved exposure, settled cost, unknown outcomes, budget denials, provider failures, and reconciliation age. Alerting failure must not disable enforcement.
- Provider calls use HTTPS, bounded deadlines, bounded concurrency, strict response limits, no automatic retries unless idempotency semantics are proven, and an explicit egress allowlist.
- Data minimization must be defined per agent task before any customer text is sent externally. No sensitive or unnecessary customer data is sent by default.

## 6. Required tests before activation

- Concurrent reservations at the exact tenant budget boundary across multiple DB connections and application instances.
- Duplicate idempotency keys, transaction rollback, process crash before dispatch, crash after dispatch, timeout, and ambiguous network outcome.
- Correct integer rounding, pricing-version pinning, effective-date boundaries, currency mismatch, and missing pricing.
- Tenant RLS isolation, cross-tenant foreign-key rejection, API-role least privilege, and platform-staff separation.
- Kill-switch behavior during new requests and in-flight requests.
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
