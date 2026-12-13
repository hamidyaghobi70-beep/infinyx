# RINOVYX V1 Product Image Decoder — Implementation Decision

Status: proposed implementation contract; no decoder dependency or activation is included in this document-only change.

## Decision

Use the maintained `sharp` package as the candidate trusted decoder/re-encoder, subject to the compatibility and CI gates below. Do not treat signature checks, PNG CRC validation, JPEG marker inspection, or WebP container inspection as equivalent to full decoding.

At review time, the upstream npm package reports sharp 0.35.6 and Node-API v9 support for Node.js >=20.9.0. The project's Node.js floor (>=22.12.0) is compatible at the runtime level. Upstream installation documentation explicitly warns that cross-platform npm lockfiles can encounter npm issue #4828 and that optional dependencies must be installed. Therefore runtime compatibility alone is not sufficient to approve the dependency.

References:
- https://www.npmjs.com/package/sharp
- https://sharp.pixelplumbing.com/install/
- https://sharp.pixelplumbing.com/api-constructor/
- https://sharp.pixelplumbing.com/api-output/

## Required processing contract

1. Preserve the existing request-body limit (5 MiB) and accepted upload input formats (JPEG, PNG, WebP). Reject unsupported declared media types before parsing.
2. Run decoding in a dedicated image-processing module, not inline in the HTTP router. Keep the existing authenticated tenant/product authorization before any object is persisted.
3. Configure strict decoder failure behavior (including warning-level decode failures), a 40-megapixel input-pixel ceiling, and a bounded processing timeout. Reject multi-page, animated, truncated, malformed, or unsupported input. Inspect decoder metadata and explicitly reject any input reporting more than one page/frame; do not assume configuring a one-page decode limit proves the source is non-animated.
4. Decode the entire input and re-encode pixels into one canonical WebP output. Apply EXIF orientation before resizing. Resize inside a 2048 × 2048 bounding box without enlargement; preserve aspect ratio and alpha. Do not copy EXIF, XMP, IPTC, comments, or arbitrary source metadata into the output.
5. Enforce an output-byte ceiling no greater than the existing 5 MiB storage limit. If the canonical output exceeds the limit, reject it; do not silently fall back to storing the original bytes.
6. Compute SHA-256, byte size, and content type from the canonical output bytes, not the untrusted upload. Store only canonical output bytes.
7. Keep private storage fail-closed. A successful decode must not imply that the bucket is private. Preserve authenticated reads, short-lived signed URLs, no-store response headers, tenant-scoped metadata, and the real-provider verification gate.
8. Bound concurrency and memory. Do not expose an unauthenticated image transform endpoint or allow callers to select arbitrary output formats, dimensions, quality, or decoder options.

## Migration and API implications

- Inspection of `migrations/092_rinovyx_private_product_images.cjs` confirms the existing content-type constraint already allows `image/webp`; canonical WebP storage does not require a database migration.
- The current upload route persists the original validated bytes and their detected input content type. The read route verifies stored size, content type, SHA-256, and container signature before returning bytes. Implementation must change the upload path so object bytes, HEAD verification, database metadata, API response, and read-back integrity all describe the canonical WebP output consistently.
- The upload endpoint may continue accepting JPEG, PNG, and WebP inputs, but its response and persisted metadata must describe the canonical WebP object.
- Existing historical JPEG/PNG/WebP objects must remain readable during the transition. Do not rewrite historical metadata or objects without verifying each corresponding stored object. Do not switch public storefront rendering on as part of this decoder work.

## Required tests and release gates

### Decoder unit tests
- Valid JPEG, PNG, and WebP inputs decode and produce valid canonical WebP.
- EXIF-rotated JPEG is oriented correctly.
- Transparent PNG/WebP retains alpha.
- Truncated JPEG, truncated PNG, invalid CRC, malformed WebP, empty input, and random bytes are rejected.
- Animated/multi-frame inputs are rejected based on inspected source metadata; test GIF-like/multi-page rejection where supported by the decoder even though GIF is not an accepted upload type.
- Inputs above 40 megapixels and inputs above 5 MiB are rejected before expensive processing.
- Appended HTML/script/polyglot payload is never retained in output; output must be independently decodable WebP and contain only re-encoded pixels.
- Metadata containing GPS, comments, and arbitrary EXIF/XMP is absent from output.
- Output over the configured byte ceiling is rejected.
- Decoder timeout/failure maps to a safe client error and never stores source bytes.

### API and storage integration tests
- The current store-router tests cover authentication, media-type rejection, size limits, malformed PNG/CRC rejection, and fail-closed storage configuration. They do not exercise a successful upload/read round trip or a real object-storage provider; add dedicated positive-path integration tests rather than treating the current negative-path tests as decoder/storage validation.
- Unauthorized and cross-tenant upload/read attempts remain denied.
- Product authorization is rechecked before metadata commit.
- Storage upload, HEAD verification, read-back size/type/hash verification, cleanup after DB failure, and old-object replacement behavior remain correct.
- Anonymous bucket access is denied by a real provider test; signed URLs expire as configured.
- Cache policy is private/no-store and no public object URL or key is returned to the browser.

### CI and dependency gates
- Pin the exact sharp version and commit the complete lockfile generated by the supported npm version.
- Verify optional platform packages are represented in the lockfile and are not omitted by install flags.
- Run `npm ci`, typecheck, unit tests, and an actual decode/re-encode smoke test on every supported Node version and OS in the existing matrix (Node 22/24; Ubuntu, macOS, Windows).
- Inspect install logs for optional-dependency skips; do not suppress install failures.
- Run the dependency/security audit after adding the native package and its platform packages.
- Verify the production host's OS, architecture, and libc are supported by the selected sharp prebuilt binary before enabling image uploads there.

## Activation rule

Keep image upload unavailable for broad pilot activation until all decoder tests, cross-platform installation checks, real private-provider tests, and security review pass. This work does not authorize public storefront image delivery, bucket-policy changes, production secret changes, deployment, or PR246 merge.

## Explicit non-goals

No image editing UI, image generation, public image CDN, bulk image processing, background job system, extra media formats, or additional product scope is introduced for V1.
