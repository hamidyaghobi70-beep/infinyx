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
| ARC-PGJS-ADAPTER-001 | [Postgres.js Host Directory Adapter Proposal](architecture/postgresjs-host-directory-adapter-proposal-draft-v1.md) | 1.3 | BLOCKED — STAGE 5 COMPLETION-BOUNDARY CROSS-QUERY CANCELLATION FAILURE — NOT APPROVED |
| TST-PGJS-PIPELINE-RACE-001 | [Postgres.js Pipeline Cancellation Race Test Matrix](architecture/postgresjs-pipeline-cancellation-race-test-matrix-draft-v1.md) | 1.3 | PARTIAL EXECUTION — PIPE-RACE-003 FAILS FOR P1 AND Pn; POSTGRES.JS CANCELLATION ISOLATION GATE BLOCKED — NOT APPROVED |
| TST-POSTGREJS-POOL-CANCEL-001 | [PostgreJS Pool Query Cancellation Boundary Test Matrix](architecture/postgrejs-pool-query-cancellation-boundary-test-matrix-draft-v1.md) | 1.0 | STAGE 6 EXECUTED — POOL QUERY ISOLATION CASES PASS; OPTION A ACQUISITION-WAIT GATE STILL FAILS — NOT APPROVED |
| RPT-PG-CANCEL-CANDIDATES-001 | [PostgreSQL Query Cancellation Candidate Comparison Report](architecture/postgresql-cancellation-candidate-comparison-report-draft-v1.md) | 1.6 | EVIDENCE RECORDED — BOTH CANDIDATES BLOCKED BY DISTINCT MANDATORY GATES — NO DRIVER SELECTED |
| ARC-PGJS-REPO-ASSESS-001 | [Postgres.js Repository Integration Assessment](architecture/postgresjs-repository-integration-assessment-draft-v1.md) | 1.1 | REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED |
| ARC-PG-QUERY-SIGNAL-001 | [PostgreSQL Query Port Cancellation Signal Design](architecture/postgres-queryable-cancellation-port-design-draft-v1.md) | 1.4 | INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED |
| ARC-PG-LEASE-SCHEDULER-001 | [PostgreSQL Cancellable Lease Scheduler Design Proposal](architecture/postgresql-cancellable-lease-scheduler-design-draft-v1.md) | 1.4 | STAGE 12 BOUNDED PROTOTYPE PASSED; ACTIVE-QUERY CANCELLATION THROUGH THIS ADAPTER AND SERVER WIRING NOT VERIFIED |

## API contracts and policies

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| API-SCOPE-001 | [API Scope Enforcement Policy](contracts/api-scope-enforcement-policy-v1.md) | 1 | Implementation and test contract only |

## Audits and decisions

- [Audit Evidence Registry](audits/README.md)
- [Project Decision Registry](decisions/README.md)
- [DEC-RESOLVER-001 — Resolver Operational Failure HTTP Mapping](decisions/resolver-operational-failure-mapping-v1.md) — 1.2, **APPROVED — OPTION B**
- [DEC-PG-POOL-ABORT-001 — PostgreSQL Pool Acquisition Cancellation](decisions/postgresql-pool-acquisition-cancellation-decision-brief-v1.md) — 1.3, **FOUNDER-APPROVED POLICY — IMPLEMENTATION NOT AUTHORIZED**

## Current verification evidence

- PostgreSQL query-port signal-forwarding slice: exact implementation/test head `96bbc640413b433b5d2da21834ae22b9514f526d`; CI run [47306721105](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47306721105) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit). This proves optional third-argument type compatibility and exact AbortSignal forwarding to the query-port test double. It does **not** prove cancellation of active or queued SQL through a production driver adapter; no such adapter or runtime wiring was added.
- Earlier baseline code snapshot: `eb7421a6447f12b493e2f905741fb4bd29c6aedd`; CI run [47234511852](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47234511852) completed successfully, 5/5 jobs.
- Cancellation code/test snapshot: `98843c42652bc0d442258e14f2f25d5f226e61b4`; CI run [47235743079](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47235743079) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit).
- A real TCP client-disconnect integration test passed CI run [47236137011](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236137011), 5/5 jobs, for exact code snapshot `4173b8e35b05835aa77379b4685e42101245fc9f`. It proves HTTP disconnect-to-Resolver AbortSignal propagation, not cancellation inside a concrete database/client driver.
- PostgreSQL host identity lookup was corrected to propagate operational database failures (so the API can map them to 503) and to check caller cancellation before query start/after query completion. Exact code/test snapshot: `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`. CI run [47236304175](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236304175) completed successfully, 5/5 jobs.
- The PostgreSQL CI job's earlier ephemeral `pg@8.16.3` integration verifies normal lookup, authorization, and revocation behavior, not cancellation of an in-flight query. That observer dependency is not the selected production driver.
- Timeout budget remains **TBD**; no numeric timeout has been approved. Typed Resolver outcomes and finite timeout enforcement remain unimplemented.

- Postgres.js Stage 5 completion-boundary fixture: CI run [47311059984](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984), exact test head `d7ad03daeab940d96c0a780ce51b2c98ca81783b`, artifact ID `15828657033`, SHA-256 `81cc3c7fc144ea049719726780b7500b33c88e08a1aaeef85236bf9fb353625f`. Four of five required CI jobs passed; PostgreSQL Integration failed on the Stage 5 finding. PIPE-RACE-002 passed 8/8. PIPE-RACE-003 failed under both configurations: B was canceled with SQLSTATE `57014` in 4/18 P1 (`max_pipeline:1`) trials and 5/18 Pn (`max_pipeline:4`) trials. The initial P1/Pn queue cases and P1 queued-abort case passed, but `max_pipeline:1` alone does not prevent the completion-boundary cross-query cancellation. Postgres.js's cancellation-isolation gate is blocked; this does not select another driver or authorize production changes.
- Postgres.js Stage 5 replication in CI run [47318702158](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158): PIPE-RACE-003 reproduced with B canceled in 5/18 P1 and 4/18 P4 trials, SQLSTATE `57014`. The PostgreSQL CI job remains failed for this candidate finding.
- PostgreJS Stage 6 Pool query boundary matrix: CI run [47318702158](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158), exact test head `4aa9c4318cdb1d99fff934b776eeff8741d422ed`, test Blob `075d067ed7391df99dc1b8e198033e39a90ea8c4`, artifact ID `15832592395`, SHA-256 `e72aeb364ee5482e4ab9a4aad9e25189729feed64fb44f7f9372fe87020cd84d`. Stage 6 passed result-before-abort (8/8 P1, 8/8 P4) and completion-boundary isolation (18/18 P1, 18/18 P4). P4 observed distinct backend PIDs for signal-bearing A and B; P1 queued B until A settled. Stage 6 test exited 0. Overall CI is not green because Stage 5 failed; four other required CI jobs passed.
- PostgreJS does not thereby pass Founder-approved Pool acquisition Option A: Stage 4 showed the documented acquisition waiter remained pending until Pool capacity was released, although the canceled SQL did not execute. No driver is selected; no production dependency, runtime wiring, or Pool setting is approved.

## Registration rules

1. Use a stable document ID and version.
2. Update this registry whenever a document is added, superseded, retired, or materially renamed.
3. Preserve historical versions; never silently overwrite an approved or audited artifact.
4. Link implementation claims to exact commit SHAs and CI run IDs.
5. If evidence is unavailable, state **NOT VERIFIED**; never invent provenance.
6. Documentation changes do not authorize merge, release, deployment, runtime activation, or protected-route rollout.


- Stage 12 private Pool adapter/shared FIFO scheduler prototype: CI run [47354480172](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47354480172), tested head `c289c8aca60b6edf8723b4bfd6d173390602f1e3`, artifact ID `15850964557`. Artifact confirms that the adapter exposed no raw Pool/reserve/lease handle; actual CoreEngine diagnostics and HostPrincipalDirectory identity calls shared one bounded FIFO queue; a waiting request was removed before lease acquisition or SQL execution; overflow was bounded; all 12 acquired leases were released exactly once and reported strict TLS; failed-composition cleanup and successful close were idempotent. Stage 12 exited 0. The PostgreSQL CI job remains failed because Stage 5 PIPE-RACE-003 reproduced cross-query cancellation (2/18 P1 and 5/18 P4 boundary trials in this run). This is test-only fixture evidence, not production readiness, driver selection, or authorization for runtime wiring.


Stage 12 coverage qualification: artifact `15850964557` reports `cancelled: 0`; the test verifies waiting-request cancellation before lease acquisition, but does not execute active SQL cancellation through the exact private adapter wrapper. Active reserved-lease isolation and HTTP disconnect behavior passed separately in Stages 8–11. A direct Stage 12 adapter-level active-cancellation test remains outstanding. The design proposal records this boundary explicitly; no production readiness or driver selection is inferred.
