> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX — Order Financial Data Contract
**ID:** RINOVYX-ORDER-FIN-DATA-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-FIN-CONTRACT-CLOSURE-001  
**Related decisions:** DEC-FIN-01, DEC-FIN-02, DEC-FIN-03, DEC-FIN-04, DEC-FIN-08, DEC-FIN-09, DEC-FIN-10, DEC-SEC-01.

> This document specifies a logical contract only. It does not authorize source-code changes, migrations, database grants/RLS changes, provider integration, payment collection, money movement, billing, worker activation, publication, merge, release or deployment.

## 1. Purpose and disposition

The existing order model stores a subtotal and total that are constrained to be equal. It does not persist independently attributable merchandise discounts, tax, shipping, other charges, refunds or their allocations. The payment receipt path asserts full payment equal to the complete order total. The commission assessment path currently treats `total_minor_units` as eligible net merchandise.

That implementation cannot prove DEC-FIN-02. The logical contract below is the required target before commission assessment may be represented as compliant with the approved net-merchandise basis.

**Current state:** NOT IMPLEMENTED / NOT ACCEPTANCE-TESTED.  
**V0.1 customer payment:** full-payment seller attestation only, as presently designed. Partial customer-payment support is out of scope.  
**Commission:** only fulfilled, campaign-attributed orders with a valid accepted versioned store agreement may qualify under DEC-FIN-01 and DEC-FIN-04.

## 2. Aggregate boundaries

An Order is the commercial aggregate. Its financial snapshot becomes immutable when confirmed. Changes after confirmation are represented by explicit lifecycle or financial correction events, never by rewriting the original commercial snapshot.

Logical sub-aggregates:
1. Order header and currency/display snapshot.
2. Order merchandise lines.
3. Discount definitions and line allocations.
4. Tax, shipping and other non-merchandise charge components.
5. Payment receipt evidence.
6. Refund/return and chargeback cases with component allocations.
7. Commission eligibility and assessment snapshot (owned by Commission domain, not Order domain).

The Order domain owns the customer payable calculation and its component evidence. The Commission domain independently consumes the immutable order snapshot and applies its own agreement and eligibility policy. It must not mutate Order records.

## 3. Canonical money contract

Every monetary component carries:
- `currency_code` (canonical ISO 4217 code; for Iran use `IRR`, never invent `IRT`);
- `currency_minor_unit_exponent` consistent with the pinned ISO metadata;
- signed or unsigned integer `amount_minor_units` with domain-specific non-negative constraints;
- original display amount in integer toman where the display denomination is TOMAN;
- `display_denomination` and immutable conversion-rule version;
- creation/effective timestamps and source reference.

No floating-point values. No implicit currency conversion. All components within an order must share exactly the same canonical currency and exponent. Cross-currency order components are rejected. Provider currency evidence, if added in a separately approved design, remains immutable and distinct from normalized ledger values.

For IRR exponent zero, 1 toman = 10 IRR units. Conversion uses checked integer arithmetic. The canonical amount is authoritative; the display snapshot must reproduce it exactly.

## 4. Required logical fields

### 4.1 Order header financial snapshot

| Field | Type / invariant | Purpose |
|---|---|---|
| order_id, tenant_id | Stable IDs; tenant-scoped FK | Aggregate identity |
| status | Existing lifecycle enum | Draft/confirmed/fulfilled/cancelled |
| currency_code | ISO 4217; pinned metadata | Canonical currency |
| currency_minor_unit_exponent | Matches currency metadata | Integer precision |
| display_denomination | Enum, e.g. TOMAN | Customer-facing denomination |
| display_conversion_rule_version | Immutable version | Reproducible display |
| merchandise_subtotal_minor_units | Non-negative integer | Sum of merchandise lines before discounts |
| merchandise_discount_minor_units | Non-negative integer | Total allocated merchandise discounts |
| merchandise_net_minor_units | Derived, non-negative | Subtotal less merchandise discounts |
| tax_minor_units | Non-negative integer | Separately excluded component |
| shipping_minor_units | Non-negative integer | Separately excluded component |
| other_charges_minor_units | Non-negative integer | Typed excluded charges |
| customer_payable_minor_units | Non-negative integer | Exact sum payable |
| financial_snapshot_version | Immutable version | Contract/schema semantics |
| confirmed_at | DB-owned timestamp | Snapshot freeze boundary |

The header totals are derived from line/component records and checked transactionally. Do not accept client-supplied totals as authoritative. If cached on the header, they must be recomputed/validated from child rows before confirmation.

### 4.2 Merchandise lines

Each line preserves:
- line ID and order/tenant identity;
- product ID plus product name/SKU snapshot;
- quantity as positive integer;
- unit list price and line gross in canonical minor units;
- currency and exponent snapshot;
- allocated discount amount and discount-allocation rule version;
- line net merchandise amount;
- optional tax classification/rate and tax amount, if tax is legally applicable and reviewed;
- creation sequence and stable deterministic tie-break key.

Invariant: line gross = unit price × quantity using checked integer arithmetic. Line net = line gross − allocated merchandise discount. No line may have negative net.

### 4.3 Discounts

A discount record must include:
- immutable discount ID and type (line, order-wide, coupon, promotion, manual);
- source/campaign reference and authorization evidence;
- amount and currency snapshot;
- eligibility scope (merchandise-only or explicitly non-merchandise);
- stacking/priority policy version;
- deterministic allocation record per eligible line;
- actor and timestamps.

A discount must never silently reduce tax or shipping unless an independently reviewed jurisdiction-specific tax rule explicitly requires that treatment. The commission basis uses only the merchandise discount actually allocated to merchandise.

### 4.4 Tax and shipping

Tax and shipping are separately typed components, never folded invisibly into merchandise net. Each component preserves amount, currency, calculation source/rule version, jurisdiction/classification reference where applicable and evidence. Tax calculation and statutory invoice behavior remain blocked pending written Iranian legal/accounting review. This document does not assert any tax rate or legal treatment.

### 4.5 Payment receipt

Current V0.1 receipt semantics remain seller attestation of full customer payment:
- exactly one accepted full-payment receipt per order in the current schema;
- receipt amount and currency equal the immutable customer payable total;
- database-owned `received_at`;
- immutable actor, tenant, order and idempotency evidence.

A seller assertion is not an external payment-provider verification. No partial-payment allocation is implied. Any future partial payment requires a new Founder policy decision, separate receipt-event model and deterministic allocation policy. An amount mismatch, currency mismatch, duplicate idempotency key or order not eligible for receipt must fail closed.

## 5. Customer payable calculation

At order confirmation:

`customer_payable = merchandise_subtotal - merchandise_discount + tax + shipping + other_charges`

All operands are canonical integer amounts in the same currency/exponent. Every amount must be non-negative after allocation; customer payable cannot be negative. Any additional fee must be typed and versioned rather than inserted into an opaque total.

The sum of merchandise line gross must equal merchandise subtotal. The sum of allocated merchandise discounts must equal merchandise discount. All charge component records must sum to their header totals. The derived customer payable must exactly equal the header payable snapshot.

## 6. Deterministic discount allocation

For an order-wide merchandise discount:
1. Determine eligible merchandise lines under the versioned promotion rule.
2. Compute each eligible line's proportional raw share using integer numerator/denominator arithmetic.
3. Assign each line the floor of its raw share.
4. Compute the remaining minor units after floors.
5. Distribute residual units by descending fractional remainder; ties are broken by stable ascending order-line ID (or another single pinned immutable key).
6. Persist the allocation per line and the algorithm version.
7. Assert that allocations sum exactly to the discount amount and no line allocation exceeds that line's eligible gross.

No random ordering, database return order or floating-point rounding may influence allocation. Re-running with identical inputs and version must produce byte-for-byte identical allocations. Discounts exceeding eligible merchandise gross are rejected unless a separately approved product policy defines a different explicit treatment. For V0.1, reject rather than create negative merchandise net.

## 7. Commission basis and assessment

The Commission domain consumes the immutable order snapshot and does not calculate commission from customer payable.

V0.1 eligible basis:

`eligible_merchandise_basis = merchandise_subtotal - allocated_merchandise_discounts - merchandise_refunds`

Eligibility additionally requires:
- order status fulfilled;
- auditable approved campaign attribution;
- valid seller full-payment receipt matching full customer payable;
- active, accepted, versioned store commission agreement;
- no unresolved eligibility dispute or chargeback hold that policy says must block assessment;
- non-negative amount and matching currency/exponent.

Tax, shipping, other non-merchandise charges and their refunds are excluded from the merchandise basis. A full customer payment receipt does not convert tax/shipping into commissionable revenue. Missing/expired/unaccepted agreement fails closed. The numeric commission rate is an explicit store-agreement input; no default rate may be assumed.

The assessment snapshot stores all source component values and IDs, allocation version, agreement version, accepted evidence, rate basis points, rounding policy, calculated commission, idempotency key and correlation/audit identities.

## 8. Refunds, returns and chargebacks

A refund is a new immutable case with one or more component allocations:
- merchandise principal;
- merchandise discount reversal/recalculation where applicable;
- tax;
- shipping;
- other charges;
- provider fee, if separately evidenced and legally/contractually allocated.

Every allocation links to the original order line/component, payment evidence and any commission assessment. The sum of refund allocations must equal the authorized refund total exactly. Duplicate refund events are idempotently rejected or return the prior result. A refund cannot exceed the remaining refundable amount for its component.

For commission:
- cancellation before fulfillment: no final commission assessment;
- full merchandise refund: linked full reversal of the commission basis/obligation under the approved agreement policy;
- partial merchandise refund: linked proportional adjustment based on the refunded eligible merchandise amount;
- tax/shipping-only refund: no direct commission basis reduction;
- chargeback/dispute: hold the disputed eligible amount pending evidence and final outcome;
- if commission was already paid, use a linked credit/offset or separately approved repayment path; never blindly retry or delete the original posting.

The precise treatment of discount clawback, mixed-line refunds, shipping refunds and provider fees must be captured in versioned policy rules and tested before activation. No legal/tax characterization is inferred here.

## 9. Append-only and concurrency invariants

- Confirmed order financial snapshots are immutable.
- Corrections are new linked records; no posted financial record is edited or deleted.
- All create/confirm/discount/refund/assessment operations are tenant-scoped and transactionally consistent.
- Idempotency keys are unique within their declared tenant/domain/operation scope.
- Assessment uniqueness is enforced by the approved business key (at minimum tenant + order + agreement basis for the current one-assessment model).
- Concurrent requests cannot allocate more discount or refund more component balance than remains.
- Header totals are derived/reconciled under transaction isolation and locking sufficient to prevent write skew.
- Outbox messages, if later activated, are committed atomically with the source event; consumer processing is idempotent and replay-safe.
- Unknown external outcomes remain UNKNOWN_OUTCOME; no blind retry or premature release of reserved amounts.

## 10. Tenant isolation and security

For every new logical record and operation:
- tenant identity is derived from authenticated principal and active membership, not trusted from body/query alone;
- tenant-scoped foreign keys prevent cross-tenant references;
- runtime role has least privilege;
- RLS and grants are verified under the actual runtime role, including pooled-connection context reset;
- cross-tenant negative tests cover reads, writes, foreign-key references, idempotency collisions and audit access;
- privileged financial operations require dedicated permission, fresh MFA where specified, immutable actor and reason;
- logs contain correlation/evidence IDs but no secrets or raw payment credentials.

No schema-level or role-level security change is authorized by this design.

## 11. Required acceptance tests

### Amount and currency
- IRR metadata exponent matches the pinned ISO source.
- Toman↔IRR conversion is exact for boundary and maximum values; overflow and non-integral cases reject.
- All order lines/components share currency and exponent.
- Header totals equal child components exactly; client-supplied inconsistent totals reject.

### Discounts
- Line discounts, order-wide discounts, mixed eligibility and zero-value lines.
- Largest-remainder allocation is deterministic under reordered database results.
- Tie-breaking is stable; allocations sum exactly and never exceed eligible line gross.
- Discount greater than eligible merchandise is rejected.
- Concurrent confirmations cannot apply a discount twice.

### Payments
- Only confirmed/fulfilled order with full exact amount/currency may accept current full-payment receipt.
- Duplicate receipt and idempotency collisions are safe.
- Partial, short, excess, wrong-currency and stale-snapshot receipt attempts reject.
- Seller attestation is never represented as provider verification.

### Commission
- Fulfilled + campaign attribution + full payment receipt + valid accepted agreement are all required.
- Missing/expired/unaccepted rate agreement fails closed.
- Customer payable total cannot be substituted for net merchandise basis.
- Tax/shipping/other charges are excluded.
- Merchandise discount and refund allocations reduce eligible basis correctly.
- Tax/shipping-only refund does not change eligible merchandise basis.
- Chargeback hold, duplicate assessment, linked reversal and paid-commission credit/offset are covered.

### Recovery, audit and isolation
- Concurrent assessment/refund/adjustment operations do not double-post.
- UNKNOWN_OUTCOME is held until authoritative reconciliation.
- Every correction reconstructs from append-only source evidence.
- Tenant A cannot read/write Tenant B records, even through pooled connections or forged identifiers.
- Runtime RLS/grant checks and backup/restore/reconstruction evidence pass on exact HEAD.

## 12. Implementation work packages and dependencies

| Order | Work package | Depends on | Completion evidence |
|---|---|---|---|
| 1 | Freeze order financial snapshot contract | This design + policy | Reviewed field/constraint matrix |
| 2 | Implement amount decomposition | 1 + migration safety plan | Migration tests, exact component reconciliation |
| 3 | Implement deterministic discount allocation | 2 | Property/concurrency tests |
| 4 | Align payment receipt with immutable customer payable snapshot | 2 | Full-payment contract tests |
| 5 | Align commission assessment to net merchandise basis | 2–4 + accepted rate agreement | Eligibility/adjustment tests |
| 6 | Implement component-level refund/chargeback adjustments | 2, 4, 5 | Append-only linked adjustment tests |
| 7 | Complete separate Subscription and AI ledgers | FIN-001/003/004/007 | Independent reconstruction/reconciliation |
| 8 | Tenant security and recovery acceptance | 2–7 | RLS/grants, negative tests, restore evidence |
| 9 | Legal/accounting sign-off | Actual entity and transaction flows | Written Iran-specific advice |
| 10 | Exact-HEAD integrated acceptance | 1–9 | Reproducible CI, security and independent audit |

No item in this table is implementation authorization.

## 13. Open inputs and hard gates

- Numeric commission rate and accepted store-specific agreement are not set by this contract.
- AI quotas and additional-credit pricing await measured, authorized provider/model benchmarks.
- Iranian tax applicability, statutory invoice issuer/type, supplier identity and retention period require written legal/accounting review.
- Provider payment evidence, idempotency and refund reconciliation remain provider-specific and unverified.
- Partial customer payments are out of scope for V0.1.
- Subscription retry, trial eligibility, proration and refund details remain open where not already fixed by approved policy.

## 14. Approval and authorization

**Technical design status:** DRAFT — NOT APPROVED FOR IMPLEMENTATION.  
**Founder approval of technical details:** PENDING.  
**Implementation authorization:** NOT GRANTED.  
**Customer billing / financial activation:** NOT READY / NOT AUTHORIZED.  
**Legal/tax readiness:** NOT VERIFIED.

This document is subordinate to approved Founder policy. If any technical detail conflicts with a Founder decision, the Founder decision prevails and this document must be revised before implementation.
