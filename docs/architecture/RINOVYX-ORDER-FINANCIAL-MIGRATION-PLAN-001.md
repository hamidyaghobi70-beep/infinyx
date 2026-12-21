# RINOVYX — Order Financial Schema Migration Plan
**ID:** RINOVYX-ORDER-FIN-MIGRATION-PLAN-001  
**Revision:** R0.1.0  
**Status:** DRAFT — MIGRATION DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-ORDER-FINANCIAL-SCHEMA-DESIGN-001  
**Related contracts:** RINOVYX-ORDER-FINANCIAL-DATA-CONTRACT-001; RINOVYX-FINANCIAL-LEDGER-DOMAIN-CONTRACT-001  
**Related decisions:** DEC-FIN-01, DEC-FIN-02, DEC-FIN-03, DEC-FIN-04, DEC-FIN-08, DEC-FIN-09, DEC-FIN-10, DEC-SEC-01.  
**Baseline branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Baseline HEAD reviewed before authoring:** `0e9d363239c9015041f3314069f66ca4e6e0fa79`  
**Related PR:** #177 — Open / Draft / Not Merged at baseline.

> This is a sequencing and control design. It contains no executable SQL and grants no permission to edit code, create or run migrations, backfill data, alter database roles/grants/RLS, change receipt or commission runtime behavior, connect a provider, activate workers, or perform financial operations.

## 1. Objective and decision

Deliver a safe, additive path from the legacy order representation (where subtotal and total are constrained equal) to an immutable, evidence-backed financial snapshot that independently represents merchandise, discounts, tax, shipping and other payable components.

Two distinct amounts must remain explicit:

- **Customer payable:** net merchandise + tax + shipping + other payable components. The seller's full-payment receipt must reconcile to this amount.
- **Commission eligible base:** net merchandise only, and only after fulfillment, valid campaign attribution, full receipt evidence and an effective accepted versioned store agreement.

The current runtime assessment's use of `total_minor_units` is not compliant evidence for DEC-FIN-02. No commission posting cutover is permitted until the snapshot and all its evidence are complete and accepted.

## 2. Baseline evidence and scope

The plan is based on the exact branch HEAD above and the registered Order Data Contract, Order Financial Snapshot Schema Design, Financial Migration Dependency Map and FIN-010 acceptance plan.

The reviewed repository evidence records:
- Existing order migration 026 stores subtotal/total without separately persisted merchandise discount, tax and shipping components.
- Commission assessment currently consumes the existing total as its basis.
- Receipt migration 041 records seller attestation of full customer payment against the order total, with database-owned receipt time and immutable receipt evidence.
- Existing commission and receipt history must not be rewritten to retrofit the new model.
- Migration files contain two numeric prefix-030 entries. The pinned `node-pg-migrate@7.6.1` tie-break is lexical by migration name; this is deterministic, not evidence of a live collision or failed migration.
- The explicit `db:migrate:check` script omits syntax checking `030_rinovyx_lead_conversion_tracking.cjs`. This validation inventory gap must be closed only under implementation authorization.
- The actual applied migration ledger and non-production schema state were not inspected as part of this design. They remain mandatory pre-implementation evidence.

Before any implementation proposal is authorized, refresh the PR head and repeat the full migration manifest, package/lockfile runner version, migration configuration, applied migration ledger and schema inventory. If HEAD has moved, this document's baseline must be reconciled before use.

## 3. Logical migration units

Physical table names, exact prefix numbers, indexes and SQL statements are intentionally deferred to implementation-stage review. The following are logical responsibilities, not prescribed table names.

| Unit | Logical structure | Required invariants | Depends on |
|---|---|---|---|
| M1 | Order financial snapshot header | One immutable snapshot per confirmed order; tenant/order identity; currency/exponent and display-conversion snapshot; explicit completeness/version; aggregate totals | Existing orders and canonical money contract |
| M2 | Snapshot merchandise-line evidence | Stable product/SKU/quantity/price snapshots; gross, allocated discount and net values; deterministic ordering/tie-break key | M1 |
| M3 | Discount definitions and line allocations | Explicit discount scope/type/source; deterministic allocation; allocated sum equals authorized discount; no negative line net | M1, M2 |
| M4 | Typed charge components | Separate tax, shipping and other payable amounts with source/rule evidence; explicit zero is distinct from missing | M1 |
| M5 | Integrity and immutability controls | Tenant-composite relationships; arithmetic/completeness checks; immutable confirmed snapshot and child evidence; audit atomicity | M1–M4 |
| M6 | Security policy and grants | ENABLE + FORCE RLS, tenant predicates, least-privilege roles, transaction tenant context and pooled-connection reset | M1–M5 |
| M7 | Receipt consumer compatibility | Compare seller-attested full receipt to customer payable, not merchandise-only net | M1–M6; separate runtime approval |
| M8 | Commission shadow/read model | Compute net-merchandise basis without posting; compare against legacy total-based result | M1–M6 |
| M9 | Commission posting cutover | Assessment consumes complete snapshot plus existing eligibility/agreement gates; immutable ledger behavior preserved | M7/M8 acceptance; separate runtime approval |

M7–M9 are application/runtime integration work, not database-only migration steps. Their inclusion in the dependency plan does not authorize those changes.

## 4. Ordered rollout and gates

### Phase 0 — Freeze and inventory (no writes)

1. Capture exact PR head SHA, base SHA, branch and PR status.
2. Enumerate all order writers/readers and consumers: order creation/update/confirmation, seller receipt, commission assessment, statements, refunds/adjustments, exports, admin tools and tests.
3. Enumerate every migration file recursively; validate unique filename identity and deterministic runner order.
4. Confirm pinned runner/configuration from package manifest, lockfile and actual migration command.
5. Include every migration file in syntax/static checks, including the second prefix-030 file.
6. In an authorized non-production database, record applied migration history, schema snapshot, constraints, indexes, triggers, policies and grants.
7. Profile historical order/line/receipt/assessment records without exposing unnecessary personal data.
8. Produce a dependency graph and evidence-backed reconstruction classification.

**Gate G0:** inventory reconciled to exact HEAD; no unexplained migration-history divergence; design/contract mapping reviewed. No production database access is implied.

### Phase 1 — Additive expand

Proposed implementation, only after separate approval:
1. Add snapshot header and child evidence structures without dropping, renaming or changing the meaning of legacy columns.
2. Add tenant-scoped keys and composite foreign-key strategy.
3. Add nullable/not-yet-required linkage for legacy rows; do not force false completeness.
4. Add explicit completeness states, at minimum COMPLETE, DRAFT_INCOMPLETE and LEGACY_UNRECONSTRUCTABLE.
5. Add supporting indexes after query and volume review.
6. Keep new structures dormant from customer-facing consumers.

**Gate G1:** migration applies cleanly on a disposable database from the approved baseline; constraints and catalog are inspected; downgrade/forward-recovery behavior is demonstrated on synthetic data; no legacy financial rows are changed.

### Phase 2 — Integrity, audit and security controls

1. Add transactionally enforced arithmetic and component-sum invariants.
2. Enforce one snapshot per order and child ownership consistency.
3. Make confirmed snapshots and their evidence append-only; corrections use linked events, not updates/deletes.
4. Ensure snapshot creation and audit append are atomic with order confirmation.
5. Configure tenant RLS/FORCE RLS and least-privilege grants only after explicit security/database authorization.
6. Verify actual runtime roles, platform-finance role, tenant context and connection-pool cleanup.

**Gate G2:** PostgreSQL integration tests pass under actual non-production roles; direct SQL mutation, cross-tenant references and pooled-connection leakage are rejected; audit failure rolls back confirmation.

### Phase 3 — Backfill dry run and classification

1. Run a read-only, repeatable dry-run against approved non-production or minimized evidence.
2. Classify each historical order by available source evidence.
3. Backfill only when source records establish every required component and deterministic line/discount allocation.
4. Never infer zero tax, shipping, discount or other charge from a missing legacy column.
5. Mark insufficient records LEGACY_UNRECONSTRUCTABLE and exclude them from new net-merchandise commission assessment.
6. Reconcile row counts, amounts, currencies, tenant totals and all exceptions; retain a machine-readable report and reviewer sign-off.
7. If source evidence conflicts, stop that record for manual resolution; do not guess or overwrite historical receipts/assessments/ledger events.

**Gate G3:** 100% of proposed backfilled COMPLETE records have source traceability and exact arithmetic; every remaining row has an explicit non-complete classification; no unexplained amount variance remains. Dry run is not a production backfill authorization.

### Phase 4 — Shadow calculation

1. For new synthetic/non-production orders, calculate the immutable snapshot alongside the legacy totals.
2. Compare legacy customer payable to snapshot customer payable only where the historical model proves they should be equal.
3. Separately compute commission net merchandise and compare it with the current total-based assessment without posting.
4. Explain every difference as discount, tax, shipping, other charge, legacy incompleteness or defect.
5. Verify deterministic discount remainder allocation across repeated executions.
6. Keep receipt and commission production consumers on their existing approved behavior until explicit cutover approval.

**Gate G4:** zero unexplained shadow variance; all differences categorized; no financial ledger postings generated by shadow mode.

### Phase 5 — Receipt validation cutover (separate approval)

After G0–G4 pass and a separate Founder authorization for code/runtime change and database migration:
1. Update the receipt validation consumer to require a COMPLETE snapshot.
2. Require seller-attested full customer payable, canonical currency and order identity to match.
3. Preserve database-owned `received_at`, immutable receipt evidence and idempotency.
4. Reject merchandise-only amount, wrong currency, incomplete snapshot and duplicate/conflicting receipt.
5. Preserve legacy receipt history; do not rewrite receipt amounts.
6. Deploy disabled-by-default, tenant-scoped feature control; enable only in a controlled test cohort after acceptance.

**Gate G5:** receipt integration, duplicate/concurrency, full-payable and tenant-security tests pass on exact candidate SHA; rollback behavior cannot erase or contradict an accepted receipt.

### Phase 6 — Commission shadow and posting cutover (separate approval)

1. Shadow assessment must use snapshot `merchandise_net_minor_units`, never customer payable or legacy total.
2. Preserve DEC-FIN-01: fulfilled + auditable campaign-attributed order only.
3. Preserve DEC-FIN-04: effective, accepted, versioned store agreement required; fail closed otherwise.
4. Preserve DEC-FIN-03: refunds, reversals and chargebacks are linked append-only adjustments.
5. Do not alter historical assessments or ledger postings. Any correction is a separately authorized linked adjustment.
6. Cut over new assessments only after shadow parity/explanation, finance review, exact-HEAD tests and explicit Founder authorization.

**Gate G6:** test evidence proves commission excludes tax/shipping/other non-merchandise charges, subtracts merchandise discounts, and rejects incomplete snapshots, invalid attribution, unfulfilled orders and missing/ineffective agreements. No numeric commission rate is inferred by this plan.

### Phase 7 — Contract and legacy retirement

1. Keep legacy columns/read compatibility for an explicitly reviewed compatibility period.
2. Inventory all remaining legacy consumers and exports.
3. Require backup/restore and ledger reconstruction evidence.
4. Remove legacy reads or constraints only in a separately approved later change.
5. Do not delete historical snapshots, allocations, receipts, assessments, adjustments or ledger entries.
6. Any future retention/deletion rule must follow written legal/accounting advice and DEC-FIN-10.

**Gate G7:** no untracked legacy consumer; exact-current-HEAD acceptance, security review, finance review and independent audit completed; Founder separately approves contract retirement and release.

## 5. Migration naming, runner and CI discipline

- Do not choose the next numeric migration prefix from this document. Re-enumerate the complete migration directory immediately before implementation and reserve a unique, monotonically increasing prefix under repository convention.
- Do not introduce another same-prefix file. Existing two prefix-030 files remain unchanged.
- Preserve deterministic migration filenames after registration; do not rename applied migrations.
- The pinned runner baseline is `node-pg-migrate@7.6.1`; its observed equal-prefix tie-break is lexical migration-name order. Reconfirm this against the exact installed package and lockfile at implementation time.
- `db:migrate:check` must syntax-check every migration file in the directory, not a hand-maintained incomplete subset. CI must validate the same complete inventory and execute migration-up against a disposable PostgreSQL database.
- A successful syntax check does not prove migration application, data correctness, RLS/grant correctness or rollback safety.
- Record the exact migration manifest, runner version, command, database version, applied ledger before/after, schema diff and test artifact for each candidate SHA.
- Never repair migration history by manually deleting migration ledger rows or renaming already-applied files. Reconcile divergence with an independently reviewed forward correction.

## 6. Data classification and immutable history

| Class | Evidence | Permitted treatment |
|---|---|---|
| COMPLETE | All components and allocations established by authoritative source records | Snapshot may be created/reconciled under authorized, idempotent migration |
| DRAFT_INCOMPLETE | Order not confirmed or required component evidence still being collected | Complete only through normal authorized order-confirmation flow |
| LEGACY_UNRECONSTRUCTABLE | One or more component values cannot be established from source evidence | Preserve legacy record; exclude from new commission calculation; no invented zeros |
| CONFLICTED | Sources disagree on amount, currency, discount or payment | Quarantine for manual finance review; no automatic backfill or posting |

Original order, receipt, assessment and ledger history is immutable. The new schema must not retroactively change financial meaning. A verified correction to an already-posted financial event requires a linked adjustment/reversal with its own approval and audit trail.

## 7. Feature controls and rollback

- Every new read/write path starts disabled by default.
- Expand migration may add structures but must not silently switch business behavior.
- Shadow calculation must be side-effect-free: no receipt acceptance, commission assessment posting, invoice, payment, notification or ledger write.
- Receipt and commission cutovers use separate flags and separate approvals; they are not one combined switch.
- Flags are tenant-scoped, auditable and fail closed when configuration is missing or inconsistent.
- Rollback may disable a new consumer or restore a prior read path only if it does not misstate an already accepted financial event.
- After any posted financial event, use a linked forward correction; never delete or reverse history by schema rollback.
- Migration rollback is not assumed safe merely because a tool supports down migrations. Each migration needs an explicit data-loss analysis and tested recovery plan.
- No production flag enablement, worker activation, provider action or customer billing is authorized here.

## 8. Required PostgreSQL acceptance matrix

| ID | Test | Required outcome |
|---|---|---|
| PG-ORD-01 | Fresh database applies full migration chain | All migrations apply in deterministic order |
| PG-ORD-02 | Migration check inventory | Every migration, including both 030 files, is syntax-checked |
| PG-ORD-03 | Snapshot uniqueness | Concurrent confirmation cannot create duplicate snapshots |
| PG-ORD-04 | Atomic confirmation | Snapshot, child rows and audit commit together or all roll back |
| PG-ORD-05 | Arithmetic | Gross, discount allocations, net, charges and payable reconcile exactly |
| PG-ORD-06 | Discount allocation | Remainders and ties are deterministic and sum exactly |
| PG-ORD-07 | Currency | IRR exponent zero and exact integer toman conversion; mismatch/overflow rejected |
| PG-ORD-08 | Completeness | Explicit zero accepted; absent/unverified component is not treated as zero |
| PG-ORD-09 | Immutability | Confirmed snapshot and child evidence cannot be updated/deleted |
| PG-ORD-10 | Receipt | Only full customer payable and matching currency/order accepted |
| PG-ORD-11 | Commission | Net merchandise only; tax/shipping/other excluded; discount subtracted |
| PG-ORD-12 | Idempotency | Duplicate confirmation/receipt/assessment creates no duplicate financial effect |
| PG-ORD-13 | Concurrency | Competing receipt/assessment/adjustment operations serialize or conflict safely |
| PG-ORD-14 | RLS | Cross-tenant select/insert/update/delete and FK attempts are denied |
| PG-ORD-15 | Pool isolation | Tenant context cleared after success, exception and rollback |
| PG-ORD-16 | Role grants | Actual app and finance roles have only intended privileges |
| PG-ORD-17 | Legacy | Unreconstructable records remain unchanged and ineligible for new commission |
| PG-ORD-18 | Recovery | Crash/replay is idempotent; no partial snapshot or duplicate posting |
| PG-ORD-19 | Restore | Backup restore preserves snapshot, receipts, adjustments and ledger relationships |
| PG-ORD-20 | Exact HEAD | Test, migration and review evidence references the same candidate SHA |

Test environments use synthetic stores/orders and provider fixtures only. No live payment or production financial records are required for this plan.

## 9. Approval and authorization matrix

| Activity | Required authorization |
|---|---|
| Continue logical design and read-only repository review | Existing design scope |
| Create migration SQL or alter application code | Separate explicit Founder implementation authorization |
| Execute database migrations or backfill | Separate explicit Founder database-operation authorization, exact environment and rollback plan |
| Change roles, grants, RLS or security policies | Separate explicit security/database authorization |
| Change receipt API/validation/runtime | Separate explicit receipt-runtime authorization |
| Change commission assessment/posting/runtime | Separate explicit commission-runtime authorization |
| Connect/select payment or tax provider; paid/live tests | Separate provider and financial-operation authorization |
| Activate worker, scheduler, outbox consumer or enforcement | Separate operational activation authorization |
| Enable customer billing, commission collection or financial activation | Separate financial activation authorization and legal/accounting sign-off |
| Publish prices/terms, onboard customers | Separate publication/customer-onboarding authorization |
| Mark PR ready, approve, merge, release or deploy | Separate explicit review and release authorization |

Approval of this design, or any prior policy decision, does not grant any of the permissions in this table.

## 10. Open blockers

1. Actual non-production applied migration history and schema snapshot.
2. Complete migration syntax-check inventory and exact-head CI evidence.
3. Historical source-data quality and reconstruction feasibility.
4. Final physical schema, indexes, constraints and retention review.
5. Written Iran-specific tax/legal/accounting assessment for component treatment and seller responsibilities.
6. Full RLS/grant and connection-pool isolation evidence under actual roles.
7. Backup/restore and ledger reconstruction proof.
8. Separate Founder authorization for each implementation/runtime/operational boundary.

## 11. Disposition

**DRAFT — MIGRATION DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION.** No executable SQL was created. No code, migration, backfill, database operation, role/grant/RLS change, receipt or commission runtime change, provider connection, paid test, worker activation, financial operation, publication, merge, release or deployment is authorized. PR #177 must remain Open/Draft/Not Merged.
