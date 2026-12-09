# FIN-002 — Subscription Billing Architecture
**ID:** RINOVYX-FIN-002 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define plan selection, invoicing, payment confirmation, activation, renewal, plan change, expiry and cancellation boundaries.

## Commercial design baseline
Founder-approved design anchors: Basic 299,000 toman/month; Professional 699,000; Pro 1,490,000; Business from 3,900,000, contract-based. Design discounts: monthly 0%, quarterly 5%, semiannual 10%, annual 15%. These are not published or purchasable offers.

## Lifecycle
Proposed states: PENDING_PAYMENT, ACTIVE, PAST_DUE, CANCEL_SCHEDULED, CANCELLED, EXPIRED and SUSPENDED. Transitions require expected aggregate version, trusted evidence where applicable and append-only audit.

A pending subscription is not active. Activation requires authenticated and reconciled payment evidence matching invoice, store, amount, currency and idempotency identity. Unknown provider outcomes are neither success nor failure.

## Billing rules
- Invoice snapshots preserve plan, price, period, discount, currency, tax presentation and policy versions.
- Upgrade proration is unresolved and cannot be activated before separate approval.
- Downgrade is designed for the next period.
- Trial is a proposed 7 days; eligibility, payment-card and abuse controls remain open.
- Failed-renewal retry and grace period remain open.
- Expiry does not delete store data or historical records.
- Refunds, reversals and chargebacks use separate linked workflows.

## Logical records
Plan versions, price versions, subscriptions, periods, invoices, changes, payment events and audit events. These are conceptual entities, not current database assertions or migrations.

## Security and consistency
Tenant scope derives from authenticated membership. Billing integrations receive narrow event-ingestion authority. Duplicate events are idempotent. Activation and entitlement snapshot creation must be atomic or durably coordinated through an outbox.

## Acceptance
No unpaid/unknown invoice activates entitlement; duplicate events cannot duplicate activation; historical snapshots remain immutable; concurrent changes are serialized; refund/reversal observations are quarantined; subscription cannot write commission ledger.

## Open decisions
Proration, trial rules, grace period, retries, cancellation cutoff, refunds, chargebacks, tax, invoice/legal requirements and jurisdiction require review and Founder approval.

## Non-authorization
No checkout, provider connection, collection, refund, migration, production route, worker, deployment or release is authorized.

## Repository implementation status (R0.1.1)

The branch contains plan identity/publication guards, pure subscription lifecycle transitions, server-side entitlement evaluation, a tenant-scoped application service, PostgreSQL unit-of-work source, payment reconciliation/processing contracts and refund workflow source, with corresponding subscription tests.

However:
- The plan catalog explicitly leaves all four plans in `draft`, with null price and entitlement-set version references.
- The PostgreSQL subscription adapter explicitly says it is not wired to an API route and requires proposed subscription tables.
- The PostgreSQL payment adapter is explicitly dormant and is not wired to an API or provider.
- The reviewed authenticated API composition does not mount a subscription router.
- The reviewed migration inventory has no subscription-specific schema migration.

Therefore this is a meaningful domain-code foundation, not an operational subscription billing system. No purchase, invoice issuance, payment collection, renewal, paid entitlement activation or expiry enforcement is proven by these files. The FIN-002 target lifecycle remains a design requirement until schema, API, trusted billing boundary, operational wiring and exact-commit tests are verified.


## Currency integration gate (R0.1.2)

The approved commercial anchors are expressed in toman, while the existing money utility validates ISO 4217 currency codes and minor-unit exponents. Subscription price versions and invoices must therefore persist a canonical ISO currency and exact integer amount, while retaining the toman display denomination and the 10:1 toman-to-rial conversion snapshot. Do not activate catalog prices until this representation is reviewed consistently across subscription, order and commission domains.
