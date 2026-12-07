# RINOVYX — Stage 4 Access-Control & Separation-of-Duties Matrix

- **Document ID:** `RINOVYX-DESIGN-STAGE4-SOD-001`
- **Version:** 1.0
- **Date:** 2026-12-07
- **Status:** DESIGN PROPOSAL — FOUNDER GOVERNANCE REQUIREMENT APPROVED; PERSONNEL/APPOINTMENTS PENDING
- **Related architecture:** `RINOVYX-ARCH-STAGE4-001`
- **Related plan:** `RINOVYX-PLAN-STAGE4-001`
- **Implementation authorization:** NOT GRANTED
- **Provider/resource configuration:** NOT AUTHORIZED

## 1. Purpose and boundary

Define least-privilege roles and separation of duties for Memory persistence recovery, external recovery-generation witnessing, key custody, and runtime operation.

This is a documentation-only control design. It does not appoint people, create accounts, grant permissions, configure GitHub rulesets, connect Cloudflare or another provider, create keys/resources, or authorize code/runtime changes.

The Founder has approved the requirement for an independent recovery custodian in principle. That approval is not an appointment. The named custodian, identity, exact access scope, and recovery delegation remain pending.

## 2. Security objectives

1. Routine runtime/deployment access must not confer authority to approve or conceal a restore, rollback, clone, or recovery-generation change.
2. GitHub witness administration/bypass must be controlled independently of routine Cloudflare runtime/deployment access.
3. No single person or account may unilaterally authorize and execute a sensitive recovery operation.
4. Encryption-key custody, external generation authority, and aggregate nonce/key-use accounting are distinct capabilities; possession of one does not imply the others.
5. The service starts LOCKED and remains non-writable whenever generation, key, usage-budget, identity, or integrity state is unavailable or ambiguous.
6. All privileged actions must be attributable, reviewed, and recorded without logging secrets or sensitive record payloads.

## 3. Roles

| Role | Responsibility | Default trust boundary |
|---|---|---|
| Founder / System Owner | Approves policy, appointments, exceptional recovery, and material risk acceptance | Governance authority; not a substitute for independent execution controls |
| Independent Recovery Custodian (IRC) | Independently validates recovery evidence and authorizes generation transitions/recovery events | Must be independent of routine runtime/deployment access |
| Runtime Operator / Service Identity | Runs the service and performs routine deployment/health operations within approved scope | No witness administration, recovery-generation approval, or key export |
| GitHub Witness Maintainer (GWM) | Maintains witness repository protections and validates authorized witness updates | Must be separate from runtime operator; bypass authority tightly restricted |
| Key Custodian (KC) | Controls host-managed key provisioning, recovery copy, rotation/revocation approvals | Must not be the sole recovery approver or sole witness administrator |
| Audit Observer (AO) | Read-only review of approvals, witness events, access changes, and recovery evidence | No write, bypass, key, or runtime privileges |

Role names are functional placeholders, not named people or existing account identities.

## 4. Access-control matrix

Legend: **A** = may approve; **E** = may execute; **R** = read/review; **—** = no authority. Any execution remains subject to a separate implementation/operations authorization and the relevant provider's actual capabilities.

| Sensitive action | Founder | IRC | Runtime Operator / Service | GWM | KC | AO |
|---|---:|---:|---:|---:|---:|---:|
| Approve policy or appoint a custodian | A/E | R | — | — | — | R |
| Routine service start/stop and health checks | — | — | E | — | — | R |
| Routine application deployment (once separately authorized) | A | R | E | — | — | R |
| Read current recovery-generation status | R | R | R (read-only) | R | R | R |
| Propose a restore/clone/rollback event | A | E | R | R | R | R |
| Approve recovery-generation advance | A | A (independent co-approval) | — | R | R | R |
| Execute approved generation transition | — | A/E, subject to separate executor control | — | E for witness write only | — | R |
| Administer witness branch protections/rulesets | A for policy | R | — | E | — | R |
| Bypass witness protections | A + independent co-approval required | A + independent co-approval required | — | — alone | — | R |
| Provision or rotate encryption key | A | A for recovery context | — | — | E | R |
| Revoke key / declare key compromised | A | A | — | — | E | R |
| Change aggregate nonce/key-use limits | A | A | — | R | R | R |
| Restore encrypted backup | A | A | E only after dual approval and generation gate | R | E for key availability only | R |
| Change service identity or privileged access | A | A/R | — | E only for witness-specific permissions | E only for key-specific permissions | R |
| Review access/recovery evidence | R | R | R | R | R | E/R |

The matrix intentionally avoids granting the runtime service identity authority to advance recovery generation, alter witness protections, or export/manage key material.

## 5. Mandatory two-person controls

The following operations require two distinct human approvals, recorded before execution:

- Restore, clone, rollback, or replacement of the Memory database.
- Any recovery-generation advance or re-authorization after restore.
- Witness protection bypass, emergency ruleset change, or replacement of the witness authority.
- Key rotation, revocation, recovery-copy use, or declaration that prior key-use accounting is incomplete.
- Re-enabling writes after a LOCKED state caused by uncertain generation, key, nonce budget, or integrity evidence.

Minimum approval pair: Founder plus Independent Recovery Custodian. Where the Founder is also the proposed executor, the execution must be performed by a separately authorized operator; the Founder must not self-approve and self-execute the same exceptional operation.

The executor must not be the sole approver. A GitHub Witness Maintainer may execute only the narrowly scoped witness write after approvals are independently verified; that maintainer cannot approve their own bypass or change.

## 6. Required separation and conflict rules

1. IRC must not hold routine Cloudflare runtime/deployment credentials or the service's routine production identity.
2. Runtime Operator/Service Identity must not hold GitHub witness branch-protection bypass or administrative authority.
3. GWM must not be the sole controller of Cloudflare runtime and the GitHub witness. If the same individual can administer both control planes, the witness is not independent and must be treated as ineffective.
4. KC must not be the only person who can authorize and execute key recovery/rotation. Key custody must be separate from the database and backup destination.
5. Founder approval does not remove the need for an independent custodian or two-person execution controls.
6. AO receives read-only evidence and must not be granted write, bypass, runtime, or key privileges.
7. Shared credentials, personal access tokens, and informal credential hand-offs are prohibited. Use individually attributable identities and scoped service identities.
8. Any role combination must be explicitly risk-assessed. IRC and Runtime Operator may not be the same person. GWM and Runtime Operator may not be the same person. KC and IRC may not be the sole combined authority for a recovery event.

## 7. Recovery workflow (design only)

1. Runtime detects restore/clone/rollback, missing control-plane state, key mismatch, nonce-budget uncertainty, or integrity failure and enters LOCKED state.
2. Runtime emits a redacted incident/evidence package: database identity, observed generation, backup provenance, key IDs (never key material), usage-accounting status, and integrity results.
3. IRC independently validates the event and proposed recovery path.
4. Founder and IRC approve the recovery event and the target generation; approvals must be attributable and bound to the exact recovery evidence.
5. GWM performs only the approved witness update, subject to separately protected witness permissions.
6. KC makes the required key available or provisions a fresh key/key ID where previous usage history cannot be proven complete.
7. A separately authorized operator performs restore/reconciliation. Runtime remains LOCKED until generation, key availability, aggregate invocation/block budget, database identity, and integrity checks all pass.
8. AO reviews the evidence and closure record. Any ambiguity returns the system to LOCKED/HOLD.

A secret manager by itself is not a recovery-generation authority or aggregate nonce allocator. A GitHub witness by itself is not a key manager or transactional nonce counter.

## 8. Minimum viable staffing and unresolved appointments

The design requires at least:
- one Founder/System Owner;
- one separately named Independent Recovery Custodian;
- one Runtime Operator or tightly scoped service identity;
- one GitHub Witness Maintainer distinct from the Runtime Operator;
- one Key Custodian with controlled, auditable access;
- one read-only Audit Observer (may be an assigned review function if independence is documented).

Where staffing constraints require role combinations, the non-combinable restrictions in Section 6 remain mandatory. For high-impact recovery, two-person approval is mandatory regardless of staffing convenience.

Pending decisions:
- identity and contact/reachability of the IRC;
- whether GWM and KC are distinct individuals or formally separated functions with independently controlled credentials;
- named Runtime Operator and service identity;
- named Audit Observer and evidence-retention location;
- emergency unavailability/delegation procedure;
- actual provider capabilities and enforceable permission boundaries.

No person is appointed by this document.

## 9. Evidence and review requirements

Before any provider configuration or implementation proposal is considered, collect:
- role-to-identity mapping and conflict-of-interest declaration;
- exact permission inventory for each provider/account;
- proof that runtime identity cannot modify witness protections or key custody;
- proof that witness administration is independent of runtime administration;
- approval and execution logs for a simulated recovery tabletop exercise;
- tested LOCKED behavior when witness, key, or accounting services are unavailable;
- revocation/offboarding procedure and periodic access recertification.

Do not claim separation based only on different usernames, email addresses, or application roles when the same person controls the underlying accounts.

## 10. Decision status and non-authorizations

- Independent recovery custodian requirement: **APPROVED IN PRINCIPLE** by Founder.
- Appointment and identity: **PENDING**.
- Access matrix: **PROPOSED**; requires technical review against actual provider permission models.
- GitHub witness: **CONDITIONAL DESIGN CANDIDATE; NOT ACTIVE**.
- Cloudflare: **NOT CONNECTED; NO PROJECT/RESOURCE CREATED**.
- Rulesets/branch protections: **NOT CONFIGURED**.
- Keys, accounts, credentials, and provider resources: **NOT CREATED OR CHANGED**.
- WP3 implementation: **NOT AUTHORIZED**.
- Tests, migration, runtime wiring, merge, release, and deployment: **NOT AUTHORIZED / HOLD**.

## 11. Next bounded action

Perform a documentation-only feasibility check of the role matrix against the selected host and GitHub permission models after the Founder identifies the independent custodian and intended hosting topology. Until those inputs exist, do not configure access or claim that the proposed separation is operationally enforced.
