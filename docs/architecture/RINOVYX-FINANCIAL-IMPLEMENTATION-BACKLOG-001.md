> **HISTORICAL IMPLEMENTATION BACKLOG — POLICY BASELINE SUPERSEDED FOR CURRENT V1 (2026-12-20).** The DEC-FIN-01/02/04/05/09 decisions recorded below belong to an earlier commercial model (campaign-only attribution, net-after-discount basis, per-store rates, subscription trial and 24-hour seller remittance). Do not implement those conflicting policies for current V1. Current policy is defined by `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and the canonical decision register. Technical patterns that remain compatible (append-only ledger, idempotency, tenant isolation, UNKNOWN_OUTCOME and reconciliation) may be reused after review.

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


# RINOVYX Financial Implementation Backlog
**ID:** RINOVYX-FIN-BACKLOG-001 | **Revision:** R0.1.0
**Status:** DRAFT — NOT APPROVED FOR IMPLEMENTATION
**Parent:** RINOVYX-FIN-READINESS-001
**Scope:** Dependency-ordered work packages for subscription, commission, AI usage/cost, financial ledgers, security and operational acceptance.

> Governance: This backlog is an implementation-planning artifact only. It does not authorize code changes, schema migrations, provider connections, paid tests, worker/scheduler activation, customer billing, automatic suspension, merge, release or deployment. Founder approval of a design does not imply implementation permission.

## 1. Delivery rules

1. Resolve commercial and accounting policy decisions before encoding them in runtime behavior.
2. Keep Subscription, AI Usage/Cost and Commission as separate financial domains and ledgers.
3. Every financial write must be tenant-scoped, idempotent, auditable and recoverable.
4. Preserve immutable posted history; correct it with linked reversal/adjustment records.
5. Treat external payment/model outcomes as potentially unknown. Never retry an ambiguous handoff without reconciliation.
6. Tests must run against the exact commit proposed for acceptance. A test file or a prior green run is not proof for a newer commit.
7. Do not activate background workers or automatic suspension until explicit operational authorization is recorded.
8. Keep plan prices, discounts, quotas, commission rates and provider price schedules versioned and effective-dated.

## 2. Open decision register — P0

These decisions block final implementation contracts. Record each decision and its effective date before dependent tasks begin.

| Decision ID | Required Founder/business decision | Current evidence / constraint | Blocks |
|---|---|---|---|
| DEC-FIN-01 | **FOUNDER APPROVED (2026-12-10):** V0.1 commission applies only to fulfilled orders with auditable INFINYX/RINOVYX campaign attribution; unattributed/organic sales excluded. | Approved policy/design; implementation still blocked by separate authorization | Commission eligibility and merchant promise |
| DEC-FIN-02 | **FOUNDER APPROVED (2026-12-10):** net merchandise amount actually collected; exclude separately identified tax/shipping, subtract discounts, and handle refunds/chargebacks through linked adjustments. | Current total_minor_units basis is insufficient; order components must be modeled before implementation | Assessment calculation and statements |
| DEC-FIN-03 | **FOUNDER APPROVED (2026-12-10):** cancellation/unfulfilled, full/partial refund and chargeback corrections are separate append-only records linked to the original transaction; posted history is immutable. | Approved policy/design only | Ledger and dispute workflows |
| DEC-FIN-04 | **FOUNDER APPROVED (2026-12-10):** per-store versioned commission agreement; authorized approval, new version and store acceptance for changes; no retroactive change; fail closed without valid rate. | Numeric rate remains undecided; implementation separately gated | Rate provisioning and assessment |
| DEC-FIN-05 | **FOUNDER APPROVED (2026-12-10) — POLICY SCOPE:** 7-day trial; renewal with explicit store consent; failed-payment handling with 7-day grace; cancellation, plan changes and expiry; preserve store data and restrict paid features only; no automatic trial-to-paid conversion; UNKNOWN_OUTCOME held until resolved; retain access through paid-through date after cancellation. | Exact retry cadence, trial eligibility/card requirement, proration and detailed refund rules remain unresolved. Policy/design only; legal review before publication. | Billing lifecycle and customer terms |
| DEC-FIN-06 | Confirm plan price anchors and discount schedule for eventual publication | Design baseline only: Basic 299k, Professional 699k, Pro 1.49m, Business from 3.9m toman; quarterly 5%, semiannual 10%, annual 15% | Catalog publication and invoice snapshots |
| DEC-FIN-07 | **FOUNDER APPROVED (2026-12-10) — POLICY ONLY:** finite monthly plan-specific AI Credits; model-aware versioned conversion; atomic pre-handoff reservation; exactly-once usage settlement; hold UNKNOWN_OUTCOME; no carryover, automatic overage or automatic top-up in V0.1. Numeric quotas, request/concurrency limits and additional-credit pricing remain pending benchmarks. | Approved policy/design; numeric values and provider-cost evidence absent; no provider or paid benchmark authorization | AI quota policy and future metering contracts |
| DEC-FIN-08 | **FOUNDER APPROVED (2026-12-10) — POLICY ONLY:** logical request identity, pre-handoff reservation, UNKNOWN_OUTCOME hold, no blind retry, at-most-once settlement and evidence-based retry/reconciliation. | Provider-specific idempotency and reconciliation evidence remain unverified; operational thresholds remain open. | Usage settlement and support runbooks |
| DEC-FIN-09 | **FOUNDER APPROVED (2026-12-10) — POLICY ONLY:** 24-hour commission due clock from immutable DB-owned seller customer-payment receipt timestamp; overdue notice and manual finance review only in V0.1; no automatic suspension; dispute pauses enforcement for disputed amount; partial payment settles only verified amount; UNKNOWN_OUTCOME remains unresolved pending reliable evidence; future restriction requires separate Founder decision and operational authorization with notice, appeal, human review and reinstatement. Store data/records are never deleted for debt. | Approved policy/design; outbox path is dormant and no active worker was established in reviewed source/scripts inventory. | Future enforcement design, notice/review/appeal and reinstatement runbooks; operational readiness gates |
| DEC-FIN-10 | **FOUNDER APPROVED (2026-12-10) — POLICY ONLY:** supplier-of-record boundaries, separate invoice domains, no store-proceeds custody/split settlement, mandatory legal gate, immutable evidence and counsel-defined retention. | Written Iran-specific legal/accounting sign-off remains outstanding; policy approval is not legal certification. | Customer billing and publication |

**Decision rule:** No engineering default may silently resolve a commercial decision. Where no decision exists, fail closed or keep the feature unavailable.

## 2.1 Founder decision record — 2026-12-10

DEC-FIN-01 through DEC-FIN-10 are approved within their recorded policy/design scopes, and DEC-SEC-01 is approved as policy/architecture only. These approvals do not authorize implementation. No code, database, provider, paid test, worker, billing activation, automatic suspension, merge, release or deployment permission is granted. Numeric commission rates remain unapproved; AI quotas and provider-specific thresholds await measured benchmarks; written Iran-specific legal/accounting sign-off remains mandatory.

## 3. Work packages and dependency order

### EPIC A — Financial domain contracts and invariants
**Priority:** P0 | **Depends on:** DEC-FIN-01 through DEC-FIN-10 as applicable

- A-01: Publish a domain glossary for subscription, invoice, payment attempt, payment event, AI reservation, usage event, provider cost, commission assessment, statement, settlement, dispute, adjustment and reversal.
- A-02: Define state machines and permitted transitions for each aggregate; identify terminal, retryable and UNKNOWN_OUTCOME states.
- A-03: Define immutable snapshot schemas and versioning for plan price, discount, entitlement, commission rate, AI model price and merchant agreement.
- A-04: Define canonical money contract: ISO currency code, integer minor units, display denomination, conversion rate/version and rounding rules. Toman display must map exactly to canonical IRR; never encode IRT as a standard ISO code.
- A-05: Define domain ownership and prohibit cross-domain balance netting without an explicit, audited settlement contract.

**Acceptance:** Every state transition has an owner, preconditions, durable evidence, idempotency rule and recovery path. No unresolved decision is represented as a production default.

### EPIC B — Shared financial persistence, audit and tenant controls
**Priority:** P1 | **Depends on:** EPIC A

- B-01: Inventory existing schema/migrations and map each required aggregate to its authoritative table and owner.
- B-02: Design subscription/invoice/payment/refund persistence with unique idempotency keys and immutable provider event evidence.
- B-03: Design AI reservation, usage, provider-cost and reconciliation persistence independently from subscription and commission.
- B-04: Preserve commission ledger ownership; add only the missing linked references and reconciliation projections required by approved contracts.
- B-05: Add transaction-scoped tenant enforcement, RLS policies, least-privilege grants and platform-only operation boundaries.
- B-06: Define append-only audit evidence, correlation IDs, actor identity, policy version and timestamp source.
- B-07: Define backup, restore, retention, privacy deletion/retention conflict and disaster recovery procedures.

**Acceptance:** Migration review proves forward/backward safety; tenant-negative tests prove no cross-tenant access; duplicate writes are rejected or return the original result; restore/reconstruction tests preserve ledger integrity. Schema-presence checks alone are insufficient.

### EPIC C — Subscription billing completion
**Priority:** P2 | **Depends on:** EPIC A, B and DEC-FIN-05/06/10

- C-01: Version and approve the four-plan catalog and entitlement sets; keep unapproved prices unpublished.
- C-02: Complete subscription migrations, repository wiring and transaction boundaries.
- C-03: Mount tenant-authenticated subscription APIs with explicit membership and permission checks.
- C-04: Implement invoice issuance from immutable plan/discount/tax snapshots.
- C-05: Define provider-neutral payment interface and verified provider event adapter; no provider selection or connection is implied here.
- C-06: Implement idempotent webhook/event ingestion, signature verification, replay defense and event-to-invoice reconciliation.
- C-07: Implement renewal, retry/dunning, grace, expiry, cancellation and proration state transitions.
- C-08: Complete refund workflow from approval through provider handoff and reconciliation.
- C-09: Ensure expiry restricts paid features without deleting store data; define read/export and reinstatement behavior.
- C-10: Implement durable scheduler/outbox processing only after separate activation authorization.

**Acceptance:** No paid entitlement without verified payment; no duplicate invoice/payment effect; expired subscriptions preserve store data; refund and renewal failure states are deterministic and recoverable; all tenant APIs enforce membership.

### EPIC D — AI usage quota and cost accounting
**Priority:** P3 | **Depends on:** EPIC A, B and DEC-FIN-07/08; provider choice and cost evidence are prerequisites

- D-01: Define billable usage dimensions (provider, model, input/output units, tool calls, currency, request/tenant/store, plan and price version).
- D-02: Implement atomic quota reservation before billable execution, with concurrency-safe limits.
- D-03: Capture provider request identifiers and raw/normalized usage evidence without storing unnecessary sensitive content.
- D-04: Commit usage exactly once after a determinable outcome; release reservations only when non-billable outcome is proven.
- D-05: Preserve UNKNOWN_OUTCOME for ambiguous external handoffs; quarantine for reconciliation rather than blind retry.
- D-06: Import provider billing/usage records through a controlled adapter and map them to internal request/tenant records.
- D-07: Implement model/provider price schedule registry with effective dates and immutable pricing snapshots.
- D-08: Reconcile internal usage to provider charges; report missing, duplicate, late and mismatched records.
- D-09: Establish plan quotas and overage behavior only after measured benchmark and margin analysis.

**Acceptance:** Concurrent requests cannot overspend quota; duplicate callbacks do not duplicate charges; every usage/cost row traces to tenant and request; ambiguous outcomes remain visible; reconciliation variance is measured and explainable.

### EPIC E — Commission and settlement completion
**Priority:** P4 | **Depends on:** EPIC A, B and DEC-FIN-01 through DEC-FIN-04/09

- E-01: Align order eligibility and attribution with the approved merchant agreement.
- E-02: Define normalized eligible amount and treatment of discounts, taxes, shipping, refunds and partial fulfillment.
- E-03: Establish authorized, versioned commission-rate provisioning with effective dates and audit trail.
- E-04: Preserve seller attestation of customer payment and database-owned receipt timestamp; prevent seller self-verification of platform settlement.
- E-05: Verify assessment idempotency and ledger posting under concurrent/replayed order events.
- E-06: Complete statement generation, dispute deadlines, evidence, adjustments, reversals and settlement reconciliation.
- E-07: Define platform finance approval, MFA freshness and separation-of-duties controls.
- E-08: Implement outbox consumer with leases, retries, dead-letter/quarantine, observability and manual recovery.
- E-09: If automatic suspension is approved, implement notice, grace, appeal, reinstatement and audited override before activation.

**Acceptance:** Assessment exactly matches approved eligibility/rate/basis snapshots; no duplicate posting; corrections are linked entries; only authorized platform finance actors can verify settlement; no automatic suspension occurs before explicit operational authorization.

### EPIC F — Cross-domain reporting and financial reconciliation
**Priority:** P5 | **Depends on:** EPICs B–E

- F-01: Define read-only consolidated reporting projections without merging domain ledgers.
- F-02: Reconcile subscription invoices/payments/refunds to subscription ledger and provider statements.
- F-03: Reconcile AI reservations/usage/cost to provider billing.
- F-04: Reconcile commission assessments/statements/settlements to commission ledger and payment evidence.
- F-05: Build exception queues for unmatched, duplicate, late, disputed and UNKNOWN_OUTCOME records.
- F-06: Define period close, correction, audit export and evidence retention procedures.

**Acceptance:** Each domain can be reconstructed independently; consolidated reporting totals reconcile to authoritative ledgers; exceptions cannot be silently suppressed or manually marked resolved without evidence.

### EPIC G — Security, reliability and operational readiness
**Priority:** P5 | **Depends on:** EPICs B–F

- G-01: Threat-model tenant isolation, finance roles, provider secrets, webhook endpoints and administrative actions.
- G-02: Test RLS and grants with cross-tenant negative cases, not just schema existence.
- G-03: Add failure injection for database outage, provider timeout, duplicate webhook, out-of-order event, worker crash and lease expiry.
- G-04: Add operational dashboards, alert thresholds, structured audit logs and incident runbooks.
- G-05: Validate backup restore, key rotation, secret revocation and disaster recovery.
- G-06: Define support/finance escalation for disputed charges, unknown outcomes, quota exhaustion and suspension appeals.

**Acceptance:** Security and recovery tests pass on the exact candidate commit; operational owners can detect, pause, reconcile and recover each financial workflow without editing posted ledger history.

### EPIC H — Exact-head acceptance and release gate
**Priority:** Final | **Depends on:** All prior epics

- H-01: Run unit, contract, migration, PostgreSQL integration, concurrency, replay and failure-injection suites.
- H-02: Run tenant-isolation and authorization matrix.
- H-03: Run end-to-end subscription purchase/renewal/expiry/refund scenarios in a non-production test environment.
- H-04: Run AI quota reservation, usage commit, provider-cost reconciliation and UNKNOWN_OUTCOME scenarios using explicitly authorized test credentials/budget.
- H-05: Run commission receipt, assessment, dispute, adjustment, settlement and outbox scenarios.
- H-06: Produce an exact-commit evidence manifest with workflow IDs, results, environment and artifact links.
- H-07: Obtain legal/accounting review and independent integrated technical audit.
- H-08: Obtain separate Founder approvals for provider connection, paid tests, worker activation, financial activation, merge, release and deployment.

**Acceptance:** All release-blocking gates in RINOVYX-FIN-READINESS-001 pass, evidence is tied to the exact candidate SHA, and each required authorization is recorded independently.

## 4. Suggested execution waves

| Wave | Work | Exit condition |
|---|---|---|
| W0 | Decisions and contracts (A + decision register) | P0 decisions resolved or explicitly scoped out |
| W1 | Persistence, tenant security, audit (B) | Migration and security design accepted |
| W2 | Subscription completion (C) | Non-production billing lifecycle passes |
| W3 | AI metering/cost (D) | Usage and provider reconciliation pass |
| W4 | Commission completion (E) | Eligibility, ledger, settlement and recovery pass |
| W5 | Cross-domain reporting + operations (F + G) | Reconciliation and operational readiness pass |
| W6 | Exact-head acceptance (H) | All evidence and separate approvals complete |

Waves may overlap only where dependencies are satisfied and domain ownership remains clear. They are not calendar estimates.

## 5. Prohibited shortcuts

- Do not treat an approved design price as permission to publish or charge it.
- Do not infer all-sales commission from a campaign-only implementation.
- Do not call gross order total “net sales” without normalized components.
- Do not treat model execution as proof of quota reservation or cost accounting.
- Do not grant entitlement based solely on a client redirect or unverified provider callback.
- Do not auto-retry UNKNOWN_OUTCOME.
- Do not activate the 24-hour suspension outbox consumer before its own approval gate.
- Do not combine subscription, AI and commission balances into one mutable balance.
- Do not claim readiness from tests on an older commit or from test-source presence.
- Do not merge, publish, release or deploy based on this backlog.

## 6. Immediate next work

The Founder policy decisions DEC-FIN-01 through DEC-FIN-10 and DEC-SEC-01 are now recorded. The next safe task is technical contract closure and evidence-backed implementation planning; unresolved numeric/commercial inputs and external legal review remain explicit blockers. No implementation permission is implied.

**Disposition: PLANNING BASELINE ONLY — NO IMPLEMENTATION AUTHORIZATION.**


## 2.2 DEC-FIN-05 preparation status — superseded by Founder approval on 2026-12-10

The Founder has approved the policy scope recorded in section 2.3. Fine-grained retry timestamps, trial eligibility/card requirement, proration and detailed refund rules remain unresolved.

The current subscription implementation is a dormant domain foundation, not an operational billing service. No migration, API wiring, invoice issuance, provider integration, payment collection, refund execution, scheduler/worker activation or paid entitlement enforcement is authorized by this preparation.


## 2.3 Founder decision record — DEC-FIN-05 (2026-12-10)

Founder approved the stated subscription-lifecycle policy scope: 7-day trial; explicit store consent for renewal; failed-payment handling with 7-day grace; cancellation, plan changes and expiry; preservation of store data after expiry with paid-feature restriction only; no automatic trial-to-paid conversion; hold UNKNOWN_OUTCOME until resolved; and continued access through the paid-through date after cancellation.

This is policy/design approval only. Exact retry timestamps, trial eligibility/card requirement, proration and detailed refund rules remain unresolved. No implementation, migration, provider connection, collection, refund execution, worker/scheduler activation, financial activation, publication, merge, release or deployment is authorized.


## 2.4 Founder decision record — DEC-FIN-07 (2026-12-10)

Founder approved the V0.1 AI quota policy: finite plan-specific monthly AI Credits; model-aware, versioned conversion based on measured processing cost; atomic reservation before provider handoff; exactly-once usage settlement; UNKNOWN_OUTCOME reservations held until reconciled; stop new billable AI work at exhaustion while preserving non-AI features and store data; no carryover, automatic overage or automatic top-up; and separate subscription, AI usage and provider-cost records.

Numeric plan quotas, per-request/concurrency limits and any additional-credit price remain pending cost benchmarks. This approval is policy/design only and does not authorize provider connection, paid benchmarking, code changes, migrations, quota enforcement, financial activation, publication, merge, release or deployment.


## 2.5 Founder decision record — DEC-FIN-08 (2026-12-10)

**Status: APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approved the AI failure and recovery policy: independent traceable logical request identity; atomic credit reservation before provider handoff; preservation of UNKNOWN_OUTCOME and its reservation until evidence-based resolution; no blind re-execution; at-most-once usage settlement; retries only with proof of non-execution or a valid provider idempotency guarantee; and auditable attempts, errors, corrections and linked financial events.

Implementation dependencies: provider-specific idempotency semantics, reconciliation evidence interfaces, operational thresholds and retention details must be validated before implementation planning is finalized.

No provider connection, paid test, code change, migration, worker/scheduler activation, quota enforcement, financial activation, publication, merge, release or deployment is authorized by this decision.


## 2.6 Security policy proposal — DEC-SEC-01 (2026-12-10)

**Status: FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY.** The separate policy is registered at `docs/architecture/RINOVYX-DEC-SEC-01-FINANCIAL-SECURITY-TENANT-ISOLATION-POLICY-001.md`; security assurance and all production acceptance gates remain open.

Scope includes server-derived tenant context, deny-by-default authorization, repository and database isolation, RLS/grant verification, least-privilege boundaries between Subscription/AI Usage/Commission, privileged platform-finance controls, webhook authenticity and replay protection, secret management, data minimization, audit logging, incident response and mandatory production security acceptance gates.

Existing evidence includes authenticated principal/membership checks, transaction-scoped tenant context, tenant-scoped queries, receipt-table RLS/immutability and separated platform-finance permissions/MFA. Full RLS/grant verification, negative cross-tenant tests, pooled-connection isolation, backup/restore validation and independent security assurance remain unproven.

**Identifier integrity:** DEC-FIN-09 is already reserved in the P0 register for the separate 24-hour commission-payment enforcement decision. This security proposal therefore uses DEC-SEC-01 and does not renumber or overwrite DEC-FIN-09.

No implementation, role/grant/RLS change, secret provisioning, provider connection, production exposure, worker activation, publication, merge, release or deployment is authorized.


## 2.7 Founder decision record — DEC-SEC-01 (2026-12-10)

**Status: APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approved the V0.1 financial security, tenant isolation, access control and sensitive-data protection policy. Access must derive from authenticated identity, active membership and least privilege. Tenant isolation must be enforced at application, repository and database layers and demonstrated through negative tests. Subscription, AI Usage and Commission retain separate access and financial-operation boundaries. Privileged operations and financial corrections must be auditable.

Mandatory production acceptance evidence remains outstanding. No code change, migration, RLS/grant modification, provider connection, live-data access, publication or operational activation is authorized.


## 2.8 DEC-FIN-09 proposal — commission overdue and enforcement (2026-12-10)

**Status: FOUNDER APPROVED (2026-12-10) — POLICY ONLY.** Proposal registered at `docs/architecture/RINOVYX-DEC-FIN-09-COMMISSION-OVERDUE-ENFORCEMENT-POLICY-001.md`.

**FOUNDER APPROVED:** preserve the 24-hour due time calculated from the database-owned seller customer-payment receipt timestamp; after expiry, move the valid obligation to an overdue manual finance-review queue. No automatic store suspension in V0.1. A dispute pauses enforcement for the disputed amount; payment submission or an ambiguous transfer is not settlement; only trusted verification settles an obligation. Any future restriction requires separate Founder decision and operational authorization, evidence-backed review, notice, appeal, proportionate scope and tested reinstatement.

Existing outbox insertion is dormant and does not establish an active worker. No worker activation, automatic suspension, payment-provider connection, money movement, code change, migration, publication or deployment is authorized.


Founder approved DEC-FIN-09 on 2026-12-10 as policy/design only. No worker activation, automatic suspension, provider connection, money movement, code change, migration, publication, merge, release or deployment is authorized.


## DEC-FIN-10 — legal, tax, invoice and merchant-contract readiness (P0 decision gate)

**Status: FOUNDER APPROVED — POLICY ONLY; WRITTEN LEGAL/ACCOUNTING REVIEW REQUIRED.** Policy document: `docs/architecture/RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-POLICY-001.md`. Legal/tax applicability remains NOT VERIFIED.

Required before commercial publication/financial activation: confirm legal operating entity and taxpayer status; review Persian platform terms, subscription terms, store commission agreement and privacy/data-processing terms; determine the legal supplier and invoice issuer for platform subscriptions, platform commission and store-to-customer sales separately; verify current Iranian electronic-invoicing/VAT obligations and approved integration route; confirm consumer/e-commerce disclosures and payment-acquiring terms; define counsel-approved record-retention schedule. Keep statutory tax invoice evidence distinct from payment evidence. No statutory invoice issuance on behalf of stores, tax-system integration, custody/escrow/split settlement, billing activation or publication without separate legal review and authorization.


## DEC-FIN-10 disposition — FOUNDER APPROVED (2026-12-10), POLICY ONLY

Founder approved the six legal/tax/invoicing policy defaults in `RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-POLICY-001.md`. Treat the policy decision as resolved for architecture planning, but retain the mandatory written Iranian legal/accounting review as a hard pre-publication and pre-financial-activation gate. The legal/tax status itself is not certified. No tax-system integration, statutory invoice issuance, collection, money movement, code, migration, publication, merge or deployment is authorized.

## 14. Financial contract closure artifact — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-FINANCIAL-CONTRACT-CLOSURE-001.md` (ID: `RINOVYX-FIN-CONTRACT-CLOSURE-001`).

The artifact consolidates the approved currency/denomination boundary, order amount decomposition, net-merchandise commission basis, agreement snapshots, separate financial-domain ledgers, invoice/payment ownership, append-only corrections and exact-HEAD acceptance gates.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. The document records repository mismatches and work packages; it does not authorize code, migrations, provider connections, paid tests, financial operations, invoice issuance, worker activation, publication, merge, release or deployment.


## 15. Order financial data contract — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-DATA-CONTRACT-001.md` (ID: `RINOVYX-ORDER-FIN-DATA-001`).

Scope includes immutable order financial snapshots, canonical IRR/toman representation, merchandise line decomposition, deterministic discount allocation, separately typed tax/shipping/other charges, full-payment receipt semantics for V0.1, net-merchandise commission basis, component refund/chargeback allocation, append-only correction, tenant isolation and exact acceptance tests.

**Current repository mismatch:** migration 026 stores subtotal and total as equal and lacks independent discount/tax/shipping components; migration 041 accepts seller full-payment attestation equal to complete order total; commission assessment currently uses `total_minor_units`. Therefore DEC-FIN-02 compliance is NOT established in runtime.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. Partial customer payments remain out of V0.1 scope. No code, migration, provider, paid test, financial operation or activation is authorized.

## 16. Financial ledger domain contract — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-FINANCIAL-LEDGER-DOMAIN-CONTRACT-001.md` (ID: `RINOVYX-FIN-LEDGER-CONTRACT-001`).

Defines independent Subscription, AI customer-usage, AI provider-cost and Commission ledger ownership; common immutable event envelope; posting/idempotency and reconstruction invariants; UNKNOWN_OUTCOME handling; reconciliation matrix; append-only corrections; tenant isolation; exact-HEAD acceptance evidence; and safe implementation dependencies.

**Current repository status:** commission-specific ledger foundation exists. Separate operational Subscription and AI ledgers and complete cross-domain reconciliation are NOT IMPLEMENTED / NOT PROVEN.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No code, migration, database role/RLS change, provider connection, paid test, financial operation or activation is authorized.

## 17. Subscription billing contract — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001.md` (ID: `RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001`).

Defines offer/version snapshots, subscription lifecycle, seven-day trial with no auto-conversion, seven-day failed-payment grace, cancellation at paid-period end, feature-only expiry, invoice/payment trust boundary, idempotency, UNKNOWN_OUTCOME, refunds, entitlement separation, tenant security, reconciliation and exact acceptance tests.

The approved DEC-FIN-05 rules are reflected; unresolved trial eligibility, retry cadence, grace feature matrix, proration, provider and legal invoice inputs remain explicit blockers.

**Current repository status:** subscription domain code foundation exists, but plans remain draft; subscription persistence migrations, authenticated API wiring, invoice issuance, trusted provider adapter, refund execution and scheduled renewal/grace/expiry workers are not proven operational. Customer billing and paid entitlement activation remain NOT READY / NOT AUTHORIZED.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No code, migration, provider, invoice, payment, refund, worker or activation is authorized.

## 18. AI usage, quota and provider-cost contract — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-AI-USAGE-COST-CONTRACT-001.md`.

Defines separate customer AI usage and provider-cost records; model-aware credit conversion; finite monthly allowance; atomic reservation before provider handoff; exactly-once settlement; UNKNOWN_OUTCOME retention; evidence-based release/retry; raw provider usage and immutable price snapshots; cost reconciliation; quota exhaustion; tenant isolation and acceptance tests.

DEC-FIN-07/08 are policy-approved. Numeric allowances, per-request caps, concurrency ceilings, model/provider price schedules and actual unit economics remain open pending authorized benchmarks. The 8%/25%/75% economic targets are planning targets only.

**Current repository status:** no dedicated AI usage ledger, atomic quota reservation repository, metering registry, provider usage/cost import, cost repository, authenticated usage API or durable reconciliation worker is proven operational.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No provider, paid benchmark, code, migration, quota enforcement, worker or activation is authorized.

## 19. Integrated financial acceptance traceability — FIN-010 R0.2.0

Updated `docs/architecture/FIN-010-RINOVYX-FINANCIAL-ACCEPTANCE-VERIFICATION.md` with integrated invariants and exact-HEAD evidence gates across Order, Subscription, AI Usage/Cost, Commission and the four-domain ledger model.

Current acceptance disposition remains:
- Order amount decomposition / commission basis: NOT IMPLEMENTED / NOT TESTED.
- Subscription end-to-end billing: NOT PROVEN.
- AI quota/metering/provider-cost reconciliation: NOT IMPLEMENTED / NOT PROVEN.
- Separate operational Subscription and AI ledgers: NOT IMPLEMENTED / NOT PROVEN.
- Iran legal/accounting sign-off: NOT RECEIVED / NOT VERIFIED.
- Exact-current-HEAD financial acceptance: NOT RUN / NOT ESTABLISHED.

Design completion must not be reported as runtime readiness. Release remains on HOLD.


## 20. Financial implementation blueprint — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-FINANCIAL-IMPLEMENTATION-BLUEPRINT-001.md` (ID: `RINOVYX-FIN-IMPLEMENTATION-BLUEPRINT-001`).

The blueprint defines bounded-context ownership for Order, Subscription, AI Usage, AI Provider Cost and Commission; shared tenant/money/audit foundations; dependency graph; logical persistence responsibilities; transaction/idempotency and UNKNOWN_OUTCOME rules; API/permission surface; additive migration/backfill/shadow-read/cutover strategy; rollback and recovery; security and exact-HEAD verification matrix; legal/commercial gates.

**Implementation sequence:** baseline inventory → canonical money and tenant/security → order financial decomposition → commission-basis alignment → shared audit/event envelope → subscription → AI usage → provider-cost reconciliation → operational recovery/read models → exact-HEAD acceptance/legal review → separately authorized activation.

**Current blockers remain:** order component decomposition; subscription end-to-end persistence/API/invoice/provider/worker; AI usage ledger/reservation and provider-cost reconciliation; numeric commission rate; full RLS/grant and restore evidence; dormant workers; written Iran legal/accounting sign-off; exact-current-HEAD acceptance.

**Disposition:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No code, migration, provider, paid test, worker, billing, financial operation, publication, merge, release or deployment is authorized. PR #177 must remain Draft/Open/Not Merged.


## 21. Financial migration dependency map — R0.1.0

Registered read-only design artifact: `docs/architecture/RINOVYX-FINANCIAL-MIGRATION-DEPENDENCY-MAP-001.md` (ID: `RINOVYX-FIN-MIGRATION-MAP-001`).

The map records the verified migration chain for Orders, Commission, payment receipts and dormant outbox, plus the absence of executable Subscription and AI Usage/Provider Cost migrations in the reviewed tree. It identifies the current order-total/commission-basis mismatch and maps the required migration waves.

**Inventory issue:** two migration files share prefix 030; the explicit `db:migrate:check` script does not list the lead-conversion migration. Migration-runner duplicate-version/order semantics and applied migration history require verification before any migration work. This is a validation risk, not a claim that a live database migration has failed.

**Disposition:** READ-ONLY INVENTORY AND DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No migration, code, schema, grant/RLS, provider, worker or financial activation is authorized.


### 21.1 Migration prefix 030 — runner evidence clarification

The pinned dependency is `node-pg-migrate@7.6.1`. Its exact upstream source sorts migrations by parsed numeric prefix and then by migration name when prefixes are equal. The two 030 filenames therefore have a deterministic lexical order in this pinned version; no duplicate migration-name collision or live database failure is established.

The remaining verified gap is that `db:migrate:check` omits syntax-checking `030_rinovyx_lead_conversion_tracking.cjs`, while CI's migration-up command loads the migration directory. Keep filenames stable; verify the applied migration history in a controlled non-production database and add the omitted syntax check only with separate implementation authorization.


## 22. Order financial snapshot schema design — R0.1.0

Registered logical schema artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-SCHEMA-DESIGN-001.md` (ID: `RINOVYX-ORDER-FIN-SCHEMA-DESIGN-001`).

The proposal introduces an immutable financial snapshot for each confirmed order, item-level deterministic merchandise discount allocations, and typed tax/shipping/other charge components. It keeps existing order columns as legacy compatibility during staged rollout. Receipt validation consumes full customer payable; commission assessment consumes net merchandise only.

Historical orders without sufficient source evidence are classified as LEGACY_UNRECONSTRUCTABLE, not assigned invented zero components. Backfill, shadow calculation, receipt cutover and commission cutover each have independent acceptance gates.

**Disposition:** DRAFT — SCHEMA DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No SQL migration, code, backfill, RLS/grant change, provider, worker or financial activation is authorized.


## 23. Order financial schema migration plan — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-MIGRATION-PLAN-001.md` (ID: `RINOVYX-ORDER-FIN-MIGRATION-PLAN-001`).

The plan defines logical migration units for immutable order financial snapshots, merchandise-line evidence, deterministic discount allocations, typed charge components, integrity/immutability controls and tenant security. It sequences the work through exact-HEAD inventory, additive expand, security/integrity controls, evidence-based backfill dry run, side-effect-free shadow calculation, separately authorized receipt cutover, separately authorized commission cutover and eventual legacy contract retirement.

It explicitly preserves legacy order/receipt/assessment/ledger history; classifies unsupported historical rows as LEGACY_UNRECONSTRUCTABLE rather than inventing zero-valued tax/shipping/discount components; requires full migration syntax-check coverage (including both prefix-030 files), exact runner and applied-history evidence, PostgreSQL/RLS/grant/concurrency/restore tests, and exact-HEAD acceptance. Feature controls start disabled; receipt and commission cutovers have independent gates.

**Baseline reviewed:** PR #177 head `0e9d363239c9015041f3314069f66ca4e6e0fa79`. Refresh and reconcile exact HEAD before any implementation use.

**Disposition:** DRAFT — MIGRATION DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION. No SQL migration, code, backfill, database operation, role/grant/RLS change, receipt/commission runtime change, provider, worker, billing, financial operation, publication, merge, release or deployment is authorized. PR #177 must remain Draft/Open/Not Merged.


## 24. Order financial PostgreSQL test specification — R0.1.0

Registered test-design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-POSTGRESQL-TEST-SPEC-001.md` (ID: `RINOVYX-ORDER-FIN-PG-TEST-SPEC-001`).

The specification converts the migration plan acceptance matrix into explicit PostgreSQL scenarios and expected outcomes across migration integrity, snapshot lifecycle, arithmetic/discount allocation, historical classification, full-payable receipt validation, net-merchandise commission, tenant RLS/grants, concurrency/idempotency and recovery/restore. It defines synthetic fixture classes, exact-HEAD pass semantics and a reproducible evidence-report template.

Critical controls include explicit-zero versus missing-evidence distinction, no fabricated historical components, immutable financial history, real-role RLS/pooled-connection tests, no duplicate financial effects, UNKNOWN_OUTCOME handling and side-effect-free shadow mode. Receipt and commission runtime suites remain independently gated.

**Baseline:** PR #177 head `5dc9c9b5aa88cf618e71a3c614bbd183c96a7666` before this test-spec documentation commit. Refresh exact HEAD before any future implementation or acceptance work.

**Disposition:** DRAFT — TEST DESIGN ONLY — NOT EXECUTED / NOT APPROVED FOR IMPLEMENTATION. No test code, SQL, migration, backfill, database/security change, receipt/commission runtime change, provider, paid test, worker, billing, financial operation, publication, merge, release or deployment is authorized. PR #177 must remain Draft/Open/Not Merged.


## 25. Order financial reconciliation and backfill protocol — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-RECONCILIATION-BACKFILL-PROTOCOL-001.md` (ID: `RINOVYX-ORDER-FIN-RECON-BACKFILL-001`).

The protocol defines a fact-specific source-of-truth hierarchy, evidence grades and provenance envelope; deterministic per-order classifications (`RECONSTRUCTABLE_COMPLETE`, `RECONSTRUCTABLE_WITH_REVIEW`, `LEGACY_UNRECONSTRUCTABLE`, `CONFLICTED`, `NON_FINANCIAL_OR_DRAFT`, `DUPLICATE_OR_SUPERSEDED`); exact currency and financial reconciliation equations; anomaly codes; read-only dry-run lifecycle, watermark/checkpoint and repeatability controls; exception ownership; and a separately gated additive/idempotent future backfill with recovery, security and segregation-of-duties controls.

The protocol prohibits inferring missing zero values, applying current prices/tax/rates retroactively, relabeling legacy total as net merchandise, treating seller attestation as provider verification, rewriting posted history, or creating financial postings during reconciliation/backfill. Existing receipt and commission cutovers remain independent gates.

**Disposition:** DRAFT — RECONCILIATION DESIGN ONLY — NOT APPROVED FOR EXECUTION. No production data read, dry-run, SQL, code, migration, backfill, financial posting, RLS/grant change, provider, worker, billing, receipt/commission cutover, publication, merge, release or deployment is authorized.


## 26. Order financial reconciliation report and evidence schema — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-RECONCILIATION-REPORT-SCHEMA-001.md` (ID: `RINOVYX-ORDER-FIN-RECON-REPORT-SCHEMA-001`).

The report contract defines an immutable run manifest, source inventory, evidence index, one result row per in-scope order, exception register, tenant/currency summaries, global control totals, reviewer sign-offs and an integrity manifest. It requires exact commit/schema/migration/ruleset/watermark provenance, canonical serialization and deterministic hashes, explicit UNKNOWN versus KNOWN_ZERO values, currency-separated totals, minimized sensitive data and zero financial side effects.

It is subordinate to the reconciliation/backfill protocol and defines no executable schema or payload. Report generation, production reads, dry-run, backfill and all financial cutovers remain separately gated.

**Disposition:** DRAFT — REPORT CONTRACT DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION OR EXECUTION.


## 27. Order financial reconciliation synthetic scenario matrix — R0.1.0

Registered design artifact: `docs/architecture/RINOVYX-ORDER-FINANCIAL-RECONCILIATION-SCENARIO-MATRIX-001.md` (ID: `RINOVYX-ORDER-FIN-RECON-SCENARIOS-001`).

The matrix defines 46 synthetic scenarios covering complete and incomplete order evidence, missing-vs-zero components, discounts, tax/shipping, legacy aggregate-only records, arithmetic conflicts, receipts/partial payments/duplicates, campaign attribution, agreement timing, refunds, chargebacks, cancellation, duplicate orders, currency and exact IRR/toman conversion, deterministic reruns, stale source, crash/recovery, failed reads, cross-tenant references, existing ledger discrepancies, receipt evidence grade and permission denial. Each scenario has expected classification, receipt/commission behavior and required assertion mapping to existing PG-* test groups.

All examples are synthetic; no test has been executed. The matrix is a test-design specification only and authorizes no code, SQL, migration, data access, test execution, backfill, financial posting, provider, worker or cutover.

**Disposition:** DRAFT — SYNTHETIC TEST DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION OR EXECUTION.


## 28. Financial reconciliation acceptance and Go/No-Go framework — R0.1.0

Registered governance artifact: `docs/architecture/RINOVYX-FINANCIAL-RECONCILIATION-ACCEPTANCE-GO-NO-GO-FRAMEWORK-001.md` (ID: `RINOVYX-FIN-RECON-GONOGO-001`).

Defines scoped GO / CONDITIONAL GO / NO-GO / HOLD / ABORT decisions and separate gates G0–G8: design baseline, implementation readiness, synthetic test readiness, non-production implementation/tests, read-only reconciliation dry-run, additive backfill, receipt consumer cutover, commission consumer cutover and customer financial activation. Includes gate-specific evidence, hard-stop conditions, severity, immutable decision record, revalidation/expiry rules and current HOLD/NO-GO disposition.

No test, production data access, implementation, migration, backfill, financial posting, provider, worker, cutover or customer billing is authorized by this framework.

**Disposition:** DRAFT — GOVERNANCE / ACCEPTANCE DESIGN ONLY — NOT APPROVED FOR EXECUTION.


## 29. Financial implementation work package — R0.1.0

Registered planning artifact: `docs/architecture/RINOVYX-FINANCIAL-IMPLEMENTATION-WORK-PACKAGE-001.md` (ID: `RINOVYX-FIN-IMPLEMENTATION-WORK-PACKAGE-001`).

Defines WP-00..WP-12: exact-head inventory; contract/ownership closure; shared money, tenant, audit and idempotency foundations; order financial snapshot; historical reconciliation; commission shadow; receipt cutover; commission cutover; subscription persistence/lifecycle; AI customer usage/quota ledger; AI provider-cost reconciliation; cross-domain read models/recovery; exact-head integrated acceptance. Includes dependencies, target ownership areas, deliverables, acceptance criteria, segregation of duties, authorization matrix and completion report template.

The artifact is planning-only. It authorizes no implementation, migration, data access, test execution, backfill, financial posting, provider, worker, cutover, billing or release.

**Disposition:** DRAFT — IMPLEMENTATION PLANNING ONLY — NOT APPROVED FOR EXECUTION.


## 30. Financial implementation execution sequence — R0.1.0

Registered sequencing artifact: `docs/architecture/RINOVYX-FINANCIAL-IMPLEMENTATION-EXECUTION-SEQUENCE-001.md` (ID: `RINOVYX-FIN-IMPLEMENTATION-SEQUENCE-001`).

Defines S00–S13 as an evidence-gated execution sequence: exact-head inventory; contract closure; shared safety foundations; order snapshot; reconciliation dry-run; commission shadow; non-production backfill rehearsal; receipt readiness; commission readiness; subscription; AI usage/quota; AI provider-cost reconciliation; cross-domain operations/recovery; integrated exact-head acceptance. Includes task-level steps, dependencies, critical path, parallelization rules, evidence package structure, completion states and revalidation triggers.

This is sequencing design only. All stages remain planned/not executed and no implementation, tests, migration, data access, backfill, posting, provider, worker, cutover or billing is authorized.

**Disposition:** DRAFT — SEQUENCING / GOVERNANCE DESIGN ONLY — NOT APPROVED FOR EXECUTION.


## 31. Exact-head repository reality audit — R0.1.0

Registered read-only source audit: `docs/architecture/RINOVYX-EXACT-HEAD-REPOSITORY-REALITY-AUDIT-001.md` (ID: `RINOVYX-EXACT-HEAD-REPOSITORY-REALITY-AUDIT-001`, R0.1.0). Reviewed PR #177 exact head `909c574433696b5c9c6d8683d24bf7cb05e6483c`.

The audit confirms that order CRUD, seller payment receipts, campaign-attributed commission assessment/ledger/settlement, disputes/adjustments and tenant transaction/RLS foundations are present in the runtime path. It also records the material gaps: order totals still equal subtotal and do not model discounts/tax/shipping separately; commission assessment uses total as eligible net; no store-accepted versioned commission agreement workflow was found; 24-hour outbox work is dormant with manual suspension only; subscription source is not connected to API/provider/persistence migrations; AI usage quota and provider-cost ledgers are not present in runtime; Iran-specific IRR/toman conversion is not closed; migration syntax-check enumeration omits the second `030_` file.

Exact-head GitHub Actions CI #5098 and Browser E2E #1347 both completed successfully. The audit did not access production data, run tests or migrations, or change source code.

**Disposition:** NOT READY FOR CUSTOMER BILLING OR FINANCIAL ACTIVATION — RELEASE HOLD. This audit is source evidence only; every implementation, data, provider, worker, cutover, publication, merge, release and deployment gate remains separate. PR #177 must remain Open/Draft/Not Merged.


## 32. Order financial gap closure implementation specification — R0.1.0

Registered task-level specification: `docs/architecture/RINOVYX-ORDER-FIN-GAP-CLOSURE-001.md` (ID: `RINOVYX-ORDER-FIN-GAP-CLOSURE-001`, R0.1.0), pinned to reviewed PR #177 baseline `c4df84ab9cfd252f328fe22edb2b97f4fb8b6772`.

The specification translates the existing Order Financial Data Contract, snapshot schema design, migration plan, PostgreSQL test specification and reconciliation protocol into OFG-00..OFG-06. It maps exact source touchpoints in order creation/update, migration 026, receipt migration 041 and commission assessment; separates full customer payable from net-merchandise commission basis; and defines additive snapshot persistence, atomic confirmation, receipt shadow, commission shadow, historical classification, independent cutovers, 22 acceptance scenarios and stop conditions.

This is an implementation specification only. No code, SQL, migration, test execution, database access, backfill, RLS/grant change, receipt/commission runtime change, provider, worker, financial operation, publication, merge, release or deployment is authorized. All OFG work packages remain NOT STARTED / NOT EXECUTED pending separate Founder authorization.

**Disposition:** DRAFT — IMPLEMENTATION SPECIFICATION ONLY — NOT APPROVED FOR IMPLEMENTATION. PR #177 must remain Open/Draft/Not Merged.


## 33. OFG-00 exact-head inventory and execution readiness pack — R0.1.0

Registered read-only preparation artifact: `docs/architecture/RINOVYX-ORDER-FIN-OFG-00-001.md` (ID: `RINOVYX-ORDER-FIN-OFG-00-001`, R0.1.0). Preparation was pinned to PR #177 head `6184bf499d1df48fec7de5d1392c1c3b889b1b79`, base `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`. The exact-head tree contained 403 entries and 46 `.cjs` migrations; the inventory identifies two `030_` migration prefixes and specifies verification requirements for runner ordering and complete migration syntax coverage.

The pack defines source inventories for order writers, receipt/outbox, commission/ledger consumers, tenant/RLS and money boundaries, tests/CI, exact-head evidence, deliverables, stop conditions and the separate Founder authorization required before implementation. OFG-00 is PREPARED, NOT EXECUTED; OFG-01..06 remain NOT STARTED. No tests, migrations, database reads or production access were performed.

**Disposition:** DRAFT — READ-ONLY PREPARATION — NOT APPROVED FOR IMPLEMENTATION. PR #177 must remain Open/Draft/Not Merged.


## 34. OFG-00 exact-head execution report — R0.1.0

Registered `docs/architecture/RINOVYX-ORDER-FIN-OFG-00-EXECUTION-REPORT-001.md` (ID: `RINOVYX-ORDER-FIN-OFG-00-EXEC-001`, R0.1.0). Read-only inventory was executed against PR #177 exact HEAD `20d47d5eb6842ee7e2d4dce3fe6fa688e5c6cae9`, base `4bdc889671ea50de7f52c44bdd6e1557e67e37e3`; recursive tree 404 entries, not truncated. Exact-SHA CI #48442443685 and Browser E2E #48442443690 both succeeded.

Confirmed findings: order subtotal and total remain equal by schema and API; receipt uses legacy total as full-payment amount; commission assessment uses legacy total as eligible net merchandise; rate rules do not evidence the complete accepted-agreement workflow; dedicated receipt→commission PostgreSQL acceptance coverage is absent; no outbox worker module/script was found and the app role cannot read/transition the outbox; IRR/toman conversion snapshot remains open. The explicit `db:migrate:check` script omits `030_rinovyx_lead_conversion_tracking.cjs`, although the exact-head disposable PostgreSQL migration job succeeded.

OFG-00 is READ-ONLY EXECUTION COMPLETE — BOUNDED INVENTORY; implementation readiness remains HOLD because exhaustive coverage of every possible read-only/report/export consumer is not proven. OFG-01..OFG-06 were not executed. No source, SQL, migration, test, database, production, provider, worker, financial or release operation was performed by this review. PR #177 remains Open/Draft/Not Merged.



## 35. OFG-01 immutable order financial snapshot — IMPLEMENTED AND VERIFIED

Implementation report: `docs/architecture/RINOVYX-ORDER-FIN-OFG-01-IMPLEMENTATION-REPORT-001.md` (ID: `RINOVYX-ORDER-FIN-OFG-01-IMPL-001`, R0.2.0). Isolated implementation branch: `feature/rinovyx-ofg-01-financial-snapshot`. Verified code commit: `8dd1c57baea29a655e5d0e9351d646de0dd5e5f0`.

OFG-01 adds migration 047 and an immutable, tenant-scoped order financial snapshot. Order confirmation now inserts the legacy-subtotal-only snapshot in the same tenant transaction before the status transition. The new table alone has forced RLS and least-privilege `SELECT, INSERT` access for `infinyx_app`; update/delete are prohibited. A fixed-search-path definer validation trigger checks tenant context before reading the order. Existing tables' RLS/grants were not changed. Dedicated PostgreSQL integration coverage verifies tenant isolation, app-role grants, immutability, and the snapshot-before-confirmation invariant; existing direct-confirmation test fixtures now insert snapshots.

CI run #48444060942 completed successfully on the exact verified code commit. Typecheck, build, migration syntax validation, Node 22 unit/API tests, Node 24 security tests, PostgreSQL 16 disposable migration and RLS integration (6/6 test files), runtime/process checks, Keycloak/PostgreSQL interoperability and dependency audit all passed.

**Disposition:** OFG-01 IMPLEMENTED AND NON-PRODUCTION VERIFIED — NOT MERGED. No production data/backfill, provider, worker, billing, financial posting, cutover, release or deployment was performed or authorized. OFG-02 deterministic typed discount/tax/shipping/other-charge calculation remains the next implementation package and requires its own scope/authorization. Customer billing and financial activation remain on RELEASE HOLD. PR #177 remains Open/Draft/Not Merged.


## 36. OFG-02 deterministic order calculation — DESIGN COMPLETE / IMPLEMENTATION NOT AUTHORIZED

Design artifacts registered on `docs/rinovyx-ofg-02-design`:
- `RINOVYX-ORDER-FIN-OFG-02-DESIGN-001` — deterministic calculation architecture, currency/denomination boundary, largest-remainder discount allocation proposal, typed tax/shipping/other components, atomic confirmation, failure/recovery and open decisions.
- `RINOVYX-ORDER-FIN-OFG-02-TEST-SPEC-001` — 36 synthetic acceptance cases, property invariants, PostgreSQL/RLS/transaction/security/compatibility test design.
- `RINOVYX-ORDER-FIN-OFG-02-WORK-PACKAGE-001` — implementation sequence, prerequisites, stop conditions and separate Founder authorization matrix.

OFG-02 design explicitly preserves customer payable vs commission net-merchandise separation. It does not change receipt or commission readers. The current migration 026 equality constraint and migration 047 legacy-only validator require deliberate additive schema evolution before implementation. Canonical IRR/toman denomination, discount stacking, rounding, tax treatment, shipping evidence and other-charge allow-list remain open; no tax rate, price or denomination conversion is invented.

**Disposition:** ARCHITECTURE / TEST / IMPLEMENTATION PLANNING COMPLETE — NO CODE OR MIGRATION IMPLEMENTED — NO TESTS EXECUTED — IMPLEMENTATION NOT AUTHORIZED. OFG-01 remains verified on its isolated branch and unmerged. Customer billing and financial activation remain RELEASE HOLD. PR #177 remains Open/Draft/Not Merged.
