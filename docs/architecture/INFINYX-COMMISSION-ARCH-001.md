# INFINYX Commission Platform — Domain Architecture

- Document ID: INFINYX-COMMISSION-ARCH-001
- Version: 0.1
- Status: PROPOSED — for independent review
- Owner: Hamid Yaghoobi
- Scope: design only; no implementation or financial execution authorization

## 1. Purpose and platform relationship

This document proposes a domain architecture for a commission-based commerce product within the INFINYX ecosystem. The product is a separately bounded business capability. It may consume approved platform services (identity, authorization, audit, messaging, observability) only through explicit contracts. It must not reach into Core internals or bypass platform governance.

This is a proposal, not evidence that any component exists. No production integration, merchant onboarding, payment movement, or autonomous agent execution is authorized.

## 2. Design principles

1. Separate commerce and commission rules from INFINYX Core.
2. Require verifiable evidence before attributing an order or recognizing a commission.
3. Keep financial history append-only; corrections use compensating entries.
4. Make commission calculation deterministic and versioned; an LLM never decides financial outcomes.
5. Make every retried event and financial command idempotent.
6. Require explicit policy and approval for payouts, refunds, disputes, rule activation, and material adjustments.
7. Apply least privilege to merchants, partners, operators, services, and agents.
8. Audit every material transition with actor, timestamp, reason, correlation ID, rule version, and evidence references.
9. Keep providers behind replaceable adapters.
10. Do not assume Cloudflare or any other vendor.

## 3. Domain map — 21 proposed modules

1. **Identity and Access:** product roles, membership, authorization integration, scoped service identities.
2. **Merchant Management:** merchant profiles, verification, commercial terms, lifecycle.
3. **Affiliate / Partner Management:** partner applications, approval, eligibility, referral identities.
4. **Catalog and Offers:** product snapshots, merchant references, offer eligibility and synchronization.
5. **Campaign Management:** campaign definitions, creative metadata, targeting constraints, planning budgets; no autonomous ad spend.
6. **Referral and Click Tracking:** referral links, click records, attribution tokens, consent metadata, retention.
7. **Order Management:** normalized orders, line items, currency, merchant references, lifecycle.
8. **Attribution:** evidence evaluation under a versioned policy; outputs a decision, not a monetary amount.
9. **Commission Rules:** versioned plans, rates, eligibility, caps, exclusions, effective dates, approval state.
10. **Commission Calculation:** deterministic assessment from order, attribution, and immutable rule snapshot.
11. **Financial Ledger:** append-only double-entry postings, reversals, adjustments, reconciliation references.
12. **Settlement:** payable batches, eligibility, approval, payout instructions, provider response; external transfer disabled until separately authorized.
13. **Refunds and Chargebacks:** reversal facts and compensating assessments/entries; never edit historical postings.
14. **Disputes:** cases, evidence packages, deadlines, decisions, appeals.
15. **Fraud and Risk:** risk signals, holds, review queues; signals cannot silently confiscate or transfer funds.
16. **Notifications:** templates, preferences, delivery attempts, provider adapters; notifications are not financial truth.
17. **Integrations:** webhook verification, provider calls, retries, dead-letter handling, schema mapping, approved secret access.
18. **Reporting and Analytics:** read models and reports; distinguish estimates from posted and paid amounts.
19. **Governance and Audit:** approvals, policy versions, immutable audit events, evidence references.
20. **Support and Operations:** support cases, controlled admin tools, runbooks, audited break-glass procedures.
21. **AI Assistance:** optional drafting, explanation, anomaly triage; no direct database access, commission authority, payout capability, or unapproved external tools.

These are proposed domain boundaries, not 21 deployable services. The initial deployment target is a modular monolith.

## 4. Dependency and ownership rules

- Merchant, partner, catalog, campaign, and referral modules publish facts; they do not write to the ledger.
- Order owns the normalized order lifecycle.
- Attribution consumes order and referral evidence and emits a decision with policy version.
- Commission Rules owns approved rule versions.
- Commission Calculation consumes order + attribution + rule snapshot and emits an assessment.
- Ledger accepts only validated financial commands from authorized application services.
- Settlement reads payable ledger positions; it cannot invent payable balances.
- Refunds and chargebacks create compensating assessments and entries.
- Reporting consumes events and ledger read models; it cannot mutate source domains.
- AI Assistance is an optional client of permission-filtered, read-only APIs.

## 5. Core business flow

1. Merchant and partner are registered and pass required verification.
2. An eligible offer and approved commission plan are published with effective dates.
3. An approved campaign or partner receives a referral link.
4. Referral activity is received, validated, deduplicated, and retained according to policy.
5. An order event arrives through a verified integration or controlled operator workflow.
6. Order Management normalizes the order and records its external identity and currency.
7. Attribution evaluates eligible evidence under a named, versioned policy.
8. Commission Calculation evaluates the order using an immutable rule snapshot.
9. The assessment is marked pending, held, rejected, or approved according to policy.
10. After maturity, risk, refund, and approval checks, an authorized service may request ledger posting.
11. Settlement batches eligible payable balances for review and approval.
12. External payout remains disabled until separate founder authorization.
13. Provider confirmations and failures are reconciled against settlement and ledger records.
14. Refunds, cancellations, and chargebacks create compensating entries while preserving history.

## 6. Financial invariants

- Every posted journal entry balances: debits equal credits in the same accounting currency.
- Each assessment references one immutable commission-rule version and one attribution decision/policy version.
- Unique idempotency keys protect externally retried financial commands.
- Posted journal entries are immutable; corrections require linked reversals or adjustments.
- Payable, approved, settled, and paid are distinct states and must never be conflated in reports.
- Monetary values use explicit currency and fixed-precision decimal arithmetic, never binary floating point.
- Rounding mode and rounding stage are defined by the rule version.
- Payouts cannot exceed the approved payable amount in a settlement batch.
- Provider success is not assumed without a verifiable result or reconciliation record.
- Manual overrides require actor, reason, approval, before/after values, and audit evidence.

## 7. Initial aggregate ownership

| Aggregate | Owning module | Required references |
|---|---|---|
| Merchant | Merchant Management | verification case, terms version |
| Partner | Affiliate / Partner | approval, referral identity |
| Offer | Catalog and Offers | merchant, product snapshot |
| Campaign | Campaign Management | partner, offer, policy |
| Referral | Referral and Click Tracking | partner, campaign, consent |
| Order | Order Management | merchant, external order ID |
| Attribution decision | Attribution | order, referral, policy version |
| Commission plan | Commission Rules | scope, immutable version |
| Commission assessment | Commission Calculation | order, attribution, rule version |
| Journal entry | Financial Ledger | source assessment, idempotency key |
| Settlement batch | Settlement | payable ledger items, approvals |
| Dispute case | Disputes | order, assessment, evidence |
| Audit event | Governance and Audit | actor, action, target, correlation ID |

This is a conceptual model. Physical schema, indexes, retention, and tenant strategy require a later review.

## 8. API and event conventions

Commands express intent and must be authenticated and authorized at the application boundary. Events express completed facts and include event ID, schema version, occurrence time, producer, aggregate ID, and correlation ID. Consumers must be idempotent and tolerate retries and, where applicable, out-of-order delivery.

Provider webhook payloads remain untrusted until signature, timestamp, replay-window, and schema validation succeed. Public APIs expose stable product contracts rather than database models. Event schemas and API contracts are versioned and compatibility-tested.

Candidate events: OrderReceived, OrderValidated, AttributionDecided, CommissionAssessed, CommissionHeld, CommissionApproved, JournalEntryPosted, RefundRecorded, SettlementBatchCreated, SettlementApproved, and PayoutReconciled. These names are proposals, not implemented contracts.

## 9. Security, privacy, and operations

- Enforce merchant and tenant scope at every read/write boundary, even if the first release is single-tenant.
- Separate operator, finance approver, merchant, partner, and service identities.
- Require step-up approval for rule activation, manual financial adjustment, and payout authorization.
- Store secrets only in an approved secret-management facility; never in source, logs, or event payloads.
- Encrypt sensitive data in transit and at rest according to deployment requirements.
- Minimize personal data in click and attribution records; define consent, retention, deletion, and access policies before launch.
- Apply rate limits, webhook replay protection, abuse detection, and audit logging.
- Define backup, restore, reconciliation, incident response, and continuity procedures before production.
- Keep AI advisory and permission-filtered; no autonomous financial or external side effects.

## 10. Deployment shape

Initial target: modular monolith with separately testable modules and ports/adapters. A relational transactional store is the default candidate for orders, commission assessments, and ledger transactions; final database selection is deferred until workload and operational constraints are assessed.

An outbox/inbox pattern is recommended for reliable event publication and consumption. A message broker is not mandatory at the first milestone; introduce one only when measured requirements justify it. No CDN, edge platform, cloud provider, payment provider, or analytics vendor is mandated.

## 11. Delivery phases and acceptance gates

### Phase A — Domain and policy
Deliver context map, glossary, role matrix, lifecycle state machines, attribution policy, commission policy, refund rules, and financial invariants.
Acceptance: founder approval of business rules; unresolved legal/accounting questions explicitly listed.

### Phase B — Contracts and data
Deliver API contracts, event schemas, logical data model, idempotency strategy, audit schema, and threat model.
Acceptance: independent architecture/security review; migration and retention strategy documented.

### Phase C — Read-only vertical slice
Deliver merchant/offer/order ingestion and attribution/commission preview without ledger posting or external payouts.
Acceptance: deterministic replay, duplicate-event tests, traceable evidence, and no financial side effects.

### Phase D — Controlled ledger
Deliver append-only ledger posting and reconciliation in a non-production environment.
Acceptance: double-entry property tests, reversal tests, precision/rounding tests, and independent financial-control review.

### Phase E — Settlement simulation
Deliver settlement batch generation and approval simulation; provider execution remains disabled.
Acceptance: authorization, audit, idempotency, failure recovery, and reconciliation tests.

### Phase F — Production readiness
Requires separate founder authorization, legal/accounting review, security review, operational readiness, and explicit deployment/payout authorization. This document grants none of these.

## 12. Open decisions

1. Target market, jurisdiction, and applicable legal/commercial requirements.
2. Whether the first release is affiliate marketing, marketplace commissions, referral rewards, or a combination.
3. Merchant and partner verification requirements.
4. Attribution model, attribution window, cross-device policy, consent requirements, and dispute handling.
5. Commission basis: gross/net, tax, shipping, discounts, and item-level rules.
6. Treatment of cancellations, partial refunds, chargebacks, and currency conversion.
7. Commission maturity/hold period and payout thresholds.
8. Supported currencies, accounting currency, rounding, and FX source.
9. Whether settlement is internal accounting only or includes external money movement.
10. Privacy, consumer, tax, and payment obligations by jurisdiction.
11. Single-tenant launch constraints and evidence required before multi-tenant enablement.

## 13. Governance and review protocol

- Executor: prepares architecture artifacts and evidence.
- Haniyeh: independently reviews readiness and completeness; findings must include evidence and severity.
- Founder: decides strategic scope, financial policy, and approval gates.
- Registration or authorship does not imply reviewer approval.
- No implementation, merge to main, release, deployment, or payout is authorized by this draft.
- Review outcome must be ACCEPT, CONDITIONAL ACCEPT, or REQUEST CHANGES, with unresolved items listed.

## 14. Current status

| Item | Status |
|---|---|
| Domain architecture draft | PROPOSED |
| Haniyeh independent review | NOT COMPLETED |
| Founder architecture approval | PENDING |
| API/event contracts | NOT DESIGNED |
| Physical data model | NOT DESIGNED |
| Threat model | NOT COMPLETED |
| Implementation | NOT AUTHORIZED |
| Ledger posting | NOT AUTHORIZED |
| External payout | NOT AUTHORIZED |
| Merge to main | NOT AUTHORIZED |
| Release/deployment | NOT AUTHORIZED |

---
End of document.
