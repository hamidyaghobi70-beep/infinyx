# RINOVYX V1 — Manual Refund Governance Design

**Status:** implementation contract; not authorization to execute refunds or activate live money  
**Scope:** full refund of the RINOVYX 7% buyer deposit only  
**Policy authority:** `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`  
**Related:** Issue #348; PR #355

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
- The manual refund authorization, transfer evidence and reconciliation workflow is still missing. Preserve all original journals and record reversals as new immutable entries.

The API and database must independently enforce eligibility. UI hiding is not an authorization control.

## 3. Required state machine

Use distinct append-only records/events. Do not overwrite an earlier state or mutate the original deposit/settlement journal.

Existing financial primitives must be reused, not duplicated: the immutable deposit ledger already defines `refund_initiated` and `refund_completed`, and migration 121 atomically creates the corresponding refund-obligation/refund-completion journal effects (plus a linked commission reversal when already settled). These are accounting events, not a complete human workflow.

The missing operational workflow should record a refund request/review decision and a manual transfer attempt as separately audited workflow metadata, then append the existing `refund_initiated` event at the approved point and `refund_completed` only after the transfer is independently reconciled. Do not invent replacement ledger event names or a second accounting ledger. Any exception/unknown outcome must be a hold on the workflow; it must not create a second transfer attempt automatically.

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

The finance panel must show the refund lifecycle as separate statuses: requested, approved, rejected, transfer recorded, completed, and exception/held. It must display the immutable amount and order reference, the reason, reviewer identity, and evidence status.

The completion action must be unavailable until transfer evidence is attached and independently checked. The UI must state clearly that recording a request or transfer attempt does not mean the buyer has received the money.

Buyer-facing status may disclose only a safe status and non-sensitive explanation. It must never expose internal reviewer notes, bank evidence, private object references, or account data.

## 7. Required tests before implementation acceptance

- Full pre-settlement deposit refund succeeds once and posts balanced journal effects.
- No verified deposit, invalid order state, or ineligible refund cannot use the refund path; pre- and post-settlement full-deposit paths both reconcile to their respective existing accounting entries.
- Partial and over-amount refunds are rejected.
- Duplicate request, duplicate transfer reference and duplicate completion are idempotently rejected or return the prior result.
- Concurrent approvals/completions serialize; only one operation can complete.
- If a later approved policy requires separation of duties, requester/approver identity separation is enforced in PostgreSQL, not only in the UI.
- Missing/stale MFA, revoked staff, insufficient permission and cross-tenant access are denied.
- Missing, malformed, mismatched or untrusted evidence cannot complete a refund.
- An uncertain transfer outcome enters a held exception and cannot trigger a second transfer.
- Transaction rollback leaves no partial ledger, journal, state or audit effect.
- Evidence is private, access is MFA-gated and every view/download is audited.
- Browser/API tests prove the UI cannot mark a refund completed by itself.

## 8. Release gates

This document is a design contract only. It does not implement the workflow and does not authorize a refund, production migration, merge, deployment, or live-money activation.

Before V1 live-money activation, require the complete implementation and exact-head CI, private-staging acceptance, independent security review, legal/accounting approval, verified bank-operating procedure, reconciliation runbook, and documented operator training. Keep partial refunds and any remedy lacking an explicit eligibility/accounting rule blocked. A legally required post-settlement full-deposit remedy must use the existing full-reversal accounting path and receive legal/accounting review before live-money activation.


## 9. Financial classification and seller responsibility — founder-approved 2026-12-20 rule

The 7% deposit has two mutually exclusive accounting states: it is a refundable customer-fund liability before ordinary completion; after explicit buyer satisfaction or server-enforced two-hour expiry without buyer response/timely objection, the same amount is released from that liability and recognized as RINOVYX's 7% commission revenue. Silence does not prove receipt or waive later statutory rights. The seller's 93% is paid directly by the buyer at handoff and is never RINOVYX revenue, custody, settlement cash or refund liability.

A timely objection before settlement holds the deposit. A post-settlement complaint, warranty claim or genuine return remains a separate legal remedy: the seller is responsible for product quality/conformity and any seller-direct 93% repayment; a legally required reversal of RINOVYX's 7% must use the existing linked immutable reversal path. A complaint is not a refund, a refund request is not a transfer, and a transfer is not complete until independently reconciled. Partial refunds remain blocked until a separately approved versioned policy exists.

## Founder override — refund governance after immediate 7% revenue recognition (2026-12-23)

The buyer-paid 7% is RINOVYX platform revenue immediately after actual receipt is confirmed by the authorized manual V1 review and `deposit_verified` is committed. It is not held as seller funds and does not wait for delivery confirmation or the two-hour response window.

A legally/contractually valid full-deposit refund is therefore always a post-recognition revenue reversal in the current model. Reuse the existing immutable full-deposit reversal journal linked to the original commission-recognition batch. Do not use a pre-recognition customer-liability refund path for new orders under the current policy. Partial refunds remain blocked. The seller-direct 93% is never part of RINOVYX's refund amount, custody or accounting.

Refund eligibility remains a separately authorized human decision supported by audit evidence and applicable contract/law. A complaint or delivery objection alone is not a completed refund, and a refund request is not a transfer. This override changes accounting timing only; it does not authorize live transfers, production migrations, merge or deployment.
