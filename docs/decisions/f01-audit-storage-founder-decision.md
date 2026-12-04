# F-01 Audit Storage — Founder Decision

**Status:** FOUNDER DECISION — STORAGE DIRECTION SELECTED; IMPLEMENTATION AND AUDIT PENDING  
**Decision owner:** Founder  
**Date:** 2026-12-04  
**Applies to:** INFINYX Core Private Alpha remediation

## Decision

Use the **existing durable Runtime database** as the persistence target for F-01 Audit events.

The persistence path must provide explicit, observable commit/acknowledgment semantics. A successful publish or enqueue operation must not be represented as durable persistence unless the selected database operation has committed successfully. Persistence failures must remain observable to the owning operational path and must not be silently discarded.

## Constraints

- Reuse the database already present in the Runtime environment; do not introduce a new database, storage service, driver, or dependency under this decision.
- The concrete database, schema, transaction boundary, acknowledgment contract, retry/reconciliation behavior, retention, and authorized-reader model must be inspected and specified before implementation.
- Do not claim durable audit guarantees until the selected implementation demonstrates the agreed persistence and recovery properties.
- Do not silently swallow Audit persistence failures.
- This decision selects a storage direction only. It does not approve production code changes, runtime wiring, dependency changes, merge, tag, release, publication, deployment, or activation.
- F-01 remains open until implementation evidence and independent audit acceptance are recorded.

## Acceptance evidence required

1. Identify the exact existing Runtime database and its operational durability/recovery guarantees.
2. Specify the Audit event schema and transaction/commit boundary.
3. Define what constitutes acknowledgment, including behavior when commit fails or the result is uncertain.
4. Demonstrate persistence across process restart and the defined database failure cases.
5. Demonstrate that persistence failures are observable and cannot be silently treated as successful Audit delivery.
6. Record exact commit/blob identifiers, reproducible test evidence, and independent auditor findings.

## Scope relationship

This decision is separate from the Private Alpha trust-boundary decision. It does not close F-01 or any other audit finding, and it does not alter PR #17 or authorize changes to it.
