# INFINYX-COMMISSION-ARCH-002
## R0.3 — Complete Architecture Baseline Candidate

- Document ID: INFINYX-COMMISSION-ARCH-002
- Revision: R0.3
- Repository: hamidyaghobi70-beep/infinyx
- Status: ARCHITECTURE BASELINE CANDIDATE — HANIYEH INDEPENDENT REVIEW REQUIRED
- Companion: INFINYX-COMMISSION-ARCH-001.md v0.2
- Supersedes: No previously approved baseline; consolidates and extends the R0.2.1 corrective supplement.
- Implementation: NOT IMPLEMENTED
- Tests: NOT EXECUTED
- Independent reviewer: HANIYEH
- Founder approval: PENDING
- Implementation, provider connection, financial execution, PR, merge, release and deployment: NOT AUTHORIZED

## 1. Purpose, scope and authority

This document consolidates the architecture requirements for Commission, Merchant, Partner, Ledger, Payables, Provider Execution, Refund, Reconciliation, Accounting Period, Approval, Tenant Isolation and Agent Governance.

It is a design candidate, not evidence of implementation. Its requirements must be reviewed together with ARCH-001 v0.2. Where a stricter financial-safety invariant appears in this document, that stricter invariant governs the proposed design. Unresolved conflicts remain review findings.

Normative terms:
- MUST: mandatory requirement.
- MUST NOT: prohibited behavior.
- SHOULD: recommended requirement; deviation requires a recorded rationale.
- MAY: optional capability.
- OPEN: decision or contract not yet finalized.

### 1.1 Non-negotiable invariants

1. Posted Journal Entries and their lines are immutable.
2. Corrections use new linked Journal Entries; historical records are never rewritten.
3. A recognized Payable cannot be erased by cancellation or status mutation.
4. Timeout is not proof of external failure.
5. Unknown external outcomes remain UNKNOWN until authoritative evidence resolves them.
6. No blind retry may create a duplicate financial effect.
7. Tenant and Actor identity originate from authenticated server-side context.
8. Agents cannot self-approve, post to the Ledger, or independently authorize financial execution.
9. Database atomicity is not distributed atomicity.
10. Durable Audit evidence is distinct from operational telemetry.
11. No production financial capability is enabled by this document.
12. Acceptance requires evidence, not merely the presence of design text.

## 2. Aggregate and module ownership

| Aggregate / module | Authoritative responsibility | Forbidden authority |
|---|---|---|
| CommissionRule | Versioned commission policy | Rewriting historical versions |
| AttributionDecision | Attribution evidence and decision | Ledger posting |
| CommissionAssessment | Reproducible commission calculation | Payout execution |
| JournalEntry / JournalLine | Posted accounting record | Commercial policy decisions |
| Payable | Recognized obligation and adjustment lifecycle | External transfer execution |
| ProviderInstruction | One external instruction lifecycle | Declaring unsupported financial finality |
| ProviderObservation | Durable external response/callback evidence | Direct Ledger mutation |
| Refund | Refund business lifecycle | Erasing original transaction |
| BudgetReservation | Reserved capacity | Bypassing approval policy |
| ReconciliationCase | Matching and discrepancy resolution | Rewriting historical evidence |
| AccountingPeriod | Period lifecycle and close controls | Editing posted history |
| ApprovalRequest | Human authorization decision | Executing the approved operation |
| Audit | Durable accountability record | Replacing domain state |
| Agent Gateway | Scoped capability enforcement | Direct database or financial authority |

Every aggregate has one authoritative owner. Cross-module interaction uses versioned commands, queries or events. Direct writes into another module's tables are prohibited.

## 3. Tenant, Merchant, Legal Entity and Accounting Book

These identifiers represent distinct concepts and MUST NOT be conflated.

### 3.1 Identity envelope

Every sensitive command carries server-resolved:
- authenticated_actor_id and actor_type;
- tenant_id where applicable;
- legal_entity_id;
- accounting_book_id for accounting operations;
- authorization decision and policy version;
- command_id, correlation_id and idempotency identity.

Client-supplied Actor, Tenant, Merchant, role or privilege fields are never proof of authority. The server either ignores them or rejects inconsistent values.

### 3.2 Data Scope Matrix

| Data class | Tenant scope | Legal Entity | Accounting Book |
|---|---|---|---|
| Merchant Commission | Required | Required | Required |
| Merchant Payable | Required | Required | Required |
| Partner Payable | Required or explicitly shared | Required | Required |
| Merchant Journal | Required | Required | Required |
| Platform Journal | Explicit platform scope | Required | Required |
| Provider Instruction | Required or explicit platform scope | Required | Required |
| Reconciliation Case | Inherited from subject | Required | Required |
| Refund | Inherited from original transaction | Required | Required |
| Approval Request | Inherited from target operation | Required | Required |
| Agent Job | Required | As applicable | As applicable |

No financial record may have an ambiguous or silently inferred scope.

A Partner identity may be shared at platform level, but each Merchant's obligation remains separately attributable. Aggregated settlement is allowed only under an approved policy that preserves the underlying ownership and audit trail.

Tenant scope MUST be enforced in database predicates, cache keys, jobs, events, exports, reports, inbox/outbox records and Agent tools. Cross-tenant access is denied by default.

## 4. Ledger, immutability and storage controls

### 4.1 Journal lifecycle

`DRAFT → VALIDATED → POSTED`

Before posting, a draft may be rejected or expired with a reason and audit record. After POSTED:
- UPDATE and DELETE are forbidden;
- status cannot be rewritten to represent reversal;
- identifiers and idempotency identities cannot be reused;
- amounts, currency, accounts, source and posting timestamp cannot be mutated.

A reversal is a new immutable Journal Entry with its own ID, timestamp, source command, idempotency key, reason, approval evidence and `reverses_journal_entry_id`. Partial correction uses a separately linked adjustment. The original remains POSTED.

### 4.2 Ledger invariants

- Debits equal credits within the applicable accounting currency/book.
- Every line references an eligible account.
- Every posting has authorized source, explicit scope, correlation ID and idempotency identity.
- Balance projections are rebuildable and are not the accounting source of truth.
- Reversal and adjustment records remain independently queryable.
- A material financial correction never deletes the original audit trail.

### 4.3 Storage-level protection

Application checks alone are insufficient. The selected storage design MUST provide:
- database constraints/triggers or equivalent controls preventing UPDATE/DELETE of posted records;
- least-privilege Runtime Roles;
- separate Migration and break-glass roles;
- write access to Ledger only through controlled Ledger service paths;
- durable audit of privileged access;
- integrity verification capable of detecting unauthorized mutation or deletion;
- backup/restore procedures followed by integrity verification and reconciliation.

Administrative database access is not permission to alter financial history. Emergency access requires time-bounded authorization, reason, actor, evidence and independent review.

### 4.4 Required verification evidence

- UPDATE and DELETE attempts against posted Journal are rejected.
- Unbalanced Journal posting is rejected.
- Duplicate concurrent posting creates one logical effect.
- Reversal leaves original bytes/records unchanged.
- Unauthorized database roles cannot write Ledger records.
- Integrity checks detect deliberately introduced corruption in an isolated test environment.
- Backup/restore is followed by successful integrity and reconciliation checks.

## 5. Chart of Accounts and Posting Matrix

A versioned Account Registry defines:
- account_id and immutable account_code;
- name and account_type;
- normal_balance;
- currency policy;
- Legal Entity and Accounting Book scope;
- Tenant scope policy;
- effective dates and status.

Account codes used by historical Journals cannot be silently reassigned to a different meaning.

### 5.1 Conceptual Posting Matrix

Actual account codes, accounting treatment and tax classification remain OPEN pending Founder and qualified accounting decisions.

| Business event | Debit concept | Credit concept | Required evidence |
|---|---|---|---|
| Commission earned | Merchant receivable / approved settlement asset | Commission revenue | Attribution + calculation snapshot |
| Merchant receipt | Cash / provider clearing | Merchant receivable | Confirmed receipt |
| Partner payable recognized | Approved commission expense/allocation | Partner payable | Approved entitlement |
| Partner payout confirmed | Partner payable | Cash / provider clearing | Confirmed settlement |
| Refund recognized | Approved refund/contra-revenue account | Refund payable / settlement account | Refund authorization |
| Refund paid | Refund payable | Cash / provider clearing | Confirmed payout |
| Provider fee | Provider fee expense | Provider clearing / payable | Provider statement |
| Chargeback | Account under approved policy | Corresponding clearing/receivable | Chargeback evidence |
| Settlement discrepancy | Suspense account | Counterpart account | Reconciliation case |
| Approved correction | Approved correcting account | Counterpart account | Linked adjustment approval |

Each Posting Rule is versioned and records source event, eligible account, currency, Legal Entity, Accounting Book, scope, preconditions and approval requirements. A Callback or HTTP success alone is not sufficient evidence for a financial posting.

## 6. Payable lifecycle

### 6.1 States

`PROPOSED → VALIDATED → RECOGNIZED → RESERVED → PARTIALLY_SETTLED → SETTLED`

Additional states: REJECTED, DISPUTED, ADJUSTMENT_REQUIRED.

### 6.2 Transitions

| From | Command | To | Guard |
|---|---|---|---|
| PROPOSED | Validate | VALIDATED | Calculation and source evidence valid |
| PROPOSED | Reject | REJECTED | Reason recorded |
| VALIDATED | Recognize | RECOGNIZED | Policy and required approval valid |
| VALIDATED | Reject | REJECTED | Obligation not yet recognized |
| RECOGNIZED | Reserve | RESERVED | Capacity and authorization valid |
| RESERVED | ReleaseReservation | RECOGNIZED | No external effect or safe release proven |
| RESERVED | SettlePartial | PARTIALLY_SETTLED | Confirmed partial settlement |
| RESERVED | Settle | SETTLED | Full amount confirmed |
| PARTIALLY_SETTLED | Settle | SETTLED | Remaining balance confirmed |
| RECOGNIZED | Dispute | DISPUTED | Evidence-backed dispute |
| DISPUTED | Resolve | RECOGNIZED | No amount change; reason recorded |
| DISPUTED | Adjust | ADJUSTMENT_REQUIRED | Separate accounting adjustment required |

Recognized Payable cannot be deleted or cancelled to erase an obligation. Changes after recognition require linked Adjustment or Reversal records. Total settlement cannot exceed the recognized amount plus approved adjustments. SETTLED requires authoritative settlement evidence.

## 7. Provider Execution Protocol

Provider execution remains disabled until separately authorized.

### 7.1 Per-instruction authority

A batch is only a grouping. Each ProviderInstruction has its own stable ID, amount, currency, beneficiary reference, tenant/entity/book scope, request fingerprint, provider reference and approval evidence. Batch status is derived from individual outcomes; mixed outcomes are supported.

### 7.2 Instruction states

`CREATED → VALIDATED → READY → SUBMITTED`

After submission:
- CONFIRMED_SUCCESS
- CONFIRMED_FAILURE
- UNKNOWN_OUTCOME
- CANCEL_REQUESTED
- CANCELLED only where non-execution is proven

Timeout, connection loss or process crash maps to UNKNOWN_OUTCOME, never automatically to failure.

### 7.3 Callback and Response precedence

Response and Callback are separate observations. Each is durably stored and correlated to the same instruction. Callback-before-response and duplicate delivery are expected cases.

Rules:
1. Verify provider identity, signature/authenticity, schema, timestamp, replay window and correlation.
2. Persist callback in durable Inbox before acknowledging it.
3. Deduplicate by provider event ID or a canonical event fingerprint.
4. A late weaker observation cannot overwrite a stronger confirmed state.
5. Conflicting observations are both preserved and move the instruction to RECONCILIATION_REQUIRED.
6. Arrival order alone does not establish external truth.
7. No observation may create a duplicate financial effect.

Provider-specific evidence ranking must be versioned. Settlement statements, authenticated status lookup, authenticated callbacks and submission responses have different evidentiary strength depending on the provider contract. No universal precedence may replace provider-specific review.

### 7.4 Retry contract

- Timeout alone never authorizes retry.
- Use a stable provider idempotency key where supported.
- Use status lookup before retry where supported.
- If neither idempotency nor reliable lookup exists, automatic retry of an ambiguous financial instruction is prohibited.
- Preserve UNKNOWN_OUTCOME and escalate to reconciliation.
- A new key must never be used merely to bypass an unresolved prior instruction.

### 7.5 Provider Capability Registry

For each Provider, record:
supports_idempotency, supports_status_lookup, supports_signed_callbacks, supports_partial_settlement, supports_cancellation, callback_delivery_semantics, retry_semantics, evidence_finality, supported_currencies and settlement_reporting_mode.

## 8. Refund and Refund Reservation

### 8.1 States

`REQUESTED → VALIDATED → RESERVED → SUBMITTED`

Outcomes: CONFIRMED_SUCCESS, CONFIRMED_FAILURE, UNKNOWN_OUTCOME, RECONCILIATION_REQUIRED. Pre-submission paths may end in REJECTED or RELEASED.

### 8.2 Invariants

- Aggregate refunds cannot exceed the refundable amount.
- Concurrent refunds cannot exceed the available refundable balance.
- Reservation is atomic and precedes dispatch.
- Duplicate requests cannot create duplicate reservations or effects.
- Refund references the original transaction and related Journals.
- Unknown outcome is not treated as success or failure.
- Reservation release after dispatch requires authoritative evidence that release is safe.

## 9. Transaction boundaries, concurrency and recovery

No distributed ACID transaction is claimed across database, message broker and Provider.

### 9.1 Transaction Matrix

| Operation | Same-database atomic writes | External step |
|---|---|---|
| Recognize Payable | Payable + Journal + idempotency + audit + outbox | None |
| Reserve Refund | RefundReservation + Refund state + audit | None |
| Submit Instruction | Instruction state + outbox | Provider request |
| Receive Callback | Inbox + Observation + audit | None |
| Confirm Settlement | Instruction + Payable/Refund + Journal + outbox | None |
| Reconciliation Adjustment | Case state + Journal + audit + outbox | None |
| Close Period | Period state + closing evidence + audit | None |

### 9.2 Database contract

Database product and version remain OPEN. The selected database must support ACID transactions, unique constraints, foreign keys, appropriate isolation, durable commit, access control, backup and restore.

For each financial command, the implementation design must specify isolation level, lock strategy, unique constraints, optimistic/pessimistic conflict handling, retryable database errors and non-retryable business errors.

### 9.3 Crash points and recovery

Recovery design must cover:
1. crash before transaction;
2. crash during transaction before commit;
3. crash after commit before event publication;
4. crash after event publication before consumer acknowledgement;
5. crash after Provider submission before response;
6. crash after callback receipt before processing;
7. crash after external confirmation before accounting confirmation.

Outbox and domain state commit atomically. Consumers use durable Inbox and idempotent processing. Recovery uses persisted identifiers and evidence, never assumptions. A saga is a durable workflow, not a distributed transaction; compensation cannot guarantee an external effect can be undone.

## 10. Idempotency Contract

Every mutating command capable of business or financial effect has a durable idempotency identity.

Each record includes:
- idempotency_key and scope;
- operation_type;
- canonical request fingerprint;
- state and timestamps;
- expiry/retention policy version;
- result reference;
- actor and tenant references.

Canonical serialization must define field ordering, decimal representation, timestamps, Unicode normalization, null versus missing, optional fields, array ordering and currency normalization. The fingerprint algorithm and key format are centrally versioned.

| Condition | Required behavior |
|---|---|
| Same key + same fingerprint + completed | Return original result |
| Same key + same fingerprint + in progress | Return in-progress result or safe conflict |
| Same key + different fingerprint | Reject |
| New key + valid command | Atomically reserve identity |
| Concurrent duplicate | One execution path; others observe same logical result |
| Expired identity | Apply explicit retention/tombstone policy |

Idempotency must cover Commands, Ledger Posting, Provider Instructions, Callbacks, Refunds, Event Consumers and Reconciliation Imports. In-memory cache is not authoritative. Retention covers the maximum retry/callback/reconciliation horizon. Expiry must not re-enable duplicate financial effects; durable tombstones or long-lived operation identities may be required.

## 11. Attribution and Commission Calculation

Every AttributionDecision records event_time, decision_time, source evidence, policy ID/version, attribution window, tie-break result, reason and integrity references.

CommissionCalculation pins immutable versions of:
- Attribution Policy;
- Commission Rule;
- Currency and Rounding Policy;
- applicable agreement.

Late-arriving events, clock skew, timezone normalization, repeat purchase, conflicting evidence and reassessment rules must be explicitly defined. Reassessment creates a new linked decision; historical decisions are not silently recalculated. Founder decisions remain open for attribution model, window, tie-breaking, repeat purchase and privacy requirements.

## 12. Currency, precision, rounding and FX

A versioned Currency Registry defines code, minor-unit precision, enabled operations, effective dates and status.

Financial arithmetic uses integer minor units or a bounded exact Decimal type. Binary floating point is prohibited for financial calculations.

Rounding Policy records precision, rounding mode, rounding stage, aggregation order, residual allocation and policy version. No implicit rounding is allowed.

FX, if approved, records source/target currency and amount, rate, source, timestamp, precision, rounding result and policy version. Cross-currency posting is forbidden without an approved accounting model. Amounts in different currencies are never naively summed.

## 13. Reconciliation lifecycle

### 13.1 States

`OPENED → EVIDENCE_COLLECTING → MATCHING`

Outcomes: MATCHED, PARTIALLY_MATCHED, UNMATCHED, DISPUTED.

Further transitions:
- DISPUTED → UNDER_REVIEW;
- UNDER_REVIEW → RESOLVED or ADJUSTMENT_REQUIRED;
- ADJUSTMENT_REQUIRED → ADJUSTED;
- MATCHED/ADJUSTED → CLOSED.

### 13.2 Matching contract

Matching rules are versioned and explainable. Possible fields include Provider Instruction ID, external transaction ID, amount, currency, settlement date, Legal Entity, Tenant scope and reference number. Amount alone is insufficient.

Each unmatched item has its own identity, source, timestamp, owner, SLA and evidence reference. Discrepancy ownership is assigned to the responsible Provider Operations, Reconciliation, Ledger, Finance Policy or Security owner.

### 13.3 Closing conditions

A case closes only when every item is resolved or transferred to an approved adjustment, required Journals and approvals exist, evidence and audit are complete, and no unowned open item remains. Reconciliation cannot directly rewrite historical Ledger or Provider evidence.

## 14. Accounting Period lifecycle

States: `OPEN → CLOSING → CLOSED`.

Reopening requires an explicit authorized request, reason, audit evidence and policy approval. Closed-period Journal mutation is prohibited. Corrections use permitted adjustments linked to original period and entry.

Closing preconditions include balanced Journals, required Reconciliation disposition, known Payable states, identified UNKNOWN Provider outcomes, owned discrepancies, required approvals and integrity evidence.

## 15. Approval and Separation of Duties

ApprovalRequest states: `CREATED → PENDING → APPROVED | REJECTED | EXPIRED | CANCELLED`.

Approval binds to a specific operation payload fingerprint, amount/currency, tenant/entity scope, requester, policy version, required approver count, expiry and decision evidence.

Requester and approver must be distinct for sensitive operations. Self-approval is prohibited. Payload changes invalidate prior approval. Expired approval cannot be reused. Approval is not proof that execution succeeded.

## 16. Agent Capability and Authorization Governance

Agents have no default sensitive capability. Each capability records capability_id, permitted action, resource and tenant scope, data access level, expiry, revocation policy, budget limit where relevant, approval requirement, issuer and policy version.

Risk classes:
- LOW: read approved non-sensitive status; policy-based scoped capability.
- MODERATE: prepare draft or recommendation; scoped capability.
- HIGH: sensitive configuration; human approval.
- CRITICAL: financial execution or privileged access; explicit human authorization and separation of duties.

Capability lifecycle: `REQUESTED → ISSUED → ACTIVE → EXPIRED | REVOKED | SUSPENDED`.

Revocation applies to API, jobs, event consumers, Agent Gateway, cached authorization and delegated capabilities. In-flight operations are evaluated under explicit risk policy; revocation is not proof that an external action stopped.

Delegation cannot widen scope, extend expiry, increase budget or remove approval requirements. The issuer/recipient chain remains auditable.

Agents MUST NOT independently post Journals, recognize/approve Payables, authorize payout, finalize Refunds, approve themselves or change financial limits. Low-risk non-financial automation may operate under narrow, revocable capabilities.

## 17. Module Dependency and Core Boundary

Modules interact through versioned public contracts, not private implementation or direct cross-module table access.

| Consumer | Provider | Allowed interaction |
|---|---|---|
| Commission | Attribution | Query + domain event |
| Commission | Ledger | Validated posting command |
| Payables | Ledger | Validated posting command |
| Provider Execution | Approval | Authorization query |
| Provider Execution | Ledger | Settlement confirmation command |
| Reconciliation | Provider Execution | Evidence query |
| Reconciliation | Ledger | Adjustment command |
| Refund | Ledger | Refund posting command |
| Accounting | Ledger | Read + period controls |
| Agent Gateway | Domain modules | Scoped public contracts |
| Audit | Sensitive modules | Append-only audit event |

Forbidden: direct cross-module writes, circular synchronous dependencies, Agent database access, Provider direct Ledger mutation, Reconciliation mutation of ProviderInstruction, Approval direct execution, and telemetry substituting for audit.

Core integration requires a separately approved versioned Adapter Contract defining schema, service identity, tenant context, command/event identity, errors, idempotency, timeout/retry semantics, audit propagation and compatibility. Commission must not access Core persistence or private internals.

## 18. Audit, Outbox and Inbox

A material transition produces durable Audit evidence with actor/service, action, target, tenant/entity/book scope, timestamp, reason, policy version, approval reference, correlation ID and evidence reference.

Where atomicity is required, audit is committed with the domain transition or through a transactional outbox. Outbox event creation is atomic with the domain update. Inbox records incoming messages durably before applying effects. Duplicate delivery is tolerated; duplicate business effect is not.

Telemetry supports diagnostics but may be sampled, delayed or rotated. It is never a substitute for durable Audit.

## 19. Acceptance Gates

### Gate A — Architecture completeness
Required: all critical Aggregate State Machines, guards, actors, invalid transitions, ownership, Transaction Matrix, Dependency Matrix, Data Scope Matrix and Founder Decision Register.
Reject if any sensitive operation lacks an owner, state, guard or evidence requirement.

### Gate B — Ledger integrity
Required: storage-level protections, Account Registry, Posting Matrix, reversal contract, audit and integrity verification.
Reject if Runtime can mutate or delete a posted Journal.

### Gate C — External execution safety
Required: provider-specific protocol, callback/response conflict handling, UNKNOWN_OUTCOME, retry contract and reconciliation evidence.
Reject if timeout can trigger blind financial retry.

### Gate D — Security and isolation
Required: complete scope matrix, authorization lifecycle, privileged access controls, Agent capability/revocation and audit.
Reject if Client or Agent can forge Actor or Tenant scope.

### Gate E — Recovery readiness
Required: crash-point analysis, backup/restore integrity, reconciliation lifecycle and accounting-period close.
Reject if a crash can leave a financial operation permanently ambiguous without an owned recovery path.

### Gate F — Independent verification
Required: Haniyeh's independent review of the exact revision and SHA, closure evidence for blocking findings, and separate Founder decision.
Reject if text presence or implementation claims substitute for evidence.

A Gate passes only when its evidence is reviewed and recorded. A document-only design candidate cannot claim code-level controls have passed.

## 20. Founder Decision Register

| ID | Decision | Architectural impact | Blocking gate | Owner |
|---|---|---|---|---|
| FD-01 | Jurisdiction and obligations | Compliance/retention | A, D | Founder + qualified advisers |
| FD-02 | Legal Entity model | Ledger ownership | A, B | Founder + accounting adviser |
| FD-03 | Accounting Book model | Financial isolation | A, B | Founder + accounting adviser |
| FD-04 | Chart of Accounts | Posting validity | B | Founder + accounting adviser |
| FD-05 | Commission Basis | Calculation correctness | A | Founder |
| FD-06 | Tax Policy | Financial calculation | A, B | Founder + tax adviser |
| FD-07 | Refund Policy | Refund lifecycle | A, C | Founder |
| FD-08 | Currency Registry | Precision/settlement | B, C | Founder + accounting adviser |
| FD-09 | FX Policy | Cross-currency operations | B | Founder + accounting adviser |
| FD-10 | Payout Threshold | Eligibility | C | Founder |
| FD-11 | Approval Threshold | Separation of duties | D | Founder |
| FD-12 | Retention and Privacy | Audit/data lifecycle | D, E | Founder + qualified advisers |
| FD-13 | Database technology/version | Transaction/storage | B, E | Founder + Engineering |
| FD-14 | Provider selection | External execution | C | Founder |
| FD-15 | Core Adapter Contract | Integration | A | Founder + Engineering |
| FD-16 | Agent Capability Policy | Autonomous permissions | D | Founder |

For every decision, record options, selected option, rationale, consequences, dependencies, effective date, policy version and approval evidence. Open commercial choices do not invalidate all architecture, but any choice affecting an invariant or security boundary blocks the relevant Gate.

## 21. Traceability — Independent Review Findings A-01 to A-11

| Finding | R0.3 sections | Required evidence | Closure condition |
|---|---|---|---|
| A-01 State Machines incomplete | 4–9, 13–16 | Transition inventory and invalid-transition tests | Every critical Aggregate covered |
| A-02 Ledger storage immutability | 4, 18, 19 | Storage controls and integrity tests | Posted records cannot be mutated |
| A-03 CoA and Posting Matrix | 5, 12, 20 | Account Registry and approved Posting Matrix | Approved events mapped to accounts |
| A-04 Transactions/recovery | 9 | Transaction Matrix, crash tests | No unsafe partial financial state |
| A-05 Idempotency | 10 | Canonicalization and concurrency tests | Duplicate execution prevented |
| A-06 Provider protocol | 7, 13 | Provider-specific contracts and conflict tests | Unknown outcomes remain safe |
| A-07 Tenant isolation | 3, 16, 17 | Scope Matrix and negative isolation tests | Unauthorized cross-scope access denied |
| A-08 Reconciliation | 13–14 | Matching and lifecycle evidence | No unresolved item silently closed |
| A-09 Agent governance | 16 | Capability, expiry and revocation tests | No unauthorized sensitive execution |
| A-10 Dependency ownership | 2, 17 | Dependency and ownership matrices | No forbidden dependency |
| A-11 Founder decisions | 20 | Decision Register | Blocking decisions resolved or bounded |

Finding closure is not established by adding prose alone. Each finding requires the stated evidence, exact revision/location, independent review and any required Founder decision. Otherwise it remains OPEN or PARTIALLY RESOLVED.

## 22. Required Verification Package

Before architecture baseline approval, provide:
1. Exact document revision, branch and commit SHA.
2. Companion ARCH-001 revision and Blob SHA.
3. Aggregate State Machine inventory.
4. Account Registry and Posting Matrix.
5. Transaction and Recovery Matrix.
6. Idempotency Contract and concurrency evidence.
7. Provider Protocol and capability evidence.
8. Tenant/Data Ownership Matrix.
9. Agent Capability and Revocation Contract.
10. Module Dependency Matrix.
11. Founder Decision Register.
12. Haniyeh's independent review report.
13. Finding closure evidence.
14. Source verification and test report only after implementation/testing are separately authorized.

Test reports must identify tool versions, environment, exact commit SHA, individual results and failures.

## 23. Explicit non-authorization

This document does NOT authorize:
- production implementation;
- Provider connection or credentials;
- live financial execution, payout, refund or Ledger posting;
- Agent financial execution;
- production deployment or release;
- main branch modification;
- Pull Request creation;
- merge.

Each requires separate explicit Founder authorization and satisfaction of the applicable Gates.

## 24. R0.3 status

| Item | Status |
|---|---|
| A-01 to A-11 architectural coverage | DRAFTED |
| Aggregate lifecycle contracts | DRAFTED — reviewer validation required |
| Ledger storage protection requirements | DRAFTED — no implementation evidence |
| Account Registry / Posting Matrix | CONCEPTUAL — accounting decisions open |
| Transaction / Recovery Contract | DRAFTED — database selection open |
| Idempotency Contract | DRAFTED — implementation evidence absent |
| Provider Protocol | DRAFTED — provider-specific contracts open |
| Tenant/Data Ownership Matrix | DRAFTED |
| Reconciliation Lifecycle | DRAFTED |
| Agent Governance | DRAFTED |
| Dependency Matrix | DRAFTED |
| Founder Decision Register | OPEN |
| Haniyeh independent review | PENDING |
| Founder architecture approval | PENDING |
| Implementation / tests | NOT AUTHORIZED / NOT PERFORMED |

## 25. Final architectural position

R0.3 consolidates the proposed response to findings A-01 through A-11. It is a candidate for independent review, not a complete proof of operational correctness.

The following invariants remain mandatory in future revisions:
- immutable posted Journal;
- linked reversal instead of historical mutation;
- no deletion of recognized Payable;
- explicit UNKNOWN_OUTCOME;
- per-instruction Provider state;
- no blind financial retry;
- explicit database transaction boundaries;
- durable Inbox and transactional Outbox;
- authenticated server-side Actor and Tenant context;
- separation of duties;
- no direct financial authority for Agents;
- evidence-based acceptance.

Final status:
`R0.3 — ARCHITECTURE BASELINE CANDIDATE`
`HANIYEH INDEPENDENT REVIEW — REQUIRED`
`FOUNDER APPROVAL — PENDING`
`IMPLEMENTATION — NOT AUTHORIZED`
`FINANCIAL EXECUTION — NOT AUTHORIZED`
`MERGE / RELEASE / DEPLOY — NOT AUTHORIZED`

End of document.
