# RINOVYX V1 — Manual Refund Governance Design

> **LATEST OVERRIDE (2026-12-29):** This document describes the earlier full-deposit refund design and is not the current product authority. The current rule is a valid return/refund of RINOVYX's own 7% commission share, funded from the platform's share; the seller must not reimburse RINOVYX out of pocket and the seller-direct 93% is excluded. Treat legacy full-deposit-only code and terminology as a reconciliation blocker, not as proof that the latest policy is implemented. See `docs/product/RINOVYX-V1-LATEST-FOUNDER-OVERRIDE-2026-12-29.md`.

**Status:** implemented in the PR #365 integration candidate; exact-head CI/private-staging/legal acceptance remain separate gates. This document does not authorize live transfers or activation.  
**Scope:** full refund of the RINOVYX 7% buyer deposit only  
**Policy authority:** `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`  
**Related:** Issue #348; integrated candidate PR #365

## 1. V1 operating boundary

V1 refunds are manually executed by an authorized RINOVYX finance administrator using the approved receiving-account banking channel. V1 must not add a payment gateway, PSP, bank API/feed, webhook, payout provider, automated transfer, or refund worker.

The 93% merchandise balance paid directly by the buyer to the seller is outside RINOVYX custody. RINOVYX refund records must never imply that it received, held, or refunded that 93%.

A refund is a controlled financial operation, not a button that directly moves money. The application records the request, decision, and evidence. A human separately performs the bank transfer. The application records completion only after the administrator has checked recipient-side bank evidence.

## 2. Refund eligibility

For the initial V1 implementation:

- Only a full refund of the immutable 7% deposit is supported.
- A refund requires a trusted `deposit_verified` event and an eligible unsuccessful order or a separately documented, legally valid post-settlement claim.
- Before commission settlement, an eligible unsuccessful order may enter the full-deposit refund path.
- After commission settlement, only a full-deposit reversal is supported by the existing accounting design: migrations 122/124 enforce the full-deposit boundary and migration 121 posts the linked commission-reversal journal atomically. This is the technical path for a legally valid post-settlement remedy; it does not itself decide legal eligibility.
- Partial refunds, partial returns, partial delivery allocation, chargeback allocation, and pro-rata calculations remain blocked until a separately approved, versioned policy defines their accounting and legal treatment.
- The manual refund operator workflow is implemented in PR #365: dedicated role/permission, MFA-gated queue/detail reads, immutable buyer-beneficiary confirmation, private bank-evidence upload/readback, exact amount/currency/beneficiary checks, idempotent completion, immutable ledger/journal reversal and uncertain-outcome reconciliation. Preserve all original journals and record reversals as new immutable entries.

The API and database must independently enforce eligibility. UI hiding is not an authorization control.

## 3. Required state machine

Use distinct append-only records/events. Do not overwrite an earlier state or mutate the original deposit/settlement journal.

Existing financial primitives are reused, not duplicated: the immutable deposit ledger defines `refund_initiated` and `refund_completed`, and the existing accounting path atomically posts the linked full-deposit reversal journal. PR #365 adds the human workflow around those events without creating a parallel ledger.

The implemented workflow records a pending refund initiated by the governed order/case path, captures immutable buyer-beneficiary confirmation, and appends `refund_completed` only after a human operator has independently checked recipient-side bank evidence and submitted the matching private evidence through the MFA-gated endpoint. It reuses the existing ledger and journal events. Any exception/unknown outcome remains held for reconciliation; it must not create a second transfer attempt automatically. See `docs/finance/RINOVYX-V1-MANUAL-REFUND-API-CONTRACT.md`.

A request may be rejected before transfer. A transfer attempt with uncertain outcome must remain held for reconciliation; do not issue a second transfer with a new reference until the first outcome is resolved. A failed/returned transfer is not a completed refund.

## 4. Evidence and matching

The finance reviewer must inspect evidence from the RINOVYX receiving/sending account's own transaction history or other independently trusted recipient-side record. A buyer/seller screenshot or self-reported claim alone is not sufficient evidence of refund completion.

Persist only the minimum necessary evidence metadata:

- private, opaque evidence-object reference (never a public URL);
- SHA-256 digest and validated media/content metadata;
- source/record type and the reviewer’s recorded observation;
- transfer reference, amount in integer minor units, currency and beneficiary match result;
- evidence capture/observation timestamp and reviewer identity.

Do not store bank credentials, session cookies, card security codes, or raw account secrets. Do not log private evidence contents, account secrets, or full sensitive account identifiers. Any evidence download must be a finance-only route requiring fresh MFA and an immutable access audit.

## 5. Authorization and database invariants

- Finance read, request, approve/reject, transfer-record and completion permissions are least-privilege capabilities; do not reuse deposit-verification permissions as implicit refund authority.
- Every privileged decision requires an active staff account, active account security, permission check, and fresh MFA step-up.
- The founder-approved operating model requires an authorized human admin to review and record financial decisions. This design does not assume a dual-control/two-person approval rule unless a separately approved policy or legal requirement establishes it. The same person must not be able to bypass the recorded decision/evidence gates.
- The database derives tenant, order, declaration and amount from immutable records. The client cannot supply or override these values.
- Lock the order and refund aggregate during state transitions. Enforce one active refund operation per deposit and globally unique transfer references where the bank/account scope requires it.
- Enforce exact amount/currency/beneficiary matching; reject over-refunds and duplicate completions.
- Reuse the existing `refund_initiated` / `refund_completed` event contract and migration-121 accounting trigger; prove their constraints and trigger behavior in integration tests before adding any new database object. No direct application-role writes to ledger or journal tables.
- The existing database path already posts the post-settlement commission reversal atomically for a full refund. Do not create a duplicate compensating journal or a parallel reversal workflow. Keep original deposit and settlement journals immutable.
- Tenant isolation, audit, idempotency and retry behavior must be enforced in PostgreSQL as well as the API.

## 6. UI requirements

The restricted platform-finance workspace provides a bounded pending-refund queue, refund detail, buyer-beneficiary confirmation form and manual bank-evidence completion form. It displays the immutable refund amount/reference and masked beneficiary/evidence review state; private object keys and raw bank identifiers are not sent to the browser.

The completion action is available only through the dedicated refund-operator permission and fresh MFA, and the database requires beneficiary confirmation plus validated bank-evidence metadata. The operator must independently inspect recipient-side records before submitting; the application does not initiate the transfer.

Any buyer-facing status must disclose only a safe status and non-sensitive explanation. Internal reviewer notes, bank evidence, private object references, and account data remain finance-only.

## 7. Implemented verification surface and remaining acceptance

Implemented coverage includes `test/api/platform-finance-router.test.ts`, `test/security/rinovyx-manual-refund-bank-evidence-migration.test.ts`, `test/security/rinovyx-manual-refund-operator-reads-migration.test.ts`, `test/security/rinovyx-refund-idempotency.integration.test.ts`, `test/security/rinovyx-refund-evidence-read-migration.test.ts`, `test/security/rinovyx-refund-evidence-cleanup.integration.test.ts`, `test/security/rinovyx-refund-evidence-cleanup.test.ts`, `test/storage/rinovyx-refund-evidence-storage.test.ts`, and related ledger/reconciliation tests. These cover authorization/MFA, tenant scoping, immutable evidence, amount/beneficiary matching, idempotency, lock ordering, evidence readback/audit ordering, cleanup recovery and ledger reversal.

Remaining acceptance is exact-head CI, private-staging verification against the actual private object store, synthetic recipient-side bank-record rehearsal, backup/recovery rehearsal, independent security review and legal/accounting approval. No real transfer is initiated by the application.

## 8. Release gates

The workflow is implemented in the PR #365 candidate, but this document does not authorize a refund, production migration, merge, deployment, or live-money activation.

Before V1 live-money activation, require exact-head CI, private-staging acceptance, independent security review, legal/accounting approval, verified bank-operating procedure, reconciliation runbook, and documented operator training. Keep partial refunds and any remedy lacking an explicit eligibility/accounting rule blocked. A legally required post-settlement full-deposit remedy must use the existing full-reversal accounting path and receive legal/accounting review before live-money activation.


## 9. Financial classification and seller responsibility — founder-approved 2026-12-20 rule

The current model recognizes the buyer-paid 7% as RINOVYX platform revenue immediately after actual receipt is confirmed by authorized manual review and `deposit_verified` is committed. Delivery, buyer satisfaction and the two-hour response window do not defer recognition. The seller's 93% is paid directly by the buyer and is never RINOVYX revenue, custody, settlement cash or refund liability.

An objection or complaint enters the operational case-review flow and does not defer recognition of the platform 7%. A valid platform-share refund is a separate, authorized and auditable revenue reversal linked to the original journal. Seller-side product remedies and any repayment of the seller-direct 93% remain between buyer and seller. A complaint is not a refund, a refund request is not a transfer, and a transfer is not complete until independently reconciled. Partial refunds remain blocked until a separately approved versioned policy exists.

## Founder override — refund governance after immediate 7% revenue recognition (2026-12-23)

The buyer-paid 7% is RINOVYX platform revenue immediately after actual receipt is confirmed by the authorized manual V1 review and `deposit_verified` is committed. It is not held as seller funds and does not wait for delivery confirmation or the two-hour response window.

A legally/contractually valid full-deposit refund is therefore always a post-recognition revenue reversal in the current model. Reuse the existing immutable full-deposit reversal journal linked to the original commission-recognition batch. Do not use a pre-recognition customer-liability refund path for new orders under the current policy. Partial refunds remain blocked. The seller-direct 93% is never part of RINOVYX's refund amount, custody or accounting.

Refund eligibility remains a separately authorized human decision supported by audit evidence and applicable contract/law. A complaint or delivery objection alone is not a completed refund, and a refund request is not a transfer. This override changes accounting timing only; it does not authorize live transfers, production migrations, merge or deployment.
