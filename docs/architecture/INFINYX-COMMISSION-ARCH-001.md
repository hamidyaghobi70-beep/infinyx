# INFINYX Commission Platform — Domain Architecture

- Document ID: `INFINYX-COMMISSION-ARCH-001`
- Version: `0.3` (R0.4 companion revision; Founder-approved technical architecture baseline)
- Status: `R0.4 COMPANION — FOUNDER-APPROVED TECHNICAL ARCHITECTURE; DOMAIN POLICY AND ACCOUNTING APPROVALS OPEN`
- Supersedes: Version 0.1 as the current architecture baseline; Founder approval applies to the technical architecture only.
- Repository: `hamidyaghobi70-beep/infinyx`
- Scope: Architecture and documentation only.
- Implementation, financial execution, provider connection, merge, release, and deployment: NOT AUTHORIZED.

## 1. Purpose, provenance, and governance

This revision is paired with `INFINYX-COMMISSION-ARCH-002-R0.4.md`. The R0.4 technical defaults do not approve commercial, accounting, tax, legal, or jurisdiction-specific policy values. Those remain explicit Founder/adviser decisions and must be versioned before financial production use.

This document proposes a separately bounded commission-commerce capability within the INFINYX ecosystem. It must not access or modify INFINYX Core internals. Any future interaction with Core must use explicitly approved, versioned contracts.

This document describes proposed architecture, not implemented functionality. No production integration, merchant onboarding, ledger posting, external payment, or autonomous agent execution is authorized.

**Finding provenance:** HCR-01 through HCR-08 are findings from Haniyeh's preliminary review recorded in the current conversation. They are not represented as a separately issued external audit report. Their original IDs are preserved. All remain OPEN until revised text is independently reviewed and the required evidence is produced.

## 2. Architectural principles

1. Commission commerce remains a separately bounded product capability.
2. Each aggregate has one authoritative owning domain.
3. Financial records are append-only; corrections use linked compensating entries.
4. Commission calculations are deterministic, versioned, and reproducible.
5. AI has no authority to approve financial outcomes or execute payments.
6. Commands and retried events require defined idempotency behavior.
7. Merchant and tenant scope must be enforced at every authorization boundary.
8. Material transitions require actor, timestamp, reason, correlation ID, policy version, and evidence references.
9. Payment-provider execution remains disabled until separately authorized.
10. Unresolved business, legal, accounting, and jurisdiction decisions remain explicit.

## 3. Domain boundaries and ownership

The 21 modules defined in version 0.1 remain logical modules of a modular monolith, not independently deployed services. Each module has one authoritative data owner, explicit application-boundary commands, and no direct writes to another module's persistence tables.

### 3.1 Sensitive-domain ownership and authority

| Domain | Owns | May decide/change | Must not do |
|---|---|---|---|
| Governance and Audit | Approval records, policy versions, audit events | Record approvals and policy decisions | Silently alter business or financial facts |
| Support and Operations | Support cases, operational actions | Execute specifically authorized support actions | Solely approve its own privileged financial action |
| Fraud and Risk | Risk assessments, signals, review cases | Recommend or apply policy-defined holds | Confiscate, transfer, or permanently deny funds without authorized process |
| Disputes | Dispute cases, evidence, appeal outcomes | Record dispute decisions under approved policy | Rewrite order or ledger history |
| Order Management | Order aggregate and lifecycle | Validate and transition orders | Change commission rules or ledger balances |
| Attribution | Attribution decisions and evidence references | Decide attribution under approved policy version | Calculate or post money |
| Commission Rules | Approved rule versions | Publish a rule only after required approval | Rewrite historical rule snapshots |
| Commission Calculation | Assessments and calculation snapshots | Calculate deterministic commission results | Approve payouts or write arbitrary ledger entries |
| Financial Ledger | Journal entries and balance read models | Accept validated posting commands | Accept unbalanced or unauthorized postings |
| Settlement | Settlement batches and reconciliation state | Prepare batches and record approvals | Execute external transfers without separate authorization |

Every privileged action must identify requesting actor and role, target aggregate and tenant, action and reason, policy version, required approval and approver, before/after state references, and correlation/audit identifiers. Material actions require separation between initiator and approver.

The remaining module ownership definitions in version 0.1 remain applicable unless explicitly changed by an approved design.

## 4. Order lifecycle

Order Management is the sole owner of the normalized order lifecycle.

Proposed states:

`RECEIVED → VALIDATING → VALIDATED → CONFIRMED → FULFILLED`

Alternative or terminal paths: `REJECTED`, `CANCELLED`, `PARTIALLY_REFUNDED`, `REFUNDED`, `CHARGEBACK_OPEN`, and `CHARGEBACK_RESOLVED`.

| Transition | Required evidence/control |
|---|---|
| RECEIVED → VALIDATING | Verified source event or controlled operator submission; authentication and deduplication |
| VALIDATING → VALIDATED | Valid order identity, merchant, currency, and line items; schema and business validation |
| VALIDATING → REJECTED | Validation failure reason and audit record |
| VALIDATED → CONFIRMED | Merchant/order confirmation evidence and authorized transition |
| CONFIRMED → FULFILLED | Fulfilment evidence or approved merchant event |
| CONFIRMED/FULFILLED → CANCELLED | Cancellation evidence; no deletion of prior history |
| FULFILLED → PARTIALLY_REFUNDED | Item/amount-level refund evidence and compensating assessment |
| FULFILLED/PARTIALLY_REFUNDED → REFUNDED | Full refund evidence and reconciliation |
| Eligible post-confirmation state → CHARGEBACK_OPEN | Verified chargeback notice and linked dispute/risk workflow |
| CHARGEBACK_OPEN → CHARGEBACK_RESOLVED | Decision and supporting evidence |

Refunds and chargebacks must not erase or overwrite the original order. Exact transition eligibility and fulfilment semantics remain subject to Founder approval and applicable commercial requirements.

## 5. Commission assessment lifecycle

Commission Calculation owns the assessment lifecycle, not order status, attribution evidence, ledger balances, or payout execution.

Proposed states:

`CREATED → CALCULATED → PENDING_MATURITY`

Possible subsequent states: `ON_HOLD`, `UNDER_REVIEW`, `APPROVED`, `REJECTED`, `EXPIRED`, `PARTIALLY_REVERSED`, `FULLY_REVERSED`, and `DISPUTED`.

| Transition | Required condition |
|---|---|
| CREATED → CALCULATED | Valid order, attribution decision, and immutable rule snapshot |
| CALCULATED → PENDING_MATURITY | Reproducible calculation and complete evidence |
| PENDING_MATURITY → ON_HOLD | Defined risk, refund, dispute, or policy condition |
| ON_HOLD → UNDER_REVIEW | Authorized review initiated |
| UNDER_REVIEW → APPROVED | Maturity and eligibility conditions satisfied |
| UNDER_REVIEW → REJECTED | Reasoned decision and audit record |
| PENDING_MATURITY → APPROVED | Maturity elapsed and all required checks pass |
| APPROVED → PARTIALLY_REVERSED | Partial refund or adjustment supported by evidence |
| APPROVED/PARTIALLY_REVERSED → FULLY_REVERSED | Full reversal supported by evidence |
| Eligible state → DISPUTED | Valid dispute case linked to assessment |

A reversal references the original assessment and causal event. An approved assessment is not equivalent to a posted ledger entry, payable balance, settlement approval, or completed payment.

Every assessment retains order ID/version, attribution decision ID/policy version, commission rule ID/immutable version, eligible lines and calculation basis, currency and decimal precision, rounding mode/stage, output and timestamp, input evidence references, and calculation engine/version. Replaying identical immutable inputs under the same calculation version must produce the same result.

## 6. Attribution policy

Attribution produces a decision and evidence record; it does not calculate money.

Each decision records order and merchant identity, candidate partner/referrer IDs, click/token references, event timestamps and attribution window, consent/eligibility evidence where required, policy version, selected result, rejected candidates and reasons, and conflict/dispute status.

A deterministic policy must define candidate eligibility, tie-breaking, duplicate/replay handling, window expiry, existing-customer and repeat-purchase treatment, cross-device evidence limitations, merchant-specific exceptions, and dispute evidence/appeals.

No universal last-click, first-click, or multi-touch policy is selected by this proposal.

**Founder decisions required:** attribution model and tie-breaking; attribution window and expiry; repeat-purchase rules; conflicting/incomplete evidence treatment; and consent/privacy requirements by jurisdiction. Policy activation remains disabled until these decisions are approved.

## 7. Financial ledger model

The Financial Ledger is the authoritative record of posted financial movements within the product. It uses append-only, double-entry journal entries.

### 7.1 Proposed structures

**Account:** account ID, account type, owner type and owner ID, merchant/tenant scope where applicable, currency, status, and creation timestamp.

**Journal Entry:** entry ID, idempotency key, source command and aggregate, tenant/merchant scope, accounting currency, posting timestamp, reversal reference if applicable, correlation ID, and posting status.

**Journal Line:** journal entry ID, account ID, debit amount, credit amount, currency, and description/reference.

### 7.2 Account ownership

Each account has an explicit owner classification, such as platform-controlled, merchant-owned, partner/payee, provider-clearing, or another specifically approved accounting account. The actual chart of accounts, legal ownership, and accounting treatment require qualified accounting review and Founder approval. No account may be implicitly shared across merchants or tenants.

### 7.3 Posting invariants

1. Total debits equal total credits for each journal entry in the same accounting currency.
2. Posted entries are immutable; corrections require linked reversals or adjustments.
3. Every posting command has a unique idempotency key within its defined scope.
4. Retrying the same command cannot create a second posting.
5. Every line references an existing eligible account.
6. Currency mismatch is rejected unless an explicitly approved conversion operation exists.
7. Monetary arithmetic uses fixed-precision decimal representation.
8. Rounding policy is versioned and reproducible.
9. A posting references an authorized source assessment or approved adjustment.
10. Unapproved operators and AI clients cannot issue posting commands.

### 7.4 Balance and reconciliation controls

The design must provide trial-balance verification, account-level balances derived from journal lines, detection of missing/duplicate source references, reconciliation between assessments and postings, reconciliation between settlement records and ledger positions, exception queues with reason codes/evidence, and controlled correction procedures. A cached balance is a read model, not an independent source of financial truth.

## 8. Settlement and payment safeguards

Settlement and external payment are separate capabilities.

Proposed states:

`DRAFT → VALIDATED → PENDING_APPROVAL → APPROVED → SUBMITTED → CONFIRMED`

Exception states: `REJECTED`, `FAILED`, `UNKNOWN_OUTCOME`, `RECONCILIATION_REQUIRED`, and `CANCELLED`.

SUBMITTED does not mean CONFIRMED.

Every future provider instruction must have a stable settlement instruction ID, provider idempotency key where supported, unique internal operation key, request fingerprint, provider response reference, and reconciliation status. A retry must not create a second transfer merely because the first response was delayed or unavailable.

For missing, ambiguous, or timed-out provider responses, mark `UNKNOWN_OUTCOME`; do not blindly resubmit. Preserve request identity/evidence. Any future provider-status query or reconciliation requires separately authorized integration. An audited resolution is required before considering a new instruction.

A future workflow distinguishes batch creator, financial reviewer, final approver, execution identity, and reconciliation reviewer. Approval thresholds and approver count are Founder decisions.

External payment remains disabled. This proposal does not authorize provider connection, credentials, transfers, or financial execution.

## 9. Merchant and tenant security

The initial product may be single-tenant, but security must not rely on that assumption alone. Every merchant-owned resource carries explicit merchant/tenant scope.

Requirements:
- Deny access by default.
- Resolve tenant scope from an authenticated and authorized principal, not solely from an untrusted request field.
- Verify ownership on every object read and write.
- Enforce scope at repository/query boundaries as well as application authorization.
- Scope caches, background jobs, exports, event consumers, and support tools.
- Prevent cross-tenant references in commands and events.
- Record tenant scope in audit events.
- Restrict break-glass access and require justification and audit evidence.

Required future negative tests:
1. Merchant A cannot read Merchant B's order.
2. Merchant A cannot read Merchant B's commission assessment.
3. Merchant A cannot access Merchant B's ledger or settlement records.
4. A partner cannot access another partner's private records without an approved relationship.
5. Support cannot bypass tenant scope outside an explicitly authorized and audited procedure.
6. A background worker cannot process a record under the wrong tenant context.
7. A cache key cannot return another tenant's data.
8. An event with mismatched tenant and aggregate ownership is rejected or quarantined.

Ordinary same-tenant tests do not prove tenant isolation.

## 10. INFINYX Core integration boundary

The commission platform must not import Core internals, access Core databases, or depend on private Core implementation details.

Any future Core interaction must use an explicit adapter/port with versioned request/response schemas, authenticated service identity, explicit authorization scopes, correlation/audit identifiers, defined timeout/retry behavior, command idempotency, schema compatibility rules, documented failure behavior, and no access to Core persistence internals.

The commission platform must remain capable of operating its domain logic without direct access to Core internals.

Before implementation, evidence must include dependency/import boundary checks, contract tests against the approved interface, negative tests proving private Core modules and persistence are inaccessible, configuration tests showing no hidden direct Core connection, and independent review of the dependency graph.

This is a proposed boundary contract, not proof that technical isolation has already been implemented.

## 11. Delivery phases and measurable acceptance gates

### Phase A — Domain and policy

Deliver approved domain ownership map, order and commission state machines, attribution and commission policies, refund/chargeback policy, ledger invariants, and Founder decision register.

Acceptance evidence:
- Every state has documented entry conditions and allowed transitions.
- Every transition has an owner and evidence requirement.
- Invalid transitions are explicitly listed.
- Attribution conflict behavior is deterministic under the approved policy.
- Financial/legal assumptions are recorded.
- Founder decisions are approved or remain explicitly open.

### Phase B — Contracts and data

Deliver API/event schemas, logical data model, account ownership model, idempotency design, audit schema, threat model, and Core integration contract.

Acceptance evidence:
- Every command has authorization and idempotency definitions.
- Every event has an owner, schema version, and compatibility policy.
- Every financial record has tenant/merchant scope.
- Ledger constraints are represented as testable invariants.
- Threat scenarios include cross-tenant access and privileged misuse.
- Core-boundary tests are specified.

### Phase C — Read-only vertical slice

Deliver merchant/offer/order ingestion and attribution/commission preview without ledger posting or payout execution.

Acceptance evidence: duplicate replay creates no duplicate business outcome; calculation replay is identical for identical versioned inputs; order-to-assessment evidence is traceable; negative authorization tests deny unauthorized access; no financial side effects occur.

### Phase D — Controlled ledger

Deliver append-only ledger in a non-production environment, with reversal and reconciliation workflows.

Acceptance evidence: every journal entry balances; duplicate commands do not create duplicate entries; reversal tests preserve history; precision/rounding tests cover defined boundaries; reconciliation detects deliberately introduced mismatches; independent financial-control review is completed.

### Phase E — Settlement simulation

Deliver settlement batch preparation and approval simulation with provider execution disabled.

Acceptance evidence: duplicate instruction simulation is rejected; unknown outcomes enter controlled reconciliation; approval separation is enforced in tests; transitions are audited; no external transfer can be initiated.

### Phase F — Production readiness

Requires separate Founder authorization and appropriate legal, accounting, security, and operational reviews.

Acceptance evidence must include approved production threat model, backup/restore evidence, incident response and reconciliation exercises, operational ownership/escalation paths, verified access controls, and explicit provider/deployment authorization if applicable.

This document grants none of these authorizations.

## 12. Founder decision register

| Decision | Required owner | Status |
|---|---|---|
| Target jurisdictions and applicable obligations | Founder with qualified advisers | OPEN |
| Commercial model and product scope | Founder | OPEN |
| Attribution model and tie-breaking | Founder | OPEN |
| Attribution window and repeat-purchase treatment | Founder | OPEN |
| Commission basis, tax, shipping, discounts | Founder with accounting advice | OPEN |
| Refund and chargeback treatment | Founder with accounting advice | OPEN |
| Account ownership and chart of accounts | Founder with accounting advice | OPEN |
| Maturity period and payout thresholds | Founder | OPEN |
| Currency and FX policy | Founder with accounting advice | OPEN |
| Approval thresholds and separation | Founder | OPEN |
| Future Core contract approval | Founder | OPEN |
| Conditions for any external payment capability | Founder | NOT AUTHORIZED |

## 13. Change log — proposed version 0.2

| Area | Proposed change | Finding |
|---|---|---|
| Domain ownership | Add authority matrix and restrictions for Governance, Support/Ops, Fraud/Risk, and Disputes | HCR-01 |
| Order lifecycle | Add order states, transition evidence, cancellation and partial-refund paths | HCR-02 |
| Commission lifecycle | Add maturity, hold, review, approval, dispute, and reversal states | HCR-02 |
| Ledger | Define account ownership, journal structures, posting invariants, balance controls, and reconciliation | HCR-03 |
| Attribution | Define evidence model, conflict handling, versioning, and unresolved policy decisions | HCR-04 |
| Tenant security | Add authorization requirements and mandatory cross-tenant negative-test scenarios | HCR-05 |
| Settlement | Add duplicate prevention, unknown-outcome handling, approval separation, and reconciliation | HCR-06 |
| Core boundary | Define proposed adapter contract and future proof requirements | HCR-07 |
| Acceptance gates | Replace broad phase statements with measurable evidence requirements | HCR-08 |

## 14. HCR finding disposition register

**All statuses below are OPEN.** Proposed text is not evidence of successful remediation.

| ID | Initial severity | Initial status | Proposed correction location | Proposed change | Acceptance test/evidence | Final status |
|---|---|---|---|---|---|---|
| HCR-01 | MEDIUM | OPEN | §3.1–3.2 | Define ownership, authority, and restrictions for sensitive domains | Ownership review, command-authority matrix, negative authorization tests | OPEN |
| HCR-02 | HIGH | OPEN | §4–5 | Define order and commission state machines, including maturity, partial refunds, disputes, reversals | Transition tables, valid/invalid transition tests, evidence traceability | OPEN |
| HCR-03 | HIGH | OPEN | §7 | Define account ownership, journal model, posting invariants, balance controls, reconciliation | Double-entry property tests, idempotency, reversal and reconciliation evidence | OPEN |
| HCR-04 | HIGH | OPEN | §6 | Define attribution evidence and conflict handling while leaving policy choices to Founder | Deterministic conflict, expiry and replay tests; approved policy version | OPEN |
| HCR-05 | HIGH | OPEN | §9 | Define tenant scope and cross-tenant negative tests | Automated proof that unauthorized cross-tenant reads/writes are denied | OPEN |
| HCR-06 | HIGH | OPEN | §8 | Define duplicate execution prevention, unknown outcomes, dual control, reconciliation | Duplicate instruction and unknown-outcome recovery tests; approval-separation evidence | OPEN |
| HCR-07 | LOW RISK IN CURRENT PROPOSAL | OPEN | §10 | Define proposed Core adapter contract and future proof requirements | Dependency checks, contract tests, negative tests proving no private Core access | OPEN |
| HCR-08 | MEDIUM | OPEN | §11 | Make Phase A–F acceptance criteria measurable and independently verifiable | Evidence checklist and test results for each phase gate | OPEN |

### Finding closure rule

A finding may be marked RESOLVED only after the relevant text is incorporated into an identified revision, exact location and revision are recorded, required acceptance evidence is produced, evidence is independently reviewed, and any required Founder decision is recorded.

Use PARTIALLY RESOLVED only when some required corrections and evidence are complete but a material condition remains open. Otherwise retain OPEN.

## 15. Current authorization status — R0.4

Founder approval recorded: 2026-11-30. The Founder explicitly approved the R0.4 Commission technical architecture baseline in conversation. This approval does not approve unresolved commercial, accounting, tax, legal or jurisdiction-specific policy values and does not authorize implementation or production operations.

| Activity | Status |
|---|---|
| R0.4 technical architecture | FOUNDER-APPROVED |
| Commercial/domain policy values | OPEN — separate Founder/business decisions |
| Accounting, tax and legal treatment | OPEN — qualified adviser input required |
| Implementation and runtime tests | NOT AUTHORIZED / NOT PERFORMED |
| Runtime configuration | NOT AUTHORIZED |
| Provider credentials / connection | NOT AUTHORIZED |
| Ledger posting / external payout | NOT AUTHORIZED |
| Agent activation / financial execution | NOT AUTHORIZED |
| Merge to main | NOT AUTHORIZED — separate explicit approval required |
| Release / deployment | NOT AUTHORIZED |
| Merge | NOT AUTHORIZED |
| Release/deployment | NOT AUTHORIZED |

End of proposed version 0.2.
