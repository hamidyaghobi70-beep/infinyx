# FIN-001 — Financial Domain Architecture
**ID:** RINOVYX-FIN-001 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define financial boundaries for subscription revenue, AI usage, commission obligations, payment evidence, reconciliation and audit. This is a logical design contract, not evidence of implementation.

## Domain ownership
- Subscription owns plan/price versions, subscription lifecycle, invoices and subscription adjustments.
- AI Usage owns allowances, reservations, consumption, provider cost observations and usage corrections.
- Commission owns store-specific agreements, qualifying-sale assessments, obligations, settlements and adjustments.
- Payments owns attempts, provider references, authenticated events and reconciliation observations.
- Financial Audit owns immutable audit evidence, discrepancies and controlled correction workflows.
- Integration owns transactional outbox, consumer inbox and retry/dead-letter metadata.

Each domain owns authoritative records. Cross-domain reporting is read-only and cannot mutate source ledgers.

## Invariants
1. Subscription, AI usage and commission remain separate financial domains and ledgers.
2. Subscription purchase/discount never silently changes commission terms.
3. Commission settlement never renews subscription.
4. AI credit exhaustion never creates commission debt.
5. Payment evidence alone does not define entitlement or commission eligibility.
6. Prices, discounts, agreements and metering coefficients are immutable versioned snapshots.
7. Financial records are append-only; corrections use linked reversal/adjustment entries.
8. Tenant identity is derived from authenticated server context.
9. Unknown external outcomes remain unresolved until reconciliation.

## Deployment shape
Initial target: modular monolith with explicit module ownership and narrow ports. Separate physical databases or microservices are not required. Boundaries must remain enforceable and extraction-ready.

## Dependencies and open decisions
Depends on existing store, membership, order and commission domains. Legal seller, jurisdiction, tax/invoice rules, payment provider, final refund policy and actual AI/infrastructure costs remain open.

## Acceptance
Every financial event has one owning domain; cross-domain references are immutable; ledgers are reconstructable; tenant isolation is testable; unresolved decisions remain gated.

## Non-authorization
No schema, migration, database permission/RLS change, provider integration, payment operation, worker activation, production enforcement, deployment, release or onboarding is authorized.