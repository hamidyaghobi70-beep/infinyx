# INFINYX Core Engine v1 — Acceptance Test Matrix
## Memory Security & Identity Implementation Blockers

**Architecture baseline:** Founder-approved v6  
**Status:** Test design only; tests have not been executed  
**Execution authorization:** Not granted

## 1. Key Ownership & Anti-Rollback

| ID | Scenario | Required outcome |
|---|---|---|
| KEY-01 | Two environments request ownership of one key | At most one receives active ownership |
| KEY-02 | Concurrent activation requests | Atomic allocation; no dual ownership |
| KEY-03 | Clone of an active environment | Clone cannot inherit encryption authority |
| KEY-04 | Restore from an old backup | Stale ownership state is rejected |
| KEY-05 | Independent authority unavailable | New encryption fails closed |
| KEY-06 | Duplicate activation request | Prior operation status is returned; no second allocation |
| KEY-07 | Ownership expires or is revoked | New encryption is denied |
| KEY-08 | Approved key operation/count ceiling reached | Encryption stops; rotation is required |
| KEY-09 | Restore generation mismatch | Encryption quarantine is entered |
| KEY-10 | Recovery after ambiguous outcome | Reconciliation with independent authority precedes activation |
| KEY-11 | Ownership allocation with a fresh nonce/challenge | Authority accepts a valid fresh nonce once; reused, stale, or previously consumed nonce is rejected |
| KEY-12 | Replay of a previously accepted ownership-allocation request | Replay is rejected; no second ownership allocation or activation occurs |
| KEY-13 | Maximum permitted data volume per key is reached | Further encryption with that key is denied; rotation is required |

## 2. Trusted Time & Anti-Rollback

| ID | Scenario | Required outcome |
|---|---|---|
| TIME-01 | Invalid response signature | Response rejected |
| TIME-02 | Response bound to an old challenge | Response rejected |
| TIME-03 | Replayed response | Response rejected |
| TIME-04 | Sequence lower than external anchor | TIME_UNTRUSTED |
| TIME-05 | Signed time behind accepted High-Water Mark | TIME_UNTRUSTED |
| TIME-06 | Local/external anchor disagreement | Sensitive operation denied |
| TIME-07 | Restart after accepted time | Anchor revalidated |
| TIME-08 | Restore from old backup | Old time state is not trusted |
| TIME-09 | Time authority unavailable | Dependent sensitive operations fail closed |
| TIME-10 | Concurrent anchor updates | Only valid atomic monotonic ordering is accepted |

## 3. Shared crash and recovery tests

| ID | Scenario | Required outcome |
|---|---|---|
| REC-01 | Power loss during ownership change | Ambiguous state never becomes implicit success |
| REC-02 | Crash during anchor update | Recovery yields a valid old or new state, never rollback |
| REC-03 | Network loss during authority response | No success is inferred from missing response |
| REC-04 | Retry after crash | Prior operation is looked up; no independent duplicate execution |
| REC-05 | Environment recovery after clone | Fresh independent validation is required |
| REC-06 | Version or generation mismatch | Fail closed |

## 4. Evidence required for each test

Record test ID, implementation/build identifier, preconditions, expected and actual outcomes, relevant non-secret logs/event IDs, restart/recovery results where applicable, and independent reviewer disposition.

## 5. PASS criteria

A blocker passes only when all applicable tests pass, crash/restore/concurrency behavior is demonstrated, the independent authority provides the claimed guarantees, bypass paths are excluded, and evidence is reproducible and independently reviewable.

A failed or unproven guarantee keeps the dependent feature disabled.

**No tests are claimed as passed by this document.**
