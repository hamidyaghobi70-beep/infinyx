# RINOVYX V1 — Platform Revenue Accounting and Refund Reversal Design

**Revision:** 2.0.0  
**Status:** CURRENT IMPLEMENTATION DESIGN — IMMEDIATE PLATFORM REVENUE RECOGNITION  
**Controlling policy:** `rinovyx-flat-7-percent-universal-categories-v4`  
**Decision date:** 2026-12-23  
**Tracking:** PR #365, integrated branch `integration/rinovyx-v1-staged-finance-20261222`

## 1. Authoritative financial boundary

RINOVYX provides sales infrastructure. It does not operate the seller's commercial business and does not determine prices, discounts, stock, packaging, shipping method, shipping costs, delivery arrangements or other seller-buyer terms.

- The buyer pays exactly **7% of the eligible merchandise basis** to RINOVYX as the platform deposit/commission.
- The full 7% becomes RINOVYX platform revenue immediately after actual receipt is confirmed by authorized manual review and immutable `deposit_verified` is committed.
- A buyer declaration, transfer reference or uploaded receipt is not proof of actual receipt. The receiving-side evidence must be reviewed and verified before `deposit_verified`.
- The seller receives the remaining **93% directly from the buyer**. RINOVYX never receives, holds, transfers, accounts for or refunds this seller-direct amount.
- The seller pays no second 7% commission for the same order.
- Delivery timing, method, place and cost are agreed directly between seller and buyer; RINOVYX imposes no fixed fulfilment deadline, extension workflow or automatic seller-delay penalty. The separate two-hour buyer response/objection window starts only after a valid seller delivery notice and governs operational order/case handling only. Neither workflow defers, releases, recognizes or reverses the 7% revenue.
- Any valid refund from RINOVYX's 7% is a separately authorized and auditable revenue reversal linked to the original journal. The seller-direct 93% is never included.
- Partial platform-share refunds remain blocked until a separately approved, versioned policy exists. Applicable buyer rights remain unaffected by the operational two-hour window.

## 2. Recognition and journal sequence

The ledger and accounting trigger path records receipt and recognition in the same transaction:

1. An authorized reviewer confirms actual receipt and commits the immutable `deposit_verified` ledger event for the exact snapshotted 7%.
2. The receipt journal records **Dr bank/payment clearing asset / Cr buyer deposit clearing liability**.
3. The immediate-recognition trigger inserts the immutable `platform_share_recognized` event and posts **Dr buyer deposit clearing liability / Cr RINOVYX platform commission revenue**.
4. The revenue journal uses dedicated account code `4110`; it does not reuse the historical seller-billed commission revenue account `4100`.
5. Both journal batches must balance per currency, use integer minor units, preserve immutable source references and remain idempotent on retry.

A valid platform-share refund after recognition uses the linked immutable revenue-reversal path and the original journal batch reference. Refund request, transfer initiation, independently verified transfer and completed refund are separate states. The original journal is never edited or deleted.

## 3. Seller-direct remainder

The 93% remainder is not a RINOVYX asset, liability, revenue, expense, payable or payout. It is a direct buyer-to-seller payment. RINOVYX must not create seller wallets, seller receivables, seller commission payment statements or settlement workflows for this amount.

## 4. Operational order lifecycle

- After verified receipt, the seller may accept or reject the order through the supported order workflow.
- The seller and buyer agree delivery timing, method, place and cost directly. The platform does not impose a fulfilment deadline or extension process. A valid seller delivery notice starts the separate two-hour buyer confirmation/objection window.
- A valid seller delivery notice starts the separate two-hour buyer confirmation/objection window.
- Buyer confirmation, objection, timeout, late objection and case review update operational order/case status only.
- A timely objection does not defer the already-recognized 7% revenue. Any valid platform-share refund requires its own authorized reversal.
- Seller fulfilment, buyer remedies and the direct 93% remain governed by applicable law and the seller-buyer agreement.

## 5. Ledger and security invariants

- Deposit, recognition, delivery, objection, refund and reversal evidence is append-only and tenant-scoped.
- A receipt declaration cannot itself create `deposit_verified`.
- The immediate recognition trigger requires the verified deposit event and exact immutable order snapshot.
- Journal batches are immutable and balanced per currency; every retry is idempotent.
- Application roles cannot write protected journals directly or bypass RLS.
- The historical two-hour settlement worker is retained only for compatibility. Migration 156 replaces it with a tenant-context-scoped, order-locking lookup that can report whether the immediate journal already exists; it cannot create a ledger event or journal from delivery/timeout state. Direct execution is revoked from PUBLIC and `infinyx_app`.
- Migration 156 uses the dedicated platform revenue account `4110`. Historical account codes and financial journal rows are not rewritten.
- Migration 157 publishes policy V4 and all eight supported categories at exactly 700 basis points. V3 acceptance records remain immutable history; the active policy API and seller publication gate require V4.

## 6. Versioned seller acceptance boundary

Commission-policy acceptance and seller deposit-contract acceptance are separate records.

The current authenticated policy API serves V4 terms and stores the V4 policy digest acceptance. The public order-intent SQL separately requires a current immutable row in `rinovyx_store_deposit_terms_acceptances`, including the exact published deposit-contract snapshot/digest, accepted V4 rate-policy digest, verified phone hash, real OTP event, identity-verification reference and timestamps.

There is intentionally no writer that fabricates these proofs. Order-intent creation must remain fail-closed until the final legal contract is approved and genuine identity/phone verification plus an audited acceptance writer are implemented. The SMS provider is deferred by founder decision; this is a real pre-pilot activation gate, not permission to bypass verification.

## 7. Current implementation map

- Migration 108: immutable deposit contract versions, seller acceptance evidence schema, order deposit snapshots and ledger foundation.
- Migration 121: double-entry journal, chart of accounts, deposit receipt/refund accounting and accounting outbox.
- Migrations 122 and 124–127: historical refund and delivery-time settlement logic. These remain in the migration history but are not the current revenue-recognition rule.
- Migration 156: immediate platform revenue recognition on `deposit_verified`, immutable platform-share event, balanced revenue journal, compatibility-only delivery worker and dedicated platform revenue account.
- Migration 157: current seller policy V4 and eight uniform 700-bps category rows.
- Migration 158: revokes application execution of legacy seller-paid commission review, settlement and payment-submission database functions; current buyer-deposit verification and platform-share refund functions remain separate.
- `src/core/rinovyx-deposit-ledger.ts`: deterministic immediate-recognition ledger reducer.
- `src/core/rinovyx-commission-terms.ts`: V9 current policy terms/digest; older versions are retained only as immutable historical evidence.
- `src/api/rinovyx-commission-router.ts`: serves and records V4 policy acceptance.
- `src/api/rinovyx-store-router.ts`: requires V4 policy acceptance before storefront publication.
- `public/index.html` and `public/rinovyx-seller-navigation.js`: current 7%/93% explanation and V4 policy version in seller-facing UI.

## 8. Release gates

This design does not authorize live payments, production migrations, merge or deployment. Keep checkout and money movement disabled until all of the following are complete and independently evidenced:

1. Final legal approval and publication of the seller deposit contract.
2. Genuine seller identity verification and phone ownership verification; live SMS provider setup remains deferred and must not be bypassed.
3. A secure, audited seller deposit-contract acceptance writer that validates the exact contract digest, V4 policy acceptance, real OTP event and identity-verification evidence.
4. Actual receiving-side bank/PSP verification for `deposit_verified`; buyer declarations and receipt images alone remain insufficient.
5. End-to-end buyer case, valid platform-share revenue reversal, transfer execution and independent refund reconciliation.
6. Exact-head PostgreSQL/RLS, accounting, API and RTL/WebKit browser tests green.
7. Independent security review and accounting/legal acceptance.

Historical migration files and financial journals are preserved as upgrade/audit history. Their superseded deferred-recognition behavior must not be reintroduced into current code, API, UI, policy or tests.
