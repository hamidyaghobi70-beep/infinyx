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
- A refund may be requested for an order that has a trusted `deposit_verified` event and has not had the deposit applied to recognized commission.
- Rejected, cancelled, or otherwise unsuccessful orders may enter the full-refund path under the applicable order policy.
- Partial refunds, partial returns, partial delivery allocation, chargeback allocation, and pro-rata calculations are blocked. They require a separately approved, versioned policy.
- A post-settlement/statutory claim must enter a governed case-resolution path. It must not be represented as an ordinary pre-settlement refund. Until the approved commission-reversal and funded-remedy workflow is implemented and legally/accountingly accepted, that case remains blocked from financial completion; preserve the original journal and raise an exception for authorized handling.

The API and database must independently enforce eligibility. UI hiding is not an authorization control.

## 3. Required state machine

Use distinct append-only records/events. Do not overwrite an earlier state or mutate the original deposit/settlement journal.

1. `refund_requested`: request opened, with order, declaration, immutable deposit amount, reason code, requester identity and timestamp.
2. `refund_approved` or `refund_rejected`: authorized finance decision with reviewer identity, fresh MFA evidence, bounded reason and timestamp. The requester and approver must be distinct where the same staff member could otherwise request and approve.
3. `refund_transfer_recorded`: administrator records that the manual bank transfer was attempted, with a unique internal operation/idempotency reference, destination identity snapshot, amount, currency, transfer reference and private evidence reference/digest.
4. `refund_completed`: append only after recipient-side account evidence has been reviewed and matched to the exact approved amount, currency, beneficiary and transfer reference.
5. `refund_exception`: mismatch, duplicate, returned transfer, missing evidence, uncertain outcome, or other exception. Exception holds the request; it never authorizes another transfer by itself.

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

- Finance read, request, approve/reject, transfer-record and completion permissions are separate least-privilege capabilities.
- Every privileged decision requires an active staff account, active account security, permission check, and fresh MFA step-up.
- The database derives tenant, order, declaration and amount from immutable records. The client cannot supply or override these values.
- Lock the order and refund aggregate during state transitions. Enforce one active refund operation per deposit and globally unique transfer references where the bank/account scope requires it.
- Enforce exact amount/currency/beneficiary matching; reject over-refunds and duplicate completions.
- Append the refund ledger event and corresponding balanced journal effects atomically, using the existing accounting primitives. No direct application-role writes to ledger or journal tables.
- Keep original deposit and settlement journals immutable. Use compensating entries only through an explicitly authorized post-settlement remedy workflow.
- Tenant isolation, audit, idempotency and retry behavior must be enforced in PostgreSQL as well as the API.

## 6. UI requirements

The finance panel must show the refund lifecycle as separate statuses: requested, approved, rejected, transfer recorded, completed, and exception/held. It must display the immutable amount and order reference, the reason, reviewer identity, and evidence status.

The completion action must be unavailable until transfer evidence is attached and independently checked. The UI must state clearly that recording a request or transfer attempt does not mean the buyer has received the money.

Buyer-facing status may disclose only a safe status and non-sensitive explanation. It must never expose internal reviewer notes, bank evidence, private object references, or account data.

## 7. Required tests before implementation acceptance

- Full pre-settlement deposit refund succeeds once and posts balanced journal effects.
- No verified deposit, seller-success settlement, invalid order state, or ineligible post-settlement case cannot use the ordinary refund path.
- Partial and over-amount refunds are rejected.
- Duplicate request, duplicate transfer reference and duplicate completion are idempotently rejected or return the prior result.
- Concurrent approvals/completions serialize; only one operation can complete.
- Requester cannot approve their own request where separation of duties applies.
- Missing/stale MFA, revoked staff, insufficient permission and cross-tenant access are denied.
- Missing, malformed, mismatched or untrusted evidence cannot complete a refund.
- An uncertain transfer outcome enters a held exception and cannot trigger a second transfer.
- Transaction rollback leaves no partial ledger, journal, state or audit effect.
- Evidence is private, access is MFA-gated and every view/download is audited.
- Browser/API tests prove the UI cannot mark a refund completed by itself.

## 8. Release gates

This document is a design contract only. It does not implement the workflow and does not authorize a refund, production migration, merge, deployment, or live-money activation.

Before V1 live-money activation, require the complete implementation and exact-head CI, private-staging acceptance, independent security review, legal/accounting approval, verified bank-operating procedure, reconciliation runbook, and documented operator training. Keep post-settlement statutory remedies blocked until their separate versioned policy and funded commission-reversal path are approved.
