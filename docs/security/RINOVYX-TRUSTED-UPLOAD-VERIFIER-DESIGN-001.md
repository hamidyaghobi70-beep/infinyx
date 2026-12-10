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


## 10. Concrete buyer reservation and verifier-completion transaction contract

The following contract is the implementation target for the next migration after the repository-wide migration sequence is reconciled. It is intentionally design-only in this PR: migrations 047–049 have unresolved global numbering collisions, and the current buyer executor is BYPASSRLS.

### 10.1 Capability reservation — API caller

The API may calculate SHA-256 of the bearer capability in memory, but must never send the raw token to PostgreSQL, the verifier, a queue, logs, or telemetry. The database reservation function accepts only the 32-byte token hash and server-generated receipt/object identifiers plus upload metadata required to bind the quarantine object.

The reservation function must execute as a NOLOGIN, NOBYPASSRLS capability-owner role. It must:
1. Validate argument shape and the opaque object-key format.
2. Set a transaction-local capability-hash context from the supplied hash.
3. Resolve exactly one unrevoked, unexpired checkout under a dedicated RLS policy scoped to that owner role and that exact transaction-local hash. No API-supplied tenant identifier is accepted.
4. Lock the checkout row with `FOR UPDATE` before inspecting payment status or active receipt state.
5. Derive tenant ID and checkout ID exclusively from the matched row.
6. Reject terminal/ineligible checkout states and active pending/verified/disputed/reversed receipts.
7. Insert a receipt with `upload_state='quarantined'`; it must never insert `clean`.
8. Record only a `quarantined`/received event appropriate to the existing event model. It must not append `scan_clean`.
9. Return only opaque `reservation_id`/receipt ID and a stable outcome. It must not return buyer PII or tenant identifiers to the API.
10. Keep the capability hash out of returned values and audit metadata.

The RLS policy used for token resolution must be role-specific. A generic policy that allows any tenant or any custom GUC is not acceptable. The capability-owner role must have no LOGIN, no BYPASSRLS, no schema CREATE, no membership path from the application role, and only the minimum SELECT/INSERT/UPDATE column grants required by the function.

### 10.2 Verifier completion — isolated verifier caller

The verifier process authenticates to PostgreSQL as a dedicated LOGIN role with NOBYPASSRLS and no inherited application or finance roles. The completion function is SECURITY DEFINER under a separate NOLOGIN, NOBYPASSRLS owner.

The function must:
1. Require `session_user` to equal the exact configured verifier LOGIN role; never use `current_user`, a tenant GUC, or a request parameter as the caller identity.
2. Accept only an opaque reservation ID and a verifier-generated attestation ID. It must not accept the buyer token/hash, tenant ID, object key, digest, MIME, byte count, or a caller-selected verdict as trusted evidence.
3. Resolve the reservation through a narrowly scoped RLS policy bound to the opaque reservation ID and the authenticated verifier session.
4. Lock the reservation and checkout rows; require the receipt to remain quarantined and the checkout reservation to remain eligible.
5. Load the attestation written by the verifier's trusted scan transaction and compare its reservation, tenant, purpose, immutable object key, digest, MIME, byte count, scanner engine/version, signature database version/freshness, scan time, verdict and expiry against the reservation and allowed policy.
6. Consume the attestation exactly once using a unique constraint and atomic state transition. Concurrent or replayed completion must return a non-clean conflict.
7. On a clean verdict, update receipt upload state and append `scan_clean` in the same transaction. On rejected verdict, update receipt and checkout consistently and append `scan_rejected`; do not place rejected evidence in the finance queue.
8. Derive tenant scope from the locked reservation, set transaction-local tenant context only after caller authentication and row resolution, and let FORCE RLS apply to all subsequent reads/writes.
9. Return a minimal outcome with no buyer PII.

The verifier LOGIN role must not own the function, table, or schema; it receives EXECUTE only on the completion/claim entry points. It cannot directly update receipt state, create finance events, alter attestations, or promote objects. Attestation insertion should be restricted to a verifier-owned SECURITY DEFINER ingestion function that validates the authenticated session and exact schema, not a direct table grant.

### 10.3 Attestation record constraints

A future attestation table must enforce at least:
- unique attestation UUID and unique one-time reservation binding;
- unique (purpose, upload_id, object_key, digest) binding as appropriate to prevent alternate attestations for one immutable object;
- fixed purpose enum (buyer receipt or product image), exact upload ID, tenant ID and object key;
- lowercase SHA-256 hex digest, positive bounded byte count, allowlisted MIME;
- explicit verdict enum (clean/rejected), scanner engine and version, signature database version and freshness timestamp;
- scan started/completed timestamps and expiry with database checks;
- no caller-controlled `clean` value on reservation rows;
- immutable attestation rows, no UPDATE/DELETE grants for API or verifier LOGIN identities;
- one-use consumption recorded atomically with the corresponding upload transition.

A scanner that is unavailable, reports an unknown engine, has stale signatures, sees an object mismatch, or cannot persist its attestation must produce unavailable/rejected behavior, never clean.

### 10.4 RLS implementation pattern to prove

Because the existing tenant policies cannot resolve a cross-tenant capability or opaque reservation before the tenant is known, the migration must add narrowly scoped policies for the two NOLOGIN function-owner roles. Those policies must require both the exact `current_user` owner role and a transaction-local opaque lookup context set only inside the corresponding SECURITY DEFINER function. After lookup, the function sets `app.tenant_id` from the database row and all subsequent operations use the ordinary tenant policy.

The special lookup policies must not be granted to `infinyx_app`, `infinyx_platform_finance_executor`, or the verifier LOGIN role. Tests must prove that a direct SQL caller cannot gain visibility by setting either custom GUC, and that a role without membership cannot assume the function-owner identity.

### 10.5 Existing schema compatibility and migration prerequisites

- Migration 049 currently creates `infinyx_rinovyx_buyer_executor` as NOLOGIN **BYPASSRLS**, initially grants it schema CREATE, and assigns it ownership of both buyer checkout status and clean-receipt functions. Migration 051 revokes ordinary-app EXECUTE but does not replace this owner. The new design must replace or retire this owner only after the function ownership and FORCE RLS behavior are migrated and tested atomically.
- Migration 047's status function is reassigned to the buyer executor in migration 049. It therefore inherits the same broad bypass identity; a replacement status path must be reviewed along with reservation rather than leaving a second hidden BYPASSRLS dependency.
- Migration 048's media function owner is NOLOGIN/NOBYPASSRLS, but the function currently trusts tenant GUC plus caller-supplied status. Migration 051 removes app EXECUTE; a verifier-specific authenticated transition is still required.
- The current buyer receipt row uses `review_state='submitted'` while `upload_state='quarantined'` by default. The reservation function must ensure finance queue queries continue filtering to clean receipts only, and must not emit the existing `scan_clean` event before verifier completion.
- Do not execute a migration or provision roles against any live database from this design. The repository's conflicting 047/048/049 numbering across the active PR/OFG-02 branches must be reconciled first, then the complete chain must be tested from an empty PostgreSQL 17 database.
