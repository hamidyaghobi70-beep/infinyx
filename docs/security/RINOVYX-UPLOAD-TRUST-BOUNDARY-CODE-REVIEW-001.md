# RINOVYX Upload Trust-Boundary — Code-Level Review 001

**Status:** Review finding; remediation not implemented  
**Reviewed candidate:** `feat/rinovyx-product-image-upload` at `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`  
**Related review:** PR #183  
**Scope:** Product-image upload, buyer receipt upload, PostgreSQL migrations 048–050 and their API routes/tests.

## 1. Executive result

The upload routes perform an application-level ClamAV scan, but the database does not independently establish that a clean verdict belongs to the exact immutable object. Both routes call privileged `SECURITY DEFINER` functions using the ordinary application database connection. The functions can therefore be called directly by any process holding the ordinary app credential, bypassing the route's scan sequence.

**Disposition: BLOCK.** Do not enable either upload route in a shared, private-demo or production environment until the database trust boundary and scanner identity are corrected and tested with real PostgreSQL roles.

## 2. Product-image path — confirmed

File: `src/api/rinovyx-product-image-router.ts`

The route:
1. Authorizes a product update in a tenant transaction.
2. Stores bytes in quarantine and computes SHA-256 in the storage adapter.
3. Detects a file signature from the first bytes.
4. Inserts immutable metadata with `scan_status='quarantined'`.
5. Calls the configured scanner on the quarantined object.
6. Promotes the object to the clean directory after a clean verdict.
7. Calls `rinovyx_transition_product_image_scan(tenant, image, 'clean')` through the tenant pool.

The database function in migration 048:
- is `SECURITY DEFINER`;
- checks only that `current_setting('app.tenant_id', true)` equals the caller-supplied tenant;
- accepts either `clean` or `rejected`;
- updates the row from `quarantined`;
- has EXECUTE granted to `infinyx_app`.

The function receives no digest, object key, byte size, scanner identity, scanner version, signature-database version, timestamp or attestation. It cannot prove which bytes were scanned. A direct SQL caller with the ordinary app credential can request a clean transition without invoking the scanner.

Additional lifecycle gap: object promotion occurs before the database transition. A database failure after promotion can leave a clean-directory object whose database row remains quarantined. Reads are gated by database state, which reduces exposure, but there is no durable reconciliation state or test proving recovery.

## 3. Buyer-receipt path — confirmed

File: `src/api/rinovyx-buyer-capability-router.ts`

The route:
1. Validates a bearer capability and stores the upload in quarantine.
2. Detects a limited file signature and scans the quarantined object.
3. Promotes the object to the clean directory after a clean verdict.
4. Calls `rinovyx_buyer_record_clean_receipt(...)` through the ordinary `pool.query` connection.

The database function in migration 049:
- is `SECURITY DEFINER`;
- accepts caller-supplied object key, SHA-256, MIME and byte size;
- creates the receipt with `upload_state='clean'`;
- inserts a `scan_clean` review event;
- grants EXECUTE to `infinyx_app`;
- is owned by `infinyx_rinovyx_buyer_executor`, which is created with `BYPASSRLS`.

The function does not verify a scanner-produced attestation or independently read the object. The caller can invoke it directly and manufacture a clean receipt record. This is a critical integrity defect because a false clean receipt enters the finance-review queue as if a scan had occurred.

The buyer executor's `BYPASSRLS` attribute also broadens the blast radius of any function defect. The current function may need cross-tenant capability lookup, but that does not justify broad bypass without a documented threat model, strict function-level authorization and dedicated privilege tests. Prefer narrowly scoped row access and avoid `BYPASSRLS` where feasible.

## 4. Test coverage limitation

The inspected route tests mock the scanner, storage and database pool. They verify route sequencing and fail-closed HTTP responses, but they do not prove:
- the ordinary app role cannot execute the clean-transition functions;
- direct INSERT/UPDATE cannot manufacture clean state;
- inherited role memberships do not grant forbidden access;
- the SECURITY DEFINER owners have only required privileges;
- RLS applies as intended under FORCE ROW LEVEL SECURITY;
- concurrent/replayed scanner callbacks are rejected;
- a digest mismatch or stale scanner verdict is rejected.

A passing route unit test is not evidence that the PostgreSQL trust boundary is secure.

The current `MalwareScanResult` contract and ClamAV adapter return only an engine label (`clamav`) and verdict/signature where applicable. They do not expose the clamd version, signature-database version/age, a signed result, or a digest of the exact bytes consumed. Therefore the current scanner interface cannot satisfy the freshness and byte-binding requirements above without an interface and service change. The product-image router tests currently cover rejection/disabled-storage paths; they do not exercise a successful upload or PostgreSQL privilege boundary. The buyer route's successful-upload test mocks the database result and scanner, so it likewise proves only orchestration, not database integrity.

## 5. Required implementation sequence

1. **Separate identities.** Keep the ordinary API role unable to execute verifier-only transitions. Use a dedicated isolated verifier identity or cryptographically signed attestation. Never put the verifier credential in the ordinary API process.
2. **Bind verdict to bytes.** Attestation must bind tenant, upload purpose, object key, SHA-256, byte size, detected MIME, scanner engine/version, signature database version, completion time, unique nonce/event ID and verifier identity.
3. **Verify atomically in PostgreSQL.** Lock the quarantined row; verify the attestation and exact metadata match; enforce freshness and single-use/replay protection; record immutable evidence; transition state in one transaction.
4. **Least privilege.** Reassess the buyer executor's `BYPASSRLS`; remove it unless a narrowly documented requirement is proven. Explicitly inspect role memberships, inherited grants, function ownership, PUBLIC privileges and default privileges.
5. **Repair lifecycle.** Add durable states/reconciliation for object promotion, database transition, retries, duplicate callbacks and orphaned objects. Never infer clean status from a storage-directory location.
6. **Add real PostgreSQL negative tests.** Run as the exact runtime roles on a disposable database containing the complete migration chain. Include direct SQL attempts, RLS, privilege inheritance, wrong tenant/object/digest/MIME/size/purpose, expired/stale attestations, replay and concurrency.
7. **Validate files beyond AV.** Add full decode/re-encode, metadata stripping, image pixel/decompression limits, PDF validation, quotas, rate limits, scanner freshness monitoring and backup/restore tests.

## 6. Database-environment limitation

The Neon branch `rinovyx-migration-audit-20261210` is an empty-schema audit branch. Its role/catalog observations are not a substitute for applying the candidate migrations to a disposable database with the complete schema. No migration was applied during this review. Consequently, effective privileges of the newly created executor roles and runtime role memberships remain unverified.

### Additional audit-branch role observation

A read-only catalog query on the empty Neon audit branch found the connected `rinovyx_app` role is not a least-privilege runtime fixture: it has LOGIN, `CREATEDB`, `CREATEROLE`, `REPLICATION` and `BYPASSRLS` (it is not marked SUPERUSER). This observation is specific to the Neon audit branch and must not be generalized to any deployed environment. It means the branch cannot be used to validate the intended app-role privilege boundary. Before a PostgreSQL security test is meaningful, provision a disposable database with separate runtime roles matching the intended deployment grants and inspect direct plus inherited memberships. No role was altered during this review.

## 7. Release and governance gates

- Keep migrations 048–050 and both upload routes blocked from activation until remediation is implemented.
- Do not renumber or rewrite migrations until the full migration lineage and any applied history are known.
- Resolve the cross-branch migration prefix collision with PR #180 before combining the branches.
- Run migration validation and negative PostgreSQL tests on a complete disposable fixture.
- No production/private-demo migration, role/grant change, live upload, merge, deployment or public release is authorized by this review.

**Final finding:** application-level scanning is present, but the database currently trusts the ordinary application credential to assert that scanning succeeded. The upload features are not release-safe in this state.
