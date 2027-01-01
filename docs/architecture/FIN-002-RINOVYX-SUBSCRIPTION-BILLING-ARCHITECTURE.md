> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION FUNDING ONLY.** This is a future-release subscription architecture and does not authorize seller subscriptions, paid plans or billing. Its opening statement that marketplace revenue is a 7% commission settled from a refundable buyer deposit is superseded. Current marketplace commission target is seller-paid at seller acceptance on final discounted merchandise value (tax/shipping excluded). Keep subscription, AI usage and commission as separate domains; revalidate any RINA Marketing Plus or B2B billing design against current approved product scope before activation.

> **FUTURE-RELEASE DESIGN — NOT PART OF CURRENT V1 (2026-12-20).** The plan prices and subscription lifecycle below are not current V1 offers. The first RINOVYX V1 pilot has no mandatory seller subscription; the seller panel, store creation and basic marketplace presence are free, and marketplace revenue is the flat 7% commission settled from the refundable buyer deposit after successful completion. Do not publish, sell, enforce or activate these subscription plans for V1 without a separate Founder decision. Preserve this document for future architecture only.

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


## Deep lifecycle and persistence audit (R0.1.3)

Read-only review of the subscription domain source confirms the following implemented code foundations:
- Pure, version-fenced lifecycle transitions for initial payment, renewal, past-due, scheduled/immediate cancellation, expiry and suspension.
- Tenant-scoped application service with optimistic compare-and-swap and atomic audit contract.
- Plan publication guard that fails closed unless publication state, price version, entitlement version and effective window are configured.
- Pure payment-to-invoice reconciliation requiring a trusted upstream adapter, exact amount/currency/exponent match, invoice period validation and authenticated successful payment evidence.
- Payment processor contract for provider-event identity, payload conflict detection, duplicate suppression, conditional invoice-paid update and subscription/audit transition within one transaction.
- Refund request workflow with idempotency contract, original-payment locking requirement, cumulative refund reservation checks and UNKNOWN_OUTCOME state.

Critical gaps before operational billing:
1. All four in-code plan entries remain `draft`; price and entitlement version IDs and effective windows are null. The approved toman prices and proposed discounts are not loaded into a runtime catalog.
2. No subscription-specific migration was found in the branch migration inventory (44 migrations reviewed). The PostgreSQL adapters reference `rinovyx_subscriptions`, `rinovyx_subscription_audit_events`, invoice and payment-event tables, but these schemas are not present in this branch's migrations.
3. The subscription PostgreSQL unit-of-work is explicitly not mounted to an API route. No authenticated subscription API was identified in the reviewed router composition.
4. The reviewed source tree has no completed invoice issuance service/route or scheduled renewal invoice generator. The payment processor consumes an already-issued immutable invoice snapshot; it does not create the invoice or initiate collection.
5. The payment reconciliation function explicitly does not authenticate provider signatures. It requires an upstream trusted provider/reconciliation adapter. No provider adapter, webhook endpoint or provider account mapping was identified.
6. Refund workflow/application contracts exist, but no PostgreSQL refund adapter, provider refund handoff or refund API was identified. Therefore no refund execution is established.
7. Renewal, expiry and past-due transitions are pure commands. No scheduled worker was identified to issue renewal invoices, process failed renewals, expire entitlements or apply grace/retry policy.
8. Upgrade/downgrade proration and subscription plan-change orchestration are not established in the reviewed source.

Conclusion: the subscription domain is a substantial but dormant code foundation. No end-to-end purchase, recurring billing, refund execution or paid entitlement enforcement is proven. The design-only Founder price baseline must not be activated by changing the plan catalog alone.


## DEC-FIN-05 policy closure and subscription billing contract (R0.2.0)

Approved subscription policy is now reflected as follows:
- Seven-day trial; no automatic conversion to paid.
- Renewal requires reconciled payment evidence.
- Failed payment receives a seven-day grace period.
- Cancellation at period end preserves access through the paid-through period.
- Expiry restricts paid features only; store data and records are retained.
- UNKNOWN_OUTCOME remains unresolved and cannot trigger duplicate collection or entitlement activation.
- Plan pricing/discount design anchors remain unpublished until separate publication/activation authorization.
- Subscription, AI Usage/Cost and Commission remain separate financial domains.

Detailed target behavior and acceptance criteria are specified in `docs/architecture/RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001.md` (R0.1.0).

### Current implementation gap remains unchanged
The plan catalog is draft; subscription persistence schema/migrations, authenticated API wiring, invoice issuance, trusted provider adapter, refund execution and scheduled renewal/grace/expiry workers are not proven operational. Domain source files and tests alone do not establish end-to-end billing.

**Disposition:** design contract drafted; NOT READY for customer billing. No code, migration, provider connection, invoice issuance, payment collection, refund execution, worker activation, entitlement activation, publication, merge, release or deployment is authorized.


## Six-tier catalog supersession (2026-12-13)

The prior four-plan pricing anchors and proposed billing-period discounts in this architecture are superseded by `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md` R0.3.0, catalog `2026-12-10.2`. The current design identities are Free, Base, Professional, Commercial, Enterprise and Special with the monthly price/capacity bands recorded in that policy. Quarterly, semiannual and annual discounts are not approved.

The source-code catalog identity list now matches those six names, but all entries remain draft and have no price version, entitlement version or effective dates. This is identity alignment only; billing remains not implemented and not purchasable.
