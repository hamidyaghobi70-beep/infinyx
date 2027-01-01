> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL READINESS SNAPSHOT — POLICY BASELINE SUPERSEDED FOR CURRENT V1 (2026-12-20).** This report records an earlier source audit, including campaign-attributed commission, subscription and 24-hour enforcement assumptions. Its technical observations may remain useful as historical evidence, but its commercial-policy conclusions must not override the current founder-approved flat 7% refundable-deposit model, 2-hour delivery objection window and commission-only V1 launch. See the current-model contract and canonical decision register before implementing any item.

# RINOVYX Financial Readiness Report
**ID:** RINOVYX-FIN-READINESS-001 | **Revision:** R0.1.0 | **Status:** DRAFT — EVIDENCE-BASED — RELEASE HOLD
**Scope:** Subscription, AI usage/cost, commission, payment, ledger integrity, tenant isolation and operational recovery.
**Evidence boundary:** Read-only source and migration review recorded in FIN-001 through FIN-010 and their repository-evidence addenda. This report is not a production certification, legal/accounting opinion, or authorization to implement or activate financial operations.

## 1. Executive decision

**Overall financial readiness: NOT READY FOR CUSTOMER BILLING OR FINANCIAL ACTIVATION.**

The repository contains meaningful foundations, especially in commission assessment and settlement workflows, subscription domain logic, tenant context and payment-reconciliation contracts. However, the three revenue domains are not operationally complete as one auditable system. Subscription billing is not wired end-to-end; AI quota metering and provider-cost reconciliation are not evidenced; commission scope and rate provisioning remain constrained; the 24-hour suspension outbox is dormant; and cross-domain financial reconciliation is incomplete.

This is a readiness finding, not a claim that all code is absent. Domain logic and test sources exist in several areas, but source presence is not equivalent to a deployed, integrated or production-verified financial capability.

## 2. Domain readiness matrix

| Domain / capability | Evidence-based status | Blocking issue |
|---|---|---|
| Subscription plan catalog | Present, draft-only | Four plans have no effective price/entitlement versions |
| Subscription lifecycle and entitlement logic | Domain/application foundations and tests present | Not connected to customer-facing authenticated API and operational persistence |
| Subscription PostgreSQL persistence | Adapter/contracts present | Required subscription migrations/tables and production wiring not established |
| Invoice issuance and collection | Not operationally established | Processor consumes a pre-issued invoice snapshot; no complete invoice/checkout/provider path |
| Payment verification | Manual platform finance review foundation | No generic live gateway/webhook integration demonstrated |
| Renewal, dunning, expiry, cancellation | Not operationally established | No active scheduler/worker and recovery evidence |
| Refunds | Workflow/domain foundation present | Persistence/provider handoff and end-to-end recovery not established |
| AI execution | Agent/model runtime abstractions present | Execution does not prove financial metering |
| AI quota reservation and usage ledger | Not found in reviewed source evidence | No atomic reservation, durable usage ledger, or authenticated metering API |
| AI provider-cost reconciliation | Not found in reviewed source evidence | No provider billing ingestion, price registry, cost repository or reconciliation worker |
| Commission receipt and assessment | Runtime foundation present | Only qualifying fulfilled, campaign-attributed orders are accepted |
| Commission basis | Existing implementation uses total order minor units | Tax/shipping/discount/refund treatment not independently normalized |
| Commission rate governance | Fails closed without effective rule | No Founder-approved rate and no rate-provisioning route identified |
| Commission statements/disputes/adjustments | Runtime foundations present | Full financial acceptance still requires integration and recovery tests |
| Commission payment review | Manual platform review foundation | Not a general payment gateway or automated payout integration |
| 24-hour suspension | Due event is written to outbox | Outbox is dormant; no active worker/scheduler established |
| Financial ledgers | Commission-specific ledger confirmed | Separate operational subscription and AI usage/cost ledgers not established |
| Tenant security | Membership and tenant transaction/RLS context foundations present | Schema readiness guard does not prove grants, RLS correctness, backups or production integrity |
| Audit/reconciliation across domains | Target architecture documented | No end-to-end three-domain reconstruction and reconciliation evidence |

## 3. Critical commercial and accounting decisions

### 3.1 Subscription and commission are separate revenue streams
Subscription fees are paid in advance for plan access. Commission is a separate store-specific obligation triggered only by an eligible sale under an effective agreement. Neither payment should silently settle or offset the other.

### 3.2 Commission eligibility must match the commercial promise
Current commission assessment is campaign-attribution dependent. If the commercial promise is to charge commission on all qualifying store sales, the present campaign-only rule is a release blocker. The eligible order population must be explicitly decided and reflected in the merchant agreement, order attribution model and assessment tests.

### 3.3 Define a defensible commission base
The current assessment uses total order minor units because the reviewed order schema does not separately expose all tax/shipping components. Before commercial activation, define treatment of discounts, shipping, tax, partial fulfillment, cancellations, partial refunds, full refunds and chargebacks. Do not describe the current amount as normalized net sales.

### 3.4 Currency and price snapshots
Toman is the customer-facing display denomination; canonical persistence must use ISO currency semantics (IRR) and exact 10:1 toman-to-rial conversion with integer minor-unit arithmetic. Persist immutable snapshots of displayed denomination, canonical amount, plan, discount, tax treatment and policy version. Do not use IRT as though it were a standard ISO 4217 code.

### 3.5 Pricing and unit economics remain unvalidated
Founder-approved monthly design anchors: Basic 299,000 toman; Professional 699,000 toman; Pro 1,490,000 toman; Business from 3,900,000 toman, contract-based. Proposed discounts: quarterly 5%, semiannual 10%, annual 15%; monthly 0%.

These are design baselines, not published prices or verified profitable price points. The AI direct-cost ≤8%, total variable-cost ≤25% and contribution-margin ≥75% figures remain planning thresholds. Final quotas require actual provider/model benchmarks and infrastructure allocation.

## 4. Required implementation sequence

The following sequence minimizes financial coupling and unsafe activation. It is a recommendation, not permission to perform code, database, provider or operational changes.

**P0 — Freeze commercial invariants and policy**
1. Decide whether commission applies to campaign-attributed sales only or all qualifying sales.
2. Approve commission basis and exclusions, refund/chargeback handling and effective-rate governance.
3. Confirm subscription plan prices, discounts, trial rules, proration, grace, renewal, cancellation and refund policies.
4. Confirm canonical IRR/toman conversion and immutable price/contract snapshots.
5. Define whether commission suspension is manual or automatic and the exact appeal/reactivation path.

**P1 — Complete financial persistence and security foundations**
1. Add reviewed migrations and constraints for subscription, invoice, payment event, refund, AI usage, reservations, provider cost and reconciliation records.
2. Verify tenant RLS, grants, service roles, unique idempotency constraints, immutable evidence and backup/restore procedures.
3. Keep subscription, AI usage/cost and commission ledgers separate; define read-only cross-domain reporting.
4. Add deterministic reconstruction and discrepancy workflows.

**P2 — Complete subscription billing**
1. Publish versioned plan/price/entitlement catalog only after approval.
2. Wire tenant-authenticated APIs and PostgreSQL repositories.
3. Implement invoice snapshots, trusted payment-provider verification, idempotent webhook ingestion and unknown-outcome recovery.
4. Implement renewal, retries/dunning, grace, expiry, cancellation, proration and refunds with durable workers and lease/replay controls.
5. Prove that unpaid or unknown payments never grant paid entitlement.

**P3 — Complete AI metering and cost controls**
1. Reserve tenant quota atomically before billable model execution.
2. Capture provider/model usage and immutable price-version evidence.
3. Commit usage once; release reservations only after a verified non-billable outcome.
4. Quarantine ambiguous provider outcomes; do not blindly retry.
5. Reconcile provider usage/cost to internal request, tenant and plan.
6. Establish plan quotas only after benchmark evidence and concurrent overspend tests.

**P4 — Resolve and complete commission operations**
1. Align campaign attribution and eligible-sales policy with the commercial agreement.
2. Define and version commission rates through an authorized governance path.
3. Complete normalized commission basis and refund/adjustment behavior.
4. Test settlement, disputes, reversals and duplicate event handling.
5. Only after explicit operational approval, activate and monitor the 24-hour outbox worker; automatic suspension must have appeal, recovery and manual override controls.

**P5 — Integrated acceptance and release**
1. Run PostgreSQL integration, concurrency, replay, failure-injection and cross-tenant negative tests.
2. Reconcile all three ledgers independently and test reporting projections.
3. Validate measured unit economics and support/finance operations.
4. Obtain legal/accounting review and independent final technical audit.
5. Obtain separate Founder authorization for provider activation, financial operations, merge, release and deployment.

## 5. Mandatory release-blocking acceptance gates

- No paid entitlement from an unpaid, duplicated or UNKNOWN payment event.
- No duplicate financial effect from replayed webhooks, retries or worker restarts.
- No cross-tenant read/write or cost attribution leakage.
- Every billable AI request has a reservation, usage outcome and cost evidence or a quarantined unknown state.
- Provider cost and internal usage reconcile within approved variance thresholds.
- Commission eligibility and amount match the approved agreement and immutable order/price snapshots.
- Refunds and chargebacks create linked reversals/adjustments; posted history is never edited or deleted.
- Outbox work is durable, idempotent, observable and recoverable; no automatic suspension before explicit approval.
- Ledger reconstruction is deterministic and discrepancies cannot be silently closed.
- CI and integration evidence is tied to the exact reviewed commit.
- Legal/accounting review, operational runbooks, monitoring and support escalation are complete.
- Founder release approval is recorded separately from technical readiness.

## 6. Evidence limitations

This report consolidates reviewed repository evidence captured in FIN-001 through FIN-010. It does not assert that unreviewed branches, external provider dashboards, production infrastructure or later commits contain no additional functionality. Every status must be revalidated against the exact implementation commit before acceptance.

Test source presence is not a passing test. A green browser E2E run is not financial acceptance. No production provider, live payment, worker, customer billing, automatic suspension, merge, release or deployment is authorized by this report.

## 7. Final audit disposition

**Disposition: HOLD — DESIGN AND DOCUMENTATION BASELINE ONLY.**

The next implementation-ready deliverable should be a dependency-ordered technical backlog with migration/API/worker/test acceptance criteria, but only after the P0 commercial invariants are settled. Until then, implementation could encode conflicting commission promises or unmeasured AI economics into production behavior.
