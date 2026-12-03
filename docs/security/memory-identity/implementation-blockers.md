# INFINYX Core Engine v1 — Memory Security & Identity
## Implementation Blockers

**Architecture baseline:** Founder-approved v6  
**Architecture review:** CLOSED WITH IMPLEMENTATION BLOCKERS  
**Document status:** Supporting implementation contract; not a new architecture version  
**Execution authorization:** Not granted

## 1. Key Ownership & Anti-Rollback

Before enabling new encryption, the implementation must demonstrate:

- An independent authority provides atomic key/environment ownership allocation.
- Concurrent or cloned environments cannot both obtain active encryption authority for the same key generation.
- Environment identity and restore generation are independently verifiable.
- Restore/clone enters encryption quarantine; stale local state cannot reactivate encryption.
- Ambiguous ownership outcomes fail closed and require authoritative lookup/reconciliation.
- Each ownership-allocation request is bound to a fresh, unpredictable nonce or challenge; the authority rejects reused, stale, or previously consumed nonces and any replayed allocation request.
- Key usage ceilings, including both operation/count limits and maximum permitted data volume per key, plus rotation conditions, are approved in the Crypto Profile before key activation.
- If any required guarantee or profile value is absent, new encryption remains disabled.

## 2. Trusted Time & Anti-Rollback

Before enabling time-dependent sensitive operations or accepting prior sessions after restart:

- Trusted Time responses are authenticated using a pre-established trust relationship.
- Each response is bound to a fresh request challenge and protected against replay.
- The external anchor supports atomic, monotonic sequence updates and rejects stale sequence values.
- The accepted signed time is checked against the independently stored High-Water Mark.
- Local/external anchor disagreement, stale responses, replay, or rollback produce TIME_UNTRUSTED.
- Restart and restore require anchor revalidation; local wall-clock time alone is insufficient.
- If freshness or ordering cannot be established, dependent sensitive operations remain disabled.

## 3. Shared enforcement rule

These are implementation blockers, not requests for v7/v8. They do not reopen or modify the approved v6 architecture. A feature dependent on an unproven guarantee must remain disabled.

## 4. Evidence required

For each blocker, retain the authority contract, configuration/profile approval, reproducible concurrency and recovery tests, failure logs with secrets excluded, and independent review evidence.

## 5. Governance

This document grants no authorization for code changes, GitHub writes beyond this documentation change, Runtime connection, Agent/Provider activation, release, or deployment. Architecture approval does not constitute implementation or operational approval.

## 6. MIG invariance

MIG-01 through MIG-12 remain in force without modification. This supporting document neither removes, replaces, weakens, nor supersedes any MIG requirement. Any implementation evidence must demonstrate continued compliance with all twelve requirements alongside the v6 decisions.
