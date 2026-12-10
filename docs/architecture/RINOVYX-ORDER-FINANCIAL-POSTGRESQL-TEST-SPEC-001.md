# RINOVYX — Order Financial PostgreSQL Test Specification
**ID:** RINOVYX-ORDER-FIN-PG-TEST-SPEC-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TEST DESIGN ONLY — NOT EXECUTED / NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-ORDER-FINANCIAL-MIGRATION-PLAN-001  
**Normative inputs:** RINOVYX-ORDER-FINANCIAL-DATA-CONTRACT-001; RINOVYX-ORDER-FINANCIAL-SCHEMA-DESIGN-001; RINOVYX-FINANCIAL-LEDGER-DOMAIN-CONTRACT-001; DEC-FIN-01 through DEC-FIN-04, DEC-FIN-08, DEC-FIN-09, DEC-FIN-10, DEC-SEC-01  
**Baseline branch:** `feature/rinovyx-hybrid-revenue-architecture`  
**Baseline HEAD:** `5dc9c9b5aa88cf618e71a3c614bbd183c96a7666`  
**Related PR:** #177 — Open / Draft / Not Merged at baseline.

> This document specifies test cases and evidence requirements only. It does not implement tests, change code/schema, create or run migrations, access production data, or authorize database/security/runtime/financial operations.

## 1. Purpose and pass semantics

Define reproducible PostgreSQL acceptance tests for the future Order Financial Snapshot schema and its receipt/commission consumers. The specification turns the migration plan's broad acceptance matrix into explicit scenarios, fixtures, expected invariants, negative tests and evidence records.

A test suite is **PASS** only when:
- it runs against the exact candidate commit SHA and declared migration manifest;
- it uses the declared PostgreSQL version, schema state and actual non-production application/finance roles;
- expected and actual outcomes, SQLSTATE/error contract, logs and artifacts are recorded;
- concurrency tests use genuinely concurrent independent transactions;
- tenant tests run with real RLS/grant policies and pooled connections, not mocks alone;
- failures and skipped cases are visible; no skipped critical test is counted as PASS.

Test-source presence, mocked repository tests, syntax-only migration checks or a green unrelated CI job do not establish database acceptance.

## 2. Test environment and fixture rules

### 2.1 Environments
- Disposable PostgreSQL instance for migration-up, constraints, trigger and transaction tests.
- Isolated non-production integration database for role, RLS, grants, connection-pool and concurrent transaction tests.
- Synthetic fixtures only; no production customer data, real payments, provider keys or live external calls.
- Database version, extensions, collation, timezone, isolation level, connection-pool configuration and runtime role names must be recorded.
- Test role setup is part of a separately authorized implementation activity; this specification does not create roles or grants.

### 2.2 Canonical fixture set

| Fixture | Definition | Intended use |
|---|---|---|
| TENANT_A / TENANT_B | Two unrelated synthetic stores with distinct principals and memberships | Cross-tenant denial |
| ORDER_SIMPLE | One merchandise line, no discount, explicit zero tax/shipping evidence | Baseline arithmetic |
| ORDER_MULTI | Multiple merchandise lines with different prices/quantities | Aggregation and allocation |
| ORDER_DISCOUNT | Fixed and percentage discount examples with explicit source evidence | Discount allocation |
| ORDER_CHARGED | Net merchandise plus separately identified tax, shipping and other payable charge | Receipt/commission separation |
| ORDER_LEGACY_UNKNOWN | Legacy order without reliable component source records | Unreconstructable classification |
| ORDER_CONFLICTED | Conflicting source evidence for amount or currency | Quarantine/manual review |
| AGREEMENT_VALID | Effective, accepted, versioned synthetic store commission agreement | Eligible commission scenario |
| AGREEMENT_MISSING / EXPIRED | No agreement or ineffective agreement | Fail-closed scenarios |
| ATTRIBUTION_VALID / NONE | Auditable campaign attribution or no attribution | DEC-FIN-01 |
| RECEIPT_FULL / PARTIAL / DUPLICATE | Full amount, incomplete amount, repeated receipt submissions | Receipt semantics/idempotency |

Fixture identifiers are symbolic. Concrete values must be authored in the implementation test suite and reviewed for overflow, currency and rounding coverage. Never use an unverified missing component as zero.

### 2.3 Money rules
- Canonical stored currency is ISO IRR with its pinned exponent and integer minor units.
- Toman is a display denomination only; any display snapshot uses the exact approved 10:1 conversion.
- No floating-point arithmetic for money.
- Every arithmetic assertion uses exact integers/decimal-safe database operations.
- Currency mismatch, invalid exponent, overflow, negative prohibited values and inconsistent denomination snapshots must fail closed.

## 3. Required test catalog

### A. Migration integrity and schema construction

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-MIG-001 | Apply complete migration directory to empty disposable DB | All migrations apply in deterministic order |
| PG-MIG-002 | Enumerate syntax-check targets | Every migration file is included, including both prefix-030 files |
| PG-MIG-003 | Inspect runner version/configuration | Exact installed and locked runner version and configured ordering recorded |
| PG-MIG-004 | Reapply migration command after successful run | No duplicate schema objects or unintended data mutation |
| PG-MIG-005 | Existing baseline schema upgrade | Additive changes preserve legacy orders, receipts, assessments and ledger rows |
| PG-MIG-006 | Migration failure mid-transaction | Transactional migration leaves no partial state; non-transactional recovery is documented and tested |
| PG-MIG-007 | Applied migration ledger mismatch | Test detects divergence; no manual history deletion or filename rewrite |
| PG-MIG-008 | Schema catalog verification | Constraints, indexes, triggers, RLS flags and grants match reviewed manifest |

### B. Snapshot creation and lifecycle

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-SNP-001 | Confirm ORDER_SIMPLE with all components evidenced | Exactly one COMPLETE snapshot |
| PG-SNP-002 | Confirm order with missing tax/shipping evidence | Confirmation cannot silently mark it COMPLETE |
| PG-SNP-003 | Explicit zero tax and shipping with evidence | Zero accepted as explicit component values |
| PG-SNP-004 | Confirm order with inconsistent aggregate totals | Transaction rejected |
| PG-SNP-005 | Two concurrent confirmations of same order | At most one snapshot and one confirmation effect |
| PG-SNP-006 | Snapshot write succeeds but audit append fails | Entire confirmation/snapshot transaction rolls back |
| PG-SNP-007 | Attempt second snapshot for same tenant/order | Unique invariant rejects duplicate |
| PG-SNP-008 | Attempt snapshot mutation after confirmation | Update/delete rejected at database boundary |
| PG-SNP-009 | Draft order component correction before confirmation | Allowed only under draft lifecycle and authorization |
| PG-SNP-010 | Tenant/order identity mismatch in child record | Composite relationship rejects write |

### C. Merchandise, discounts and arithmetic

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-ARITH-001 | One line, no discount, explicit zero charges | Net merchandise equals gross; payable reconciles |
| PG-ARITH-002 | Multiple lines and quantities | Line totals and merchandise subtotal reconcile exactly |
| PG-ARITH-003 | Fixed order-level discount | Allocation across eligible lines sums exactly to authorized discount |
| PG-ARITH-004 | Percentage discount | Deterministic allocation and documented rounding |
| PG-ARITH-005 | Allocation remainder/tied fractional remainders | Stable tie-break gives same allocation on every replay |
| PG-ARITH-006 | Discount exceeds eligible merchandise | Rejected; no negative net line |
| PG-ARITH-007 | Line-level and order-level discounts combined | No double subtraction; totals reconcile |
| PG-ARITH-008 | Tax/shipping/other charge components | Customer payable includes each applicable component once |
| PG-ARITH-009 | Tax/shipping excluded from commission base | Commission basis remains net merchandise only |
| PG-ARITH-010 | Integer overflow or unsupported precision | Rejected without truncation or wraparound |
| PG-ARITH-011 | Currency mismatch among order/components | Rejected |
| PG-ARITH-012 | IRR exponent and toman display conversion | Canonical integer value and immutable display snapshot reconcile exactly |

### D. Completeness and historical classification

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-HIST-001 | Legacy row has complete authoritative source evidence | Eligible for controlled dry-run reconstruction |
| PG-HIST-002 | Legacy row lacks tax/shipping/discount source evidence | LEGACY_UNRECONSTRUCTABLE; no fabricated zero |
| PG-HIST-003 | Conflicting source records | CONFLICTED; quarantined from automated posting |
| PG-HIST-004 | Dry-run repeated with same source checkpoint | Identical classification and totals |
| PG-HIST-005 | Dry-run source changes between checkpoints | Difference reported; prior report retained |
| PG-HIST-006 | Existing receipt/assessment/ledger row during backfill | Original row remains unchanged |
| PG-HIST-007 | Unreconstructable historical order enters new commission flow | Rejected/fail closed |

### E. Seller payment receipt consumer

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-RCP-001 | Seller submits full customer payable with matching currency/order | Receipt accepted once |
| PG-RCP-002 | Seller submits net merchandise only where charges exist | Rejected as incomplete payment |
| PG-RCP-003 | Wrong amount or currency | Rejected |
| PG-RCP-004 | Duplicate identical receipt request | Idempotent response; no second receipt event |
| PG-RCP-005 | Conflicting second receipt | Rejected and surfaced for manual review |
| PG-RCP-006 | Client attempts to supply/override received_at | Database-owned timestamp remains authoritative |
| PG-RCP-007 | Snapshot absent/incomplete | Receipt validation fails closed |
| PG-RCP-008 | Receipt audit append fails | Receipt transaction rolls back |
| PG-RCP-009 | Partial payment under V0.1 full-payment policy | Not treated as completed full receipt |
| PG-RCP-010 | Two concurrent receipt submissions | Exactly one valid receipt effect |

### F. Commission eligibility and basis

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-COM-001 | Fulfilled + campaign-attributed + full receipt + valid accepted agreement + COMPLETE snapshot | Assessment uses net merchandise only |
| PG-COM-002 | Organic/unattributed order | No commission assessment |
| PG-COM-003 | Unfulfilled/cancelled order | No final commission |
| PG-COM-004 | Missing or expired agreement | Fail closed |
| PG-COM-005 | Agreement changed retroactively | Historical order retains applicable accepted version |
| PG-COM-006 | Tax/shipping/other charge present | Excluded from commission basis |
| PG-COM-007 | Merchandise discount present | Reduces commission basis |
| PG-COM-008 | Incomplete/unreconstructable snapshot | No assessment posting |
| PG-COM-009 | Duplicate assessment request | At most one assessment/ledger posting per idempotency scope |
| PG-COM-010 | Partial/full refund or chargeback correction | Linked append-only adjustment; original assessment preserved |
| PG-COM-011 | Shadow calculation mode | No assessment, ledger or financial side effect |
| PG-COM-012 | Existing historical assessment | Not silently recalculated or rewritten |

### G. Tenant isolation and authorization

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-SEC-001 | TENANT_A reads TENANT_B snapshot | No row visibility |
| PG-SEC-002 | TENANT_A inserts child against TENANT_B order | Composite FK/RLS denies |
| PG-SEC-003 | TENANT_A updates/deletes TENANT_B or own immutable snapshot | Denied |
| PG-SEC-004 | Missing tenant context | Fail closed; no cross-tenant default |
| PG-SEC-005 | Tenant context set, transaction commits, pooled connection reused | Next borrower has no inherited tenant context |
| PG-SEC-006 | Tenant context set, exception/rollback, connection reused | Context cleared and no leakage |
| PG-SEC-007 | App runtime role attempts privileged finance operation | Denied unless explicitly granted intended capability |
| PG-SEC-008 | Finance role accesses tenant data | Only approved finance scope, audited and least-privileged |
| PG-SEC-009 | Direct SQL bypass attempt against immutable records | Privilege/trigger boundary rejects |
| PG-SEC-010 | RLS ENABLE without FORCE or broad grants | Acceptance fails; catalog/grant assertion detects unsafe configuration |

### H. Concurrency, idempotency and recovery

| Test ID | Scenario | Expected result |
|---|---|---|
| PG-REC-001 | Concurrent confirmation and receipt | No partial or duplicate financial state |
| PG-REC-002 | Concurrent commission assessment for same order | Single assessment/ledger effect |
| PG-REC-003 | Process crash before transaction commit | No partial snapshot or audit |
| PG-REC-004 | Process crash after commit but before response | Retry returns prior outcome; no duplicate effect |
| PG-REC-005 | Ambiguous external outcome | UNKNOWN_OUTCOME retained; no blind retry or premature release |
| PG-REC-006 | Audit/ledger append failure | Owning transaction aborts |
| PG-REC-007 | Backup and restore synthetic financial dataset | Snapshots and linked financial history reconstruct exactly |
| PG-REC-008 | Rebuild read model from immutable events | Deterministic totals and traceability |

## 4. Cross-test invariants

The following assertions apply across all suites:

1. Customer payable and commission eligible base are different named values and cannot be substituted.
2. Commission uses net merchandise only, after approved discount allocation; separately identified tax, shipping and other charges are excluded.
3. Explicit zero and missing evidence are distinct states.
4. No historical value is fabricated; no original financial event is edited/deleted.
5. No incomplete snapshot can pass receipt or commission gates.
6. Tenant identity is part of every tenant-owned relationship and authorization decision.
7. Idempotency is enforced at durable persistence boundaries, not only in process memory.
8. UNKNOWN_OUTCOME is not treated as success or failure without reconciliation evidence.
9. Shadow mode has no financial side effects.
10. Test execution cannot contact live providers, send real customer notifications, activate workers or perform real money movement.

## 5. Execution order and suite dependencies

1. **T0 — Static/migration inventory:** PG-MIG-001..008.
2. **T1 — Snapshot integrity:** PG-SNP and PG-ARITH.
3. **T2 — Historical classification:** PG-HIST, dry-run only.
4. **T3 — Tenant security:** PG-SEC under actual roles and RLS.
5. **T4 — Receipt consumer:** PG-RCP after separate receipt-runtime authorization.
6. **T5 — Commission shadow:** PG-COM-011 only; no posting.
7. **T6 — Commission posting acceptance:** remaining PG-COM only after separate commission-runtime authorization.
8. **T7 — Recovery/restore:** PG-REC and full exact-HEAD integrated suite.

A later suite cannot compensate for a failed earlier dependency. Receipt and commission consumer suites remain separately gated even if schema suites pass.

## 6. Evidence report template

For every test execution, record:

| Field | Required value |
|---|---|
| Test ID | Exact catalog identifier |
| Candidate SHA | Full immutable commit SHA |
| Migration manifest | Ordered file list and file hashes |
| Runner / PostgreSQL | Exact versions and configuration |
| Database state | Fresh/upgrade path and applied migration ledger |
| Runtime role | Actual role and effective grants/RLS |
| Fixture | Synthetic fixture ID and input checksum |
| Expected | Exact row/state/amount/error contract |
| Actual | Observed result, SQLSTATE and relevant output |
| Concurrency | Transaction count, barrier/synchronization method |
| Artifacts | CI run, logs, schema diff and report references |
| Result | PASS / FAIL / BLOCKED / NOT RUN |
| Reviewer | Independent reviewer and review date |
| Residual risk | Unresolved issue and owner |

Do not report a suite as PASS if a critical case is BLOCKED, NOT RUN, mocked in place of PostgreSQL, or executed against a different SHA.

## 7. Release-blocking criteria

Order Financial acceptance remains **NOT ESTABLISHED** until:
- all applicable critical test cases pass on the exact candidate SHA;
- migration history and complete syntax-check inventory are reconciled;
- actual-role RLS/grant and pooled-connection tests pass;
- historical classification has no fabricated components or unexplained variances;
- receipt and commission consumers pass their independently authorized suites;
- backup/restore and immutable-ledger reconstruction are demonstrated;
- written Iran legal/accounting review is received where required;
- independent technical/financial review and Founder release decision are recorded.

Any failure involving amount arithmetic, currency, tenant isolation, immutability, duplicate posting, unknown outcome or source evidence is release-blocking.

## 8. Authorization boundary

This specification does not authorize:
- writing or running test code, SQL, migrations or backfills;
- changing schema, database roles, grants, RLS or production configuration;
- connecting a provider, using live credentials, running paid/sandbox financial tests or moving money;
- changing receipt or commission runtime behavior;
- activating workers, schedulers, outbox consumers, enforcement or billing;
- publishing terms/prices, onboarding customers, marking PR ready, merging, releasing or deploying.

Each activity requires the corresponding separate explicit Founder authorization, scoped environment and rollback plan. Prior policy/design approvals do not imply implementation permission.

## 9. Disposition

**DRAFT — TEST DESIGN ONLY — NOT EXECUTED / NOT APPROVED FOR IMPLEMENTATION.** No tests were run in creating this specification. No implementation, migration, backfill, database/security change, receipt/commission runtime change, provider, paid test, worker, financial operation, publication, merge, release or deployment is authorized. PR #177 must remain Open/Draft/Not Merged.
