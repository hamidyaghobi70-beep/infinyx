# INFINYX Founder Decision Register

- Document ID: INFINYX-FOUNDER-DECISION-REGISTER-001
- Version: R0.1.0
- Date: 2026-12-01
- Status: RECONSTRUCTED DRAFT — FOUNDER REVIEW PENDING
- Provenance: Reconstructed from explicit decisions recorded in the conversation summary; not represented as a verbatim recovery of the earlier draft.

## A. Sales admission and purchase cycles
1. One unsettled sale item equals one sold product unit.
2. The unsettled-unit counter is global across all stores and merchants on the platform.
3. Three stores sharing one identifier do not receive independent five-unit thresholds.
4. At five unsettled units, block new sale admission platform-wide; preserve existing orders and continue settlement/reconciliation.
5. If the counter is unreliable, fail closed for new admissions.
6. Identifier changes must not reset or bypass the global counter; preserve traceability and separate store liabilities.
7. The customer's 24-hour cycle clock starts when the fifth product unit is recorded; it is a clock rule, not sale eligibility or payment authorization.
8. Consecutive customer cycles are grouped in sets of five; incomplete remainder units remain tracked.
9. An incomplete cycle enters eligibility review 72 hours after the customer's last recorded purchase in that incomplete cycle; no automatic approval/payment.
10. If a unit is cancelled/returned before the 24-hour period expires and the eligible count falls below five, the cycle reverts to incomplete and remaining valid units are reassessed.

## B. Returns, debt, and store liability
11. A post-settlement return/refund creates a linked compensating entry; original financial records remain immutable.
12. A resulting store debt is tracked in a separate store account, linked to the sale and adjustment; no automatic deduction from another store's funds.
13. A debt at one store does not automatically restrict the other stores sharing an identifier.
14. A disputed debt does not justify permanent restriction while review is pending; any temporary restriction must be proportionate, evidenced, scoped, and reviewable.
15. Lift restrictions only after authoritative payment/settlement evidence, checks of other obligations, and an auditable lift event.
16. Store closure does not erase debt; keep the financial case open until resolved or transferred through a documented process.
17. Closure reporting covers open orders, approved unsettled sales, receivables, debts, returns/refunds, unpaid commissions, disputes, and linked adjustments.
18. Ownership transfer requires identity/eligibility verification, timestamped transfer, obligation review, separated pre/post-transfer history, and valid legal basis for any liability transfer.

## C. Identity, corrections, access, and audit
19. Every purchase has a globally unique immutable purchase ID; every financial operation has its own unique operation/idempotency ID.
20. Same idempotency ID plus identical canonical payload returns the prior result; same ID with different payload is rejected and audit-recorded.
21. Refunds/corrections use new linked compensating operations; never rewrite original entries.
22. Sensitive corrections require documented reason/evidence and approval by an eligible human independent of the requester.
23. Apply least-privilege RBAC with store/merchant scope; auditors are read-only; administrators do not independently approve payments.
24. AI agents may analyze/recommend only and cannot approve financial outcomes or execute payments.
25. MFA is mandatory for all sensitive financial and privileged accounts; use individually assigned accounts, time-limited sessions, prompt revocation, monitoring, and periodic access review.
26. Maintain append-only audit events with unique event ID, UTC timestamp, actor, action, scope/reference, outcome, reason/evidence references, and links to prior events.

## D. Fraud, provider outcomes, and reconciliation
27. Automated anomaly detection and alerts are allowed; final fraud determination and restrictions require authorized human review.
28. Risk levels: Low = log/monitor; Medium = alert/review; High = urgent human review and possible narrowly scoped temporary hold. High risk is not proof of fraud.
29. Preserve evidence, assign a case, record actor/reason/time, support review/appeal, and keep restrictions proportionate.
30. UNKNOWN_OUTCOME remains unknown after timeout/network/partial provider response until authoritative evidence arrives; no blind retry.
31. Reconcile platform ledger, store sales, provider reports, settlements, and refunds; every discrepancy has its own case ID, owner, evidence, status, and history.

## E. Reporting, resilience, and release governance
32. Provide store-, merchant-, and platform-level financial reporting with source traceability and role-scoped access.
33. Commission rates, progressive tiers, invitation rewards, and settlement rules are versioned and require authorized human approval; finalized historical calculations are not silently rewritten.
34. Separate Development, Staging, and Production with isolated credentials and controlled promotion.
35. Release requires version/change record, tests, security and architecture review, independent review, explicit Founder approval, evidence retention, and rollback plan.
36. Incident response includes detection, classification, proportionate containment, notification, root-cause analysis, controlled recovery, and lessons learned.
37. Business continuity requires critical-service priorities, named human decision owner, suspension criteria, controlled restoration, and stakeholder communication.
38. Encrypted independent backups, separated from production, periodic real restore tests, integrity verification, and audit of backup/restore are required.
39. Architecture targets: RPO <= 5 minutes; RTO <= 1 hour. These are targets, not proven capabilities or operational SLAs.
40. Keys/secrets are separated from ordinary app data, least-privilege, audited, rotated, and revocable; AI agents have no independent financial execution access.
41. Disaster-recovery exercises cover database loss, backup failure, provider outage, credential/key exposure, and broad infrastructure disruption; record actual recovery/data-loss, evidence, corrective actions, and retest.

## F. Open decisions requiring explicit resolution
- Global counter decrement event(s) and treatment of settlement, return, cancellation, and dispute.
- Relationship between customer cycle completion and settlement finality.
- Concurrent customer cycles and purchases exceeding five units.
- UTC/timezone, timestamp source, weekends, holidays, provider outage, and clock exceptions.
- Late returns after settlement and post-settlement collection mechanism.
- Definition and evidence for approved sale and maturity/refund window.
- Progressive commission: marginal versus retroactive; effective dating and historical recalculation rules.
- 24-hour settlement SLA start, pauses, exceptions, and provider UNKNOWN_OUTCOME handling.
- Invitation credit expiry, partial redemption, stacking, and qualifying-purchase exclusions.
- Referral incentive qualification, duration, stacking, maximum reduction, and revocation.
- Backup retention, encryption/key custody, access approvals, and legally required retention periods.

## G. Authority boundary
These decisions are documentation-level architecture direction only. They do not authorize production operations, money movement, agent activation, provider credential use, merge, release, or deployment.

## H. Status
RECONSTRUCTED DRAFT — requires Founder review, source verification, and independent consistency review.