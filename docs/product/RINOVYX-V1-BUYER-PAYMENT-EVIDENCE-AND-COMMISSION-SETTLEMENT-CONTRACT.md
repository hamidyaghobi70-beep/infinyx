# RINOVYX V1 — Buyer Payment Evidence and Merchant Commission Settlement Contract

- Document ID: RINOVYX-FINANCE-CONTRACT-001
- Status: Superseded alternative policy proposal — NOT part of approved V1; retained for comparison only
- Target: V1 technical candidate based on PR #228
- Scope: buyer-to-seller direct payment evidence, commission eligibility, merchant-to-RINOVYX settlement, finance verification and suspension
- Money custody: RINOVYX does not hold buyer funds or initiate transfers in this V1 flow

## 1. Purpose and non-negotiable separation

The current V1 policy document (RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md) explicitly describes seller attestation as the sale/commission accounting event and prohibits automatic suspension in V1. The later authoritative V1 execution tracker records the Founder-approved direct-settlement correction: seller-reported sale attestation is the V1 sale/commission accounting event; buyer receipt verification and mediated checkout are superseded requirements. This document is retained only as an alternative design record and must not be implemented or integrated into V1.

The V1 financial flow contains two different payments and two different evidence events:

1. **Buyer pays the seller directly.** The buyer then submits payment evidence to RINOVYX. Without buyer-submitted evidence, the sale must not be registered as commission-eligible.
2. **Seller pays RINOVYX the accrued commission.** The seller submits a settlement request/payment reference. An independent RINOVYX finance operator verifies the incoming transfer to the RINOVYX Sheba account. Seller confirmation alone never settles the commission payable.

Under this alternative proposal, these events must never be conflated. A buyer receipt image is buyer-submitted evidence of a buyer-to-seller payment claim; it is not proof that RINOVYX received money. A seller's statement that the buyer paid is not a substitute for buyer evidence. A seller's claim that commission was paid is not independent finance verification.

RINOVYX does not collect buyer money, create a buyer wallet, initiate payouts, or permit a seller to mark its own commission payable as independently verified.

## 2. Required V1 business sequence

1. Buyer submits a storefront order request and accepts the displayed buyer terms.
2. Seller reviews and confirms the order. The order amount, items, category rates, commission policy version and financial calculation are immutable snapshots.
3. Buyer pays the seller directly using the seller's disclosed payment instructions.
4. Buyer submits a receipt/evidence file to RINOVYX through a private, order-bound buyer link. The seller must not be able to upload evidence on the buyer's behalf or alter the buyer's evidence record.
5. RINOVYX records the evidence submission with immutable metadata and audit history. Until this event exists, the order is not commission-eligible.
6. Seller fulfils the order and records fulfilment. Commission assessment requires both the required buyer evidence and the existing fulfilment/financial-snapshot/category-policy checks.
7. Eligible commission is accumulated in the seller's daily statement using the accepted category-rate snapshot. Store discounts do not reduce the commission basis. Tax, shipping and delivery remain excluded where the approved order financial snapshot separates them.
8. Seller pays the commission payable to the RINOVYX settlement account and submits a settlement request/reference.
9. A separate RINOVYX finance operator verifies the bank transaction independently. Only this verification settles the statement and appends the corresponding immutable ledger event.
10. If the seller misses the approved 24-hour settlement window, the selling/growth suspension policy applies. The suspension does not erase data, prevent support/disputes, or remove seller fulfilment obligations. Reactivation requires the policy's minimum suspension period and verified payment.

The settlement window and calendar semantics must come from one versioned, accepted policy. The current Core Engine proposal uses Tehran calendar-day close and a minimum 24 elapsed-hour suspension. Do not silently mix rolling per-order timers with Tehran calendar-day statements.

## 3. Evidence semantics and trust labels

Use explicit states and names:

- buyer_submitted: evidence was uploaded by a bearer authorized for that order.
- buyer_evidence_review_pending: submission is recorded but has not been reviewed for policy or fraud signals.
- buyer_evidence_accepted / buyer_evidence_rejected: optional RINOVYX review outcome, only if an actual reviewer workflow is implemented.
- commission_eligible: derived only when buyer evidence is present and all order, fulfilment, financial snapshot and policy acceptance conditions pass.
- merchant_settlement_submitted: seller claims to have paid commission to RINOVYX.
- merchant_settlement_verified: independent finance operator has matched the bank transaction and verified the payable amount.
- merchant_settlement_rejected: finance operator rejected the claim with an auditable reason.

Never label a buyer-uploaded image as bank_verified, funds_received_by_platform, or merchant_settlement_verified. Never let seller attestation alone create commission_eligible.

For the minimum V1 acceptance rule, a buyer evidence submission is a required prerequisite; it is not independent proof of the seller's bank receipt. If a later policy requires human verification of the buyer-to-seller transfer itself, that must be an additional, separately named review state and must not be implied by upload success.

## 4. Privacy and authorization boundaries

- Buyer receipt links are high-entropy, one-time or tightly scoped bearer credentials. Store only a cryptographic hash; never log or persist the raw token.
- Token scope is exactly one order and one permitted action. It must expire, be revocable, and be rate-limited.
- The buyer can upload evidence only for the order bound to that token and only after the order is confirmed and payment is due.
- Receipt objects are private. No public bucket, predictable object key, public URL, seller-facing download URL, or buyer PII in object metadata.
- Verify actual file type from bytes, enforce a strict size limit, compute SHA-256, and use a generated object key. Upload completion and database evidence registration must be reconciled so failed database writes trigger private-object cleanup.
- The seller may see only the evidence status and minimum metadata needed for order processing. The seller must not retrieve the buyer's original receipt unless a separately approved dispute process requires it.
- Buyer contact disclosure remains governed independently by immutable acquisition provenance and buyer consent. Receipt evidence must not grant access to buyer contact data.
- All reads and state changes are tenant-scoped, audited, idempotent, and fail closed on unknown order, expired token, invalid content, cross-tenant identifiers or missing storage configuration.

## 5. Existing repository assets and required forward-only remediation

The candidate currently contains historical building blocks:

- Migration 054: buyer order-receipt confirmation token and buyer-confirmation timestamp. This is a buyer confirmation of receipt/fulfilment, not buyer payment evidence.
- Migrations 072 and 073: private buyer receipt evidence metadata/history and token-scoped evidence retrieval.
- Migration 074: an older finance review queue tied to seller payment attestations.
- Migration 078: retires that old queue for the direct-settlement design.
- Migration 080: revokes runtime execution on the legacy buyer receipt/token functions.
- Current public storefront router rejects buyer receipt upload/confirmation routes before their legacy handlers can run.
- Current direct-settlement order-intent response returns an order ID but does not issue a new buyer evidence token.
- Current commission assessment requires a row in rinovyx_order_payment_receipts (seller attestation) and does not require a row in rinovyx_private_buyer_receipt_evidence.

Do not reverse migrations 078 or 080. They are forward-only. Implement the approved contract with a new migration and new, narrowly scoped functions/permissions. Keep historical evidence intact.

A future migration (next unused unique prefix after the candidate ledger) must:
1. Add an order-bound buyer evidence token issuance path for direct-settlement order intents, including safe idempotent replay behavior.
2. Restore only the minimum required database function execution for buyer token status/evidence registration; do not grant broad table access to PUBLIC or infinyx_app.
3. Ensure buyer evidence can be recorded only for a confirmed/fulfilled order and a valid, unexpired order token.
4. Keep evidence and history append-only; expose only status/metadata to tenant seller APIs.
5. Ensure commission assessment requires buyer evidence and cannot be unlocked by a seller-only attestation.
6. Retire or clearly segregate the old seller-attestation receipt path so it cannot independently create commission eligibility.
7. Preserve a separate platform-finance verification path for seller commission settlement.

The buyer order token and evidence registration should be transactionally tied to the created order. A token must not be regenerated and silently returned on idempotent replay if the original raw token is no longer available. Define an explicit safe recovery/resend process before shipping token delivery.

## 6. Storage and cost gate

The existing evidence API depends on an injected private receipt-storage adapter. The code does not prove that a production storage provider or durable private bucket is configured. Do not claim that receipt uploads work in a deployed environment until storage provisioning, access policy, retention, deletion and backup behavior are verified.

Keep the V1 design cost-minimal. Before selecting a storage service, compare:
- a supported private object-storage free tier with enforceable private access and lifecycle controls;
- an encrypted, size-bounded database byte store only if operational backup/restore and database growth costs are acceptable;
- an approved external upload path only if it does not expose receipts publicly or create an unreviewed privacy dependency.

Do not use public GitHub assets, public URLs, user-facing chat uploads, or an unprotected local filesystem as the receipt store. Missing storage must fail closed; it must not silently accept an evidence record without durable bytes.

## 7. Required acceptance tests

### Buyer evidence
- Valid buyer token can submit a supported file for its bound order.
- Expired, revoked, malformed and cross-order tokens cannot upload or read evidence.
- A seller session cannot submit buyer evidence through the buyer endpoint.
- Invalid MIME-by-header, invalid file signatures, oversized files, empty files and malformed digests are rejected.
- Duplicate submission and idempotency replay do not create duplicate evidence or duplicate object records.
- Database failure after object upload triggers cleanup or a recoverable orphan record; no public object becomes accessible.
- Evidence status and audit history are append-only and seller-visible metadata never exposes the original object key or raw token.

### Commission eligibility
- No buyer evidence means no commission assessment, even if seller attestation exists.
- Buyer evidence plus all required order/fulfilment/financial/policy conditions permits exactly one assessment.
- Buyer evidence alone does not bypass fulfilment, policy acceptance, category-rate snapshots, order origin, or financial snapshot validation.
- Store discounts do not reduce the commission basis.
- Cancelled, unpaid, duplicate, cross-tenant, incomplete-snapshot and disputed orders fail closed.
- Seller attestation cannot be used as a substitute or override for buyer evidence.

### Merchant commission settlement
- Seller payment submission is separate from buyer evidence and is not itself verified.
- Only an independent platform finance identity with required MFA step-up can verify/reject settlement.
- Submitter and verifier separation is enforced by the database boundary.
- Exact amount, currency, account, unique bank transaction identity and idempotency are required.
- Duplicate, partial, excessive, pending, reversed and ambiguous bank transactions do not settle a statement.
- Verification, statement settlement and ledger update are atomic and append-only.
- Missing or delayed provider access never creates false verification or false suspension.

### Deadline and suspension
- Daily statement cutoff uses the approved timezone and versioned calendar rule.
- Missing verified seller settlement after the deadline enters the defined overdue state.
- Suspension starts only from a persisted, independently verified overdue condition; scheduler/database outage must not falsely suspend.
- Minimum suspension duration cannot be shortened by caller-supplied timestamps.
- Payment before or during suspension follows the approved minimum-duration/reactivation rule.
- Duplicate jobs and commands are idempotent; all transitions are audited.

## 8. Integration gates

Do not merge PR #228 or connect this financial flow to the Core Engine merely because technical CI passes. Before Founder integration approval, require:

1. A dedicated implementation PR based on the validated PR #228 technical candidate.
2. A new forward-only migration with unique prefix and full historical upgrade test.
3. PostgreSQL integration tests for all acceptance cases above.
4. Browser E2E for buyer order → buyer evidence upload → seller order/fulfilment → commission statement → seller settlement request → independent finance verification → overdue suspension/reactivation.
5. A verified private storage configuration and documented cost/retention/backup plan.
6. A reviewed versioned merchant/buyer terms document and accounting/legal review before real collection.
7. Exact-head CI and browser E2E success, followed by explicit Founder approval for integration. Production migration, financial execution and deployment remain separate approvals.

## 9. Current status

As of the candidate source review:
- PR #228's technical composition is validated by its recorded CI and Browser E2E runs.
- Buyer evidence upload is intentionally blocked in the active V1 router and its historical database functions are revoked by migration 080.
- The current commission assessment uses seller-attestation evidence instead of buyer-submitted receipt evidence.
- The separate Core Engine has a provider-neutral bank reconciliation engine but no Bank Melli adapter, configured credentials, dedicated runtime login or polling scheduler.
- The private receipt storage adapter is injectable, but deployment configuration and durable storage have not been verified.
- No production migration, bank connection, financial execution, merge or deployment has been performed.

This record is a superseded alternative engineering proposal only. The approved V1 money-flow decision is documented in docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md, Section 'Founder-approved V1 money-flow correction'. This document does not authorize implementation integration, live financial operations or a production rollout.
