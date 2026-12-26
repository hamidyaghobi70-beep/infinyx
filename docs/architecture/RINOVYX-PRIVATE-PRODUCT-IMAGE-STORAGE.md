# RINOVYX Private Product Image Storage

## Scope

This implementation adds authenticated seller API support and a seller-panel upload/preview control for one private image per product. Public storefront image markup is emitted only when private object storage is configured and attested; the current staging environment has no storage credentials and therefore omits image elements.

## API

- `POST /api/store/products/:productId/image?tenantId=...`
  - Requires the authenticated seller session, CSRF boundary, verified active tenant membership, and `product.update`.
  - Accepts raw request bodies only for `image/png`. JPEG and WebP remain readable only for legacy private assets and are not accepted for new uploads.
  - Each individual image is limited to 10 MiB, and each store receives a separate aggregate 100 MiB allowance shared across all product images. Both limits are enforced by the server; PostgreSQL also enforces the per-file and aggregate limits. The request parser rejects bodies above 10 MiB, unsupported content encodings, and malformed content.
  - The upload pipeline decodes only 8-bit, non-interlaced grayscale, grayscale+alpha, RGB, or RGBA PNGs. It rejects palette images, APNG, unknown critical chunks, invalid CRCs, malformed scanline filters, trailing bytes, decoded planes above 4 megapixels, and decompressed pixel data above 20 MiB.
  - PNG filters are reconstructed into pixel bytes and a new PNG is encoded from the decoded pixels. The output contains only `IHDR`, `IDAT`, and `IEND`; ancillary text, time, profile, and other metadata chunks are not copied.
  - The normalizer is implemented in application code and cannot be bypassed by an environment flag. The API still fails closed when private object storage is not configured and attested.
  - The browser never receives an upload URL. The server performs the short-lived signed PUT, then verifies object size and content type using a signed HEAD request.
  - Only after storage verification does the server commit tenant-bound metadata and a SHA-256 digest under forced PostgreSQL RLS.
  - Uploaded objects are written with private no-store cache metadata. Replacing an image commits the new object reference and transactionally queues the previous unreferenced object for the isolated cleanup worker; it is not assumed to be deleted immediately.
- `GET /api/store/products/:productId/image?tenantId=...`
  - Requires `product.read` and active tenant authorization.
  - The server uses an internal 120-second signed GET, verifies the downloaded size, MIME signature, and SHA-256 digest against database metadata, then streams the bytes through the authenticated API with `Cache-Control: no-store`, `nosniff`, and same-origin resource policy. The signed storage URL is never returned to the browser.

## Seller panel

- The product list offers PNG-only upload with a 10 MiB maximum per image and a 100 MiB aggregate store quota. The server remains authoritative for content signature, CRC, supported color type, scanline decoding, decoded pixel count, re-encoding, metadata removal, per-file size, and aggregate tenant usage.
- Uploads use the authenticated same-origin API with the session CSRF token. The browser never receives a signed object-storage URL.
- The product list previews images through the authenticated same-origin read endpoint. Missing images and unavailable storage fail closed and do not expose object keys or provider URLs.
- Seller UI tests cover the accepted MIME types, size guard, CSRF header, private preview route, and explicit unavailable-storage messaging.

## Required runtime configuration

Set all five S3-compatible storage values in the private staging environment:

- `RINOVYX_OBJECT_STORAGE_ENDPOINT` — HTTPS endpoint origin, without a path, query, or fragment.
- `RINOVYX_OBJECT_STORAGE_BUCKET` — private bucket name.
- `RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID`
- `RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY`
- `RINOVYX_OBJECT_STORAGE_REGION`

After independently verifying that the bucket has no public access policy or public ACL, the operator must also set:

- `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true`

The confirmation flag is an operator rollout gate, not a technical proof of provider policy. Missing, partial, malformed, or unconfirmed configuration fails closed with HTTP 503. No credentials belong in source control, test fixtures, or client code. The code-level PNG normalizer is always applied and cannot be bypassed by a storage attestation.

## Per-store image quota\n\n- The individual file limit is 10,485,760 bytes (10 MiB). The separate aggregate limit is 104,857,600 bytes (100 MiB) per tenant across all product image rows. Five pilot stores therefore have a combined maximum allocation of 524,288,000 bytes (500 MiB).\n- Usage is calculated from normalized stored byte sizes, not the original browser file size. Replacing an image subtracts the previous asset size before adding the new one; deleting an image releases its usage through the existing metadata deletion path.\n- Upload transactions take a tenant-scoped PostgreSQL transaction advisory lock before reading aggregate usage and committing metadata. This serializes uploads to different products in the same store and prevents concurrent requests from exceeding the quota.\n- When the quota would be exceeded, the new private object is not referenced in the database; a durable cleanup intent is queued and the API returns `store_image_quota_exceeded`.\n\n## Database controls

Migration 092 creates `rinovyx_private_product_images` with:
- A composite tenant/product foreign key.
- One image record per product.
- JPEG/PNG/WebP content-type allowlist.
- A 10 MiB per-file constraint (migration 197), the 100 MiB metadata storage ceiling (migration 194), a separate 100 MiB aggregate per-tenant quota trigger (migration 195), and a durable `store_quota_exceeded` cleanup reason (migration 196). A 32-byte SHA-256 constraint is retained. Historical migration 092 remains immutable.
- Forced row-level security bound to `app.tenant_id`.
- No PUBLIC table privileges; the application role receives only SELECT, INSERT, and UPDATE.

## Release gates still outstanding

1. Complete independent security/privacy review of the constrained PNG decoder and its malformed, oversized-dimension, animation, and polyglot rejection tests before broad activation.
2. Run provider-backed private staging tests against the actual bucket, including PUT/HEAD/GET/DELETE, metadata consistency, timeout, retry, and cleanup behavior.
3. Independently inspect the bucket policy and verify anonymous access is denied.
4. Durable orphan-object cleanup is implemented by migration 187: replacement and product deletion enqueue jobs transactionally; failed uploads enqueue compensating cleanup; the isolated worker rechecks exact-key references, uses bounded leases/retries, and records terminal outcomes. The worker starts only when the private bucket is attested, all storage settings validate, and the dedicated financial-worker database connection is configured. Provider-backed staging verification remains outstanding.
5. Add authenticated image rendering to the published storefront only after the backend, decoder, and provider acceptance gates pass.
6. Keep production and public checkout closed until the existing RINOVYX release gates are satisfied.

No migration has been applied to any live database by this change, and no deployment or bucket configuration has been performed.


## Staging provider status — 2026-12-26

Neon Object Storage is enabled on the Frankfurt staging branch. The bucket `rinovyx-private-assets` exists and the provider reports its access level as `private`; the bucket is currently empty. The Render Blueprint declares the matching endpoint, bucket, and region, but no access key or secret has been issued or configured. The application confirmation gate remains `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=false`, so upload and download remain fail-closed.

Neon's Free plan includes 5 GB of Object Storage per project. This is compatible with the current 100 MiB per-store quota for the five-store pilot, subject to the project's network-transfer allowance. No credentials were issued and no live provider transfer was performed during this audit.

Before enabling storage, independently verify private access policy, issue a least-privilege storage credential, store its secrets in the runtime secret manager, and run real-bucket PUT/HEAD/GET/DELETE and anonymous-denial tests. Only then may the operator attestation flag be changed to `true`.
