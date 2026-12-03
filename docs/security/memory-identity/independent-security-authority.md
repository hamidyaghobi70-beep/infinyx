# INFINYX — Independent Security Authority
## Supporting Design Contract

**Architecture baseline:** Founder-approved v6  
**Status:** Design contract; no provider selected or deployment asserted  
**Execution authorization:** Not granted

## 1. Responsibility boundaries

The design requires two logically distinct authority functions. They may share infrastructure only if isolation, failure domains, and guarantees are explicitly demonstrated.

### A. Key Authority

- Atomically allocates ownership of a key generation to one environment.
- Prevents simultaneous active ownership across cloned environments.
- Maintains independently verifiable environment identity and restore generation.
- Enforces key status, usage ceilings, and rotation policy.
- Supports durable idempotency and authoritative lookup after ambiguous outcomes.
- Rejects stale generations and duplicate ownership claims.
- Requires every key-ownership allocation request to be bound to a fresh, unpredictable nonce or challenge.
- Accepts each nonce at most once; rejects invalid, stale, reused, previously consumed, or replayed nonces and allocation requests. Rejected requests must not create or reactivate key ownership.

### B. Time Authority

- Issues authenticated time responses bound to fresh request challenges.
- Maintains a monotonic sequence and rollback-resistant external anchor.
- Rejects replayed, stale, or out-of-order updates.
- Exposes enough durable lookup evidence to reconcile ambiguous updates.
- Makes anchor mismatch or freshness uncertainty detectable.

## 2. Mandatory guarantees

| Guarantee | Acceptance condition |
|---|---|
| Atomicity | Ownership and anchor updates are atomic |
| Monotonicity | Generation and sequence never move backward |
| Anti-split-brain | A key generation cannot be active in two environments |
| Authentication | Authority responses are cryptographically authenticated |
| Replay protection | Old responses cannot be accepted again |
| Recovery | State is independently queryable after crash/restore |
| Fail closed | Loss of required guarantees disables dependent operations |

## 3. Trust boundaries

INFINYX must not treat the following as sufficient authority by themselves: operating-system wall clock, local backup files, state copied into a clone, unauthenticated network responses, or a success response without durable lookup/reconciliation.

## 4. Failure behavior

**Key Authority unavailable:** deny new encryption; do not reactivate an old key in a restored or cloned environment; treat ambiguous outcomes as unresolved until authoritative reconciliation.

**Time Authority unavailable:** deny sensitive operations dependent on trusted time; do not validate old sessions solely from local clock state; revalidate external anchor after recovery.

## 5. Evidence before activation

Require a reviewed technical specification, trust and key-management model, atomicity and durable-lookup contract, anchor protection and retention model, concurrency/clone tests, rollback/restore tests, crash recovery evidence, and independent review.

## 6. Non-selection and governance

This contract does not select a vendor, claim that an authority already exists, or authorize procurement or deployment. It does not change v6 and does not create v7. It grants no code, Runtime, Agent/Provider, release, or deployment authorization.
