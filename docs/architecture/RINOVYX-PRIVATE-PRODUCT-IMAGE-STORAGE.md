# RINOVYX Private Product Image Storage

## Scope

This implementation adds authenticated seller API support and a seller-panel upload/preview control for one private image per product. Product images are not yet exposed on the public storefront.

## API

- `POST /api/store/products/:productId/image?tenantId=...`
  - Requires the authenticated seller session, CSRF boundary, verified active tenant membership, and `product.update`.
  - Accepts raw request bodies only for `image/png`. JPEG and WebP remain readable only for legacy private assets and are not accepted for new uploads.
  - Request body is capped at 5 MiB. The server rejects unsupported content encodings and returns 413 for oversized requests.
  - The upload pipeline decodes only 8-bit, non-interlaced grayscale, grayscale+alpha, RGB, or RGBA PNGs. It rejects palette images, APNG, unknown critical chunks, invalid CRCs, malformed scanline filters, trailing bytes, decoded planes above 4 megapixels, and decompressed pixel data above 20 MiB.
  - PNG filters are reconstructed into pixel bytes and a new PNG is encoded from the decoded pixels. The output contains only `IHDR`, `IDAT`, and `IEND`; ancillary text, time, profile, and other metadata chunks are not copied.
  - The normalizer is implemented in application code and cannot be bypassed by an environment flag. The API still fails closed when private object storage is not configured and attested.
  - The browser never receives an upload URL. The server performs the short-lived signed PUT, then verifies object size and content type using a signed HEAD request.
  - Only after storage verification does the server commit tenant-bound metadata and a SHA-256 digest under forced PostgreSQL RLS.
  - Uploaded objects are written with private no-store cache metadata. Replacing an image commits the new object reference before attempting best-effort deletion of the previous private object.
- `GET /api/store/products/:productId/image?tenantId=...`
  - Requires `product.read` and active tenant authorization.
  - The server uses an internal 120-second signed GET, verifies the downloaded size, MIME signature, and SHA-256 digest against database metadata, then streams the bytes through the authenticated API with `Cache-Control: no-store`, `nosniff`, and same-origin resource policy. The signed storage URL is never returned to the browser.

## Seller panel

- The product list offers PNG-only upload with a 5 MiB client-side guard; the server remains authoritative for content signature, CRC, supported color type, scanline decoding, decoded pixel count, re-encoding, and metadata removal.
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

## Database controls

Migration 092 creates `rinovyx_private_product_images` with:
- A composite tenant/product foreign key.
- One image record per product.
- JPEG/PNG/WebP content-type allowlist.
- A 5 MiB metadata size ceiling and 32-byte SHA-256 constraint.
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
