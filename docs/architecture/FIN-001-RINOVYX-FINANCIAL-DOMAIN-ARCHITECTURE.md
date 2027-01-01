> **JANUARY 2027 SUPERSESSION NOTICE — FINANCIAL POLICY OVERRIDE.** The December 20 policy override below is superseded for commission funding/trigger and V1 assistant scope. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value (tax/shipping excluded); buyer pays seller directly; RINOVYX-funded buyer credit is separate with a distinct seller receivable; RINA marketing assistant only in V1; no RINOVYX-managed two-hour delivery deadline. Preserve the general financial-domain separation, ledger, audit and security principles only where compatible; do not implement the old buyer-deposit or three-assistant assumptions.

> **CURRENT V1 POLICY OVERRIDE (2026-12-20).** This is a general financial-domain architecture, not the current commercial offer. RINOVYX V1 is commission-only: no mandatory seller subscription or paid plan catalog. Commission is a flat 7% for all eight categories and is funded by the buyer-paid refundable 7% deposit; the deposit remains a liability until buyer confirmation or the seller-notice 2-hour objection window expires without a timely objection, subject to applicable law. Subscription billing is future-release design only. AI usage/cost and ledger/security/recovery patterns remain relevant, but provider activation is gated by independent budgets and reconciliation for all three assistants. See the current-model contract and canonical decision register.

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

## Repository evidence reconciliation (R0.1.1)

Read-only review of PR branch HEAD `7c5f4c1be46fe98afafbc2e29b18415a13d4cbbe` distinguishes design from implementation:

- Commission has a PostgreSQL-backed runtime foundation, dedicated API routers, migrations and a commission financial ledger.
- Subscription has plan-catalog, lifecycle, entitlement, application-service, payment-reconciliation and PostgreSQL adapter source plus unit tests. The PostgreSQL adapter states that it is not wired to an API route and requires proposed tables; the branch migration inventory contains no subscription schema migration.
- No dedicated AI usage reservation/metering ledger or quota-enforcement module was identified in the reviewed source tree. Agent/model runtime code is not evidence of financial usage metering.
- The authenticated RINOVYX router mounts commission and seller operations but does not mount a subscription API. No AI usage API is mounted.
- Existing platform finance routes provide manual payment-submission review; they are not a generic online payment gateway.

These findings are evidence snapshots, not claims that later commits cannot change the state. The architecture remains the target design; implementation status must be rechecked at the exact commit under review.
