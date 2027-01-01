> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX Financial Implementation Work Package
**ID:** RINOVYX-FIN-IMPLEMENTATION-WORK-PACKAGE-001  
**Revision:** R0.1.0  
**Status:** DRAFT — IMPLEMENTATION PLANNING ONLY — NOT APPROVED FOR EXECUTION  
**Parent:** RINOVYX-FIN-IMPLEMENTATION-BLUEPRINT-001  
**Governance:** RINOVYX-FIN-RECON-GONOGO-001; FIN-010; PR #177  
**Baseline branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Baseline PR state observed before authoring:** #177 Open / Draft / Not Merged  
**Decision dependencies:** DEC-FIN-01..10; DEC-SEC-01

> This work package converts the accepted policy and registered design artifacts into an ordered implementation plan. It does not authorize code changes, SQL, migrations, grants/RLS changes, production or non-production data access, test execution, provider connections, paid tests, backfill, financial postings, worker/scheduler activation, customer billing, cutover, publication, merge, release or deployment. Each activity requires its own scoped authorization.

## 1. Executive disposition

The financial implementation must be delivered as separately owned bounded contexts, not as one shared billing module. The critical order is:

**exact baseline → money/tenant/audit foundations → order financial decomposition → evidence-backed reconciliation → commission shadow → receipt and commission cutovers (separate) → subscription and AI ledgers → provider-cost reconciliation → integrated operational acceptance → separately authorized activation.**

Subscription and AI work may proceed in parallel only after shared foundations and contracts are accepted. Provider-cost reconciliation follows AI usage metering and provider-specific authorization. Order decomposition is a hard prerequisite for commission-basis compliance.

**Current disposition: READY FOR IMPLEMENTATION PLANNING; NOT AUTHORIZED FOR IMPLEMENTATION.** Exact-head source inventory, implementation-level contract closure, tests and all operational permissions remain outstanding.

## 2. Rules for executing this work package

1. Re-fetch PR #177, branch HEAD, base SHA, repository tree, migration inventory, package lock and all referenced contracts immediately before any implementation request.
2. A changed HEAD invalidates path assumptions, migration assumptions and any prior exact-head acceptance evidence.
3. Every WP must have its own scope, owner, reviewer, output artifacts, acceptance evidence, dependencies and explicit permission record.
4. A technical approval, policy approval or document registration is not implementation permission.
5. Tests must run against the exact candidate SHA. Mock-only tests cannot prove PostgreSQL, RLS, grants, concurrency, transaction or recovery behavior.
6. Do not combine subscription, AI customer usage, AI provider cost and commission balances. Each domain owns its ledger, idempotency namespace and correction semantics.
7. Preserve historical financial evidence. Never rewrite or delete a posted ledger event, receipt, accepted order snapshot or financial audit record; corrections are linked append-only records.
8. Keep all workers, schedulers, providers, billing, cutover and customer-facing financial paths disabled until separately approved.
9. Unknown is not zero. Missing source components cannot be inferred as zero.
10. No work package can self-certify its own critical controls. Require independent review.

## 3. Work package map

| ID | Work package | Priority | Depends on | Output / exit |
|---|---|---:|---|---|
| WP-00 | Exact-head baseline and source inventory | P0 | None | Frozen source/migration/route/test manifest |
| WP-01 | Contract closure and ownership mapping | P0 | WP-00 | Traceable domain contracts and file ownership |
| WP-02 | Shared money, tenant, audit and idempotency foundations | P0 | WP-01 | Proven reusable primitives and PostgreSQL controls |
| WP-03 | Order financial snapshot and typed components | P0 | WP-02 | Immutable, complete order payable/commission-base snapshot |
| WP-04 | Historical classification and reconciliation | P0 | WP-03 | Evidence-backed report; explicit non-reconstructable rows |
| WP-05 | Commission shadow assessment | P0 | WP-03, WP-04 | Zero unexplained variance; no ledger posting |
| WP-06 | Seller receipt compatibility/cutover | P1 | WP-03, WP-05 | Full-payable receipt contract; separate approval |
| WP-07 | Commission assessment/ledger alignment | P1 | WP-05, WP-06 | Net-merchandise assessment; separate approval |
| WP-08 | Subscription persistence and lifecycle | P1 | WP-02 | Subscription-owned schema, invoice/payment/refund lifecycle |
| WP-09 | AI customer usage, quota and credit ledger | P1 | WP-02 | Atomic reservation and exactly-once usage settlement |
| WP-10 | AI provider-cost evidence and reconciliation | P1 | WP-09; provider contract | Independent provider-cost ledger and variance workflow |
| WP-11 | Cross-domain audit, recovery and read models | P1 | WP-02; WP-06..WP-10 | Read-only reporting, recovery and operational evidence |
| WP-12 | Exact-head integrated acceptance and activation readiness | P0 final | WP-00..WP-11 | Independent Go/No-Go evidence package; no activation implied |

P0 means critical path priority, not permission to begin. P1 indicates a downstream domain package. Sequencing may be refined after exact-head inventory, but dependencies cannot be bypassed.

## 4. Detailed work packages

### WP-00 — Exact-head baseline and source inventory

**Purpose:** eliminate stale path, schema and migration assumptions.

Tasks:
- Capture PR #177 head/base SHA, state and changed-file list.
- Enumerate source tree for order, commission, subscription, AI/agent, money, auth/tenant, audit, API routing and test modules.
- Enumerate every migration file recursively; capture file SHA, runner version/configuration and deterministic ordering.
- Verify both prefix-030 migration files are included in syntax/static checks; do not rename applied migrations.
- Inspect migration history and schema state only in a separately authorized non-production database; production reads require their own authorization.
- Inventory all readers/writers of orders, receipts, commission assessments, refunds, statements, subscription state, AI requests and financial events.
- Identify existing tests, route mounts, adapters, feature flags and dormant workers without assuming a file exists from an earlier branch.

Deliverables:
- exact-head source manifest;
- migration manifest and ordering report;
- reader/writer/consumer map;
- test and route inventory;
- list of stale or conflicting design assumptions.

Acceptance:
- all manifests refer to one exact SHA;
- no unexplained migration or schema drift;
- all known financial writers/readers have an owner;
- unknown code paths are explicitly marked unresolved, not guessed.

Stop if HEAD changes during inventory or any critical writer/consumer is unaccounted for.

### WP-01 — Contract closure and ownership mapping

**Purpose:** turn logical design into implementation-ready contracts before schema work.

Tasks:
- Map each contract field to current source, target owner, persistence, API boundary, event and test.
- Define canonical money representation: ISO currency code, exponent, integer minor units, original display denomination, conversion factor and conversion-rule version.
- Confirm IRR canonical storage and exact toman display conversion; never treat IRT as an ISO currency.
- Define event envelope, tenant/actor/correlation/causation references, idempotency scope and append-only correction model.
- Close order snapshot completeness, line discount allocation, tax/shipping/other charge typing and refund component allocation.
- Confirm separate ledgers for subscription, AI customer usage, AI provider cost and commission.
- Record unresolved commercial inputs (numeric commission rate, model/provider cost schedules and AI quota quantities) as explicit external inputs; do not invent values.

Deliverables:
- contract-to-code traceability matrix;
- domain ownership and dependency diagram;
- field-level money and event contract;
- unresolved decision register with accountable owner.

Acceptance:
- every financial field has one authoritative owner and currency/rounding rule;
- no shared mutable balance or ambiguous posting authority;
- all unresolved inputs have a named owner and block only the dependent capability.

### WP-02 — Shared money, tenant, audit and idempotency foundations

**Purpose:** establish common controls before financial domain writes.

Tasks:
- Verify authenticated principal, active tenant membership and least-privilege permission path.
- Define transaction-scoped tenant context and connection-pool cleanup behavior.
- Map tenant-owned tables to composite tenant foreign keys, RLS/FORCE RLS and explicit grants.
- Define actual database roles for app, platform-finance and migration/test execution; never infer protection from table presence.
- Define immutable financial audit envelope and append-only correction references.
- Define per-domain idempotency keys, logical request identity, attempt identity and UNKNOWN_OUTCOME state handling.
- Define safe retry only after proof of non-execution or a provider's documented idempotency guarantee.
- Define backup/restore, retention and evidence access boundaries.

Deliverables:
- security/data-access matrix;
- actual-role/RLS/grant test plan;
- shared audit/idempotency contracts;
- backup/restore acceptance plan.

Acceptance:
- positive and negative tenant tests pass using actual non-production roles;
- pooled connection cannot retain prior tenant context;
- audit and business transaction atomicity is proven;
- no cross-domain idempotency collision or shared balance exists.

Do not apply RLS, grants, roles or schema changes without separate authorization.

### WP-03 — Order financial snapshot and typed components

**Purpose:** make customer payable and commission base independently provable.

Tasks:
- Design/add (only after authorization) immutable snapshot header and child evidence.
- Preserve merchandise line snapshots and stable deterministic ordering.
- Allocate discounts deterministically; allocated sum must equal authorized discount exactly.
- Store typed tax, shipping and other payable components with provenance; explicit zero differs from missing.
- Store currency/exponent, display denomination, conversion and calculation-rule versions.
- Enforce arithmetic:
  - merchandise net = merchandise subtotal − allocated merchandise discount;
  - customer payable = merchandise net + tax + shipping + other payable components;
  - commission eligible base = merchandise net only.
- Enforce completeness state and one snapshot per confirmed order.
- Keep confirmed snapshots immutable; corrections are linked events.
- Preserve legacy columns and readers during additive rollout.

Deliverables:
- implementation-level schema/migration review;
- order snapshot persistence and service integration;
- arithmetic, immutability, lifecycle and tenant tests.

Acceptance:
- exact integer arithmetic and deterministic allocation;
- customer payable and commission base never conflated;
- incomplete historical/order data cannot be marked COMPLETE;
- order confirmation and audit record are atomic;
- no destructive legacy rewrite.

### WP-04 — Historical classification and reconciliation

**Purpose:** classify history without fabricating financial facts.

Tasks:
- Implement only after approved source hierarchy and report schema are frozen.
- Classify each order as RECONSTRUCTABLE_COMPLETE, RECONSTRUCTABLE_WITH_REVIEW, LEGACY_UNRECONSTRUCTABLE, CONFLICTED, NON_FINANCIAL_OR_DRAFT or DUPLICATE_OR_SUPERSEDED.
- Preserve UNKNOWN versus KNOWN_ZERO.
- Record source fingerprints, provenance, row counts, tenant/currency totals and deterministic report hashes.
- Use read-only dry-run first; no backfill during classification.
- Keep unresolved exceptions visible with owner and resolution state.

Deliverables:
- machine-readable reconciliation report;
- exception register;
- report integrity manifest and independent review.

Acceptance:
- 100% in-scope identity coverage as result, justified exclusion or explicit failed-to-read;
- 100% COMPLETE rows have source provenance;
- zero unexplained variance in the proposed write cohort;
- no cross-tenant reference, hidden exception or financial side effect.

Backfill requires a later, separate explicit Founder authorization with exact report hash and bounded scope.

### WP-05 — Commission shadow assessment

**Purpose:** validate net-merchandise commission without posting.

Tasks:
- Read only COMPLETE snapshot net merchandise amount.
- Preserve fulfilled-order, campaign-attribution, receipt and effective accepted versioned agreement gates.
- Compare shadow result against legacy calculation and categorize every difference.
- Validate rate version/effective time and immutable agreement evidence.
- Exercise full/partial refunds, cancellation, chargeback/dispute hold and append-only adjustments.
- Ensure shadow path cannot write ledger, statement, settlement or outbox financial action.

Deliverables:
- deterministic shadow report;
- scenario-to-test evidence;
- discrepancy and exception register.

Acceptance:
- no assessment without all eligibility evidence;
- zero unexplained difference for accepted cases;
- zero ledger postings from shadow path;
- no default or inferred commission rate.

### WP-06 — Seller receipt compatibility/cutover

**Purpose:** ensure seller receipt represents full customer payment, not commission base.

Tasks:
- Validate receipt against COMPLETE customer payable snapshot.
- Preserve database-owned receipt timestamp and immutable receipt evidence.
- Preserve seller attestation semantics; do not represent it as independent gateway settlement proof.
- Reject incomplete snapshot, wrong amount/currency/exponent, duplicate/conflicting receipt and untrusted client timestamp.
- Keep legacy receipt history immutable.
- Introduce disabled-by-default, explicitly scoped compatibility control only after separate approval.

Deliverables:
- receipt consumer contract and adapter;
- PostgreSQL integration/concurrency/security tests;
- rollback and forward-recovery plan.

Acceptance:
- full customer payable matching is exact;
- no receipt is inferred from commission amount or partial payment;
- duplicate/idempotency and tenant checks pass;
- cutover approval is separate from migration approval.

### WP-07 — Commission assessment and ledger alignment

**Purpose:** replace legacy total-based commission input with the approved net-merchandise basis.

Tasks:
- Use snapshot merchandise net, not total/customer payable.
- Preserve attribution, fulfillment, receipt and accepted agreement requirements.
- Validate immutable commission agreement versions and prospective-only rate changes.
- Preserve idempotent one-assessment-per-eligible-order behavior.
- Link refunds, reversals, disputes and adjustments to original ledger entries.
- Keep existing ledger append-only and commission-specific.
- Keep overdue handling as manual finance review; no automatic suspension in V0.1.

Deliverables:
- assessment service/repository alignment;
- commission-specific PostgreSQL and API tests;
- ledger reconciliation and manual operations runbook.

Acceptance:
- no legacy total-based calculation for new compliant assessments;
- no assessment without complete evidence;
- exactly-once posting and recovery proven;
- no auto-suspension or unapproved settlement action.

### WP-08 — Subscription persistence and lifecycle

**Purpose:** complete subscription as an independent financial domain.

Tasks:
- Reconcile existing `src/subscriptions/` contracts/adapters with schema draft and API routing at exact HEAD.
- Design versioned plan, price, discount and entitlement snapshots.
- Define subscription aggregate, billing periods, immutable invoice snapshots, payment attempts/events, refund workflow and subscription-only ledger/projection.
- Preserve trial, consent-based renewal, grace, cancellation and expiry policy.
- Verify payment event authenticity, replay handling, reconciliation and UNKNOWN_OUTCOME.
- Ensure entitlement activation depends on verified/reconciled payment state, never client redirect alone.
- Keep all plans and price catalog in draft until separate publication/activation permission.

Deliverables:
- contract-to-adapter mapping;
- migration design and RLS/grant plan;
- lifecycle transition and invoice/payment/refund tests;
- route integration plan and support runbook.

Acceptance:
- tenant isolation and immutable invoice snapshots;
- idempotent payment/refund state transitions;
- trial does not auto-convert without consent;
- unknown payment outcome remains held;
- no live provider, billing or invoice issuance without separate authorization.

### WP-09 — AI customer usage, quota and credit ledger

**Purpose:** account for customer AI consumption independently of provider cost.

Tasks:
- Define versioned monthly allowance grants per plan.
- Define request identity, pre-handoff atomic reservation, reservation lifecycle and exactly-once usage settlement.
- Capture measured model/token/unit dimensions and policy/price version.
- Define release only when non-execution is proven; UNKNOWN_OUTCOME keeps reservation held until reconciliation.
- Stop new billable requests at quota exhaustion; no automatic overage, carryover or top-up.
- Keep customer AI credit ledger separate from subscription and provider cost.
- Integrate with AI execution only through an explicit approved boundary; message sending remains seller-approved draft in V0.1.

Deliverables:
- AI usage contract and repository design;
- reservation/settlement persistence;
- concurrency, retry, timeout and UNKNOWN_OUTCOME tests;
- quota/usage audit report.

Acceptance:
- no provider handoff before successful reservation;
- one logical request settles at most once;
- ambiguous execution does not release credits prematurely;
- allowance numbers remain blocked pending benchmark/Founder decision;
- no AI provider execution or quota enforcement activation without separate approval.

### WP-10 — AI provider-cost evidence and reconciliation

**Purpose:** measure platform cost independently of customer credit accounting.

Tasks:
- Define provider account/model/region/price schedule version and effective period.
- Ingest provider usage/cost evidence only after provider and data-access authorization.
- Preserve raw provider evidence and normalized cost separately.
- Define currency, unit conversion, rounding and cost attribution to logical request/attempt.
- Reconcile estimated cost against provider statements; classify missing, late, duplicate and conflicting evidence.
- Define manual variance review; no silent overwrite of provider evidence.
- Derive actual AI unit economics only from measured data, not planning targets.

Deliverables:
- provider-cost contract and price registry design;
- ingestion/reconciliation adapter plan;
- variance and audit report.

Acceptance:
- cost evidence is traceable to provider source and attempt;
- model price schedule is versioned;
- duplicate/late records are idempotent;
- no fabricated cost or quota conversion;
- provider selection, connection and paid tests require separate authorization.

### WP-11 — Cross-domain audit, recovery and read models

**Purpose:** provide safe visibility without combining ledger authority.

Tasks:
- Build read-only projections across domain-specific ledgers.
- Preserve domain, currency, tenant and period dimensions; never net balances across domains or currencies.
- Define outbox/inbox monitoring and manual reconciliation queue; workers remain dormant.
- Define operational runbooks for crash, retry, stale data, failed read, duplicate, restore and unknown outcome.
- Validate backup/restore and point-in-time recovery.
- Define access-controlled evidence export and retention schedule after legal review.

Deliverables:
- read-only reporting contract;
- operational dashboard/alert specification;
- incident and recovery runbooks;
- restore evidence package.

Acceptance:
- read models cannot post or mutate authoritative ledgers;
- recovery does not duplicate effects;
- restored system reconciles with immutable evidence;
- no worker activation without separate approval.

### WP-12 — Exact-head integrated acceptance and activation readiness

**Purpose:** produce a release decision packet, not automatically release.

Tasks:
- Freeze exact candidate SHA and schema/migration fingerprint.
- Execute all approved test suites on actual PostgreSQL and actual roles.
- Run cross-domain tenant/security, concurrency, idempotency, crash/replay, backup/restore and ledger reconstruction tests.
- Reconcile Subscription, AI Usage, AI Provider Cost and Commission independently.
- Confirm legal/accounting written review for actual Iran entity, supplier identity, tax/invoice treatment, privacy and retention.
- Produce FIN-010 evidence report and Go/No-Go packet.
- Record every separate Founder permission still required.

Acceptance:
- zero Critical/High open findings;
- no unexplained financial variance;
- all exact-head tests pass;
- all actual-role tenant isolation and restore checks pass;
- legal/accounting sign-off is present for the intended commercial flow;
- every activation step has its own scope-limited authorization.

Passing WP-12 does not itself authorize production activation, provider connection, customer billing, publication, merge, release or deployment.

## 5. Target code and repository areas

The following are ownership areas, not a claim that every target file already exists. Exact paths and current owners must be confirmed by WP-00 before implementation approval.

| Area | Target responsibility | Path handling |
|---|---|---|
| `migrations/` | Additive PostgreSQL schema and constraints | Inspect complete tree and applied history first; no filenames pre-approved |
| Order domain | Snapshot, component allocation, receipt payable contract | Identify current order service/repository/routes from exact HEAD |
| Commission domain | Net merchandise assessment and immutable adjustments | Preserve existing commission-specific ledger and eligibility controls |
| `src/subscriptions/` | Subscription adapter/service/lifecycle integration | Existing directory observed; exact files and API wiring must be revalidated |
| AI/agent runtime | Request identity and execution boundary | Map actual agent/model interfaces; do not assume usage ledger exists |
| Money/shared foundation | IRR/toman conversion, checked arithmetic, event envelope | Reuse only after code-level contract review |
| Auth/tenant/security | Membership, transaction tenant context, RLS/grants | Verify actual runtime roles and connection pool behavior |
| API routing | Authenticated domain routes and permissions | Inspect route registration; no endpoint activation by assumption |
| Tests/CI | Unit, PostgreSQL, migration, security, fault-injection | Exact-head test manifest and runner version required |
| Operations | Dormant outbox, reconciliation and recovery | Design/runbooks first; workers remain disabled |

Do not create placeholder modules, rename files, or invent physical schema/table names to match this table. Implementation-level file list must be an output of WP-00/WP-01 and reviewed before work begins.

## 6. Work ownership and segregation of duties

| Role | Accountability |
|---|---|
| Founder | Approves scope, policy exceptions and each separately gated operational permission |
| Technical lead | Owns architecture, dependency order, contract integrity and technical acceptance |
| Implementer | Performs only the authorized WP scope; cannot approve own critical controls |
| Data owner | Confirms source authority, provenance, classification and reconciliation completeness |
| Finance reviewer | Validates amount basis, accounting treatment, refunds, ledger and variance |
| Security reviewer | Independently validates tenant isolation, roles, RLS/grants, secrets and audit access |
| QA/reliability reviewer | Validates exact-head tests, concurrency, fault injection, restore and evidence reproducibility |
| Legal/accounting adviser | Provides written jurisdiction/entity/tax/invoice/retention review |
| Operator | Executes only the exact approved run; cannot expand scope or self-approve exceptions |

Where team size prevents role separation, the conflict must be disclosed and a compensating independent review approved before the gate can pass.

## 7. Dependency and parallelization rules

- WP-00 precedes every implementation work package.
- WP-01 precedes all persistence and runtime work.
- WP-02 precedes every tenant-owned financial write path.
- WP-03 precedes WP-04, WP-05, WP-06 and WP-07.
- WP-04 and WP-05 do not write financial records.
- WP-06 and WP-07 require separate operational approvals; neither implies the other.
- WP-08 and WP-09 may run in parallel after WP-02, but use separate ledgers and owners.
- WP-10 follows WP-09 and separate provider approval.
- WP-11 may design in parallel, but read models cannot become posting authority.
- WP-12 requires all in-scope predecessors and exact-head evidence.

## 8. Authorization matrix

| Activity | Separate Founder authorization required? | Minimum scope declaration |
|---|---|---|
| Read-only source/code review | Yes when beyond already available repository artifacts or when explicitly restricted | Repo, branch/SHA, paths, purpose |
| Non-production code changes | Yes | WP ID, files, branch/SHA, environment, tests |
| Non-production migration/test | Yes | Migration set, DB, role, synthetic fixture, time window |
| Non-production data read | Yes if data is not synthetic | Dataset, tenant scope, role, purpose |
| Production read-only dry-run | Yes | Exact SHA, report ruleset, tenants/date range, read-only principal, query limits, window |
| Backfill write | Yes, separate from dry-run | Exact report hash, SHA, tenants/orders/count, batch limit, window, recovery |
| Receipt cutover | Yes | Route/tenant cohort, SHA, feature control, rollback |
| Commission cutover | Yes | Assessment path, cohort, SHA, ledger safeguards, rollback |
| Subscription/provider connection or paid test | Yes | Provider, account, environment, spend limit, operation and window |
| AI worker/quota enforcement activation | Yes | Worker, model, quota policy version, tenant scope, limits |
| Customer billing/financial activation | Yes | Legal entity, product scope, pricing version, customer cohort, operational window |
| Merge/release/deploy/publication | Yes, separate | Exact PR/SHA, target environment and release plan |

No authorization is implied by registration of this work package or approval of DEC-FIN/DEC-SEC policies.

## 9. Cross-package acceptance invariants

All work packages must preserve:
- tenant isolation at application, repository and database layers;
- canonical integer currency arithmetic and explicit exponent;
- immutable confirmed order snapshots, receipts and posted ledger events;
- append-only corrections linked to original events;
- UNKNOWN_OUTCOME holds and no blind retry;
- distinct customer payable and net-merchandise commission basis;
- explicit accepted versioned agreement and campaign attribution;
- subscription, AI usage, provider cost and commission ledger separation;
- no automatic suspension in V0.1;
- no customer fund custody, escrow, split settlement or payout in V0.1;
- no statutory invoice issuance on behalf of stores without written legal review and separate approval;
- no automatic trial-to-paid conversion;
- no AI overage/carryover/top-up without a new decision;
- no production or provider action without a scoped approval.

## 10. Completion report template

For each WP record:
- WP ID and title;
- source branch and exact candidate SHA;
- files/modules/migrations changed (or explicitly none);
- contracts and decisions affected;
- commands and test environment;
- test result counts and machine-readable evidence references;
- actual database roles and tenant test outcomes;
- migration/schema fingerprints;
- known defects, exclusions and open exceptions;
- finance/security/data/QA independent reviews;
- Founder authorization reference and scope;
- outcome: NOT STARTED / BLOCKED / IN PROGRESS / TECHNICAL PASS / NO-GO;
- explicit statement of actions not performed or not authorized.

## 11. Current execution state

| Work package | Current state |
|---|---|
| WP-00 | Design baseline references exist; exact-head inventory refresh still required before implementation |
| WP-01 | Multiple contracts registered; implementation-level traceability closure pending |
| WP-02 | Architecture and test requirements documented; actual-role proof outstanding |
| WP-03 | Schema design and migration plan registered; no implementation authorized |
| WP-04 | Protocol, report schema and 46 synthetic scenarios registered; no dry-run executed |
| WP-05 | Design requirements documented; no shadow calculation executed |
| WP-06 | Existing seller receipt boundary identified; no cutover authorized |
| WP-07 | Legacy total-based basis mismatch documented; compliant runtime not established |
| WP-08 | Subscription code/adapters exist; persistence/API/provider integration not proven complete |
| WP-09 | AI usage/quota ledger implementation not established |
| WP-10 | Provider-cost ledger/reconciliation not established |
| WP-11 | Operational and recovery design exists; worker activation not authorized |
| WP-12 | Exact-head integrated acceptance and written legal/accounting sign-off outstanding |

**Overall state: PLANNING COMPLETE FOR THIS REVISION; IMPLEMENTATION NOT AUTHORIZED; FINANCIAL RELEASE HOLD.**

## 12. Approval record

**Founder approval of this work package:** PENDING.  
**Implementation permission:** NOT GRANTED.  
**Migration / RLS / grants permission:** NOT GRANTED.  
**Test execution permission:** NOT GRANTED.  
**Production data access / dry-run:** NOT GRANTED.  
**Backfill / financial posting:** NOT GRANTED.  
**Provider / worker activation:** NOT GRANTED.  
**Receipt / commission cutover:** NOT GRANTED.  
**Customer billing / financial activation:** NOT READY / NOT AUTHORIZED.  
**Legal/accounting readiness:** NOT VERIFIED.

PR #177 must remain Open / Draft / Not Merged.
