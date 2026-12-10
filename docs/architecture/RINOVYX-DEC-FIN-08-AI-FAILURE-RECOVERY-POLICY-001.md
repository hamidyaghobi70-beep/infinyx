# RINOVYX — DEC-FIN-08 AI Failure, Ambiguous Outcome and Recovery Policy
**ID:** RINOVYX-DEC-FIN-08-AI-RECOVERY-001  
**Revision:** R0.1.0  
**Status:** FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY  
**Scope:** V0.1 policy and architecture proposal only.

> This document does not authorize provider connection, paid tests, code changes, database migrations, worker/scheduler activation, quota enforcement, customer billing, financial activation, publication, merge, release or deployment.

## 1. Objective and invariants

Handle AI request failures without duplicate execution where avoidable, duplicate credit debit, lost provider cost, or cross-tenant disclosure. Preserve an auditable distinction between the logical user request, provider attempt(s), quota reservation, measured usage and provider invoice evidence.

Mandatory invariants:
- Every logical request has a tenant-scoped idempotency key and immutable request identity.
- Provider attempts are distinct child records; retries never overwrite prior attempt evidence.
- A reservation is created atomically before provider handoff.
- A reservation is settled at most once. Corrections are append-only linked adjustments.
- UNKNOWN_OUTCOME is not equivalent to failure, success, zero cost or permission to retry.
- Never retry a non-idempotent provider operation automatically when prior handoff may have occurred.
- No request or financial record may cross tenant boundaries.
- Preserve evidence and status transitions; do not delete or mutate committed financial history.

## 2. Separate state dimensions

Do not compress all outcomes into one status field. Track independently:

### Logical request
RECEIVED → VALIDATED → RESERVED → DISPATCHING → COMPLETED | FAILED | CANCELLED | UNKNOWN_OUTCOME

### Provider attempt
CREATED → HANDOFF_PENDING → ACCEPTED → RESPONSE_RECEIVED | REJECTED | TIMED_OUT | CONNECTION_LOST | UNKNOWN_OUTCOME

### Financial usage
NOT_RESERVED → RESERVED → SETTLED | RELEASED | UNKNOWN_OUTCOME → RECONCILED

Transitions must be validated, timestamped and attributable. Terminal states cannot be silently reopened; a new attempt is a new record linked to the same logical request and prior attempt.

## 3. Failure classification and treatment

| Failure class | Safe treatment |
|---|---|
| Local validation/authentication failure before reservation | Reject; no provider call and no usage debit |
| Quota reservation rejected | Do not dispatch |
| Provider rejects request with documented proof of no billable processing | Record rejection; release reservation |
| Provider returns a billable response | Record provider usage; settle measured credits once |
| Timeout before any handoff is provably initiated | Mark attempt failed; release reservation when evidence is sufficient |
| Timeout or connection loss after handoff may have occurred | Mark UNKNOWN_OUTCOME; retain reservation; reconcile before retry |
| Client disconnect after provider accepted request | Continue server-side outcome tracking; do not infer provider cancellation |
| Provider 5xx or rate limit | Retry only when provider contract establishes safe retry/idempotency semantics or proves no processing occurred |
| Duplicate client submission | Return existing logical request result for same tenant/key; do not create a second billable operation |
| Duplicate provider webhook/callback | Deduplicate by provider event identity and apply settlement once |
| Internal settlement/database failure after response | Persist durable reconciliation work; do not repeat provider execution to repair ledger |
| Provider invoice disagrees with usage estimate | Keep variance open; append reconciliation adjustment after evidence review |

## 4. Idempotency and retry policy

- Require an idempotency key for every billable logical AI request. Scope uniqueness to tenant and operation; store a request fingerprint to reject key reuse with different payload.
- Retain keys and outcome records for a documented period consistent with financial/audit retention; exact retention period requires legal and operational review.
- A client retry with the same key returns the existing request status/result, including UNKNOWN_OUTCOME; it does not initiate another provider call.
- Provider-level idempotency keys must be stable across transport retries for the same provider attempt where the provider supports them. A deliberate new provider attempt receives its own attempt identity and remains linked to the logical request.
- Automatic retry is permitted only for a proven pre-handoff failure or provider-documented idempotent operation. Use bounded attempts, exponential backoff with jitter, and provider-specific rate limits.
- Do not retry solely because a timeout elapsed. Do not retry UNKNOWN_OUTCOME until reconciliation establishes whether prior processing occurred or a safe provider idempotency guarantee applies.
- Never retry payment/credit settlement by repeating the AI provider call. Reconcile the financial record independently.

## 5. UNKNOWN_OUTCOME reconciliation

1. Persist the ambiguous attempt and keep its quota reservation unavailable to other requests.
2. Query provider status or usage evidence only through an authorized, read-only reconciliation mechanism once provider integration is separately approved.
3. Match evidence using provider request ID, idempotency key, tenant-scoped logical request ID, model, timestamp window and usage dimensions.
4. If provider confirms billable execution, settle the measured amount exactly once.
5. If provider confirms no execution/no billable usage, release the reservation with a linked audit event.
6. If evidence remains inconclusive, retain UNKNOWN_OUTCOME and reservation; escalate to an authorized review queue. Do not guess, silently release or double-charge.
7. Any manual resolution requires role-based authority, reason, evidence reference and immutable audit record. High-impact financial adjustments require separate approval policy.

## 6. Durability, ordering and recovery

- Persist request, reservation and attempt identity before external handoff.
- Use a transactional outbox for dispatch/reconciliation intents; outbox delivery is at-least-once, so consumers must be idempotent.
- Record provider response evidence before acknowledging completion to the caller where technically feasible.
- If provider response arrives but local persistence fails, recover using provider request identity and reconciliation; do not dispatch a replacement request.
- Use leases and bounded claims for background reconciliation; expired leases may be reclaimed, but work must remain idempotent.
- Apply dead-letter/quarantine handling after bounded infrastructure failures; retain original payload references securely and avoid exposing secrets or customer content in logs.
- Define recovery objectives, alert thresholds and manual escalation ownership before production activation.

## 7. Security, privacy and tenant isolation

- Every request, attempt, reservation, callback and reconciliation record carries immutable tenant ownership.
- Verify callback authenticity and replay protection before processing provider events.
- Never trust tenant IDs from client payloads or provider callback metadata without binding to the stored request.
- Store provider credentials in approved secret storage; redact credentials, prompts, personal data and payment details from logs.
- Apply least privilege, MFA for privileged manual adjustments, tenant-scoped access and immutable audit trails.
- Retention and deletion rules must preserve legally required financial evidence while minimizing retained prompt/content data; exact periods require legal review.

## 8. Operational observability

Measure at minimum: request outcomes by state, UNKNOWN_OUTCOME count/age, reservation age/value, retry count, duplicate suppression, provider latency/error class, settlement lag, provider-cost variance, reconciliation backlog and tenant-level anomalies. Alert on growing UNKNOWN_OUTCOME age, stuck reservations, duplicate callback spikes, settlement mismatch and cross-tenant authorization failures.

## 9. Recommended V0.1 defaults for Founder approval

- Separate logical-request, provider-attempt and financial-usage state machines.
- Tenant-scoped idempotency keys and request fingerprint validation.
- Durable reservation before provider handoff.
- No blind retry after possible provider handoff.
- UNKNOWN_OUTCOME retains reservation pending evidence-based reconciliation.
- Exactly-once financial settlement through idempotent ledger operations; append-only adjustments.
- Retry only when pre-handoff failure is proven or provider semantics guarantee safety; bounded exponential backoff with jitter.
- Provider callbacks are authenticated, replay-protected and deduplicated.
- Durable outbox/reconciliation design, with workers remaining inactive until separately authorized.
- Manual resolution is privileged, evidence-backed and audited.
- Preserve tenant isolation, redact sensitive logs and define retention before production.

## 10. Founder decision

**APPROVE:** approve section 9 as V0.1 policy/architecture defaults, with unresolved operational thresholds and provider-specific retry semantics pending evidence.  
**REVISE:** provide replacement policy wording.  
**HOLD:** leave DEC-FIN-08 unresolved and block dependent implementation design.

**Decision status: APPROVED by Founder on 2026-12-10 — POLICY/ARCHITECTURE ONLY.**

## 11. Founder approval record

Founder approved DEC-FIN-08 on 2026-12-10. The approval confirms the policy defaults above, including request identity, pre-handoff reservation, holding UNKNOWN_OUTCOME reservations until reliable reconciliation, at-most-once settlement, safe retry conditions and auditable linked records.

This approval does not authorize provider connection, paid tests, code changes, database migrations, worker/scheduler activation, quota enforcement, financial activation, publication, merge, release or deployment.
