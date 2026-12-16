# RINOVYX OFG-03 — Consumer Compatibility and Founder Authorization Request

- ID: RINOVYX-ORDER-FIN-OFG-03-CONSUMER-AUTH-001
- Revision: R0.2.0
- Date: 2026-12-10
- Status: IMPLEMENTATION AUTHORIZED — NON-PRODUCTION ONLY — NOT RELEASE-READY
- Scope: bounded order-confirmation, receipt and commission consumer compatibility
- Parent: OFG-02 persistence verified on disposable PostgreSQL 16

## 1. Executive finding

OFG-02 persistence is verified, but the application still creates only legacy subtotal-only snapshots during order confirmation. Order reads prefer snapshot payable, while payment receipts and commission assessment still consume legacy order totals. Connecting OFG-02 without coordinated consumer changes would create inconsistent financial representations.

Founder has now approved DEC-OFG-03-01 and separately authorized the bounded OFG-03 implementation package described below. Authorization is limited to non-production code, forward-only migration 049, synthetic tests and disposable PostgreSQL verification. It does not authorize production operations or financial activation.

## 2. Founder decision — DEC-OFG-03-01 — APPROVED

For V0.1:

1. Until authoritative, auditable sources exist, discounts, tax, shipping and other charges must not be assumed or estimated in OFG-02 calculations.
2. UNKNOWN values must never be defaulted to zero.
3. Orders without all required financial evidence must not receive a COMPLETE snapshot.
4. The legacy path is allowed only with its existing limited meaning: item subtotal only, with no additional financial components.
5. This policy approval does not itself authorize implementation; implementation is separately authorized by the Founder’s subsequent “بله” to the bounded OFG-03 package.

Implementation consequence: do not fabricate evaluated-none, NOT_APPLICABLE, zero-tax, zero-shipping, or zero-discount evidence. Where required evidence or policy is absent, keep the order on the strictly validated legacy path only if it genuinely satisfies the legacy contract; otherwise reject confirmation/fail closed. No unsupported OFG-02 COMPLETE snapshot may be emitted.

## 3. Source compatibility facts

### 3.1 Order confirmation and read/list

Source: `src/api/rinovyx-order-router.ts`

- Confirmation currently creates `legacy-subtotal-only-v1` snapshots and does not invoke OFG-02 evidence orchestration.
- GET/list prefers snapshot payable where a snapshot exists and otherwise retains the legacy subtotal fallback.
- Confirmation integration must keep evidence loading, immutable snapshot creation and order status transition atomic within the authenticated tenant transaction.

### 3.2 Payment receipt

Sources: `src/api/rinovyx-order-router.ts`, migration 041.

- The current receipt route and validator use `orders.total_minor_units`.
- For legacy orders, preserve the current comparison.
- For a future OFG-02 snapshot, receipt amount must reconcile to the snapshot customer payable amount, not the legacy order total.
- Preserve database-owned `received_at + 24 hours`, idempotency and dormant outbox behavior.
- Migration 049 must be forward-only and must not edit migrations 026, 041, 047 or 048.

### 3.3 Commission assessment

Sources: `src/api/rinovyx-commission-router.ts` and existing settlement schema.

- Commission must not use customer payable or legacy gross total as its eligible net merchandise base for OFG-02 orders.
- For OFG-02 orders, derive net merchandise from reconciled immutable item/discount allocation evidence and tie the assessment to snapshot/calculation provenance.
- Preserve fulfilled status, auditable campaign attribution, seller receipt and effective approved rate gates.
- Do not provision a rate, accrue/post/collect commission, or rewrite historical assessments.

## 4. Authorized implementation package

Founder approved the following bounded package:

A. **Order confirmation integration**
- Integrate the trusted OFG-02 adapter/orchestrator with concrete evidence loading and persistence.
- Use the same authenticated tenant transaction for order lock, source evidence reads, child evidence inserts, immutable header and order confirmation.
- Preserve the separate legacy subtotal-only path only when its existing validator contract is satisfied.
- Fail closed on UNKNOWN/CONFLICTED/missing required evidence. Do not translate unknown values into zero or invent policy evidence.

B. **Receipt compatibility — migration 049**
- Add forward-only receipt provenance needed to identify the financial snapshot/calculation used by new OFG-02 receipts.
- Keep legacy receipt validation unchanged in meaning.
- Validate OFG-02 receipt amount against snapshot customer payable and currency.
- Update the route to select the correct versioned amount and provenance.
- Preserve database-owned receipt time, 24-hour rule, idempotency and dormant outbox.

C. **Commission compatibility**
- Add immutable snapshot/calculation provenance for new assessments as required by the existing schema contract.
- For OFG-02 orders, calculate eligible net merchandise from reconciled item/discount allocation evidence.
- Preserve all existing fulfillment, attribution, receipt and effective-rate gates.
- Do not change the commission rate, post financial entries, collect funds or rewrite historical assessments.

D. **Verification**
- Typecheck/build and focused unit tests.
- Synthetic end-to-end tests for legacy and OFG-02 paths, unknown/missing evidence fail-closed behavior, payable-versus-net-merchandise separation, receipt validation/idempotency, tenant isolation, campaign/fulfillment/rate gates and rollback/retry.
- Apply migration 049 only to a disposable synthetic PostgreSQL database and run integration tests.
- Record exact commit and CI evidence; no correctness claim before green results.

## 5. Strict exclusions

This authorization does NOT permit:
- Production database access, customer data, production migrations or backfills.
- Changes to existing-table RLS/grants or tenant security policies.
- Payment provider connection, real payment, refunds, financial posting or commission collection.
- Worker/scheduler/outbox activation.
- Commission-rate provisioning or legal/tax/accounting policy invention.
- Merge, release, deployment, production cutover or activation.
- Editing migrations 026, 041, 047 or 048.
- Rewriting existing snapshots, receipts, assessments or ledger entries.

PR #177 must remain Open / Draft / Not Merged unless the Founder separately authorizes a later state change.

## 6. Completion and stop conditions

Implementation is complete only after:
1. The legacy path remains compatible and covered by regression tests.
2. OFG-02 confirmation can only create COMPLETE snapshots from authoritative, complete evidence; unsupported or unknown financial inputs fail closed.
3. Receipt amounts reconcile to the correct versioned payable amount and provenance.
4. Commission net merchandise reconciles to item-level evidence and preserves all independent eligibility gates.
5. Migration 049 and the complete migration chain pass on disposable PostgreSQL.
6. Typecheck, build, focused tests and end-to-end integration tests pass on the exact reported commit.

Stop and report a hold if safe implementation requires an unapproved policy, an existing-table RLS/grant change, a production operation, or weakening any legacy invariant.

## 7. Authorization record

- DEC-OFG-03-01: APPROVED by Founder.
- OFG-03 bounded implementation package: APPROVED by Founder (“بله”) on 2026-12-10.
- Authorization level: non-production implementation, migration 049 on disposable synthetic PostgreSQL, and synthetic verification only.
- Implementation status: authorized; completion and verification not yet established.
