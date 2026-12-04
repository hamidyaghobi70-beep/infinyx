# Architecture Documents

Architecture documents define intended system boundaries and behavior. They do not authorize implementation or operation unless a separate approval explicitly says so.

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| ARC-ACCESS-001 | [Access Decision Contract v1](access-decision-contract-v1.md) | 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS |
| TST-RESOLVER-001 | [Resolver Test Matrix v1](resolver-test-matrix-v1.md) | 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE |
| ARC-PGJS-ADAPTER-001 | [Postgres.js Host Directory Adapter Proposal](postgresjs-host-directory-adapter-proposal-draft-v1.md) | 1.4 | RESERVED-LEASE TOPOLOGY PASSED BOUNDED STAGES 7–10; SHARED-POOL PIPELINE BLOCKED; PRODUCTION ADAPTER UNIMPLEMENTED — NOT APPROVED |
| TST-PGJS-PIPELINE-RACE-001 | [Postgres.js Pipeline Cancellation Race Test Matrix](postgresjs-pipeline-cancellation-race-test-matrix-draft-v1.md) | 1.3 | PARTIAL EXECUTION — PIPE-RACE-003 FAILS FOR P1 AND Pn; POSTGRES.JS CANCELLATION ISOLATION GATE BLOCKED — NOT APPROVED |
| TST-POSTGREJS-POOL-CANCEL-001 | [PostgreJS Pool Query Cancellation Boundary Test Matrix](postgrejs-pool-query-cancellation-boundary-test-matrix-draft-v1.md) | 1.0 | STAGE 6 EXECUTED — POOL QUERY ISOLATION CASES PASS; OPTION A ACQUISITION-WAIT GATE STILL FAILS — NOT APPROVED |
| RPT-PG-CANCEL-CANDIDATES-001 | [PostgreSQL Query Cancellation Candidate Comparison Report](postgresql-cancellation-candidate-comparison-report-draft-v1.md) | 1.7 | POSTGRES.JS RESERVED-LEASE PATH PASSED BOUNDED STAGES 7–10; SHARED-PIPELINE PATH BLOCKED; POSTGREJS OPTION A BLOCKED; NO DRIVER SELECTED |
| ARC-PGJS-REPO-ASSESS-001 | [Postgres.js Repository Integration Assessment](postgresjs-repository-integration-assessment-draft-v1.md) | 1.1 | REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED |
| ARC-PG-QUERY-SIGNAL-001 | [PostgreSQL Query Port Cancellation Signal Design](postgres-queryable-cancellation-port-design-draft-v1.md) | 1.4 | INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED |

The query-port design records the limited interface/call-site implementation on `96bbc640413b433b5d2da21834ae22b9514f526d`, verified by CI run [47306721105](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47306721105) (5/5 required jobs passed). This evidence does not prove active or queued SQL cancellation through a production driver adapter.

See the [project Documentation Registry](../README.md).

Stage 5 completion-boundary evidence is recorded in CI run [47311059984](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47311059984), exact test SHA `d7ad03daeab940d96c0a780ce51b2c98ca81783b`, artifact `15828657033`. PIPE-RACE-003 failed under both settings; the failure reproduced in Run #2399 [47318702158](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158): P1 B canceled in 5/18 and P4 B canceled in 4/18 trials, each with SQLSTATE `57014`.

Stage 6 PostgreJS evidence is recorded in CI run [47318702158](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47318702158), exact test head `4aa9c4318cdb1d99fff934b776eeff8741d422ed`, artifact `15832592395`, SHA-256 `e72aeb364ee5482e4ab9a4aad9e25189729feed64fb44f7f9372fe87020cd84d`. PostgreJS 3.17.1 passed Pool.query() result-before-abort and completion-boundary cases (8/8 and 18/18 under both P1 and P4). P4 observed A and B on distinct backend PIDs; P1 queued B until A settled. Stage 6 itself exited successfully. PostgreJS still fails Founder-approved Option A prompt Pool-acquisition-wait cancellation based on Stage 4.

Stages 7–10 reserved-lease evidence is recorded in CI run [47324763948](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47324763948), exact head `2fd54749719e84f435526abcbc54f9f46ecc0b56`: Stage 7 queued `reserve().signal(signal)` cancellation passed (artifact `15836537097`); Stage 8 separate-lease cancellation isolation passed (artifact `15836958204`); Stage 9 50/50 isolation trials and 25 release/abort races passed (artifact `15837288095`); Stage 10 request lifecycle passed with 12 leases acquired/released exactly once, four distinct active sessions, and Pool recovery (artifact `15836532285`). These tests support a per-request reserved-lease architecture candidate, not production readiness. The same run's PostgreSQL job remains failed because Stage 5 shared-pipeline PIPE-RACE-003 reproduced (P1 B canceled 5/18; P4 B canceled 6/18, SQLSTATE `57014`); Stages 6–10 exited successfully and the other four required jobs passed. Full CI is not green. No driver is selected.
