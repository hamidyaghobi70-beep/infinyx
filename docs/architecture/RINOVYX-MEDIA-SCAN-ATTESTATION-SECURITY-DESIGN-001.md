# RINOVYX Private Media Scan Attestation — Security Design 001

**Status:** Security design only — not implemented  
**Scope:** PR #175 private product images and buyer receipt uploads  
**Release gate:** Upload routes must remain disabled until this design is implemented, negative PostgreSQL tests pass, and the migration sequence is reconciled.

## 1. Confirmed trust-boundary defects

The current draft migrations expose two scan-trust transitions to the ordinary application database role:

- Migration 048 grants `EXECUTE` on `rinovyx_transition_product_image_scan(text, uuid, varchar)` to `infinyx_app`. The SECURITY DEFINER function checks tenant context and allowed status values, but it does not require proof that ClamAV scanned the referenced bytes.
- Migration 049 grants `EXECUTE` on `rinovyx_buyer_record_clean_receipt(...)` to `infinyx_app`. The function inserts the receipt with `upload_state='clean'` and records a `scan_clean` event based on caller-supplied metadata; it does not independently verify scanner evidence.

The API route currently calls these functions after its own ClamAV scan. That route sequence is not a database trust boundary: any code path or compromised process holding the ordinary `infinyx_app` credential can call the SECURITY DEFINER functions directly and manufacture a clean state. Tenant-context matching alone does not authenticate a scan result.

## 2. Required trust separation

Use distinct principals and capabilities:

- `infinyx_app`: ordinary API role. It may create quarantined metadata and read authorized clean media, but cannot create scan attestations, transition scan status, or record clean buyer receipts.
- `infinyx_rinovyx_media_verifier`: NOLOGIN, non-superuser, non-owner service role used only by the isolated scanner/verifier process. It may submit a scan result through a narrow function; it must not have broad table DML or access to unrelated financial tables.
- A dedicated function-owner role owns the SECURITY DEFINER transition functions. It is NOLOGIN, has only the minimum table privileges, and uses a pinned trusted `search_path`.
- The verifier credential must not be available to the general API process, browser, repository, logs, CI artifacts or Render environment shared with the ordinary application. Credential provisioning is a separate operational/security approval.

If the platform cannot isolate a verifier identity from the ordinary API process, use a cryptographically verifiable attestation contract instead. Do not treat an in-process boolean or TypeScript type as proof.

## 3. Attestation record

A clean verdict must be tied to the exact immutable object bytes. The verifier should submit at least:

- attestation ID and one-time nonce;
- tenant ID, object key and upload purpose (`product_image` or `buyer_receipt`);
- SHA-256 digest and byte size measured from the quarantined object;
- detected MIME type measured by the trusted decoder, not copied from the HTTP header;
- verdict (`clean`, `infected`, `unavailable`, `too_large`);
- scanner product, engine version and signature database version;
- scan start/completion timestamps and policy version;
- correlation ID and verifier identity.

The database must reject an attestation when its tenant, object key, digest, byte size, MIME, purpose or upload record does not match exactly. A clean verdict must be fresh under a defined maximum signature-database age. Missing, stale, unavailable, malformed or mismatched evidence fails closed.

Attestations are append-only. Replay prevention must be enforced with unique object/digest/nonce identities and an append-only consumption event or equivalent single-use constraint. A scan attestation cannot be reused for another object, tenant, upload purpose or receipt.

## 4. Atomic clean transition

The database-side operation must atomically:

1. Lock the quarantined upload metadata row.
2. Load and validate the verifier-produced attestation from trusted storage or verify its cryptographic signature.
3. Confirm exact tenant/object/digest/size/MIME/purpose match and fresh scanner signature state.
4. Reject duplicate, consumed, expired, unavailable, infected or mismatched attestations.
5. Record the one-time attestation consumption and immutable audit event.
6. Transition the upload metadata to clean only after all checks succeed.

For buyer receipts, the same transaction must create the receipt row and `scan_clean` event only after successful attestation validation. The ordinary application role must not be able to bypass this function by direct INSERT/UPDATE or by calling the verifier-only function.

Filesystem promotion and database commit are not one atomic transaction. The workflow therefore needs a durable state machine and reconciliation process for:
- object written but metadata insert failed;
- metadata quarantined but scanner never completed;
- scan clean but promotion failed;
- object promoted but DB transition failed;
- DB transition succeeded but the response was lost;
- duplicate upload or callback;
- scanner timeout/unavailable or stale signature database.

No file should be exposed as clean solely because it exists in the clean directory; database state and exact object digest must agree.

## 5. Required negative PostgreSQL tests

Run only on a disposable synthetic PostgreSQL database after migration numbering is reconciled:

- `infinyx_app` cannot execute either clean-transition function.
- `infinyx_app` cannot directly set product-image scan status to clean/rejected.
- `infinyx_app` cannot directly insert a buyer receipt with `upload_state='clean'` or a `scan_clean` review event.
- `infinyx_app` cannot insert, update, delete or replay an attestation.
- An unrelated tenant's attestation, wrong object key, wrong digest, changed byte size, MIME mismatch or wrong upload purpose is rejected.
- An expired or stale-signature attestation is rejected.
- Infected, unavailable, timeout, malformed or too-large scan outcomes never create a clean state.
- A previously consumed attestation cannot be reused, including under concurrent transactions.
- Only the isolated verifier identity can submit a scan verdict; it cannot modify financial tables or platform-finance decisions.
- All successful and rejected privileged transitions have immutable audit evidence and correlation IDs.
- Effective privileges and inherited role membership are inspected, not just GRANT statements.

## 6. File validation and lifecycle controls

ClamAV is one control, not a complete file-safety pipeline. Before activation, add and test:

- full image decode and safe re-encode to an approved raster format;
- EXIF/metadata stripping and orientation normalization;
- width, height, pixel-count, decompression and processing-time ceilings;
- PDF-specific parsing/validation and safe preview policy for buyer receipts;
- MIME detection based on decoded content, independent of the request header;
- per-tenant storage quotas, upload rate limits and concurrency limits;
- ClamAV health monitoring and signature-database freshness alerts;
- quarantine age monitoring and a documented retention/deletion policy;
- orphan and interrupted-promotion reconciliation with durable retry state;
- backup/restore tests for private objects and their metadata;
- object access authorization that checks tenant, product/checkout state and DB clean status on every read.

Do not silently delete rejected or disputed buyer-payment evidence. Define retention and legal/accounting holds first. Quarantine cleanup must use explicit lifecycle policy and preserve audit evidence.

## 7. Integration and activation gates

- Keep migrations 048–050 unchanged until the complete migration lineage is reconciled; the current numbers conflict with OFG-02 and other branches.
- Implement a new uniquely numbered forward-only migration only after the final chain is approved.
- Run all negative PostgreSQL tests with actual runtime roles and inherited memberships.
- Verify scanner failure, storage failure and database failure recovery paths.
- Keep buyer receipt and product-image upload routes disabled until all gates pass.
- No production or private-demo database migration, no live uploads, no provider connection, no merge, no deployment or public release is authorized by this document.

**Disposition:** Critical security design gate. Existing application-level ClamAV checks do not compensate for the database functions being callable by `infinyx_app`.
