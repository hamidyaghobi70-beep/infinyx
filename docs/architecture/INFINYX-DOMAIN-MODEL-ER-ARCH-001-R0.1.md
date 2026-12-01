# INFINYX — Domain Model & Entity Relationship Architecture R0.1

- Document ID: INFINYX-DOMAIN-MODEL-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Define conceptual domain ownership and relationships before physical schema implementation.

## Domains and entities
Identity: User, ExternalIdentity, Membership, Role, Permission, AuthorizationGrant.
Commerce: Store, Product, Sale, SaleUnit, SaleItem, CustomerPurchaseCycle.
Commission: ReferralAttribution, CommissionPolicy, CommissionCalculation, CommissionObligation, CommissionAdjustment, InvitationCredit.
Admission: GlobalAdmissionState, CapacityReservation, AdmissionDecision, AdmissionEvent.
Financial: LedgerAccount, LedgerTransaction, LedgerEntry, LedgerAdjustment, CurrencyDefinition, Settlement, SettlementEvidence, SettlementRecord, ReconciliationCase, Refund, PaymentRequest, PaymentApproval.
Governance: AuditEvent, AuditEvidence, ApprovalRecord, IncidentRecord, AccessEvent.

## Relationship principles
User is distinct from Membership; external identity is issuer+subject; a Sale may contain multiple SaleUnits; each posted LedgerTransaction has balanced LedgerEntries; obligations link to settlement records and evidence; audit events reference actors and domain operations without becoming mutable business records.

## Unresolved semantics
Clarify SaleItem versus SaleUnit; Customer versus User; Store versus Merchant; product ownership/transfer; partial refunds; currency/FX; chart of accounts; customer identity and deduplication.

## Business constraints
Global cap of five unsettled units, customer 24h/72h cycle, and 24h commission settlement target are separate concepts. Whether active reservations count toward the cap remains unapproved.

## Modeling rules
Prefer explicit ownership, stable immutable IDs, foreign-key integrity, lifecycle state history, and module-owned writes. Do not treat this conceptual model as an approved physical schema.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
