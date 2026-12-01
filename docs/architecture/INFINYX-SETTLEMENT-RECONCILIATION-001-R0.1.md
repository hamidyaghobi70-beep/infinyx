# INFINYX — Settlement & Reconciliation Architecture R0.1

- Document ID: INFINYX-SETTLEMENT-RECONCILIATION-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Ensure obligations are settled only when internal records and external evidence reconcile.

## Flow
Sales/commission obligations → Settlement Manager → Ledger and provider evidence → Reconciliation Engine → verified Settlement Record.

## States
PENDING, ELIGIBLE, PROCESSING, PROVIDER_CONFIRMED, SETTLED, UNKNOWN_OUTCOME, RECONCILIATION_REQUIRED, REVERSED. Provider confirmation is evidence, not automatically final settlement.

## Controls
- No blind retry after timeout or partial provider response.
- Preserve the same operation identity while resolving UNKNOWN_OUTCOME.
- Verify provider evidence, Ledger postings, merchant obligation, amount, currency, and destination before marking settled.
- Global admission capacity is released only after verified settlement under the approved policy.
- Store debts remain separate; no implicit cross-store netting.
- Only the debtor store may be subject to a proportionate restriction, with review/appeal safeguards.

## Reconciliation case
Record caseId, transactionId, merchantId, discrepancyType, expected/observed amounts, currency, evidence references, owner, resolution, and resolution timestamp.

## Governance
The 24-hour settlement SLA is a target, not a proven operational SLA. AI cannot close cases or authorize payment. Sensitive actions require independent human approval.

## Acceptance tests
Provider timeout, duplicate webhook, mismatched amount/currency, missing evidence, late confirmation, partial settlement, reversal, cross-store isolation, capacity release only after verified settlement.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
