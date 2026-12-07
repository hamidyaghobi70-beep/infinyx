# RINOVYX Stage 4 — Recovery Authorization and State-Machine Protocol

**Document ID:** RINOVYX-PROTOCOL-STAGE4-RECOVERY-001  
**Status:** DRAFT — ARCHITECTURE PROPOSAL; NOT IMPLEMENTATION AUTHORIZATION  
**Date:** 2026-12-07  
**Scope:** Stage 4 local SQLite Memory persistence and its independent recovery-control/witness boundary.

## 1. Purpose

Define deterministic fail-closed behavior for backup restore, rollback, clone recovery, witness uncertainty, key loss, and re-enabling writes. This is a design artifact only. It does not create a provider resource, appoint a custodian operationally, grant access, or authorize code, migration, restore, merge, or deployment.

## 2. Governing invariants

1. **Uncertainty means no writes.** If the system cannot prove the active database generation, witness freshness, key availability, nonce-accounting continuity, or single-writer ownership, it must remain LOCKED.
2. **No silent fallback.** No in-memory store, alternate database, stale backup, secondary key, or weaker crypto mode may be substituted automatically.
3. **No unilateral recovery.** The person operating the restore cannot alone approve the evidence or authorize writes to resume.
4. **No rollback of the authority record.** A database restore must not silently roll back the independent recovery-generation authority. If witness state is unavailable or ambiguous, do not infer a safe generation.
5. **No secret material in evidence.** Logs and recovery records may contain opaque identifiers, digests, key IDs, generation numbers, timestamps, actor identities, and decision outcomes, but never keys, tokens, credentials, raw payloads, or plaintext customer data.
6. **Single writer.** Exactly one authorized runtime instance may hold write ownership. A duplicate writable clone is a hard lock condition.
7. **Memory/Audit separation.** The Memory SQLite database and F-01 Audit Persistence remain separate stores, keys, paths, retention policies, and recovery decisions.

## 3. State model

| State | Meaning | Write permission |
|---|---|---|
| \`NORMAL\` | Active generation, witness, key state, nonce budget, and exclusive writer ownership are verified | Allowed within existing policy |
| \`DEGRADED_READ_ONLY\` | Non-critical dependency is unavailable but integrity and generation are still provable | Denied |
| \`LOCKED\` | Integrity, authority, key, nonce, or single-writer uncertainty exists | Denied |
| \`RECOVERY_PREPARED\` | Recovery request is recorded; evidence and approvals are being assembled | Denied |
| \`RESTORE_IN_PROGRESS\` | Isolated restore/verification is underway; no production writer exists | Denied |
| \`VALIDATION_PENDING\` | Restored candidate is isolated and undergoing deterministic validation | Denied |
| \`REOPEN_APPROVED\` | All evidence passed and two-person approval is recorded; controlled reopening may proceed | Denied until explicit reopen action |
| \`NORMAL\` | New active generation is committed to the independent authority and exclusive writer is established | Allowed within existing policy |

\`LOCKED\` is the mandatory destination for any unknown, conflicting, stale, or unverifiable state. \`DEGRADED_READ_ONLY\` is permitted only where the system can still prove that no rollback, split-brain, key, or nonce-accounting risk exists.

## 4. Allowed transitions and gates

### 4.1 Normal operation
- \`NORMAL -> DEGRADED_READ_ONLY\`: a dependency required for safe writes becomes unavailable, while current generation and integrity remain provable.
- \`NORMAL -> LOCKED\`: witness freshness is uncertain; witness reports a generation ahead of the local ledger; key is missing/revoked/ambiguous; nonce budget continuity is uncertain; database integrity fails; a second writer is detected; or recovery/rollback is requested.
- \`DEGRADED_READ_ONLY -> NORMAL\`: the dependency is restored and a bounded health check proves all write invariants without changing generation.
- \`DEGRADED_READ_ONLY -> LOCKED\`: any integrity or authority uncertainty appears.

### 4.2 Recovery
- \`LOCKED -> RECOVERY_PREPARED\`: a recovery case ID is created; source database/backup, current local generation, witness response, key IDs, nonce-accounting status, and operator identity are recorded. No production writes occur.
- \`RECOVERY_PREPARED -> RESTORE_IN_PROGRESS\`: the recovery operator and independent approver authorize an isolated restore attempt; target path is empty and distinct from the active path; single-writer exclusion is proven.
- \`RESTORE_IN_PROGRESS -> VALIDATION_PENDING\`: restore completes into isolation. This transition does not imply acceptance.
- \`VALIDATION_PENDING -> LOCKED\`: any check fails, evidence is incomplete, witness is unavailable/ambiguous, keys are missing, nonce continuity is uncertain, stale backup is detected, or duplicate writer cannot be excluded.
- \`VALIDATION_PENDING -> REOPEN_APPROVED\`: every validation in Section 5 passes; the independent custodian reviews evidence; Founder approval and a second-person approval are recorded.
- \`REOPEN_APPROVED -> NORMAL\`: a new generation is atomically committed to the independent authority, old writers are fenced, key and nonce policy is satisfied, and exactly one runtime writer acquires ownership. If any step is ambiguous, return to \`LOCKED\`.

No other transitions are allowed. There is no direct transition from \`LOCKED\`, \`RESTORE_IN_PROGRESS\`, or \`VALIDATION_PENDING\` to \`NORMAL\`.

## 5. Mandatory validation before reopening

- SQLite integrity check and schema/version compatibility pass on the isolated candidate.
- The backup manifest, creation time, database identity, and expected generation are verified.
- The candidate is not older than the independently witnessed recovery floor.
- Witness state is reachable, authenticated, fresh, and unambiguous; witness-ahead-of-ledger or witness rollback is not auto-corrected.
- Required encryption and index keys are available by key ID and pass authenticated decryption checks; no key is copied into the database or backup.
- Nonce accounting is continuous and below the approved per-key invocation/block limits. If continuity cannot be proven after restore, writes remain locked and a separately reviewed fresh-key procedure is required.
- Retention/deletion rules are re-applied safely; expired data is not resurrected by restore.
- A single-writer lease/fence is established; every old process/clone is stopped or cryptographically/operationally fenced.
- Application-level smoke checks pass without exposing plaintext payloads or enabling agents/tools.
- Evidence is complete and independently reviewed.

A successful SQLite integrity check alone is insufficient to reopen writes.

## 6. Approval and separation-of-duties matrix

| Action | Recovery Operator | IRC | Key Custodian | Founder |
|---|---|---|---|---|
| Detect and declare LOCKED | May | May | May | May |
| Assemble evidence and isolated restore | Execute | Observe/review | Supply key availability proof only | Informed |
| Approve candidate integrity and witness alignment | No | Independent review | No | No |
| Authorize key recovery/rotation | No | Review separation | Execute under separate procedure | Approve policy |
| Approve writes reopening | No | Required approval | Confirm key/nonce readiness | Required approval |
| Re-enable sole runtime writer | Execute after approvals | Verify evidence | No runtime access | Approve reopening |

The same individual must not act as both recovery operator and independent approver for one recovery case. The IRC must not be the routine runtime operator or sole key custodian. Founder approval is necessary for material recovery but does not replace independent technical evidence.

## 7. Recovery event record

Each case must record, without secrets:
- unique case ID and reason for lock;
- UTC timestamps and actor role identifiers;
- prior and proposed generation identifiers;
- backup manifest digest and source identifier;
- witness observation and freshness evidence;
- key IDs and cryptographic verification outcome (never key material);
- nonce-accounting continuity outcome;
- isolated restore target identifier and validation results;
- old-writer fencing evidence;
- two-person approval identities, decisions, and timestamps;
- new generation commitment and final state.

Records must be append-only in the recovery workflow to the extent the selected provider can enforce. Provider administrators may still have authority to alter their own service; therefore provider logs alone must not be described as immutable.

## 8. Exceptional cases

- **Witness unavailable or quota exhausted:** remain \`LOCKED\`; no local override.
- **Witness reports ahead of local state:** remain \`LOCKED\`; investigate possible rollback or lost commits. Never reset witness to local state as a convenience.
- **Stale backup:** reject it unless a separately approved recovery analysis proves a safe path; never lower the witnessed generation.
- **Key unavailable/revoked:** remain \`LOCKED\`; no plaintext recovery or key substitution.
- **Nonce continuity unknown:** prohibit encryption writes under the uncertain key; require separately reviewed fresh-key/re-encryption procedure.
- **Custodian unavailable or account compromised:** remain \`LOCKED\`; invoke pre-approved independent delegation only after identity and separation are verified. No Founder-only bypass.
- **Two writable clones or uncertain process fencing:** remain \`LOCKED\`; stop/fence all writers before proceeding.
- **Ambiguous approval or conflicting evidence:** remain \`LOCKED\`.

## 9. Activation prerequisites

Before implementation or provider configuration is proposed:
1. IRC identity and public account mapping are verified through a non-secret channel.
2. IRC independently controls account recovery; separate username alone is insufficient.
3. A separate witness ownership/admin domain is selected and its actual plan-level permission controls are verified.
4. Runtime, witness, and key-custody trust domains and named operators are documented.
5. Emergency delegation, offboarding, compromise response, and periodic access recertification are approved.
6. Recovery tabletop scenarios are executed and results independently reviewed.
7. Exact backup/restore, witness freshness, generation commitment, and nonce accounting semantics are specified and tested.

## 10. Current status and non-authorizations

- Protocol: **DRAFT — DOCUMENTATION ONLY**.
- IRC nomination and acceptance: **REPORTED CONFIRMED BY FOUNDER**.
- Separate GitHub account: **REPORTED BY FOUNDER; USERNAME AND OWNERSHIP NOT VERIFIED**.
- Independent recovery channel and provider permission separation: **PENDING**.
- Tabletop exercise: **PLAN REGISTERED; NOT EXECUTED**.
- WP3 implementation: **NOT AUTHORIZED**.
- Cloudflare connection/project/resource, GitHub witness repository/ruleset, key creation, account invitations, permissions, code, tests, migration, runtime wiring, restore, merge, release, and deployment: **NOT AUTHORIZED / HOLD**.

## 11. Related records

- \`RINOVYX-STAGE4-MEMORY-PERSISTENCE-ARCHITECTURE\`
- \`RINOVYX-STAGE4-RECOVERY-TABLETOP-EXERCISE-PLAN\`
- \`RINOVYX-STAGE4-ACCESS-CONTROL-SEPARATION-OF-DUTIES\`
- \`RINOVYX-STAGE4-INDEPENDENT-RECOVERY-CUSTODIAN-NOMINATION\`
- \`RINOVYX-STAGE4-ZERO-COST-HOSTING-RECOVERY-DECISION\`
