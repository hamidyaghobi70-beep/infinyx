# RINOVYX Order Financial Reconciliation Report & Evidence Manifest Schema
**ID:** RINOVYX-ORDER-FIN-RECON-REPORT-SCHEMA-001  
**Revision:** R0.1.0  
**Status:** DRAFT — REPORT CONTRACT DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-ORDER-FIN-RECON-BACKFILL-001  
**Related:** RINOVYX-ORDER-FIN-PG-TEST-SPEC-001 / FIN-010

> Logical report and evidence schema only. The examples are illustrative contracts, not executable payloads or database definitions. No code, SQL, production data access, dry-run, backfill, migration, financial posting, RLS/grant change, worker activation, provider operation, publication, merge, release or deployment is authorized.

## 1. Purpose

The reconciliation protocol defines how historical orders are classified and evaluated. This document standardizes the evidence package produced by a future separately authorized read-only reconciliation run so that reviewers can reproduce the run, understand every classification, trace every amount to source evidence, and identify unresolved exceptions without modifying financial records.

The report is an audit artifact, not a financial ledger, invoice, receipt, commission assessment, or authorization to create a financial snapshot.

## 2. Contract principles

1. **Run-scoped:** every artifact belongs to exactly one immutable `run_id`.
2. **Exact-head:** the report records the exact software SHA, schema fingerprint, migration manifest and ruleset version.
3. **Snapshot-bound:** all source observations belong to a documented consistent watermark/snapshot.
4. **Tenant-partitioned:** every row is tenant-scoped; global summaries never combine different currencies.
5. **Evidence-first:** every derived amount and classification points to source evidence and rule IDs.
6. **Deterministic:** canonical serialization, stable ordering and versioned rules produce reproducible hashes.
7. **Read-only:** report generation creates no financial posting, receipt, adjustment, ledger mutation or consumer activation.
8. **Privacy-minimized:** reports use opaque IDs and necessary financial facts, not raw credentials or unnecessary customer content.
9. **Append-only artifact lifecycle:** a finalized report is immutable; corrections create a superseding report linked to the original, never overwrite it.
10. **No implied approval:** reviewer sign-off on a report is not Founder approval or execution authorization.

## 3. Artifact package

A completed run should produce a package with the following logical artifacts:

| Artifact | Cardinality | Purpose |
|---|---:|---|
| Run manifest | Exactly 1 | Defines scope, snapshot, build, ruleset and operator |
| Source inventory | 1..N | Identifies source domains/tables/events and observed ranges |
| Order result rows | 0..N | One result per in-scope order identity |
| Evidence index | 0..N | Links source facts and hashes used by each row |
| Exception register | 0..N | Records all anomalies and their review lifecycle |
| Tenant/currency summary | 1..N | Aggregates only within a tenant and currency |
| Global control summary | Exactly 1 | Counts rows and exceptions; no cross-currency amount sum |
| Review/sign-off record | 0..N | Captures independent review and disposition |
| Integrity manifest | Exactly 1 | Hashes all canonical artifacts and package contents |

A missing artifact is represented explicitly as absent with a reason; it is never silently omitted if required by the run contract.

## 4. Run manifest

The manifest is the root of trust for interpreting the report. Minimum fields:

| Field | Requirement |
|---|---|
| `report_schema_id`, `report_schema_version` | Fixed schema identity and version |
| `run_id` | Unique, non-reusable identifier |
| `run_status` | PREPARED / FROZEN / SCANNING / CLASSIFYING / RECONCILING / REPORT_READY / REVIEWED / CLOSED / ABORTED |
| `run_mode` | READ_ONLY_DRY_RUN only |
| `repository`, `branch`, `commit_sha` | Exact source build |
| `schema_fingerprint` | Hash of inspected schema definition |
| `migration_manifest_hash` | Ordered migration inventory and applied-state evidence hash |
| `runner_name`, `runner_version` | Exact migration/runtime tool versions where relevant |
| `ruleset_id`, `ruleset_version` | Immutable classification and calculation semantics |
| `source_watermark` | Snapshot ID/transaction boundary or documented equivalent |
| `snapshot_isolation` | Actual database consistency mechanism |
| `scope` | Approved tenant IDs or opaque tenant scope, date/key range and inclusion filters |
| `operator_id`, `approver_ids` | Authorized identities and role references |
| `started_at`, `completed_at` | UTC timestamps and clock source |
| `source_inventory_hash` | Hash of source inventory |
| `result_count`, `exception_count` | Final counts |
| `artifact_hashes` | Canonical hash per artifact |
| `abort_reason` | Required if ABORTED |

The manifest must record exact timestamp semantics. A database timestamp, provider timestamp and client-supplied timestamp are distinct fields and must never be normalized into one unlabeled `created_at`.

## 5. Source inventory and evidence index

### 5.1 Source inventory
Each source inventory entry records:
- source identifier and domain owner;
- schema/table or event type;
- primary-key strategy and tenant key;
- observed row count and key range;
- source watermark and extraction boundary;
- schema/version fingerprint;
- authority grade and authority-rule reference;
- read errors, inaccessible ranges and exclusions;
- content digest for the canonical inventory entry.

### 5.2 Evidence index
Each evidence item records:
- `evidence_id`, `run_id`, `order_ref`, `tenant_ref`;
- fact type (identity, line, discount, tax, shipping, charge, receipt, attribution, agreement, refund, dispute, ledger);
- exact source locator and source record/event ID;
- source version, timestamp and timestamp meaning;
- evidence grade A/B/C/ABSENT;
- canonical payload hash and hash algorithm/version;
- extracted value and canonical currency/exponent when monetary;
- authority rule ID, transformation ID and linked anomaly IDs;
- whether the evidence is direct, derived or corroborating.

Raw evidence payloads should be retained only in an access-controlled evidence store when necessary and legally permitted. The report should normally carry references and minimized values.

## 6. Order result row

Exactly one logical result row is emitted for every in-scope order identity, including excluded, failed and unreconstructable orders.

Required field groups:

### Identity and scope
- `result_id`, `run_id`, opaque `tenant_ref`, `order_ref`;
- source order version/hash;
- lifecycle state at watermark;
- in-scope boolean and explicit exclusion reason where false.

### Classification
- primary classification;
- all classification reason codes;
- confidence is not a free-form probability: use evidence grades and rule outcomes instead;
- commission eligibility status as a separate field;
- receipt reconciliation status as a separate field;
- refund/dispute status as a separate field;
- human review required flag and linked exception IDs.

### Monetary reconstruction
For each component, preserve:
- canonical integer minor-unit amount;
- ISO currency code and exponent;
- display denomination and conversion-rule version where applicable;
- evidence IDs and calculation-rule ID.

Required components: merchandise gross, merchandise discount, net merchandise, tax, shipping, other payable charges, customer payable, eligible merchandise refunds, remaining eligible merchandise basis. Unknown values are explicit `UNKNOWN`, not numeric zero. The representation must distinguish `KNOWN_ZERO`, `KNOWN_NONZERO` and `UNKNOWN`.

### Receipt and commission comparison
- receipt reference, attested amount/currency, DB-owned received_at and match state;
- campaign attribution reference and policy version;
- agreement reference/version/acceptance state/effective interval;
- existing assessment/ledger references and posted amounts;
- recomputed comparison values as non-posting projections only;
- discrepancy amount/currency and explanation.

### Provenance and integrity
- ordered evidence ID list;
- ruleset and transformation versions;
- canonical result hash;
- first/last source observation times;
- deterministic tie-break key used for report ordering.

## 7. Exception register

Every anomaly from the protocol is represented as a separate exception row; an order can have multiple exceptions.

Minimum fields:
- `exception_id`, `run_id`, `result_id`, opaque tenant/order references;
- anomaly code(s), severity and risk category;
- source evidence IDs and grades;
- expected/observed values with currency/exponent;
- detection rule ID/version and exact candidate SHA;
- exception state and assigned owner role;
- created/updated timestamps with source semantics;
- reviewer identity, decision, reason and evidence references;
- closure evidence, linked follow-up task and superseding exception ID if applicable.

Allowed states remain OPEN, TRIAGED, EVIDENCE_REQUESTED, UNDER_REVIEW, RESOLVED_WITH_EVIDENCE, ACCEPTED_AS_LEGACY_UNRECONSTRUCTABLE, REJECTED and CLOSED. A state transition must be auditable and must not modify source financial records.

## 8. Summary and control totals

### 8.1 Tenant/currency summary
Group by exact `tenant_ref + currency_code + exponent`. Include:
- scanned, included, excluded, failed-read counts;
- counts per classification and anomaly code;
- merchandise gross, discount, net, tax, shipping, other charges and customer payable;
- receipt match/mismatch/unmatched counts and amount totals;
- commission eligible/ineligible counts and existing-vs-recomputed comparison totals;
- refund, chargeback, disputed and unresolved amounts;
- count and amount of unexplained variance.

Do not sum amounts across currencies or exponents. A display-only converted total, if later requested, must be separately labeled and never used for acceptance.

### 8.2 Global control summary
May aggregate counts and integrity checks across tenants, but must not aggregate currency amounts. Required controls:
- discovered order identities versus emitted result rows;
- total source rows observed, excluded and failed to read;
- missing result rows (must be zero);
- duplicate result IDs (must be zero);
- COMPLETE rows lacking evidence references (must be zero);
- COMPLETE rows with arithmetic variance (must be zero);
- cross-tenant references (must be zero);
- financial writes/postings caused by run (must be zero);
- report artifact/hash verification status.

## 9. Canonicalization and integrity

- Use a documented canonical serialization version, UTF-8 encoding and deterministic field ordering.
- Monetary values are decimal-free signed/unsigned integers as appropriate; no floating point.
- Sort rows by stable opaque tenant key, currency, then immutable order key; document the sort key.
- Normalize timestamps to UTC only while retaining original timestamp source and meaning.
- Represent unknown, absent, explicit zero and not-applicable as distinct states.
- Hash each canonical artifact and then a manifest containing artifact hashes.
- Do not hash secrets or unnecessary personal data; hash the minimized evidence representation.
- A hash mismatch invalidates the package and requires a new run; never patch a finalized report in place.
- Hash algorithms and canonicalization versions are explicit metadata, not implicit implementation defaults.

## 10. Review and sign-off record

A review record includes:
- review ID and run ID;
- reviewer identity, role and independence from run operator;
- scope reviewed (full run, tenant partition, exception classes or sample);
- report and artifact hashes reviewed;
- outcome ACCEPT / ACCEPT_WITH_EXCLUSIONS / REJECT / DEFER;
- explicit exclusions and unresolved exception counts;
- written rationale, timestamp and supporting evidence;
- whether Founder policy decision is required.

A report review cannot authorize data writes. Founder approval of protocol or report, non-production dry-run, production read, backfill, cutover and financial activation remain separate approvals.

## 11. Example logical structure

The following is an illustrative, non-executable shape. It omits real identifiers and values:

```json
{
  "manifest": {
    "schema": "RINOVYX-ORDER-FIN-RECON-REPORT-SCHEMA-001",
    "version": "R0.1.0",
    "run_id": "example-run-id",
    "run_mode": "READ_ONLY_DRY_RUN",
    "run_status": "REPORT_READY",
    "commit_sha": "exact-candidate-sha",
    "ruleset_version": "pinned-ruleset-version",
    "source_watermark": "documented-snapshot-boundary",
    "artifact_hashes": {}
  },
  "results": [{
    "result_id": "opaque-result-id",
    "tenant_ref": "opaque-tenant-ref",
    "order_ref": "opaque-order-ref",
    "classification": "LEGACY_UNRECONSTRUCTABLE",
    "reason_codes": ["ORD-REC-003"],
    "components": {
      "merchandise_net": {"state": "UNKNOWN"},
      "tax": {"state": "UNKNOWN"},
      "shipping": {"state": "UNKNOWN"},
      "customer_payable": {"state": "UNKNOWN"}
    },
    "receipt_status": "NOT_COMPARABLE",
    "commission_eligibility": "INELIGIBLE",
    "evidence_ids": [],
    "exception_ids": [],
    "result_hash": "canonical-result-hash"
  }],
  "exceptions": [],
  "summaries": {
    "tenant_currency": [],
    "global_controls": {}
  },
  "reviews": [],
  "integrity_manifest": {}
}
```

## 12. Acceptance criteria and test mapping

A report package is structurally acceptable only when:
1. Exactly one manifest and integrity manifest exist.
2. Every in-scope order identity has exactly one result row.
3. Every result is traceable to its source evidence or explicitly marked absent/unreadable.
4. All monetary fields distinguish unknown from explicit zero and carry currency/exponent.
5. Every COMPLETE classification has full provenance and zero unexplained arithmetic variance.
6. Every anomaly has an exception row and owner/disposition.
7. Currency summaries never mix currencies.
8. Global controls show zero missing rows, duplicate result IDs, cross-tenant references and financial side effects.
9. Artifact hashes verify and identical frozen inputs produce identical hashes.
10. Reviewer decisions reference exact report hashes and do not imply write authorization.

Test mapping:
- PG-HIST-001..007: source completeness, classifications and missing-vs-zero.
- PG-ARITH-001..012: component arithmetic, currency and deterministic totals.
- PG-RCP-001..010: receipt matching and legacy non-comparability.
- PG-COM-001..012: attribution/agreement/commission comparison without posting.
- PG-SEC-001..010: tenant partition and report/export isolation.
- PG-REC-001..008: watermark resume, idempotency, hashes and crash/replay.

These are required future tests, not executed evidence.

## 13. Approval and authorization

**Report contract status:** DRAFT — DESIGN ONLY.  
**Founder approval:** PENDING.  
**Report generation / dry-run authorization:** NOT GRANTED.  
**Production data access:** NOT GRANTED.  
**Backfill/write and financial posting:** NOT GRANTED.  
**Receipt/commission cutover:** NOT GRANTED.  
**Financial activation / customer billing:** NOT READY / NOT AUTHORIZED.

This report schema is subordinate to the reconciliation protocol and Founder-approved policy. It authorizes no runtime behavior. PR #177 must remain Open, Draft and Not Merged.
