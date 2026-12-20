# RINOVYX Bank Reconciliation — Future Optional Integration Design

- Status: FUTURE-ONLY; NOT A RINOVYX V1 REQUIREMENT
- V1 controlling policy: docs/product/RINOVYX-MANUAL-PAYMENT-COMMISSION-AND-SELLER-SETTLEMENT-POLICY-R0.4.md
- Target institution considered for a later phase: Bank Melli Iran.
- Runtime state: disabled. No bank credentials, webhook secret, API endpoint or live transaction feed is configured.
- V1 decision: manual payment verification and manual seller settlement. No payment gateway, bank API, open-banking feed, automated polling, automatic transaction matching or automated payout integration is required for the first ten pilot stores.

## Purpose and scope boundary

This document records a possible future bank-reconciliation architecture only. It does not override the R0.4 manual V1 finance policy and must not be treated as an implementation mandate for V1.

For V1, an authorized Founder/finance operator checks the actual receiving-account activity manually, records the transfer reference and verification evidence in the private system, and manually initiates seller settlement. The application must still calculate commission, seller payable, adjustments and balances deterministically, preserving separate ledger balances. Full account identifiers and banking secrets must never be committed to Git or application logs.

The intended V1 receiving-account flow is subject to legal, tax and accounting review before any real buyer funds are accepted. Do not describe the account as escrow or safeguarded client money unless that legal status has been established.

## Future integration goals (not enabled)

If a later Founder-approved phase requires a bank/provider feed, a future adapter may:
1. retrieve transactions only from an authenticated bank/provider channel;
2. match exact destination account, provider transaction identity, payment reference, currency and outstanding statement amount;
3. preserve immutable evidence and audit history;
4. fail closed on ambiguous, partial, excessive, pending, reversed or mismatched transactions;
5. remain read-only, with no transfer or withdrawal permission.

Seller screenshots, OCR, forwarded SMS and seller-entered references must never be treated as authenticated bank-feed evidence. AI/OCR must not approve payments.

## Future trust boundaries and permissions

Any future bank/provider adapter must use the provider's documented authentication method; endpoints and authentication methods must never be guessed. A reconciliation worker must have a separate non-human workload identity and least-privilege database permissions. It must not be a superuser, RLS bypass role, tenant owner, platform administrator or general database writer.

Any future integration requires documented account eligibility for commercial use, stable provider transaction identifiers, final/posted transaction semantics, account binding, secret-manager provisioning and rotation, idempotency and adversarial tests, legal/provider review, independent security review and explicit Founder approval.

A digital-signature certificate alone does not establish access to a transaction feed. Never store bank passwords, OTPs, card details, private keys or certificate PINs in Git or application logs.

## Activation boundary

No future bank adapter, webhook, polling scheduler, bank credentials, automated matching or automated payout may be activated by V1 configuration. A later activation requires a separate architecture decision, policy revision, test evidence and explicit Founder authorization. No migration or live financial action is authorized by this design document.
