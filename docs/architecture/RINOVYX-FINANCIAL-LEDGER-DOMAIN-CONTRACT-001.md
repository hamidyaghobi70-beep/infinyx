> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX — Financial Ledger Domain Contract
**ID:** RINOVYX-FIN-LEDGER-CONTRACT-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Related:** FIN-001, FIN-003, FIN-004, FIN-005, FIN-007, FIN-008, FIN-009; DEC-FIN-03, DEC-FIN-07, DEC-FIN-08, DEC-FIN-10, DEC-SEC-01.

> Logical architecture only. No source code, migration, database role/grant/RLS change, provider connection, paid test, financial operation, worker activation, billing activation, publication, merge, release or deployment is authorized.

## 1. Purpose and current status

RINOVYX has three distinct financial domains: Subscription, AI Usage/Cost and Commission. They share currency and audit conventions but must not share mutable balances or silently net obligations across domains.

Repository evidence at the audited branch snapshot establishes a commission-specific ledger foundation. It does not establish operational subscription and AI ledgers or complete cross-domain reconciliation.

**Disposition:** target architecture defined; implementation and customer financial activation NOT READY.

## 2. Ledger model and domain ownership

### 2.1 Subscription ledger

Owns subscription-related customer obligations and evidence:
- plan, price and entitlement version snapshots;
- trial and subscription lifecycle events;
- invoice obligation and immutable invoice snapshot;
- payment attempt/provider evidence and reconciliation;
- renewal, cancellation, refund and credit adjustments;
- entitlement changes derived from authoritative subscription state.

A payment event must not independently grant entitlement until its invoice, amount, currency, merchant account, provider identity and idempotency evidence are reconciled. Trial does not auto-convert to paid without explicit consent. Expiry restricts paid features but does not delete store data.

### 2.2 AI customer-usage ledger

Owns customer credit liability and consumption:
- versioned plan credit grants;
- request-level reservation;
- committed usage debit;
- release of reservation only with authoritative proof of no billable execution;
- linked correction/refund events;
- UNKNOWN_OUTCOME reservation state and evidence-based resolution.

Reservation must occur atomically before provider handoff. One logical request has one stable request ID and one idempotency identity. A timeout or ambiguous provider response remains UNKNOWN_OUTCOME; do not blindly retry, release reservation or debit twice. Settlement is at most once.

### 2.3 AI provider-cost ledger

Separate from customer credits. Owns:
- provider/model/service identity;
- immutable provider pricing version and effective interval;
- request/provider operation reference;
- provider-reported input/output units and billable usage;
- raw provider currency/amount evidence;
- normalized IRR amount and conversion snapshot where applicable;
- reconciliation state, variance and evidence.

Customer credit units are not assumed to equal provider cost or revenue. Model/provider price changes are versioned; historical usage retains the price version applicable to its execution. Cost data unavailable or ambiguous remains unreconciled, not zero.

### 2.4 Commission ledger

Owns:
- eligible order assessment and immutable agreement/rate snapshot;
- commission receivable;
- statements and disputes;
- seller payment submissions;
- trusted platform verification and settlement;
- append-only refund, chargeback, reversal and adjustment entries.

The store remains seller of record for its own sale and retains customer sale proceeds in V0.1. RINOVYX commission settlement is a separate store-to-platform obligation; it does not represent custody or split settlement of customer funds.

## 3. Common event envelope

Every financial event must include:
- immutable event ID;
- tenant ID and domain ID;
- aggregate type and aggregate ID;
- event type and schema version;
- source event/reference ID;
- idempotency key and declared uniqueness scope;
- canonical currency code and exponent when monetary;
- signed integer amount or domain-native credit quantity;
- effective time and database-recorded time;
- policy, price, agreement or calculation version;
- actor/service principal and authorization context;
- correlation/causation IDs;
- reason/evidence reference;
- reversal/adjustment reference when applicable.

Do not store floating-point financial values. Do not overload a generic amount field without an explicit unit and domain meaning.

## 4. Posting and balance invariants

1. Posted entries are immutable. No update/delete of historical financial postings.
2. Corrections create new linked reversal/adjustment entries and preserve original evidence.
3. A balance is a projection, not the authoritative source; deterministic reconstruction from events must be possible.
4. Every posting has a stable source identity and unique idempotency constraint.
5. Duplicate delivery returns the original result or a safe duplicate response; it never posts a second financial effect.
6. A projection may be rebuilt repeatedly and must converge to the same balance.
7. Domain ownership is explicit. A Subscription entry cannot be posted by Commission code; AI usage cannot mutate a subscription invoice; commission settlement cannot grant AI credits.
8. Cross-domain reporting is read-only, source-linked and cannot create obligations or net balances.
9. Reconciliation differences become explicit discrepancies with owner, severity, evidence, status and resolution history.
10. No unresolved UNKNOWN_OUTCOME may be represented as successfully settled or safely released.

## 5. State models

### 5.1 Generic financial event
RECORDED → VALIDATED → POSTED → RECONCILED  
Exception states: REJECTED, DISPUTED, UNKNOWN_OUTCOME, REVERSED, ADJUSTED. State transitions are domain-specific, explicit and auditable. A rejected event is not a posted entry.

### 5.2 AI reservation
REQUEST_ACCEPTED → QUOTA_RESERVED → PROVIDER_HANDOFF → (COMMITTED | UNKNOWN_OUTCOME | PROVEN_NOT_EXECUTED)  
UNKNOWN_OUTCOME → RECONCILIATION_REQUIRED → (COMMITTED | RELEASED_WITH_EVIDENCE).  
No timeout-only release. No blind provider retry. Any retry requires proof of non-execution or verified provider idempotency for the same logical request.

### 5.3 Subscription payment
INVOICE_ISSUED → PAYMENT_PENDING → (PAID | UNKNOWN_OUTCOME | FAILED) → RECONCILED.  
Provider webhook delivery is evidence, not authority by itself; signature, account, amount, currency, invoice and idempotency must be verified. No renewal or entitlement grant on ambiguous outcome.

### 5.4 Commission payment
ASSESSMENT_POSTED → STATEMENTED → PAYMENT_SUBMITTED → (MANUAL_REVIEW | VERIFIED | REJECTED) → RECONCILED.  
Seller submission is not settlement. Only trusted platform finance verification settles. The 24-hour overdue flow is notice/manual review only in V0.1; no automatic suspension.

## 6. Reconciliation matrix

| Domain | Source vs ledger | Independent evidence | Failure disposition |
|---|---|---|---|
| Subscription | Invoice obligations vs subscription ledger | Verified provider payment/refund evidence | UNKNOWN_OUTCOME; entitlement unchanged until reconciled |
| AI customer usage | Reservations vs committed credits | Logical request and provider execution evidence | Hold reservation; no blind retry |
| AI provider cost | Metered provider usage vs cost ledger | Provider usage/billing export and price version | Mark discrepancy; do not assume zero |
| Commission | Assessments vs qualifying order/agreement | Order snapshot, campaign evidence, receipt, accepted agreement | Fail closed or dispute/hold |
| Commission settlement | Receivable vs verified seller payment | Finance verification evidence | Submission alone remains pending |
| Cross-domain | Domain totals vs read-only reporting projection | Source ledger event IDs and currency snapshots | Discrepancy; never cross-net automatically |

## 7. Corrections and disputes

- Refund, chargeback, cancellation, credit, invoice correction and manual adjustment are separate linked events.
- The original posting remains visible and unchanged.
- A correction identifies the original event, affected component, exact amount/currency, reason, evidence, actor and approver.
- Partial refunds/adjustments cannot exceed the remaining amount of the affected component.
- Disputed amounts remain held according to approved policy; undisputed amounts may proceed only when the policy explicitly allows it.
- Manual financial adjustments require least privilege, fresh authentication where specified, reason and immutable audit evidence.
- Any dual-control thresholds must be separately defined and approved; no threshold is invented here.

## 8. Tenant isolation and privileged access

- Tenant scope derives from authenticated principal plus active membership; request body/query tenant IDs are selectors only and never proof of authorization.
- Every event, projection, idempotency namespace, reconciliation item and audit record is tenant-scoped where applicable.
- Cross-tenant references are blocked by composite foreign keys and authorization checks.
- RLS and grants are verified under the actual runtime role; table existence alone is not proof.
- Connection-pool tenant context must be set transactionally and cleared on commit/rollback and connection reuse.
- Cross-tenant negative tests cover direct IDs, forged tenant selectors, idempotency collisions, joins, exports and privileged audit reads.
- Secrets, payment credentials and unnecessary personal data are excluded from logs.

## 9. Required acceptance evidence

### Ledger integrity
- Append-only database constraints and runtime permissions prevent mutation of posted entries.
- Unique source/idempotency constraints prevent duplicate posting under concurrency.
- Rebuild from event history matches all stored projections.
- Repeated rebuilds converge deterministically.
- Corrections preserve source and approver evidence.

### Domain separation
- Separate subscription, AI customer-usage, AI provider-cost and commission persistence ownership.
- No cross-domain writes through application services or direct SQL grants.
- Reporting projection is read-only and independently reconciles to source entries.
- Currency/unit mismatches fail closed.

### AI safety and cost
- Reservation is atomic before handoff.
- UNKNOWN_OUTCOME retains reservation.
- Exactly-once customer usage settlement and provider cost reconciliation are proven.
- Provider/model price changes preserve historical pricing snapshots.
- No automatic overage/top-up or blind retry.

### Commission and subscription
- Commission requires fulfilled, attributed order, full receipt and accepted effective agreement.
- DEC-FIN-02 net-merchandise basis is independently tested.
- Seller payment submission cannot settle its own obligation.
- Subscription entitlement cannot activate from unverified or ambiguous payment.

### Security and recovery
- Runtime RLS/grant equivalence, pooled-connection isolation and cross-tenant negative tests pass.
- Backup restore and deterministic ledger reconstruction are evidenced.
- Outbox/inbox delivery is replay-safe and idempotent.
- Reconciliation backlog, dead-letter, alert and manual resolution procedures are tested.

All acceptance results must be from exact reviewed HEAD and attached to a reproducible report. A source file or test file existing is not proof that the tests pass.

## 10. Operational metrics (design targets, not current measurements)

Track independently by domain:
- pending and aged UNKNOWN_OUTCOME count/value;
- unreconciled payment/provider events;
- ledger-to-projection variance;
- duplicate/idempotency conflict rate;
- refund/chargeback volume and age;
- AI reserved vs committed credits and provider-cost variance;
- commission overdue/disputed/verified balances;
- tenant authorization denials and RLS test failures;
- outbox age, retry and dead-letter counts.

Alert thresholds must be set from measured baselines and operational risk review; no arbitrary production threshold is asserted here.

## 11. Implementation sequence and dependencies

1. Finalize and approve domain-specific event schemas and source ownership.
2. Finalize order financial components and commission basis (Order Financial Data Contract).
3. Design subscription invoice/obligation persistence and reconciliation.
4. Design AI reservation, customer-usage ledger, provider-cost ledger and pricing registry.
5. Normalize commission assessment and adjustment postings.
6. Design read-only cross-domain reconciliation projections.
7. Complete tenant RLS/grants, privileged access and pooled connection isolation.
8. Complete outbox/inbox recovery, monitoring and backup/restore evidence.
9. Run exact-HEAD integration, security, concurrency and reconstruction tests.
10. Obtain written Iran-specific legal/accounting sign-off before commercial billing activation.

## 12. Approval boundary

**Design status:** DRAFT — TECHNICAL DESIGN ONLY.  
**Founder technical approval:** PENDING.  
**Implementation authorization:** NOT GRANTED.  
**Provider/paid test authorization:** NOT GRANTED.  
**Billing/financial activation:** NOT READY / NOT AUTHORIZED.  
**Legal/tax readiness:** NOT VERIFIED.
