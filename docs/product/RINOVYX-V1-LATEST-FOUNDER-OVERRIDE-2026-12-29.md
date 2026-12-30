# RINOVYX V1 — Latest founder override and implementation reconciliation

**Decision authority:** Latest founder-approved direction, as reconfirmed in the founder's subsequent project decisions through 2026-12-29.
**Status:** Product decision is controlling. Runtime, schema, contracts and tests are not yet fully reconciled. This document does not authorize merge, production migration, deployment, collection of real money or live activation.

This override supersedes older V1 wording and implementation assumptions wherever they conflict. Historical migrations, audit records and earlier decisions remain immutable; they must be retired or superseded through reviewed forward-only changes.

## 1. Buyer-facing money model

- The buyer pays one **7% RINOVYX commission** when registering/pursuing the purchase through the purchase action.
- The buyer-facing Persian term is **«کارمزد رینوویکس»**. Do not call it «بیعانه» in current UI, buyer/seller copy, help text or current contracts.
- The rate is exactly 7% of the product price for every current and future category. No category-specific rates.
- V1 has no online payment gateway, PSP, bank API/feed, open-banking integration or automatic bank verification. Collection is manual using the RINOVYX-designated receiving details and authorized human review.
- Do not introduce buyer-wallet credit, wallet redemption, split-tender, stored-value or automated checkout as V1 payment methods. Any wallet/credit or automated payment work is deferred and must remain disabled unless separately approved by the founder.
- A buyer declaration or uploaded receipt is not proof of receipt. Only an authorized, auditable manual confirmation of actual receipt may unlock the paid-order path.
- The 7% is RINOVYX's commission revenue after confirmed receipt. It is not seller proceeds and must not be held pending a delivery-confirmation timer.
- The seller receives the remaining 93% directly from the buyer under their agreement. RINOVYX does not receive, hold, route, account for or pay out this 93%, and does not charge the seller a second 7%.

## 2. Returns and refunds

- If a return is valid under the applicable buyer/seller agreement and law, RINOVYX refunds the relevant 7% from RINOVYX's own commission share.
- The seller must not be required to reimburse RINOVYX out of pocket for that platform-share refund.
- The seller-direct 93% is outside RINOVYX custody and is not included in the platform's refund transfer.
- Refund eligibility and execution require a human-reviewed, auditable process. Do not infer a refund merely from a buyer declaration or automatically move money.
- Existing legacy full-deposit-only refund controls are not proof that the current commission refund policy is fully implemented. Reconcile eligibility, evidence, amount, journal reversal, idempotency and operator authorization before enabling any real refund.

## 3. Delivery and operational responsibility

- Delivery time, method, place and cost are agreed directly between buyer and seller.
- RINOVYX does not set a fixed delivery deadline, extension workflow, seller-delay penalty or automatic delivery-failure score.
- Retire the old two-hour buyer acceptance/no-objection workflow as a V1 commercial rule. Do not make commission recognition or release of order functionality depend on a two-hour timer.
- Statutory consumer rights, lawful withdrawal, warranty and return rights remain unaffected.
- RINOVYX's role is to connect buyer and seller, record the platform commission, disclose the necessary order-scoped contact information after confirmed commission payment, and process any valid refund of its own share under the governed manual process.

## 4. Contact and privacy boundary

- Before confirmed commission receipt, show only the seller's general city/location; do not disclose private phone numbers or exact addresses.
- After the commission receipt is manually confirmed and the order is accepted into the paid path, reveal only the necessary contact details for that specific order: seller contact to buyer and buyer contact/delivery address to seller.
- Preserve authentication, order ownership, tenant isolation, encryption, consent and audit requirements. Do not weaken privacy controls to accommodate the new terminology or payment model.

## 5. V1 scope

- Persian-first marketplace for small and home businesses.
- Only RINA marketing assistant is in V1. Buyer and seller assistants remain V2.
- Keep the 10-real-store RM10 pilot as the initial acceptance target.
- Keep product catalogue limit at 50 by default, with a reviewed path up to 100 for eligible sellers.

## 6. Required engineering reconciliation — release blockers

The following legacy implementation is known to exist and must not be represented as already reconciled:

1. Legacy order snapshots, ledger events and API fields retain names such as `deposit_minor_units`, `deposit_verified` and `deposit_payment_not_verified`. These may be retained temporarily as internal compatibility identifiers only if their semantics are explicitly documented as manual commission receipt; they must not leak the obsolete deposit concept into current UI or legal terms.
2. The old delivery-confirmation policy and two-hour workflow still exist in source and historical migrations. Add a forward-only retirement migration and update API/worker/UI paths and tests; do not edit or delete historical migrations.
3. The fee-checkout/wallet-credit path exists in migrations 172–186. It is not part of the current V1 manual-only model and must remain disabled/unavailable in all V1 runtime surfaces until separately approved.
4. Existing refund design describes full-deposit refunds and post-settlement reversal. It must be reconciled to a valid return of RINOVYX's 7% commission share, with seller 93% explicitly excluded.
5. Current order/finance UI and buyer/seller terms must consistently use «کارمزد رینوویکس» and explain manual review, 7% commission, direct seller 93%, and the platform's limited refund responsibility.
6. All changes must be forward-only, idempotent, tenant-safe, auditable and covered by PostgreSQL RLS/integration, API, browser RTL and migration-rehearsal tests.

## 7. Release and safety rule

Until these reconciliation items pass exact-head CI, PostgreSQL migration rehearsal, RLS integration, API and browser E2E, independent security review, private-staging acceptance and legal/accounting review, keep public checkout, live collection, live refund, production migrations, merge and deployment disabled. No real-money action is authorized by this document.

**Historical-source note:** Earlier founder-approved documents and migrations used «بیعانه», `deposit_verified` and a two-hour operational window. They are retained for audit history only where they conflict with this later override. The latest override controls current V1 product requirements.
