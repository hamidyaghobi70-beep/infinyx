# RINOVYX OFG-02 — Non-Production Implementation Progress Report

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-IMPLEMENTATION-PROGRESS-001`
- Revision: `R0.7.0`
- Status: `PARTIAL IMPLEMENTATION — NOT VERIFIED — NOT APPROVED FOR RELEASE`
- Work branch: `feature/rinovyx-ofg-02-calculation-engine`
- Design baseline: `42c39e2c1702a93a5e093343f2e0cc7857821cb3`
- Branch comparison: use the live GitHub compare against the design baseline; this report does not hard-code a moving commit count.

## 1. Authorization boundary

Founder authorized OFG-02 implementation in non-production. Work is isolated on the branch above. No tests, typecheck, build, CI, database operation, production data access, backfill, RLS/grant change, provider/payment action, financial posting, merge, release or deployment was performed.

## 2. Implemented calculation kernel

Added `src/domain/rinovyx-order-financial-calculation.ts` as a pure TypeScript calculation kernel.

- Integer-only arithmetic using `bigint`; no floating-point monetary calculations.
- Explicit currency code, minor-unit exponent and calculation/policy versions.
- Bounded amount checks aligned to the OFG-01 order amount ceiling.
- Fixed-amount discount allocation using proportional largest remainder and a codepoint-stable immutable item-ID tie-break.
- Explicit ordered discount passes; duplicate stacking positions and unknown eligible item IDs are rejected.
- Explicit tax, shipping and other-charge component states; UNKNOWN and CONFLICTED fail closed.
- Evidence and policy-version requirements for known component states.
- Customer payable is calculated separately from commission-eligible net merchandise.
- Component currency/exponent must match the order.
- No implicit toman/IRR conversion, tax rate, percentage discount, stacking policy or rounding mode is invented.

The kernel remains unverified because test/compiler execution has not been authorized.

A static source review identified and corrected three deterministic-input issues without executing tests: item allocation/output lines are now canonicalized by immutable item ID; runtime component-state values are allow-listed (rather than relying only on TypeScript types); and NOT_APPLICABLE components marked payable are rejected. These are source-level changes only and remain unverified.

## 3. Persistence and compatibility design

Added:
- `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001.md` — immutable header, item allocation evidence, charge evidence, audit evidence and exact reconciliation contract; design draft only.
- `RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001.md` — now R0.3.0, specifying separate legacy and OFG-02 validator branches, transaction-safe child/header validation timing, migration 026 preservation, migration 047 forward-only evolution, and consumer boundaries.

Critical compatibility finding: migration 047 currently compares snapshot merchandise subtotal and payable total directly to legacy order columns before its legacy-version rule. Because migration 026/current order writers preserve equality of those columns, a discounted or charge-bearing OFG-02 snapshot cannot pass the existing validator. The new version branch must reconcile the OFG-02 header and child evidence without equating its gross merchandise/payable to legacy subtotal-only columns. The legacy branch must retain current behavior.

A further transaction-ordering constraint is now explicit: an immediate header trigger cannot validate child rows that have not yet been inserted. The final design must insert child evidence before the immutable header using safe deferred references, or use a deferred finalization validator. It must not make an OFG-01 snapshot mutable.

## 4. Trusted input adapter

Added `src/domain/rinovyx-order-financial-input-adapter.ts` and `RINOVYX-ORDER-FIN-OFG-02-TRUSTED-INPUT-ADAPTER-001.md` (R0.1.0). The pure adapter accepts only tenant/order-scoped persisted order-item evidence plus separately loaded trusted discount and charge-component evidence. It rejects identity/currency mismatches and discount references to items outside the order, then maps the validated evidence to the calculation kernel. It accepts no HTTP request payload and performs no database access.

The adapter is deliberately not wired to the confirmation route. The repository currently lacks approved, authoritative discount, tax, shipping and other-charge evidence sources; the current route still creates a legacy subtotal-only snapshot. Missing financial evidence must not be converted to zero. Validator evolution and persistence/RLS gates also remain open.

## 5. Deliberately not implemented

- No executable SQL migration or database operation.
- No child tables created in a database.
- No RLS/grant changes; separate Founder authorization required for new OFG-02 tables.
- No order confirmation/API integration.
- No receipt, commission, ledger, billing or payment consumer changes.
- No production data, backfill, financial posting, provider, worker, cutover, merge, release or deployment.

Migration 026 and 047 remain unchanged. Existing OFG-01 snapshots remain immutable.

## 6. Verification status

No TypeScript compiler, build, unit/integration test, migration syntax check, PostgreSQL test or CI workflow was run. No correctness or release-readiness claim is made. Test execution requires separate explicit Founder authorization.

## 7. Current disposition

- Calculation kernel: implemented, unverified; outputs net merchandise only and does not assert commission eligibility.
- Trusted input adapter: implemented as a pure module, unverified and not integrated.
- Evidence repository ports: interfaces and explicit evaluation outcome types defined; no database implementation.
- Persistence contract: design draft.
- Compatibility/validator plan: R0.3.0 design update, including legacy/OFG-02 version branches and transaction-safe child-evidence validation.
- Trusted input adapter contract: R0.1.0, design/implementation boundary recorded.
- Evidence repository ports contract: R0.2.0, with explicit evaluated-none/unavailable/conflicted outcomes.
- Database persistence and API integration: not implemented.
- RLS/grants: unchanged; separate authorization gate.
- Tests/build/typecheck/CI: not run; separate authorization gate.
- PR #177: untouched; must remain Open / Draft / Not Merged.

**Disposition: PARTIAL — NON-PRODUCTION ONLY — NOT VERIFIED — NOT READY FOR INTEGRATION.**


## 7. Latest source-only review

- Added runtime validation for component-state values.
- Enforced that NOT_APPLICABLE components cannot be payable.
- Canonicalized item-line ordering by immutable item ID so equivalent input line permutations produce a stable output ordering.
- Removed the kernel's former `commissionEligibleMerchandiseMinorUnits` output. Order calculation cannot establish actual receipt, fulfillment or campaign attribution; commission eligibility remains a separate downstream financial decision governed by those evidence sources.
- These changes were not compiled or tested. No runtime correctness claim is made.
- Latest comparison observed during this update: 16 commits ahead, 0 behind the design baseline. Branch HEAD was not inferred from the compare summary.


## 8. Commission boundary correction

The calculation result no longer exposes a field named `commissionEligibleMerchandiseMinorUnits`. The pure order calculation cannot establish actual customer funds received, fulfillment, or valid campaign attribution. Those are separate evidence gates under the approved commission policy. Net merchandise is a calculation output only; no commission accrual, assessment, posting or collection is implied.

Comparison immediately before this progress update: 18 commits ahead and 0 behind the design baseline.
