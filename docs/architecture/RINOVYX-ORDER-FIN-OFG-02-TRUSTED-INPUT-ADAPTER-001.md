# RINOVYX OFG-02 — Trusted Input Adapter Contract

- Document ID: `RINOVYX-ORDER-FIN-OFG-02-TRUSTED-INPUT-ADAPTER-001`
- Revision: `R0.1.0`
- Status: `NON-PRODUCTION IMPLEMENTATION — UNVERIFIED — NOT CONNECTED TO API`
- Branch: `feature/rinovyx-ofg-02-calculation-engine`

## Purpose

Define a strict boundary between persisted order evidence, trusted policy/evidence repositories and the pure OFG-02 calculation kernel. The adapter accepts no HTTP request object and no client-supplied monetary values.

## Implemented boundary

`src/domain/rinovyx-order-financial-input-adapter.ts` provides:
- A tenant-scoped draft order identity.
- Persisted order-item evidence carrying tenant/order identity, immutable item ID, quantity, unit price and currency/exponent.
- Separately loaded discount evidence carrying tenant/order identity and explicit policy version/stacking order/eligibility.
- Separately loaded tax, shipping and other component evidence carrying tenant/order identity, currency/exponent, explicit state, payable classification, evidence reference and policy version.
- Cross-tenant, cross-order, currency mismatch, duplicate item and out-of-order eligibility rejection before kernel invocation.
- A pure adapter and a convenience function that invokes the deterministic calculation kernel.

The adapter strips tenant/order envelope fields only after validating them and passes the remaining policy evidence into the kernel.

## Trusted source requirements

The adapter does not itself prove that a caller is trusted. Its future caller must obtain all inputs inside the same tenant-scoped transaction after locking the draft order:
1. Order and order-item rows from the database, not request payloads.
2. Discounts from a versioned, effective, authorized policy repository.
3. Tax/shipping/other components from explicit, authoritative evidence sources.
4. Component zero and not-applicable classifications only when backed by policy/evidence.
5. A stable calculation version and discount stacking policy version.

The current repository does not yet provide a complete approved source for discount rules, tax jurisdiction/rates, shipping treatment or other charges. Missing sources must not be represented as zero. The adapter therefore cannot yet be wired into the existing confirmation route.

## Current API compatibility blockers

- The existing confirmation route creates `legacy-subtotal-only-v1` and does not load discounts or charge evidence.
- The existing order schema has frozen unit-price/quantity/item identities but no approved discount or charge-evidence repository.
- Migration 047's validator is legacy subtotal-only and must be evolved forward-only before an OFG-02 snapshot can be persisted.
- Receipt recording still reads legacy `orders.total_minor_units`; it must not silently switch to the OFG-02 snapshot.
- Migration 026's equality constraint remains untouched.

## Safety and transaction contract

The eventual application service must lock the draft order, load all trusted evidence under the same tenant transaction, call the adapter/kernel, persist immutable header and child evidence atomically, and confirm only after database reconciliation. No partial writes may survive a failure. Retries must return the existing immutable snapshot, not create another.

The adapter is pure and performs no database access, network access, policy lookup, conversion, persistence, commission eligibility decision, payment receipt, ledger posting or financial activation.

## Verification and authorization

No tests, typecheck, build, CI, database operation, migration execution, RLS/grant change, API integration or production access was performed. Each remains subject to its existing separate authorization gate.

**Disposition: ADAPTER IMPLEMENTED AS A PURE NON-PRODUCTION MODULE; NOT VERIFIED; NOT INTEGRATED; NO FINANCIAL PATH ENABLED.**
