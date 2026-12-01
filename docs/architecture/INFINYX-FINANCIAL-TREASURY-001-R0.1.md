# INFINYX — Financial Governance & Treasury Architecture R0.1

- Document ID: INFINYX-FINANCIAL-TREASURY-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Define governance over liquidity, obligations, reserves, and payment authorization.

## Conceptual separation
Merchant Payables, INFINYX Commission, Refund Reserve, Settlement Reserve, Store Credit Liability, and Disputed Funds are distinct accounting/control categories. Accounting separation does not necessarily require separate bank accounts; legal and provider arrangements need professional review.

## Liquidity view
Track Available Cash, Restricted Funds, Merchant Obligations, Pending Refunds, Settlement Exposure, and Net Liquidity. A simple Available Cash minus Outstanding Obligations metric is not a complete liquidity risk model.

## Payment control flow
Payment request → Ledger/obligation validation → liquidity and legal checks → risk/dispute review → independent human approval → authorized execution → provider evidence → reconciliation.

## Separation of duties
Preparer is not approver. Administrator cannot independently approve a payment. AI is analysis-only. Payment execution requires scoped authority and auditable approval.

## Holds
Unresolved discrepancy, UNKNOWN_OUTCOME, liquidity uncertainty, access-control defect, Ledger/Audit failure, or limit breach may require a proportionate hold. Existing obligations remain recorded and must not be erased.

## Open decisions
Reserve percentages/methods, role limits, high-value approval thresholds, reporting cadence, net revenue distribution, legal/banking structure, and liquidity policy require Founder and professional review.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
