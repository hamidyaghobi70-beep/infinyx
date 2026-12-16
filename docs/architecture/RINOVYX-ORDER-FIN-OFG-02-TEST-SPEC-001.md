# RINOVYX OFG-02 — Deterministic Calculation Acceptance Matrix

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-TEST-SPEC-001`
- Revision: `R0.1.0`
- Status: `DRAFT — TEST DESIGN ONLY — NOT APPROVED FOR EXECUTION`
- Parent design: `RINOVYX-ORDER-FIN-OFG-02-DESIGN-001`

> Test cases below are specifications only. No tests, builds, migrations, database operations or CI workflows are authorized or executed by this document. All fixtures must be synthetic and use disposable non-production infrastructure after separate authorization.

## 1. Test layers

1. Pure arithmetic unit tests: integer multiplication, rational percentage calculation, discount allocation, component aggregation, currency/exponent checks, rounding and overflow.
2. Property-based tests: deterministic replay, allocation sum conservation, per-line bounds, permutation stability under defined stable IDs, and no negative net.
3. Schema tests: constraints, tenant-composite references, completeness, immutability and exact header/child reconciliation.
4. Security tests: actual application role, forced RLS, cross-tenant denial, no unauthorized update/delete, no privilege broadening on existing tables.
5. Transaction tests: confirmation atomicity, audit failure rollback, concurrent requests, retry/idempotency and crash boundaries.
6. API tests: server-owned inputs, client-total tampering, expired/invalid policies, tenant derivation and stable error contracts.
7. Compatibility tests: OFG-01 legacy-only snapshots remain immutable; old confirmed orders remain readable; no receipt/commission side effects or semantic changes.
8. Audit/replay tests: input/output digests and policy versions reproduce identical results without writing.

## 2. Deterministic example fixtures

All amounts below are synthetic minor units, not product prices or published business rules.

| ID | Synthetic input | Expected assertion |
|---|---|---|
| CALC-001 | One line gross 10,000; no discount/charges | Net 10,000; payable 10,000 |
| CALC-002 | Two lines gross 6,000 and 4,000; fixed order discount 1,000 | Allocations sum 1,000; net 9,000 |
| CALC-003 | Three equal gross lines; discount 2 minor units | Exactly two lines receive 1; stable item-ID tie-break |
| CALC-004 | Gross 9,999; fixed discount 9,999 | Net zero; payable only explicit charges |
| CALC-005 | Discount 10,000 against gross 9,999 | Reject |
| CALC-006 | Line gross zero and discount zero | Accept if policy permits zero-price item |
| CALC-007 | Line gross zero and positive allocated discount | Reject |
| CALC-008 | Tax 500; shipping 300; other payable 200; net merchandise 9,000 | Customer payable 10,000; commission basis remains 9,000 |
| CALC-009 | Other component explicitly non-payable | Excluded from customer payable and separately preserved |
| CALC-010 | Tax state UNKNOWN | Confirmation blocked |
| CALC-011 | Shipping state KNOWN_ZERO with valid evidence | Accepted as explicit zero |
| CALC-012 | Tax state NOT_APPLICABLE with valid rule reference | Accepted only under approved rule |
| CALC-013 | Tax state CONFLICTED | Confirmation blocked |
| CALC-014 | Component currency differs from order | Reject |
| CALC-015 | Component exponent differs from order | Reject |
| CALC-016 | Rational percentage produces exact integer | Exact expected result |
| CALC-017 | Rational percentage produces fractional minor unit | Apply only the configured, versioned rounding mode |
| CALC-018 | Same input and same policy version replayed | Byte-for-byte equivalent canonical output/digest |
| CALC-019 | Same inputs with different policy version | Distinct calculation version; never overwrite prior snapshot |
| CALC-020 | Multiplication/addition exceeds supported maximum | Reject without partial writes |
| CALC-021 | Sum of component rows differs from header | Database transaction rejected |
| CALC-022 | Missing allocation for one order item | Snapshot cannot become COMPLETE |
| CALC-023 | Duplicate allocation for one order item | Unique constraint rejects |
| CALC-024 | Cross-tenant item referenced by allocation | Reject without cross-tenant disclosure |
| CALC-025 | Snapshot update/delete attempt | Reject |
| CALC-026 | Client submits manipulated subtotal/discount/tax/payable | Ignore as authority; calculate from server records |
| CALC-027 | Promotion expired at authoritative confirmation time | Reject or omit only according to explicit policy; no client clock |
| CALC-028 | Promotion not eligible for one line | No allocation to ineligible line |
| CALC-029 | Two stacked discounts without approved order | Reject as ambiguous |
| CALC-030 | Discount exceeds eligible base | Reject; no implicit cap unless policy defines one |
| CALC-031 | Toman/IRR denomination missing or conversion direction absent | Reject; no implicit 10:1 conversion |
| CALC-032 | Exact denomination conversion under an approved factor | Integer-exact expected result; preserve source and canonical amounts |
| CALC-033 | Conversion leaves unrepresentable remainder | Apply only explicitly approved rounding or reject |
| CALC-034 | Legacy OFG-01 `legacy-subtotal-only-v1` snapshot | Preserve immutable; do not upgrade or relabel |
| CALC-035 | Existing historical order without snapshot | Preserve legacy read behavior; no invented component |
| CALC-036 | Receipt and commission consumer invoked after OFG-02 | No behavior change and no side effects in this package |

## 3. Property-based invariants

For generated valid inputs:
- `sum(line_gross) = merchandise_gross`.
- `sum(line_discount_allocation) = order_discount`.
- Every line allocation is between zero and eligible line gross.
- `net_merchandise = merchandise_gross - total_discount`.
- `customer_payable = net_merchandise + sum(payable charges)`.
- Every sum and product is exact in integer arithmetic and within declared bounds.
- Same immutable inputs, policy versions, currency/exponent and algorithm version always produce the same canonical output.
- Reordering request JSON does not change results; deterministic tie-break depends on persisted immutable item IDs, not array position.
- Any missing/unknown required evidence prevents COMPLETE state.
- No failure path leaves a confirmed order with a partial snapshot.

## 4. PostgreSQL and transaction invariants

- All OFG-02 child rows reference the same tenant, order and snapshot.
- Application role cannot update/delete immutable financial evidence.
- RLS is tested with the actual non-production application role and tenant context.
- Missing/wrong tenant context fails closed.
- Confirmation and snapshot persistence commit or roll back together.
- Concurrent confirmations create exactly one confirmed order snapshot.
- Retry after a successful commit returns the same result and creates no duplicate.
- Audit failure follows the approved atomicity policy; if audit is mandatory, the transaction rolls back.
- No test changes permissions or policies on existing tables outside an expressly approved scope.

## 5. Required evidence package

- Exact source SHA and migration manifest.
- Unit/property/API/PostgreSQL test summaries.
- Actual application-role RLS/grant evidence.
- Synthetic fixture manifest and expected values.
- Deterministic replay digest evidence.
- Transaction concurrency/rollback evidence.
- Compatibility evidence for OFG-01 and legacy orders.
- No-production-access attestation and disposable DB identity.
- Independent review findings and disposition.

**Disposition:** TEST DESIGN ONLY — NOT APPROVED FOR EXECUTION. Test execution requires a separate explicit Founder authorization defining environment and scope.
