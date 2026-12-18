# RINOVYX V1 — Verified-purchase reviews and seller reputation

Status: implementation work package; not enabled or released.

Related issue: #331  
Base: `work/rinovyx-v1-scope-hardening-20261219`

## Product decisions

RINOVYX V1 will use order-backed, buyer-confirmed-delivery reviews, not open public comments. A review is allowed only after the buyer has confirmed physical receipt and attested that direct payment was made to the seller at handoff. This payment attestation is a buyer assertion, not independent bank verification. Seller fulfilment alone is insufficient.

One eligible storefront order permits one review. V1 uses four separate dimensions, each scored from 1 to 5:

- Product quality.
- Match between the delivered product and its listing description/photos.
- Delivery punctuality.
- Seller communication and responsiveness.

The overall store score is calculated from the published reviews' dimension scores, not from seller-selected ratings. Delivery punctuality and communication remain visible as separate dimensions; a strong product score must not conceal poor fulfilment.

Do not publish a 5.0 score from one review as if it were established reputation. Below three published reviews, show the review count and an explicit "not enough reviews" state; do not rank stores by this score in V1.

## Buyer experience

After buyer receipt confirmation, offer the same neutral review invitation to every eligible buyer, regardless of whether the order was positive or negative. The buyer may submit four required 1–5 scores and optional plain-text feedback. The form must be Persian-first, RTL, mobile-friendly, keyboard accessible, and must explain that the review is public.

No attachments, external links, HTML, Markdown, phone numbers, addresses, or sensitive personal information in review text. Apply strict length limits and control-character filtering. Render text as escaped plain text.

Display a privacy-safe reviewer label (prefer a generic label unless a lawful, clearly disclosed display-name basis exists). Never expose buyer email, phone, shipping address, raw order token, tenant ID, or internal customer identifiers.

A buyer who did not receive the goods or disputes delivery/payment must use the existing order-case workflow; such an order must not become eligible for a verified-delivery review.

## Seller experience

Seller dashboard lists reviews for that seller's own store, with the dimension breakdown and date. The seller may submit one public response per review. A response never edits or replaces the buyer's words. Any later response edit must be retained as an append-only revision, with the previous version and actor/time evidence preserved.

Seller must not be able to delete, hide, rewrite, or suppress a review. Seller responses must not contain contact details, threats, incentives, or attempts to move the buyer off-platform.

## Trust, moderation, and abuse handling

- Review states: pending, published, hidden, rejected.
- Public pages and aggregates include published reviews only.
- Reports are structured (abuse, personal information, irrelevant, suspected fake, other), rate-limited, and queued for review; a report alone does not automatically hide content.
- Moderation actions require an existing authoritative platform-staff permission, a controlled reason code, actor, timestamp, and append-only event. Never accept a role or moderator identity from request JSON.
- Hiding/rejecting content does not delete the original review or audit history.
- No paid reviews, review incentives, review gating, seller self-reviews, duplicate reviews, or selective invitations to only satisfied buyers.

## Data and authorization contract

Use the deterministic buyer delivery-confirmation credential derived from the server-held buyer-contact encryption key, exact order ID, and high-entropy idempotency key:
- The server derives a stable 256-bit HMAC token with HKDF domain separation, bound to the exact order and idempotency key; the same retry reproduces the same token without rotating credentials. The raw token is returned only to the buyer in the no-store order response. Public client sends the raw token only in an Authorization header over HTTPS.
- API hashes it with SHA-256; database stores and matches only the 32-byte hash. The raw token must never be logged, placed in a URL, or persisted in browser storage.
- The database function must lock the confirmation/order rows and enforce storefront origin, expiry, buyer receipt confirmation, buyer-reported direct payment at handoff, seller/tenant relation, and one-review-per-order atomically. The buyer-payment timestamp is explicitly labelled as self-reported and is not a bank verification.
- Enforce uniqueness in PostgreSQL to make concurrent duplicate submissions impossible.
- RLS must be enabled and forced for tenant-owned data. Public SECURITY DEFINER functions must have a fixed safe search_path, strict argument validation, minimum return fields, revoked default privileges, and narrowly granted execution.
- Seller read/respond endpoints use the authenticated principal, tenant transaction and existing permission/audit framework.
- Moderator endpoints use the repository's existing platform staff authorization source. If that permission is not available in this branch, moderation mutations stay disabled rather than inventing an authorization shortcut.
- Append-only event history for submission, publication, hiding, rejection, restoration, report, and seller response revisions.
- Do not copy buyer PII into the review table. Use order foreign keys only where necessary and keep reviewer display identity privacy-safe.

## API behavior

Public:
- Submit a review for the order associated with the bearer token.
- List published reviews and aggregate scores for a public store with bounded pagination and deterministic ordering.
- Report a review using a structured reason code.

Authenticated seller:
- List reviews for the authenticated seller's tenant.
- Post one response to a review belonging to that tenant.

Platform staff:
- Read moderation queue.
- Publish, hide, reject, or restore with a required reason code and append-only audit.

All public responses use no-store where bearer credentials are involved, no-referrer, nosniff, rate limits, strict request schemas, and generic not-found responses that do not disclose cross-tenant existence.

## Test acceptance

- Cannot review before seller fulfilment.
- Cannot review before buyer-confirmed receipt.
- Cannot review non-storefront or cancelled orders.
- Wrong, expired, malformed, or replayed token rejected safely.
- Exactly one review under duplicate and concurrent requests.
- Cross-tenant read/write denied at database boundary.
- Buyer cannot choose verified-purchase status or seller identity.
- Seller cannot self-review or edit/delete buyer review.
- Seller response cannot overwrite buyer content; revisions are preserved.
- Hidden/rejected reviews excluded from public pages and aggregate.
- Reports are rate-limited and do not auto-hide.
- Moderation without authoritative permission is denied and all allowed actions are audited.
- Plain-text output is XSS-safe; PII and tokens never appear in logs or public payloads.
- Aggregate rounding, minimum-count state, pagination, and empty/error/loading states are tested.

## Explicit non-goals for V1

No public buyer-to-seller chat, no attachments, no image/video reviews, no review likes/votes, no customer reputation profile, no automated fraud scoring, no ranking boost/penalty, no incentive/reward for reviews, and no AI-generated summaries.
