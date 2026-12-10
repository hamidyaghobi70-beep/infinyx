# RINOVYX — Product Image Management & AI Photo Studio

- Document ID: RVX-PROD-IMG-001
- Version: 0.1.2
- Status: DRAFT — NOT APPROVED
- Scope: RINOVYX V0.1 product-media management and optional paid AI image processing
- Architecture: provider-independent module inside the Modular Monolith; isolated asynchronous worker boundary

## 1. Product decisions already established

1. Product image uploads are not unlimited free storage. Availability and any included allowance are subject to the current plan entitlement, explicit per-file/per-product/storage quotas, and published security limits. Exact numeric quotas and any separate fees remain unapproved and must not be inferred. Uploading an image never consumes AI processing credits.
2. The current Free plan allows up to **3 simultaneously active products**. This is a concurrent capacity limit, not a lifetime upload count; paid-plan capacity remains governed by the approved catalog and is not activated until entitlements and checkout are complete.
3. The seller independently chooses which product to archive or delete when making room for another product. RINOVYX does not choose products for the seller. Archiving/deleting a product frees one active-product slot; restoring an archived product is subject to the same active-capacity check.
4. AI Photo Studio processing is paid from the first processing. There are no free AI image runs, introductory image credits, or three-image trial allowance.
5. Proposed credit bundles are **20, 100, 300, and 500 successful processing units**. Their prices are not set by this document and must be calculated from verified operating costs and an approved margin before sales are enabled.
6. A customer credit is consumed only after a valid AI result has been successfully generated, validated, and made available to the seller. Uploading an image, queuing a job, a provider timeout, a failed job, or an invalid output does not consume a credit.
7. The original uploaded image must remain preserved. AI-generated or edited images are separate output assets.
8. The seller must review and explicitly approve an AI output before it can become the published product image.

These rules are product constraints. This document does not authorize charging, payment collection, provider activation, migration execution, merge, deployment, or pilot activation.

## 2. Purpose and boundaries

The module provides secure product-image upload, storage, versioning, and optional AI-assisted image preparation. It is a supporting product-media capability, not a dependency of order creation, payment, settlement, customer support, or other critical sales operations.

The module must:
- accept and manage original product images without an AI charge;
- preserve originals and maintain separate derived assets;
- submit explicit seller-requested AI processing jobs;
- protect customer credit balances against duplicate requests and failed processing;
- keep provider-specific code behind a stable adapter;
- allow image jobs to fail, pause, or be disabled without interrupting the seller dashboard or sales workflows.

The module must not:
- silently process images in the background without seller action;
- automatically publish generated outputs;
- modify product price, stock, product identity, or order state;
- change the product's real color, shape, material, logo, label, markings, or other material characteristics in a misleading way;
- access the INFINYX Core Engine directly;
- send buyer messages, publish social posts, or perform commercial actions.

## 3. Modular architecture

The capability is a separate RINOVYX module with narrow domain ports:

- **Product Media API:** authenticates the seller, verifies active tenant membership and product ownership, and manages image metadata and image versions.
- **Private Object Storage Port:** stores original and derived files in private object storage. The concrete storage provider and region remain unselected.
- **Image Validation Pipeline:** checks file signatures, declared media type, dimensions, byte size, decode safety, and configured policy limits before an image is accepted.
- **AI Photo Studio Application Service:** validates the seller's request, idempotency key, product/media references, credit availability, and processing policy.
- **Persistent Job Queue:** records the request and processing lifecycle. Queue state must survive process restarts.
- **Dedicated Image Worker:** claims eligible jobs and invokes an approved image-processing provider through the adapter. It runs separately from HTTP request handling and from order/settlement processing.
- **Image Provider Adapter:** exposes a provider-neutral contract for submitting a bounded image task, receiving output, and reporting validated usage/status.
- **Customer Credit Ledger:** records purchases, reservations, successful consumption, releases, and audited corrections. It is not the source of truth for the platform's external AI-provider cost.
- **Platform AI Spend Ledger:** separately records RINOVYX's provider-side reserved exposure and actual costs. The customer-credit ledger and platform spend ledger must never be combined or treated as interchangeable.

No external provider or object-storage provider is selected or activated by this document.

## 4. Product media lifecycle

### 4.1 Upload

1. The seller selects a product and uploads an image through an authenticated tenant-scoped route.
2. The API verifies the seller's permission, tenant membership, product ownership, product lifecycle state, and active-product capacity rules.
3. The upload is streamed through bounded validation. The server must not trust the file extension or browser-supplied MIME type.
4. The original bytes are stored privately and retained as the immutable source asset. The system may create a separate normalized preview/thumbnail, but it must not overwrite or silently rewrite the original.
5. The image metadata is attached to the product through tenant-scoped identifiers and database constraints.
6. The seller can reorder, replace, archive, or remove product-media references according to the product lifecycle policy. Deleting a product or media reference must follow an explicit retention policy and must not cascade-delete financial or credit history.

Image uploads do not consume AI credits. Upload size, accepted formats, maximum image count per product, storage quota, and retention periods must be explicitly configured and published; this draft does not invent numeric limits.

### 4.2 Image versioning

Each asset has a clear role, such as:
- ORIGINAL — immutable source upload;
- PREVIEW — system-generated display derivative;
- AI_OUTPUT — output from a completed AI processing job;


An AI output never replaces the original. The system records parent/source asset, processing job, provider/model version where applicable, creation time, validation outcome, and a separate seller-review state (PENDING_REVIEW, APPROVED_FOR_PUBLICATION, or REJECTED). Approval is metadata/state, not a duplicate file. The published product image pointer changes only after an explicit seller action.

## 5. AI processing and customer-credit lifecycle

### 5.1 Request admission

Before a job is queued, the application must:
- authenticate the seller and resolve tenant identity from trusted authentication context;
- verify the seller's authority over the product and source image;
- verify that the source asset is available and eligible;
- validate the requested operation against the currently enabled task catalog;
- require an operation-scoped idempotency key;
- confirm that an active credit policy and sufficient available credits exist;
- verify that the provider, model, region, pricing, and platform spend controls are configured and enabled;
- reject the request if any required policy, pricing, quota, or provider configuration is absent.

The application creates a durable credit reservation and processing-job record atomically. A reservation holds available credit; it is not a completed charge. Replaying the same idempotency key with the same canonical request returns the existing job. Reusing the key with different request content returns a stable conflict and must not create another reservation.

### 5.2 Processing

- The worker claims a job through a concurrency-safe state transition.
- The job references the original asset; the provider receives only the minimum image data and task instructions required.
- Provider calls use bounded deadlines, bounded input/output sizes, explicit egress policy, and no automatic retry unless the provider's idempotency behavior is verified.
- Provider/model/region and pricing versions are pinned to the job before dispatch.
- A worker crash, timeout, or uncertain network handoff must not trigger blind duplicate processing.
- A job whose provider outcome is uncertain enters an explicit pending/unknown state and is reconciled using provider-side evidence. Customer credits remain reserved, not consumed, while the outcome is unresolved.
- The worker must never write directly to product publication state.

### 5.3 Success and credit consumption

A processing result is successful only when:
1. a provider result has been received or authoritatively reconciled;
2. the output file is safely stored as a separate asset;
3. file integrity, decodability, format, and configured output constraints pass;
4. product-identity validation and required policy checks pass;
5. the job can be committed as completed and its output made available to the seller.

In one database transaction, the system records the successful job result, appends the customer-credit consumption event, updates the credit balance/aggregate, and finalizes the reservation. The operation is idempotent. A repeated callback or worker completion cannot consume a second credit.

A failed, cancelled-before-dispatch, or invalid-output job releases its credit reservation and records a non-billable customer outcome. A provider-side cost may still have been incurred in an ambiguous or failed-after-dispatch case; that exposure belongs in the separate platform AI spend ledger and must not be hidden by customer-credit accounting.

Seller approval is a separate publication decision. An AI output is never published automatically.

## 6. Customer credit ledger

The credit ledger is tenant-scoped, durable, append-only, and independent from platform provider-cost accounting.

Required event classes:
- CREDIT_PURCHASED — credits added only after a verified successful payment/crediting operation;
- CREDIT_RESERVED — credits held for one idempotent processing job;
- CREDIT_CONSUMED — reserved credits consumed after a valid successful output is committed;
- CREDIT_RELEASED — reservation returned after a confirmed non-billable outcome;
- CREDIT_ADJUSTED — audited compensating correction with an authorized actor and reason.

Required invariants:
- available credits cannot become negative;
- one processing job can consume at most one credit unit unless a separately approved task definition specifies otherwise;
- one successful job cannot be charged twice;
- a reservation cannot be released merely because a timeout elapsed or a worker restarted;
- all ledger entries are immutable; corrections are compensating entries;
- tenant ownership is enforced by composite keys, foreign keys, ENABLE + FORCE RLS, and the verified tenant transaction context;
- customer credits are not interchangeable with cash, merchant commission, settlement balances, or platform provider spend.

The bundle sizes are 20, 100, 300, and 500 processing units. Exact prices, currency, taxes, payment method, refund treatment, expiry, transferability, and credit-purchase activation remain separate Founder/commercial-policy decisions. No checkout or payment collection is activated by this architecture.

## 7. Image integrity and output quality

The AI task contract must explicitly preserve the real product identity. It may improve presentation, background, lighting, framing, or composition only within a validated task policy.

The system must reject or flag outputs that materially change:
- product color or colorway;
- shape, dimensions, quantity, or proportions;
- material, texture, finish, or visible condition;
- logos, brand names, labels, serial markings, or safety information;
- accessories or components included with the product;
- any characteristic that could cause a buyer to receive something materially different from the image.

The source image and output must remain separately accessible to the seller. The UI must label generated images as AI outputs during review. The seller is responsible for checking the final image before publication; this does not remove RINOVYX's own platform obligations.

Automated checks can identify likely differences but cannot guarantee perfect product fidelity. The acceptance plan must include human review scenarios and adversarial examples.

## 8. Privacy and storage security

- Store originals and outputs in private, non-public object storage.
- Use short-lived, scoped access URLs or an equivalent authenticated delivery path.
- Enforce tenant ownership at the API and database boundaries; never rely on unguessable object keys alone.
- Validate file signatures and decode images in a resource-bounded process.
- Protect against oversized files, decompression bombs, malformed media, path traversal, polyglot files, and malicious metadata.
- Preserve the original file as received; any metadata-stripped or normalized representation is a separate derived asset.
- Do not store prompts, buyer messages, credentials, or raw provider responses in credit/accounting ledgers or ordinary application logs.
- Minimize provider-bound data to the seller-selected product image and the minimum task instructions.
- Define data residency, provider retention, training-use restrictions, deletion behavior, backup retention, and incident response before external processing is enabled.

Storage provider, region, encryption/key-management integration, accepted file formats, upload-size limits, retention periods, and provider data-processing terms remain unresolved.

## 9. Availability, resilience, and cost controls

- AI image processing is asynchronous and must not hold the seller's HTTP request open while a provider runs.
- Image-worker failure must not interrupt login, product browsing, order processing, payment submission, settlement, or finance review.
- Queue processing must be bounded by per-tenant concurrency, global concurrency, job deadlines, and configured output limits.
- Duplicate requests and provider callbacks must be idempotent.
- Retry only operations proven safe to retry; uncertain provider outcomes require reconciliation, not blind resend.
- A platform-level kill switch must stop new AI reservations and dispatch authorization without disabling ordinary image upload within plan and storage limits or normal product management.
- Use local code for validation, resizing/previews, metadata handling, and other deterministic tasks. Invoke external AI only for seller-requested operations that genuinely require image understanding or generation.
- Cache only where tenant privacy, source identity, task parameters, and provider terms permit; never share private product imagery across tenants by default.
- No AI task may become a synchronous dependency of the sales/order path.

## 10. Seller-facing experience

The seller dashboard should clearly distinguish:
- ordinary product-image upload within plan and storage limits and ordinary media management;
- current active-product capacity and the rule that the seller chooses which product to archive/delete;
- AI Photo Studio as a separate paid processing capability;
- current available, reserved, and consumed AI credits;
- the selected processing operation and its credit cost before confirmation;
- job states such as queued, processing, completed, failed, and outcome pending review;
- original image versus AI output;
- seller review and explicit approval before publication.

No AI processing should begin from a passive page view or automatically on upload. The seller must deliberately request it and see the credit requirement before confirming.

## 11. Operational and commercial activation gates

Before external AI processing can be enabled, all of the following are required:
1. Founder-approved provider, model, permitted region, and data-processing terms.
2. Verified provider pricing source and accounting currency.
3. Founder-approved customer-credit bundle prices and applicable refund/expiry terms.
4. Implemented and independently reviewed customer-credit ledger and platform AI spend ledger, including reservation, settlement, unknown outcome, and reconciliation behavior.
5. Per-tenant and platform-wide request, token, spend, concurrency, and image-size limits.
6. Approved data categories, retention, deletion, privacy notice, and provider data-use restrictions.
7. Secure object-storage provider, region, encryption, access-control, backup, and deletion configuration.
8. Dedicated worker identity and least-privilege database permissions.
9. Real PostgreSQL concurrency, RLS, idempotency, crash-window, credit accounting, and provider-failure tests.
10. Staging acceptance with synthetic product images and no customer data.
11. Independent security review and separate Founder activation authorization.

Until these gates are met, product-image upload and ordinary media management may be designed independently, but AI provider calls, credit sales, and external image processing remain disabled.

## 12. Required acceptance tests

- Upload never consumes AI processing credits; any included upload allowance is bounded by the current plan entitlement and published storage limits.
- Free-plan active-product capacity is exactly 3 concurrently; archiving one seller-selected product frees one slot; restoring at capacity is denied.
- Original bytes remain unchanged and are not overwritten by previews or AI outputs.
- Invalid MIME/signature, malformed images, oversized payloads, decompression bombs, and cross-tenant object access are rejected.
- Tenant A cannot read, replace, approve, or delete Tenant B's product media or jobs.
- Replaying the same idempotency key does not create duplicate jobs or reservations; a different request hash with the same key is rejected.
- Concurrent job reservations cannot overspend the tenant's available credits.
- Failed, invalid, or confirmed pre-dispatch-cancelled processing releases reserved credits without consumption.
- Successful output creation, credit consumption, and job completion commit atomically and exactly once.
- Ambiguous provider outcomes retain reserved customer credit and platform spend exposure until evidence-based reconciliation.
- Worker crash/restart does not cause blind duplicate provider calls or duplicate credit consumption.
- Output is stored separately, product identity checks run, and publication requires explicit seller approval.
- Platform kill switch blocks new AI dispatch but leaves free uploads and ordinary seller workflows available.
- Logs and ledgers contain no prompt text, customer messages, secrets, or raw provider response bodies.

## 13. Decisions and non-authorization

The following are not set by this document: storage provider/region, image formats and byte limits, image retention period, AI provider/model/region, exact bundle prices, currency, credit expiry/refunds, per-tenant AI quotas, data-processing terms, and operational activation authority.

**DRAFT — NOT APPROVED.** This document is an architecture proposal only. It does not authorize creating or running migrations, provisioning storage or provider credentials, purchasing services, charging customers, sending images to an external provider, activating workers, merging code, deploying, or starting a pilot.
