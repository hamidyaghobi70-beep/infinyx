# RINOVYX Scanner Attestation and Privileged Transition Boundary

**Status:** Design specification for review; not an implementation or activation authorization.  
**Applies to:** Product-image scan transition (migration 048) and buyer-receipt clean registration (migration 049).

## Current code-level defect

At the audited buyer-checkout candidate:

- `rinovyx_transition_product_image_scan(text, uuid, varchar)` is SECURITY DEFINER and its EXECUTE privilege is granted to `infinyx_app`.
- `rinovyx_buyer_record_clean_receipt(...)` is SECURITY DEFINER and its EXECUTE privilege is granted to `infinyx_app`.
- The receipt function accepts caller-supplied object key, digest, MIME and size, then inserts the receipt with `upload_state='clean'` and writes a `scan_clean` review event. The SQL function itself does not verify a scanner attestation bound to the uploaded bytes.
- The buyer executor owner role is created with BYPASSRLS. That is broader than the function's stated purpose and requires explicit justification or removal.

An application credential that can invoke these functions can assert the trusted transition without the database independently proving that the designated scanner inspected the exact immutable object. Route-level scanning does not close this database authorization gap if the same app credential can call the SECURITY DEFINER function directly.

## Required trust model

1. **Quarantine is the only initial state.** An uploaded object is immutable, private and inaccessible for buyer/merchant use until its scan result is accepted. Any scanner timeout, unsupported format, size mismatch, parse failure or infrastructure error leaves it quarantined.
2. **Separate service identity.** The application role must not have EXECUTE on any function that can set a clean state or emit a `scan_clean` event. A distinct scanner service connects with its own database identity and secret, unavailable to the ordinary API process.
3. **Database identity check.** Privileged transition functions must verify `session_user` against the dedicated scanner login identity. Do not rely on `current_user` inside SECURITY DEFINER, because it becomes the function owner. A caller-controlled tenant GUC is not proof of scanner identity.
4. **Least privilege.** Function-owner roles are NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION and NOBYPASSRLS unless a documented, tested requirement proves otherwise. Prefer explicit row policies and narrowly scoped table/column grants over BYPASSRLS. The scanner login receives only EXECUTE on the exact scanner transition functions and no direct table writes.
5. **Object binding.** The scanner must read the exact quarantined object from private storage and compute its digest itself. The accepted transition binds tenant, object key, digest, detected MIME, byte size, scanner engine/version, scan timestamp, verdict, and a unique attestation/event ID. The function compares these values with the immutable upload record; it must not trust metadata supplied only by the API.
6. **Replay and substitution resistance.** Attestations are one-time, expiry-bounded and tied to a unique upload ID plus digest. A repeated attestation, changed object key, changed digest, cross-tenant object, or stale scan must fail without changing state.
7. **Fail closed.** Only a verified clean verdict transitions to clean. Rejected verdicts move to a rejected state through a separately constrained transition. Unknown, unavailable or malformed results never default to clean.
8. **Finance remains separate.** A clean scan means only that the file passed malware/content scanning. It is not proof of payment, receipt authenticity, finance verification, order completion, or commission eligibility.

## Required database and service changes before activation

- Revoke EXECUTE on the two clean-transition functions from PUBLIC and `infinyx_app`; do not add application-role membership in the scanner role.
- Introduce a dedicated scanner login identity and a NOLOGIN function-owner role. Grant the login only the exact function EXECUTE privilege. Store its credential only in the scanner service secret scope.
- Add explicit `session_user` checks in both functions. Use an attestation record with a unique nonce/ID and immutable digest/object metadata, or another independently verifiable mechanism approved by security review.
- Remove BYPASSRLS from the buyer executor role unless a written RLS analysis and negative tests demonstrate it is essential. Do not grant scanner identity general SELECT/INSERT/UPDATE on application tables.
- Revoke function EXECUTE from PUBLIC explicitly, set a fixed safe search_path, schema-qualify referenced objects, and ensure no untrusted role has CREATE on any schema in that path.
- Keep storage objects private. The API must not expose a clean file reference until the database transition succeeds.
- Keep scan state and finance review state as separate state machines.

## Mandatory negative and positive tests

Run on a disposable PostgreSQL 17 database with separate migration-owner, ordinary app, scanner-service and finance-review identities:

- App role direct EXECUTE on both privileged functions is denied.
- App role cannot SET ROLE to, inherit, or assume the scanner identity.
- Scanner identity can invoke only the intended transition functions and cannot directly mutate receipt/image tables.
- A clean transition without an attestation is denied.
- A valid attestation for the exact object and digest succeeds exactly once.
- Wrong digest, changed object key, changed tenant, wrong MIME/size, expired attestation, replayed nonce and duplicate scan event are rejected.
- Scanner timeout, storage outage, malformed file and unknown verdict leave the record quarantined.
- Rejected verdict cannot become clean without a new valid upload and scan.
- App cannot forge `scan_clean` review events or change scan status directly.
- Buyer token cannot read another tenant's checkout or receipt.
- Finance review functions remain inaccessible to buyer and scanner identities; finance verification does not become implicit from a clean scan.
- Catalog assertions verify role attributes, role memberships, function owners, EXECUTE grants, table grants, RLS and FORCE RLS settings after migrations.

## Release gate

Do not enable upload routes, clean-state transitions, buyer checkout or finance review until all tests pass on the exact integrated candidate SHA. A green unit test suite alone is insufficient. No migration should be renumbered or edited after it has been applied in a shared environment; use a forward-only corrective migration if that ever occurs.
