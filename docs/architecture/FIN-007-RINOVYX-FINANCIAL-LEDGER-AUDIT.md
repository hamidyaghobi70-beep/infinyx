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
