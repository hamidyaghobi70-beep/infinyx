# RINOVYX Trusted Upload Boundary — Implementation Status

**Date:** 2026-12-10  
**Status:** Containment and API contract implemented on an isolated branch; trusted verifier service NOT implemented; uploads remain disabled.  
**Base candidate:** `07dac10fc03aa8f1d5b7829e9163a1d700cc6709`

## Changes in this branch

1. Product-image and buyer-receipt routes no longer call the database SECURITY DEFINER clean-transition functions through the ordinary API pool.
2. Both upload routes require an injected `RinovyxTrustedUploadProcessor`. If it is absent, they return HTTP 503 before accepting or storing upload bytes.
3. The processor contract accepts immutable object identity and metadata, not a caller-supplied clean verdict. The implementation must independently reopen the quarantined object, compute its digest, scan the exact bytes, record the verifier evidence using a dedicated database identity, and promote only after the trusted transition succeeds.
4. Migration 051 revokes EXECUTE on both clean-transition functions from PUBLIC and `infinyx_app`. It intentionally grants no replacement role because no separately authenticated scanner/verifier database identity has yet been provisioned.
5. API tests now assert the fail-closed behavior and prove that storage, scanner and ordinary DB access are not reached when the trusted processor is absent.
6. Buyer receipt upload now preserves the quarantined object after verifier handoff begins if the processor call fails or its response is lost. Because the database commit outcome is then ambiguous, deleting the object could destroy evidence already referenced by a committed receipt. The object is left for an explicit reconciliation/retention process; deterministic duplicate/not-found outcomes still follow their existing cleanup paths.

## Important non-claim

This branch does **not** deliver a working scanner/verifier service. The ClamAV adapter still returns a simple verdict and does not provide a signed attestation, scanner/signature-database freshness metadata, or a digest of the exact bytes consumed. The interface is a boundary contract only.

Consequently:
- Product-image and buyer-receipt upload remain unavailable by design.
- Do not configure a dummy processor or wrap the existing app-level scanner in an object that returns `clean`.
- Do not grant the ordinary API role membership in a scanner/verifier role.
- Do not re-grant EXECUTE on the two functions to `infinyx_app`.
- Do not promote objects based only on a ClamAV `OK` response from the ordinary API process.

## Remaining implementation requirements

1. Implement a separately deployed scanner/verifier worker with its own service identity and secret scope; the ordinary API process must not possess its database credential.
2. The worker must reopen the immutable quarantined object and compute SHA-256 itself. Bind tenant, upload ID/purpose, object key, digest, MIME, size, scanner engine/version, signature database version/age, scan time, verdict and unique one-use attestation ID.
3. Use a dedicated PostgreSQL LOGIN role for the worker, separate from the ordinary app role. The database transition must verify the authenticated database identity and validate the attestation/object binding atomically. A caller-controlled tenant setting is not verifier authentication.
4. Rework buyer receipt registration so the function owner does not need broad BYPASSRLS; test tenant isolation under FORCE ROW LEVEL SECURITY. Do not remove BYPASSRLS from the existing buyer executor until the cross-tenant capability lookup is redesigned and tested.
5. Add replay, stale-attestation, digest/object substitution, MIME/size mismatch, cross-tenant, concurrency, scanner outage, object-promotion failure and direct-SQL negative tests.
6. Run all migrations from empty PostgreSQL 17 and verify effective role memberships, function ACLs, function owners, search_path, table grants, RLS and migration ledger on the exact candidate SHA.
7. Run the full unit, integration and CI suite on the exact branch head.

## Release gate

This is a security containment patch, not feature completion. It may be reviewed independently, but must not be merged into a release or deployed until the trusted verifier service and PostgreSQL negative-test matrix are complete. No production database, merge, deployment or payment operation was performed by this work.

## Architecture decision record

The next implementation boundary is specified in
`docs/security/RINOVYX-TRUSTED-UPLOAD-VERIFIER-DESIGN-001.md`.

Key decisions:
- The verifier is a separate deployment process, not an in-process wrapper around ClamAV.
- Its PostgreSQL LOGIN role must be distinct from `infinyx_app` and must have NOBYPASSRLS.
- The current buyer capability flow must be redesigned so the existing BYPASSRLS buyer executor is not copied or exposed to the verifier.
- The verifier must derive evidence by reopening the immutable quarantine object and hashing/scanning those exact bytes.
- Database state transition and one-use attestation validation must be atomic; storage promotion requires explicit crash recovery.
- No verifier runtime, database role, queue migration, or secret has been created by this design step.

The design is a prerequisite for implementation and PostgreSQL test planning, not evidence that uploads are ready.

## Follow-up code review — buyer capability boundary

A focused review of the current buyer route found an additional blocker that must be resolved before a real verifier can be connected:

- The HTTP API currently passes `tokenHash` directly into `trustedProcessor.processBuyerReceipt(...)`. This means the future verifier contract would receive buyer capability material and would be responsible for resolving the checkout, contrary to the required split-process design.
- The verifier must not receive the buyer bearer token or its hash. The API/database capability-resolution step must validate expiry/revocation, lock the checkout and reserve a quarantined receipt, then return only opaque reservation/receipt identifiers plus the tenant derived by the database. The verifier completion operation receives that reservation ID and a one-use attestation; it does not receive the buyer token.
- Do not implement the worker against the current `BuyerReceiptScanInput.tokenHash` contract. Replace that contract only together with the capability reservation and completion functions, migration tests, and FORCE RLS negative tests.
- Until that redesign exists, receipt upload remains disabled even if a product-image verifier is later implemented.

This is a code-review finding, not a claim that a token has been exposed outside the current in-process API boundary. No credentials or production data were accessed.

## Follow-up containment — buyer capability material

A further fail-closed correction removes the buyer receipt processor contract from the API entirely:

- The receipt endpoint now returns HTTP 503 with `receipt_capability_redesign_required` for every syntactically valid capability, regardless of whether a media store or product-image verifier is configured.
- The route does not store receipt bytes, invoke a scanner, call a processor, or pass the buyer token/hash to another process.
- `RinovyxTrustedUploadProcessor` no longer exposes a buyer-receipt method. It is limited to the product-image boundary.
- Regression coverage asserts that even an injected trusted processor cannot receive buyer capability material and that receipt storage is not touched.

This is deliberate containment, not buyer receipt feature completion. Receipt uploads remain unavailable until the database-owned capability reservation/completion redesign, dedicated verifier identity, one-use attestation, RLS tests, and recovery workflow are implemented.

## Follow-up containment — verifier input minimization

The product-image processor contract now accepts only the opaque `imageId`. It no longer receives API-supplied tenant ID, object key, digest, MIME type or byte count. A real verifier must resolve the immutable upload record through its narrowly scoped database boundary, derive tenant/object metadata from trusted records, reopen the quarantine object, and independently calculate the evidence it attests to.

This narrows the API-to-verifier trust boundary but does not implement that database resolver or verifier. Product-image uploads remain disabled unless a separately deployed verifier is configured; no implementation may treat the API's pre-scan metadata as scan evidence.

## Buyer reservation design completion — 2026-12-10

- Expanded the verifier design with a concrete API capability-reservation and isolated verifier-completion transaction contract.
- The API reservation accepts only a token hash and opaque object/receipt identifiers, locks the matching checkout, derives tenant identity inside PostgreSQL, inserts a quarantined receipt only, and returns opaque reservation identifiers only.
- The verifier completion path authenticates exact `session_user`, resolves only the opaque reservation, checks immutable one-use attestation evidence, then changes scan state and appends the scan event atomically.
- Specified role-specific FORCE RLS lookup policies for the pre-tenant capability/reservation lookup, with ordinary tenant RLS after database-derived tenant resolution.
- Recorded that migration 049 currently assigns buyer functions to a NOLOGIN BYPASSRLS owner and that migration 047 status access inherits this owner. The redesign must replace both paths; merely adding a new verifier role is insufficient.
- This remains a design contract only. No new migration, role, credential, queue, worker, database operation, or upload activation was created. Migration-number reconciliation remains a prerequisite.

## PostgreSQL negative-privilege regression coverage — 2026-12-10

- Extended `test/security/postgres-rls.integration.test.ts` to inspect effective EXECUTE privileges for both trusted clean-state transition functions, including the inherited privileges of a test role that is a member of `infinyx_app`.
- Added direct SQL negative tests proving that the tenant application role cannot call either the product-image clean transition or buyer clean-receipt registration function.
- These tests run only against the disposable PostgreSQL integration database configured by CI. They do not connect to or modify a production database.
- Exact-head CI for the new test commit is pending; no pass is claimed until the PostgreSQL job completes.
