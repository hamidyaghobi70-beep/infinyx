# RINOVYX OFG-02 — Non-Production Implementation Progress Report

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-IMPLEMENTATION-PROGRESS-001`
- Revision: `R0.2.0`
- Status: `PARTIAL IMPLEMENTATION — NOT VERIFIED — NOT APPROVED FOR RELEASE`
- Work branch: `feature/rinovyx-ofg-02-calculation-engine`
- Design baseline: `42c39e2c1702a93a5e093343f2e0cc7857821cb3`
- Branch comparison: 11 commits ahead of design baseline `42c39e2c1702a93a5e093343f2e0cc7857821cb3`; 0 behind at inspection time.

## 1. Authorization boundary

Founder authorized OFG-02 implementation in non-production. This work was isolated on the branch above. No tests, typecheck, build, CI, database operation, production data access, backfill, RLS/grant change, provider/payment action, financial posting, merge, release or deployment was performed.

## 2. Implemented

Added `src/domain/rinovyx-order-financial-calculation.ts` as a pure TypeScript calculation kernel.

- Integer-only arithmetic using `bigint`; no floating-point monetary calculations.
- Explicit currency code, minor-unit exponent and calculation/policy versions.
- Bounded amount checks aligned to the OFG-01 order amount ceiling.
- Fixed-amount order discount allocation using proportional largest remainder and a codepoint-stable immutable order-item ID tie-break.
- Explicit ordered discount passes; duplicate stacking positions and unknown eligible item IDs are rejected.
- Explicit tax, shipping and other-charge component states; UNKNOWN and CONFLICTED fail closed.
- KNOWN_ZERO, KNOWN_NONZERO and NOT_APPLICABLE require evidence; known component values require a version.
- Customer payable is calculated separately from commission-eligible net merchandise.
- Each tax/shipping/other component must carry the same currency code and minor-unit exponent as the order; invalid component classification is rejected.
- No implicit toman/IRR conversion, tax rate, percentage discount, stacking policy, or rounding mode is invented.

## 3. Compatibility planning completed

Added `docs/architecture/RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001.md`. It defines a forward-only additive schema/validator strategy, preserves the migration 026 legacy equality contract, retains migration 047 legacy-only behavior, and specifies the future atomic confirmation sequence. It is a plan only; no SQL migration or database operation was created or run.

## 4. Deliberately not implemented

The following require further decisions or separately scoped authorization:

1. Database schema evolution, child allocation/charge/audit tables and migration compatibility.
2. RLS and grants for any new OFG-02 tables. These are explicitly outside the current authorization and must be separately approved.
3. Reconciliation of migration 026's legacy equality constraint and migration 047's legacy-only snapshot validator. Neither constraint nor trigger was weakened or bypassed.
4. Atomic order-confirmation integration, persistence and API read-model changes.
5. Percentage discounts, tax calculation adapters and jurisdiction-specific rules. They require approved policy inputs and cannot be inferred.
6. Canonical currency/denomination, conversion rules, discount stacking policy and rounding policy remain open decisions. The current kernel accepts only explicit fixed minor-unit discounts and supplied, evidence-backed component amounts.
7. Idempotency, transaction concurrency and full historical compatibility integration.

No existing order, receipt, commission or financial consumer behavior was changed.

## 5. Verification status

No TypeScript compiler, build, unit/integration test, migration syntax check, PostgreSQL test or CI workflow was run. The code is therefore unverified. No claim of correctness, readiness or acceptance is made.

## 6. Next authorization gates

Before completing OFG-02:
- Founder must close the open financial policy decisions or explicitly authorize a configuration-only/fail-closed approach for each.
- Founder must separately authorize RLS/grant changes, limited to the newly introduced OFG-02 tables and least-privilege tenant isolation.
- A reviewed additive migration plan must resolve migration 026 and 047 compatibility without weakening existing safeguards.
- Test execution requires separate explicit Founder authorization.

## 7. Disposition

`PARTIAL — NON-PRODUCTION ONLY — NOT VERIFIED — NOT READY FOR INTEGRATION`.

PR #177 remains untouched and must remain Open / Draft / Not Merged. No production financial activation is authorized.


## 8. Read-only integration inspection

Inspected the current order router and migration 047 on the implementation branch. The existing confirmation handler still creates only a `legacy-subtotal-only-v1` snapshot with zero discount/tax/shipping/other charges. It then confirms the order. The migration 047 validator requires payable total to equal the legacy order total and preserves the legacy-only zero-component rule. The receipt endpoint reads `orders.total_minor_units`; it has not been moved to the OFG-02 snapshot.

Therefore the calculation kernel is not yet integrated into order confirmation. Doing so before additive schema/validator evolution and trusted evidence inputs would either be rejected by the database or misrepresent unknown financial components as zero. No unsafe shortcut was taken.

## 9. Current disposition and next gate

- Pure calculation kernel: implemented, unverified.
- Compatibility plan: updated to R0.2.0 with observed router/validator dependencies.
- Confirmation persistence and child evidence: not implemented.
- Receipt/commission consumer migration: not implemented.
- Tests/build/typecheck/CI: not run; separate authorization remains required.
- RLS/grants for new OFG-02 tables: not changed; separate Founder authorization required before executable migration preparation/application.
- PR #177: untouched; must remain Open / Draft / Not Merged.

Next safe work is to finalize the additive data contract and migration design without executing database operations or changing RLS/grants. Status remains `PARTIAL — NON-PRODUCTION ONLY — NOT VERIFIED — NOT READY FOR INTEGRATION`.


## 10. Persistence contract draft

Added `docs/architecture/RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001.md` (R0.1.0, design draft only). It defines a versioned immutable header, item allocation evidence, typed charge component evidence, calculation audit evidence, reconciliation invariants, atomic confirmation sequence, consumer boundaries and open policy decisions. No executable SQL or access-control changes are included.

A further exact compatibility constraint is recorded: migration 047's current validator compares BOTH snapshot merchandise subtotal and payable total directly with the legacy order columns before its legacy-version special case. Since migration 026 and current order writers keep those legacy columns equal, an OFG-02 snapshot with discounts or payable charges cannot pass the current validator. A forward-only validator replacement must branch by calculation version: preserve the current legacy checks unchanged for `legacy-subtotal-only-v1`; for the OFG-02 version, validate order currency/exponent and draft state, then reconcile the new header and child evidence without requiring snapshot gross merchandise and payable to equal the legacy subtotal-only columns. This is a design requirement only; the trigger has not been changed.

Current branch comparison at this update: 11 commits ahead of design baseline, 0 behind. No tests, typecheck, build, migration execution, database operation, RLS/grant change, API integration, receipt/commission consumer change or cutover has occurred.
