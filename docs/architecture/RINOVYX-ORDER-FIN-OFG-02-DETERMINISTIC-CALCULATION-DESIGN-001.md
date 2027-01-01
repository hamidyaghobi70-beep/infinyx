> **JANUARY 2027 SUPERSESSION NOTICE — DOWNSTREAM COMMISSION GATES.** This December OFG-02 design remains a draft technical calculation reference, but its statement that commission eligibility is subject to fulfillment/receipt/accepted-agreement gates and that OFG-02 must not change commission posting is superseded by the January 2027 seller-paid 7% commission assessed once at seller acceptance. The pure calculation and immutable evidence concepts may remain useful; they do not authorize a receipt-gated commission trigger or production integration. Current commission target and compatibility blockers are documented in draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

# RINOVYX OFG-02 — Deterministic Order Financial Calculation Design

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-DESIGN-001`
- Revision: `R0.1.0`
- Status: `DRAFT — ARCHITECTURE DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION`
- Parent: `RINOVYX-ORDER-FIN-GAP-CLOSURE-001`, `RINOVYX-ORDER-FIN-SCHEMA-DESIGN-001`
- Prerequisite: OFG-01 verified on isolated branch; not merged.
- Design baseline: `docs/rinovyx-ofg-02-design`, parent commit `2256b395dec6e8ee836e96af730d30c8ae769a70`.

> This artifact specifies behavior and acceptance boundaries only. It contains no executable code or SQL and authorizes no implementation, migration, database operation, test execution, production access, financial posting, provider, worker, cutover, merge, release or deployment. All unresolved tax, legal, pricing and denomination rules remain open.

## 1. Purpose and non-goals

OFG-02 defines a deterministic, server-authoritative calculation contract that produces two distinct financial facts from one confirmed order:

- **Customer payable:** net merchandise + payable tax + shipping + other payable charges.
- **Commission-eligible merchandise:** net merchandise only, subject to the separately approved attribution, fulfillment, receipt and accepted-agreement gates.

OFG-02 must not change receipt validation or commission posting. Those are later independent shadow/cutover packages. It must not reinterpret historical orders or invent missing historical tax, shipping, discount or denomination evidence.

## 2. Exact implementation baseline and constraints

The OFG-01 branch currently contains:
- `orders.subtotal_minor_units` and `orders.total_minor_units`, constrained equal by migration 026.
- `order_items` with immutable unit-price and line-total snapshots, where line total is unit price × quantity.
- `rinovyx_order_financial_snapshots` from migration 047, one row per tenant/order, immutable, with subtotal, discount, tax, shipping, other-charge and payable integer minor-unit fields.
- Snapshot validation for `legacy-subtotal-only-v1`, which deliberately requires all non-merchandise components and discount to be zero and requires payable = legacy subtotal.
- Order confirmation currently creates this legacy-only snapshot atomically before changing the order to confirmed.

Consequently, OFG-02 cannot merely populate nonzero header values. It requires a separately reviewed additive schema evolution for line-level discount allocation and typed charge evidence, and a deliberate compatibility design for migration 026's legacy equality constraint. No in-place change is authorized by this design.

## 3. Authoritative money representation

1. Every calculation is performed in integer minor units using arbitrary-precision integer arithmetic (conceptually `BigInt` in application code and `NUMERIC`/checked integer operations in PostgreSQL).
2. Floating-point arithmetic, binary decimal approximations, locale-formatted strings and client-provided totals are prohibited as calculation inputs.
3. A calculation context contains exactly one canonical currency code and one minor-unit exponent. Every product price, discount, charge, tax input, snapshot line and output must match that context.
4. Before persistence, every result must be within the schema's documented signed integer and business maximum. Overflow is a hard failure; never clamp or wrap.
5. Currency code and exponent are immutable per confirmed snapshot. Currency conversion is a separate explicit operation with a versioned source rate, direction, exact factor/rational representation, timestamp and rounding rule. OFG-02 must not silently convert IRR↔toman or apply a display conversion twice.
6. Formatting for API/UI is presentation only. Parsing user input into canonical minor units must be a validated boundary operation with a named denomination and explicit conversion factor.

### Iran denomination boundary

The known 10:1 relationship between toman and rial is not sufficient by itself to authorize an implicit conversion rule. The design requires:
- an explicit input denomination (e.g. IRR or toman);
- canonical stored currency and exponent;
- a versioned conversion factor and direction;
- exact integer conversion where mathematically possible;
- a defined rejection/rounding rule for values that cannot be represented exactly;
- immutable source and converted values for audit.

**Open decision:** Founder/legal/accounting must confirm the canonical V0.1 storage denomination and user-facing denomination contract before implementation. No conversion is assumed by this document.

## 4. Financial vocabulary and equations

For each order:

- `merchandise_gross_minor` = sum of each line's captured unit price × captured quantity.
- `merchandise_discount_minor` = sum of deterministic discount allocations.
- `net_merchandise_minor` = merchandise gross − merchandise discount.
- `tax_payable_minor` = sum of explicit payable tax components.
- `shipping_payable_minor` = sum of explicit payable shipping components.
- `other_payable_minor` = sum of explicit other components marked payable.
- `customer_payable_minor` = net merchandise + tax payable + shipping payable + other payable.

Required invariants:
- (0 \le discount_i \le gross_i) for every line.
- (0 \le merchandise\_discount \le merchandise\_gross).
- (net\_merchandise \ge 0).
- All component and aggregate sums reconcile exactly.
- Customer payable is non-negative and within bounds.
- Commission basis is net merchandise, never customer payable.
- Receipt basis is customer payable, never net merchandise.
- A missing component is not equivalent to an explicit zero.

Tax included in displayed product prices, tax added at checkout, discounts affecting tax basis, exemptions, shipping taxability, tax rounding level and jurisdiction-specific tax rates are policy inputs requiring legal/accounting approval. The engine may calculate only from a complete, versioned, approved tax instruction set. It must not infer tax law or invent a rate.

## 5. Calculation input contract

The server builds an immutable calculation context from authoritative records. It must include:

| Input | Authority / validation |
|---|---|
| Tenant and actor | Authenticated principal + active membership; never trusted from body |
| Order and item IDs | Locked draft order and persisted order items |
| Product price | Captured server-side product price; not a client total |
| Quantity | Persisted positive integer; bounded |
| Currency/exponent | Order context; exact match across every input |
| Discount | Explicit eligible promotion/discount instruction, source, scope, version and cap |
| Tax | Approved tax-rule version, jurisdiction/evidence and taxable base |
| Shipping | Explicit seller/carrier quote or approved zero; amount and source |
| Other charge | Enumerated type, payable flag, amount and source evidence |
| Calculation policy | Immutable calculation version and effective policy references |
| Time | Database-owned capture/confirmation time where required |

Unknown, stale, conflicting, cross-tenant or incomplete inputs fail closed. Client-provided calculated amounts may be accepted only as comparison hints and must never determine the persisted result.

## 6. Discount allocation algorithm

### 6.1 Proposed default: proportional largest-remainder allocation

For a fixed order-level merchandise discount (D), allocate against each eligible line's gross amount (G_i), with (G=\sum G_i). Reject (D<0), (D>G), or (G=0) with (D>0).

For each line:
1. Compute exact integer numerator (N_i=D\times G_i) using arbitrary precision.
2. Set base allocation (A_i=\lfloor N_i/G\rfloor).
3. Compute remainder (R_i=N_i\bmod G).
4. Compute residual (Q=D-\sum A_i).
5. Give one additional minor unit to the (Q) lines with the largest (R_i). Resolve equal remainders by stable ascending immutable order-item ID.
6. Persist the algorithm identifier/version, eligible line set, gross basis, discount input, every allocation, remainder rank and tie-break evidence.

Then prove (sum A_i=D) and (0\le A_i\le G_i) for every line. If the constraints cannot be satisfied, reject the calculation; do not silently redistribute to ineligible lines.

This is the proposed default for one order-level discount. Line-specific discounts remain attached to their eligible line and are not reallocated across the order. Stacking multiple discounts requires an explicit ordered policy and separate allocation pass per discount; it is not inferred.

### 6.2 Discount eligibility and caps

Every discount instruction must declare:
- source and immutable promotion/version reference;
- eligible items/categories and excluded items;
- fixed amount or percentage basis;
- maximum discount and currency;
- whether shipping/tax/other charges are excluded from its base;
- stacking priority and combination policy;
- start/end/effective timestamp and usage constraints;
- whether it is funded by seller or third party, if relevant to accounting.

Discounts cannot create negative merchandise lines, cash-like balances or hidden payable charges. Any discount that exceeds eligible merchandise gross is rejected unless a separately approved rule explicitly defines a capped result.

### 6.3 Rounding

- Percentage calculations use integer rational arithmetic: numerator and denominator are explicit.
- The rounding mode (floor, half-up, half-even, etc.) is policy-versioned and applied at a named boundary.
- No repeated rounding between intermediate steps.
- Aggregate and line allocation sums must reconcile exactly.
- A change in rounding mode requires a new calculation version; never recalculate old snapshots under a new mode.

**Open decision:** approve the rounding mode and discount stacking policy before implementation. Largest remainder is the proposed allocation method, not a claim of Founder approval.

## 7. Tax, shipping and other payable components

Each component must be independently represented with:
- stable component ID;
- type and subtype;
- amount, currency and exponent;
- payable / non-payable classification;
- source (seller input, carrier quote, approved tax service/rule or other evidence);
- source reference and version;
- taxable basis and calculation method when relevant;
- rounding mode and effective time;
- explicit state: KNOWN_ZERO, KNOWN_NONZERO, UNKNOWN, NOT_APPLICABLE or CONFLICTED.

Only KNOWN_ZERO and KNOWN_NONZERO can satisfy a required component. UNKNOWN and CONFLICTED block a COMPLETE snapshot. NOT_APPLICABLE is valid only with a rule/evidence reference.

Shipping is payable only when an explicit amount is supplied or an approved rule establishes zero. Tax is never assumed zero merely because no tax integration is connected. Other charges must come from a closed allow-list and must state whether included in customer payable. Non-payable informational adjustments must not be added to payable.

## 8. Snapshot schema evolution proposal

Keep migration 047's immutable header as the OFG-01 baseline, but evolve it only through a new forward-only migration after separate authorization. Proposed additive logical structures:

1. **Header evolution:** add completeness state, calculation algorithm/version, discount policy reference, tax policy reference, denomination/conversion evidence and source digest. Reconcile header totals to child rows.
2. **Item allocation table:** tenant/order/snapshot/item identity, captured gross, discount allocation, net line, allocation algorithm/version, stable remainder/tie-break evidence. One row per order item.
3. **Typed charge table:** tenant/order/snapshot identity, component type/subtype, amount, currency/exponent, payable flag, source evidence, tax basis/rule and explicit component state.
4. **Calculation audit record:** calculation input digest, policy versions, actor/correlation, calculation timestamp, output digest and deterministic replay metadata. Avoid storing unnecessary personal data.

Use tenant-consistent composite foreign keys, uniqueness, amount bounds, exact sum constraints or deferred validation triggers, immutable update/delete guards, and RLS ENABLE + FORCE with least-privilege access on new tables. Any required grant or policy change is separately scoped and authorized. Do not silently broaden permissions on existing tables.

A COMPLETE snapshot requires:
- exactly one allocation for each persisted order item;
- no allocation for an unrelated/cross-tenant item;
- exact gross/discount/net reconciliation;
- every required charge category resolved to explicit known value or evidence-backed zero/not-applicable;
- exact header/component reconciliation;
- currency/exponent consistency;
- valid policy versions and input provenance;
- no overflow or negative result.

The schema must distinguish an OFG-01 legacy-only snapshot from an OFG-02 complete calculation. Historical OFG-01 rows are not upgraded by inventing missing evidence.

## 9. Atomic confirmation algorithm

Within one tenant-authorized transaction:
1. Derive tenant and actor from authenticated server context.
2. Lock the draft order; reject non-draft status.
3. Lock or otherwise consistently snapshot every authoritative price/promotion/charge input.
4. Validate tenant, currency, exponent, quantity, product status, policy version and effective time.
5. Calculate gross line amounts with checked integer arithmetic.
6. Apply eligible line discounts and order-level discounts in the approved order.
7. Allocate order-level discount deterministically and persist allocation evidence.
8. Calculate net merchandise.
9. Calculate each approved tax component from versioned rule inputs.
10. Resolve shipping and other payable components from explicit evidence.
11. Validate all totals, bounds, completeness and exact sums.
12. Insert the immutable header, item allocations, charge components and calculation audit evidence.
13. Validate the snapshot through database constraints/deferred consistency checks.
14. Transition order to confirmed and append security audit evidence.
15. Commit.

All steps succeed or all roll back. A failed calculation must leave the order draft and must not leave partial financial evidence. Concurrent confirmation must serialize on the order lock; a retry must return the already-confirmed result without creating another snapshot or duplicate financial event. Idempotency keys/correlation identifiers must be scoped to tenant and operation.

## 10. Compatibility and migration strategy

- Do not change the meaning of legacy `orders.total_minor_units` in place without a separately reviewed migration plan.
- Migration 026's equality constraint must be explicitly addressed for new nonzero discounts/charges. Preferred approach: preserve legacy columns as legacy compatibility fields and introduce a versioned, complete snapshot as the new financial authority; revise or replace only the necessary legacy constraints in a later authorized additive migration.
- Do not create a snapshot payable amount that conflicts with migration 047's current validator until that validator's replacement has been reviewed and authorized.
- Existing OFG-01 `legacy-subtotal-only-v1` snapshots remain immutable and are not rewritten as complete OFG-02 snapshots.
- Historical orders lacking source evidence remain legacy/incomplete; no automatic backfill is included.
- Receipt and commission consumers remain unchanged in OFG-02.

## 11. Failure and recovery behavior

| Failure | Required behavior |
|---|---|
| Invalid/expired promotion | Reject confirmation with stable domain error |
| Tax rule unavailable/ambiguous | Fail closed; do not infer zero |
| Shipping quote absent | Require explicit known-zero or known amount per policy |
| Currency/exponent mismatch | Reject before writes |
| Overflow or out-of-range amount | Reject and roll back |
| Allocation residual cannot reconcile | Reject and roll back |
| Duplicate/concurrent confirmation | Serialize; one snapshot only |
| Process crash before commit | Transaction rollback; order remains draft |
| Retry after committed confirmation | Return existing immutable result; no duplicate |
| Audit evidence failure | Roll back confirmation if audit is part of required atomic boundary |
| Historical snapshot is legacy-only | Preserve it; do not relabel or overwrite |

Errors must not disclose cross-tenant existence or internal SQL details. Operational reconciliation must be read-only until separately authorized.

## 12. Observability and audit

Record calculation version, input digest, output digest, source policy versions, actor/tenant, correlation ID, timestamp, currency/exponent and deterministic allocation evidence. Logs must not contain customer secrets or unnecessary personal data. Metrics should count successful calculations, incomplete input failures, overflow, currency mismatch, discount rejection, tax-rule unavailable, concurrent confirmation conflicts and replay/idempotency outcomes.

A deterministic replay tool may be designed later, but must be read-only by default and may not rewrite snapshots.

## 13. Explicit unresolved decisions

| Decision | Proposed default | Required closure |
|---|---|---|
| Canonical currency and toman/IRR boundary | No implicit conversion; canonical currency chosen explicitly | Founder + accounting |
| Discount stacking order | Versioned ordered passes; no implicit stacking | Founder |
| Order-level discount allocation | Largest remainder, stable item-ID tie-break | Founder approval of policy |
| Percentage rounding mode | Explicit named mode, no floating point | Founder + accounting |
| Tax-inclusive vs tax-exclusive prices | No assumption | Legal/accounting |
| Tax jurisdiction/rates/exemptions | Approved versioned rule inputs only | Legal/accounting |
| Shipping zero / unknown semantics | Evidence-backed state | Founder |
| Other-charge allow-list | Closed enum and payable flag | Founder + accounting |
| Legacy column treatment | Preserve as compatibility; snapshot is authority after cutover | Architecture + migration review |
| Idempotency key contract | Tenant + operation + stable request key | Architecture/security review |

No production pricing or tax rate is defined here.

## 14. OFG-02 acceptance gates

Implementation cannot be considered accepted until:
- pure arithmetic tests prove deterministic results, overflow protection and exact reconciliation;
- property-based tests prove allocation sums, bounds and deterministic tie-break behavior across generated inputs;
- PostgreSQL tests prove schema constraints, RLS, immutability and actual app-role least privilege;
- transaction tests prove atomic rollback and concurrent confirmation safety;
- API tests prove client totals are ignored and tenant context is server-derived;
- compatibility tests prove historical OFG-01 snapshots and legacy order reads remain stable;
- tax/shipping/discount policy versions are explicitly supplied and validated;
- the exact tested commit SHA and all test artifacts are registered;
- independent technical audit is complete.

No tests are run by this design. Their execution requires separate Founder authorization.

## 15. Authorization and disposition

This design does not authorize source changes, SQL/migrations, tests, database operations, RLS/grant changes, production data access, backfill, receipt/commission changes, financial posting, providers, workers, cutovers, publication, merge, release or deployment.

**Disposition: DRAFT — ARCHITECTURE DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION.** Financial readiness remains NOT ESTABLISHED / RELEASE HOLD. PR #177 remains Open/Draft/Not Merged.
