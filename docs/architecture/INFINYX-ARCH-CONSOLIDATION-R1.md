# INFINYX — Architecture Consolidation R1

**Document ID:** `INFINYX-ARCH-CONSOLIDATION-R1`  
**Project:** INFINYX Modular Autonomous Intelligence Platform  
**Tagline:** A Universe of Infinite Possibilities  
**Architecture Style:** Modular Monolith  
**Version:** R1  
**Status:** CONSOLIDATED ARCHITECTURE DRAFT  
**Repository Registration:** Proposed on a dedicated documentation branch  
**Source Verification:** Pending  
**Independent Audit:** Pending  
**Implementation Authorization:** CLOSED

> This document consolidates the architecture decisions and design drafts prepared during the architecture-planning work. It is not evidence that the architecture is implemented, production-ready, independently audited, or approved for deployment.

---

## 1. Purpose and scope

This document is the consolidated architecture reference for INFINYX. It connects business boundaries, domain ownership, data, events, finance, security, reliability, observability, deployment, and governance.

Objectives:

1. Establish one coherent architecture reference.
2. Prevent conflicting cross-module contracts.
3. Distinguish approved decisions from proposals and unresolved questions.
4. Identify technical dependencies and verification requirements.
5. Provide a basis for independent audit and implementation planning.
6. Prevent premature implementation or unauthorized operational changes.

## 2. Product and business boundary

INFINYX is a commission-based marketing and sales platform.

INFINYX:
- Does not own partner merchants' products.
- Is not the direct seller of those products.
- Displays partner products through merchant-specific storefronts.
- Connects customers to merchant purchase flows.
- Tracks and verifies eligible sales.
- Earns commission on actual qualifying sales under each merchant's agreement.

Initial product categories:
- Apparel
- Accessories
- Beauty products
- Home goods

The first version uses a Human + AI model. AI provides analysis and recommendations; it does not independently authorize financial or other sensitive operations.

## 3. Architectural principles

1. Modular Monolith for v1.
2. Single-Tenant for v1, with future Multi-Tenant compatibility as a design constraint.
3. Independent domain ownership of business logic and data.
4. Explicit contracts for inter-module communication.
5. PostgreSQL as the primary database.
6. In-process eventing initially.
7. Transactional Outbox for critical domain events.
8. Default-Deny for protected operations.
9. Durable, auditable records for important operations.
10. No autonomous AI authority over sensitive operations.
11. No protected effect without valid authorization.
12. No production-readiness claim without technical evidence.

NATS is optional and must only be introduced when a demonstrated architectural or operational need justifies it.

## 4. Consolidated domain architecture

| Domain | Ownership |
|---|---|
| Identity & Access | Principal, membership, identity and permissions |
| Merchant | Partner business, merchant lifecycle and agreement |
| Store | Merchant storefront |
| Catalog | Display representation of products |
| Customer | Customer account and customer identity |
| Referral | Referral and attribution |
| Sales Tracking | Order and sale evidence |
| Commission | Commission calculation |
| Ledger | Financial debit and credit records |
| Settlement | Settlement cycle and outcome |
| Credit & Rewards | Purchase credit and referral rewards |
| AI Intelligence | Analysis and recommendations |
| Notification | Customer and merchant notifications |
| Analytics | Reporting and analytical views |
| Core Platform | Lifecycle, coordination and shared platform capabilities |

A domain may expose contracts to other domains but must not take ownership of another domain's internal business rules.

## 5. Business flow

Merchant Onboarding  
→ Agreement Confirmation  
→ Store Activation  
→ Product Catalog Publication  
→ Customer Referral  
→ Tracked Click  
→ External Purchase  
→ Sales Verification  
→ Attribution  
→ Commission Calculation  
→ Ledger Posting  
→ Settlement  
→ Analytics and Notification

Events represent recorded facts. An event is not, by itself, authorization to perform a protected action.

## 6. Cross-domain contracts

| ID | Producer | Consumer | Contract |
|---|---|---|---|
| IC-01 | Merchant | Store | Store Activation |
| IC-02 | Merchant | Commission | Commission Agreement Terms |
| IC-03 | Catalog | Store | Published Product |
| IC-04 | Referral | Sales | Attribution Reference |
| IC-05 | Sales | Commission | Confirmed Sale |
| IC-06 | Commission | Ledger | Commission Posting |
| IC-07 | Referral | Credit | Referral Reward Qualification |
| IC-08 | Ledger | Settlement | Settlement Candidate |

Contract rules:
- Only the owning domain changes its domain state.
- Contracts are versioned.
- Consumers must not depend on producer internals.
- Duplicate events must be handled safely.
- Contract changes require compatibility tests.

## 7. Data architecture

PostgreSQL is the primary database for v1.

Requirements:
- Each domain owns its tables and data rules.
- Cross-domain references use stable contractual identifiers.
- Financial and audit evidence is not subject to ordinary destructive updates.
- Monetary values and rates use exact numeric representations, not floating-point arithmetic.
- Timestamps use appropriate timezone-aware types and UTC conventions.
- Constraints and unique indexes enforce critical invariants.
- Data access is governed by identity, authorization and domain boundaries.
- Migrations are versioned, reviewable and recoverable.

Shared identifiers include:

`principalId`, `tenantId`, `merchantId`, `storeId`, `customerId`, `productId`, `referralId`, `logicalOperationId`, `executionAttemptId`, `requestId`, and `eventId`.

### Transaction boundaries

Domain state changes and their corresponding Outbox records must be committed atomically.

Financial, audit and protected-operation flows require explicit transaction and Unit-of-Work contracts.

An audit adapter using a separate pool or connection must not be treated as participating atomically in another transaction.

## 8. Event architecture

Conceptual Domain Event envelope:

- `eventId`
- `eventType`
- `eventVersion`
- `occurredAt`
- `recordedAt`
- `producer`
- `correlationId`
- `causationId`
- `tenantId`
- `aggregateType`
- `aggregateId`
- `aggregateVersion`
- `logicalOperationId`
- `payload`

Requirements:
- Stable unique event identifiers.
- Controlled ordering within an aggregate.
- Inbox-based duplicate-consumption protection.
- Recoverable Outbox publication.
- No silent loss of events after publication failure.
- Older events must not overwrite newer aggregate state.

The initial implementation target is an in-process event bus. An external broker is not mandatory for v1.

## 9. Financial architecture

### Commission

- Commission is based on each merchant's contractual rate.
- Tiered or progressive commission is excluded from v1.
- Each merchant's contractual rate is independent.
- A merchant's commission rate and contractual margin are not disclosed to customers.

### Merchant referral incentive

A merchant that introduces a new partner merchant may qualify for a contractual rate adjustment.

This is not a cash payment and is not a tiered commission model. Eligibility requires a genuine referral and an activated new merchant with qualifying verified sales. Amount, cap and duration remain TBD.

### Customer referral reward

- Ordinary customers do not receive a reward merely for purchasing.
- A referring customer may receive purchase credit if the invited friend completes a qualifying verified purchase.
- Credit becomes available only after applicable cancellation and return conditions are satisfied.
- The reward is funded from INFINYX's commission share, not the merchant's share.

Reward amount, cap and other detailed limits remain TBD.

### Customer lifetime attribution

A customer referred to a merchant remains attributed to the same referrer for first and subsequent purchases from that same merchant for a 12-month period.

The clock start, customer identity rules, direct-purchase handling and cross-channel conflicts remain open design details.

### Ledger

The Ledger is the authoritative record of financial postings.

- Use balanced debit/credit entries.
- Preserve historical financial evidence.
- Correct mistakes through compensating entries.
- Reconcile entries against verified sales and settlement evidence.

### Settlement

Settlement is required on a recurring 24-hour cycle.

This means a repeating settlement cycle, not a rolling 24-hour deadline for every individual liability. Cycle start, timezone and detailed execution rules remain TBD.

## 10. Security architecture

Requirements:
- Trusted principals are constructed only through a verified authentication path.
- A caller-supplied actor identifier is not proof of identity.
- Authorization considers identity, membership, domain and execution context.
- Sensitive requests are re-authorized on each attempt.
- Protected operations fail closed when required authorization evidence is unavailable.
- Tenant isolation is enforced in data and operation boundaries.
- Webhooks require authenticity verification and replay controls.
- Secrets are excluded from source control, logs and traces.
- AI has no independent authority to execute financial or other sensitive operations.

### Audit

Audit is distinct from operational logging. If required audit evidence cannot be durably recorded, the sensitive operation must not proceed merely because an ordinary log entry exists.

### Blockchain intelligence

V1 is read-only. Private-key custody, signing, asset transfer and blockchain financial execution are outside v1 scope.

## 11. Protected operations and Founder decision D6-B

Founder-selected design:

`EFFECT_START_AUTHORIZED` is committed in a separate transaction immediately before a protected effect is allowed to start.

Rules:
1. Revocation and effect-start authorization serialize against authoritative common database state.
2. If revocation commits first, effect start is denied.
3. If authorization commits first, that already-authorized attempt may continue only within an approved immutable deadline and budget.
4. A new attempt after revocation is denied.
5. An unknown commit outcome must not trigger blind replay.
6. An authorization record is not proof that a handler ran or an external effect occurred.

Exact deadline and budget values remain TBD and require separate Founder approval.

Real PostgreSQL concurrency tests are required, including revoke-before-start, start-before-revoke, concurrent races, crash boundaries and ambiguous commit acknowledgements.

## 12. Reliability and recovery

Operation lifecycle states must be explicit. The conceptual set includes:

- `ACCEPTED`
- `ADMITTED`
- `EFFECT_START_AUTHORIZED`
- `RUNNING`
- `CANCEL_REQUESTED`
- `SETTLEMENT_PENDING`
- `OUTCOME_UNKNOWN`
- `SUCCEEDED`
- `FAILED`

Rules:
- Cancellation request is not settlement.
- Unsettled work remains visible in an operation/activity registry.
- Restart must not cause blind re-execution.
- Unknown outcomes enter resolution before retry.
- Retries are bounded, classified and auditable.
- Shutdown is not reported complete while required activities remain unsettled.

### Shutdown v6.2

**Status: HOLD.**

This consolidation does not resolve existing Shutdown blockers and does not establish production readiness.

### D7 experimental capacity baseline

Founder-approved experimental baseline only:

| Parameter | Experimental value |
|---|---:|
| Concurrent operations per runtime | 64 |
| Queue capacity | 128 |
| Admission wait | 2 seconds |
| Execution deadline | 30 seconds |
| Child activity depth | 16 |
| Aggregate child activity time budget | 60 seconds |

These values are not production policy. Runtime application, load-test execution and production-limit adoption require separate authorization and evidence.

## 13. Observability and operations

Four distinct telemetry capabilities:
- Structured Logging
- Metrics
- Distributed Tracing
- Audit Monitoring

Operation identifiers and correlation context must be preserved across module and asynchronous boundaries.

Proposed dashboards:
1. System Health
2. Application Performance
3. Core Runtime
4. Financial Integrity
5. Security & Audit
6. Incident Center

Incident severity:
- P0: serious security or integrity threat.
- P1: major operational disruption.
- P2: degraded capacity or quality.
- P3: informational monitoring.

Each alert requires an owner, trigger condition, response guidance and closure condition.

Logs, metrics and traces do not replace durable operation records, financial evidence or audit records.

## 14. Deployment and environment architecture

Environments:
- Development
- Testing / CI
- Staging
- Production

Requirements:
- Separate environments and credentials.
- No production secrets in development or untrusted CI jobs.
- Immutable, traceable build artifacts.
- Least-privilege pipeline permissions.
- Versioned database migrations.
- Application rollback is distinct from database rollback.
- Merge, release and deployment are separate authorization decisions.
- No production release or deployment without explicit Founder authorization.

Hosting provider, container strategy, CI/CD provider, secret manager, artifact registry and final deployment strategy remain undecided.

## 15. Cross-cutting error model

Baseline error codes:

- `VALIDATION_FAILED`
- `AUTHORIZATION_DENIED`
- `RESOURCE_CONFLICT`
- `DEPENDENCY_UNAVAILABLE`
- `IDEMPOTENCY_CONFLICT`
- `OPERATION_UNKNOWN`
- `AUDIT_UNAVAILABLE`
- `POLICY_REJECTED`

Sensitive internal error details must not be exposed to external callers. Errors should carry traceable identifiers and sufficient safe context for investigation.

## 16. Architecture decision register

### Founder-approved decisions

| Decision | Subject | Status |
|---|---|---|
| D6-B | Separate-transaction effect-start authorization | Approved as design |
| D7 | Capacity values | Experimental baseline only |
| Commission | Contractual merchant-specific rate; no tiers | Approved |
| Settlement | Recurring 24-hour cycle | Approved |
| Customer referral | Purchase credit funded from INFINYX share | Approved |
| Merchant referral | Contractual rate adjustment | Approved |
| Attribution | 12-month attribution for the same merchant | Approved |

### Open decisions

| Subject | Required decision |
|---|---|
| D6 deadline | Exact approved value |
| D6 budget | Exact approved value |
| RPO / RTO | Recovery objectives |
| Backup retention | Retention duration |
| Settlement clock | Cycle start and timezone |
| Customer identity | Identity and matching rules |
| Attribution conflicts | Cross-channel conflict resolution |
| Reward amount | Credit amount and cap |
| Merchant referral | Adjustment cap and duration |
| Hosting | Infrastructure selection |
| Observability stack | Tooling selection |
| Production capacity | Evidence-based limits |

TBD values must not be represented as approved decisions.

## 17. Architecture-to-code verification boundary

Three separate statuses must be maintained:

**Architecture Complete** — design and contracts have been documented.

**Architecture Verified** — design has been compared with actual source code, commit SHA, file paths, diffs and test evidence.

**Implementation Authorized** — Founder has explicitly authorized implementation within a defined scope.

Completion of the first status does not imply either of the other two.

## 18. Governance

Roles:
- Founder: final decision-maker and authorization authority.
- Assistant / Parvaneh: architecture drafting, integration, analysis and evidence preparation.
- Haniyeh: independent final audit based on evidence.
- DeepSeek: complementary review, not a substitute for independent audit or Founder decisions.

Haniyeh's final audit must disclose relevant conflicts or limitations and critically review material she previously helped prepare.

Repository rules:
- Do not modify `main` without explicit Founder authorization.
- Keep proposed architecture changes in a dedicated branch and Draft PR until separately approved.
- Merge, release and deployment are independent permissions.
- No GitHub action is considered verified without commit SHA and read-back evidence.

## 19. Consolidation acceptance criteria

| ID | Acceptance criterion |
|---|---|
| ARC-01 | Every domain has explicit ownership |
| ARC-02 | Cross-domain contracts are defined |
| ARC-03 | Transaction boundaries are explicit |
| ARC-04 | Event and idempotency models are consistent |
| ARC-05 | Financial rules align with Referral and Ledger |
| ARC-06 | Security aligns with protected-operation rules |
| ARC-07 | Recovery aligns with operation/activity registries |
| ARC-08 | Observability reports actual operation state |
| ARC-09 | Deployment aligns with governance controls |
| ARC-10 | Open decisions are explicitly registered |
| ARC-11 | Architecture is verified against actual source |
| ARC-12 | Independent audit is completed |

## 20. Proposed next phases

### Phase A — Architecture closure
- Resolve open contracts and ambiguities.
- Map domain dependencies.
- Produce an architecture traceability matrix.

### Phase B — Evidence-based repository audit
- Inspect actual repository state and active branches.
- Compare architecture documents with code and tests.
- Record gaps with paths, commit SHAs and evidence.
- Do not modify code or `main`.

### Phase C — Technical design closure
- Detail Operation Registry.
- Detail Unit of Work and PostgreSQL transaction boundaries.
- Detail trusted-principal construction and authorization.
- Detail Outbox/Inbox.
- Complete financial and settlement contracts.

### Phase D — Independent audit
- Haniyeh performs an evidence-based independent review.
- DeepSeek provides complementary review.
- Findings and responses are recorded.
- Acceptance criteria receive explicit statuses.

### Phase E — Founder authorization
Only after the evidence package is available may the Founder authorize implementation for a defined scope. No phase automatically authorizes the next.

---

## Final status

- Architecture Consolidation: Draft documented.
- Repository Registration: Proposed on a dedicated branch; see commit evidence in the pull request.
- Source Verification: Pending.
- Independent Audit: Pending.
- Production Readiness: Not established.
- Implementation Authorization: Closed.
- Main Branch Changes: Not authorized.
- Release / Deployment: Not authorized.
