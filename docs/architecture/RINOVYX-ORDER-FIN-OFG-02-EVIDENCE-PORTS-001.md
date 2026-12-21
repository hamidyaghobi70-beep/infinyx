# RINOVYX OFG-02 — Trusted Financial Evidence Repository Ports

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-EVIDENCE-PORTS-001`
- Revision: `R0.3.0`
- Status: `PORT CONTRACT — NO DATABASE IMPLEMENTATION — NOT APPROVED FOR MIGRATION`
- Branch: `feature/rinovyx-ofg-02-calculation-engine`

## 1. Purpose

Define the narrow read ports required to supply OFG-02 with tenant-scoped persisted order data and trusted policy/evidence. This is an application boundary contract only. It does not create tables, SQL, database repositories, API routes or a transaction manager.

## 2. Single-transaction invariant

The future caller must establish one tenant-authorized database transaction, lock the draft order, and use the same transaction for all evidence reads and the later atomic persistence operation. Every repository method receives the same transaction handle and scope. A method must not open an independent connection or silently fall back to a global/unscoped query.

The transaction scope must identify exactly one tenant and order. Implementations must validate the scope against authenticated server context, not merely trust the TypeScript object.

## 3. Port responsibilities

### Draft order and items

- Lock and return only a draft order belonging to the transaction tenant.
- Load frozen order-item IDs, quantities, unit prices and currency/exponent from persisted rows.
- Reject missing items, duplicate IDs, mismatched currency/exponent, archived/unavailable products where the applicable order policy requires it.
- Do not reload mutable current product prices as a replacement for the order's frozen price evidence.

### Discounts

- Return only effective, approved, immutable/versioned fixed-discount evidence.
- Include stable discount ID, fixed minor-unit amount, explicit stacking position, eligibility set and policy version.
- Eligibility and stacking must come from a versioned policy evaluation, never request payload.
- Percentage discounts, coupon stacking, caps, exclusions, campaign precedence and rounding are unresolved until a Founder-approved policy exists.
- The port now uses a discriminated evaluation result: `evaluated_none`, `evaluated_with_discounts`, `unavailable`, or `conflicted`. Only the two evaluated states are eligible to proceed; unavailable/conflicted fail closed. A successful no-discount result carries policy version and evidence reference.

### Tax, shipping and other payable components

- The port returns a discriminated result: `complete` with explicit components and source version, `incomplete`, or `conflicted`. A complete result must contain explicit state for each required kind: KNOWN_ZERO, KNOWN_NONZERO, NOT_APPLICABLE, UNKNOWN or CONFLICTED.
- Known zero/nonzero and not-applicable states require traceable evidence/policy versions.
- UNKNOWN, CONFLICTED or missing required kinds block COMPLETE calculation.
- Do not assume tax rates, tax jurisdiction, tax-inclusive/exclusive pricing, shipping taxability, delivery charges, exemptions or other fees.
- Multiple components of one kind, aggregation, component precedence and zero/fully-discounted order handling remain open policy/schema decisions.

### Version providers

- Calculation algorithm and discount stacking policy versions must be immutable identifiers selected by server-side policy.
- Unknown versions must be rejected. Version selection cannot be controlled by HTTP clients.

## 4. Trust model

TypeScript interfaces are not a security boundary. Repository implementations must enforce:
- Authenticated tenant context and database tenant isolation.
- Order ID scope and row-level tenant checks.
- Same-transaction consistency and order locking.
- Approved/effective policy version and evidence provenance.
- No client-supplied monetary values, tax classifications or eligibility decisions.
- No implicit currency conversion or rounding.

## 5. Evaluation result semantics

The code port distinguishes successful policy evaluation from missing source data. `evaluated_none` is not interchangeable with `unavailable`; only a successful evaluation can attest that no discounts apply. Component evidence similarly distinguishes a complete result from incomplete or conflicted source data. The application layer must map unavailable/incomplete/conflicted outcomes to a non-confirmable result, never to zero values.

## 6. Current blockers

- No approved authoritative discount-policy repository is identified.
- Tax jurisdiction/rate and tax treatment are unresolved.
- Shipping charge and shipping taxability sources are unresolved.
- Other charge catalog and applicability are unresolved.
- The meaning of “policy evaluation completed with no discount” needs an explicit evidence result rather than an unqualified empty list.
- New OFG-02 evidence tables and their RLS/grants require separate Founder authorization before executable migration preparation or database application.
- Existing migration 026/047 and OFG-01 table access controls remain unchanged.

## 7. Deliberately excluded

No SQL, migration, schema mutation, database connection, RLS/grant change, API integration, tests, compiler/build/CI, production data, backfill, payment, commission posting, worker, merge, release or deployment.

## 8. Next design decision

Before implementing concrete repositories, define a policy-evaluation result envelope that distinguishes:
1. Successfully evaluated with zero applicable discounts.
2. Successfully evaluated with one or more approved discounts.
3. Evaluation unavailable/incomplete.
4. Conflicting or invalid policy evidence.

The same explicit result pattern is required for tax, shipping and other component sources. Until those source contracts and business policies are approved, the OFG-02 path must remain disconnected from order confirmation.

**Disposition: PORTS DEFINED ONLY — NO DATABASE OR FINANCIAL PATH ENABLED.**


## 9. Concrete tenant-transaction binding — R0.3.0

The first orchestration interface used a structural object containing caller-supplied `tenantId`, `orderId` and `transactionId`. Those fields were not a security boundary: a caller could construct a lookalike object.

The OFG-02 port contract is now bound to the existing repository type `TenantTransaction` from `src/persistence/tenant-transaction.ts`:
- The caller passes the genuine transaction created by `withTenantTransaction`.
- The orchestrator verifies the transaction through `getTenantTransactionContext(transaction, principal)`, which checks the internal transaction-context registry and principal identity.
- Tenant identity is derived from that verified context, not from a request selector or a structurally supplied scope object.
- The order ID is a separate UUID-validated resource selector.
- Every repository method receives the exact same `TenantTransaction` object and the order ID; policy-version methods receive that same transaction object.
- A forged transaction object, forged principal, invalid order UUID, missing order or cross-tenant returned order is rejected before calculation.

This is an application-layer authenticity check, not a concrete PostgreSQL evidence repository. A future repository must still use only `transaction.query`, never open a separate connection, and must be invoked inside the existing `runAuthorizedTenantOperation` permission boundary. The caller remains responsible for the relevant operation permission; transaction authenticity alone does not authorize an order mutation.

Synthetic unit tests exercise the genuine transaction-context mechanism using the existing `withTenantTransaction` wrapper and a fake SQL client. This does not replace PostgreSQL/RLS integration tests.

**Disposition:** genuine transaction binding implemented in the application contract; concrete DB repository, persistence and API integration remain unimplemented and gated.
