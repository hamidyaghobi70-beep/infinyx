# RINOVYX Trusted Upload Verifier — Architecture Design

**Date:** 2026-12-10  
**Status:** Design only; no worker, queue, new database role, or deployment has been created.  
**Applies to:** PR #184 upload-security containment branch.

## 1. Current enforced boundary

- The product-image and buyer-receipt HTTP routes require an injected trusted processor and return HTTP 503 before accepting upload bytes when it is absent.
- The normal server composition currently creates only the private media store and ClamAV adapter. It does not create or inject a trusted processor. Therefore uploads remain disabled.
- Migration 051 revokes ordinary-app EXECUTE on the two legacy clean-state transition functions. Do not restore those grants.
- The ClamAV adapter's `clean` result is not, by itself, a durable verifier attestation. It contains no exact-byte digest, scanner signature-database freshness evidence, or one-use authorization.
- The existing buyer executor is NOLOGIN but BYPASSRLS. This is a known broad privilege and must not be copied into a new worker role.

## 2. Required process separation

The API and verifier must be separate operating-system processes and separate deployment services.

**API process**
- Holds only the ordinary application database credential.
- Accepts an upload, writes it to private quarantine storage, and records a quarantined upload/job request through narrowly granted application operations.
- Has no verifier database secret, no permission to mark an upload clean, and no permission to promote quarantined objects.
- Treats a job timeout or verifier outage as pending/unavailable, never as clean.

**Verifier process**
- Has its own secret scope and a dedicated PostgreSQL LOGIN identity, distinct from `infinyx_app`.
- Reads only immutable quarantine objects and the specific job metadata needed for verification.
- Reopens the object from storage; it must not scan the request stream or trust API-supplied digest/MIME/size as evidence.
- Computes SHA-256 and byte count while scanning those exact bytes.
- Validates file signature and allowed MIME independently.
- Records engine name/version, signature database version and freshness, scan timestamp, verdict, object identity, purpose, tenant, upload ID, digest, byte count, and a unique one-use attestation ID.
- Promotes an object only after the database accepts the matching attestation and state transition. Promotion failure must be recoverable and must never make an unverified object readable.

No in-process adapter around the existing API scanner qualifies as process separation.

## 3. Database authorization model

Provision a dedicated LOGIN role only through the deployment's secret/role-provisioning process. The migration must not embed a password.

The LOGIN role must be:
- NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS;
- unable to create objects in application schemas;
- unable to update upload state or insert finance-review events directly;
- granted EXECUTE only on the narrowly scoped verifier entry points.

Use NOLOGIN SECURITY DEFINER function-owner roles with minimum table/column grants. Every privileged transition function must:
1. Check `session_user` against the exact verifier LOGIN role. A caller-controlled tenant GUC is not authentication.
2. Validate the attestation is new, unexpired, purpose-bound, upload-bound, and digest/size/MIME/object-key exact.
3. Lock the upload and associated business row to serialize duplicate/replay attempts.
4. Verify the row is still quarantined and that the object/job binding matches.
5. Set transaction-local tenant context only after authenticating the database session and validating the requested row.
6. Perform the state transition and append-only evidence record atomically.
7. Return an explicit outcome; a missing row, stale attestation, replay, mismatch, or already-transitioned row must not be reported as clean.

The function owner must not receive BYPASSRLS. With FORCE ROW LEVEL SECURITY enabled, add only a policy scoped to the dedicated function-owner role and the transaction-local context that the function itself sets after the session identity check. Prove this behavior with real PostgreSQL tests, not mocked query tests.

## 4. Product-image transition

The product-image transition must compare the verifier's observed object key, SHA-256, detected MIME and byte count with the immutable `rinovyx_product_images` row. The API-supplied values are lookup hints only; they are not attestation evidence.

The database must not mark the row clean until the verifier has scanned the exact immutable quarantined object. The object becomes readable only when both the database row is clean and the storage object is in the clean namespace. A reconciliation process must handle the narrow crash window between database commit and object promotion without serving quarantined content.

## 5. Buyer receipt redesign — remove the BYPASSRLS dependency

The existing receipt-recording function performs a cross-tenant capability-token lookup. Its owner is `infinyx_rinovyx_buyer_executor`, which has BYPASSRLS. Do not simply grant that privilege to the verifier LOGIN role.

Redesign capability handling as two narrowly scoped database operations:
- **Capability resolution / upload reservation:** a SECURITY DEFINER function accepts only the SHA-256 token hash, validates expiry/revocation, locks the matching checkout, and creates or reserves a quarantined receipt identity. It returns only the minimum opaque identifiers needed by the verifier. It must not accept or assert a clean verdict.
- **Verifier completion:** a separate function requires the authenticated verifier LOGIN role and a one-use attestation bound to the reserved receipt and checkout. It changes the receipt to clean/rejected and appends the matching review event atomically.

For the non-BYPASSRLS capability-function owner, use a narrowly scoped RLS policy that permits only the row selected by the token hash installed transaction-locally inside the SECURITY DEFINER function. The function owner must have no direct LOGIN path and no broad table access beyond the required columns. The verifier's completion function should receive the opaque reservation ID and must not need the buyer's bearer token.

The API must not learn or choose the tenant from a public buyer token. The database derives the checkout tenant from the matched capability row. Finance-review functions and their independent human verification workflow remain unchanged.

## 6. Attestation and replay protection

Attestation storage must enforce a unique verifier-generated ID and a unique binding to one upload purpose/ID. The transition must reject:
- repeated attestation IDs;
- expired or not-yet-valid attestations;
- digest, byte-count, MIME, tenant, purpose or object-key substitution;
- an attestation for a different upload;
- a second clean/rejected transition;
- concurrent duplicate completion;
- an unrecognized scanner engine or stale signature database;
- any result other than an explicit clean or rejected verdict.

Store enough immutable evidence to audit the decision later. Do not store malware signature text in public API responses or logs.

## 7. Storage and failure recovery

Quarantine and clean namespaces must remain private. The worker must not accept arbitrary filesystem paths from the API; it accepts only a validated opaque object key. Storage access must be scoped to the configured quarantine root.

Required failure cases:
- worker unavailable before claim;
- worker crash during read/scan;
- object missing or changed;
- database unavailable after scan;
- database commit succeeds but storage promotion fails;
- promotion succeeds but response delivery fails;
- duplicate job delivery;
- expired/revoked buyer capability;
- retry after a prior rejected or completed result.

A reconciliation job may repair database/storage divergence only from immutable evidence. It must never infer clean state from the presence of an object in a directory.

## 8. Verification matrix before enabling uploads

Use a disposable PostgreSQL 17 instance and apply the complete migration chain from an empty database on the exact candidate commit. Verify:
- effective role memberships, LOGIN attributes, and absence of BYPASSRLS;
- function owners, EXECUTE ACLs, search_path and schema CREATE privileges;
- FORCE RLS behavior under the actual application, capability-owner, and verifier identities;
- direct SQL attempts by `infinyx_app` to mark clean or insert a clean receipt are denied;
- a caller cannot bypass tenant scope by changing custom GUC values;
- token capability resolves only its checkout and exposes no other tenant;
- attestation replay, expiry, mismatch and concurrent duplicate tests;
- scanner outage, object tampering and stale signature-database tests;
- database-commit/storage-promotion crash recovery;
- finance-review queue cannot see quarantined or rejected receipts;
- API process cannot read verifier secrets or invoke verifier-only transitions.

Run unit, integration, migration, and CI checks against the exact final SHA. Record test evidence and the disposable database version/configuration.

## 9. Release gates

Uploads stay disabled until all of the following are true:
1. A separately deployed verifier exists with independent secrets and a dedicated LOGIN role.
2. The buyer capability flow no longer relies on the BYPASSRLS buyer executor.
3. Exact-byte scan attestations and one-use database transitions are implemented.
4. PostgreSQL 17 migration/RLS/ACL negative tests pass from an empty database.
5. Storage crash-recovery and end-to-end tests pass.
6. Security review accepts the exact commit.

This design document does not authorize a production role change, secret provisioning, migration execution, merge, deployment, or payment operation.
