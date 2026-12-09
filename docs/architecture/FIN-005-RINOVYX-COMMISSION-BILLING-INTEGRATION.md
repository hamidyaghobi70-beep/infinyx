# FIN-005 — Commission Billing Integration
**ID:** RINOVYX-FIN-005 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define integration between the existing commission domain and shared payment evidence/reporting without merging commission with subscription or AI billing.

## Source of obligation
Commission eligibility derives from the applicable versioned store-specific Commission Agreement and qualifying order/sale event. Seller confirmation of customer payment uses a database-owned timestamp and existing order evidence/dispute rules.

## Lifecycle
SALE_RECORDED → PAYMENT_CONFIRMED → ELIGIBILITY_REVIEWED → COMMISSION_ASSESSED → INVOICED → PAYMENT_PENDING → RECONCILED.

Disputed, returned, cancelled or refunded orders use separately approved exception/adjustment policies. The previously designed 24-hour commission payment period must be verified against authoritative commission documents for trigger, clock semantics, notices and suspension enforcement before activation.

## Ledger invariants
- Assessments reference order, store, agreement version, rate snapshot and eligibility evidence.
- Assessment is idempotent per qualifying order and agreement basis.
- Settlement follows trusted reconciliation.
- Corrections use linked adjustments/reversals.
- Subscription invoices and AI usage never enter commission ledger.
- Commission payment cannot activate or extend subscription.

## Integration
Commission owns assessment, obligation and settlement state. Shared payment infrastructure may carry provider evidence; commission-specific reconciliation determines settlement. Cross-domain reporting is read-only.

## Acceptance
No assessment without qualifying evidence; duplicate events do not duplicate obligations; payment matches invoice/store/currency/amount; disputes remain visible; adjustments preserve evidence; domains remain isolated.

## Open decisions
Commission basis, exclusions, returns/refunds, attribution disputes, contract variations, 24-hour clock semantics, legal enforceability, notices and suspension policy require verification and approval.

## Non-authorization
No commission rate/agreement change, provider connection, collection, settlement, suspension enforcement, migration, worker or production activation is authorized.