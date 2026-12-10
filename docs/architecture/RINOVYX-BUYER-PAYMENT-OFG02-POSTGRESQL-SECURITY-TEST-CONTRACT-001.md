# RINOVYX Buyer Payment / OFG-02 PostgreSQL Security Test Contract

**Status:** TEST DESIGN ONLY — NOT EXECUTED — NOT IMPLEMENTED — NOT APPROVED FOR MERGE  
**Date:** 2026-12-10  
**Branch:** `docs/rinovyx-ofg02-evidence-integrity-audit`

## 1. Purpose and inspected source

This contract defines the PostgreSQL security and lifecycle tests required before buyer payment evidence can authorize an OFG-02 receipt or commission assessment.

Inspected source snapshots:
- Buyer checkout/payment evidence: `feat/rinovyx-buyer-checkout-payments`, commit `4b42cd613c59662be856e33e2552d3b369a2d567`, migration `046_rinovyx_buyer_checkout_payment_evidence.cjs`.
- Buyer receipt upload and finance review: `feat/rinovyx-product-image-upload`, commit `5e43574f687e6316b242ee1476aa6a8e8df19432`, migrations `049_rinovyx_buyer_receipt_upload.cjs` and `050_rinovyx_buyer_receipt_finance_review.cjs`.
- OFG-02: `feature/rinovyx-ofg-02-calculation-engine`, commit `69a69fc1159db6124017a46d76ac8e0943589101`, migrations `041_rinovyx_order_payment_receipts.cjs`, `047_rinovyx_order_financial_snapshots.cjs`, `048_rinovyx_order_financial_evidence.cjs`, and `049_rinovyx_order_financial_consumer_provenance.cjs`.

These are separate branch snapshots, not an approved canonical migration lineage. Tests must not be run by concatenating their migration directories in arbitrary order.

## 2. Confirmed blockers from source inspection

### B1 — Receipt review currently means file review, not bank reconciliation

In migration 050, `platform_review_buyer_payment_receipt(..., 'verify', ...)`:
- checks the platform finance permission and prevents a tenant member from reviewing its own receipt;
- moves the uploaded receipt's `review_state` to `verified`;
- moves checkout `payment_status` to `verified`;
- writes a `finance_verified` review event.

The function does not consume an authenticated bank-side transaction, verify a bank transaction identifier, compare the credit beneficiary to the immutable checkout payment-instruction version, or bind the decision to the OFG snapshot amount/currency. Consequently, its `verified` state cannot safely be interpreted as proof that funds were received.

### B2 — OFG-02 evidence validator checks consistency, not source authenticity

Migration 048 grants `SELECT, INSERT` on the five OFG evidence tables to `infinyx_app`. Its snapshot trigger validates row counts, arithmetic, currency consistency and calculation metadata. Those checks do not prove that a discount, charge component, evidence reference, or zero-value assertion came from an independent authoritative source. A caller able to insert all evidence rows can potentially construct internally consistent but fabricated evidence.

### B3 — OFG payment receipt is independently insertable by the application role

Migration 041 grants `SELECT, INSERT` on `rinovyx_order_payment_receipts` to `infinyx_app`. The insert trigger checks order state and amount/currency against the order total, but does not require a trusted bank-match decision. This is not an acceptable authorization boundary for a financial receipt.

### B4 — Buyer checkout state and OFG receipt are not yet one verified atomic chain

The reviewed buyer receipt flow and OFG receipt flow have separate records and transitions. A safe implementation must establish one atomic, provenance-bound transition from independent bank evidence to one OFG receipt; the current inspected functions do not establish that bridge.

## 3. Test environment and isolation requirements

1. Build a disposable PostgreSQL database from one explicitly selected, reviewed migration lineage only.
2. Record the exact base commit, migration file list, order, PostgreSQL version, extensions, roles, grants, RLS policies and test fixture hashes.
3. Do not use production, demo, or any persistent Neon database. Do not execute migrations as part of this documentation task.
4. Run tests under the actual application, finance, buyer executor, and verifier roles; superuser-only tests are insufficient.
5. Enable RLS and FORCE RLS exactly as in the candidate lineage. Test with missing, empty, wrong-tenant and valid `app.tenant_id` settings.
6. Use two independent database sessions for race and replay tests. Capture SQLSTATE and verify the final database state after every rejected or failed transaction.
7. Do not call a test successful unless it was executed and its output, database build identity and commit are retained as CI artifacts.

## 4. Required negative authorization tests

| ID | Attempt | Required result |
|---|---|---|
| AUTH-01 | `infinyx_app` directly inserts an OFG payment receipt | Denied |
| AUTH-02 | `infinyx_app` directly inserts accepted/matched bank evidence or match decisions | Denied |
| AUTH-03 | `infinyx_app` directly inserts or alters trusted OFG evidence rows | Denied unless a separately approved trusted writer capability is used |
| AUTH-04 | Buyer or seller tenant role invokes finance verification | Denied |
| AUTH-05 | Seller/tenant member reviews its own checkout receipt | Rejected as actor conflict |
| AUTH-06 | Inactive finance staff, revoked role, missing permission or inactive account approves a match | Denied |
| AUTH-07 | Same actor submits and independently verifies a transaction where separation is required | Denied |
| AUTH-08 | Cross-tenant receipt, checkout, order, snapshot or bank-evidence reference | Denied with no information leakage |
| AUTH-09 | Public/PUBLIC role invokes privileged verifier or writer function | Denied |
| AUTH-10 | SECURITY DEFINER function is invoked with forged actor identity or unsafe search path | Denied; function owner and fixed search_path are asserted |

## 5. Required evidence and amount tests

| ID | Fixture / attempt | Required result |
|---|---|---|
| EVD-01 | Clean upload only | No bank match, OFG receipt or commission assessment |
| EVD-02 | Receipt marked file-verified by finance but no bank evidence | No OFG receipt or commission assessment |
| EVD-03 | Buyer-provided image metadata or SHA presented as bank transaction identity | Rejected |
| EVD-04 | Bank transaction from unapproved or unauthenticated source | Unmatched |
| EVD-05 | Credit to beneficiary different from checkout's immutable payment-instruction ID/version | Rejected |
| EVD-06 | Payment instruction changed after checkout; attempt matches the newer version | Rejected; checkout's captured version remains authoritative |
| EVD-07 | Amount, currency or minor-unit exponent differs from the exact COMPLETE snapshot | Rejected |
| EVD-08 | Any amount/currency/exponent is unknown or null | Remains unresolved; never coerced to zero or guessed |
| EVD-09 | Pending, unposted, reversed, returned, disputed or chargeback transaction | Cannot become matched |
| EVD-10 | Bank transaction already consumed by another order | Rejected |
| EVD-11 | Duplicate provider event with same provider/account/transaction identity | Idempotent; no second evidence event or receipt |
| EVD-12 | Different bank transaction attempts a second accepted payment for the same order | Rejected unless a separately approved multi-transfer policy exists |
| EVD-13 | Partial payment, overpayment or underpayment | Remains exception/unmatched until an explicit Founder policy exists |
| EVD-14 | Seller-to-RINOVYX commission settlement record offered as buyer-to-seller payment evidence | Rejected |
| EVD-15 | Buyer-to-seller bank evidence offered as seller commission settlement | Rejected |

## 6. Required snapshot and lifecycle tests

- A non-legacy OFG-02 receipt requires a `COMPLETE` snapshot and exact `financial_snapshot_id` plus `calculation_version` provenance.
- A legacy subtotal-only snapshot cannot be promoted into a fully evidenced OFG-02 snapshot by adding a receipt or inferred zero-valued components.
- Every snapshot allocation must correspond to the frozen order-item set and exact item amounts/currency.
- Mutating order items after snapshot creation must fail, including INSERT, UPDATE and DELETE while the order remains draft.
- Snapshot creation and item mutation must serialize on the same parent-order lock. Concurrent races must result in either a complete snapshot of the pre-mutation set or a rejected mutation, never a stale snapshot.
- Order confirmation must reject absent, incomplete, mismatched or stale snapshots.
- A bank match must bind to the exact tenant, order, checkout, receipt, snapshot and calculation version.
- A bank transaction may be consumed once only. The unique consumption constraint and transaction locking must prevent two concurrent orders from consuming it.
- A committed retry with the same idempotency key returns the same result. Reusing the key with a different request digest is rejected.
- A later bank reversal is represented by an append-only compensating event. Original bank evidence, receipt, match and snapshot are retained; derived eligibility is suspended/reversed according to approved policy.

## 7. Atomicity and failure-injection tests

For the eventual trusted writer transaction, inject a failure after each of these operations:
1. evidence authentication;
2. order/checkout/receipt/snapshot lock and provenance validation;
3. unique bank-transaction consumption;
4. accepted match event append;
5. OFG receipt insert;
6. derived order payment state update;
7. audit event append.

For every injected failure, assert that all writes in the transaction roll back. No orphaned consumed transaction, accepted match, OFG receipt, commission assessment or partially advanced checkout status may remain.

Also test:
- two sessions matching one bank transaction to two different orders concurrently;
- two sessions attempting to match two different transactions to one order concurrently;
- verifier revocation or permission change between queue read and decision;
- retry after transaction commit and retry after transaction rollback;
- deadlock/serialization retry behavior with a documented global lock order.

## 8. Acceptance criteria before implementation can be considered merge-ready

All of the following are mandatory:
- A canonical migration lineage is selected and reviewed; conflicting migration prefixes are not arbitrarily renumbered or stitched.
- File review and bank reconciliation are represented by distinct states and permissions.
- An approved authoritative bank evidence source or explicitly approved independent manual verification procedure is defined.
- The trusted writer/verifier boundary is implemented with least privilege; application role cannot directly forge accepted evidence, matches, OFG receipts or assessments.
- OFG evidence authenticity is independently attested; arithmetic validation alone is not treated as authenticity.
- Item mutation and snapshot creation share a lock-and-freeze invariant.
- All tests in sections 4–7 pass on the disposable PostgreSQL lineage, with CI artifacts and reproducible fixture identity.
- Receipt, match, snapshot, assessment and seller settlement provenance are traceable and distinct.
- No unresolved high-severity security or integrity findings remain.

## 9. Decisions still reserved for Founder approval

This contract intentionally does not decide:
- whether partial/multiple transfers per order are supported;
- underpayment and overpayment handling;
- whether cash or cash-on-delivery is supported;
- which bank feed/provider is authoritative;
- whether independent manual bank-statement review is acceptable when a bank API is unavailable;
- finality semantics for each supported bank's posted, pending and reversed transactions.

Until approved, these cases fail closed and cannot produce an OFG payment receipt or commission assessment.

## 10. Non-authorization

This is a test design document only. No tests were executed, no migration or application code was changed, no database was accessed, no payment or bank provider was connected, no financial operation was performed, and no PR was merged or deployed.
