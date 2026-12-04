# Architecture Documents

Architecture documents define intended system boundaries and behavior. They do not authorize implementation or operation unless a separate approval explicitly says so.

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| ARC-ACCESS-001 | [Access Decision Contract v1](access-decision-contract-v1.md) | 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS |
| TST-RESOLVER-001 | [Resolver Test Matrix v1](resolver-test-matrix-v1.md) | 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE |
| ARC-PGJS-ADAPTER-001 | [Postgres.js Host Directory Adapter Proposal](postgresjs-host-directory-adapter-proposal-draft-v1.md) | 1.2 | PROPOSAL — TECHNICAL VALIDATION REQUIRED |
| TST-PGJS-PIPELINE-RACE-001 | [Postgres.js Pipeline Cancellation Race Test Matrix](postgresjs-pipeline-cancellation-race-test-matrix-draft-v1.md) | 1.1 | PARTIAL EXECUTION — P1 QUEUE CASES PASS / Pn PIPELINE DISPATCH UNCONFIRMED — NOT APPROVED |
| ARC-PGJS-REPO-ASSESS-001 | [Postgres.js Repository Integration Assessment](postgresjs-repository-integration-assessment-draft-v1.md) | 1.1 | REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED |
| ARC-PG-QUERY-SIGNAL-001 | [PostgreSQL Query Port Cancellation Signal Design](postgres-queryable-cancellation-port-design-draft-v1.md) | 1.4 | INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED |

The query-port design records the limited interface/call-site implementation on `96bbc640413b433b5d2da21834ae22b9514f526d`, verified by CI run [47306721105](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47306721105) (5/5 required jobs passed). This evidence does not prove active or queued SQL cancellation through a production driver adapter.

See the [project Documentation Registry](../README.md).

Stage 5 evidence for the Postgres.js pipeline/queue matrix is recorded in CI run [47308948799](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47308948799), exact SHA `7361e36ee110b5da90183978ba844c922c55b5d1`, artifact `15828531604`. P1 queue cases passed in the bounded fixture; Pn same-connection pipeline dispatch remains unconfirmed. No production Pool setting or driver selection was approved.
