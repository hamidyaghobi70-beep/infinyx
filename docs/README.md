# INFINYX Documentation Registry

**Registry ID:** DOC-REGISTRY-001  
**Status:** Active index  
**Last reviewed:** 2026-12-04

This is the canonical entry point for project documentation. Register every project document here in the same change that creates it. Chat drafts and uncommitted files are not registered records.

## Status vocabulary

- **DRAFT — NOT APPROVED:** proposal only; no implementation or operational authority.
- **UNDER REVIEW:** submitted for review; not approved.
- **APPROVED:** approved by the explicitly authorized decision-maker, with evidence recorded.
- **SUPERSEDED:** replaced by a newer identified version; retain for history.
- **RETIRED:** no longer applicable; retain with rationale.

Technical implementation, independent audit, Founder approval, and operational authorization are separate states.

## Architecture

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| ARC-ACCESS-001 | [Access Decision Contract](architecture/access-decision-contract-v1.md) | 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS |
| TST-RESOLVER-001 | [Resolver Test Matrix](architecture/resolver-test-matrix-v1.md) | 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE |
| ARC-PGJS-ADAPTER-001 | [Postgres.js Host Directory Adapter Proposal](architecture/postgresjs-host-directory-adapter-proposal-draft-v1.md) | 1.2 | PROPOSAL — TECHNICAL VALIDATION REQUIRED |
| TST-PGJS-PIPELINE-RACE-001 | [Postgres.js Pipeline Cancellation Race Test Matrix](architecture/postgresjs-pipeline-cancellation-race-test-matrix-draft-v1.md) | 1.1 | PARTIAL EXECUTION — PIPE-RACE-001/004/005/006 PASS IN BOUNDED FIXTURE; REMAINING CASES OPEN — NOT APPROVED |
| ARC-PGJS-REPO-ASSESS-001 | [Postgres.js Repository Integration Assessment](architecture/postgresjs-repository-integration-assessment-draft-v1.md) | 1.1 | REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED |
| ARC-PG-QUERY-SIGNAL-001 | [PostgreSQL Query Port Cancellation Signal Design](architecture/postgres-queryable-cancellation-port-design-draft-v1.md) | 1.4 | INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED |

## API contracts and policies

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| API-SCOPE-001 | [API Scope Enforcement Policy](contracts/api-scope-enforcement-policy-v1.md) | 1 | Implementation and test contract only |

## Audits and decisions

- [Audit Evidence Registry](audits/README.md)
- [Project Decision Registry](decisions/README.md)
- [DEC-RESOLVER-001 — Resolver Operational Failure HTTP Mapping](decisions/resolver-operational-failure-mapping-v1.md) — 1.2, **APPROVED — OPTION B**
- [DEC-PG-POOL-ABORT-001 — PostgreSQL Pool Acquisition Cancellation](decisions/postgresql-pool-acquisition-cancellation-decision-brief-v1.md) — 1.2, **FOUNDER-APPROVED POLICY — IMPLEMENTATION NOT AUTHORIZED**

## Current verification evidence

- PostgreSQL query-port signal-forwarding slice: exact implementation/test head `96bbc640413b433b5d2da21834ae22b9514f526d`; CI run [47306721105](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47306721105) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit). This proves optional third-argument type compatibility and exact AbortSignal forwarding to the query-port test double. It does **not** prove cancellation of active or queued SQL through a production driver adapter; no such adapter or runtime wiring was added.
- Earlier baseline code snapshot: `eb7421a6447f12b493e2f905741fb4bd29c6aedd`; CI run [47234511852](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47234511852) completed successfully, 5/5 jobs.
- Cancellation code/test snapshot: `98843c42652bc0d442258e14f2f25d5f226e61b4`; CI run [47235743079](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47235743079) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit).
- A real TCP client-disconnect integration test passed CI run [47236137011](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236137011), 5/5 jobs, for exact code snapshot `4173b8e35b05835aa77379b4685e42101245fc9f`. It proves HTTP disconnect-to-Resolver AbortSignal propagation, not cancellation inside a concrete database/client driver.
- PostgreSQL host identity lookup was corrected to propagate operational database failures (so the API can map them to 503) and to check caller cancellation before query start/after query completion. Exact code/test snapshot: `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`. CI run [47236304175](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236304175) completed successfully, 5/5 jobs.
- The PostgreSQL CI job's earlier ephemeral `pg@8.16.3` integration verifies normal lookup, authorization, and revocation behavior, not cancellation of an in-flight query. That observer dependency is not the selected production driver.
- Timeout budget remains **TBD**; no numeric timeout has been approved. Typed Resolver outcomes and finite timeout enforcement remain unimplemented.

- Postgres.js Stage 5 pipeline/queue fixture: CI run [47309985846](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47309985846), exact test head `5b87cfe721b50ffeb5fe55212a2ca98bb5759d27`, artifact ID `15828181652`, SHA-256 `ecf2eb3cf089935f9a7828bdfbd0b965c99dac616b6d95b420f78dd06c8db387`. All five required jobs passed. In the bounded Postgres.js 4.2.0 fixture, P1 (`max_pipeline:1`) B completed in 12/12 trials after A cancellation; the debug callback showed B dispatch only after A released the single Pool slot. P1 queued-B abort rejected with SQLSTATE `57014` before A released capacity; no B dispatch event or marker execution was observed. Pn (`max_pipeline:4`) B was dispatched on A's same connection before A abort in 20/20 trials and completed in all 20. This passes bounded PIPE-RACE-001/004/005/006; PIPE-RACE-002/003 remain open. This does not select a driver or production Pool setting.

## Registration rules

1. Use a stable document ID and version.
2. Update this registry whenever a document is added, superseded, retired, or materially renamed.
3. Preserve historical versions; never silently overwrite an approved or audited artifact.
4. Link implementation claims to exact commit SHAs and CI run IDs.
5. If evidence is unavailable, state **NOT VERIFIED**; never invent provenance.
6. Documentation changes do not authorize merge, release, deployment, runtime activation, or protected-route rollout.
