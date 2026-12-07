# RINOVYX Stage 4 — Independent Recovery Custodian Nomination

- Document ID: `RINOVYX-GOV-STAGE4-IRC-NOM-001`
- Date: 2026-12-07
- Status: FOUNDER-NOMINATED / NOMINEE ACCEPTED / IDENTITY AND ACCESS VERIFICATION PENDING
- Scope: Governance nomination only.

## 1. Founder nomination

The Founder nominated **the Founder's brother** as the intended Independent Recovery Custodian (IRC) for RINOVYX Stage 4. The Founder subsequently confirmed that the nominee has accepted the responsibility. This acceptance is recorded on 2026-12-07.

This records the relationship-based nomination exactly as provided. No personal name, email address, GitHub username, account identifier, or other identifying detail has been inferred or invented.

## 2. Role purpose

The IRC is intended to provide independent human custody and approval for recovery-sensitive operations, including:
- independently controlled recovery-witness administration;
- review/approval of restore, clone, rollback, and recovery-generation changes;
- approval of exceptional witness bypass or recovery-control changes;
- participation in two-person approval before writes are re-enabled after uncertain recovery state;
- maintaining recovery evidence and confirming that the runtime operator cannot silently alter witness protections.

The IRC must not be the routine runtime operator and must not share all privileged accounts, credentials, recovery channels, or key-custody authority with the runtime operator.

## 3. Appointment status and conditions

The Founder nomination and nominee acceptance are recorded. The Founder also reports that the nominee has a separate GitHub account under his own control. These are Founder-reported facts; account-to-person mapping, independent ownership and recovery-channel control have not yet been technically verified. **Operational appointment is not yet complete.** The exact account identifier, independent recovery channel, permission scope, and demonstrable separation from runtime/key administration remain pending.

Before the role is considered active, all of the following must be confirmed:
1. The nominated person has been informed and explicitly accepts the responsibility.
2. Their identity and a separate GitHub account/ownership arrangement are recorded through an approved secure process; credentials must never be placed in this repository.
3. Their administrative and recovery access is demonstrably independent of the runtime operator's accounts and recovery channels.
4. Their exact permissions, bypass limits, emergency delegation, and two-person approval duties are documented.
5. The host, witness, and key-custody trust domains are mapped without granting one person unilateral control over all of them.

A family relationship or separate username alone does not establish technical independence. The nominated person must genuinely control the relevant separate account and recovery channel.

## 4. Prohibited assumptions and actions

This nomination does not imply the brother's consent, create an account, grant permissions, create a GitHub organization/repository, configure rulesets, connect Cloudflare, provision secrets or keys, or change any infrastructure.

No personal information is to be requested or stored in this public repository beyond the minimum role identifier necessary. Account identifiers and operational contact details should be maintained through a secure, access-controlled process after acceptance.

## 5. Authorization boundary

This is a governance nomination only. It is not an active appointment, provider approval, or implementation authorization. WP3 remains NOT AUTHORIZED. Provider connection/configuration, account/resource creation, ruleset changes, key operations, code, tests, migration, runtime wiring, restore, merge, release, and deployment remain HOLD.

## 6. Next gate

Obtain the nominee's public GitHub username through a non-secret channel, then perform a documentation-only account and permission mapping. Verify independent recovery-channel control without collecting credentials.
