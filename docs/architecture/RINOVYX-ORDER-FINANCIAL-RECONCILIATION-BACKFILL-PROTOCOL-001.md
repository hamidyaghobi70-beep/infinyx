# RINOVYX Order Financial Reconciliation & Backfill Protocol
**ID:** RINOVYX-ORDER-FIN-RECON-BACKFILL-001  
**Revision:** R0.1.0  
**Status:** DRAFT — RECONCILIATION DESIGN ONLY — NOT APPROVED FOR EXECUTION  
**Parent:** RINOVYX-ORDER-FIN-DATA-001 / RINOVYX-ORDER-FIN-SCHEMA-DESIGN-001 / RINOVYX-ORDER-FIN-MIGRATION-PLAN-001  
**Related test specification:** RINOVYX-ORDER-FIN-PG-TEST-SPEC-001  
**Policy dependencies:** DEC-FIN-01, DEC-FIN-02, DEC-FIN-03, DEC-FIN-04, DEC-FIN-08, DEC-FIN-09, DEC-FIN-10, DEC-SEC-01

> This protocol defines evidence-led classification, reconciliation and a future backfill control plane. It does not authorize SQL, code, data reads from production, dry-run execution, data mutation, migration, backfill, ledger posting, receipt/commission cutover, role/RLS/grant changes, provider activity, worker activation, billing, publication, merge, release or deployment.

## 1. Purpose and current disposition

The order financial data contract separates merchandise, discounts, tax, shipping and other charges; the schema design proposes an immutable financial snapshot; the migration plan sequences additive expansion and a future evidence-backed backfill. This protocol defines how historical records may be evaluated without inventing missing facts or rewriting financial history.

The current legacy order model does not independently persist all components needed to prove the DEC-FIN-02 net-merchandise commission basis. The seller receipt path represents full-payment attestation against the legacy order total. The current commission path has used the legacy total as its assessment basis. These legacy values must not be silently reinterpreted as a normalized financial snapshot.

**Current status:** DESIGN ONLY. No reconciliation run or backfill has been executed by this document. Historical production data has not been inspected or changed under this protocol.

## 2. Objectives and non-goals

### Objectives
1. Establish a source-of-truth hierarchy for every financial fact.
2. Classify each historical order deterministically using only authoritative evidence.
3. Preserve provenance from source record through classification and any future approved snapshot.
4. Detect missing, duplicate, contradictory and mathematically inconsistent evidence.
5. Produce repeatable, side-effect-free dry-run reports before any proposed write.
6. Prevent unsupported historical orders from entering new commission assessment.
7. Preserve original orders, receipts, assessments, statements, adjustments and ledger entries as immutable history.

### Non-goals
- Reconstructing facts from guesses, current product prices, current tax rules, present-day discounts or seller memory.
- Treating a seller attestation as independent payment-provider confirmation.
- Recalculating or rewriting a previously posted commission, receipt or ledger entry.
- Resolving legal/tax characterization or selecting a retention period.
- Executing a backfill, creating a database snapshot, or enabling any runtime consumer.

## 3. Authority and provenance model

Authority is fact-specific. A single table or timestamp is not the universal source of truth. A future reconciliation implementation must use the following hierarchy, subject to exact-head schema and data review.

| Fact | Preferred authority | Secondary evidence | Prohibited inference |
|---|---|---|---|
| Order identity and tenant | Original persisted order row and tenant-bound key | Immutable audit event | Matching by customer name or amount alone |
| Confirmed merchandise lines | Persisted order-line snapshot at confirmation | Immutable order event with line payload and hash | Current product catalog price/name |
| Quantity and unit price | Confirmed line snapshot | Signed/immutable order event | Current product price or later edits |
| Discount and allocation | Persisted discount record and per-line allocation tied to the order | Versioned promotion/coupon event and audit record | Inferring discount from subtotal/total difference without source proof |
| Tax | Order-specific tax component and calculation evidence | Immutable tax calculation event or legally reviewed invoice evidence | Applying today's tax rate to historical order |
| Shipping | Order-specific shipping component and carrier/checkout evidence | Immutable order event | Guessing from geography, current tariff or a rounded total |
| Other payable charge | Explicit typed component and source event | Approved fee/charge record | Assigning an unexplained residual to an invented fee |
| Customer payment receipt | Immutable receipt record with DB-owned received_at and seller actor | Provider evidence only if a separately approved integration actually exists | Treating seller attestation as provider verification |
| Campaign attribution | Immutable attribution/campaign event under the applicable policy version | Auditable conversion event | Inferring attribution from a later marketing interaction |
| Commission agreement | Effective, versioned agreement plus store acceptance evidence | Authorized approval/audit event | Applying a current rate retroactively |
| Refund/return | Immutable refund case and component allocations | Provider refund evidence, if present and authoritative | Inferring refund from a support message or unexplained balance |
| Chargeback/dispute | Durable dispute case and final outcome evidence | Provider/network event where verified | Treating an open dispute as a final loss or win |
| Financial posting | Authoritative domain ledger entry and linked source event | Reconstructable append-only event history | Replacing a posted value with a recalculated estimate |

### 3.1 Evidence grades
- **A — authoritative:** persisted immutable source with stable ID, tenant, actor/system provenance, timestamp semantics and integrity checks.
- **B — corroborating:** independently traceable evidence that supports an A-grade source but cannot replace a missing required source by itself.
- **C — contextual:** mutable or indirect material useful for human investigation only.
- **Absent:** no admissible evidence.

A row is not reconstructable merely because its arithmetic can be made to balance. Every required component must have admissible provenance. A hash proves byte identity of captured evidence, not that the underlying claim was true.

### 3.2 Provenance envelope
For each source fact used in a future run, record at minimum:
- source system, schema/table or event type, primary key and tenant ID;
- source version or immutable event ID, source timestamp and timestamp meaning;
- captured-at time and run watermark;
- content hash of the canonicalized evidence payload;
- evidence grade and authority rule identifier;
- transformation/ruleset version and software build SHA;
- resulting classification, reason codes and linked report/row IDs;
- human reviewer identity, decision reason and approval reference, when applicable.

Do not copy secrets, credentials, full payment instrument data or unnecessary customer message content into reconciliation reports. Use opaque references and minimized fields.

## 4. Classification model

Each order is classified independently. Classification is deterministic for a fixed source watermark, ruleset version and evidence set.

| Classification | Meaning | Future treatment |
|---|---|---|
| `RECONSTRUCTABLE_COMPLETE` | All required financial components and their provenance are authoritative, internally consistent and exactly reconcilable. | Eligible for a proposed snapshot only after approved backfill gates; not automatically commission-eligible. |
| `RECONSTRUCTABLE_WITH_REVIEW` | Core evidence exists, but a non-trivial discrepancy, ambiguity or policy interpretation requires documented human resolution. | Quarantined from automated write/cutover until reviewer decision and required evidence are recorded. |
| `LEGACY_UNRECONSTRUCTABLE` | One or more required components or authoritative source facts are absent and cannot be proven. | Preserve legacy row; no fabricated snapshot; exclude from new net-merchandise commission processing unless a separately approved, evidence-based resolution exists. |
| `CONFLICTED` | Two or more authoritative sources disagree, tenant/identity conflicts exist, or integrity checks fail. | Hard quarantine; no automatic selection of a winner. Escalate to authorized data/finance review. |
| `NON_FINANCIAL_OR_DRAFT` | Draft, cancelled-before-confirmation, test, or otherwise non-financial record under verified lifecycle semantics. | Exclude from financial snapshot backfill; retain source and exclusion reason. |
| `DUPLICATE_OR_SUPERSEDED` | Duplicate identity or superseded record is proven by stable source linkage and lifecycle evidence. | Preserve all originals; select canonical relationship only through explicit deterministic rule and review where ambiguous. Never delete duplicates as a cleanup shortcut. |

Classification is not the same as commission eligibility, payment status, refund status or legal status. Those remain separate dimensions in the row-level report.

### 4.1 Mandatory decision rules
1. Missing is not zero. Explicit persisted zero is a value; absent component evidence is unknown.
2. A mathematically matching total does not prove the composition of that total.
3. A legacy `total_minor_units` cannot be relabeled as net merchandise without component evidence.
4. A receipt equal to legacy total proves only that the stored seller attestation matched that legacy field under the existing contract; it does not prove a normalized payable breakdown.
5. No current price list, current promotion, current tax rule or current agreement may be applied retroactively.
6. Conflicting authoritative records are never resolved by “latest timestamp wins” unless the domain contract explicitly defines that authority and the timestamp semantics are proven.
7. A human review can resolve an ambiguity only by attaching new admissible evidence or a documented policy decision; it cannot manufacture a missing historical fact.

## 5. Reconciliation equations and invariants

All arithmetic uses canonical ISO currency and integer minor units. For Iranian toman display, canonical currency remains IRR; 1 toman maps exactly to 10 IRR units under the pinned conversion rule. Never use floating point or infer currency from a symbol.

For a fully evidenced order:

`merchandise_gross = Σ(line_quantity × line_unit_price)`

`merchandise_net = merchandise_gross − allocated_merchandise_discounts`

`customer_payable = merchandise_net + tax + shipping + other_payable_charges`

`receipt_match = receipt_amount == customer_payable` and currency/exponent match exactly.

`commission_basis = merchandise_net − eligible_merchandise_refunds`

Commission eligibility additionally requires fulfilled status, auditable campaign attribution, accepted effective versioned agreement, valid full-payment receipt and no unresolved policy hold. Tax, shipping and other non-merchandise charges are excluded from commission basis.

### 5.1 Reconciliation dimensions
- **Identity:** order, tenant, line, receipt, agreement, attribution, refund and ledger links resolve to the same intended aggregate.
- **Completeness:** all required component records exist, including explicit zero records where zero is a proven value.
- **Arithmetic:** all header totals equal the exact sum of authoritative child components.
- **Currency:** all components share canonical currency and exponent; conversion snapshot is reproducible.
- **Lifecycle:** order state, receipt state, refund/dispute state and assessment state are compatible.
- **Uniqueness:** duplicate source IDs, idempotency keys or financial effects are absent or explicitly classified.
- **Temporal:** effective dates and event ordering satisfy the policy in force at the time; no retroactive agreement or price substitution.
- **Ledger:** existing posted entries remain unchanged; proposed reconciliation is a read-only comparison.

## 6. Anomaly catalogue and disposition

| Code | Anomaly | Default disposition |
|---|---|---|
| ORD-REC-001 | Missing line or line snapshot | LEGACY_UNRECONSTRUCTABLE unless immutable event evidence fully supplies it |
| ORD-REC-002 | Missing discount record or allocation | Unreconstructable; never infer discount from residual alone |
| ORD-REC-003 | Missing tax/shipping/other charge decomposition | Unreconstructable or review only if authoritative evidence exists elsewhere |
| ORD-REC-004 | Header/child arithmetic mismatch | CONFLICTED |
| ORD-REC-005 | Negative quantity, price, component or impossible amount | CONFLICTED; do not normalize silently |
| ORD-REC-006 | Currency/exponent mismatch or unprovable denomination | CONFLICTED or review; no implicit conversion |
| ORD-REC-007 | Duplicate order/line/receipt/refund identity | Duplicate-or-conflicted classification; preserve all evidence |
| ORD-REC-008 | Receipt amount differs from customer payable | Review/conflict; do not mark paid by approximation |
| ORD-REC-009 | Receipt exists but order payable cannot be reconstructed | Preserve receipt; order remains unreconstructable |
| ORD-REC-010 | Campaign attribution missing or invalid | Financial snapshot may be reconstructable; commission eligibility fails closed |
| ORD-REC-011 | Missing, expired or unaccepted commission agreement | Commission ineligible; no default rate |
| ORD-REC-012 | Refund allocation missing or exceeds remaining component balance | CONFLICTED / manual finance review |
| ORD-REC-013 | Chargeback/dispute unresolved | Hold disputed eligible amount; do not finalize outcome |
| ORD-REC-014 | Existing assessment differs from recomputed basis | Preserve posting; create discrepancy case, never overwrite |
| ORD-REC-015 | Cross-tenant reference or tenant mismatch | Security incident / hard quarantine |
| ORD-REC-016 | Timestamp source or semantics are ambiguous | Review; do not derive due dates from untrusted client time |
| ORD-REC-017 | Toman/IRR conversion is not exactly reproducible | CONFLICTED; no rounding-based repair |
| ORD-REC-018 | Source event hash or immutable evidence fails integrity | Hard quarantine and investigate possible corruption |

An anomaly can have multiple codes. The report must preserve all detected codes, not only the first failure.

## 7. Dry-run protocol

A future dry-run is a read-only operation and itself requires separate authorization, environment selection and access approval. This document does not authorize even a production read or a non-production run.

### 7.1 Run lifecycle
1. **PREPARED:** candidate SHA, schema/migration manifest, source systems, tenant scope, time range, ruleset version and expected row-count bounds are recorded.
2. **FROZEN:** establish a consistent source watermark/snapshot boundary. The chosen database isolation/snapshot method must be documented and validated for the actual database.
3. **SCANNING:** read source evidence only; no locks or writes beyond what the approved read-only execution mechanism requires.
4. **CLASSIFYING:** apply deterministic rules and record per-order result/reason codes.
5. **RECONCILING:** calculate equations and compare against stored totals, receipts, refunds and existing assessments without posting financial effects.
6. **REPORT_READY:** emit immutable report artifacts and checksums.
7. **REVIEWED:** authorized reviewers record accept/reject/defer decisions for each exception class.
8. **CLOSED:** close the run with final counts, unresolved exceptions and sign-offs. Re-running with the same watermark/ruleset/build must be comparable and explain any difference.

A run must not transition to a write/backfill state. Write execution is a separate process and approval domain.

### 7.2 Repeatability and checkpoints
- Assign a globally unique `run_id`; do not reuse it for a different watermark or ruleset.
- Persist a manifest containing exact commit SHA, ruleset version, schema fingerprint, migration state, source watermark, tenant scope, start/end timestamps and operator.
- Use stable keyset pagination by immutable primary key; never rely on unspecified row order or offset pagination over changing data.
- Record checkpoint ranges and counts so an interrupted read-only run can resume against the same frozen source snapshot.
- A resumed run must prove the same snapshot/watermark remains available. Otherwise abandon and start a new run.
- Hash each canonical row result and the ordered report manifest. Same inputs must produce the same classification and reconciliation result.
- Do not place customer PII or raw payment credentials in hashes or reports; hash minimized canonical evidence.

### 7.3 Mandatory report totals
Report counts and amounts by tenant and currency, then global totals only as a separate read-only aggregate:
- total scanned, in-scope, excluded and failed-to-read rows;
- counts by classification and anomaly code;
- counts of COMPLETE records with missing provenance (must be zero);
- merchandise gross, discount, net merchandise, tax, shipping, other charges and customer payable totals;
- receipts matched, unmatched, duplicated and amount/currency mismatched;
- campaign-attributed and unattributed order counts;
- agreement-valid and agreement-missing counts;
- refund/chargeback principal by component and unresolved amount;
- existing commission postings compared with recomputed eligible basis, without mutation;
- unresolved variance amount and number of affected orders.

Never aggregate different currencies into a single monetary total. Any display conversion must be a separate, explicitly labeled presentation layer with its own rate/version.

## 8. Evidence and exception handling

Every exception must have:
- stable `exception_id`, `run_id`, order/tenant opaque references and anomaly codes;
- source references and evidence grades;
- expected and observed values, with currency/exponent;
- exact rule/version that detected it;
- risk/severity, owner role and review status;
- attached evidence references, reviewer decision, reason and timestamp;
- closure evidence and linked follow-up task or correction event.

Allowed exception states: OPEN, TRIAGED, EVIDENCE_REQUESTED, UNDER_REVIEW, RESOLVED_WITH_EVIDENCE, ACCEPTED_AS_LEGACY_UNRECONSTRUCTABLE, REJECTED, CLOSED. No exception may be closed solely because an operator manually changes a classification field.

Where evidence is insufficient, the correct resolution may be to preserve the order as LEGACY_UNRECONSTRUCTABLE. This is a valid controlled outcome, not a data-quality failure to be “fixed” by guessing.

## 9. Future backfill control plane — separately gated

Backfill is not an extension of dry-run. It is a separately approved write operation with its own code, migration, test, data-access and production gates.

### 9.1 Preconditions
- Exact candidate SHA and target schema fingerprint frozen.
- Migration plan and migration-runner inventory verified, including full syntax-check coverage and applied migration history in a controlled environment.
- Legal/accounting review completed for applicable financial data and retention.
- Data owner, finance reviewer, security reviewer and rollback/recovery owner assigned.
- Dry-run report accepted with zero unexplained variance for every row proposed as COMPLETE.
- All REVIEW/CONFLICTED rows resolved or excluded; no silent drops.
- Backup/restore rehearsal and point-in-time recovery evidence accepted.
- Actual runtime roles, RLS/grants, tenant-scoped constraints and pooled-connection context behavior tested.
- Explicit Founder authorization for the specific environment, scope, run, write operation and time window.

### 9.2 Write semantics
- Use additive, idempotent inserts into the new snapshot model; never overwrite legacy order columns or existing financial postings.
- One proposed snapshot per eligible confirmed order, protected by a deterministic unique key and source-version fingerprint.
- Write each order's header, lines, allocations and charges atomically; a partial aggregate must not become visible as complete.
- Store source provenance, ruleset version, run ID, exact SHA and evidence hashes with the snapshot.
- Re-check source version/fingerprint inside the write transaction; if source changed after dry-run, abort that row and require a new run.
- Batch by tenant and bounded immutable key ranges; use explicit checkpoints and bounded transaction size.
- A failed batch must be safely resumable without duplicate snapshots or duplicate financial effects.
- Never post a commission, refund, receipt or ledger adjustment as a side effect of snapshot backfill.
- Do not enable receipt or commission consumers during backfill. Their cutovers are independent Founder/operational gates.

### 9.3 Recovery and rollback
- Before cutover, stop the batch and preserve committed additive snapshots plus run evidence; do not delete valid historical source rows.
- Correct mistakes with a new versioned correction/quarantine record and an auditable forward fix, not destructive edits.
- If a snapshot is found invalid, mark it quarantined/invalid through an approved append-only status event; do not silently replace it.
- Restore from backup only under the approved recovery plan and with reconciliation of all writes since the restore point.
- Any rollback that affects financial consumers requires a separate explicit plan and approval. Feature flags remain disabled until independent cutover approval.

## 10. Security, privacy and segregation of duties

- Derive tenant scope from authenticated principal and active membership; never accept arbitrary tenant IDs as authority.
- Enforce tenant-scoped foreign keys and query predicates; verify actual RLS/grants under the runtime role.
- Reconciliation readers receive least-privilege, read-only access. A report operator cannot approve their own disputed financial resolution or production backfill.
- Platform finance reviewers may resolve financial evidence only within assigned permission; security incidents route to security owners.
- Audit all privileged access, exports, exception decisions and future writes.
- Use synthetic fixtures in routine tests. No production PII or real payment credentials in test fixtures.
- Apply retention and deletion only after written legal/accounting/privacy policy; this protocol invents no retention duration.

## 11. Acceptance criteria and release blockers

A future dry-run design is acceptable only when:
1. 100% of `RECONSTRUCTABLE_COMPLETE` rows have complete source provenance and deterministic arithmetic.
2. 0 unexplained variance exists among rows proposed for snapshot creation.
3. 0 duplicate financial effects or silent row drops are observed.
4. 0 cross-tenant references or authorization violations are observed.
5. 100% of source rows are accounted for as classified, excluded with reason, or explicitly failed-to-read.
6. All currency conversions are exact and versioned; no floating-point amount is used.
7. All ambiguous or missing evidence is quarantined or classified unreconstructable, never defaulted to zero.
8. All existing receipts, assessments and ledger entries remain unchanged by dry-run.
9. Repeated runs against identical frozen inputs produce identical result hashes.
10. All unresolved exceptions have named owners and remain visible at closure.

A future backfill is not accepted until the same controls pass plus exact-HEAD PostgreSQL, actual-role RLS/grant, concurrency, idempotency, crash/replay and restore tests. A passing backfill does not authorize receipt cutover, commission cutover, financial activation or release.

## 12. Test traceability

| Protocol area | Existing test-spec mapping | Required additional evidence |
|---|---|---|
| Source completeness and provenance | PG-HIST-001..007 | Evidence-grade and source-hash determinism |
| Arithmetic and currency | PG-ARITH-001..012 | Cross-source comparison and currency-grouped totals |
| Receipt matching | PG-RCP-001..010 | Legacy receipt vs unprovable payable classification |
| Commission basis and attribution | PG-COM-001..012 | Existing posting discrepancy report with no mutation |
| Tenant security | PG-SEC-001..010 | Read-only reconciliation role and report/export isolation |
| Checkpoint/idempotency/recovery | PG-REC-001..008 | Frozen-watermark resume and report-hash repeatability |
| Migration integrity | PG-MIG-001..008 | Exact manifest, applied-history and source fingerprint |

All test IDs above refer to the existing PostgreSQL test specification; they are planned coverage, not executed tests. Add tests only under separate implementation authorization.

## 13. Operational runbook outline

A future authorized runbook must specify:
- named data owner, operator, finance reviewer, security reviewer and incident commander;
- approved environment, tenant scope, snapshot watermark and read-only credential;
- run manifest creation and approval record;
- monitoring for query load, timeouts, missing partitions and tenant-scope violations;
- pause conditions for unexpected row counts, source mutation, hash mismatch, variance spike or cross-tenant result;
- evidence preservation, exception assignment and reviewer workflow;
- closure report and sign-off;
- escalation for unreconstructable records and suspected corruption;
- a separate, explicit change window and authorization packet for any write/backfill.

No runbook step may enable financial workers, automatic suspension, receipt processing or commission assessment by implication.

## 14. Open decisions and hard gates

- Numeric commission rate and agreement provisioning remain separately governed; this protocol does not choose a rate.
- Historical tax treatment, statutory invoice evidence, legal supplier identity and retention require written Iran-specific legal/accounting review.
- Existing seller receipts remain seller attestations unless independent provider evidence is actually present.
- Source schema, applied migration history, production data quality and backup posture must be revalidated at the exact candidate SHA and approved environment before any execution.
- Classification of edge cases may require a Founder policy decision; technical operators may not silently invent one.

## 15. Approval and authorization

**Technical protocol status:** DRAFT — DESIGN ONLY.  
**Founder approval of this protocol:** PENDING.  
**Dry-run execution authorization:** NOT GRANTED.  
**Backfill/write authorization:** NOT GRANTED.  
**Receipt/commission cutover:** NOT GRANTED.  
**Financial activation / customer billing:** NOT READY / NOT AUTHORIZED.  
**Legal/accounting readiness:** NOT VERIFIED.

Founder policy approvals DEC-FIN-01 through DEC-FIN-10 and DEC-SEC-01 remain limited to their recorded policy/design scopes. They do not approve this technical protocol or authorize execution. PR #177 must remain Open, Draft and Not Merged.

