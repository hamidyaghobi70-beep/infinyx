# INFINYX-AM-BI-ARCH-001 R0.1.0
# Section AM — Business Intelligence, KPI Governance & Business Reporting Architecture

- **Document ID:** INFINYX-AM-BI-ARCH-001
- **Version:** R0.1.0
- **Date:** 2026-12-01
- **Status:** ARCHITECTURE DRAFT — NOT APPROVED
- **Authority:** Founder-authorized draft; derived requirements are limited to the AP dependency register and inspected AP architecture.
- **Branch:** `docs/architecture-drafts`

## AM-00 — Purpose and authority

This document proposes a bounded architecture for Section AM (Business Intelligence). It is a new draft, not evidence of a previously approved AM baseline. Any design choice not explicitly supported by the inspected source material is marked `PROPOSED` or `TBD`.

This document does not authorize implementation, production data access, source-code changes, test execution, merge, release, or deployment.

## AM-01 — Mission and domain boundary

AM provides governed business-data analysis, KPI definitions, metric computation, and reporting. It supplies trusted, explainable business measurements to authorized consumers, including Section AP.

AM is an analytical and measurement domain. It does not own:
- operational workflow execution or business transaction mutation;
- financial ledger or settlement truth (Section AK remains the referenced financial alignment authority);
- AI model or Agent lifecycle and runtime (Section AN);
- access-policy ownership, identity issuance, or platform-wide security policy;
- source-domain business rules whose authoritative owner is another section.

**Invariant:** AM reports and measures source-domain facts; it must not silently become the system of record for those facts.

## AM-02 — Goals

1. Establish one governed definition for each approved KPI.
2. Preserve metric lineage from source events/data through transformations to reports.
3. Provide reproducible, version-aware measurements.
4. Enforce tenant and role scope on every query and output.
5. Expose freshness, completeness, quality, and confidence alongside metrics.
6. Support dashboards, scheduled reports, and authorized analytical queries.
7. Provide AP with stable, documented KPI/report consumption capabilities.
8. Align financial metrics with Section AK without redefining AK-owned ledger semantics.

## AM-03 — Non-goals

- Executing transactions, changing commissions, balances, or ledger entries.
- Authorizing financial, contractual, legal, or governance decisions.
- Creating or modifying workflow definitions.
- Training, serving, evaluating, or operating AI models.
- Treating an inferred metric as an approved KPI.
- Cross-tenant disclosure or benchmarking absent an approved data-governance policy.
- Claiming real-time guarantees, retention periods, or service levels before they are approved.

## AM-04 — Conceptual architecture

```text
Authoritative Domain Systems / Events / Approved Data Sources
                         |
                 Source Connectors
                         |
              Ingestion & Validation
                         |
                Raw / Immutable Zone
                         |
              Quality & Lineage Layer
                         |
              Governed Data Models
                         |
                KPI Registry (AM)
                         |
              Metric Computation Layer
                         |
           Semantic / Query Access Layer
                    /         \
             Dashboards     Reports / APIs
                    \         /
                 Authorized Consumers
                    |
             AP and other domains
```

This is a logical proposal, not a selected vendor, deployment topology, or physical data-platform decision.

## AM-05 — Core capabilities

| Capability | Responsibility | Status |
|---|---|---|
| Source Catalog | Register approved source systems and owners | PROPOSED |
| Ingestion & Validation | Validate schema, timestamps, identity and tenant scope | PROPOSED |
| Data Quality | Measure completeness, validity, duplication and freshness | PROPOSED |
| Data Lineage | Trace source-to-report transformations | PROPOSED |
| Governed Data Models | Publish domain-approved analytical models | PROPOSED |
| KPI Registry | Govern definitions, owners, versions and lifecycle | Explicitly required by AP; design PROPOSED |
| Metric Engine | Compute approved KPI versions | PROPOSED |
| Semantic Access | Expose metrics with consistent meaning and authorization | PROPOSED |
| Reporting & Dashboard | Present approved metrics and context | PROPOSED |
| Audit & Observability | Record access, changes, quality and computation outcomes | PROPOSED |

## AM-06 — KPI Registry

The KPI Registry is the authoritative catalog for AM-governed KPI definitions. The exact storage technology and API are TBD.

Each KPI definition should contain, at minimum, the following proposed fields:

```ts
interface KpiDefinition {
  kpiId: string;
  name: string;
  description: string;
  businessOwner: string;          // TBD ownership model
  technicalOwner: string;         // TBD ownership model
  domain: string;
  definitionVersion: string;
  status: "draft" | "in_review" | "approved" | "active" |
          "deprecated" | "retired";
  formulaReference: string;
  inputMetricReferences: string[];
  dimensions: string[];
  filters: string[];
  unit: string;
  aggregationWindow: string;      // TBD controlled vocabulary
  timezonePolicy: string;         // TBD
  sourceReferences: string[];
  qualityRules: string[];
  effectiveFrom: string;
  effectiveTo?: string;
  approvalReference?: string;
}
```

Rules:
- No KPI becomes authoritative merely because a query or dashboard calculates it.
- Definition changes create a new version; historical reports retain the version used.
- Formula, unit, dimensions, filters, timezone and effective period must be explicit.
- Conflicting definitions are surfaced as a governance issue, not silently reconciled.
- Approval roles, workflow and required evidence are TBD and require Founder/domain governance decisions.

## AM-07 — Metric semantics and reproducibility

A published metric must identify:
- KPI ID and definition version;
- measurement period and timezone;
- tenant and permitted dimensions;
- source snapshot or source-watermark reference;
- transformation/model version;
- computation timestamp;
- quality status and known exclusions.

Reproducibility means an authorized reviewer can identify the exact definition and input lineage used for a historical result. Exact snapshot retention and replay guarantees are TBD.

## AM-08 — Data ingestion and quality

Proposed validation dimensions:
- schema compatibility and schema version;
- required-field completeness;
- source authenticity and ownership;
- event-time validity and late-arrival handling;
- duplicate detection and idempotency;
- tenant attribution and isolation;
- referential integrity where applicable;
- freshness and source availability.

Invalid or unscoped records must not be mixed into tenant-specific reporting. Quarantine, correction, replay, and retention procedures are TBD.

## AM-09 — Data lineage

Every published metric and report should carry lineage references to:
1. source system and source dataset;
2. source schema/version;
3. transformation/model version;
4. KPI definition version;
5. computation run;
6. report or consumer reference.

Lineage must distinguish observed facts, derived values, estimates, and manually supplied inputs. Missing lineage is a quality finding and may block publication for high-impact metrics.

## AM-10 — Tenant, identity and access boundaries

AM must enforce tenant isolation across ingestion, storage, query, cache, export, dashboard, and report delivery.

Authorization must be delegated to the platform's approved identity/access-control authorities. AM may enforce supplied claims and scopes but must not mint identities or invent roles.

The following are TBD:
- canonical tenant/merchant identifiers;
- role and permission vocabulary;
- service-to-service identity and token contract;
- row/column-level access policy;
- privileged support access and break-glass process;
- export restrictions and data residency requirements.

A missing or ambiguous tenant scope results in deny-by-default for tenant-specific access.

## AM-11 — Interfaces and consumers

AP explicitly expects KPI definitions through an AM KPI Registry and consumes KPI/reporting capabilities from AM. No canonical API, event schema, or transport contract was found in the inspected dependency source.

Proposed logical operations (names are illustrative, not approved endpoints):
- retrieve KPI definition by ID and version;
- list approved KPIs available to a caller's authorized scope;
- query a KPI for an authorized period and dimension set;
- retrieve report metadata and lineage;
- retrieve quality/freshness status.

For every interface, the following remain TBD: protocol, endpoint, schema, pagination, filtering, consistency, rate limits, authentication, authorization, error codes, timeout, retry, idempotency, compatibility, and deprecation.

AM must not expose raw sensitive datasets to AP when an approved aggregate or governed metric is sufficient.

## AM-12 — Financial metric alignment with AK

AP states that financial metrics must align with Section AK and KPIs with AM. Therefore:
- AK-owned financial/ledger facts remain authoritative in AK.
- AM may define analytical presentation and KPI calculations only with traceable references to AK-approved semantics.
- Reconciliation rules, timing/cut-off, currency precision, rounding, reversals, commission treatment, and correction semantics are TBD.
- A discrepancy is reported with evidence; AM must not repair or overwrite AK records.

## AM-13 — Reporting and presentation

Reports and dashboards should disclose:
- definition/version of each KPI;
- period, timezone and scope;
- last successful computation and freshness;
- data-quality warnings and exclusions;
- lineage and source references;
- whether values are actual, estimated, provisional, or incomplete.

Exports must preserve the same access controls and scope as interactive views. Delivery channels, scheduling, localization, and retention are TBD.

## AM-14 — Security, privacy and governance

Proposed controls:
- least-privilege access and deny-by-default scope checks;
- tenant isolation and audited privileged access;
- encryption and secret handling under platform security standards;
- data minimization and purpose limitation;
- controlled export and deletion workflows;
- audit records for KPI definition changes and sensitive queries;
- protection against query injection, data exfiltration and inference leakage.

Applicable classification, retention, residency, deletion, consent, and regulatory requirements must be supplied by the governing security/privacy authorities; this draft does not invent them.

## AM-15 — Failure handling and safe degradation

Failure cases include source unavailability, schema drift, stale data, incomplete ingestion, computation failure, conflicting definitions, authorization failure, and lineage gaps.

Expected safe behavior:
- mark affected outputs stale, incomplete, or unavailable;
- never silently substitute a different KPI definition;
- preserve last known good results only with visible timestamp and status;
- deny unauthorized requests;
- record diagnostic evidence without exposing sensitive data;
- prevent failed refreshes from appearing as current results.

Recovery objectives, retry policy, backfill windows, and availability targets are TBD.

## AM-16 — Observability

Proposed operational signals:
- ingestion success/failure and lag;
- source freshness and schema-drift count;
- data-quality scores and quarantined-record count;
- KPI computation duration and failure rate;
- query latency and authorization denials;
- report delivery success/failure;
- lineage coverage;
- KPI definition changes and approval trace.

Thresholds, alert routing, SLOs and ownership are TBD.

## AM-17 — Testing and acceptance outline

No tests are authorized or claimed as executed by this document. Before implementation, define tests for:
- KPI formula correctness and version isolation;
- historical reproducibility;
- source lineage completeness;
- late, duplicate, missing and malformed data;
- tenant isolation across query/cache/export paths;
- role/scope enforcement and deny-by-default;
- AK financial reconciliation;
- AP consumption compatibility;
- stale-data and partial-failure behavior;
- auditability of definition changes.

Acceptance thresholds and test evidence format are TBD.

## AM-18 — Open decisions

| ID | Decision | Required authority |
|---|---|---|
| AM-OD-01 | Canonical data platform and physical topology | Founder / architecture governance |
| AM-OD-02 | KPI owner, approver and change-control workflow | Founder / domain governance |
| AM-OD-03 | Tenant, merchant and role identifiers | Identity/data governance owners |
| AM-OD-04 | API/event protocol and schemas for AP | AM + AP + platform integration owners |
| AM-OD-05 | Financial metric reconciliation with AK | AK owner + Founder |
| AM-OD-06 | Data classification, retention, residency and deletion | Security/privacy governance |
| AM-OD-07 | Freshness, availability and recovery targets | Founder / operations |
| AM-OD-08 | Approved source catalog and data-quality thresholds | Domain owners |

## AM-19 — Traceability

- AP source: `INFINYX-WFINT-ARCH-001-R0.1.0.md`, Section AP, especially AP-08, AP-23, AP-27, AP-35.
- Derived dependency register: `INFINYX-AM-AN-DEPENDENCY-REQUIREMENTS-001-R0.1.0.md`.
- Source trace: `INFINYX-AM-AN-SOURCE-TRACE-001-R0.1.0.md`.
- Decision authority: Founder authorization in the conversation, reflected by this draft's status; formal approval record remains pending.

## AM-20 — Completion and governance status

This draft is ready for internal document-quality review, not technical acceptance.

- Architecture status: `DRAFT — NOT APPROVED`
- Technical review: Pending
- Founder approval: Pending
- Independent Hanieh / DeepSeek audit: Reserved for the end of the overall project
- Implementation authorization: NOT GRANTED
- Test execution authorization: NOT GRANTED
- Merge / release / deployment authorization: NOT GRANTED

No implementation or operational change is implied by this document.
