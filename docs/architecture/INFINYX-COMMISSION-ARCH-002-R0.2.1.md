# INFINYX Commission Platform — Corrected Architecture Supplement

- Document ID: `INFINYX-COMMISSION-ARCH-002`
- Revision: `R0.2.1`
- Status: `PROPOSED — READY FOR INDEPENDENT TECHNICAL REVIEW`
- Supersedes: No prior approved architecture. This supplement must be read with `INFINYX-COMMISSION-ARCH-001.md` v0.2.
- Repository: `hamidyaghobi70-beep/infinyx`
- Change class: Documentation / architecture only.
- Provenance: Reconstructed as a corrective supplement from the repository's ARCH-001 v0.2 and the commission-architecture findings available in the project discussion. The separately named ARCH-002 R0.2 source artifact was not located in the inspected repository paths/history. This revision does not claim byte-for-byte recovery of that source.
- Implementation status: NOT IMPLEMENTED.
- Test execution: NOT PERFORMED.
- Independent review: PENDING.
- Founder final architecture approval: PENDING.
- Code implementation, provider connection, financial execution, ledger posting, merge, release and deployment: NOT AUTHORIZED.

## 1. Purpose and precedence

This supplement closes architectural ambiguities that could otherwise permit inconsistent financial state, duplicate external effects, tenant-boundary failures, or misleading audit evidence.

It supplements, and does not silently replace, ARCH-001 v0.2. Where this document defines a stricter financial-safety invariant, the stricter invariant governs the proposed design. Any conflict not explicitly resolved here remains an open review item.

The platform remains a separately bounded modular-monolith capability. It must not access INFINYX Core internals or Core persistence. Any future Core interaction requires a separately approved, versioned adapter contract.

This is a design proposal. Textual definition of an invariant is not evidence that code, database constraints, tests, or operational controls implement it.

## 2. Non-negotiable financial invariants

1. A posted journal entry is immutable. Its status and lines are never rewritten to represent a reversal.
2. A correction is a new, separately identified journal entry linked to the original entry and the causal correction.
3. A recognized payable or other financial obligation cannot be erased by changing an order or payout status.
4. A cancellation is valid only before the relevant obligation or external effect has crossed its defined commitment boundary. After that boundary, use a linked adjustment, reversal, credit note, or reconciliation workflow.
5. An external operation with an unknown outcome must remain unknown until evidence resolves it. A timeout is not proof of failure.
6. No retry may create a second financial posting or external instruction for the same logical operation.
7. No domain aggregate may claim financial finality before the authoritative ledger posting or reconciliation confirmation required by its contract.
8. Monetary values are represented and validated using explicit currency precision and deterministic rounding rules; binary floating-point arithmetic is prohibited for money.
9. Tenant, actor, role and authorization scope are derived from authenticated server-side identity, never trusted solely from client-supplied fields.
10. AI/agent components may propose, classify, or prepare work only within explicit policy. They cannot self-approve, post to the ledger, or initiate external payment under this proposal.
11. Audit evidence for a material financial transition must be durable and correlated with the transition; ordinary telemetry is not a substitute.
12. No production financial capability is enabled by this document.

## 3. Domain boundaries and authoritative ownership

| Domain | Authoritative responsibility | Explicitly outside its authority |
|---|---|---|
| Order Management | Commercial order lifecycle and item quantities | Ledger balances, payout execution |
| Attribution | Attribution evidence and versioned decision | Monetary calculation or posting |
| Commission Rules | Approved, immutable rule versions | Rewriting historical rule versions |
| Commission Calculation | Deterministic assessments and calculation snapshots | Payable settlement or ledger posting |
| Payables | Recognition, adjustment and lifecycle of amounts owed | External transfer execution |
| Financial Ledger | Posted journal entries and derived balance views | Commercial policy decisions |
| Invoice / Credit Note | Issued invoice and corrective credit-note lifecycle | Rewriting issued financial documents |
| Settlement | Settlement grouping, validation, approval and reconciliation | Treating submission as proof of payment |
| Provider Orchestration | Future external-operation request/response lifecycle | Declaring unknown outcomes successful or failed without evidence |
| Reconciliation | Matching internal obligations, ledger postings and external evidence | Mutating historical evidence |
| Governance / Audit | Approval records, policy versions and durable audit trail | Silently changing business facts |
| Fraud / Risk / Disputes | Holds, cases, evidence and reasoned decisions | Rewriting orders or posted journals |

Each aggregate has one authoritative owner. Cross-domain changes occur through explicit commands or versioned events. A module must not write directly to another module's tables.

A legal entity, tenant, merchant and accounting book are different concepts. Their identifiers must not be conflated. Every financial record is scoped to an explicit legal entity and accounting book; tenant/merchant scope is additionally recorded where relevant. The approved legal/accounting model remains a Founder decision supported by qualified advisers.

## 4. Posted journal immutability and correction model

### 4.1 Journal entry lifecycle

A journal entry may move through a controlled pre-posting lifecycle such as:

`DRAFT → VALIDATED → POSTED`

A rejected or abandoned draft may be marked `REJECTED` or `VOIDED` before posting, provided it has no posted lines and no external financial effect.

After `POSTED`, the entry is immutable:
- no editing or deletion of lines;
- no transition from `POSTED` to `REVERSED`;
- no reuse of its identifier or idempotency key;
- no mutation of its amount, currency, accounts, source or posting timestamp.

### 4.2 Reversal

A reversal is a new journal entry with its own unique ID, posting timestamp, source command and idempotency key. It references the original journal entry using `reverses_journal_entry_id` and records a reason, actor, approval evidence and causal event.

The reversal contains the exact balancing counter-entries required by the approved accounting policy. The original remains `POSTED` forever. The reversal itself is also immutable once posted.

A partial correction is not represented as a full reversal unless accounting policy requires it. It is a new adjustment journal with an explicit link to the original entry and the adjustment basis.

### 4.3 Required invariants

- Debits equal credits within the same accounting currency and accounting book for each posted journal.
- Every line references an active account eligible for the posting.
- Every posting has an authorized source, tenant/legal-entity/book scope, correlation ID and idempotency identity.
- The original and correcting entries remain independently queryable.
- Balance views are derived from journal lines and are rebuildable; they are not the source of truth.
- A correction never deletes the original audit trail.

## 5. Payable recognition, cancellation and adjustments

Payable state must distinguish a draft calculation from a recognized obligation.

Proposed lifecycle:

`DRAFT → ELIGIBLE → PENDING_APPROVAL → RECOGNIZED → PARTIALLY_SETTLED → SETTLED`

Exception and control states may include `ON_HOLD`, `DISPUTED`, `ADJUSTMENT_REQUIRED`, and `RECONCILIATION_REQUIRED`.

Rules:
- Before recognition, a draft payable may be cancelled or recalculated under policy, preserving an audit event and reason.
- After recognition, cancellation must not erase the obligation or its ledger effect.
- A recognized but unpaid obligation is corrected through an approved adjustment or reversal linked to the original recognition.
- A partially or fully settled payable cannot be reset to an unpaid state by overwriting fields.
- Any amount already settled requires a separately evidenced recovery, refund, offset or other legally/accountingly approved process; no automatic assumption of recoverability is permitted.
- The payable aggregate must not report `SETTLED` until the required ledger and settlement evidence is confirmed.

A change to the underlying order, commission assessment or attribution decision does not silently mutate an already recognized payable.

## 6. Provider execution and asynchronous outcome model

Provider execution is a separate future capability and remains disabled.

### 6.1 Per-instruction authority

A batch is an operational grouping, not the authoritative unit of external financial outcome. Each payment instruction has its own stable operation ID, provider idempotency key (when supported), request fingerprint, amount, currency, beneficiary reference, tenant/legal-entity/book scope, approval references and correlation ID.

The aggregate batch status is a projection of its individual instruction outcomes. A batch must support mixed outcomes, including confirmed, failed, pending and unknown items. One successful item does not imply all items succeeded.

### 6.2 Instruction states

Proposed states:

`PREPARED → VALIDATED → APPROVED → SUBMITTED`

After submission, the instruction may become:
- `CONFIRMED` — authoritative evidence confirms the intended effect;
- `FAILED_CONFIRMED` — authoritative evidence confirms no intended effect occurred;
- `UNKNOWN_OUTCOME` — response or evidence is insufficient;
- `RECONCILIATION_REQUIRED` — evidence conflicts or cannot be matched;
- `CANCELLED_PRE_SUBMISSION` — cancellation occurred before any external submission.

A timeout, lost connection, process crash or missing response maps to `UNKNOWN_OUTCOME`, not automatically to `FAILED_CONFIRMED`.

### 6.3 Callback-before-response and duplicate callbacks

The design must tolerate a provider callback arriving before the synchronous submission response. Both channels correlate to the same stable instruction ID and provider reference. State transitions must be monotonic under a defined precedence policy and must not let a late, stale response overwrite a stronger confirmed outcome.

Callbacks are treated as untrusted external input until authenticity, signature/integrity, provider identity, schema, replay window and correlation are verified. Persist the callback in a durable inbox before acknowledging it. Deduplicate using a provider event ID where available and a canonical event fingerprint where necessary. Repeated callbacks must not duplicate financial effects.

If callback and response disagree, preserve both pieces of evidence, set reconciliation status, and do not guess which is correct.

### 6.4 Retry and reconciliation

An unknown instruction must not be resubmitted as a new instruction. Resolution requires a supported provider lookup or independent settlement evidence, if and when an authorized integration exists. If the provider lacks idempotency or reliable lookup, the risk must be explicitly accepted by a Founder-approved design before any execution capability is considered.

A new attempt, if ultimately permitted, must have an explicit relationship to the prior attempt and must pass duplicate-effect controls. A fresh key must not be used merely to bypass an unknown outcome.

## 7. Cancellation semantics for agents and asynchronous work

Cancellation is a request, not proof that work or an external effect has stopped.

Proposed operation states:

`ACCEPTED → RUNNING → COMPLETED`

Cancellation path:

`RUNNING → CANCEL_REQUESTED → CANCELLED`

The operation may enter `UNKNOWN_OUTCOME` or `RECONCILIATION_REQUIRED` if an external side effect may already have occurred or the worker cannot prove the final outcome.

Rules:
- `CANCELLED` is allowed only when the system can prove that no irreversible external effect occurred and all owned child activity has settled or been safely terminated under an approved contract.
- If a provider request may have been accepted, cancellation cannot claim the transfer was prevented.
- If cancellation races with completion, both events are durably recorded and resolved by an explicit state-transition policy.
- Parent completion does not imply child activity settlement.
- An agent cannot convert an uncertain financial operation into a successful cancellation by changing an in-memory flag.
- All cancellation requests and outcomes carry operation ID, actor, reason, timestamps and correlation references.

No agent tool execution or financial action is enabled by this proposal.

## 8. Transaction boundaries and consistency model

The architecture must not claim distributed atomicity across the database, message broker and external provider.

### 8.1 Same-database atomic boundary

Where the domain state and journal posting share one transactional database, the approved implementation may atomically persist:
- the domain transition;
- the journal entry and lines;
- the idempotency record;
- the durable audit record or transactional audit-outbox record;
- the outbox event.

All required writes either commit together or roll back together. Database constraints enforce uniqueness and balanced posting invariants to the extent supported by the selected database.

### 8.2 Durable saga boundary

Where a workflow crosses independently committed systems, use a durable state machine/saga with:
- stable operation and correlation IDs;
- persisted step state and attempt history;
- idempotent commands;
- transactional outbox and durable inbox;
- explicit timeout and unknown-outcome states;
- compensating actions that create new records rather than erase history;
- reconciliation and operator escalation.

A saga is not a distributed ACID transaction. Compensation does not guarantee that an external effect can be undone.

### 8.3 Financial finality

An assessment, payable or settlement request must not be represented as financially final merely because a command was accepted or an event was published. Each domain contract defines the authoritative confirmation required for its final state.

## 9. Identity, tenant and authorization envelope

Client-supplied actor, tenant, merchant, legal entity, role, approval or privilege fields are not authoritative.

The server constructs a command envelope from:
- authenticated principal or verified service identity;
- server-resolved tenant and merchant membership;
- authorized legal entity and accounting book scope;
- server-evaluated roles and permissions;
- request/operation ID and correlation ID;
- policy version and authorization decision reference.

If a client includes identity/scope fields, the server either ignores them or rejects the request; it never treats them as proof of authority.

Every command revalidates access to the target aggregate at the point of use. Background jobs and event consumers use explicit service identities and validated scope. Scope must be included in database predicates, cache keys, inbox/outbox records, exports and audit events.

Required negative tests include cross-tenant object references, forged actor/tenant values, stale memberships, unauthorized service identities, cross-book postings, cache-key collision across tenants and mismatched event ownership.

## 10. Money, currency, precision and rounding

A monetary amount is represented as an integer minor-unit amount or an explicitly defined decimal type with bounded precision. Binary floating point is prohibited for financial arithmetic.

A versioned currency registry defines:
- supported currency code;
- minor-unit exponent;
- permitted amount range;
- whether the currency is enabled for the relevant legal entity and book;
- effective dates and registry version.

Validation rejects unknown currencies, excess fractional digits, malformed signs, overflow, NaN/infinity, exponent notation where disallowed, and values outside approved bounds.

The design distinguishes:
- monetary amount precision;
- unit quantity precision;
- commission rate precision;
- FX rate precision;
- intermediate calculation precision.

Rounding mode and rounding stage are explicit, versioned, deterministic and recorded in the calculation snapshot. No implicit rounding is permitted. FX conversion, if ever approved, is a separate operation recording source amount/currency, target amount/currency, rate, rate source, timestamp, precision and policy version. Cross-currency journal balancing requires an explicitly approved accounting model; amounts in different currencies must never be naively summed.

## 11. Idempotency and replay contract

Every mutating command that can create a business or financial effect has a stable idempotency identity.

The contract defines:
- scope: tenant/legal entity/book plus operation type and caller identity as appropriate;
- key format and maximum length;
- canonical request serialization;
- cryptographic request fingerprint;
- retention period and archival behavior;
- uniqueness constraint enforced by durable storage;
- behavior for same key/same payload (return original outcome);
- behavior for same key/different payload (reject as conflict);
- concurrent duplicate behavior (one winner; all others observe the same logical outcome);
- recovery after crash and partial processing.

An in-memory cache is not an idempotency authority. Retention must cover the maximum retry, callback and reconciliation horizon established by policy. Expired keys must not permit duplicate financial effects where the original operation can still be replayed; long-lived operation identity or tombstone records may be required.

## 12. Attribution time and rule version pinning

Attribution decisions record both event time and decision time. The event-time source, timezone/normalization, clock-skew tolerance and late-arrival policy are explicit.

Each decision pins:
- attribution policy ID and immutable version;
- candidate evidence and source timestamps;
- attribution window and its version;
- decision timestamp;
- tie-break result and reason;
- evidence integrity references.

A later policy change does not silently recalculate historical decisions. Any permitted reassessment creates a new decision version linked to the original and records the reason, actor and impact. Commission calculations pin the exact attribution decision and commission-rule version used.

The Founder must approve attribution model, window, tie-breaking, repeat-purchase treatment, privacy/consent requirements and late-event policy before activation.

## 13. Audit, outbox and operational telemetry

Audit records and operational telemetry serve different purposes.

A material state transition requires a durable audit record containing actor/service identity, tenant/legal entity/book scope, action, target aggregate, before/after references, reason, policy version, approval references, event/decision time, correlation ID and evidence references.

Where audit persistence must be atomic with a domain transition, persist it in the same database transaction or through a transactional outbox. A best-effort log line is not sufficient evidence of a financial transition.

Operational telemetry (logs, metrics and traces) supports diagnosis but may be sampled, delayed or rotated. It is not the authoritative audit record and must not contain secrets or unnecessary sensitive financial data.

Outbox publishers and inbox consumers require stable event IDs, schema versions, authenticated service identity, tenant-scope validation, deduplication and replay-safe processing. Publishing an event does not itself prove downstream completion.

## 14. Invoices, credit notes and refunds

An issued invoice is immutable. Corrections use a separately identified credit note or other jurisdictionally valid corrective document linked to the original invoice. Draft invoices may be edited only before issuance and with an audit trail.

A credit note has its own lifecycle, amount, currency, reason, issue time, issuer identity, original invoice reference and accounting treatment. It must not overwrite the original invoice.

Refund workflow distinguishes requested, approved, submitted, confirmed, failed-confirmed and unknown-outcome states. Item-level and partial refunds are represented explicitly. Refund reservations and concurrent requests require atomic limits so that cumulative approved/submitted/unknown refunds cannot exceed the eligible amount under policy. An unknown refund outcome retains its reservation until reconciled; it is not freed merely by timeout.

Tax, invoice numbering, credit-note requirements, retention and legal validity remain jurisdiction-specific Founder decisions with qualified professional review.

## 15. Reconciliation and accounting periods

Reconciliation is a first-class domain, not an ad hoc report.

It records source system, source statement or evidence reference, scope, period, currency, matching rules/version, matched and unmatched items, variance, reason codes, reviewer, approval and resolution history.

A reconciliation result cannot silently alter source journal entries. Corrections are made through linked postings or adjustments.

Accounting periods have explicit open, closing, closed and reopened-under-authorization states. Closing prevents ordinary backdated postings. Any permitted post-close correction requires a new-period adjustment or formally authorized reopening, with actor, reason, approval and audit evidence. The applicable accounting policy must be approved before implementation.

## 16. Separation of duties and agent boundaries

No individual or service identity may initiate and finally approve the same privileged financial action unless an explicitly approved low-risk policy permits it. Self-approval is denied by default.

The policy must define thresholds, dual approval, role eligibility, conflict-of-interest restrictions, emergency access and review after break-glass actions. The person reconciling an external outcome should be independent of the person who initiated the instruction for high-risk operations.

AI/agents may prepare drafts, summarize evidence or recommend actions. They may not:
- approve their own recommendations;
- alter approval thresholds;
- create or use provider credentials;
- post or reverse journal entries;
- submit transfers or refunds;
- suppress unknown outcomes;
- bypass tenant or legal-entity authorization;
- change immutable historical records.

Any future agent tool gateway requires a separate threat model, explicit capability allowlist, bounded permissions, dry-run, human approval, audit evidence and Founder authorization.

## 17. Required state machines still to be specified in detailed design

Before implementation, detailed transition tables are required for:
- AttributionDecision;
- Payable;
- ProviderExecution and per-item ProviderInstruction;
- ReconciliationCase;
- AccountingPeriod;
- BudgetReservation, if budgets are adopted;
- Invoice and CreditNote;
- Refund and RefundReservation;
- ApprovalRequest.

Each table must state allowed transitions, guards, owner, emitted event, idempotency behavior, audit evidence, timeout behavior and terminal-state rules. The lifecycle proposals in this supplement are not a substitute for those detailed tables.

## 18. Acceptance gates and evidence requirements

### Gate A — Architecture and policy
- Domain ownership and aggregate boundaries approved.
- All required state machines and invalid transitions specified.
- Founder decisions recorded; unresolved decisions remain explicit.
- Qualified legal/accounting review requirements identified.

### Gate B — Data and transaction design
- Database constraints and transaction boundaries documented.
- Posted journal immutability and linked correction model specified.
- Idempotency uniqueness and concurrency semantics specified.
- Currency grammar, precision and rounding policy specified.
- Outbox/inbox and durable audit model specified.

### Gate C — Read-only vertical slice
- No ledger posting or external financial side effect.
- Tenant/actor identity derived server-side.
- Attribution and commission replay deterministic for pinned versions.
- Cross-tenant negative tests pass.
- Event replay and duplicate delivery do not duplicate domain outcomes.

### Gate D — Non-production ledger
- Property tests prove debit/credit equality.
- Posted entries cannot be edited or deleted.
- Reversal creates a new linked journal and original remains unchanged.
- Same-key concurrent requests produce one posting.
- Same-key/different-payload requests are rejected.
- Precision, rounding, overflow and currency mismatch tests pass.
- Reconciliation detects deliberately injected mismatches.

### Gate E — Provider simulation only
- Callback-before-response and duplicate callback cases are tested.
- Per-item partial outcomes are correctly represented.
- Timeout maps to unknown outcome.
- Unknown outcomes cannot be blindly retried.
- Cancellation after possible external effect does not claim success.
- Approval separation and durable audit evidence are demonstrated.
- No real provider connection or transfer is enabled.

### Gate F — Production readiness
Requires separate Founder authorization plus independent security, legal, accounting and operational review. Evidence must include backup/restore, incident response, reconciliation exercises, access-control verification, monitoring and escalation ownership, and a separately approved provider/deployment plan if applicable.

No gate is passed merely because this document describes its acceptance criteria.

## 19. Corrective finding register

All statuses are OPEN until independently verified against an implementation or an approved design decision. Textual corrections alone do not close implementation findings.

| ID | Severity | Required architectural correction | Evidence required | Status |
|---|---|---|---|---|
| CAX-01 | CRITICAL | Preserve posted journal immutability; reversal/adjustment is a new linked entry | Schema constraints, transition tests, immutable-history proof | OPEN |
| CAX-02 | CRITICAL | Prevent cancellation from erasing a recognized payable or settled obligation | Payable state tests and linked correction evidence | OPEN |
| CAX-03 | CRITICAL | Model per-instruction provider outcomes, callback-before-response, partial batches and unknown outcomes | Inbox/outbox, correlation, duplicate and reconciliation tests | OPEN |
| CAX-04 | HIGH | Treat cancellation as request; uncertain external effects remain unknown/reconciliation-required | Race, timeout, child-settlement and side-effect tests | OPEN |
| CAX-05 | HIGH | Define same-DB atomic boundary or durable saga; do not claim distributed atomicity | Transaction design, crash/replay tests | OPEN |
| CAX-06 | HIGH | Derive actor and tenant from authenticated server identity | Forged-identity and cross-tenant negative tests | OPEN |
| CAX-07 | HIGH | Define currency exponents, precision, amount grammar and rounding | Currency/precision/property tests and approved policy | OPEN |
| CAX-08 | HIGH | Define idempotency scope, canonicalization, fingerprint, uniqueness and concurrency | Concurrent duplicate and conflicting-payload tests | OPEN |
| CAX-09 | HIGH | Pin attribution event-time/decision-time semantics and immutable rule versions | Late-event, replay and version-pinning tests | OPEN |
| CAX-10 | HIGH | Separate durable audit from telemetry; use transactional audit/outbox | Crash-consistency and audit completeness evidence | OPEN |
| CAX-11 | HIGH | Distinguish tenant, merchant, legal entity and accounting book | Data model and authorization tests | OPEN |
| CAX-12 | MEDIUM | Specify state machines for reconciliation, accounting period, reservations, invoice/credit note and approval | Transition tables and invalid-transition tests | OPEN |
| CAX-13 | MEDIUM | Define refund reservation and unknown-outcome concurrency controls | Concurrent partial-refund and timeout tests | OPEN |
| CAX-14 | MEDIUM | Authenticate event publishers and validate event integrity and tenant scope | Signature/identity, replay and quarantine tests | OPEN |
| CAX-15 | HIGH | Enforce separation of duties and deny self-approval by default | Authorization matrix and approval-path tests | OPEN |
| CAX-16 | HIGH | Keep agent autonomy bounded; no agent financial authority by default | Capability policy, dry-run and human-approval evidence | OPEN |

## 20. Founder decision register

The following decisions remain OPEN and are not inferred by this revision:
- jurisdictions, legal entities and applicable obligations;
- merchant/tenant/accounting-book ownership model;
- commercial model and commission basis;
- attribution model, window, tie-breaking and repeat-purchase policy;
- treatment of tax, shipping, discounts, refunds and chargebacks;
- chart of accounts and accounting treatment;
- supported currencies, FX source and rounding policy;
- payable maturity and payout thresholds;
- approval thresholds, dual-control rules and separation of duties;
- retention, privacy, consent and evidence requirements;
- Core adapter contract and authorization scopes;
- conditions, if any, for provider connection and external payment;
- agent capability allowlist and human-approval requirements.

## 21. Authorization and release status

| Activity | Status |
|---|---|
| Corrective architecture documentation | PROPOSED |
| Independent review of this revision | PENDING |
| Founder final architecture approval | PENDING |
| Code implementation | NOT AUTHORIZED |
| Database/schema migration | NOT AUTHORIZED |
| Runtime/provider configuration | NOT AUTHORIZED |
| Provider credentials or external connection | NOT AUTHORIZED |
| Ledger posting or financial execution | NOT AUTHORIZED |
| Agent tool execution | NOT AUTHORIZED |
| Pull request creation | NOT AUTHORIZED BY THIS DOCUMENT |
| Merge to main | NOT AUTHORIZED |
| Release/deployment | NOT AUTHORIZED |

## 22. Revision history

### R0.2.1
- Added immutable posted-journal semantics and linked reversal/adjustment model.
- Added payable recognition and post-recognition correction rules.
- Added per-instruction provider outcomes, callback-before-response handling, durable inbox, partial batch outcomes and unknown-outcome reconciliation.
- Clarified cancellation request semantics where child work or external effects may remain active.
- Defined same-database transaction versus durable saga boundaries.
- Required server-derived actor/tenant identity and separated tenant, merchant, legal entity and accounting book.
- Added currency registry, precision, rounding and amount grammar requirements.
- Added durable idempotency scope, canonicalization, fingerprint and concurrency requirements.
- Added attribution event-time/decision-time and immutable version pinning.
- Separated durable audit from operational telemetry and specified transactional outbox/inbox controls.
- Added invoice/credit-note, refund reservation, reconciliation and accounting-period requirements.
- Added separation-of-duties and agent capability restrictions.
- Added corrective finding register and measurable acceptance gates.
- No code, test, provider, ledger, merge, release or deployment authorization is granted.

End of INFINYX-COMMISSION-ARCH-002 R0.2.1.
