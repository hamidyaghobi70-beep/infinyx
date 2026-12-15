# RINOVYX local companion memory — encrypted storage boundary

Status: implementation building block in Draft PR #277; not mounted into the production runtime.

## Implemented in this change

`EncryptedVersionedMemoryStore` decorates the existing versioned memory contract:

- AES-256-GCM authenticated encryption for every value written through the decorator.
- A fresh 96-bit nonce for each encryption and a 128-bit authentication tag.
- Authenticated additional data binds each ciphertext to its exact namespace, key and key ID. Copying an encrypted row to another address fails authentication.
- A versioned envelope records the algorithm, format version and key ID. Unknown formats fail closed.
- The active key is used for new writes. Historical keys remain available for reads during rotation.
- Versioned compare-and-set and delete operations are delegated without weakening their atomicity.
- The key provider is injected. The adapter does not read environment variables, write key files, create credentials, or call a remote KMS.

## Required composition order

For the production memory capability, compose the adapters in this order:

1. `SQLiteVersionedMemoryStore` as the local durable backing store.
2. `EncryptedVersionedMemoryStore` around SQLite.
3. `GuardedMemoryPort` around the encrypted store, with the authenticated tenant/actor/module scope, deny-by-default policy and dedicated audit sink.
4. Inject only the guarded capability into the owning character engine.

This order ensures that tenant isolation, policy and audit checks happen before the encrypted backend is reached, while the SQLite file receives ciphertext rather than companion memory plaintext. The lab must never supply production identity, policy, audit or key material.

## Key custody requirements — not implemented here

- Production startup must fail closed if the active key is absent, malformed, or unavailable.
- Use a locally provisioned 32-byte random key from a secret file outside the repository and outside the database directory. Restrict the file to the service account (POSIX mode 0600) and its parent directory (0700).
- Do not generate a replacement key automatically when an existing database cannot be decrypted. That would make prior data appear lost and could conceal key loss.
- Keep prior key IDs available until all records encrypted with them have been re-encrypted or intentionally deleted.
- Back up encrypted database files and key material separately, with a tested recovery procedure. A database-only backup is not a recoverable memory backup.
- Never log key bytes, plaintext memory, prompts, or decrypted summaries.

The adapter intentionally does not implement filesystem key loading, key generation, rotation jobs, backup, or restore. Those require a host-owned lifecycle and operational tests.

## Character and tenant isolation

The guarded memory scope must be derived only from a verified authenticated principal and trusted tenant membership in the host composition root. A module or request body must never choose its own tenant or actor scope.

Use distinct module IDs for the canonical characters `hamid` and `hana`. Character identity is part of the guarded namespace, while tenant identity is bound by `GuardedMemoryPort`. Do not reuse the legacy IDs `ario` or `rina` for new writes.

A character engine may read memory only after its own policy authorizes the turn and explicit consent is true for that turn. Memory write/update/delete capabilities must be separate, policy-controlled operations; the current character engine interface remains read-only.

## Durable consent ledger — implemented building block

`VersionedCompanionMemoryConsentStore` stores a versioned append-only event history for the independent `memory_read` and `memory_write` purposes:

- Grant and revocation events are written with atomic compare-and-set against the versioned memory contract.
- Every command requires a host-injected evidence verifier to validate proof of an explicit user action. A request-body boolean is not consent evidence.
- The active state is determined by the latest valid event for each purpose. Read and write consent are independent; revoking one does not silently grant or revoke the other.
- The ledger is isolated by tenant, user and canonical character identity, and its reads/writes must pass through the encrypted, guarded memory capability.
- The history has a hard limit of 256 events. It fails closed when full rather than silently truncating history; archival/retention policy is not yet defined.
- History retrieval is available to the authenticated host for a future user-facing review surface. The store does not itself expose an HTTP route or UI.

The consent store must be constructed within a request/tenant-scoped host composition boundary. Its scope resolver must be bound to the authenticated principal and trusted tenant membership; never share a mutable authorization context across requests. The injected evidence verifier must validate the exact user, tenant, character, purpose and action.

## Data lifecycle gates before production activation

- Define a versioned memory document schema and data classification. Do not store credentials, payment data, government identifiers, health data, or other sensitive categories in companion memory.
- Store durable user-approved facts and preferences, not an unfiltered transcript. Raw conversation retention is out of scope.
- Connect the consent ledger to the authenticated host UI/API so grant, revoke and history review are driven by verified explicit actions; the building block alone does not provide that interaction.
- Provide user-visible review, correction, export and deletion semantics before enabling writes.
- Define retention and expiry, backup/restore, key rotation and key-loss recovery.
- Add integration tests proving restart persistence, cross-tenant isolation, cross-character isolation, revoked consent, deletion, key rotation, tamper detection and recovery.
- Mount the memory provider only from the authenticated host composition root. No public route or production runtime is activated by this change.

## Current limitations

The adapter is a cryptographic storage decorator, not a complete memory product. It does not create summaries, decide what should be remembered, implement retention, load or rotate keys, or provide durable audit. Consent grant/revoke history is now implemented as a separate versioned ledger building block, but it is not mounted into a user-facing host flow. SQLite remains a single-process local store. Production use is disabled until all lifecycle gates above are met.
