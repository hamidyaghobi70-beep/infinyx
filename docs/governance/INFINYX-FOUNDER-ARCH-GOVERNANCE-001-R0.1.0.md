# INFINYX Founder Architecture Governance

- Document ID: INFINYX-FOUNDER-ARCH-GOVERNANCE-001
- Version: R0.1.0
- Date: 2026-12-01
- Status: RECONSTRUCTED DRAFT — PENDING FOUNDER REVIEW
- Classification: Internal — Architecture, Finance & Governance
- Reference baseline: INFINYX-COMMISSION-ARCH-003 R0.5
- Provenance: Reconstructed from the recorded 23-section document outline and founder decisions. This is not claimed as verbatim recovery of the earlier draft.

## 1. Purpose and authority
Consolidate founder-recorded architecture, financial-control, security, resilience, and release-governance decisions. This document governs documentation direction only until explicitly accepted and translated into reviewed implementation specifications.

## 2. Governance principles
Evidence before claims; explicit domain ownership; immutable financial history; least privilege; segregation of duties; human approval for sensitive financial decisions; no silent changes; no autonomous agent financial authority.

## 3. Sales admission and customer purchase cycles
One unsettled item is one sold product unit. The platform admission counter is global across all stores and merchants. At five unsettled units, block new sale admissions platform-wide while preserving existing orders and continuing settlement/reconciliation. Fail closed if the counter is unreliable.
Customer cycles are separate: the 24-hour clock starts at the timestamp the fifth unit is recorded. Incomplete cycles enter eligibility review 72 hours after the customer's last purchase in that incomplete cycle. Neither clock authorizes automatic approval or payment. A qualifying pre-expiry return may revert a cycle to incomplete.

## 4. Returns, debts, and store liability
Post-settlement returns/refunds create linked compensating entries. Original entries remain immutable. Store debt is separately tracked and attributed to the responsible store. No automatic cross-store netting or liability transfer. Disputes receive review; any temporary restriction must be evidenced, proportionate, scoped, and appealable. Closure does not extinguish debt.

## 5. Identity and idempotency
Every purchase receives a globally unique immutable ID; every financial operation receives a unique operation/idempotency ID. Same ID and same canonical payload returns the prior result. Same ID and different payload is rejected and audit-recorded. Corrections use new linked operations.

## 6. Financial corrections and segregation of duties
Sensitive corrections require reason, evidence, and authorization by an eligible human independent of the requester. No store, employee, administrator, or AI agent may unilaterally alter finalized financial history or approve its own request.

## 7. Access control and identity security
Use least-privilege RBAC scoped to store/merchant. Stores see only their own financial information; finance staff access only data needed for duties; auditors are read-only; system administrators handle technical administration but do not independently approve payments. MFA is mandatory for sensitive finance and privileged accounts. Use individual accounts, time-limited sessions, prompt revocation, suspicious-login monitoring, and periodic access review.

## 8. Immutable audit events
Maintain append-only, tamper-evident audit records for purchases, commission calculations, debt changes, returns/refunds, approvals, privileged logins, and access changes. Each event includes unique event ID, UTC timestamp, actor, action, store/transaction references, outcome, reason/evidence references, and links to prior events. Retention and deletion follow applicable law and approved records policy.

## 9. Fraud and suspicious transactions
Automated anomaly detection may alert and prioritize. It cannot make final fraud determinations or impose permanent restrictions. Low risk: log/monitor. Medium: alert and human review. High: urgent human review and possible narrowly scoped temporary hold; high risk is not proof. Finance performs initial review; an independent risk-control approver authorizes restrictions; the requester cannot approve their own request. Preserve evidence and provide review/appeal.

## 10. UNKNOWN_OUTCOME
Timeout, network failure, or partial provider response does not establish success or failure. Preserve UNKNOWN_OUTCOME until authoritative evidence arrives. Do not blindly retry. Preserve idempotency identity and audit continuity.

## 11. Reconciliation
Periodically reconcile the INFINYX ledger, store sales records, provider reports, settlements, and refunds. Every discrepancy receives a unique case ID, evidence, owner, status, and history. Never rewrite originals; correct through linked compensating entries.

## 12. Financial reporting and commission governance
Provide store-, merchant-, and platform-level reports for sales, commissions, debts, receivables, settlements, refunds, and discrepancies. Restrict access by role and scope; record report generation/access. Commission rates, progressive tiers, invitation rewards, and settlement rules are versioned, effective-dated, human-approved, and historically immutable.

## 13. Environment separation
Maintain separate Development, Staging, and Production environments with isolated credentials and access. Do not copy production data or credentials into lower environments without explicit authorization and safeguards. Promote changes through controlled, traceable stages.

## 14. Release governance
Every release requires a version/change record, tests, security and architecture review, independent review, explicit final Founder approval, retained evidence, and a controlled rollback plan. Passing CI alone never authorizes release.

## 15. Incident response
Detect and record; classify severity; contain proportionately; notify authorized parties; investigate root cause; recover under control; issue final report and lessons learned. Preserve evidence and audit history. Production/financial actions require the applicable approvals.

## 16. Business continuity
Prioritize critical services, assign a named human decision owner and escalation path, define temporary suspension criteria, restore services in a controlled manner, and communicate with affected stores/merchants. Align plans with RPO/RTO targets.

## 17. Backup and disaster recovery
Use encrypted independent backups separated from production, verify integrity, perform periodic real restore tests, and audit backup/restore actions. RPO <= 5 minutes and RTO <= 1 hour are targets only, not verified capability claims.
DR exercises cover database outage/loss, backup failure/loss, payment-provider outage, key/credential exposure, and broad infrastructure disruption. Record measured recovery time, data-loss window, failures, evidence, corrective owners, and retest status.

## 18. Open decisions register
- OPEN-01: Define global unsettled-counter decrement events.
- OPEN-02: Define how customer-cycle completion relates to settlement finality.
- OPEN-03: Define return/cancellation effects on the global counter and customer cycle.
- OPEN-04: Define concurrent cycles and purchases exceeding five units.
- OPEN-05: Define authoritative UTC timestamp and clock policy.
- OPEN-06: Define approved-sale evidence and maturity/refund window.
- OPEN-07: Define progressive commission as marginal or retroactive.
- OPEN-08: Define 24-hour SLA start, pauses, exceptions, and provider outage treatment.
- OPEN-09: Define invitation-credit expiry, partial redemption, and stacking.
- OPEN-10: Define referral incentive qualification, duration, stacking, cap, and revocation.
- OPEN-11: Define post-settlement debt collection and dispute workflow.
- OPEN-12: Define ownership-transfer legal basis and obligation handling.
- OPEN-13: Define privileged emergency access and independent review.
- OPEN-14: Define audit/evidence retention periods and lawful deletion process.
- OPEN-15: Define backup retention, key custody, and DR test cadence.
- OPEN-16: Define incident severity, response SLAs, and named operational owners.

## 19. Compatibility with Commission Architecture R0.5
R0.5 remains a preserved historical technical baseline. Later founder decisions must be recorded as a separately versioned governance overlay. Any differences—especially the global five-unit admission threshold and progressive commission semantics—must be reconciled in a reviewed successor document, not silently edited into R0.5.

## 20. Authorization boundaries
No production financial activity, payment execution, credit issuance/redemption, provider credential connection, agent activation, code/database/production configuration change, merge, release, or deployment is authorized by this document.

## 21. Independent review and final acceptance
Require independent architecture/security/financial-control review, source-file and SHA verification, resolution or explicit acceptance of open decisions, and final explicit Founder approval before implementation.

## 22. Acceptance criteria
- All financial flows have a single accountable domain owner.
- All operations have immutable IDs, idempotency, and audit evidence.
- Corrections are compensating entries, not rewrites.
- Store/merchant liability is isolated; no implicit cross-store netting.
- Human approval and segregation of duties are enforced.
- UNKNOWN_OUTCOME and reconciliation are evidence-driven.
- Environments, release, backup, restore, incident, and DR controls are testable.
- Open decisions are resolved or formally accepted with owner and rationale.

## 23. Current status
RECONSTRUCTED DRAFT — pending Founder review, independent audit, source verification, and explicit final acceptance. No implementation or production authorization.