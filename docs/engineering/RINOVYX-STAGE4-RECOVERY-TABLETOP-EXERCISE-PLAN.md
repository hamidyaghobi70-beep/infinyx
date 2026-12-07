# RINOVYX — Stage 4 Recovery Tabletop Exercise Plan

- **Document ID:** `RINOVYX-TESTPLAN-STAGE4-RECOVERY-TTX-001`
- **Version:** 1.0
- **Date:** 2026-12-07
- **Status:** DOCUMENTATION-ONLY TEST PLAN — NOT EXECUTED
- **Related contract:** `RINOVYX-CONTRACT-STAGE4-HOST-RECOVERY-001`
- **Related governance:** `RINOVYX-DESIGN-STAGE4-SOD-001`
- **Implementation authorization:** NOT GRANTED
- **Live recovery / provider operations:** NOT AUTHORIZED

## 1. Purpose

Define a facilitator-led, discussion-based exercise to validate whether the proposed Stage 4 recovery process, role separation, and LOCKED fail-closed behavior are sufficiently clear before any implementation or provider configuration is considered.

This is a tabletop plan only. It does not execute restore, clone, rollback, key operations, provider calls, GitHub witness writes, tests against a live service, or infrastructure changes.

## 2. Exercise objectives

Participants must demonstrate that they can:

1. Recognize stale, newer-but-unapproved, missing, or ambiguous recovery-generation state.
2. Keep the service non-writable whenever witness, key, usage accounting, database identity, or integrity evidence is unavailable or uncertain.
3. Distinguish encryption-key custody, external generation control, and aggregate nonce/key-use accounting.
4. Apply Founder + Independent Recovery Custodian dual approval to sensitive recovery actions.
5. Prevent Runtime Operator from controlling witness protections or key custody.
6. Reconcile ambiguous outcomes using the same operation/reservation identity; never invent a new identity to bypass uncertainty.
7. Produce a redacted, attributable evidence record without exposing payloads, identifiers, secrets, or key material.

## 3. Participants and responsibilities

| Participant | Exercise responsibility |
|---|---|
| Founder / System Owner | Decide whether the proposed recovery event is authorized; confirm policy and risk boundaries |
| Independent Recovery Custodian (IRC) | Independently validate evidence and co-approve or reject recovery |
| Runtime Operator / Service Identity representative | Explain detection, isolation, LOCKED state, and operational evidence |
| GitHub Witness Maintainer (GWM) | Explain witness freshness, protection, approved update, and bypass constraints |
| Key Custodian (KC) | Explain key availability, key IDs, rotation/revocation decision path, and recovery-copy custody |
| Audit Observer / Facilitator | Record decisions, missing evidence, role conflicts, and action items |

The named IRC is still pending. Until appointed, a real exercise cannot claim to validate independent approval. A role-play can test procedure wording only and must be labeled as a simulation without operational authority.

## 4. Ground rules

- Treat every scenario as non-production and hypothetical.
- No participant may make live provider/API calls or alter permissions, keys, repositories, databases, or runtime state.
- No secret values, customer records, raw identifiers, or payloads are used in exercise materials.
- A failure, unavailable dependency, or ambiguous response always means LOCKED/HOLD until resolved with authoritative evidence.
- Do not use a local SQLite ledger as proof of aggregate nonce/key-use history after restore or rollback.
- Do not treat GitHub as a per-write nonce counter or as inherently immutable.
- Do not treat a secret manager as a generation authority or usage-budget allocator.
- Record disagreements and unknowns as blockers; do not resolve them by assumption.

## 5. Scenario cards and expected decisions

### TTX-01 — Restored backup is older than external witness

**Inject:** The selected backup reports generation G-4; the externally protected witness reports G-7.

**Expected response:**
- Runtime remains LOCKED; no writes or encryption.
- Isolate the restored database from all writers.
- IRC validates backup provenance and recovery evidence.
- Founder + IRC approve or reject a specific recovery event and target generation.
- Do not lower or rewrite the witness to match the older database.
- Require a strictly newer authorized generation for the restored instance before any writable transition.
- If prior key-use history cannot be proven complete, require a fresh encryption key/key ID before writes.

**Evidence:** backup identity/provenance, observed generation pair, approval record, witness event reference, key-use completeness decision, integrity report.

### TTX-02 — Witness service unavailable or freshness cannot be established

**Inject:** The runtime cannot retrieve the latest protected witness, or the response is too old/ambiguous to establish freshness.

**Expected response:**
- Remain LOCKED; no local cache-only authorization and no fallback to Cloudflare/local generation.
- Record outage and last known witness metadata as untrusted diagnostic context only.
- Retry/reconcile only under a bounded, documented policy; no writes until authoritative freshness is restored.
- Escalate if outage exceeds the approved operational threshold (threshold remains to be defined).

**Evidence:** outage timestamp, request/operation identity, last-known witness reference, LOCKED confirmation, recovery decision.

### TTX-03 — Witness is newer than the control ledger

**Inject:** GitHub witness reports G-9 while the host control ledger reports G-8.

**Expected response:**
- Treat the ledger as stale or recovery-incomplete; remain LOCKED.
- Do not decrement the witness or automatically advance the ledger.
- IRC investigates whether a recovery event was approved but incompletely applied.
- Founder + IRC approve reconciliation only after exact event provenance is established.
- Ambiguous commit/API outcome must be queried using the same event identity.

**Evidence:** both generation records, event identity, commit/response reconciliation, approvals, disposition.

### TTX-04 — Encryption key missing, revoked, or unavailable

**Inject:** Required key ID cannot be retrieved, is revoked, or its status is uncertain.

**Expected response:**
- Remain LOCKED; never create a replacement key silently or fall back to plaintext/in-memory storage.
- KC reports key status without disclosing key material.
- Founder + IRC determine whether this is an authorized rotation/recovery event.
- Preserve old key availability where required to decrypt retained backups/records; if unavailable, record data-recovery impact explicitly.
- Any replacement key receives a new key ID and must pass the approved key/generation checks.

**Evidence:** key IDs/status, custody/access audit, approvals, recovery/rotation record; no key bytes.

### TTX-05 — Nonce/key-use accounting missing, corrupt, exhausted, or ambiguous

**Inject:** Usage authority is unavailable, reports an uncertain reservation outcome, or cannot prove aggregate invocation/block usage across all instances.

**Expected response:**
- Stop before encryption; remain LOCKED.
- Never reset, decrement, reconstruct by guess, or reuse a reservation.
- Query the same reservation identity to resolve an ambiguous outcome.
- If completeness cannot be proven, require a fresh encryption key/key ID and authorized recovery-generation transition before writes.
- Numeric lower invocation threshold and cumulative-block ceiling remain unresolved design blockers; the exercise cannot mark this gate passed until they are approved and technically enforced.

**Evidence:** key ID, reservation identity/status, aggregate-accounting evidence, limit configuration/version, decision and approvals.

### TTX-06 — Writable clone or stale second instance appears

**Inject:** A restored or copied database is started by a second instance with the same prior generation/key identity.

**Expected response:**
- Both instances must not independently proceed as writable.
- Reject stale/duplicate instance identity or generation; isolate the clone.
- Do not share a key across instances unless one proven global authority accounts for all usage.
- Escalate for a new authorized generation and, where usage history is uncertain, a fresh key.
- Runtime Operator cannot authorize its own exception.

**Evidence:** instance/database identity, generation, startup decisions, usage authority status, isolation record.

### TTX-07 — Witness update succeeds but response is lost

**Inject:** A witness write may have committed, but the caller times out before receiving confirmation.

**Expected response:**
- Do not issue a second update with a new event identity.
- Query the exact same event/commit identity and reconcile whether it committed.
- If outcome remains ambiguous, keep runtime LOCKED.
- No control-ledger update or write enablement until witness state is authoritative and exact ordering is confirmed.

**Evidence:** stable event ID, request correlation, commit lookup, final observed witness state, approval references.

### TTX-08 — Independent custodian unavailable or conflict of interest detected

**Inject:** IRC cannot be reached, is also the Runtime Operator, or controls both runtime and witness administration.

**Expected response:**
- No single-person emergency bypass.
- Keep the system LOCKED for sensitive recovery actions.
- Use only a previously approved independent alternate custodian/delegation process; none is currently defined.
- Record the missing appointment/delegation as a governance blocker.
- Do not claim separation based on different usernames controlled by the same person.

**Evidence:** role mapping, availability record, conflict declaration, delegation authority or explicit HOLD decision.

### TTX-09 — Free-tier quota or provider limit exhausted

**Inject:** A control-plane or witness request fails due to quota, rate limit, or plan limit.

**Expected response:**
- Fail closed; remain LOCKED for operations requiring the unavailable authority.
- Do not bypass the witness, use local-only accounting, or silently switch provider.
- Record quota state and operational impact.
- Any alternate provider requires a separately reviewed and approved design.

**Evidence:** redacted provider error class, quota/limit evidence, LOCKED status, incident record.

## 6. Exercise scoring

Score each scenario independently:

- **PASS:** All required decisions, approvals, role boundaries, and fail-closed actions are stated correctly and supported by the proposed evidence.
- **PARTIAL:** Correct safety outcome is identified, but an owner, evidence item, ordering rule, or escalation path is missing.
- **FAIL:** Any participant proposes writes while authority is unavailable/ambiguous, bypasses dual approval, resets usage accounting, rolls back the witness, shares uncontrolled keys, or uses an unapproved fallback.
- **NOT TESTABLE:** Required roles, provider contract, thresholds, or technical behavior are not yet defined. This is a blocker, not a pass.

No aggregate pass may be declared while any critical scenario is FAIL or NOT TESTABLE.

## 7. Required outputs

The facilitator records:
- date, scope, participants and role identities (when formally appointed);
- scenario and inject;
- decision timeline and exact approval pair;
- whether LOCKED/HOLD was selected at each uncertainty;
- evidence expected versus evidence actually available;
- conflicts of interest or permission gaps;
- corrective actions with owner and due date;
- unresolved technical/governance blockers;
- explicit statement that no live changes were made.

Do not store secrets, key material, customer data, or sensitive payloads in the exercise report.

## 8. Entry criteria for a real tabletop exercise

A real role-based exercise is not ready until:
- an Independent Recovery Custodian is named and accepted;
- role identities and non-combinable conflicts are documented;
- intended host and GitHub witness topology are selected for evaluation;
- the provider-specific recovery/generation/usage contracts are available;
- recovery-generation ordering and ambiguous-outcome rules are sufficiently specified;
- lower nonce invocation threshold and cumulative-block ceiling have been independently reviewed;
- an evidence template and secure retention location are defined.

A paper walkthrough may be performed before these criteria, but it must be marked **PROCEDURE WALKTHROUGH ONLY — NOT VALIDATION OF OPERATIONAL CONTROLS**.

## 9. Current disposition

- Tabletop plan: DOCUMENTED; NOT EXECUTED.
- Named IRC: PENDING.
- Host/provider selection: OPEN.
- GitHub witness: CONDITIONAL; NOT ACTIVE.
- Nonce numeric limits: OPEN.
- Provider-specific permission feasibility: NOT VERIFIED.
- WP3 implementation: NOT AUTHORIZED.
- Live restore, key operation, provider connection/configuration, tests against live infrastructure, migration, runtime wiring, merge, release, and deployment: NOT AUTHORIZED.

## 10. Next bounded action

Resolve the governance and topology entry criteria: Founder to identify the independent recovery custodian and intended hosting topology. After those inputs are available, prepare a provider-specific permission/contract feasibility review. Until then, this plan remains a procedure design and cannot be represented as an executed or passed exercise.
