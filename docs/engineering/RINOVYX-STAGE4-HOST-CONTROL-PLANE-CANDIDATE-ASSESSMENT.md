# RINOVYX — Stage 4 Host Control-Plane Candidate Assessment

- **Document ID:** `RINOVYX-ASSESS-STAGE4-HOST-CONTROL-001`
- **Version:** 1.0
- **Status:** PRELIMINARY DOCUMENTATION REVIEW — NO PROVIDER SELECTED
- **Date:** 2026-12-07
- **Implementation authorization:** NOT GRANTED

## 1. Purpose

This assessment compares managed transactional data services as possible external stores for recovery-generation state and aggregate per-key usage reservations. These are control-plane candidates, not replacements for the local SQLite Memory store. Key custody/KMS is a separate capability and is not certified by this assessment.

The assessment is limited to published vendor documentation. It does not claim that any candidate provides rollback-proof monotonic state automatically. A separate account/resource and tightly controlled backup/restore permissions are still required; any rollback of the control-plane state itself must be detected or operationally prevented.

## 2. Candidate summary

| Candidate | Documented transaction/concurrency capability | Important boundary | Preliminary disposition |
|---|---|---|---|
| Amazon DynamoDB, single Region | Conditional writes and ACID `TransactWriteItems`; transactions can combine condition checks and writes. | Transactions are regional. Global-table MREC uses last-writer-wins and does not replicate a transaction as one atomic unit; MRSC has different limitations and does not support transaction operations. | Technically plausible for a single-region control ledger; ambiguous-outcome/idempotency and rollback-generation protocol still require design and tests. |
| Google Cloud Spanner | Read-write transactions are atomic; default serializable isolation provides external consistency. | This establishes transactional ordering, not immunity of application data to authorized restore/rollback, nor a turnkey nonce ledger. | Strong transactional candidate; operational fit, cost, identity, restore controls, and recovery-generation protocol remain unverified. |
| Azure Cosmos DB for NoSQL | Transactional batch is ACID within one logical partition; ETag/If-Match supports optimistic concurrency. | Transactional batch scope is one logical partition; multi-region write conflict behavior requires careful design. | Plausible if every global key-use authority can be safely placed under a single partition/authority; further concurrency and failover validation required. |

## 3. Evidence and technical implications

### 3.1 Amazon DynamoDB

AWS documents conditional writes/version control and recommends transactions when multiple items or condition checks must be atomic. Native transactions provide all-or-nothing behavior within the Region where invoked. AWS also documents that MREC global tables use last-writer-wins reconciliation and that transaction writes are not replicated as one atomic unit across Regions. Therefore a multi-region MREC deployment must not be treated as a single globally serializable nonce/generation authority.

Potential use: one authoritative single-Region table, with a strongly constrained writer identity, conditional generation advancement, and atomic reservation records. The application must use a stable reservation ID and implement outcome reconciliation; do not assume a timed-out client request did not commit.

Evidence:
- AWS conditional writes and concurrency strategies: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/BestPractices_ImplementingVersionControl.html
- AWS transactions: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/transactions.html
- Global-table transaction/consistency limitations: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/V2globaltables_HowItWorks.html

### 3.2 Google Cloud Spanner

Google documents atomic read-write transactions and default serializable isolation with external consistency. This is a strong documented basis for a shared generation/usage ledger under concurrent callers. It does not, by itself, prove rollback resistance for the application’s control-plane records: account-level permissions, backup/restore behavior, administrative recovery paths, and separation from the Memory database rollback domain must be assessed separately.

Potential use: a dedicated control database/resource with transactional generation compare-and-advance and usage reservation rows. A single transaction should atomically validate key status and reserve both invocation and cumulative-block budget.

Evidence:
- Spanner transaction semantics: https://cloud.google.com/spanner/docs/transactions

### 3.3 Azure Cosmos DB for NoSQL

Microsoft documents ACID transactional batches within a single logical partition and ETag-based optimistic concurrency. This could support atomic control-state changes if all state that must change together is deliberately colocated under one partition key. The partition strategy becomes a correctness boundary: splitting a key's authority across partitions would break the required transaction scope. Multi-region writes and conflict resolution need dedicated validation before consideration.

Potential use: one partition per cryptographic key ID or a single authority partition, with transactional compare/update and immutable reservation records. Partition hot-spotting, throughput limits, and failover behavior require workload tests.

Evidence:
- Cosmos DB transactional batches: https://learn.microsoft.com/azure/cosmos-db/transactional-batch
- ETag optimistic concurrency: https://learn.microsoft.com/azure/cosmos-db/nosql/database-transactions-optimistic-concurrency

## 4. Cross-candidate gaps — not yet proven

Published transaction guarantees are necessary but insufficient. For every candidate, the following remain unverified:
1. External control state is outside the Memory SQLite backup/restore/clone domain.
2. Control-state restore/rollback is prevented or independently detected before any encryption.
3. Database identity, generation, key ID, and service identity are bound together.
4. A reservation request is idempotent and can be queried after a lost/ambiguous response.
5. Invocation and cumulative-block budgets are reserved atomically and globally for every instance using a key.
6. Failed or ambiguous encryption/write attempts consume their reservation.
7. Multi-region failover cannot permit two independent authorities to spend the same key budget.
8. Administrative recovery cannot silently rewind generation or usage state.
9. IAM/service identity, audit logging, retention, quota, latency, outage, and cost are acceptable.
10. The selected KMS/secret facility is separately proven for key custody, recovery, rotation, and revocation.

No candidate is approved until these gaps are answered by exact service configuration, official documentation, and failure-injection tests.

## 5. Preliminary engineering position

- **DynamoDB single-Region** is a plausible lower-complexity candidate for a dedicated conditional/transactional ledger, but do not use MREC global tables as a global atomic authority.
- **Spanner** has the strongest published transaction semantics among the three for a distributed shared authority, but its operational and cost fit has not been evaluated.
- **Cosmos DB** can provide suitable atomicity only within a deliberately designed logical partition; this constraint must be preserved by schema and tests.

This is a technical shortlist only. It is not a hosting recommendation or provider selection. No assumption is made that any provider is available, contractually suitable, or reachable from the intended deployment region.

## 6. Required next step

Before a provider decision, establish the intended hosting provider/region and deployment topology. Then evaluate only the matching managed control-plane and key-management services against the contract, including pricing, data residency, account recovery, and network availability. Run a small non-production proof of concept only after explicit authorization.

## 7. Decision status

Provider selection: **OPEN**.
Key-management facility: **OPEN**.
Recovery-generation authority: **OPEN**.
Aggregate invocation/block ledger: **OPEN**.
Independent cryptographic review: **PENDING**.
WP3 implementation: **NOT AUTHORIZED**.

Documentation only. No account, cloud resource, provider connection, key, database, test deployment, code, migration, runtime configuration, merge, release, or production operation was created or changed.
