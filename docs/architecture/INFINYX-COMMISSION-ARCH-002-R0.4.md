# INFINYX-COMMISSION-ARCH-002
## R0.4 — Frozen Technical Architecture Baseline

- Document ID: INFINYX-COMMISSION-ARCH-002
- Revision: R0.4
- Repository: hamidyaghobi70-beep/infinyx
- Status: FROZEN TECHNICAL DESIGN BASELINE — FOUNDER-APPROVED; NO FURTHER ROUTINE ARCHITECTURE AUDIT CYCLE
- Companion: INFINYX-COMMISSION-ARCH-001.md v0.3; current companion blob SHA: 7f6e388cba499ea75a592813559b697c96fc998b
- Historical provenance: ARCH-001 v0.2 at the R0.3 base used blob SHA 04d4f5260ebc87915a902a06d235cc486b54a278; this is historical provenance, not the current companion blob.
- Supersedes: R0.3.2 as the current technical design baseline; R0.3.2 and earlier revisions remain preserved.
- Implementation: NOT IMPLEMENTED
- Tests: NOT EXECUTED
- Technical adversarial review: COMPLETED by the authoring assistant; this is not a third-party audit or certification
- Founder approval: APPROVED 2026-11-30 (technical architecture scope only)
- Implementation, provider connection, financial execution, merge, release and deployment: NOT AUTHORIZED

## 1. Purpose, scope and authority

This document consolidates the architecture requirements for Commission, Merchant, Partner, Ledger, Payables, Provider Execution, Refund, Reconciliation, Accounting Period, Approval, Tenant Isolation and Agent Governance.

This is the frozen technical design baseline for the Commission capability, not evidence of implementation or production readiness. Read it with ARCH-001 v0.3 (current companion blob SHA above). Commercial, jurisdictional, tax, legal and accounting policy values remain explicit Founder/adviser inputs. They block only the dependent financial policy and production gates; they do not reopen settled technical architecture. No routine re-audit or renumbering is required unless a critical defect, material new requirement or contradictory evidence is found.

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

### 4.5 Authoritative posting and balance-mutation transaction contract

The transition from `VALIDATED` to `POSTED` is the sole accounting-posting boundary for a Journal Entry. It does not, by itself, recognize a Payable obligation or establish external settlement finality. The implementation MUST perform the following in one ACID transaction within the selected database:

1. Revalidate the source command, authorization, accounting scope, currency, active Posting Rule and expected source aggregate version.
2. Enforce the scoped idempotency identity and reject reuse of the same key with a different canonical payload fingerprint.
3. Persist the immutable Journal Entry header and all Journal Lines; validate debit/credit equality and account eligibility.
4. Persist the source aggregate transition or financial allocation, the idempotency outcome, required audit evidence and transactional outbox record.
5. Commit the Journal state as `POSTED` in the same transaction as those records.

If any validation or write fails, the transaction MUST roll back and no `POSTED` Journal, successful financial allocation or success outbox event may remain. A success response may be returned only after durable commit is confirmed.

If the commit response is lost or times out, the command outcome is `UNKNOWN_OUTCOME` until queried by its original operation ID/idempotency identity. Recovery MUST inspect the persisted Journal, source aggregate, idempotency record and outbox before deciding the outcome. It MUST NOT create a new posting identity or blindly repeat the posting.

A balance projection may be updated in the same transaction or asynchronously from the outbox, but it is never the authoritative posting record. It MUST be rebuildable from immutable Journal Lines and expose its applied ledger version/watermark. A stale or unavailable projection MUST block any protected action whose guard requires a current balance; it MUST NOT be silently treated as zero or current.

The architectural database decision is PostgreSQL (supported major version at implementation start). Financial command transactions use PostgreSQL `READ COMMITTED` with explicit row-level locking (`SELECT ... FOR UPDATE`) on authoritative aggregate rows, deterministic lock ordering for multi-aggregate operations, unique constraints for idempotency/source-allocation identities, and version-checked conditional updates. A command MUST re-read and revalidate all guards after acquiring locks. `SERIALIZABLE` is not the default; a specific workflow may adopt it only with documented retry semantics and tests. The aggregate mutation, Journal records when required, idempotency result, audit record and outbox row commit in one database transaction. Cross-database or provider-side distributed ACID is not claimed. Deadlock/serialization failures may retry the entire transaction a bounded number of times with jitter after re-reading state; uniqueness conflicts are resolved by reading the existing idempotency/source record, never by blindly replaying. An ambiguous commit is `UNKNOWN_OUTCOME` and is resolved by the original operation identity. This is an architecture decision, not a claim that PostgreSQL has been deployed or tested.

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

PostgreSQL is the selected database baseline. Use a currently supported PostgreSQL major version at implementation start; pin the exact major/minor in the deployment bill of materials and record upgrade policy. Financial command transactions use `READ COMMITTED`, explicit row locks on authoritative aggregates, deterministic lock ordering, unique constraints and aggregate-version conditional updates. Revalidate guards after locks are acquired. Do not use in-memory locks as correctness controls. Retry a deadlocked or explicitly serialization-failed transaction only as a whole, with bounded attempts and fresh reads; never retry a business rejection or uniqueness conflict as though transient. A uniqueness conflict must resolve through the existing operation/idempotency record. If commit status is ambiguous, resolve by the original operation ID and return `UNKNOWN_OUTCOME` until durable state is read back. Ledger, source aggregate, idempotency, audit and outbox writes required by one financial command share one PostgreSQL transaction. Projection freshness thresholds are action-specific policy values; a stale projection blocks the protected action.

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

## 24. R0.3 historical status (preserved)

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
| Founder architecture approval | APPROVED 2026-11-30 (R0.4 technical architecture only); this row is retained as R0.3 historical status |
| Implementation / tests | NOT AUTHORIZED / NOT PERFORMED |

## 25. R0.3 historical architectural position (preserved)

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
`FOUNDER APPROVAL — APPROVED 2026-11-30 (TECHNICAL ARCHITECTURE ONLY)`
`IMPLEMENTATION — NOT AUTHORIZED`
`FINANCIAL EXECUTION — NOT AUTHORIZED`
`MERGE / RELEASE / DEPLOY — NOT AUTHORIZED`

End of document.

---

# R0.3.1 — Normative corrective amendments

- Amendment ID: INFINYX-COMMISSION-ARCH-002-R0.3.1-CORRECTIONS
- Parent revision: R0.3
- Parent commit: 54837952dddd94425e8b63e53915c4602194e037
- Parent document blob: cdf9258d78b01f8f9546c844dffcd3b7d6dd7ad8
- Companion ARCH-001 blob at parent revision: 04d4f5260ebc87915a902a06d235cc486b54a278
- Purpose: address Haniyeh findings H-01 through H-12 without discarding R0.3.
- Authority: this section is normative for R0.3.1. Where it conflicts with an earlier R0.3 section, this R0.3.1 amendment controls. Earlier text is retained as revision history and must not be interpreted as an alternative rule.
- Scope: architecture and documentation only. No implementation, tests, provider connection, financial execution, PR, merge, release or deployment is authorized.

## 26. Amendment precedence, terminology and closure discipline

1. Sections 1–25 preserve the R0.3 baseline and its provenance.
2. Sections 26–39 preserve the controlling R0.3.1 corrective amendments and their historical review status.
3. Sections 4.5, 28.6, 36.2.1–36.2.2 and 42 define the additional controlling R0.3.2 requirements. Where these R0.3.2 requirements add to or conflict with earlier text, R0.3.2 controls for the stated scope.
3. A row marked OPEN, BLOCKED or CONCEPTUAL is not accepted as a completed design merely because a schema, name or table exists.
4. Every sensitive transition must identify: aggregate owner, command, source state, target state, actor class, authorization guard, concurrency guard, durable event, audit evidence, idempotency scope and recovery owner.
5. A transition not listed as permitted is prohibited. No implicit transition, fallback transition or status rewrite is allowed.
6. A business state is not a substitute for quantitative financial facts. Amounts and immutable history remain authoritative; display status is derived where possible.
7. No accounting treatment, tax treatment, legal obligation, netting right, provider finality or jurisdictional conclusion is inferred by this document. Those require qualified review and explicit approval.
8. A finding is closed only when its acceptance criteria are met and Haniyeh has reviewed the exact revision and SHA. Textual coverage alone is insufficient.

## 27. H-01 — Separate Merchant Receivables & Billing from Partner Payables & Settlement

### 27.1 Independent subdomains

The architecture MUST contain two separately owned financial subdomains:

| Subdomain | Purpose | Authoritative aggregates | Must not own |
|---|---|---|---|
| Merchant Receivables & Billing | Amounts invoiced or otherwise due from a Merchant to the applicable INFINYX legal entity; receipt allocation and credit adjustments | MerchantReceivable, MerchantInvoice, MerchantCreditNote, MerchantReceipt, MerchantReceiptAllocation | Partner entitlement, Partner Payable or Partner payout |
| Partner Payables & Settlement | Amounts recognized as owed by the applicable INFINYX legal entity to a Partner; reservation, adjustment and settlement | PartnerPayable, PartnerPayableAdjustment, PartnerSettlement, PartnerSettlementAllocation | Merchant invoice, Merchant receipt or Merchant collection |

MerchantReceivable and PartnerPayable are distinct aggregates with separate identifiers, lifecycle, ownership, scope, audit trail, reconciliation cases and reporting. A generic Payable name MUST NOT blur these domains. The R0.3 Payable aggregate is interpreted in R0.3.1 as PartnerPayable; any other payable category requires its own explicit aggregate and owner.

### 27.2 Merchant receivable lifecycle

| From | Command | To | Actor / guard | Durable evidence |
|---|---|---|---|---|
| DRAFT | ValidateInvoice | VALIDATED | Billing service; source and calculation snapshot complete | Validation result, rule versions |
| DRAFT | RejectInvoice | REJECTED | Billing service; reason required | Rejection audit |
| VALIDATED | IssueInvoice | ISSUED | Authorized billing policy; unique invoice number | Immutable invoice snapshot, issue event |
| ISSUED | RecordReceipt | PARTIALLY_PAID or PAID | Receipt evidence authenticated and scoped | Receipt and allocation records |
| ISSUED / PARTIALLY_PAID | IssueCreditNote | CREDIT_ADJUSTED | Authorized adjustment; linked reason and source | Immutable CreditNote |
| ISSUED / PARTIALLY_PAID | Dispute | DISPUTED | Evidence-backed Merchant dispute | Dispute case and evidence |
| DISPUTED | ResolveDispute | prior collectible state or CREDIT_ADJUSTED | Authorized reviewer; decision recorded | Resolution and linked adjustment |
| ISSUED / PARTIALLY_PAID | WriteOff | WRITTEN_OFF | Explicit policy and separate approval | Write-off decision and Journal reference |
| PAID / CREDIT_ADJUSTED / WRITTEN_OFF | CloseReceivable | CLOSED | Zero collectible balance or approved terminal disposition | Closure evidence |

The collectible amount is calculated from immutable invoice lines, linked credit notes, allocated receipts and approved write-offs. A receipt is not an allocation until its source, amount, currency, legal entity, tenant scope and target invoice are validated. Unallocated receipts remain separately visible and cannot silently reduce an invoice.

A credit note never edits the original invoice. It creates a linked immutable adjustment with its own approval and accounting evidence. Dispute resolution cannot erase receipts, allocations or prior dispute decisions.

### 27.3 Partner payable lifecycle

Partner Payable is governed by section 28 and its amount ledger. Merchant receipt, Merchant invoice status, Merchant dispute or Merchant credit note MUST NOT directly mutate Partner Payable.

A Partner entitlement may be calculated from a Commission Assessment, but recognition as a Partner obligation occurs only through the Partner Payables domain after its own validation and required approval.

### 27.4 No implicit cross-domain netting

Default rule: CROSS_DOMAIN_NETTING = PROHIBITED.

No Merchant Receivable may be offset against a Partner Payable, and no Partner settlement may reduce a Merchant invoice, merely because the same Merchant, Partner, platform or transaction appears in both records.

Any future exception requires all of:
- a separately versioned Founder-approved policy;
- qualified legal and accounting review for the relevant jurisdiction and contracts;
- explicit legal entity and counterparty identity;
- explicit consent/contractual basis where required;
- separate gross receivable and gross payable records retained unchanged;
- a distinct approved netting instruction and linked accounting entries;
- independent approval and durable audit evidence;
- no cross-tenant or cross-merchant aggregation by inference.

Until all conditions are met, the system MUST reject netting commands. Netting is not implemented or authorized by R0.3.1.

### 27.5 Independent reconciliation and reporting

Merchant Receivables reconciliation and Partner Payables reconciliation are separate case types, queues, ownership and reports. Each report MUST show gross opening balance, additions, adjustments, receipts or settlements, closing balance, currency, scope, aging and unresolved items. A combined management view MAY display both domains side-by-side, but MUST NOT collapse them into a single net balance unless a separately approved policy permits it.

## 28. H-02 — PartnerPayable quantitative model and monotonic settlement history

### 28.1 Immutable amount facts

Each PartnerPayable MUST maintain independently auditable amount facts in one currency and one accounting scope:

- recognized_amount: original amount recognized; immutable after recognition.
- approved_adjustment_total: signed sum of separately approved, linked adjustments; each adjustment is immutable.
- obligation_amount: recognized_amount + approved_adjustment_total; derived, versioned and never edited directly.
- settled_amount: cumulative amount supported by confirmed settlement evidence; monotonic non-decreasing.
- active_reserved_amount: sum of active reservations not yet released, consumed or resolved; never treated as settlement.
- remaining_amount: obligation_amount - settled_amount; derived.
- available_to_reserve: max(0, remaining_amount - active_reserved_amount); derived.

All values use the currency's approved minor-unit precision or an approved exact decimal representation. Negative obligation_amount, settled_amount greater than obligation_amount, or active_reserved_amount greater than remaining_amount MUST be rejected unless an explicit, separately modeled correction workflow is approved. No binary floating point is permitted.

settled_amount is never reduced by a dispute, adjustment, refund request or state transition. A confirmed erroneous settlement requires a new linked recovery/receivable or correction record; it does not erase the historical settlement.

### 28.2 Adjustment contract

A PartnerPayableAdjustment is a separate immutable aggregate containing:- adjustment ID and target PartnerPayable ID;
- signed amount and currency;
- reason code and evidence references;
- source calculation/agreement version;
- requester, approver and approval policy version;
- effective accounting period;
- idempotency identity and audit references;
- state PROPOSED, VALIDATED, APPROVED, REJECTED or POSTED.

Only APPROVED adjustments affect approved_adjustment_total. An adjustment that would make the obligation lower than already settled plus active reservations is blocked pending an explicit resolution of reservations and a separately approved accounting treatment. An adjustment never rewrites the original recognized amount or prior settlement records.

### 28.3 State is derived from amount facts plus workflow flags

The payable workflow state MUST NOT be used to store or overwrite the amount history. At minimum:
- RECOGNIZED: obligation exists and no active reservation or settlement is in progress.
- RESERVED: one or more valid reservations exist and no confirmed settlement has yet been allocated.
- PARTIALLY_SETTLED: settled_amount is greater than zero and remaining_amount is greater than zero.
- SETTLED: remaining_amount is zero and all settlement evidence/allocation checks are complete.
- DISPUTED: a dispute flag/case is open; this does not reset or replace the quantitative facts.
- ADJUSTMENT_REQUIRED: a material discrepancy requires an adjustment case; this does not erase the prior workflow or amount facts.
- REJECTED: only before recognition.
- RECONCILIATION_REQUIRED: external outcome or allocation is unresolved.

Dispute and reconciliation are orthogonal flags/cases where possible, not destructive transitions that discard the prior settlement state.

### 28.4 Permitted transition register

| Current state / condition | Command | Result | Mandatory guards |
|---|---|---|---|
| PROPOSED | Validate | VALIDATED | Calculation snapshot, beneficiary, currency and scope complete |
| PROPOSED | Reject | REJECTED | Reason and audit; no recognized obligation |
| VALIDATED | Recognize | RECOGNIZED | Approval policy satisfied; unique recognition identity |
| RECOGNIZED | Reserve | RESERVED | available_to_reserve sufficient; reservation atomic |
| RESERVED | ReleaseReservation | RECOGNIZED or PARTIALLY_SETTLED | Evidence that the released amount was not externally settled; reservation release is idempotent |
| RESERVED | ConfirmPartialSettlement | PARTIALLY_SETTLED | Authenticated finality evidence; amount within reservation and remaining balance |
| RESERVED | ConfirmFullSettlement | SETTLED | Authenticated evidence; remaining amount becomes zero |
| PARTIALLY_SETTLED | ReserveRemaining | RESERVED or PARTIALLY_SETTLED | Available amount positive; settled history retained |
| PARTIALLY_SETTLED | ConfirmAdditionalSettlement | PARTIALLY_SETTLED or SETTLED | New unique settlement allocation; amount within remaining balance |
| RECOGNIZED / RESERVED / PARTIALLY_SETTLED | OpenDispute | Same financial state plus DISPUTE_OPEN | Evidence and dispute owner required; no amount rollback |
| DISPUTE_OPEN | ResolveNoAdjustment | Prior financial state plus DISPUTE_RESOLVED | Independent decision and evidence |
| DISPUTE_OPEN | ProposeAdjustment | Prior financial state plus ADJUSTMENT_PENDING | Separate adjustment aggregate created |
| Any recognized state | RequestReconciliation | Same financial state plus RECONCILIATION_REQUIRED | Uncertain or conflicting evidence preserved |
| RECONCILIATION_REQUIRED | ResolveReconciliation | Derived financial state | Authoritative evidence and allocation validation |
| SETTLED | OpenPostSettlementCase | SETTLED plus case flag | New recovery/adjustment case; settled history remains |

RECOGNIZED to SETTLED is allowed only as a derived terminal result when a valid settlement path explicitly supports no separate reservation and an atomic confirmation command validates the full remaining amount. It is not an unguarded direct status mutation.

No transition from DISPUTED may reset settled_amount, active_reserved_amount or the prior financial state. Every unlisted transition is forbidden.

### 28.5 Settlement allocation invariants

For each PartnerPayable:
- every settlement allocation has a unique ID and unique source instruction/evidence identity;
- sum of confirmed allocations equals settled_amount;
- cumulative confirmed settlement never exceeds the currently approved obligation;
- one allocation cannot be attached to two payables;
- partial settlement is supported without changing earlier allocations;
- reversals/recoveries are new linked records and do not delete allocations;
- unresolved external outcomes do not increase settled_amount.

### 28.6 Atomic PartnerPayable balance-mutation contract

All commands that can change a PartnerPayable amount fact or reservation MUST execute against the authoritative PartnerPayable version. A command MUST carry the payable ID, expected aggregate version, stable command ID, scoped idempotency key, canonical payload fingerprint, actor/service identity, tenant/legal-entity/accounting-book scope, reason/evidence references and policy version.

Within one database transaction, the owner MUST:

1. Lock the PartnerPayable row or perform an equivalent compare-and-swap/serializable version check.
2. Read the current immutable recognized amount, approved adjustment records, confirmed settlement allocations, active reservations and aggregate version.
3. Recompute `obligation_amount`, `remaining_amount` and `available_to_reserve` from those facts; never trust a client-supplied balance.
4. Validate the requested transition and amount against the current facts, currency precision, scope and approval evidence.
5. Insert the new immutable adjustment, reservation or settlement-allocation record with a unique identity; update only workflow/version/projection metadata permitted by the storage model.
6. Persist the idempotency result, audit event and outbox event atomically with the aggregate-version transition.
7. Commit before reporting success.

For any PartnerPayable command whose approved Posting Rule requires a Journal Entry, the corresponding Journal Entry, source aggregate/allocation, idempotency result, audit evidence and outbox record MUST follow the same-database atomicity boundary in Section 4.5 and the Confirm Settlement row in the Section 9.1 transaction matrix. A reservation by itself does not imply a Journal posting. Provider finality remains an external-evidence condition and is not created by the database commit.

A reservation MUST atomically satisfy `requested_amount <= available_to_reserve` using the same concurrency boundary that records the reservation. Two concurrent reservations MUST NOT both consume the same available amount. A confirmed settlement allocation MUST atomically satisfy `allocation_amount <= remaining_amount` and reference unique authenticated finality evidence. An unresolved provider outcome MUST retain its reservation and MUST NOT increase `settled_amount`.

`recognized_amount`, prior approved adjustment records, prior settlement allocations and posted Journals are immutable. A correction is a new linked record. No API, job, operator or projection process may directly set `settled_amount`, `active_reserved_amount`, `remaining_amount` or `available_to_reserve` as authoritative values; they are derived from the underlying records. Any cached/materialized values are projections and MUST be rebuildable.

A duplicate command with the same key and same payload returns the existing operation state/result. The same key with a different payload is rejected as an idempotency conflict. A stale expected version is rejected or retried only after re-reading all authoritative facts and re-evaluating the guard; the prior decision MUST NOT be replayed against a changed payable version.

The exact database isolation level, lock strategy, retryable error classification and projection freshness threshold remain implementation decisions and MUST be specified and tested before Phase D. This contract does not authorize production ledger posting or external settlement.

## 29. H-03 — Unified State Transition Register for sensitive aggregates

This register establishes minimum lifecycle coverage. The detailed command schemas, storage constraints and executable tests remain implementation deliverables; their absence is not represented as passed evidence.

| Aggregate | States / lifecycle | Permitted transitions and mandatory guard | Owner |
|---|---|---|---|
| MerchantInvoice | DRAFT, VALIDATED, ISSUED, PARTIALLY_PAID, PAID, DISPUTED, CREDIT_ADJUSTED, WRITTEN_OFF, CLOSED, REJECTED | Validate; Issue; allocate authenticated receipt; issue linked CreditNote; open/resolve dispute; approve write-off; close only at zero collectible balance or approved terminal disposition | Billing |
| MerchantReceivable | OPEN, PARTIALLY_SATISFIED, SATISFIED, DISPUTED, ADJUSTMENT_PENDING, WRITTEN_OFF, CLOSED | Derived from invoice, credit, receipt allocation and write-off facts; never directly edited | Merchant Receivables |
| MerchantReceipt | RECEIVED, VALIDATED, ALLOCATED, PARTIALLY_ALLOCATED, UNALLOCATED, REVERSED | Validate source; allocate atomically to eligible invoice; reverse only through linked correction with evidence | Merchant Receivables |
| PartnerPayable | PROPOSED, VALIDATED, RECOGNIZED, RESERVED, PARTIALLY_SETTLED, SETTLED, REJECTED plus orthogonal dispute/reconciliation flags | Section 28 controls all transitions and amount facts | Partner Payables |
| PartnerPayableAdjustment | PROPOSED, VALIDATED, APPROVED, REJECTED, POSTED | Approve under separation of duties; post once; no mutation after posting | Partner Payables + Ledger boundary |
| PartnerSettlement | PREPARED, VALIDATED, APPROVED, SUBMITTED, UNKNOWN_OUTCOME, PARTIALLY_CONFIRMED, CONFIRMED, FAILED, CANCEL_REQUESTED, CANCELLED, RECONCILIATION_REQUIRED | Submission only after approval; UNKNOWN on ambiguous outcome; CONFIRMED only on provider-specific final evidence; cancellation only when non-execution is proven | Partner Settlement |
| Refund | REQUESTED, VALIDATED, RESERVED, SUBMITTED, UNKNOWN_OUTCOME, PARTIALLY_CONFIRMED, CONFIRMED_SUCCESS, CONFIRMED_FAILURE, RECONCILIATION_REQUIRED, REJECTED, RELEASED | Reserve atomically; submit only after approval; no automatic retry on UNKNOWN; confirm only on authoritative evidence | Refund |
| RefundReservation | ACTIVE, PARTIALLY_CONSUMED, CONSUMED, RELEASE_PENDING, RELEASED, EXPIRED_PENDING_REVIEW | Reserve against remaining refundable amount; consume only against confirmed refund; release after dispatch only when non-execution is proven | Refund |
| ProviderInstruction | CREATED, VALIDATED, READY, SUBMITTED, UNKNOWN_OUTCOME, CONFIRMED_SUCCESS, CONFIRMED_FAILURE, CANCEL_REQUESTED, CANCELLED, RECONCILIATION_REQUIRED | Section 32 controls provider-specific observation, evidence, conflict and retry semantics | Provider Execution |
| ProviderObservation | RECEIVED, AUTHENTICATED, ACCEPTED, DUPLICATE, REJECTED, CONFLICTING | Persist raw immutable evidence first; authentication and schema checks; duplicate never reapplies effect; conflict escalates | Provider Execution |
| AttributionDecision | PROPOSED, EVALUATED, ACCEPTED, REJECTED, SUPERSEDED, DISPUTED | Evaluate against pinned evidence and policy version; supersede only with linked new decision; never rewrite accepted historical decision | Attribution |
| CommissionRule | DRAFT, VALIDATED, PENDING_APPROVAL, APPROVED, SCHEDULED, ACTIVE, SUSPENDED, RETIRED, REJECTED | Version immutable after approval; activation by effective date and approval; retirement does not rewrite prior assessments | Commission Rules |
| CommissionAssessment | CREATED, CALCULATED, VALIDATED, APPROVED, REJECTED, SUPERSEDED, EXPORTED_TO_PAYABLES | Calculation reproducible from pinned inputs; export creates one Partner Payable proposal/entitlement; no direct Ledger posting | Commission Calculation |
| BudgetReservation | REQUESTED, RESERVED, PARTIALLY_CONSUMED, CONSUMED, RELEASE_PENDING, RELEASED, EXPIRED, RECONCILIATION_REQUIRED | Reserve atomically before work; consume against metered authorized usage; release unused budget only with idempotent evidence | Budget / Agent Governance |
| ReconciliationCase | OPENED, EVIDENCE_COLLECTING, MATCHING, PARTIALLY_MATCHED, MATCHED, UNMATCHED, DISPUTED, UNDER_REVIEW, ADJUSTMENT_REQUIRED, ADJUSTED, CLOSED | Every item matched or formally dispositioned; adjustment separately approved; close requires no unowned unresolved item | Reconciliation |
| AccountingPeriod | OPEN, CLOSING, CLOSE_BLOCKED, CLOSED, REOPEN_REQUESTED, REOPENED | Close only after mandatory checks; blocked close records blockers; reopening requires separate approval and audit | Accounting |
| ApprovalRequest | CREATED, PENDING, APPROVED, REJECTED, EXPIRED, CANCELLED, INVALIDATED | Decision binds exact payload fingerprint and scope; payload change invalidates approval; requester cannot approve own request | Governance |
| AgentCapability | REQUESTED, ISSUED, ACTIVE, SUSPENDED, REVOKED, EXPIRED | Re-check at execution; revocation propagates to queued/in-flight work under explicit policy; delegation cannot widen scope or authority | Agent Gateway |
| MerchantCreditNote | DRAFT, VALIDATED, APPROVED, ISSUED, APPLIED, VOIDED_BEFORE_ISSUE | No mutation after issue; correction via linked credit/debit note; apply only once to eligible invoice | Billing |

### 29.1 Common transition envelope

Every transition MUST carry:
- aggregate ID and expected aggregate version;
- command ID and version;
- authenticated actor/service identity and actor class;
- tenant, legal entity and accounting book scope where applicable;
- policy and rule versions;
- payload fingerprint and idempotency identity;
- precondition/guard result;
- approval reference where required;
- correlation and causation IDs;
- durable audit and domain event references;
- recovery owner and retry classification.

### 29.2 Common transition prohibitions

- No direct database status edit to bypass a command.
- No state rollback that erases an already confirmed financial effect.
- No retry of an ambiguous external action without provider-safe idempotency or authoritative status lookup.
- No reuse of an approval after payload, amount, currency, beneficiary, tenant, legal entity or policy version changes.
- No cross-aggregate mutation without an explicit versioned command and ownership boundary.
- No terminal state without defined evidence and a documented post-terminal correction path.


### 29.3 Aggregate-specific transition evidence register

The following register supplements the lifecycle summary in section 29. For every listed transition, the command is issued only by the named owner/actor class, the guard is evaluated against the current aggregate version and server-resolved scope, and the event/audit pair is committed durably with the state change or through the approved transactional outbox. Each command uses a stable aggregate-scoped idempotency identity and expected-version check. Recovery reads the persisted command, aggregate and Inbox/Outbox state before deciding whether to retry; it never infers success from a timeout.

| Aggregate | Permitted transition / command | Actor and mandatory guard | Durable event and audit evidence | Idempotency and recovery owner |
|---|---|---|---|---|
| MerchantInvoice | DRAFT → VALIDATED / ValidateInvoice; VALIDATED → ISSUED / IssueInvoice; ISSUED → PARTIALLY_PAID or PAID / ApplyReceiptAllocation; ISSUED or PARTIALLY_PAID → DISPUTED / OpenInvoiceDispute; eligible state → CREDIT_ADJUSTED / ApplyCreditNote; eligible state → WRITTEN_OFF / ApproveWriteOff; terminal disposition → CLOSED / CloseInvoice | Billing service; source snapshot, unique invoice identity, authorization, receipt allocation or separately approved adjustment; write-off requires distinct approver | InvoiceValidated, InvoiceIssued, InvoiceReceiptAllocated, InvoiceDisputed, InvoiceCreditApplied, InvoiceWrittenOff, InvoiceClosed; immutable invoice/credit references and actor/policy evidence | invoice ID + command type + request fingerprint; Billing Recovery reads invoice version, receipt allocations and outbox |
| MerchantReceipt | RECEIVED → VALIDATED / ValidateReceipt; VALIDATED → ALLOCATED or PARTIALLY_ALLOCATED / AllocateReceipt; VALIDATED → UNALLOCATED / HoldUnallocatedReceipt; allocated → REVERSED / RecordReceiptCorrection | Receivables service; authenticated source, unique provider/source reference, matching currency/scope, available invoice balance; reversal requires linked correction and approval | ReceiptValidated, ReceiptAllocated, ReceiptHeld, ReceiptCorrectionRecorded; source statement hash and allocation IDs | receipt source identity + allocation command; Receivables Recovery checks prior allocations and duplicate statement imports |
| MerchantCreditNote | DRAFT → VALIDATED / ValidateCreditNote; VALIDATED → APPROVED / ApproveCreditNote; APPROVED → ISSUED / IssueCreditNote; ISSUED → APPLIED / ApplyCreditNote; pre-issue → VOIDED / VoidDraftCreditNote | Billing maker/checker; linked invoice, amount/currency bounds, legal entity/scope, reason and payload-bound approval | CreditNoteValidated, CreditNoteApproved, CreditNoteIssued, CreditNoteApplied, CreditNoteVoided; immutable original invoice link | credit note ID + command + payload fingerprint; Billing Recovery checks issue/application references |
| Refund | REQUESTED → VALIDATED / ValidateRefund; VALIDATED → RESERVED / ReserveRefund; RESERVED → SUBMITTED / SubmitRefund; SUBMITTED → UNKNOWN_OUTCOME / MarkRefundUnknown; submitted/unknown → CONFIRMED_SUCCESS or CONFIRMED_FAILURE / ResolveRefundOutcome; pre-submit → REJECTED or RELEASED / RejectOrReleaseRefund | Refund service; original transaction, remaining refundable amount, atomic reservation, operation approval; outcome requires provider-specific authoritative evidence | RefundValidated, RefundReserved, RefundSubmitted, RefundOutcomeUnknown, RefundConfirmed, RefundFailed, RefundReleased; provider observation and Journal links | original transaction + refund request identity; Refund Recovery preserves reservation while outcome is unknown |
| RefundReservation | REQUESTED → ACTIVE / ActivateReservation; ACTIVE → PARTIALLY_CONSUMED or CONSUMED / ConsumeConfirmedRefund; ACTIVE → RELEASE_PENDING / RequestRelease; RELEASE_PENDING → RELEASED / ConfirmSafeRelease; active → EXPIRED_PENDING_REVIEW / MarkExpiredPendingReview | Refund service; atomic available-balance check; consume only against confirmed refund; release after dispatch only with evidence of non-execution | RefundReservationActivated, RefundReservationConsumed, RefundReservationReleaseRequested, RefundReservationReleased; linked refund/provider evidence | refund ID + reservation version; Refund Recovery checks instruction outcome before release |
| ProviderInstruction | CREATED → VALIDATED / ValidateInstruction; VALIDATED → READY / AuthorizeInstruction; READY → SUBMITTED / SubmitInstruction; SUBMITTED → UNKNOWN_OUTCOME / MarkUnknown; submitted/unknown → CONFIRMED_SUCCESS or CONFIRMED_FAILURE / ConfirmProviderOutcome; submitted/unknown → CANCEL_REQUESTED / RequestCancellation; CANCEL_REQUESTED → CANCELLED / ConfirmNonExecution; conflict → RECONCILIATION_REQUIRED / EscalateConflict | Provider Execution service; approved payload fingerprint, beneficiary/scope validation, approval and provider capability; final states require provider-specific final evidence | InstructionValidated, InstructionAuthorized, InstructionSubmitted, InstructionUnknown, InstructionConfirmed, InstructionFailed, InstructionCancellationRequested, InstructionCancelled, InstructionReconciliationRequired; all observations retained | instruction ID + stable provider key + request fingerprint; Provider Recovery performs status lookup/reconciliation, never blind retry |
| ProviderObservation | RECEIVED → AUTHENTICATED / AuthenticateObservation; AUTHENTICATED → ACCEPTED / AcceptObservation; duplicate → DUPLICATE / MarkDuplicate; invalid → REJECTED / RejectObservation; conflicting → CONFLICTING / MarkConflict | Provider Inbox processor; signature/authentication, timestamp, replay window, schema and instruction correlation | ProviderObservationReceived, ProviderObservationAuthenticated, ProviderObservationAccepted, ProviderObservationDuplicate, ProviderObservationRejected, ProviderObservationConflicting; immutable raw evidence hash | provider account/environment + event ID or canonical fingerprint; Inbox Recovery reprocesses the same immutable record |
| AttributionDecision | PROPOSED → EVALUATED / EvaluateAttribution; EVALUATED → ACCEPTED or REJECTED / DecideAttribution; ACCEPTED → SUPERSEDED / SupersedeAttribution; eligible decision → DISPUTED / OpenAttributionDispute | Attribution service or authorized reviewer; pinned source evidence, policy version, deterministic tie-break and conflict checks | AttributionEvaluated, AttributionAccepted, AttributionRejected, AttributionSuperseded, AttributionDisputed; prior decisions remain queryable | source event + policy version + decision sequence; Attribution Recovery replays deterministic evaluation from pinned inputs |
| CommissionRule | DRAFT → VALIDATED / ValidateRule; VALIDATED → PENDING_APPROVAL / SubmitRule; PENDING_APPROVAL → APPROVED or REJECTED / DecideRule; APPROVED → SCHEDULED or ACTIVE / ScheduleOrActivateRule; ACTIVE → SUSPENDED or RETIRED / SuspendOrRetireRule | Commission Rules owner; schema, effective dates, maker/checker approval, no overlapping ambiguous rule selection | CommissionRuleValidated, CommissionRuleSubmitted, CommissionRuleApproved, CommissionRuleRejected, CommissionRuleActivated, CommissionRuleSuspended, CommissionRuleRetired; immutable rule version | rule ID + version + command; Rule Recovery checks active version and effective-time schedule |
| CommissionAssessment | CREATED → CALCULATED / CalculateAssessment; CALCULATED → VALIDATED / ValidateAssessment; VALIDATED → APPROVED or REJECTED / DecideAssessment; APPROVED → EXPORTED_TO_PAYABLES / ProposePartnerEntitlement; eligible result → SUPERSEDED / SupersedeAssessment | Commission Calculation owner; pinned order, attribution, rule, agreement and rounding versions; approval where policy requires | AssessmentCalculated, AssessmentValidated, AssessmentApproved, AssessmentRejected, PartnerEntitlementProposed, AssessmentSuperseded; immutable calculation snapshot | assessment ID + input fingerprint + policy versions; Assessment Recovery checks for an existing entitlement proposal before re-export |
| BudgetReservation | REQUESTED → RESERVED / ReserveBudget; RESERVED → PARTIALLY_CONSUMED or CONSUMED / RecordUsage; RESERVED or PARTIALLY_CONSUMED → RELEASE_PENDING / RequestRelease; RELEASE_PENDING → RELEASED / ConfirmRelease; expired unresolved → RECONCILIATION_REQUIRED | Budget owner/service; atomic available-budget check, capability scope, measured usage and expiry; unknown external cost remains reserved | BudgetReserved, BudgetPartiallyConsumed, BudgetConsumed, BudgetReleaseRequested, BudgetReleased, BudgetReconciliationRequired; usage evidence | capability + job + budget reservation ID; Budget Recovery reconciles metering before release |
| ReconciliationCase | OPENED → EVIDENCE_COLLECTING / CollectEvidence; EVIDENCE_COLLECTING → MATCHING / StartMatching; MATCHING → MATCHED, PARTIALLY_MATCHED or UNMATCHED / RecordMatchResult; disputed → UNDER_REVIEW / AssignReview; UNDER_REVIEW → RESOLVED or ADJUSTMENT_REQUIRED / ResolveDiscrepancy; ADJUSTMENT_REQUIRED → ADJUSTED / ApplyApprovedAdjustment; eligible → CLOSED / CloseCase | Reconciliation owner; immutable source lines, deterministic matching version, allocation bounds, named discrepancy owner; closure requires all items dispositioned and approvals linked | ReconciliationEvidenceCollected, ReconciliationMatchingStarted, ReconciliationMatchRecorded, ReconciliationDisputed, ReconciliationResolved, ReconciliationAdjustmentRequired, ReconciliationAdjusted, ReconciliationClosed | case ID + source statement/line identity + matching version; Reconciliation Recovery resumes from persisted line allocations and case version |
| AccountingPeriod | OPEN → CLOSING / BeginClose; CLOSING → CLOSE_BLOCKED / RecordBlockers; CLOSE_BLOCKED → CLOSING / RetryClose; CLOSING → CLOSED / CompleteClose; CLOSED → REOPEN_REQUESTED / RequestReopen; REOPEN_REQUESTED → REOPENED / ApproveReopen | Accounting service; complete close checklist, balanced books, unresolved outcomes dispositioned; reopening requires distinct approval and reason | AccountingPeriodCloseStarted, AccountingPeriodCloseBlocked, AccountingPeriodClosed, AccountingPeriodReopenRequested, AccountingPeriodReopened; immutable close snapshot | accounting book + period + close/reopen command; Accounting Recovery re-runs idempotent checks from saved snapshot |
| ApprovalRequest | CREATED → PENDING / SubmitApproval; PENDING → APPROVED, REJECTED, EXPIRED or CANCELLED / DecideApproval; APPROVED → INVALIDATED / InvalidateApproval | Governance service and authorized approver; requester/approver separation, exact payload fingerprint, scope, policy, expiry; payload change invalidates | ApprovalSubmitted, ApprovalApproved, ApprovalRejected, ApprovalExpired, ApprovalCancelled, ApprovalInvalidated; decision and approver evidence | target operation + payload fingerprint + approval request ID; Governance Recovery checks current payload and expiry before returning approval |
| AgentCapability | REQUESTED → ISSUED / IssueCapability; ISSUED → ACTIVE / ActivateCapability; ACTIVE → SUSPENDED, REVOKED or EXPIRED / ChangeCapabilityState; SUSPENDED → ACTIVE / ReinstateCapability only after reauthorization | Agent Governance issuer; exact action/resource/tenant scope, expiry, budget and risk policy; no self-issuance or scope widening | CapabilityIssued, CapabilityActivated, CapabilitySuspended, CapabilityRevoked, CapabilityExpired, CapabilityReinstated; issuer/delegation chain | capability ID + version + revocation epoch; Agent Gateway rechecks at queue claim and immediately before action |
| PartnerPayableAdjustment | PROPOSED → VALIDATED / ValidateAdjustment; VALIDATED → APPROVED or REJECTED / DecideAdjustment; APPROVED → POSTED / PostAdjustment | Partner Payables maker/checker; linked payable, signed amount, remaining/reserved/settled bounds, period and approved account rule | PayableAdjustmentValidated, PayableAdjustmentApproved, PayableAdjustmentRejected, PayableAdjustmentPosted; linked Journal and approval evidence | adjustment ID + target payable + payload fingerprint; Payables Recovery reads posting reference before retry |

For all rows above, a failed guard produces a durable rejection/denial audit record and no domain-state mutation. Event delivery may be at-least-once, but the consumer effect is once per event identity. If the recovery owner cannot establish whether an external effect occurred, it preserves UNKNOWN_OUTCOME and escalates to reconciliation rather than retrying or releasing a reservation.


## 30. H-04 — Corrected module and aggregate dependency matrix

### 30.1 Allowed dependency edges

| Consumer module / aggregate | Provider module / aggregate | Allowed contract | Prohibited shortcut |
|---|---|---|---|
| Order Management | Merchant Registry | Read/query merchant identity and status | Direct write to Merchant Registry storage |
| Attribution | Order Management | Versioned order facts/event | Mutate Order |
| Commission Calculation | Attribution | Query accepted AttributionDecision and evidence version | Recalculate or rewrite attribution history |
| Commission Calculation | Commission Rules | Read immutable approved rule version | Activate or edit rule |
| Commission Calculation | Partner Payables | ProposePartnerEntitlement command with pinned assessment | Direct payable or Ledger write |
| Billing | Merchant Receivables | IssueInvoice / IssueCreditNote commands | Direct Ledger write |
| Merchant Receivables | Ledger | Validated, typed receivable posting command | Arbitrary journal construction |
| Merchant Receivables | Reconciliation | Receipt and invoice evidence query / case creation | Mutate Partner Payable |
| Partner Payables | Ledger | Validated PartnerPayable recognition/adjustment posting command | Commission module direct posting |
| Partner Settlement | Approval | Payload-bound authorization query | Treat approval as execution success |
| Partner Settlement | Provider Execution | Per-instruction submission and observation contract | Direct provider credentials or database access |
| Provider Execution | Reconciliation | Immutable observation/evidence publication | Rewrite payable or journal |
| Reconciliation | Provider Execution | Evidence query and discrepancy report | Direct ProviderInstruction mutation |
| Reconciliation | Merchant Receivables / Partner Payables | Typed discrepancy and resolution commands | Cross-domain netting |
| Refund | Provider Execution | Per-refund instruction contract | Direct Ledger or provider table mutation |
| Refund | Ledger | Validated refund posting command after evidence | Post on request or timeout |
| Accounting Period | Ledger | Read balances, close controls and approved period commands | Edit posted Journal |
| Agent Gateway | Domain modules | Scoped public commands/queries with runtime authorization | Direct database, private API or financial authority |
| Governance / Approval | Sensitive modules | Payload-bound authorization decision | Execute the approved action |
| Audit | All sensitive modules | Append-only audit event contract | Domain state ownership |

### 30.2 Mandatory posting path

The only permitted commission-to-ledger path is:

AttributionDecision → CommissionAssessment → PartnerPayable proposal → PartnerPayable validation/recognition → Ledger posting command

The Commission Calculation module MUST NOT call Ledger directly. It cannot select arbitrary debit/credit accounts or create a Journal. The Partner Payables domain requests a typed posting using an approved Posting Rule version; the Ledger validates account eligibility, scope, currency, balance and idempotency before accepting it.

Merchant billing follows a separate path:

MerchantInvoice / MerchantReceipt / MerchantCreditNote → MerchantReceivables validation → typed Ledger posting command

There is no edge between Merchant Receivables and Partner Payables that permits direct balance mutation or implicit netting.

### 30.3 Dependency governance

Every dependency edge must be registered with contract owner, provider owner, schema version, data classification, tenant propagation, idempotency semantics, timeout/retry policy, audit propagation and compatibility policy. Circular synchronous dependencies are forbidden. Eventual consistency must be explicit and reconciled.

## 31. H-05 — Posting Rule contract and accounting decision boundary

### 31.1 Posting Rule schema

A Posting Rule is a versioned immutable mapping, not a prose label. Each approved rule MUST define:
- posting_rule_id, version, status and effective interval;
- one business event type and one source aggregate/transition;
- one exact debit account selector and one exact credit account selector for a single-currency entry, or a separately approved multi-line template;
- deterministic account-selection predicates with no ambiguous alternatives;
- legal entity, accounting book and tenant-scope rules;
- currency and precision policy;
- amount source and calculation snapshot;
- tax treatment reference or explicit NOT_APPLICABLE decision;
- required evidence, approval and authorization class;
- reversal/adjustment rule;
- idempotency scope and duplicate behavior;
- reconciliation reference and audit event;
- owner and qualified accounting approval reference.

A posting command is rejected if zero or multiple account selectors match, if an account is inactive/out of scope, if currency or book differs, or if required accounting approval is absent.

### 31.2 Semantic event catalogue — not final accounting advice

The following are event families that require individually approved Posting Rules. They are not final debit/credit account assignments and do not assert revenue recognition, principal/agent status, tax treatment or legal ownership:

| Event family | Required source evidence | Posting-rule decision still required |
|---|---|---|
| Merchant invoice/receivable recognition | Issued invoice and approved commercial basis | Whether and when receivable/revenue/tax is recognized |
| Merchant receipt allocation | Authenticated receipt and invoice allocation | Cash, bank, provider-clearing and receivable treatment |
| Merchant credit note | Approved immutable CreditNote | Revenue/receivable/tax adjustment treatment |
| Partner payable recognition | Approved Partner entitlement and payable recognition | Expense/allocation and liability classification |
| Partner payable adjustment | Approved adjustment and period treatment | Account selection and prior-period handling |
| Partner settlement confirmation | Provider-specific final evidence and allocation | Liability extinguishment and cash/clearing treatment |
| Refund recognition | Approved refund and original transaction link | Contra-revenue/refund liability treatment |
| Refund settlement | Confirmed refund evidence | Liability/cash/clearing treatment |
| Provider fee | Authenticated statement and fee allocation | Fee expense and clearing treatment |
| Chargeback | Authenticated chargeback evidence | Receivable, loss, reserve or suspense classification |
| Settlement discrepancy | Reconciliation case and approved disposition | Suspense/adjustment treatment |
| FX conversion | Approved FX policy and rate evidence | Realized/unrealized FX treatment |

No rule may use alternatives such as Account A / Account B without mutually exclusive, testable selection predicates. The approved rule resolves to exactly one account set for each valid input.

### 31.3 Account registry and ownership

Every account is bound to an accounting book and legal entity, with explicit permitted tenant scope. Shared Partner identity does not imply a shared Partner Payable account or cross-merchant visibility. Platform-level accounts require an explicit platform scope and owner. Account codes are immutable identifiers; retired codes remain historically resolvable.

### 31.4 Founder and professional decisions

Actual Chart of Accounts, revenue recognition, principal/agent analysis, tax, chargeback, FX, prior-period adjustment and jurisdiction-specific accounting remain OPEN. They require Founder selection informed by qualified accounting/tax/legal advisers. Until a Posting Rule is approved, the affected event may be modeled and reconciled but MUST NOT be posted to a production Ledger.

## 32. H-06 and H-08 — Recovery Matrix and Provider Adapter Contract

### 32.1 Recovery ownership matrix

| Crash / ambiguity point | Persisted state expected | Recovery owner | Safe action | Retry rule | Escalation evidence |
|---|---|---|---|---|---|
| Before local transaction begins | No domain mutation | Command handler | Retry original command with same identity | Safe after validation | Command/audit identity |
| During local transaction before commit | Atomic rollback or confirmed commit | Domain module | Read by command/idempotency ID before retry | Never assume rollback without read-back | DB transaction outcome |
| After commit before outbox publish | Domain state + outbox row committed | Outbox dispatcher | Lease and publish persisted event | At-least-once; consumer deduplicates | Outbox row, attempts, lease |
| After publish before consumer ack | Outbox and broker may both contain event | Consumer owner | Inbox dedupe then process once | Duplicate delivery safe | Event ID and Inbox record |
| After Provider submit before response | Instruction SUBMITTED or UNKNOWN_OUTCOME | Provider Operations | Query provider status if contract supports; otherwise reconcile | No blind retry | Request fingerprint, provider reference |
| Callback received before processing | Durable raw Inbox record | Provider Operations | Authenticate, validate, process idempotently | Duplicate callback no duplicate effect | Raw callback hash, event ID |
| Callback/response conflict | Both observations retained | Reconciliation | Mark conflict; gather provider evidence | No state overwrite by arrival order | Both observation IDs |
| Provider confirms before local settlement commit | Provider evidence persisted; local effect incomplete | Settlement Recovery | Re-read instruction and apply one idempotent confirmation command | Same operation identity only | Finality evidence and Journal link |
| Refund reservation exists but submit status unknown | Reservation remains active | Refund Operations | Keep reservation; status lookup/reconciliation | Do not release or resubmit blindly | Reservation and instruction refs |
| Period close interrupted | CLOSING or CLOSE_BLOCKED with checklist snapshot | Accounting Operations | Re-run idempotent close checks | No duplicate close Journal | Period snapshot and blocker list |

### 32.2 Operational recovery contract

Each recovery job MUST define:
- stable job and aggregate identity;
- owner module and accountable operational role;
- claim/lease protocol with lease expiry and fencing/version token;
- maximum attempts, exponential backoff with jitter and retryable error classes;
- non-retryable business errors;
- poison-message quarantine / dead-letter policy;
- replay authorization and dry-run capability;
- deadline/SLA and escalation owner;
- evidence retained for every attempt;
- safe behavior when ownership lease expires during work;
- idempotency key preserved across every retry.

A dead-letter queue is not a resolution state. A message in quarantine remains owned, visible and auditable until replayed or formally dispositioned.

### 32.3 RPO/RTO and backup/restore

RPO/RTO values are operational Founder decisions and remain OPEN until selected from business impact analysis. Before production approval, the selected values must be measurable and tested. Backup/restore validation must include Ledger integrity verification, aggregate counts, idempotency records, Inbox/Outbox consistency and reconciliation of externally confirmed instructions. A successful database restore alone does not prove financial consistency.

### 32.4 Provider Adapter Contract

Each provider adapter MUST implement a versioned capability declaration and contract before that provider can be enabled. Provider selection is deliberately not part of this architecture freeze; the following capability matrix is mandatory for every later provider onboarding:
- provider identity and environment;
- authentication method, signature algorithm and key/secret rotation process;
- canonical request/response schema and fingerprint version;
- provider idempotency-key support, scope and retention;
- status lookup semantics and finality;
- callback signature validation, timestamp tolerance, replay prevention and event identity;
- callback delivery semantics and duplicate handling;
- cancellation semantics and proof of non-execution;
- partial settlement and multiple settlement allocation;
- currency/precision and fee semantics;
- rate limits, retryable and non-retryable errors;
- evidence hierarchy and settlement statement format;
- UNKNOWN_OUTCOME resolution procedure;
- incident escalation and audit requirements.

The adapter MUST declare each capability as `SUPPORTED`, `UNSUPPORTED` or `NOT_VERIFIED`, with evidence and contract version. `NOT_VERIFIED` is treated as `UNSUPPORTED` for safety decisions. If reliable provider idempotency is unsupported, an ambiguous submission may be retried only after authoritative lookup proves non-execution. If both reliable idempotency and authoritative lookup are unsupported, automatic resend after ambiguity is prohibited and the instruction remains `UNKNOWN_OUTCOME` for manual evidence-based reconciliation. If cancellation cannot prove non-execution, the instruction MUST NOT be marked `CANCELLED`. If finality evidence is unavailable or conflicting, no settlement confirmation or payable extinguishment is permitted. Secrets MUST be stored outside source control, least-privilege, access-audited and rotated under a controlled process. This document does not authorize obtaining or connecting credentials.

### 32.5 Observation and outcome rules

UNKNOWN_OUTCOME remains until one of:
- provider-specific authoritative evidence confirms success;
- provider-specific authoritative evidence confirms failure/non-execution;
- a formally approved reconciliation disposition records an unresolved financial exposure without falsely claiming success or failure.

A callback signature proves message authenticity only to the extent of the selected provider protocol; it does not by itself prove settlement finality. Conflicting observations are immutable and move the instruction to RECONCILIATION_REQUIRED. A later observation may resolve the conflict only under a documented provider-specific evidence rule. Arrival order is never sufficient.

## 33. H-07 — Deterministic, versioned Idempotency Contract
### 33.1 Canonicalization and fingerprint

Canonicalization version CANON-1 MUST define:
- UTF-8 encoding and Unicode NFC normalization;
- deterministic object key ordering;
- distinction between missing, null and explicit default values;
- decimal values represented as canonical decimal strings with no exponent notation;
- currency codes normalized to approved uppercase ISO representation;
- timestamps normalized to UTC RFC 3339 with fixed precision;
- array order preserved unless the command schema explicitly declares a set and defines sorting;
- rejection of NaN, Infinity and binary floating-point financial inputs;
- explicit schema version and operation type in the canonical envelope.

Fingerprint algorithm: SHA-256 over the canonical UTF-8 envelope. The algorithm identifier and canonicalization version are stored with every record. A future algorithm change creates a new version; historical fingerprints are never silently recomputed. This is an integrity fingerprint, not a secret or authentication mechanism.

### 33.2 Key scope

The idempotency identity is unique over:

tenant_scope + legal_entity_scope + module + operation_type + client_or_provider_key

For platform-scoped operations, an explicit platform scope replaces tenant scope. Scope is server-derived and cannot be selected by an untrusted client. Provider event IDs use provider identity + provider account/environment + event ID. Consumer deduplication uses consumer identity + event ID. These namespaces are distinct and cannot collide by sharing one unqualified key.

### 33.3 State behavior

| Existing record | Incoming request | Required result |
|---|---|---|
| No record | Valid request | Atomically reserve IN_PROGRESS before side effect |
| IN_PROGRESS, same fingerprint | Concurrent duplicate | Return stable in-progress reference or retry-after; never execute second path |
| COMPLETED, same fingerprint | Duplicate | Return original result reference |
| FAILED_RETRYABLE, same fingerprint | Retry | Retry only if no external ambiguity and policy permits, using same operation identity |
| UNKNOWN_OUTCOME | Same request | Return unresolved reference; no dispatch retry |
| Any state, different fingerprint | Same key | Reject with idempotency conflict and audit |
| EXPIRED but financial horizon remains open | Any duplicate | Tombstone blocks reuse |
| Tombstone retained | Same key | Reject reuse; point to historical identity where authorized |

### 33.4 Retention and tombstone

Retention duration is not a universal arbitrary constant. It MUST be at least the maximum of contractual retry horizon, provider callback horizon, dispute/chargeback horizon, reconciliation horizon, statutory retention and approved operational recovery horizon. Exact values are Founder/legal/accounting decisions and remain OPEN. Financial operation tombstones must outlive the period in which duplicate effects could still occur. Expiry cannot make a previously used financial key reusable.

### 33.5 Crash and concurrency proof obligations

Implementation evidence must cover simultaneous same-key/same-payload requests, same-key/different-payload requests, process crash before and after commit, provider timeout, callback replay, consumer redelivery, key expiry and migration between canonicalization versions. A unique database constraint or equivalent atomic reservation is mandatory; in-memory locking is insufficient.

## 34. H-09 — Exact ownership and scope model for shared Partners

### 34.1 Separate identity from obligation

A Partner may have one platform-level identity and contractual profile, but each obligation is scoped to exactly one owning legal entity, accounting book and tenant or explicitly approved platform scope. A shared Partner identity is not a shared financial balance.

Required records:
- PartnerIdentity: platform identity/profile, no balance;
- PartnerMerchantRelationship: explicit Merchant/tenant relationship and effective dates;
- PartnerPayable: one obligation with one authoritative legal entity, accounting book and scope;
- PartnerSettlementAllocation: links a settlement instruction to one or more explicitly authorized obligations, preserving each obligation's identity;
- PlatformObligation: only if a separately approved platform-owned obligation is required; never used as a generic shared bucket.

### 34.2 Scope enforcement

Every query, command, event, cache key, report, export, job, audit record and provider instruction must carry the server-resolved scope. Shared Partner access is mediated by explicit relationship authorization and field-level data minimization. A Partner view may aggregate only obligations the Partner is entitled to see; one Merchant cannot view another Merchant's order, invoice, receivable, payable calculation or supporting evidence.

### 34.3 Settlement allocation

A grouped external settlement may settle multiple obligations only where the contract and policy allow it. The batch is a transport grouping, not an aggregate balance. Each allocation records target payable, amount, currency, scope, legal entity, accounting book, provider reference and evidence. Allocation across legal entities or tenants is blocked unless an explicit approved settlement model and accounting treatment exists. No automatic cross-merchant allocation is permitted.

## 35. H-10 — Reconciliation matching and discrepancy contract

### 35.1 Matching pipeline

INGESTED → NORMALIZED → CANDIDATE_MATCHED → MATCH_CONFIRMED / PARTIALLY_MATCHED / UNMATCHED → DISCREPANCY_REVIEW → RESOLVED / ADJUSTMENT_REQUIRED → ADJUSTED → CLOSED

A case may contain multiple statement lines and multiple instructions. Each statement line and instruction has a stable identity and may be allocated only up to its remaining unmatched amount. One-to-many and many-to-one matching are permitted only through explicit allocation records with unique source identities and exact currency/amount controls.

### 35.2 Matching hierarchy

Matching is deterministic and versioned. A rule must use, where available:
1. provider account/environment and legal entity;
2. provider transaction or instruction reference;
3. immutable internal instruction ID or correlation reference;
4. currency;
5. amount and permitted fee/withholding components;
6. settlement date/window under provider-specific policy;
7. beneficiary/reference metadata where lawful and reliable.

Amount-only matching is prohibited. Candidate matches require confidence/explanation and cannot be auto-confirmed when identifiers conflict or multiple candidates remain.

### 35.3 Allocation invariants

- Sum of allocations for a statement line cannot exceed its gross/eligible amount under the provider's documented fee model.
- Sum allocated to an instruction cannot exceed its remaining unsettled amount.
- Currency mismatch blocks matching unless an approved FX conversion record links source amount, target amount, rate, source and policy.
- Fees, taxes, reserves and deductions are separate typed components, not silently netted from principal.
- Duplicate statement lines are detected by provider identity, statement ID, line ID or a canonical fingerprint.
- Rounding residuals follow an approved deterministic policy and are visible.
- Reconciliation does not itself create a Ledger posting; it proposes a typed adjustment for approval.

### 35.4 Discrepancy taxonomy and closure

Discrepancy types include missing instruction, missing statement line, amount mismatch, currency mismatch, fee mismatch, duplicate line, late settlement, partial settlement, conflicting finality, unknown beneficiary/reference and Ledger mismatch. Every discrepancy has owner, severity, SLA, evidence, status and next action.

A case may close only when every item is fully matched or transferred to a separately approved adjustment/dispute/write-off workflow, all allocations balance, required Journals exist, approvals and evidence are linked, and no unresolved item is unowned. Closed cases are immutable; reopening creates a linked new case or correction record.

## 36. H-11 — Agent runtime authorization, revocation and budget reservation

### 36.1 Runtime capability check

Authorization is checked at the moment of each tool/action execution, not only when a job is queued or a plan is created. The check validates:
- capability is ACTIVE and not expired/revoked/suspended;
- issuer and delegation chain are valid;
- tenant, legal entity, resource and action match exactly;
- current policy version permits the action;
- approval exists and binds to the exact payload fingerprint;
- budget reservation is valid and sufficient;
- target aggregate version/preconditions remain valid;
- actor and service identity are authenticated.

Failure of any check denies execution and creates an audit decision. Cached authorization cannot extend capability validity beyond its expiry or revocation propagation contract.

### 36.2 Revocation semantics

Revocation increments a capability version/revocation epoch and is checked by API gateway, worker claim, consumer execution and atomically at the dispatch-claim linearization point defined in Section 36.2.1. Once a dispatch claim commits first, a later revocation does not retroactively invalidate that bounded, single-use authorization; the worker must still verify the claim's deadline, unused state and payload binding immediately before the provider call. An expired claim cannot be sent; a replacement claim requires fresh authorization against the current revocation epoch. Queued jobs without a dispatch claim are cancelled when revocation commits. In-flight local work is stopped at the next safe boundary. If an external action has already been submitted, the system records the actual state and follows provider cancellation/reconciliation; revocation does not claim that an external effect was undone.

### 36.2.1 Revocation-versus-delivery race and execution-start linearization

A capability revocation and an operation's authorization to begin a protected delivery MUST serialize against the same authoritative capability version/revocation epoch, or an equivalent transactionally consistent authority record. Eventual cache invalidation alone is insufficient to decide the race.

The system MUST distinguish a worker/job claim from authorization to cross an external side-effect boundary:

- **Job claim:** atomically verifies the capability is active and records a unique execution claim bound to capability ID, capability version/revocation epoch, job ID, operation ID and payload fingerprint. This permits bounded local preparation only; it does not authorize external delivery.
- **Dispatch claim:** immediately before the system commits the durable dispatch command, atomically revalidates the capability, scope, approval, budget and payload fingerprint against the current revocation epoch, then records a unique, single-use dispatch authorization in the same transaction as the outbox command. This commit is the linearization point for authorization to dispatch; it is not proof that the provider received or completed the action.

Revocation MUST atomically increment the capability version/revocation epoch and record its audit event. Both revocation and dispatch claim MUST contend on the same authoritative version/lock or use an equivalent compare-and-swap/serializable protocol. The committed order determines the outcome:

1. If revocation commits before the dispatch claim, the claim MUST fail, no dispatch outbox command may be created, and delivery MUST be denied.
2. If the dispatch claim commits before revocation, the operation is an authorized in-flight dispatch. A later revocation prevents new claims but cannot retroactively erase the committed authorization or guarantee reversal of an external effect. The worker/provider path MUST record the actual outcome and use the provider's cancellation or reconciliation protocol where available.
3. If only a job claim exists when revocation commits, the job MUST be stopped before dispatch; a subsequent dispatch claim MUST fail.
4. If the commit result is unknown, the system MUST query by the stable operation/claim ID and preserve `UNKNOWN_OUTCOME`; it MUST NOT create a second dispatch claim or blindly resend.

The outbox record and dispatch authorization are committed atomically with the capability-version check. Outbox delivery is at-least-once; the consumer MUST deduplicate by stable dispatch ID. The provider call itself is not part of the database transaction and no distributed ACID guarantee is claimed. The dispatch authorization MUST include a policy-defined `dispatch_not_after` deadline and a single-use state. Immediately before the provider call, the worker MUST verify the deadline and payload binding, then atomically transition the claim from `READY` to `CONSUMED` using compare-and-swap or an equivalent conditional write. Only the worker that commits this transition may issue the provider call; concurrent workers MUST NOT both pass a read-only unused check. A later capability revocation does not retroactively invalidate a dispatch authorization that committed first, but an expired or already-consumed claim MUST NOT be sent. If the worker crashes after consuming the claim and before a conclusive provider result is persisted, the operation is `UNKNOWN_OUTCOME`; recovery follows the provider idempotency/status-lookup rules above and MUST NOT assume that no request was sent.

At-least-once outbox delivery and internal deduplication do NOT guarantee exactly-once external submission. The adapter MUST use the same stable provider idempotency key for every retry when the provider supports reliable idempotency. If it does not, the adapter MUST perform an authoritative status lookup before any retry after an ambiguous response. If neither reliable provider idempotency nor authoritative status lookup is available, a second provider call after an ambiguous attempt is prohibited; the operation remains `UNKNOWN_OUTCOME` and MUST be escalated for evidence-based reconciliation. No exactly-once provider effect is claimed.

A dispatch claim is payload-bound and single-use. Any change to action, resource, tenant, legal entity, beneficiary, amount, currency, target aggregate version or payload fingerprint requires a new authorization/approval and a new claim. A revoked capability cannot be reinstated for an already-created claim without a separately authorized, newly evaluated operation.

### 36.2.2 Required race and recovery tests

- Revocation commits first: dispatch claim is rejected and no outbox dispatch exists.
- Dispatch claim commits first: exactly one authorized dispatch intent exists; subsequent revocation is audited and no duplicate intent is created.
- Revocation races with job claim: one serialization order is recorded; if revocation wins, local execution is denied.
- Revocation occurs after job claim but before dispatch claim: dispatch is denied.
- Two workers race to create one dispatch claim: exactly one claim succeeds.
- Two workers race to consume one READY dispatch claim: exactly one atomic READY → CONSUMED transition succeeds and only that worker may call the provider.
- Worker crashes after consuming the claim but before persisting a conclusive provider result: state is UNKNOWN_OUTCOME; no blind resend is allowed.
- Dispatch commit response is lost: lookup returns the original claim/outbox state; no second claim is created.
- Duplicate outbox delivery: only one internal dispatch authorization is consumed. External duplicate prevention relies on provider idempotency; without it, an ambiguous prior attempt MUST NOT be resent unless authoritative lookup proves non-execution.
- Capability version or payload fingerprint changes before dispatch claim: stale claim is rejected.
- Dispatch claim expires before provider call: no provider call occurs; any replacement claim requires fresh authorization against the current revocation epoch.
- Provider outcome is unknown: state remains `UNKNOWN_OUTCOME` until authoritative reconciliation.
- Provider has neither reliable idempotency nor authoritative status lookup: no automatic resend is permitted after an ambiguous response.

### 36.3 Budget reservation

Budget is reserved atomically before work begins. BudgetReservation records budget owner, tenant scope, capability ID/version, currency or unit, limit, reserved amount, consumed amount, remaining amount, expiry and idempotency identity. Concurrent jobs cannot reserve beyond the available budget. Consumption is recorded from measured usage or approved fixed cost; unused amount is released idempotently only after work is confirmed stopped or completed. Unknown external cost remains reserved pending reconciliation.

### 36.4 Risk-class boundary

- LOW: read-only access to explicitly approved non-sensitive status/data.
- MODERATE: prepare drafts, calculations or recommendations; no external side effect.
- HIGH: sensitive configuration or material change; explicit human approval bound to payload.
- CRITICAL: financial execution, privileged access, irreversible or external financial effect; Founder/authorized human approval, separation of duties and explicit operation-level authorization.

The specific action catalogue for LOW/MODERATE remains to be enumerated before Agent activation. No class label alone grants permission. Agents remain disabled for financial execution under this revision.

## 37. H-12 — Threat model and security control register

| Asset / boundary | Threat scenario | Preventive control | Detective control | Recovery / acceptance evidence |
|---|---|---|---|---|
| Posted Ledger | Privileged user or compromised runtime mutates/deletes history | DB constraints/triggers, least privilege, immutable journal API | Integrity verification, privileged-access audit | Isolated mutation attempts rejected; restore and reconcile |
| Provider secrets | Secret disclosure or misuse | Secret manager, scoped identity, rotation, no source-control secrets | Access logs, anomaly alerts, secret scanning | Revoke/rotate; demonstrate old credential invalidation |
| Provider callbacks | Forged or replayed callback | Signature verification, timestamp window, nonce/event dedupe | Invalid-signature and replay metrics/audit | Reject replay without financial effect |
| Agent capability | Stolen, expired or overbroad capability used | Runtime check, narrow scope, expiry, revocation epoch | Denial logs and capability-use audit | Revoked capability rejected at worker and tool boundary |
| Tenant boundary | Tenant confusion or identifier substitution | Server-derived context, DB row-level scope, tenant-aware cache keys | Cross-tenant negative tests and access audit | No unauthorized read/write across tenants |
| Inbox/Outbox | Message tampering, deletion or duplicate processing | Durable records, access control, event identity, checksums | Gap detection, duplicate metrics, reconciliation | Replay from durable evidence without duplicate effect |
| Break-glass access | Emergency role used beyond purpose | Time-bound approval, least privilege, dual control | Immutable privileged-access audit and independent review | Revoke role; review every action and restore integrity |
| Posting Rules | Unauthorized rule/account mapping change | Immutable versions, approval, separation of duties | Rule diff and activation audit | Roll back by new version; historical postings unchanged |
| Approval | Approval forged or payload changed after approval | Signed/payload-bound approval, approver separation, expiry | Fingerprint mismatch and approval audit | Invalidate approval and block execution |
| Reconciliation import | Malicious or malformed statement data | Schema validation, source authentication, sandboxed parser, size limits | Import anomaly and duplicate detection | Quarantine source; reprocess from verified original |
| Audit evidence | Audit event suppression or tampering | Append-only storage, transactional outbox, restricted role | Sequence/gap/integrity checks | Reconstruct from source events where possible; mark evidence gap |
| Backup/restore | Restore causes replay, loss or inconsistent financial state | Protected backups, versioned restore runbook, identity preservation | Restore drills, Ledger and Inbox/Outbox checks | Reconcile external instructions before resuming operations |

Threat modeling is a design deliverable. Controls are requirements, not claims that security testing has passed. A production security assessment and negative tests require separate authorization.

## 38. Founder Decision Register — R0.3.1 additions

The following decisions extend, and do not silently replace, FD-01 through FD-16:

| ID | Decision | Required options / evidence | Blocks |
|---|---|---|---|
| FD-17 | Merchant Receivables and Billing legal model | Contractual creditor, invoice issuer, invoice/credit-note obligations, collection and write-off policy; qualified legal/accounting review | Gate A, B, D |
| FD-18 | Partner Payables and settlement model | Payable recognition basis, beneficiary model, settlement ownership, grouping constraints | Gate A, B, C |
| FD-19 | Cross-domain netting | Default prohibited; any exception requires jurisdiction/contract review and explicit approval | Gate A, B, D |
| FD-20 | Posting Rule approval | Chart of Accounts, legal entity/book, tax and revenue recognition mapping; qualified accounting/tax review | Gate B |
| FD-21 | Shared Partner data model | Platform identity versus tenant-scoped relationship and obligation ownership | Gate A, D |
| FD-22 | Reconciliation matching policy | Provider-specific identifiers, fees, partial settlement, FX and discrepancy SLAs | Gate C, E |
| FD-23 | Recovery objectives | RPO/RTO, retry/retention horizon, incident escalation and restore acceptance | Gate E |
| FD-24 | Agent action catalogue | Exact LOW/MODERATE/HIGH/CRITICAL operations, budget units, revocation SLA | Gate D |

A decision may remain OPEN while non-dependent documentation proceeds. Any decision affecting ownership, legal entity, security boundary, account mapping or financial correctness blocks its dependent Gate and any corresponding implementation.

## 39. Updated acceptance gates and finding traceability

### 39.1 Gate requirements

| Gate | R0.3.1 required evidence | Current document status |
|---|---|---|
| A — Architecture completeness | Independent Merchant/Partner subdomains, aggregate owners, complete transition register, unambiguous dependency graph | DOCUMENTED CANDIDATE — review required |
| B — Ledger integrity | Approved account registry and event-specific Posting Rules, storage controls and verification evidence | BLOCKED — accounting decisions and implementation evidence open |
| C — External execution safety | Provider-specific Adapter Contract, finality/retry/callback evidence and per-instruction reconciliation | DOCUMENTED CANDIDATE — no provider selected or connected |
| D — Security and isolation | Exact shared-Partner scope, runtime capability/revocation contract, threat model and negative tests | DOCUMENTED CANDIDATE — tests not run |
| E — Recovery readiness | Owned Recovery Matrix, lease/retry/DLQ policy, RPO/RTO decision and restore evidence | BLOCKED — operational values and tests open |
| F — Independent verification | Third-party review of exact R0.4 commit/blob | NOT A PREREQUISITE FOR FOUNDER ARCHITECTURE ACCEPTANCE; may be commissioned separately if new evidence warrants it |

### 39.2 Haniyeh finding traceability

| Finding | R0.3.1 corrective sections | Required acceptance evidence | Status before re-review |
|---|---|---|---|
| H-01 | 27, 34 | Independent aggregates, lifecycles, gross reporting and no implicit netting | DOCUMENTED — REVIEW REQUIRED |
| H-02 | 28 | Amount equations, monotonic settlement, dispute/adjustment preservation and transition tests | DOCUMENTED — REVIEW REQUIRED |
| H-03 | 29 | State/command/guard/owner register plus implementation transition tests | DOCUMENTED — REVIEW REQUIRED |
| H-04 | 30 | Complete dependency edges and single-owner posting path | DOCUMENTED — REVIEW REQUIRED |
| H-05 | 31 | Approved account registry and deterministic event-specific Posting Rules | BLOCKED — ACCOUNTING APPROVAL OPEN |
| H-06 | 32 | Recovery owner, persisted state, lease, retry, escalation and restore evidence | DOCUMENTED — REVIEW REQUIRED; RPO/RTO OPEN |
| H-07 | 33 | Versioned canonicalization, scope, tombstone and concurrency/crash tests | DOCUMENTED — REVIEW REQUIRED |
| H-08 | 32 | Provider-specific adapter contract and protocol conformance evidence | DOCUMENTED — PROVIDER-SPECIFIC CONTRACT NOT YET INSTANTIATED |
| H-09 | 34 | Shared Partner relationship/obligation scope and cross-tenant negative tests | DOCUMENTED — REVIEW REQUIRED |
| H-10 | 35 | Deterministic matching, allocations, discrepancy ownership and closure evidence | DOCUMENTED — REVIEW REQUIRED |
| H-11 | 36 | Runtime authorization, revocation and budget reservation tests | DOCUMENTED — AGENT EXECUTION DISABLED |
| H-12 | 37 | Threat model, control ownership and security test evidence | DOCUMENTED — TESTS NOT RUN |

### 39.3 Closure rule

The R0.4 technical baseline closes the architecture-level design questions addressed by H-01 through H-12 to the extent stated in the decision register below. The Founder approved this technical architecture on 2026-11-30. This approval does not claim implementation evidence, external certification, accounting approval or production readiness. The prior Haniyeh review requirement for R0.3.1 remains historical provenance only; it does not create a perpetual review loop. The authoring assistant performed an adversarial technical pass, but cannot represent that pass as a third-party audit. Reopen this baseline only for a critical invariant defect, a material new requirement, contradictory implementation evidence or an explicit Founder-directed scope change.

## 40. R0.4 decision register and explicit non-authorization

| Decision | R0.4 disposition | What remains gated |
|---|---|---|
| Database platform | PostgreSQL, supported major version at implementation start | Deployment/version pinning and operational tests |
| Transaction isolation | READ COMMITTED plus explicit aggregate row locks, deterministic lock ordering and version checks | Executable concurrency and failure-injection tests |
| Financial atomicity | One PostgreSQL transaction for aggregate, required Journal, idempotency, audit and outbox | Implementation and database integrity evidence |
| Retry and unknown outcome | Bounded whole-transaction retry only for transient transaction failures; no blind retry after ambiguous commit or provider submission | Runtime recovery tests |
| Provider protocol | Mandatory versioned capability matrix per provider; unsupported or unverified capability fails closed | Provider-specific adapter contract and conformance tests before onboarding |
| External finality | Provider-specific authoritative evidence; no success inferred from timeout, callback arrival order or request acceptance | Provider selected, evidence hierarchy and reconciliation rules |
| Accounting and tax | Explicitly OPEN; approved Posting Rules required for affected production postings | Founder plus qualified accounting/tax/legal decisions |
| Commercial parameters | Explicit versioned policy inputs; no invented rates, attribution windows, payout timing or fee values | Founder/business approval |
| Agent financial execution | Disabled | Separate Tool Gateway, authorization and Founder gates |
| Implementation and tests | NOT AUTHORIZED / NOT PERFORMED | Separate Founder authorization |
| Provider credentials / connection | NOT AUTHORIZED / NOT PERFORMED | Provider-specific approval |
| Merge / release / deploy | NOT AUTHORIZED / NOT PERFORMED | Separate Founder authorization |
| R0.4 technical architecture | FOUNDER-APPROVED 2026-11-30 | Approval is limited to architecture; no implementation authority implied |
| main | UNTOUCHED | No changes authorized |

### 40.1 Stop-the-audit rule

The R0.4 design baseline and its companion ARCH-001 v0.3 were accepted by the Founder on 2026-11-30 and are closed at the architecture level. Routine wording preferences, non-blocking implementation details and commercial parameter choices MUST NOT trigger another architecture revision. They are tracked in implementation tasks or the Founder Decision Register.

A new architecture audit is justified only by one of these triggers:
1. a demonstrated violation of a critical financial, security, tenant-isolation or data-integrity invariant;
2. a material new product, legal or regulatory requirement that changes an architectural boundary;
3. implementation evidence contradicting this baseline;
4. an explicit Founder request to reopen a named decision.

All other findings are recorded as non-blocking follow-up work with an owner and target gate. No issue may be silently discarded, but not every issue blocks the whole project.

## 41. Final architectural position — R0.4

R0.4 freezes the technical design choices for database platform, transaction isolation and concurrency control, financial atomicity, idempotency/recovery behavior, and provider capability gating. It preserves the quantitative PartnerPayable invariants, immutable ledger model, transition envelope, revocation-versus-dispatch ordering, and unknown-outcome safety rules established in R0.3.2.

R0.4 does not claim implementation, runtime tests, security certification, provider conformance, accounting approval or production readiness. Accounting, tax, legal, commercial and jurisdiction-specific values remain explicit Founder/adviser decisions. Their absence blocks the affected financial policy or production gate, not continued development of unrelated Core capabilities.

Final status:
R0.4 — FROZEN TECHNICAL ARCHITECTURE BASELINE
TECHNICAL ADVERSARIAL REVIEW — COMPLETED BY AUTHORING ASSISTANT; NOT THIRD-PARTY CERTIFICATION
FOUNDER APPROVAL — APPROVED 2026-11-30 (TECHNICAL ARCHITECTURE ONLY)
IMPLEMENTATION / TESTS — NOT AUTHORIZED / NOT PERFORMED
FINANCIAL EXECUTION — NOT AUTHORIZED
PROVIDER CONNECTION — NOT AUTHORIZED
AGENT ACTIVATION — NOT AUTHORIZED
MERGE / RELEASE / DEPLOY — NOT AUTHORIZED
MAIN — UNTOUCHED

## 42. R0.4 change log and internal verification

R0.4 carries forward the R0.3.2 settlement and delivery safety contracts and closes the remaining architecture-level technical choices:
- PostgreSQL is selected as the database baseline.
- READ COMMITTED with explicit aggregate row locks, deterministic lock ordering, unique constraints and version checks is the default concurrency contract.
- Aggregate, Journal, idempotency, audit and outbox records required by a financial command share one transaction.
- Bounded transaction retry, idempotency conflict handling and UNKNOWN_OUTCOME recovery are specified.
- Every provider must declare a versioned capability matrix; unsupported or unverified safety capabilities fail closed.
- Provider-specific contracts remain an onboarding gate, not an unresolved architecture design question.
- The current ARCH-001 companion is v0.3 with blob SHA 7f6e388cba499ea75a592813559b697c96fc998b; the historical v0.2 blob SHA is retained only as provenance.

The stop-the-audit rule prevents routine re-review from delaying unrelated INFINYX development. This is a documentation-level decision baseline; no implementation or runtime test is claimed.

End of R0.4 document.
