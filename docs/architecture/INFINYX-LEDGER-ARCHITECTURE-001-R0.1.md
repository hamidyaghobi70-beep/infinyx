# INFINYX — Ledger Architecture R0.1

- Document ID: INFINYX-LEDGER-ARCH-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Provide the authoritative immutable accounting record for financial movements.

## Model
Use double-entry accounting: total debits equal total credits per balanced ledger transaction and currency. Represent monetary values as integer minor units with an explicit currency; floating-point arithmetic is prohibited for posted money.

Suggested entry fields: entryId, transactionId, accountId, tenantId, optional merchantId, side, amountMinor, currency, occurredAt, recordedAt, referenceId, and reversalOf.

## Account model
Conceptual account groups are Assets, Liabilities, Equity, Revenue, and Expenses. A production Chart of Accounts and revenue-recognition policy require qualified accounting review; illustrative account names are not approved accounting advice.

## Immutability and correction
Posted entries are not edited or deleted. Corrections use linked reversal and/or compensating entries with reason, evidence, actor, and approval references. Historical calculations are reproducible.

## Integrity controls
Enforce balanced transactions, currency consistency, unique transaction/entry IDs, tenant-scoped access, idempotency, append-only audit, and reconciliation. Balances are derived/rebuildable projections, not replacements for the immutable entries.

## Integration
Commission, settlement, refund, and treasury domains use the shared Ledger rather than maintaining parallel authoritative ledgers. Financial Unit of Work governs atomic posting.

## Acceptance tests
Debit/credit balance; mixed-currency rejection absent explicit FX model; duplicate posting prevention; immutable posted entry; linked reversal; tenant isolation; deterministic balance rebuild; reconciliation against source obligations.

## Open decisions
Chart of Accounts, accounting basis, recognition timing, FX treatment, tax treatment, period close, and retention requirements need accounting/legal approval.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
