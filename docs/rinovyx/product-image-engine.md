# RINOVYX Product Image Engine

## Purpose and scope

This module canonicalizes seller-uploaded product images before they enter private object storage. It is intentionally limited to the product-image upload/read path; it does not implement bulk media, public CDN delivery, background image jobs, or marketing-agent behavior.

## Processing contract

1. Authenticate the seller and authorize the product update in the selected tenant.
2. Accept only JPEG, PNG, or WebP input with a maximum body size of 5 MiB. The route checks the declared MIME type against file signatures and validates container structure before native decoding. WebP source validation permits structurally valid ICC, EXIF, and XMP metadata chunks while rejecting animation, unknown chunks, malformed RIFF boundaries, invalid core-chunk ordering, reserved bits, invalid or empty ALPH compression payloads, non-display VP8 interframes, reserved VP8 profile versions, first-partition lengths that exceed the frame payload, inconsistent metadata/alpha flags, and mismatches between VP8X canvas dimensions and the embedded VP8/VP8L frame dimensions; metadata is stripped during canonical re-encoding.
3. Decode with the exact `sharp@0.35.6` dependency, a 40-megapixel ceiling, 10,000-pixel source dimension ceiling, and a 15-second parent-process deadline (`libvipsTimeoutMs`) enforced around a disposable child process. Its timer starts before worker launch and covers worker startup, metadata inspection, native decode/encode, and IPC; as with Node.js timers generally, callback execution is subject to parent event-loop scheduling.
4. Reject unsupported, malformed, truncated, animated, multi-page, or oversized images. Apply EXIF orientation, resize inside 2048×2048 without upscaling, preserve alpha, and encode canonical WebP at quality 84 / effort 5. Output is capped at 5 MiB; source metadata is not copied.
5. Production decoding runs in a disposable Node child process. At most two workers may be active per application process; excess requests receive HTTP 503 with `Retry-After`. When the deadline callback runs, the parent sends a forceful process-termination request; the worker also exits if its parent IPC channel disappears, preventing orphaned native decoding. The capacity slot is retained until the child emits its actual process-close event.
6. Upload the canonical bytes to private S3-compatible object storage using a short-lived, object-specific signed URL.
7. Verify the provider's HEAD response, then GET the object back and compare content length, content type, complete canonical WebP RIFF/chunk structure, and SHA-256 against the canonical in-memory result. The shared validator enforces exact RIFF length, complete padded chunk boundaries with zero-valued RIFF padding, a single VP8/VP8L image bitstream, and the metadata-free, non-animated canonical chunk profile; the same check runs on the authenticated image read path.
8. Only after successful readback, commit the tenant-scoped image metadata. Before uploading, persist a delayed tenant-scoped cleanup intent for the new object key. Commit the new image pointer, remove its upload intent, and enqueue the previous object key in the same database transaction. A bounded cleanup batch then claims due intents with `FOR UPDATE SKIP LOCKED` leases and deletes objects outside the transaction. If deletion fails, the intent is rescheduled with bounded exponential backoff; expired leases are reclaimable. If upload/readback fails, the new object intent is made immediately eligible for cleanup while the previous pointer remains unchanged.
9. Authenticated image reads re-check provider metadata, bounded body size, image signature, and stored SHA-256 before returning bytes with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, CSP sandbox, and same-origin resource policy.

## Object cleanup lifecycle

Migration 094 adds a tenant-RLS-protected cleanup outbox independent of the product foreign key. Migration 095 adds an `AFTER DELETE` trigger on image metadata, so a hard product deletion that cascades to its image row also enqueues the private object for cleanup in the same database transaction. The trigger runs with the caller's tenant context and does not use `SECURITY DEFINER`; an RLS mismatch fails the delete rather than silently losing the cleanup intent. New uploads are first recorded as `uploading` with a 15-minute safety delay; successful pointer commit removes that intent, while interrupted uploads become eligible after the delay. Replaced objects are enqueued transactionally with the pointer change. The authenticated image-upload path opportunistically drains up to five due entries per request. Each claim has a 60-second lease; failed provider deletes are retried with exponential backoff capped at one hour, and a provider 404 is treated as the desired already-absent state. This is a durable, bounded retry queue, not yet an independent scheduled sweeper: if a tenant has no subsequent image writes, pending cleanup remains queued until a later image upload triggers a drain.

## Runtime configuration

The private storage adapter reads these environment variables:

- `RINOVYX_OBJECT_STORAGE_ENDPOINT`: HTTPS S3-compatible endpoint origin; no path, query, or fragment.
- `RINOVYX_OBJECT_STORAGE_BUCKET`: private bucket name.
- `RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID`
- `RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY`
- `RINOVYX_OBJECT_STORAGE_REGION`
- `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED`: must equal `true` only after an operator has verified that anonymous public reads are blocked and the bucket is private.

If any required storage setting is missing, the endpoint fails closed with service unavailable. Never place credentials in source control, client-side configuration, logs, or pull-request comments.

## Operational protections and scaling

- Upload rate limit: 10 requests per authenticated user per minute, enforced by the shared PostgreSQL `PostgresRateLimitStore` across application instances. Only HMAC-SHA-256 digests of limiter keys are persisted; the 32-byte `RATE_LIMIT_HASH_KEY_BASE64` runtime secret is required by the authenticated router and is never optional on the production route path. The database counter uses atomic upserts, so multiple app instances share one per-user fixed window. Migration `096` revokes `PUBLIC` access and grants only the required counter-table DML privileges to `infinyx_app`; the shared counter table is global rather than tenant-scoped, and contains only keyed digests.
- Decoder concurrency: 2 isolated child processes per application process; the engine rejects excess work instead of queueing unbounded image buffers. Each worker receives a minimal environment allowlist (runtime/library path variables only; application database and object-storage secrets are not inherited) and sets `VIPS_CONCURRENCY=1` to avoid multiplying libvips thread fan-out.
- The production path uses process isolation so a deadline can terminate the entire native decoder process. The worker launcher prefers the worker artifact colocated with the compiled engine and falls back to `dist/rinovyx/images/product-image-worker.js` when the engine is loaded from TypeScript source in tests. Both IPC directions enforce a 5 MiB decoded-byte ceiling and a corresponding encoded-length ceiling before allocating or parsing payloads. Base64 syntax checks use a linear character-class/padding validator, explicit four-character alignment, and canonical decode/re-encode equality; they avoid repeated-group regular expressions that can overflow the stack on large bounded strings. The parent also checks the complete WebP container and bounded dimensions, acknowledges the response before allowing the worker to disconnect, then waits for the OS process-close event. This is termination isolation, not an OS security sandbox: the worker still runs under the application OS identity and must not be treated as a separate trust domain. The injected codec parameter exists only as a deterministic test seam; native-codec unit tests using that seam do not exercise process isolation.
- Decoder concurrency remains process-local (two child processes per application instance), while upload throttling is cluster-wide through PostgreSQL. The shared store is backed by the existing `api_rate_limit_counters` table and the existing 32-byte HMAC key; a missing/invalid key fails router construction rather than silently falling back to an in-memory limiter.
- Provider requests use short-lived signatures, HTTPS, redirect rejection, and request timeouts.
- Sharp's own `timeout({ seconds })` remains a secondary native-processing safeguard; its documented clock excludes time waiting for a libuv worker, and `metadata()` is a separate header-only operation. The parent process therefore supervises an end-to-end timer and kills the disposable child when that timer fires. This is not a real-time guarantee if the parent event loop itself is blocked. The parent retains the concurrency slot until the operating system reports the child process closed; a Promise timeout alone never releases capacity.
- Object keys are generated server-side and are never accepted from the seller.
- Private image bytes and signed object URLs are not returned in API metadata.

## Verification

Run `npm run test:rinovyx-image-postgres` to execute the focused private-image PostgreSQL integration subset against a disposable database. CI runs this focused check before the broader PostgreSQL RLS suite, so image-engine database coverage remains independently visible when an unrelated integration fails.

The repository CI covers deterministic policy tests, native Sharp tests (JPEG/PNG/WebP, EXIF orientation, alpha preservation, metadata stripping, truncation and pixel ceiling), production child-process worker integration (canonical output, malformed and non-canonical Base64 IPC input, oversized IPC input, exact decoded-byte boundary, parent-disconnect cleanup, slot release and two-worker admission limit), API upload tests, and PostgreSQL tenant-isolation / upload-replace-readback / corruption-cleanup / rate-limit tests.

The main CI storage tests use a controlled S3-compatible storage double. The optional CI job `RINOVYX Live Private Object Storage Smoke` runs `scripts/check-rinovyx-private-image-storage.mjs` when all five provider credentials and the `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true` repository secret are configured. It uploads a random temporary WebP object, verifies signed PUT/HEAD/GET and SHA-256, confirms that an anonymous GET is denied, and deletes the temporary object. If any setting or the explicit confirmation is absent, the job summary reports **NOT VERIFIED**; a successful skipped job is not evidence of live-provider verification.

Before production enablement, require a successful live-provider smoke and verify the provider's bucket privacy controls. The private-bucket confirmation flag must not be enabled merely because signed URLs work.

## Maintainer handoff review — 2026-12-16

The original implementation owner is no longer actively maintaining this branch. The current handoff keeps the existing implementation and requires a new maintainer to own the remaining operational gates.

Latest reviewed head: `a95acd3a7ec70134d6a02e0c93513f28c11c927c`.

Evidence observed on that head:
- Windows, macOS, and Ubuntu verification passed on Node.js 22 and 24.
- The live private object-storage smoke check passed, including signed upload, HEAD, signed GET, byte-for-byte SHA-256 verification, anonymous-read denial, and temporary-object deletion.
- The focused image-engine PostgreSQL integration and RTL browser E2E checks passed.
- The broader PostgreSQL RLS workflow still fails in the unrelated marketing integration test: `test/integration/rinovyx-marketing-postgres.integration.test.ts`, where campaign creation expected HTTP 201 and received HTTP 400. This failure must be tracked separately and must not be attributed to the image engine without evidence.
- The external Workers Builds check failed; it is not evidence of an image-engine defect and is not part of this engine's acceptance criteria.

Handoff gaps:
- There is no independent scheduled cleanup sweeper. The durable cleanup outbox is drained opportunistically by image-upload requests; tenants with no later image writes can retain pending cleanup intents indefinitely.
- The worker is process-isolated for native decoder termination, but it is not an OS security sandbox and runs under the application identity.
- Decoder concurrency is bounded per application process, not globally across replicas.
- A second-party security review and operational ownership for cleanup monitoring/retries are still required.

Do not enable public product-image delivery or merge this PR solely because the live storage smoke check passed. Preserve private authenticated reads and require the release gates below.

## Release gates

- Independent second-party security review of the decoder, Sharp native dependency, and upload boundary.
- Live provider verification with the deployment endpoint and credentials.
- Repository-wide PostgreSQL CI green, or documented disposition of unrelated failures.
- Engineering sign-off and explicit founder approval before merge or deployment.


## Evidence reconciliation — 2026-12-16

The handoff note above records a successful live private-storage smoke on head `a95acd3a7ec70134d6a02e0c93513f28c11c927c`. The pull-request verification section separately records that the smoke was skipped / not verified on `fa65a62e452b49642458180e139ada191bd33ba6` because provider credentials and explicit private-bucket confirmation were absent. These are different commits and must not be conflated.

For the current reviewed head `842df65eff42f4da4aa6ecc4926d35967430546f`, the CI run `49877318232` was queued at the time of this update; Browser E2E run `49877318148` completed successfully. Neither fact establishes a successful live-provider smoke on the current head. Until a run for the current implementation explicitly executes the provider smoke and records PASS, live provider verification remains an outstanding release gate. The operator confirmation flag alone is not evidence of bucket privacy.

The cleanup outbox remains tenant-RLS scoped. The existing authenticated upload path drains only within the active tenant context. Do not introduce a cross-tenant sweeper using the application role or a broad table scan. A future scheduled worker requires a separately reviewed, least-privilege database contract for claiming and finalizing bounded work, including tenant authorization, lease ownership, retry/dead-letter behavior, and auditable failure handling. No such worker is implemented or enabled by this PR.


### Cleanup worker design constraints from code review

The current drain implementation claims at most five rows for the authenticated tenant with `FOR UPDATE SKIP LOCKED`, assigns one lease token, performs provider deletion outside the transaction, and finalizes only rows still carrying that token. Provider 404 is treated as success, so a crash after deletion but before finalization is recoverable by retry. Provider calls are bounded by a 10-second abort timeout while the lease is 60 seconds.

The current schema and implementation do **not** provide a terminal dead-letter state, queue-age/backlog metrics, stale-lease alerts, or a dedicated system maintenance identity. Failed attempts remain retryable with backoff capped at one hour; the attempts counter is bounded by its schema but does not itself quarantine poison rows. Cleanup is currently authorized through a seller principal with `product.update`, which is appropriate only for request-triggered cleanup in that seller's tenant and must not be reused as a scheduled system identity.

A scheduled worker is blocked until the following are designed and tested together:

1. A distinct, non-human maintenance principal/capability such as `image_cleanup.run`; it must not impersonate a seller or inherit broad seller permissions.
2. A reviewed tenant-discovery mechanism and one-tenant-at-a-time transaction context. The worker must not enumerate or mutate cleanup rows through a global application-role query, disable RLS, or rely on `BYPASSRLS`.
3. Database privileges limited to the cleanup lifecycle operations; no access to product, order, customer, or image metadata beyond what the cleanup protocol strictly needs.
4. Claim/finalize operations that require the tenant context and a matching lease token, use bounded batches, and remain idempotent under worker restart and multiple replicas.
5. Explicit poison-row/dead-letter handling, bounded retry policy, retention, metrics for due backlog/oldest age/retry count/stale leases, and alerts for permanent failures.
6. Integration tests for cross-tenant denial, tenant-context absence, lease expiry/reclaim, duplicate workers, delete-before-finalize crash, provider 404, timeout, permanent provider errors, and dead-letter transitions.

Until these prerequisites have an independently reviewed implementation and evidence, retain opportunistic tenant-scoped draining and do not activate a scheduled worker.


## Core lifecycle boundary — maintainer review

The image engine currently owns no persistent background worker, scheduler, queue consumer, or open storage connection. Each decoder child is created for one request, has a parent-supervised 15-second deadline, and releases its process-local capacity slot only after the operating system reports the child `close` event. The child exits when its IPC parent disconnects before the response/acknowledgement protocol completes.

The host lifecycle is therefore the correct owner; this PR must not create a second Core instance or register a permanent image worker. The existing server runtime initializes and starts Core before listening, stops accepting HTTP work and drains/closes the HTTP server before calling `core.stop()`, and the composition root registers the PostgreSQL pool for Core-owned shutdown after request draining. The shared shutdown budget is 30 seconds.

Lifecycle acceptance remains conditional on tests proving that an in-flight image request settles during normal HTTP drain, a decoder timeout kills the child and releases capacity only on process close, and forced HTTP drain/parent termination causes the child to exit through IPC disconnect. If a future scheduled cleanup worker is introduced, it must be a separately designed Core lifecycle module with explicit start, bounded stop/drain, and least-privilege tenant maintenance capability; it must not be added as an unowned timer in the API router.
