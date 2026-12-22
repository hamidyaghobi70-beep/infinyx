# RINOVYX V1 — Buyer Deposit Collection and Return-Refund Contract

**Revision:** 0.4.0  
**Status:** CURRENT V1 POLICY / ENGINEERING ALIGNMENT REQUIRED — LIVE PAYMENTS DISABLED  
**Decision date:** 2026-12-23

> **Current authority:** The buyer pays a 7% deposit to RINOVYX. Once the payment is manually approved and recorded, it is immediately recognized as RINOVYX revenue; it is not held until delivery and is not applied to seller commission. If the goods are actually returned and the seller confirms receipt of the returned goods, RINOVYX refunds the deposit to the buyer. Buyer and seller agree directly on all sale, delivery and return terms.

## 1. Simple money flow

1. The server calculates a 7% deposit from the eligible merchandise subtotal, using the immutable order snapshot.
2. The buyer transfers the deposit manually to the designated RINOVYX account.
3. An authorized reviewer checks the receiving account evidence and records an auditable approval. A buyer declaration or receipt image alone is not proof.
4. On recorded approval, the deposit is immediately available to RINOVYX and recognized as platform revenue. No delivery notice, buyer confirmation, two-hour deadline or seller commission settlement is required.
5. The buyer pays the remaining 93% directly to the seller, outside RINOVYX.
6. If the goods are actually returned and the seller confirms receipt, RINOVYX records the refund decision and manually returns the 7% deposit to the buyer.

## 2. Seller-buyer agreement

- Buyer and seller directly agree on the product, price, delivery method and timing, inspection and any return conditions.
- RINOVYX does not set a universal delivery deadline, inspection window or return period.
- RINOVYX does not inspect product quality or mediate ordinary buyer-seller disagreements.
- The seller is responsible for the commitments made directly to the buyer.
- The only V1 return-related trigger for RINOVYX's deposit refund is the seller's confirmation that the returned goods have actually been received.

## 3. Ledger and safety requirements

- Keep immutable order and payment snapshots and append-only events for payment declaration, manual payment approval, revenue recognition, seller confirmation of returned goods, refund decision and refund completion.
- Enforce idempotency for payment approval and refund execution; retries must not create duplicate revenue or duplicate refunds.
- Store only necessary payment references and masked account identifiers. Never store banking passwords, OTPs, private keys or unnecessary full card data.
- Keep payment, revenue recognition and refund records tenant-scoped and auditable.
- Do not implement the superseded seller-delivery notice, two-hour buyer response, dispute hold, platform quality review or commission-settlement state machine as current V1 behavior.

## 4. V1 payment boundary

- Manual transfers only. No payment gateway, PSP checkout, bank API, bank feed, open banking, automated bank verification, automated payout or automated refund transfer.
- The public checkout must remain disabled until the receiving account and collection method are confirmed as permitted, the manual approval and refund paths are tested, and the required legal/accounting and staging reviews are complete.
- The 7% deposit is platform revenue under the founder-approved product model; accounting statements and tax treatment must still be validated before live-money activation.

## 5. Implementation status and release gate

- Migration 149 publishes the immutable V7 seller deposit terms and 7% policy version for the eight V1 categories.
- Migration 150 implements immediate revenue recognition on the V7 `deposit_verified` event, blocks the old commission-settlement path for V7 snapshots, adds seller-scoped `seller_return_confirmed` evidence, and posts the full refund as a contra-revenue reversal followed by the manual refund-completion journal.
- Seller API: `POST /api/store/orders/:orderId/return-received`. Platform finance API: `POST /api/platform/finance/deposit-refunds/:orderId/record`; it requires the platform finance permission and fresh MFA. The operator must make the manual refund transfer first; the API records it and does not move money.
- The V7 reducer and migration/API boundary tests have been added. The PostgreSQL accounting integration suite also exercises balanced V7 journal operations for deposit receipt, immediate revenue recognition, contra-revenue refund and refund completion. Exact-head typecheck, unit/API tests, PostgreSQL migration-upgrade/RLS tests, trigger execution order and balanced journal verification remain mandatory before the implementation is accepted.
- Historical migrations and ledger entries are immutable. Legacy policy snapshots retain their historical accounting path; do not rewrite history to make old commission or two-hour settlement events appear to follow this contract.
- Live payment, live refund transfer, production migration, merge, release and deployment remain separately gated and are not authorized by this document.
