# INFINYX Integrated Architecture Reference

- Document ID: INFINYX-INTEGRATED-ARCHITECTURE-REFERENCE-001
- Version: R0.1.0
- Date: 2026-12-01
- Status: RECONSTRUCTED DRAFT — SOURCE VERIFICATION AND FOUNDER REVIEW PENDING
- Provenance: Reconstructed from recorded conversation decisions and the Commission Architecture R0.5 summary. This is not claimed to be a verbatim recovery of the earlier notebook copy.

## 1. Purpose
Provide a consolidated reference for architecture boundaries, commercial/financial flows, and cross-document compatibility. This document is a planning reference only.

## 2. Baseline and source status
- Commission Architecture: INFINYX-COMMISSION-ARCH-003 R0.5; source file is preserved separately in the repository documentation bundle.
- AM: INFINYX-AM-BI-ARCH-001 R0.1.0.
- AN: INFINYX-AN-AI-PLATFORM-ARCH-001 R0.1.0.
- AP: INFINYX-WFINT-ARCH-001 R0.1.0.
- The exact original notebook texts and source SHAs for the integrated reference and the founder decision documents require a separate source verification pass.

## 3. Architecture principles
- Modular Monolith; TypeScript/Node.js.
- Single-Tenant v1, designed not to block a future multi-tenant model.
- Event-driven integration with explicit domain ownership and versioned event contracts.
- Blockchain intelligence is read-only in v1.
- NATS is conditional, not a mandatory baseline dependency.
- Sensitive operations use dry-run and human approval.
- AI agents may analyze and recommend; they may not independently approve financial outcomes or execute payments.

## 4. Financial and commercial flow map
1. Attribution Decision -> Commission Assessment.
2. Approved Sale Evidence -> Commission Eligibility.
3. Commission Assessment -> Merchant Receivable / Partner Payable.
4. INFINYX Commission Share -> Incentive Funding Reservation.
5. Credit Grant -> Wallet Reservation / Redemption.
6. Payable Eligibility -> Settlement Instruction.
7. Settlement Result -> Reconciliation.
8. Merchant Referral Qualification -> Versioned Commission Rule.
9. Sales Admission Counter -> Order Admission.
10. Financial Decisions -> Immutable Audit Evidence.

## 5. Financial invariants
- Append-only financial records; corrections use linked compensating entries.
- Deterministic, versioned commission calculations and immutable historical outcomes.
- Unique idempotency identity for every financial operation.
- Traceability to authorized source evidence.
- Tenant, merchant, and store isolation.
- No implicit cross-merchant or cross-store netting.
- No credit grant without defined funding from the INFINYX share.
- No settlement success/failure assertion without authoritative provider evidence.

## 6. Founder-recorded commercial decisions
- Customer attribution period: 12 months; detailed start, expiry, identity, and exception rules remain open.
- Commission applies only to approved sales.
- Progressive rates require a clear marginal-versus-retroactive model; final mechanics remain open.
- The five-unsettled-unit platform admission threshold is distinct from each customer's five-unit purchase cycle.
- Customer cycle: the 24-hour clock starts when the fifth product unit is recorded.
- An incomplete cycle may enter eligibility review 72 hours after the customer's last recorded purchase; this is not automatic approval or payment.
- Returns before the 24-hour period ends may cause a complete customer cycle to revert to incomplete, with full audit history retained.
- Settlement within a 24-hour SLA is a target/rule requiring reconciliation with maturity, refund, and provider safeguards; it is not permission to bypass them.
- Invitation credit is funded only from INFINYX's commission share, never by silently reducing merchant share.

## 7. Global admission counter
- One unsettled sale item means one sold product unit.
- The counter is global across the INFINYX platform and aggregates all stores and merchants.
- Three stores sharing one identifier do not receive separate thresholds.
- At five unsettled units, admission of new sales is blocked platform-wide while existing obligations continue through settlement and reconciliation.
- Identifier changes must not reset or bypass the counter; store-level liabilities remain separately attributable.
- Counter decrement events, overlap with customer cycles, concurrent purchases, and UTC clock rules remain open decisions.

## 8. Compatibility and rejection conditions
Reject designs that introduce multiple financial owners, direct ledger mutation, implicit netting, commission without approved-sale evidence, unfunded credit, settlement without provider evidence, missing idempotency/audit identity, or unversioned events without owners.

## 9. Non-authorization statement
This reference does not authorize implementation, production financial activity, agent activation, provider connection, payment execution, merge, release, or deployment.

## 10. Open items
Resolve the founder open-decision register before implementation: global counter decrement events; relationship between settlement and customer cycles; return timing; concurrent/over-five purchases; UTC and clock policy; SLA exceptions; progressive commission calculation; approved-sale evidence; credit expiry/stacking; and referral-incentive qualification.

## 11. Acceptance status
RECONSTRUCTED DRAFT — pending source verification, independent architecture review, and explicit Founder acceptance.