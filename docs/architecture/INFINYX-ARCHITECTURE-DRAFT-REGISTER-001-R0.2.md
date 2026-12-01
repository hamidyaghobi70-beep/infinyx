# INFINYX — Architecture Draft Register R0.2

- Document ID: INFINYX-ARCH-DRAFT-REGISTER-001
- Version: R0.2
- Date: 2026-12-01
- Status: DRAFT — INVENTORY, NOT APPROVAL
- Repository: hamidyaghobi70-beep/infinyx
- Branch: docs/founder-architecture-documentation-bundle-r0.1.0

## 1. Purpose and interpretation
This register is the navigation and provenance index for the consolidated architecture documentation set. Listing a document does not mean it is approved, implemented, tested, legally validated, or production-ready. Newly consolidated designs were drafted from recorded decisions and prior design summaries; they are not represented as verbatim recovered source.

## 2. Core architecture and integration
| Document | Scope | Status |
|---|---|---|
| [Core Integration Map](../engineering/INFINYX-CORE-INTEGRATION-MAP-001-R0.1.0.md) | Repository baseline, identity-to-Core integration, PostgreSQL, financial foundation gates | DRAFT — documentation-only technical assessment |
| [Integrated Architecture Reference](INFINYX-INTEGRATED-ARCHITECTURE-REFERENCE-001-R0.1.0.md) | Cross-domain architecture | RECONSTRUCTED DRAFT; source verification required |
| [Trusted Identity & Secure Core Gate 1](INFINYX-TRUSTED-IDENTITY-SECURE-CORE-GATE1-001-R0.1.md) | Gate 1A/1B identity, membership and trusted operation | Conceptual draft; reconcile with D6-B and PR #70/#78 |
| [Commission Technical Architecture R0.4 — ARCH-001](INFINYX-COMMISSION-ARCH-001.md) | Commission domain/technical architecture companion | Source-preserved; technical approval only; PR #117 Open/Draft/Unmerged |
| [Commission Technical Architecture R0.4 — ARCH-002](INFINYX-COMMISSION-ARCH-002-R0.4.md) | PostgreSQL, financial transaction, Ledger and settlement technical baseline | Source-preserved; technical approval only; PR #117 Open/Draft/Unmerged |
| [Architecture Consolidation R1](INFINYX-ARCH-CONSOLIDATION-R1.md) | Global architecture and D6-B/D7 decisions | Source-preserved; PR #121 Open/Draft/Unmerged |
| [Stage 4 Architecture Decision Baseline R1](INFINYX-STAGE4-ARCH-DECISION-BASELINE-R1.md) | D6-B/D7 decisions and acceptance gates | Source-preserved; PR #122 Open/Draft/Unmerged |

## 3. Financial and commerce architecture
| Document | Scope | Status |
|---|---|---|
| [Financial Transaction Foundation](INFINYX-FINANCIAL-TRANSACTION-FOUNDATION-001-R0.1.md) | Financial Unit of Work, idempotency, Audit, Outbox | Conceptual draft; reconcile with R0.4 |
| [Ledger Architecture](INFINYX-LEDGER-ARCHITECTURE-001-R0.1.md) | Double-entry immutable Ledger | Conceptual draft; monetary precision must align with R0.4 |
| [Commission Engine](INFINYX-COMMISSION-ENGINE-001-R0.1.md) | Attribution, policies, obligations and adjustments | Conceptual draft; progressive tiers superseded by R0.5 |
| [Commission Commercial Baseline R0.5](INFINYX-COMMISSION-ARCH-003-R0.5.md) | Founder-directed first-release commercial/domain baseline | Source-preserved; PR #118 Open/Draft/Unmerged; supersedes conflicting earlier commercial drafts |
| [Global Sales Admission](INFINYX-GLOBAL-SALES-ADMISSION-001-R0.1.md) | Earlier network-wide five-unit unsettled cap proposal | HISTORICAL / SUPERSEDED for R0.5 first release |
| [Settlement & Reconciliation](INFINYX-SETTLEMENT-RECONCILIATION-001-R0.1.md) | Provider evidence, settlement and discrepancy cases | Conceptual draft; recurring 24-hour cycle semantics from R0.5 govern |
| [Financial Reporting & Audit](INFINYX-FINANCIAL-REPORTING-AUDIT-001-R0.1.md) | Read-only reporting and audit evidence | Conceptual draft |
| [Financial Governance & Treasury](INFINYX-FINANCIAL-TREASURY-001-R0.1.md) | Liquidity, reserves, obligations and approvals | Conceptual draft; separate merchant receivables from partner payables |

## 4. Platform and technical architecture
| Document | Scope | Status |
|---|---|---|
| [Security Architecture](INFINYX-SECURITY-ARCH-001-R0.1.md) | Identity, Core, data, financial and supply-chain security | Conceptual draft; identity source reconciliation required |
| [API Architecture](INFINYX-API-ARCH-001-R0.1.md) | API layers, contracts, versioning and controls | Conceptual draft |
| [Database & Data Architecture](INFINYX-DATABASE-DATA-ARCH-001-R0.1.md) | Persistence, ownership, tenant isolation and migrations | Conceptual draft; PostgreSQL selected for Commission R0.4 |
| [Domain Model & ER Architecture](INFINYX-DOMAIN-MODEL-ER-ARCH-001-R0.1.md) | Domains, entities and relationships | Conceptual draft; distinguish Tenant/Merchant/Legal Entity/Accounting Book |
| [State Machine & Lifecycle](INFINYX-STATE-MACHINE-LIFECYCLE-001-R0.1.md) | Entity states and transition controls | Conceptual draft |
| [Event-Driven Architecture](INFINYX-EVENT-DRIVEN-ARCH-001-R0.1.md) | Outbox, Inbox, event contracts and recovery | Conceptual draft; reconcile with R0.4 |
| [Integration & External Services](INFINYX-INTEGRATION-EXTERNAL-SERVICES-001-R0.1.md) | Provider abstraction and external integrations | Conceptual draft |
| [Performance & Scalability](INFINYX-PERFORMANCE-SCALABILITY-001-R0.1.md) | Modular Monolith, concurrency and load strategy | Conceptual draft; D7 values experimental only |
| [Observability & Operational Intelligence](INFINYX-OBSERVABILITY-ARCH-001-R0.1.md) | Metrics, logs, traces and alerting | Conceptual draft |

## 5. Resilience, quality and operations
| Document | Scope | Status |
|---|---|---|
| [Business Continuity & Disaster Recovery](INFINYX-BCDR-ARCH-001-R0.1.md) | Backup, restore and recovery objectives | Conceptual draft; RPO/RTO remain OPEN |
| [Testing Strategy & Quality Engineering](../quality/INFINYX-TESTING-STRATEGY-QUALITY-ENGINEERING-001-R0.1.md) | Test strategy and evidence gates | Conceptual draft; no test execution claimed |
| [Deployment & Release Governance](../engineering/INFINYX-DEPLOYMENT-RELEASE-ENVIRONMENT-GOVERNANCE-001-R0.1.md) | Environment, release and deployment controls | Conceptual draft; no deployment claimed |
| [Incident Response & Crisis Management](../governance/INFINYX-INCIDENT-RESPONSE-CRISIS-MANAGEMENT-001-R0.1.md) | Incident lifecycle and crisis roles | Conceptual draft; no exercise claimed |
| [Privacy & Data Protection](../governance/INFINYX-PRIVACY-DATA-PROTECTION-INFORMATION-GOVERNANCE-001-R0.1.md) | Data classification, retention and privacy | Conceptual draft; no legal compliance claim |
| [Stage 4 Consolidated Findings CF-01..CF-06](../engineering/audits/INFINYX-STAGE4-CONSOLIDATED-FINDINGS-001.md) | Transaction, identity, serialization, D6, D7 and independent audit blockers | Source-preserved; all findings OPEN; Implementation Gate CLOSED |

## 6. Existing functional architecture references
The following source-preserved documents remain indexed in the main Documentation Index: AM/Business Intelligence, AN/AI Platform, Automation, AP/Workflow Intelligence, AM/AN dependencies, source trace, architecture decision brief, and consistency review. Their source provenance is described in the Documentation Index. Audit Governance and Founder governance/decision documents retain their existing approval and reconstruction caveats.

## 7. Reconciled cross-cutting baseline (subject to Founder acceptance)
- Modular Monolith remains the default; service extraction requires evidence.
- Single-Tenant v1 does not mean single-merchant; Tenant, Merchant, Legal Entity and Accounting Book are distinct scopes.
- Blockchain Intelligence v1 is read-only.
- Agent/Tool execution remains disabled; Shutdown v6.2 remains HOLD.
- R0.5 first-release commercial baseline excludes progressive/tiered commission and the five-unsettled-item cap/sales stop.
- R0.5 defines a recurring 24-hour settlement cycle, not a rolling per-payable 24-hour SLA. Earlier customer 24h/72h cycle and five-unit-cap drafts are superseded for R0.5 first release.
- Commission technical baseline R0.4 selects PostgreSQL, READ COMMITTED, explicit aggregate row locks, deterministic lock order, durable idempotency, transactional audit/outbox, and UNKNOWN_OUTCOME recovery. This is a design decision, not proof of implementation.
- Merchant Receivables & Billing are separate from Partner Payables & Settlement; no implicit netting.
- Financial originals are immutable; corrections use linked reversals/adjustments.
- UNKNOWN_OUTCOME is preserved; blind retry is prohibited.
- AI is assistant/recommendation-only for first release; it cannot approve or execute financial operations.
- D6-B is the selected architectural ordering baseline; deadline, budget, durable lifecycle and exact serialization implementation remain open.
- D7 values (64 concurrent/runtime, queue 128, 2s admission wait, 30s execution deadline, child depth 16, 60s aggregate child time) are experimental only, not production limits.
- RPO/RTO are OPEN; earlier five-minute/one-hour values are proposals only.
- Main, merge, release, deployment and production financial operations remain under explicit Founder authorization.

## 8. Provenance and review requirements
The 18 domain drafts added in this consolidation pass were prepared from the architecture summaries and recorded decisions available in the conversation. They require source reconciliation against repository code, prior documents and Founder source material. Do not label them source-verified or approved without evidence.

Before treating any document as authoritative:
1. Reconcile source and code baseline with exact branch/commit/blob SHAs.
2. Resolve conflicts and open decisions.
3. Obtain independent review with findings and disposition.
4. Obtain explicit Founder acceptance.
5. For implementation, define a separate implementation scope and authorization.
6. Run required tests and preserve exact-SHA evidence.

## 9. Explicit non-authorization
This register and linked documents are documentation-only. They do not authorize source-code, schema, database, runtime, configuration, provider, Agent, production financial changes, merge, release or deployment.


## 10. Architecture consolidation and conflict resolution

The current precedence, contradictions, and required document corrections are recorded in [Architecture Consolidation & Conflict Register R0.1](INFINYX-ARCHITECTURE-CONSOLIDATION-CONFLICT-REGISTER-001-R0.1.md).

Source-preserved decision references now included in this branch:
- [Commission Technical Architecture R0.4 — ARCH-001](INFINYX-COMMISSION-ARCH-001.md)
- [Commission Technical Architecture R0.4 — ARCH-002](INFINYX-COMMISSION-ARCH-002-R0.4.md)
- [Architecture Consolidation R1](INFINYX-ARCH-CONSOLIDATION-R1.md)
- [Stage 4 Architecture Decision Baseline R1](INFINYX-STAGE4-ARCH-DECISION-BASELINE-R1.md)
- [Stage 4 Consolidated Findings CF-01..CF-06](../engineering/audits/INFINYX-STAGE4-CONSOLIDATED-FINDINGS-001.md)

PR #117, #118, #119, #121 and #122 remain Open/Draft/Unmerged in the observed snapshot. Source-preserved copies do not change those PR states or make the documents part of main. CF-01 through CF-06 remain open and the Implementation Gate remains CLOSED.
