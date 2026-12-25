# RINOVYX V1 — Seller identity verification runbook

## Status and scope

This runbook describes the V1 manual identity-review control implemented by migration 167 and the authenticated platform endpoint:

- `POST /api/platform/seller-identity-verifications`
- Required permission: `platform.seller.identity.verify`
- Required fresh platform MFA: configured ACR/AMR, within the configured maximum age.
- The reviewer must be a different user from the seller.
- The database generates the opaque verification reference and records an append-only audit event.
- The seller identity evidence table is protected by forced RLS and an immutable update/delete trigger.

This is a manual review workflow, not an automated national identity/KYC integration. The endpoint must never be described as having independently verified a document merely because a seller supplied a reference or digest.

## Preconditions

1. Legal/privacy counsel has approved the applicable identity-check procedure and evidence retention basis.
2. The operator is an active platform staff account with the dedicated `platform_identity_verifier` permission assigned through the authorized platform-access process.
3. The operator has completed fresh MFA satisfying the platform policy.
4. The seller has an active owner/admin membership in the target tenant.
5. The reviewer has independently inspected the identity evidence through the separately approved, access-controlled review process and confirmed that the person is entitled to act for that seller account.
6. The evidence package has a controlled, opaque reference in the approved evidence system. The application stores only a SHA-256 digest; it does not store identity-document images, national ID numbers, or plaintext evidence.

## Review procedure

1. Open the seller's case in the approved evidence system. Do not request identity documents through ordinary chat, email, application logs, or this endpoint.
2. Verify the document and its authenticity using the approved manual procedure; check that the reviewed person matches the seller owner/admin record. Resolve discrepancies before proceeding.
3. Ensure the reviewer is not the seller being verified. Self-review is rejected by the database.
4. Obtain the opaque evidence-package reference from the approved evidence system. Compute the SHA-256 digest of that opaque reference using the approved local procedure. Do not hash a national ID number or other low-entropy personal identifier as a substitute.
5. In the authenticated platform operations interface, submit the tenant ID, seller user ID, and 64-character lowercase SHA-256 digest to the endpoint. Do not supply a caller-chosen verification reference; the server generates it.
6. Confirm the endpoint returns HTTP 201 and a server-generated verification reference. Record that reference in the controlled case record.
7. Confirm the corresponding `privileged.action` audit event exists before closing the review case.

## Failure handling

- HTTP 401: authenticate through the approved platform session.
- HTTP 403: refresh MFA or have platform access administration review the operator's role assignment.
- HTTP 404: do not disclose whether the tenant, seller, or permission exists; re-check the case through the authorized workflow.
- HTTP 409: a verification record already exists; investigate the existing case and do not bypass the uniqueness/audit controls.
- HTTP 503: stop and escalate. Do not insert directly into the verification table or call the database function using ad-hoc SQL.

## Data handling and prohibitions

- Never store raw identity documents, national ID numbers, birth dates, or document images in this application table, logs, audit metadata, chat, or issue comments.
- Never ask the seller to provide an identity-verification reference or digest.
- Never let the seller self-verify or let a reviewer verify their own account.
- Never update/delete identity evidence records or alter the audit trail.
- Do not use this manual review as a substitute for any statutory KYC, tax, licensing, or payment-provider requirement.
- If the approved evidence system or retention basis is unavailable, keep seller contract acceptance and money movement disabled.

## Acceptance and activation boundary

A verified identity record is only one prerequisite for seller deposit-terms acceptance. The seller must separately accept the exact published immutable contract version, the exact V10 commission policy, and a fresh consumed phone OTP proof. Phone OTP proves control of a phone number only; it is not legal identity verification.

The current seller and buyer legal texts remain drafts. No contract is published by this runbook. Until legal approval and a separately reviewed contract publication migration exist, the seller acceptance API must continue to fail closed with `seller_deposit_contract_not_published`.

This runbook does not authorize live payments, database migration on a live environment, merge, deployment, or public launch.
