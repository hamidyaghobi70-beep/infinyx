# RINOVYX Bank Reconciliation — Provider-Neutral Design

- Status: deterministic matching core implemented; provider integration blocked on bank-issued access.
- Target institution: Bank Melli Iran.
- Account ownership: Founder-owned natural-person account. Account number, IBAN and credentials are not stored in source control. The database stores only a keyed HMAC-SHA-256 fingerprint of the normalized, checksum-verified Iranian IBAN; the 32-byte fingerprint key must be provisioned outside Git.
- Runtime state: disabled. No bank credentials, webhook secret, API endpoint or live transaction feed is configured.

## Goals
1. Reconcile incoming transfers automatically without an employee, reviewer or manual financial override.
2. Accept only transactions retrieved from an authenticated bank/provider channel. Seller screenshots, OCR, forwarded SMS and seller-entered references are not proof of receipt.
3. Match exact destination account, provider transaction identity, payment reference, currency and outstanding statement amount.
4. Make ingestion idempotent and preserve immutable evidence/audit history.
5. Fail closed: ambiguous, partial, excessive, pending, reversed or mismatched transactions remain unresolved.
6. Keep the bank integration read-only. No transfer or withdrawal permission is required.

## Trust boundaries
- Bank/provider adapter authenticates responses using the provider's documented method (mTLS, OAuth client credentials, signed webhook or authenticated statement API). The method is provider-specific and must not be guessed.
- Normalization converts authenticated responses into canonical fields. Amounts are integer minor units represented as decimal strings; no floating-point arithmetic or implicit FX.
- The reconciliation engine is deterministic. AI/OCR cannot approve a payment.
- Persistence must store immutable evidence, link each unique provider/account/transaction identity at most once, update payment and statement state and ledger atomically, and record the service actor.
- Unmatched evidence is retained with a reason and is retried only when a matching payment submission or statement state changes; it cannot settle a statement or trigger a suspension/reactivation transition.

## Deterministic matching contract
A candidate is eligible only when destination account fingerprint matches the configured RINOVYX Bank Melli account; provider transaction identity is new; exact payment reference uniquely identifies one submitted payment; payment is submitted and statement is closed; currency matches; and transfer amount equals both submitted amount and remaining undisputed statement balance. The provider must classify the transfer as final/posted, not pending or reversed.

Multiple candidates, missing references, pending/reversed transfers, partial or excessive amounts, reused transaction IDs and discrepancies remain unresolved.

## Service identity and permissions
The reconciliation worker is a non-human workload identity, separate from customer accounts, OIDC staff sessions and the platform_finance_verifier role. Migration 040 creates a NOLOGIN, non-superuser, non-BYPASSRLS group role; the eventual dedicated login must be explicitly granted membership and must not be the web/API login. It receives only the ability to submit authenticated bank evidence and invoke the narrow reconciliation operation. It must not be a superuser, RLS bypass role, tenant owner, platform administrator or general database writer. Provider secrets are injected at runtime from a secret manager and never committed to Git.

Migration 040 revokes the application group's EXECUTE privileges on the legacy human verify/reject database functions. The old route handlers therefore fail closed for the real application login. Only the isolated PostgreSQL integration-test login receives direct legacy grants for regression tests. The automated bank path uses a separate database login that is a member of the restricted bank-reconciliation group.

## Bank Melli onboarding checklist
- Official read-only account statement/transaction API for a natural-person account, or an approved open-banking provider that supports Bank Melli incoming transactions.
- Posted/final transaction semantics and stable unique transaction ID.
- Destination account identity, amount/currency, reference/description semantics and delivery delay.
- Authentication method, sandbox, rate limits, pagination/cursor behavior, replay guarantees, service terms and fees.
- Written confirmation that commercial software may access this account and that the Founder may authorize this use.

A digital-signature certificate alone does not provide transaction-feed access. Never share Bام passwords, OTPs, card details, private keys or certificate PINs.

## Activation gates
Provider-specific client/authentication adapter, account binding, fingerprint-key and provider-secret provisioning/rotation, dedicated database login membership and the polling scheduler remain disabled until documented Bank Melli/provider access is issued. A database-backed expiring lease now prevents concurrent polling cycles across worker instances.

Before activation: provider contract review, sandbox integration tests, PostgreSQL concurrency/idempotency tests, adversarial reconciliation tests, security review and explicit Founder approval. No migration is run and no live financial action is performed by this implementation.