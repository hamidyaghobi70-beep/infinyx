# RINOVYX Private Media Staging Runbook

**Status:** DRAFT — NOT APPROVED  
**Scope:** Seller product images and buyer payment receipts  
**Date:** 2026-12-09

## Runtime contract

The media API remains unavailable unless all of the following are configured:

- `RINOVYX_AUTHENTICATED_API_ENABLED=true`
- `RINOVYX_MEDIA_ROOT` is an absolute path on a dedicated private persistent volume.
- `RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED=true` is set only after the operator has verified persistence across restarts, private access, encryption at rest, backup/restore, filesystem ownership and single-writer behavior.
- `RINOVYX_CLAMAV_HOST` and `RINOVYX_CLAMAV_PORT` identify a private ClamAV daemon reachable from the application.
- The application performs a zero-byte INSTREAM health probe before opening the listener. If the probe does not return a clean verdict, startup fails.

For the current Private Staging contract, the media root must be under the persistent `/data` mount. Example values (not provisioned by this change):

```dotenv
RINOVYX_MEDIA_ROOT=/data/rinovyx-media
RINOVYX_MEDIA_DURABLE_VOLUME_CONFIRMED=true
RINOVYX_CLAMAV_HOST=clamav
RINOVYX_CLAMAV_PORT=3310
```

Do not set the confirmation flag merely to bypass the startup gate. Confirm the hosting provider's actual disk guarantees first.

## File handling

- Only server-generated UUID object keys are used; client filenames and paths are ignored.
- Files are streamed into a private quarantine directory with owner-only permissions.
- Product images accept JPEG, PNG and WebP. Buyer receipts accept JPEG, PNG and PDF.
- The current maximum file size is 10 MiB.
- File signatures are checked server-side and every file must receive an explicit ClamAV clean verdict.
- Only clean objects are promoted to the private clean area and exposed through authenticated routes.
- Uploads fail closed when storage or the scanner is unavailable.
- Product images are visible only inside the authenticated seller panel. Buyer receipts are accessible only to authorized platform finance staff.

## Required verification before staging activation

1. Confirm the managed host's persistent-volume behavior, encryption, backups, restore procedure, access controls and single-writer semantics.
2. Deploy ClamAV on a private network and verify its health, update process and signature freshness monitoring.
3. Apply migrations 048–050 only in an authorized non-production database.
4. Verify private-volume permissions are owner-only and the root is outside the public web directory.
5. Run the full test suite and migration checks; this PR has not yet received a verified CI result.
6. Test clean, infected, malformed, oversized, interrupted and scanner-unavailable uploads.
7. Test finance queue separation, MFA step-up, reviewer/tenant conflict, rejection reason visibility and buyer resubmission.
8. Define per-tenant storage quotas, image dimension limits, EXIF policy, retention, deletion and backup lifecycle before accepting real user uploads.

## Known implementation gaps — activation remains blocked

The current adapter and API are a foundation, not a complete production media pipeline:

- The image/receipt MIME checks inspect only a short file signature. They do not fully decode or re-encode image data, normalize orientation, strip EXIF/metadata, or enforce width, height, total-pixel and decompression limits.
- ClamAV clean verdicts are required, but the startup probe alone does not prove signature freshness. A monitored freshness/availability policy and an operational alert are still required.
- Per-tenant byte/file quotas, upload rate limits, retention schedules, deletion requests, orphan reconciliation, interrupted-promotion recovery and tested restore procedures are not implemented.
- A scanner timeout/unavailable response must never promote an object. Quarantined leftovers need a bounded, auditable cleanup/reconciliation job before activation.
- The filesystem adapter relies on POSIX owner-only permissions and deliberately fails closed on Windows; its current supported target is a verified Linux private-volume runtime. Windows filesystem behavior is not accepted as a secure deployment target.
- The current buyer receipt database function trusts the authenticated application route to call it only after a successful scanner verdict. Before live buyer receipts, add a verifiable scanner attestation or otherwise ensure untrusted application callers cannot manufacture a `clean` receipt record by invoking the database function directly.
- The buyer-payment review path still needs immutable, evidence-backed `received_at` and derived `settlement_due_at = received_at + 24 hours`. Receipt review time is not a substitute for the actual verified payment-received time.
- Migration numbers 047–050 conflict with the OFG-02 and subscription migration stacks. Do not renumber or execute them until the shared migration chain is reconciled and explicitly authorized.

## Supported platform boundary

The filesystem adapter is intentionally unavailable on Windows because the current implementation cannot prove owner-only ACLs there. Private staging must use a Linux host with a dedicated, durable private volume and verified permissions. This restriction is a security boundary, not a temporary test workaround.

## Explicit non-authorization

This runbook does not authorize provider provisioning, migration execution, external service activation, live buyer receipts, finance operations, public image publishing, production deployment or AI Photo Studio activation. Production activation requires separate Founder approval and a separately verified hosting/security configuration.
