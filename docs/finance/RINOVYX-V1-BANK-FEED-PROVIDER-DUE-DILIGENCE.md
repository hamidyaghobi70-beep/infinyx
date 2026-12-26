# RINOVYX V1 — Bank Feed and Refund Provider Due Diligence

**Revision:** 0.2.0  
**Status:** NO PROVIDER APPROVED — REAL-MONEY CHECKOUT BLOCKED  
**Updated:** 2026-12-20

## 1. Current V1 money flow

RINOVYX V1 no longer uses the earlier model in which the seller independently remitted commission after receiving the buyer's full payment.

- Buyer pays a 7% order deposit to the designated RINOVYX account.
- The seller receives the remaining merchandise amount directly from the buyer.
- In a successful transaction, the deposit is retained as settlement of the seller's 7% commission.
- If the transaction is unsuccessful, the full deposit is refunded to the buyer.
- The deposit is a refundable customer-fund liability until explicit buyer satisfaction or the server-enforced two-hour response deadline expires without a response/timely objection. The same 7% is then recognized as RINOVYX's seller commission. A timely objection holds settlement; silence is not proof of receipt and does not waive statutory remedies.
- The account is expected to be in the founder's legal name and reserved exclusively for RINOVYX operations. It is not to be represented as a corporate account unless a legal entity and account structure are actually established.

## 2. Current implementation

- `src/core/rinovyx-deposit-transfer.ts` contains a pure exact-match helper for a buyer declaration against an independently obtained bank observation.
- The helper checks destination account identity, exact positive amount, normalized transfer reference, stable bank transaction ID and prior transaction consumption.
- The helper does not authenticate a bank/provider, establish account ownership, persist bank events, confirm a deposit or move money.
- The deposit ledger and order-intent paths exist, but real payment remains fail-closed. No live bank account, statement feed, webhook, credential, certificate or refund connection is active.
- No bank transaction has been queried or verified during this work.

## 3. Bank Melli / BAM due diligence

A public search of Bank Melli developer material previously did not locate an official public specification for continuous statement or transaction-feed access. This does not prove that no private/contractual API exists. Bank Melli must confirm directly:

1. Whether an official read-only statement API or authorized provider feed exists for the exact account product.
2. Whether the service supports a natural-person account holder using the account exclusively for a platform operation.
3. Whether a digital signature certificate, branch authorization, contract or separate merchant registration is required.
4. Whether incoming deposits and outgoing refunds are both visible with immutable transaction IDs, exact IRR amounts, trace/reference data, timestamps, reversal/correction status and pagination.
5. Whether the bank provides a sandbox or test statement and documented webhook signature/replay protection.
6. Whether BAM itself provides an official export or API that may lawfully be automated. Do not infer API access from successful BAM login.
7. Whether automated collection and refund transfers for this business purpose are permitted on the account.

Do not scrape private BAM application endpoints, reverse-engineer mobile APIs, reuse application session tokens, automate a consumer login, or store online-banking passwords.

## 4. Candidate provider: BPay (بانکی‌پی) — unverified

Previously inspected public documentation:

- API documentation: https://bpey.ir/docs
- Banking services: https://bpey.ir/services/web-services

The public material described a transaction-report endpoint, API-key authentication, onboarding/verification, Sandbox access and separate Production credentials. It did not establish Bank Melli coverage for the founder's specific account, natural-person eligibility, complete incoming/outgoing transaction coverage, refund support, pricing, regulatory authorization or production service terms.

The provider also indicated permit requirements for businesses. RINOVYX's eligibility as an unincorporated/natural-person platform operator has not been confirmed.

**Decision:** BPay remains only a due-diligence candidate. Do not register, pay, submit bank credentials, connect a live account or rely on provider claims until Bank Melli coverage, legal eligibility, regulatory status, security controls, pricing and refund support are confirmed in writing.

## 5. Mandatory bank/provider capabilities

A provider may be considered only if it can supply:

- Authenticated, read-only incoming transaction data for the exact RINOVYX destination account.
- Stable unique transaction IDs and provider event IDs.
- Exact IRR amount, destination account identity, transfer reference/trace, settlement timestamp and reversal status.
- Complete pagination and documented latency, correction and outage behavior.
- Webhook signatures or equivalent authenticated polling, replay protection, idempotency and audit history.
- No requirement to disclose the account holder's online-banking password or reusable session token.
- A documented Sandbox with deterministic fixtures for duplicate, delayed, reversed, partial and mismatched transactions.
- An authorized outgoing refund capability or a separately approved bank transfer workflow with independently verifiable completion.
- Written confirmation of legal eligibility, account coverage, data processing, incident notification, fees and termination terms.

## 6. Reconciliation and refund acceptance rules

- Match only the exact RINOVYX account, exact 7% order deposit, IRR currency, exact order reference and unique bank transaction identity.
- Amount/date-only matching is prohibited.
- A bank transaction may fund one order only. Replayed provider events must be idempotent.
- Reversed, duplicated, partial, delayed, stale, mismatched or unauthenticated observations remain unverified and create an exception.
- A buyer receipt image or self-reported transfer reference never verifies payment.
- An unsuccessful order creates a full refund obligation. The obligation closes only after the trusted source confirms the outgoing refund.
- A post-success refund requires a separate commission-reversal workflow; it must not be improvised by editing the original ledger.
- No automatic seller suspension is authorized.

## 7. Required approvals before onboarding or live connection

1. Written Bank Melli confirmation of permitted account use and official feed/refund access.
2. Legal and accounting review of founder-owned account use, customer-fund holding, tax treatment and consumer refund obligations.
3. Provider due diligence and a written contract, if a third-party provider is selected.
4. Founder approval of the provider, any onboarding fee, any paid service, bank connection and production credentials.
5. Security review, Sandbox integration, PostgreSQL idempotency/RLS tests and staging reconciliation/refund acceptance.

**Current decision: NO-GO.** No provider is approved and no real-money checkout or refund execution is active.


## Founder-approved no-response settlement and post-sale remedies — 2026-12-20

The 7% deposit is not platform revenue while it remains refundable. Explicit buyer satisfaction, or no buyer response by the server-enforced two-hour deadline after a valid seller delivery notice, releases that liability and recognizes the same 7% as RINOVYX commission. A timely objection holds settlement. The seller's 93% is paid directly by the buyer and remains outside RINOVYX custody. Later valid complaints, returns and warranty claims remain legally actionable; seller-side remedies for the 93% remain the seller's responsibility, while any legally required platform 7% reversal must use the linked immutable accounting path. No-response is not proof of physical receipt or waiver of statutory rights.
