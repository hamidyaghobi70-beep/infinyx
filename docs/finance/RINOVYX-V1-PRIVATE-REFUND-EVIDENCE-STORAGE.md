# RINOVYX V1 private refund evidence storage

Status: integrated with the Draft platform-finance workflow; exact-head CI and private-staging acceptance are required. This implementation does not authorize live-money activation.

## Storage contract

- Reuse the existing S3-compatible private object-storage configuration and signer.
- Refuse all operations unless every provider secret is configured and the operator attestation `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true` is present.
- Accept only PDF, JPEG, PNG and WebP signatures, up to 5 MiB. The declared media type must match the detected signature.
- Generate deterministic opaque server-side keys under `refund-evidence/{evidence-review-id}/{sha256}`; never accept a browser-supplied key or expose a signed provider URL. The deterministic key supports idempotent retries and exact database reconciliation after an uncertain commit.
- Proxy upload through the server, then require a successful HEAD with exact content length and media type before returning metadata.
- Calculate SHA-256 over the uploaded bytes. Readback is server-side, bounded, no-store and accepted only when both exact size and SHA-256 match.
- If upload or HEAD verification has an uncertain outcome, the storage helper does not delete the object. The caller holds the evidence-ID advisory lock, reconciles the exact object key against committed database evidence, and deletes only when the database proves the object is absent or unreferenced. A failed delete is durably inserted into migration 149's cleanup queue.

## Finance workflow integration

- The platform-finance router accepts evidence only through the authenticated, permission-checked manual refund workflow and requires fresh finance MFA before privileged actions.
- Evidence metadata is persisted through the database refund-evidence workflow. Completion and upload retries use one lock order: order row, tenant-scoped idempotency key, then deterministic evidence ID. Uncertain completion outcomes are reconciled under the evidence-ID advisory lock. Failed deletes are durably queued with attempt count, backoff, lease and last outcome; the isolated worker rechecks exact-key references under the same evidence-ID lock before each delete.
- The reviewer-only read route obtains metadata through a permission-checked database function, then retrieves and verifies the complete bytes server-side. Only after successful read and SHA-256/size verification does a separate database function append the evidence-view audit event; failed reads create no successful-view event.
- The route returns the evidence as a no-store attachment with `X-Content-Type-Options: nosniff`; object keys and signed storage URLs are not exposed to the browser.

## Security boundary

The storage helper itself does not authorize a finance actor, create a refund request, persist a database evidence record, or append `refund_completed`. The finance workflow performs platform permission checks, fresh MFA where required, refund/order association checks, and durable audit before exposing evidence or using it in a decision.

A successful upload proves only that bytes were stored and read back consistently. It does not prove that a bank transfer occurred or that the recipient account, amount, currency, or bank reference match. Completion remains blocked until a separately authorized reviewer checks independent recipient-side bank evidence and the database records that decision.

## Activation

No provider credentials are added to source control. The bucket must be private at the provider and independently inspected before setting the operator attestation in a private runtime. Missing configuration remains fail-closed. No production migration, deployment, live transfer, refund execution or production activation is authorized by this implementation.
