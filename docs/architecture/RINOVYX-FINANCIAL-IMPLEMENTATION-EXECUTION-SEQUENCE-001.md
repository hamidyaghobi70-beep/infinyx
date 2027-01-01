> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX Financial Implementation Execution Sequence
**ID:** RINOVYX-FIN-IMPLEMENTATION-SEQUENCE-001  
**Revision:** R0.1.0  
**Status:** DRAFT — SEQUENCING / GOVERNANCE DESIGN ONLY — NOT APPROVED FOR EXECUTION  
**Parent:** RINOVYX-FIN-IMPLEMENTATION-WORK-PACKAGE-001  
**Gate authority:** RINOVYX-FIN-RECON-GONOGO-001  
**Verification authority:** FIN-010  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Planning branch:** `feature/rinovyx-hybrid-revenue-architecture`

> This sequence is a planning artifact. It does not authorize code edits, tests, SQL, migrations, database reads/writes, role/RLS/grant changes, production data access, provider connections, paid tests, backfill, ledger posting, worker/scheduler activation, cutover, customer billing, publication, merge, release or deployment. Every execution item remains gated by a separate explicit authorization.

## 1. Execution doctrine

The sequence is a dependency-ordered plan, not a calendar commitment. Work advances by evidence, not by elapsed time or number of completed tasks. Each stage must end with a reviewable evidence bundle and a recorded gate decision before its dependent stage begins.

**Default state for every item: NOT AUTHORIZED.** A planning document, Founder policy approval, prior code presence or open pull request does not grant permission to execute.

Execution must be:
- exact-SHA anchored;
- additive and backward-compatible where possible;
- tenant-scoped and least-privilege;
- integer/currency-safe;
- idempotent and recoverable;
- independently reviewed for critical finance/security controls;
- explicitly separated from production activation.

## 2. Sequence overview

| Sequence | Work | Depends on | Exit evidence | Gate |
|---|---|---|---|---|
| S00 | Baseline freeze and inventory | None | Exact-head inventory bundle | G0/G1 |
| S01 | Contract closure and traceability | S00 | Approved field/event/owner map | G1 |
| S02 | Shared safety foundations | S01 | Actual-role tenant/audit/idempotency proof | G1/G2 |
| S03 | Order snapshot implementation | S02 | Snapshot and arithmetic proof | G2/G3 |
| S04 | Historical reconciliation dry-run | S03 | Complete immutable report and exception register | G4 |
| S05 | Commission shadow comparison | S03/S04 | No-posting shadow evidence | G4 |
| S06 | Non-production backfill rehearsal | S04 | Restore/replay and idempotency evidence | G3/G5 |
| S07 | Receipt compatibility and cutover readiness | S03/S05 | Full-payable receipt evidence | G6 |
| S08 | Commission alignment and cutover readiness | S05/S07 | Net-merchandise ledger evidence | G7 |
| S09 | Subscription domain completion | S02 | Independent subscription acceptance | G1/G2/G3 |
| S10 | AI usage/quota domain completion | S02 | Reservation/settlement acceptance | G1/G2/G3 |
| S11 | AI provider-cost reconciliation | S10 + provider authorization | Provider-source variance evidence | G1/G2/G3 |
| S12 | Cross-domain operations and recovery | S02–S11 | Restore, audit and read-model evidence | G1/G2 |
| S13 | Integrated exact-head acceptance | All in-scope stages | FIN-010 release decision packet | G8 readiness |

S09 and S10 can be developed as separate workstreams after S02; neither is a prerequisite for order/commission snapshot correctness unless the exact integration map establishes a dependency. S11 cannot begin provider access without its own authorization. S07 and S08 are separate cutover decisions.

## 3. Stage cards and task-level sequence

### S00 — Baseline freeze and inventory (WP-00)

**Purpose:** establish what actually exists on the candidate branch before naming implementation files.

Tasks, in order:
1. Read PR #177 metadata and capture state, base, head SHA and changed files.
2. Capture branch HEAD and verify it matches the PR head used for review.
3. Inventory the full repository tree for order, commission, subscription, AI/agent, money, auth/tenant, audit, API routing, tests, CI and operations.
4. Inventory every migration file, runner version/configuration, ordering rule and applied-history assumptions.
5. Map every financial writer, reader, route, worker, outbox consumer, scheduled task and feature flag.
6. Compare current code against registered contracts and record drift; do not infer missing code from documents.
7. Freeze source manifest with path, blob SHA, owner, domain, read/write role and relevant tests.

Exit evidence:
- exact SHA manifest and PR metadata;
- migration manifest and runner evidence;
- route/reader/writer/worker map;
- contract-to-code gap register;
- independent reviewer confirmation.

Stop conditions:
- branch/PR SHA changes during review;
- any financial writer or consumer remains unidentified;
- migration history/order is ambiguous;
- inventory relies on assumed paths or unverified claims.

**Gate:** G0/G1. No implementation permission is implied.

### S01 — Contract closure and traceability (WP-01)

Tasks:
1. Create a field-by-field matrix from order, subscription, AI usage, provider cost and commission contracts.
2. Assign each field a single authoritative owner and persistence boundary.
3. Freeze canonical currency/exponent/integer rules, including IRR storage and toman display conversion.
4. Freeze payable, net merchandise, discount allocation, tax/shipping and refund allocation equations.
5. Define event envelope, idempotency namespace, attempt identity, correlation/causation and UNKNOWN_OUTCOME semantics.
6. Identify every unresolved commercial input and assign owner; do not insert placeholder rates or quota values as if approved.
7. Produce compatibility and deprecation plan for legacy fields and consumers.

Exit evidence:
- signed contract traceability matrix;
- versioned domain ownership map;
- unresolved-decision register;
- API/event compatibility matrix;
- finance/security independent review.

Stop if one amount has multiple competing authorities, a domain boundary is ambiguous, or UNKNOWN is collapsed into zero.

### S02 — Shared safety foundations (WP-02)

Tasks:
1. Map authenticated principal to active tenant membership and authorized action.
2. Define transaction-scoped tenant context and safe connection-pool reset behavior.
3. Map tenant-owned data to composite constraints, RLS/FORCE RLS and explicit grants.
4. Define separate runtime roles for application, finance operations, migrations and test execution.
5. Define immutable audit record and atomicity requirements.
6. Define per-domain idempotency key and duplicate-attempt handling.
7. Define UNKNOWN_OUTCOME hold/reconciliation state and safe retry predicates.
8. Define backup, restore, retention and evidence-access controls.
9. Write positive and negative tests using actual PostgreSQL roles in an isolated environment.

Exit evidence:
- role/grant/RLS matrix;
- tenant isolation test results;
- pooled-connection isolation results;
- audit atomicity and idempotency evidence;
- restore rehearsal plan/result where authorized.

Stop for any cross-tenant access, ineffective RLS/grants, context leakage, unlogged privileged action or inability to restore.

### S03 — Order financial snapshot (WP-03)

Tasks:
1. Freeze schema and migration design from exact-head contract review.
2. Define snapshot header, line evidence, typed charge components and source provenance.
3. Define deterministic discount allocation and integer rounding rules.
4. Implement only after explicit non-production code/migration authorization.
5. Add immutable snapshot creation at the correct order lifecycle boundary.
6. Enforce snapshot completeness and prevent mutation after confirmation.
7. Preserve legacy reads during compatibility period; prohibit destructive rewrite.
8. Add unit, property, PostgreSQL, concurrency, tenant and migration tests.
9. Produce before/after compatibility evidence for every known consumer.

Exit evidence:
- schema fingerprint and migration review;
- arithmetic/rounding proof;
- snapshot immutability tests;
- tenant and role tests;
- consumer compatibility report.

Stop if customer payable and commission base are conflated, a missing component becomes zero, or order confirmation can commit without its required financial evidence.

### S04 — Historical reconciliation dry-run (WP-04)

Tasks:
1. Freeze source hierarchy, ruleset version and report schema.
2. Validate read-only identity and tenant scope.
3. Establish consistent snapshot/watermark and bounded query load.
4. Classify every in-scope order using the approved classification vocabulary.
5. Generate per-row provenance, completeness, exception and currency summaries.
6. Generate deterministic hashes and source fingerprint manifest.
7. Independently verify row coverage, totals and exception sampling.
8. Resolve or explicitly exclude all conflicted/unreconstructable rows from any proposed write cohort.

Exit evidence:
- immutable report and manifest;
- 100% identity accounting as result/exclusion/failed-read;
- all COMPLETE rows have full provenance;
- zero unexplained variance in proposed cohort;
- no writes or ledger effects;
- independent finance/data/security sign-offs.

Stop for stale source, failed reads, missing rows, hash mismatch, unexplained variance, cross-tenant evidence or any mutation.

### S05 — Commission shadow comparison (WP-05)

Tasks:
1. Freeze the shadow calculation version and eligible order cohort.
2. Read only COMPLETE order snapshots.
3. Enforce fulfilled status, campaign attribution, valid receipt and effective accepted agreement.
4. Calculate commission from net merchandise only.
5. Compare old/new calculation and explain each variance.
6. Exercise refund, cancellation, chargeback, dispute, adjustment and idempotency scenarios.
7. Prove the shadow route cannot post ledger entries or trigger outbox/settlement effects.

Exit evidence:
- per-order shadow output and reproducible hash;
- eligibility rejection matrix;
- variance register with zero unexplained accepted-case variance;
- proof of zero writes/postings;
- independent finance review.

Stop for any default rate, inferred attribution, legacy aggregate as authoritative base or shadow side effect.

### S06 — Non-production backfill rehearsal (WP-04/WP-03)

Tasks:
1. Use synthetic or explicitly approved sanitized non-production data only.
2. Restore a backup into isolated environment and verify its fingerprint.
3. Run bounded additive backfill against a frozen report hash.
4. Test batch atomicity, checkpointing, interruption, replay and idempotent resume.
5. Verify immutable existing history and zero downstream financial postings.
6. Reconcile inserted snapshot count, exclusions, hashes and totals.
7. Perform restore/recovery rehearsal and independent review.

Exit evidence:
- rehearsal run manifest;
- before/after schema and data fingerprints;
- batch/checkpoint/replay report;
- zero duplicate or financial side effect;
- restore verification.

Stop for mismatch, duplicate effect, changed source, unbounded scope, failed restore or any production credential/data access.

A non-production rehearsal is not production backfill permission.

### S07 — Receipt compatibility and cutover readiness (WP-06)

Tasks:
1. Define the exact receipt validation contract against full customer payable.
2. Preserve seller attestation versus provider settlement distinction.
3. Verify DB-owned received_at, amount, currency/exponent, order and tenant binding.
4. Test duplicate, partial, conflicting, late and unknown receipt outcomes.
5. Run legacy/new comparison in non-production.
6. Prepare a cohort-scoped feature-control and rollback/forward-recovery plan.
7. Obtain separate finance/security/technical and Founder cutover decision.

Exit evidence:
- receipt contract and tests;
- old/new comparison;
- operational runbook;
- signed G6 decision for exact SHA and cohort.

No commission cutover is implied.

### S08 — Commission alignment and cutover readiness (WP-07)

Tasks:
1. Replace the legacy aggregate dependency with snapshot net merchandise for eligible new assessments.
2. Enforce effective accepted rate agreement and campaign attribution.
3. Preserve append-only ledger and linked adjustments.
4. Test exact-once assessment and UNKNOWN_OUTCOME recovery.
5. Verify partial/full refunds, chargebacks, dispute holds and manual review.
6. Compare shadow output with candidate ledger effects in non-production.
7. Prepare a separate cohort-scoped cutover and recovery plan.
8. Obtain separate G7 decision.

Exit evidence:
- net-merchandise calculation proof;
- agreement/attribution evidence;
- ledger idempotency and recovery tests;
- reconciliation report;
- signed G7 decision.

No subscription, AI or payment-provider activation is implied.

### S09 — Subscription domain completion (WP-08)

Tasks:
1. Re-inventory existing subscription modules and adapters at exact SHA.
2. Map catalog, plan/price versions, entitlements, lifecycle, invoice and payment/refund state.
3. Define subscription-owned persistence and ledger boundary.
4. Define invoice snapshot immutability and supplier/issuer responsibility.
5. Integrate authenticated routes and tenant permissions only after review.
6. Test trial consent, renewal, grace, cancellation, expiry, refund, duplicate event and UNKNOWN_OUTCOME.
7. Keep provider handoff and customer billing disabled until separate approval.

Exit evidence:
- contract/adapter traceability;
- schema and role tests;
- lifecycle transition tests;
- invoice/payment/refund audit evidence;
- independent finance/security review.

### S10 — AI customer usage and quota (WP-09)

Tasks:
1. Map actual agent/model execution boundary and logical request identity.
2. Define allowance grant, reservation, settlement, release and adjustment records.
3. Implement atomic reservation before billable provider handoff only after authorization.
4. Ensure one logical request settles at most once across retries.
5. Hold reservation on UNKNOWN_OUTCOME until reconciliation.
6. Stop new billable work when allowance is exhausted; no implicit overage/carryover/top-up.
7. Test concurrency, timeout, crash/replay, duplicate callback and tenant isolation.
8. Keep numeric quotas pending measured benchmark and separate Founder decision.

Exit evidence:
- reservation state-machine proof;
- exactly-once settlement tests;
- unknown outcome recovery evidence;
- quota boundary tests;
- independent finance/security review.

### S11 — AI provider-cost reconciliation (WP-10)

Tasks:
1. Identify provider cost source and documented export/API contract.
2. Obtain separate provider/account/data-access and spend authorization before connection or paid test.
3. Define versioned model/region/price schedule and currency conversion.
4. Preserve raw source evidence and normalized cost as separate immutable records.
5. Match cost evidence to request/attempt without forcing unmatched items to zero.
6. Reconcile late, duplicate, missing and conflicting provider records.
7. Report measured unit economics; do not treat 8%/25%/75% targets as observed facts.

Exit evidence:
- provider source provenance;
- price schedule version;
- request-to-cost matching and exception report;
- independent finance review.

No provider connection is authorized by this sequence.

### S12 — Cross-domain operations and recovery (WP-11)

Tasks:
1. Define read-only domain projections without merging ledger authority.
2. Preserve tenant, currency, domain and period dimensions.
3. Define outbox/inbox observability while workers remain dormant.
4. Create incident runbooks for duplicate, timeout, failed read, stale source, unknown outcome and restore.
5. Test backup/restore and ledger reconstruction.
6. Define evidence export permissions and retention only after legal review.
7. Verify alerts and operator escalation paths.

Exit evidence:
- read-model non-mutation proof;
- restore and reconciliation evidence;
- incident runbooks;
- access-control review;
- dormant-worker state evidence.

### S13 — Integrated exact-head acceptance (WP-12)

Tasks:
1. Freeze candidate SHA, schema fingerprint, migration manifest and feature-control state.
2. Run full exact-head tests on actual PostgreSQL and actual roles.
3. Run tenant isolation, concurrency, idempotency, crash/replay and restore suites.
4. Reconcile each domain ledger independently.
5. Verify no cross-domain netting or cross-currency aggregation.
6. Close all Critical/High findings and document accepted lower-risk exclusions.
7. Obtain written Iran-specific legal/accounting review for actual entity, supplier, tax, invoice and retention model.
8. Prepare FIN-010 report and independent final review.
9. Request separate Founder decision for each desired activation; do not bundle.

Exit evidence:
- complete reproducible evidence manifest;
- zero unexplained financial variance;
- zero open Critical/High findings;
- exact-head test and actual-role proof;
- written legal/accounting sign-off;
- independent Go/No-Go decision.

Passing S13 is readiness evidence only, not permission to activate, bill, merge or deploy.

## 4. Critical-path and parallel work rules

**Critical path for order/commission:**
S00 → S01 → S02 → S03 → S04 → S05 → S07 → S08 → S13.

S06 is a separate rehearsal and is required before any production backfill proposal. S04 dry-run and S05 shadow must not post to authoritative ledgers.

**Parallel domain path:**
After S02, S09 (Subscription) and S10 (AI Usage) may proceed independently, subject to their own approvals and isolated ledgers. S11 follows S10 and separate provider authorization. S12 can be designed in parallel but operational proof depends on completed domains.

No parallel work may edit the same migration, contract or authoritative ledger boundary without an explicit integration owner and conflict review.

## 5. Required evidence naming and package layout

Every authorized run should produce an immutable evidence package with:
- `manifest.json`: run ID, gate, WP/S IDs, SHA, schema/migration fingerprints, environment, scope and timestamps;
- `source-inventory/`: path/blob manifest and source watermarks;
- `tests/`: commands, versions, logs and machine-readable results;
- `security/`: role/grant/RLS and tenant-isolation evidence;
- `finance/`: arithmetic, row coverage, currency totals, ledger reconciliation and exceptions;
- `operations/`: backup/restore, checkpoints, recovery and incident notes;
- `approvals/`: Founder and independent reviewer decisions;
- `integrity/`: file hashes and signed report manifest.

Do not place secrets, full payment credentials, unnecessary personal data or raw sensitive exports in general-purpose repository artifacts. Store restricted evidence only in an approved access-controlled location.

## 6. Stage completion states

| State | Meaning |
|---|---|
| NOT STARTED | No work performed |
| BLOCKED | Dependency or authorization absent |
| IN PROGRESS | Work is executing under a valid scoped permission |
| TECHNICAL PASS | Defined technical acceptance passed; no later gate implied |
| REVIEW REQUIRED | Evidence produced; independent review pending |
| GO | Specific gate passed and next scope explicitly permitted |
| NO-GO | Acceptance failed |
| ABORTED | Run stopped by hard-stop trigger |
| REVOKED | Previously issued permission withdrawn |

A task cannot be marked IN PROGRESS without an active permission. A task cannot be marked GO by its implementer alone.

## 7. Revalidation triggers

Revalidate the affected stages if any of the following changes:
- candidate SHA, base SHA, migration inventory/order, schema fingerprint or dependency version;
- source data watermark, report hash, ruleset or tenant cohort;
- database roles, grants, RLS, connection pool, secrets or infrastructure;
- provider contract, model, region, price schedule or account;
- policy, agreement, commission rate, quota or legal/accounting interpretation;
- restore posture, security finding or incident.

Evidence from a previous SHA cannot be carried forward as proof for a changed SHA unless a reviewer documents why the changed scope cannot affect the claim and re-runs all impacted tests.

## 8. Current sequence status

All S00–S13 entries are **PLANNED / NOT EXECUTED** in this revision. Prior source and implementation findings are leads for revalidation, not substitutes for the exact-head S00 inventory. No test, migration, production read, dry-run, backfill, financial posting, provider call, worker, cutover or billing operation was performed by authoring this document.

**Current overall state:** DESIGN SEQUENCE REGISTERED; IMPLEMENTATION NOT AUTHORIZED; PRODUCTION DATA ACCESS NOT AUTHORIZED; FINANCIAL RELEASE HOLD.

## 9. Authorization record

**Founder approval of this sequence:** PENDING.  
**Code implementation:** NOT GRANTED.  
**Migration / schema / RLS / grants:** NOT GRANTED.  
**Test execution:** NOT GRANTED.  
**Production read-only dry-run:** NOT GRANTED.  
**Backfill / ledger posting:** NOT GRANTED.  
**Provider connection / paid test:** NOT GRANTED.  
**Worker / scheduler activation:** NOT GRANTED.  
**Receipt / commission cutover:** NOT GRANTED.  
**Subscription / AI billing activation:** NOT GRANTED.  
**Publication / merge / release / deployment:** NOT GRANTED.

PR #177 must remain Open / Draft / Not Merged.
