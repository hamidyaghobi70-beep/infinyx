# RINOVYX Private Product Image Engine

## Scope and status

This branch implements the private product-image pipeline, authenticated seller API, and seller-panel upload/preview integration for one private image per product. Product images are not exposed by the public storefront.

The production decoder is Sharp/libvips, executed in a disposable child process. Source images are decoded, EXIF-oriented, resized within 2048 × 2048 without enlargement, and re-encoded as canonical WebP (quality 84). Source metadata is stripped by canonical re-encoding.

## Image processing contract

- Accepted source formats: JPEG, PNG, and WebP only. The declared content type must match the detected file format.
- Maximum request and decoded output size: 5 MiB.
- Maximum source dimensions: 10,000 × 10,000, with a 40-megapixel ceiling.
- Animated and multi-page images are rejected.
- JPEG dimensions, PNG chunk structure/CRC, and WebP RIFF/chunk structure are checked before native decoding. WebP parsing validates dimensions, alpha signaling, frame properties, chunk order, reserved bits, and animation flags.
- Native decoding and metadata parsing use a 15-second deadline. Production work runs in a killable child process; at most two image jobs are admitted concurrently per application process. A busy or timed-out worker returns a retryable 503 response.
- Output is re-read by the decoder and structurally validated as canonical WebP. Persisted dimensions, byte size, and SHA-256 are derived from the verified output bytes.
- The worker IPC boundary bounds and validates Base64 input/output and requires an acknowledgement before the child disconnects.

## Authenticated API

- `POST /api/store/products/:productId/image?tenantId=...`
  - Requires an authenticated seller session, the normal CSRF boundary, active tenant authorization, and `product.update`.
  - Accepts raw JPEG/PNG/WebP bodies only; request inflation is disabled and the body limit is 5 MiB.
  - Verifies that the product belongs to the active tenant and is not archived before processing.
  - The browser never receives an object-storage URL. The server performs a short-lived signed PUT with private no-store metadata, then verifies HEAD metadata and reads the exact object bytes back through a signed GET.
  - Before upload, the server registers a tenant-scoped cleanup intent. Only after storage readback, SHA-256, MIME, and canonical WebP checks succeed does the server transactionally update the image pointer and remove the upload intent.
  - Replacing an image queues the previous object for durable deletion in the same database transaction as the pointer update.
- `GET /api/store/products/:productId/image?tenantId=...`
  - Requires an authenticated seller session, active tenant authorization, and `product.read`.
  - Uses a short-lived internal signed GET; validates declared and actual byte lengths, content type, SHA-256, and canonical WebP structure before returning bytes.
  - Streams only through the authenticated API with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, a restrictive sandbox CSP, and same-origin resource policy. Provider URLs and object keys are not returned to the browser.

## Private object-storage configuration

Set the following values in the private staging/runtime environment:

- `RINOVYX_OBJECT_STORAGE_ENDPOINT` — HTTPS endpoint origin, without a path, query, or fragment.
- `RINOVYX_OBJECT_STORAGE_BUCKET` — private bucket name.
- `RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID`
- `RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY`
- `RINOVYX_OBJECT_STORAGE_REGION`
- `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true`

The confirmation flag is an operator rollout gate, not technical proof of the provider's bucket policy. The endpoint, credentials, region, and bucket are validated by the signer. Missing, partial, malformed, or unconfirmed configuration fails closed with HTTP 503. Credentials must never be committed to source control, test fixtures, or client code.

## Database isolation and cleanup lifecycle

- Migration 092 creates the private image metadata table with a composite tenant/product foreign key, one image per product, content-type and size constraints, SHA-256 validation, and forced tenant RLS.
- Migration 094 creates a separate forced-RLS cleanup outbox. New object uploads are registered as `uploading` with a 15-minute safety delay. Successful pointer commits remove the upload intent; interrupted uploads become eligible for cleanup after the delay.
- Migration 095 adds an invoker-context, tenant-RLS-respecting trigger that queues object cleanup when image metadata rows are deleted. The trigger does not perform provider I/O inside the database transaction.
- Replaced objects are queued transactionally with the new image pointer. Cleanup claims use row locks with `SKIP LOCKED`, a 60-second lease, bounded batches of five, and exponential retry backoff capped at one hour. Provider 404 is treated as already deleted.
- Cleanup is currently drained opportunistically during authenticated image-upload requests. There is no independent cross-tenant scheduled sweeper in this implementation; if a tenant makes no later image uploads, eligible cleanup rows can remain pending. Do not interpret the outbox as proof of provider-side deletion until a drain succeeds.

## Verification and release gates

Automated coverage includes unit tests for parser and canonical-output edge cases, real Sharp integration tests for JPEG/PNG/WebP conversion, alpha preservation, EXIF orientation and metadata stripping, oversized dimensions and truncated inputs, isolated-worker IPC and lifecycle tests, API upload/read tests, and PostgreSQL tenant-RLS integration tests.

The PostgreSQL RLS integration suite has verified the image upload/replace/read path and tenant isolation. CI also runs browser E2E and the isolated worker suite. A separate marketing PostgreSQL test failure is outside the image-engine scope and must not be changed as part of this work.

Still outstanding before provider-backed acceptance or release:

1. Run the live S3-compatible private-storage smoke against the actual staging bucket, including PUT, HEAD, signed GET, integrity checks, anonymous-read denial, and DELETE cleanup. This has not been verified by the skipped CI smoke job.
2. Independently inspect the actual bucket policy/ACL and confirm anonymous access is denied. The environment confirmation flag alone is insufficient.
3. Obtain an independent security review of the exact implementation and commit; a DeepSeek review has not yet been completed.
4. Decide and implement an authorized scheduled cleanup mechanism if unattended cleanup across inactive tenants is required. Do not bypass tenant isolation or introduce a cross-tenant service role without an explicit architecture/security review.
5. Keep public storefront image rendering, production activation, and public checkout closed until the existing release gates are satisfied.

No live database migration, provider bucket configuration, deployment, or public storefront activation is performed by this branch change.
