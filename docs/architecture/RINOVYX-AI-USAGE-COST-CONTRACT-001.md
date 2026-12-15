# RINOVYX — AI Usage, Quota and Provider Cost Contract
**ID:** RINOVYX-AI-USAGE-COST-CONTRACT-001  
**Revision:** R0.1.0  
**Status:** DRAFT — PARTIAL PROVIDER-COST IMPLEMENTATION ON PRIVATE EXPERIMENTAL BRANCH — NOT APPROVED FOR PROVIDER ACTIVATION OR CUSTOMER BILLING  
**Related decisions:** DEC-FIN-07, DEC-FIN-08, DEC-SEC-01.  
**Related documents:** FIN-003, FIN-004, FIN-007, RINOVYX-FIN-LEDGER-CONTRACT-001, RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001.

> Scoped source changes for the private Hana adapter and integration with the existing provider-cost ledger are authorized only on the private experimental branch. This does not authorize provider selection/connection, paid benchmarks, customer AI credits, customer billing, financial activation, publication, merge, release or deployment.

## 1. Purpose and current status

Define a safe, tenant-isolated, model-aware usage-credit system and independent provider-cost reconciliation. AI Credits are internal service-consumption units, not cash, stored value, transferable assets or provider tokens.

Repository evidence establishes agent/model execution abstractions but does not establish a dedicated AI usage ledger, atomic reservation store, metering registry, provider usage import, cost repository, authenticated usage API or durable reconciliation worker.

**Disposition:** architecture defined; quota enforcement and provider-cost attribution NOT IMPLEMENTED / NOT PROVEN. Numeric plan allowances remain intentionally unset pending measured, authorized benchmarks.

## 2. Three independent records

### 2.1 Subscription entitlement
Subscription domain publishes the immutable plan/entitlement version and the period to which included AI allowance applies. Subscription payment does not itself debit AI credits.

### 2.2 Customer AI usage ledger
Records allowance grants, reservations, measured credit debits, releases and linked adjustments. It is authoritative for customer available credits.

### 2.3 Provider-cost ledger
Records provider-reported billable usage and cost, immutable provider/model price schedule, raw units/currency, normalized cost and reconciliation variance. It is authoritative for provider cost evidence.

Customer credits are not a proxy for provider cost. Provider cost is not directly presented as customer credit balance. No automatic netting with Subscription or Commission.

## 3. Credit and pricing model

- Each eligible plan receives a finite monthly included AI Credit allowance.
- Numeric allowances for Basic, Professional, Pro and Business remain unset until provider/model price schedules and representative Persian workload benchmarks are available.
- Each plan also needs explicit per-request maximum and tenant concurrency/reservation ceiling; numeric limits remain open.
- Credits are model-aware normalized service units. They are not one token or one request.
- A versioned conversion schedule maps measured billable dimensions to credits.
- The effective provider/model price schedule maps provider billable dimensions to actual provider cost.
- Every request snapshots both schedules and the entitlement grant/version that authorized it.
- Billable dimensions include at least input/output tokens and any separately billed cached/reasoning tokens, tool calls, image/audio/video units or other provider-specific operation units when applicable.
- Preserve raw provider units and normalized units. Unknown dimensions cannot be silently treated as zero.
- Money uses canonical ISO currency and integer/decimal-safe arithmetic; no binary floating point. Preserve source currency/amount and normalization/FX evidence separately.

## 4. Allowance accounting

For a tenant and billing period:

`available_credits = opening_allowance + valid_grants + explicit_topups - committed_usage - active_reservations - valid_expiry_or_reversal_debits`

The expression is a conceptual projection; every term is derived from append-only events and the exact policy version. A cached balance is never authoritative.

- Included allowance resets at each subscription billing-period boundary.
- No carryover in V0.1.
- No automatic overage or automatic paid top-up.
- Any future top-up requires explicit purchase consent, disclosed price, immutable purchase evidence and separate Founder approval.
- At exhaustion, stop new billable AI requests before provider handoff; preserve non-AI features and store data.
- Trial allowance is finite and lower than paid allowance; numeric value pending benchmark and eligibility policy.
- Upgrade allowance changes only after verified subscription payment; downgrade takes effect next period.
- No retroactive quota recalculation.
- Proposed 70%/90% warnings are UX defaults only, not enforcement thresholds until approved and tested.

## 5. Request and reservation protocol

Every logical billable request has:
- stable request ID;
- tenant and authenticated actor identity;
- tenant-scoped idempotency key;
- canonical request fingerprint;
- operation category and model/provider routing decision;
- estimated billable dimensions and maximum credit reservation;
- entitlement, credit-conversion and provider-price versions;
- request/attempt correlation IDs.

Protocol:
1. Authenticate principal and active tenant membership; authorize feature and plan entitlement.
2. Validate request and per-request/tenant limits before reservation.
3. Estimate maximum billable usage under the effective conversion version.
4. Atomically reserve credits using conditional balance/version check and unique idempotency key.
5. Persist request, reservation and dispatch intent before external handoff.
6. Dispatch only after durable reservation succeeds.
7. Persist provider attempt identity and all provider response/usage evidence.
8. If actual usage is determinable, calculate credits using the snapshotted schedule; commit debit once and release unused reservation in the same logical settlement.
9. If no billable execution is authoritatively proven, release reservation with evidence.
10. If outcome is ambiguous, mark UNKNOWN_OUTCOME and retain reservation pending reconciliation.

If reservation fails, provider dispatch must not occur. A duplicate client request with the same idempotency key and fingerprint returns the existing request status; conflicting fingerprint reuse is rejected.

## 6. Independent state dimensions

Logical request:
RECEIVED → VALIDATED → RESERVED → DISPATCHING → COMPLETED | FAILED | CANCELLED | UNKNOWN_OUTCOME.

Provider attempt:
CREATED → HANDOFF_PENDING → ACCEPTED → RESPONSE_RECEIVED | REJECTED | TIMED_OUT | CONNECTION_LOST | UNKNOWN_OUTCOME.

Customer financial usage:
NOT_RESERVED → RESERVED → SETTLED | RELEASED | UNKNOWN_OUTCOME → RECONCILED.

Provider cost:
NOT_OBSERVED → OBSERVED → MATCHED | VARIANCE_OPEN | UNKNOWN_OUTCOME → RECONCILED.

Do not compress these dimensions into a single status. A completed user-facing response does not necessarily prove provider cost reconciliation. A failed request may still have billable usage.

## 7. UNKNOWN_OUTCOME and retry

- Timeout after possible handoff is UNKNOWN_OUTCOME, not failure.
- Retain reservation and preserve all attempt evidence.
- Client retry with same idempotency key returns existing status and does not dispatch a second provider call.
- Do not automatically retry non-idempotent provider operations where prior execution may have occurred.
- Retry only with authoritative proof of no execution or a provider-documented idempotency guarantee for the same logical operation.
- Reconcile using provider request ID, stable idempotency key, tenant request ID, model, time window and measured dimensions.
- Provider-confirmed billable execution commits usage once.
- Provider-confirmed non-execution releases reservation with linked evidence.
- Inconclusive evidence remains held and is escalated; do not guess, release or double debit.
- Database failure after provider response is repaired by reconciliation, not by repeating provider execution.
- Manual resolution requires role-based authority, reason, evidence and immutable audit event.

## 8. Provider-cost calculation and reconciliation

Each cost observation preserves:
- provider, account/merchant context and model/version;
- provider request/operation reference;
- raw input/output and other billable dimensions;
- raw provider currency and amount;
- price schedule ID/version and effective timestamp;
- internal request/reservation ID and tenant;
- estimated cost and actual provider-reported cost as separate immutable facts;
- normalized canonical amount, FX source/rate/time/version where needed;
- variance amount, status and resolution evidence.

Reconciliation:
1. Match one provider usage/cost observation to one internal logical request and attempt.
2. Verify provider/account, tenant mapping, model, units, currency, timestamp and provider reference.
3. Apply the price version effective for the observed operation; never overwrite historical price snapshots.
4. Compare estimate with provider actual; retain both.
5. Settle customer credits using measured usage and the customer credit schedule.
6. Post provider cost independently.
7. Open a discrepancy for unmatched, duplicated, missing, conflicting or materially different evidence.
8. Reconcile only with auditable evidence; preserve original observations.

No provider has been selected. No actual rate, FX source, tolerance or variance threshold is asserted here.

## 9. Economic gates and benchmark requirements

Planning targets only:
- direct AI-provider cost ≤8% of net subscription revenue;
- total variable service cost ≤25%;
- contribution margin ≥75%.

These are not measured results or guarantees. Numeric quotas and credit conversion cannot be approved as cost-safe until authorized benchmarks measure:
- effective provider/model prices and all billable dimensions;
- representative Persian-language tasks by plan and operation;
- input/output distributions, context lengths, tool/media usage;
- retry, timeout and UNKNOWN_OUTCOME rates;
- provider invoices/usage exports and infrastructure overhead;
- low/expected/high usage and heavy-user scenarios;
- margin sensitivity after discounts, refunds and taxes.

Paid benchmarks and provider connections require separate explicit authorization.

## 10. Exhaustion, user transparency and safety

When allowance is exhausted:
- reject/defer new billable AI requests before dispatch;
- show included, consumed, reserved/pending and remaining credits plus reset date;
- explain that model/operation affects credit consumption;
- retain usage history and store data;
- preserve non-AI product workflows;
- do not silently incur overage or top up.

Per-tenant concurrency, per-request caps, rate limits and anomaly detection are required. Limits must be versioned and measured; numeric values remain open.

## 11. Security, audit and isolation

- Tenant context derives from authenticated principal and active membership.
- Reservation, request, usage, cost, idempotency and reconciliation records are tenant-scoped.
- RLS/grants and least-privilege roles are tested under the real runtime identity.
- Pooled-connection tenant context is transaction-scoped and cleared on every outcome.
- Cross-tenant negative tests include forged tenant IDs, request IDs, idempotency keys, provider references, cost imports and audit exports.
- Provider credentials are isolated; secrets and raw credentials are excluded from logs.
- Every privileged correction/manual resolution records actor, permission, reason and evidence.
- Append-only records are corrected by linked adjustment, never overwritten.

## 12. Acceptance tests

### Reservation and concurrency
- No provider handoff without successful atomic reservation.
- Concurrent requests cannot reserve more than available credits or configured tenant ceiling.
- Same idempotency key/fingerprint returns same logical request; conflicting payload rejects.
- Duplicate dispatch/outbox delivery does not create duplicate billable provider attempt.
- Reservation and request/dispatch intent are durable and tenant-scoped.

### Settlement
- Measured usage is debited exactly once.
- Unused reservation is released only with authoritative evidence.
- Billable failure settles measured usage rather than assuming zero.
- UNKNOWN_OUTCOME retains reservation and cannot be blindly retried or released.
- Replayed provider callbacks cannot double-settle.

### Provider cost
- Every cost is matched to one request/attempt or remains an explicit discrepancy.
- Price version effective at operation time is used.
- Raw provider units/currency and normalized amount are preserved.
- Missing/duplicate/conflicting provider evidence opens a discrepancy.
- Estimate is never overwritten by actual cost.

### Entitlement and domain separation
- No quota is granted without active entitlement or eligible trial grant.
- Upgrade requires reconciled subscription payment; downgrade applies next period.
- AI ledger cannot write subscription or commission ledgers.
- Provider cost never nets automatically against customer credits, subscription or commission.

### Security and recovery
- Cross-tenant reads/writes denied, including pooled connections.
- Projection rebuild matches append-only event history.
- Outbox/inbox replay and dead-letter recovery are idempotent.
- Backup restore and exact-HEAD tests prove reservation and ledger reconstruction.

## 13. Implementation sequence (not authorization)

1. Close provider/model and benchmark authorization gates.
2. Define versioned credit and provider price schedules with exact unit semantics.
3. Design tenant-scoped allowance, request, reservation and usage schemas.
4. Design provider attempt, raw usage/cost import and reconciliation schemas.
5. Implement atomic reserve-before-handoff and durable dispatch/outbox.
6. Implement measured exactly-once settlement and evidence-based release.
7. Implement provider-cost attribution and variance handling.
8. Implement exhaustion controls and dashboard transparency.
9. Complete RLS/grants, concurrency, replay, recovery and exact-HEAD tests.
10. Obtain independent security/financial audit before any live quota or provider-cost activation.

## 14. Approval boundary

**Policy:** DEC-FIN-07 and DEC-FIN-08 are Founder-approved in policy/architecture scope.  
**Numeric quotas/credit pricing:** PENDING benchmark evidence.  
**Provider/model selection:** NOT APPROVED.  
**Implementation authorization:** NOT GRANTED.  
**Provider connection/paid test:** NOT AUTHORIZED.  
**Quota/cost enforcement and financial activation:** NOT READY / NOT AUTHORIZED.
