# RINOVYX Bank Reconciliation — Future Optional Integration Design

- Status: FUTURE-ONLY; NOT A RINOVYX V1 REQUIREMENT
- V1 controlling policy: docs/product/RINOVYX-BUYER-DEPOSIT-AND-SELLER-DIRECT-BALANCE-POLICY-R0.6.md
- Runtime state: disabled; no bank credentials, webhook secret, API endpoint or live transaction feed is configured.
- V1 decision: buyer deposit is collected through the approved seller-authorized channel and manually verified against actual bank activity. The remaining balance is paid by the buyer directly to the seller at delivery. No gateway, bank API, open-banking feed, polling, automated matching or automated payout is authorized for V1.

## V1 boundary

The buyer-facing deposit is contractually the seller's order deposit. Separately, the seller's private agreement may assign/direct that deposit to satisfy the seller's RINOVYX commission obligation, subject to legal, tax and accounting approval. The buyer need not be shown private commission rates or negotiations, but must receive truthful payment-recipient, deposit-condition, refund and fulfilment disclosures.

For V1, an authorized Founder/finance operator manually verifies the deposit against actual bank activity. Buyer screenshots, SMS and entered references are submissions only. The seller confirms receipt of the remaining direct balance; this is seller-reported unless independently evidenced. The application records the deposit, verification, seller authorization/setoff and seller-direct balance as distinct facts. The seller-direct balance is never RINOVYX cash, revenue, custody, payable or payout.

## Future integration goals (not enabled)

A later Founder-approved read-only adapter may retrieve authenticated posted transactions, match exact provider transaction identity, account, reference, currency and amount, preserve immutable evidence, and fail closed on ambiguous, partial, excessive, pending, reversed or mismatched transactions. It must not initiate transfers or withdrawals. AI/OCR and screenshots must never approve payments.

## Trust boundaries

Any future adapter requires documented provider authentication, commercial account eligibility, stable transaction identifiers, final/posted semantics, separate workload identity, least-privilege database access, secret-manager provisioning and rotation, idempotency/adversarial tests, legal/provider review, independent security review and explicit Founder approval. A digital-signature certificate alone does not establish access to a transaction feed. Never store bank passwords, OTPs, card details, private keys or certificate PINs in Git or logs.

## Activation boundary

No adapter, webhook, polling scheduler, credentials, automated matching or payout may be activated by V1 configuration. A later activation requires a separate architecture decision, policy revision, test evidence and explicit Founder authorization. No migration or live financial action is authorized here.
