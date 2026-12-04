# Architecture Documents

Architecture documents define intended system boundaries and behavior. They do not authorize implementation or operation unless a separate approval explicitly says so.

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| ARC-ACCESS-001 | [Access Decision Contract v1](access-decision-contract-v1.md) | 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS |
| TST-RESOLVER-001 | [Resolver Test Matrix v1](resolver-test-matrix-v1.md) | 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE |
| ARC-PGJS-ADAPTER-001 | [Postgres.js Host Directory Adapter Proposal](postgresjs-host-directory-adapter-proposal-draft-v1.md) | 1.2 | PROPOSAL — TECHNICAL VALIDATION REQUIRED |
| TST-PGJS-PIPELINE-RACE-001 | [Postgres.js Pipeline Cancellation Race Test Matrix](postgresjs-pipeline-cancellation-race-test-matrix-draft-v1.md) | 1.3 | PARTIAL EXECUTION — PIPE-RACE-003 FAILS FOR P1 AND Pn; POSTGRES.JS CANCELLATION ISOLATION GATE BLOCKED — NOT APPROVED |
| ARC-PGJS-REPO-ASSESS-001 | [Postgres.js Repository Integration Assessment](postgresjs-repository-integration-assessment-draft-v1.md) | 1.1 | REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED |
| ARC-PG-QUERY-SIGNAL-001 | [PostgreSQL Query Port Cancellation Signal Design](postgres-queryable-cancellation-port-design-draft-v1.md) | 1.4 | INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED |

The query-port design records the limited interface/call-site implementation on `96bbc640413b433b5d2da21834ae22b9514f526d`, verified by CI run [47306721105](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47306721105) (5/5 required jobs passed). This evidence does not prove active or queued SQL cancellation through a production driver adapter.

See the [project Documentation Registry](../README.md).

Stage 5 completion-boundary evidence is recorded in CI run [47311059984](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984), exact test SHA `d7ad03daeab940d96c0a780ce51b2c98ca81783b`, artifact `15828657033`. PIPE-RACE-002 passed 8/8; PIPE-RACE-003 failed under both settings: B was canceled with SQLSTATE `57014` in 4/18 P1 (`max_pipeline:1`) trials and 5/18 Pn (`max_pipeline:4`) trials. `max_pipeline:1` alone does not close the cross-query cancellation race. No production Pool setting or driver selection was approved.
