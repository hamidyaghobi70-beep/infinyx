# RINOVYX V1 Seller Bank-Details Encryption Key Operations

Status: implementation contract for the seller receiving-details feature. This document does not authorize production configuration, migration, merge, or deployment.

## Secret

The seller receiving-details encryption helper reads one dedicated runtime secret:

- Environment variable: `RINOVYX_SELLER_BANK_DETAILS_ENCRYPTION_KEY`
- Format: canonical Base64 encoding of exactly 32 cryptographically random bytes.
- Algorithm: AES-256-GCM with a fresh 96-bit nonce and field-specific authenticated additional data.
- Scope: seller receiving account-holder name, card number, and IBAN only. It must not be reused for buyer contacts, session tokens, or other application encryption.

Generate a candidate key in a trusted operator environment with:

```sh
openssl rand -base64 32
```

Never put the generated value in Git, an issue, a pull request, source code, a checked-in environment file, logs, screenshots, or chat messages. Store it only in the approved runtime secret manager and restrict read access to the application runtime and designated operators.

## Fail-closed behavior

The application must refuse to create or update seller bank details if the secret is missing, malformed, or not exactly 32 bytes after Base64 decoding. There is no plaintext fallback and no default key.

## Rotation

The current envelope format is version `v1`. Do not replace the active key in-place while encrypted records exist: doing so would make existing records undecryptable. A future rotation procedure must introduce a versioned key identifier, dual-read support, controlled re-encryption, integrity verification, rollback planning, and an audited completion record before changing the runtime secret.

## Operational release gates

Before production use:
1. Confirm the secret manager and runtime service identity.
2. Configure the key only in a private staging runtime first.
3. Verify encrypt/decrypt round trips and tamper rejection using synthetic test data.
4. Verify logs, traces, API responses, database views, and audit records never contain plaintext card/IBAN values or the key.
5. Complete tenant-isolation, permission, masking, database RLS, and browser tests.
6. Complete independent security review and documented key backup/recovery ownership.
7. Obtain explicit release authorization before production configuration or deployment.

## Data minimization

Seller chooses exactly one V1 receiving method: cash at handoff, card-to-card, or IBAN transfer. Only fields required for the selected method are accepted. Seller-facing reads return the selected method and masked suffixes only; secrets must not be prefilled into forms. The account-holder name is encrypted as well and is not treated as verified KYC identity.
