# RINOVYX V1 — Buyer Contact Encryption Key Operations
**Revision:** 0.1.0  
**Status:** REQUIRED BEFORE PUBLIC ORDER INTAKE  
**Date:** 2026-12-13

## 1. Required secret

The API requires the environment variable:

- Name: RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY
- Format: canonical base64 encoding of exactly 32 cryptographically random bytes
- Algorithm: AES-256-GCM for contact fields, with authenticated additional data binding each ciphertext to its field purpose; HKDF-SHA-256 domain separation derives the keyed order-intent idempotency digest
- Envelope: v1.<base64url IV>.<base64url authentication tag>.<base64url ciphertext>

The secret is never stored in PostgreSQL, GitHub, source code, fixtures, application logs, analytics or this document. Test-only keys are ephemeral and must never be reused outside tests.

## 2. Provisioning

1. Generate a fresh 32-byte random key on a trusted device or in an approved secret manager. A local OpenSSL installation can produce canonical base64 output with: openssl rand -base64 32.
2. Store the value in the production API service's secret environment configuration (for example, the Render service environment variable). Do not place it in a public build variable or client-side environment.
3. Keep a separately encrypted offline recovery copy in an access-controlled secret vault. Do not send the key through chat, email, issue trackers or source control.
4. Verify that the application starts and that a synthetic test contact can be encrypted and decrypted in the private test environment. Never use real customer contact data for this verification.
5. If the variable is absent or malformed, public order intake and seller contact retrieval intentionally fail closed with HTTP 503.

## 3. Recovery and rotation constraints

- The v1 envelope is versioned, but automated multi-key rotation and re-encryption are not implemented.
- Do not replace the active key while encrypted contacts exist. The same key is also used as the master input for a domain-separated HMAC idempotency digest; changing it can cause an existing idempotency key to be treated as a conflicting request.
- Before rotation, implement a versioned key ring, dual-read/single-write migration, controlled re-encryption, verification counts and rollback-safe recovery. The old key must remain available until every record and backup that needs it has expired or been re-encrypted.
- Losing the key makes the encrypted buyer contact data unrecoverable. Backups of the database without the corresponding encrypted key backup are not a valid recovery plan.
- The migration that introduces ciphertext refuses to proceed if legacy plaintext private-contact rows already exist. Those rows require a separate approved offline migration using a controlled key; do not bypass the guard or silently discard them.

## 4. Access and audit

- The database runtime role has no direct SELECT/INSERT/UPDATE privilege on the private contact table.
- The public order API can submit only ciphertext envelopes.
- The seller contact endpoint requires authenticated tenant membership and the dedicated `order.buyer_contact.read` permission. The role policy grants this permission to owner/admin/manager and denies it to editor/viewer. The database function returns ciphertext only when the buyer's contact-sharing consent timestamp exists.
- The endpoint sets `Cache-Control: no-store` and records a successful `privileged.action` audit event in the same tenant transaction after decryption. The event records actor, tenant, order ID, purpose and correlation ID, never contact values; audit failure prevents the response from being returned.
- Decryption occurs in the server API only. Ciphertext and plaintext must not be logged.
- Key access is restricted to the server process that needs to encrypt/decrypt buyer contacts.

## 5. Release gate

**NO-GO** until the production secret is provisioned, stored in an approved secret manager, recovery is tested, key ownership and rotation procedures are assigned, and the seller UI is wired to the consent-gated contact endpoint. No key has been generated, committed, transmitted or installed by this migration work.
