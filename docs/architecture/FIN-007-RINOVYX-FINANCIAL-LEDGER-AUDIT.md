# FIN-007 — Financial Ledger & Audit
**ID:** RINOVYX-FIN-007 | **Revision:** R0.1.0 | **Status:** DRAFT — DESIGN ONLY — RELEASE HOLD

## Purpose
Define ledger integrity, audit evidence, corrections, reconstruction and discrepancy handling.

## Ledger design
Each domain maintains its own append-only event ledger. Entries contain unique ID, tenant/store scope, domain, source aggregate, entry type, signed amount or credit delta, currency/unit, effective and recorded times, policy version, actor/service identity, correlation ID and reversal reference.

A cached balance is a projection. Event history is authoritative. Rebuild must reproduce balances and identify missing/duplicate entries.

## Corrections
No posted entry is edited or deleted. Corrections create linked reversal/adjustment events with reason, approver, evidence and original reference. Material adjustments require dual control under a separately approved threshold policy.

## Audit evidence
Record authorization decisions, plan/price publication, entitlement changes, subscription transitions, provider verification, AI metering/cost reconciliation, commission assessment/settlement, refund decisions, manual adjustments, discrepancy resolution and privileged access. Logs exclude secrets, raw payment credentials and unnecessary personal data.

## Reconciliation
Reconcile invoice totals to payment evidence; subscription state to reconciled payments; AI reservations to committed usage/provider costs; commission assessments to qualifying orders/agreement snapshots; ledger totals to projections; outbox publication to inbox processing.

Differences create explicit discrepancies with owner, severity, status, evidence and resolution trail.

## Acceptance
Deterministic reconstruction; duplicate blocking; original evidence preserved; restricted audit access; discrepancies cannot be silently closed; reports distinguish billed, paid, outstanding, disputed and reversed.

## Open decisions
Retention, chart of accounts, legal audit requirements, dual-control thresholds, archival and privacy erasure constraints require legal/accounting review.

## Non-authorization
No ledger persistence, migration, privileged role, financial write operation or activation is authorized.

## Repository implementation status (R0.1.1)

A commission-specific table named `rinovyx_financial_ledger` exists in the reviewed migration set, with tenant scope, reference/idempotency fields and constrained commission-related entry types. The commission assessment path writes to it. The reviewed migration set and source tree do not establish separate subscription and AI usage ledgers or a shared cross-domain ledger service.

The three-ledger model in this document is therefore the target architecture. Do not report subscription/AI ledger reconstruction, cross-domain financial reconciliation or a complete financial audit trail as implemented until corresponding persistence, correction controls, readers and tests exist.

## Cross-domain ledger verification — AI and subscription (R0.1.2)

The evidence reviewed for FIN-003 and FIN-004 does not establish an AI usage ledger or cost ledger. Subscription domain code and payment reconciliation contracts exist, but the reviewed branch evidence does not establish an operational subscription financial ledger. The commission-specific rinovyx_financial_ledger remains the only confirmed financial ledger persistence in this audit scope.

The target three-domain ledger architecture is not implemented end-to-end. In particular, no cross-domain reconciliation can currently prove that:
- subscription invoices and payment evidence agree;
- AI reservations, committed usage and provider costs reconcile;
- commission obligations and settlements reconcile independently;
- projections can be rebuilt deterministically for all three domains.

Do not aggregate these domains into one mutable balance. Each needs its own immutable financial evidence and controlled read-only reporting. This addendum records source-review findings only; no ledger or database changes were made.


## Financial ledger domain contract addendum (R0.2.0)

The target three-domain model is further specified in `docs/architecture/RINOVYX-FINANCIAL-LEDGER-DOMAIN-CONTRACT-001.md`:
- Subscription obligation/payment/refund ledger;
- AI customer credit reservation/usage ledger;
- AI provider-cost evidence/reconciliation ledger;
- Commission assessment/receivable/settlement ledger;
- immutable event envelope, idempotency, UNKNOWN_OUTCOME, linked corrections, read-only cross-domain reporting, tenant isolation and exact acceptance evidence.

This is a logical target contract, not evidence that the additional ledgers have been implemented. The reviewed repository establishes only the commission-specific ledger foundation. Subscription and AI operational ledgers and complete cross-domain reconciliation remain NOT IMPLEMENTED / NOT PROVEN.

The prior "open decisions" list must be read together with approved DEC-FIN-03, DEC-FIN-07, DEC-FIN-08, DEC-FIN-10 and DEC-SEC-01 policy scopes. Retention, chart of accounts, statutory audit requirements, dual-control thresholds and privacy/erasure reconciliation remain open for legal/accounting/security review.

**Disposition:** DRAFT — DESIGN ONLY — RELEASE HOLD. No implementation or operational activation is authorized.
