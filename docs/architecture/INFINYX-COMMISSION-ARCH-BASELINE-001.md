# INFINYX Commission Architecture — Reconstructed Baseline

- Document ID: INFINYX-COMMISSION-ARCH-BASELINE-001
- Version: 0.1.0 (reconstruction; proposal, not an approved baseline)
- Status: DRAFT / CONDITIONAL — NOT APPROVED FOR IMPLEMENTATION
- Scope: commission calculation, settlement balance changes, ledger posting boundary, entitlement revocation versus delivery race
- Source limitation: the prior ARCH-001 and ARCH-002 source files could not be located at the paths and branch references available during this work. This document therefore records only decisions explicitly present in the working conversation and marks missing design inputs as open questions. It does not claim to be a faithful edit of those missing documents.

## 1. Purpose and non-goals

Define safe architectural invariants for commission settlement. This is a documentation-only proposal. It does not authorize production financial movement, provider integration, key custody, signing, payout execution, or deployment.

## 2. Normative language

The terms MUST, MUST NOT, SHOULD, and MAY express requirements for a future implementation. A requirement in this draft is not evidence that the current code implements it.

## 3. Core invariants

1. A calculated commission is not a posted financial fact.
2. A balance projection MUST NOT be treated as the ledger of record.
3. The authoritative financial effect occurs only when a valid journal is durably committed with status `POSTED`.
4. A retry MUST NOT create a second financial effect for the same business operation.
5. A delivery decision MUST be based on a current, authoritative entitlement state, not a stale cached authorization.
6. Revocation and delivery MUST have a single, deterministic serialization point.
7. An unknown result MUST remain explicitly unknown until reconciled; it MUST NOT be guessed to be success or failure.
8. Every state transition affecting commission, settlement, entitlement, or delivery MUST be attributable to an immutable operation/correlation identifier and an audit record.

## 4. Commission amount and settlement-balance contract

### 4.1 Separate concepts

The domain MUST distinguish at least:
- calculated commission: a derived amount for a defined earning event;
- eligible commission: calculated amount that passed applicable eligibility and policy checks;
- pending settlement: eligible amount awaiting settlement workflow;
- posted amount: amount represented by a committed POSTED journal;
- available balance: a projection derived from posted journal entries and applicable holds;
- reversed/adjusted amount: a compensating financial event, never silent mutation of a previously posted journal.

These are conceptual terms. Their concrete schema and ownership remain to be confirmed against the source architecture.

### 4.2 Amount contract

Every amount MUST carry an explicit currency and precision/scale policy. Floating-point arithmetic MUST NOT be used for authoritative monetary calculations. Rounding mode, rounding stage, fee/tax treatment, and currency conversion policy MUST be explicit and versioned before implementation.

A balance change MUST be represented as a command with:
- unique business operation ID;
- source earning/commission reference;
- amount and currency;
- reason code;
- policy/calculation version;
- expected aggregate version or equivalent concurrency token;
- idempotency key;
- creation timestamp and actor/system identity.

The command is not itself a ledger posting.

### 4.3 Balance mutation

The balance MUST be derived from immutable posted journal entries plus explicitly modeled holds/reservations. Directly overwriting a stored balance as the authoritative financial action is prohibited.

A projection may be updated asynchronously, but it MUST be rebuildable from the ledger and MUST expose its freshness/version. A stale projection MUST NOT authorize a payout or other protected financial operation.

## 5. Ledger boundary and posting protocol

### 5.1 Posting boundary

The only authoritative boundary for recognizing a financial effect is the successful durable commit of a balanced journal in state `POSTED`.

Before that boundary:
- the operation may be prepared, validated, reserved, or pending;
- it MUST NOT be represented to downstream consumers as settled or paid;
- downstream notifications MUST be distinguishable from final financial confirmation.

After that boundary:
- the journal is immutable;
- corrections MUST use linked compensating/reversal journals;
- the original journal and its audit history MUST remain queryable.

### 5.2 Journal requirements

A journal MUST:
- contain balanced debit and credit entries;
- use one currency per journal unless an explicitly approved multi-currency accounting model is defined;
- reference the originating business operation and idempotency key;
- record the policy/calculation version and relevant source references;
- be committed atomically with its state transition to `POSTED`;
- reject duplicate posting for the same idempotent business operation;
- preserve a durable audit trail.

A partially written journal MUST never be externally observable as POSTED.

### 5.3 Transactional outbox

If events are emitted after posting, the journal commit and outbox record SHOULD be committed atomically. Delivery of the outbox event may be at-least-once; consumers MUST deduplicate by stable event ID. An event delivery acknowledgement is not itself proof of a ledger posting.

## 6. Revocation versus delivery race

### 6.1 Required serialization

Entitlement revocation and delivery authorization MUST be serialized against the same authoritative entitlement record or a transactionally equivalent coordination mechanism.

The system MUST define one linearization point. The proposed rule is:
- if revocation commits first, a later delivery authorization MUST be denied;
- if delivery authorization commits first, the delivery operation is considered authorized at that point, and later revocation prevents subsequent authorizations but does not retroactively rewrite the already-authorized decision;
- whether an already-authorized in-flight delivery may complete after revocation is a separate policy decision and MUST be explicitly specified before implementation.

### 6.2 Safe protocol

A delivery worker MUST:
1. load the current entitlement version;
2. validate that the entitlement is active and applicable to the requested resource/action;
3. atomically establish an authorization decision against that version (for example, conditional update/transaction/CAS);
4. record an immutable decision ID, entitlement version, operation ID, and timestamp;
5. perform the delivery only under the documented in-flight revocation policy;
6. record the final delivery outcome independently of the authorization decision.

A cache-only check is insufficient for the authoritative decision.

### 6.3 Race outcomes

| Ordering | Required outcome |
|---|---|
| Revocation commits before authorization | Deny delivery |
| Authorization commits before revocation | Apply the explicitly approved in-flight policy; do not silently reinterpret history |
| Both contend concurrently | Exactly one serialization order is recorded; no ambiguous dual success |
| Authorization outcome is unknown | Do not initiate a second delivery blindly; reconcile using the operation/decision ID |
| Delivery outcome is unknown | Preserve UNKNOWN_OUTCOME and reconcile with the downstream delivery record before retry |

## 7. Idempotency, retries, and UNKNOWN_OUTCOME

Every externally retriable command MUST carry a stable idempotency key scoped to the business operation. Reuse with a different payload MUST be rejected.

The state machine SHOULD distinguish:
- `RECEIVED`
- `VALIDATED`
- `PENDING`
- `POSTED` (ledger only, durable final financial recognition)
- `REJECTED`
- `UNKNOWN_OUTCOME`
- `RECONCILIATION_REQUIRED`
- `REVERSED` (through a compensating journal, never by deleting POSTED history)

Retries MUST query the existing operation before creating a new operation. UNKNOWN_OUTCOME MUST transition only through evidence-backed reconciliation. Timeouts alone MUST NOT be interpreted as proof that a remote side effect did not occur.

## 8. Failure handling and recovery

- Validation failure: reject before posting; no financial effect.
- Journal transaction rollback: no POSTED state and no success event.
- Commit response lost: mark outcome unknown and query by stable operation/idempotency key.
- Outbox publication failure: retain outbox item and retry with deduplication.
- Projection lag: rebuild/replay from ledger; block protected actions requiring a fresh balance.
- Duplicate command: return the original operation result or its current state; do not post again.
- Reversal: create a linked compensating journal with reason and actor; preserve original journal.
- Revocation/delivery contention: resolve using the single serialization point and preserve both event histories.

## 9. Minimum verification matrix

| ID | Scenario | Required assertion |
|---|---|---|
| COMM-001 | Same commission command submitted twice | One business operation and at most one POSTED journal |
| COMM-002 | Same idempotency key with changed payload | Conflict/rejection; no second financial effect |
| COMM-003 | Journal debit/credit mismatch | Posting rejected atomically |
| COMM-004 | Failure before journal commit | No POSTED journal and no settled notification |
| COMM-005 | Commit succeeds but response is lost | UNKNOWN_OUTCOME followed by evidence-based reconciliation; no duplicate posting |
| COMM-006 | Projection is stale | Projection cannot authorize a protected financial action |
| COMM-007 | Reversal after posting | Original journal remains immutable; compensating journal is linked |
| ENT-001 | Revocation commits before delivery authorization | Delivery authorization denied |
| ENT-002 | Delivery authorization commits before revocation | Documented in-flight policy applied; history remains immutable |
| ENT-003 | Concurrent revocation and authorization | One deterministic serialization order |
| ENT-004 | Authorization response is lost | Reconcile by decision/operation ID; do not blindly authorize again |
| DEL-001 | Delivery response times out | UNKNOWN_OUTCOME; reconcile before retry |
| AUD-001 | Any protected transition | Actor, reason, IDs, versions, timestamps, and outcome are auditable |

These are acceptance criteria for future implementation, not claims that tests currently exist or pass.

## 10. Security and operational controls

- Least-privilege access MUST separate commission calculation, ledger posting, entitlement administration, and delivery execution.
- Sensitive actions MUST support dry-run and explicit human approval where required by project governance.
- Logs MUST avoid credentials, secrets, and unnecessary personal data.
- Audit records MUST be append-only or tamper-evident under the selected storage design.
- Monitoring MUST distinguish rejected, pending, posted, unknown, reconciled, and reversed operations.
- Automated retries MUST have bounded policies and MUST NOT bypass idempotency or reconciliation.

## 11. Explicitly unresolved decisions

The following cannot be safely inferred from the available conversation and MUST be resolved against the original architecture/domain requirements before implementation:
1. The canonical list and ownership of the stated 21 modules.
2. The canonical list, boundaries, and lifecycle of the stated 11 Aggregates.
3. Exact commission eligibility rules, rates, tiers, caps, exclusions, and policy precedence.
4. Currency set, precision, rounding mode, FX policy, and tax treatment.
5. Whether pending settlement reserves funds and how holds expire/release.
6. The approved policy for a delivery already authorized but not yet completed when revocation commits.
7. The authoritative persistence/transaction technology and consistency guarantees.
8. Retention, audit, privacy, and regulatory requirements.
9. Whether ARCH-001 and ARCH-002 contain additional constraints that this reconstruction does not capture.

No module or aggregate names are invented here. No production readiness claim is made.

## 12. Internal review result

**Result: CONDITIONAL / NOT READY FOR IMPLEMENTATION.**

Strengths:
- The financial recognition boundary is explicit.
- Balance projection is separated from the ledger of record.
- Idempotency and unknown outcomes are treated as first-class concerns.
- Revocation/delivery contention has a defined serialization requirement and observable race cases.
- Verification criteria are testable.

Blocking gaps:
- Original ARCH-001/ARCH-002 contents were not recoverable from the available repository paths.
- Domain-specific commission rules and the module/aggregate inventories are unavailable.
- In-flight delivery behavior after revocation remains a founder/domain-policy decision.
- No implementation, CI, integration test, or runtime evidence was examined or produced by this documentation-only change.

## 13. Governance

This document is a reconstructed proposal on an isolated branch. It does not modify `main`, merge a pull request, authorize financial execution, authorize deployment, or supersede an existing approved architecture. Founder approval is required before treating it as the authoritative baseline.

## 14. Change log

- 0.1.0: Initial reconstructed baseline from the explicit conversation decisions; missing source details marked as unresolved rather than inferred.
