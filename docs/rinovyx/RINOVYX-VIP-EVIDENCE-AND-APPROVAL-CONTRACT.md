# RINOVYX VIP Evidence and Approval Contract

Status: implementation boundary / not an enabled seller feature  
Scope: RM10 V1 VIP1–VIP4 progression  
Decision: evaluation may recommend a review; only an authorized human decision may change a seller's level or entitlements.

## 1. Existing evidence sources

The current schema and code provide these trustworthy inputs, subject to tenant-scoped queries:

- Product catalogue: `products`, with active/archive state and timestamps. Product capacity policy is enforced separately.
- Store profile: `tenants` fields including name, business description, public contact fields, website and timezone.
- Storefront publication: `tenants.storefront_status` and `storefront_published_at`.
- Order handling: `orders` lifecycle timestamps and state.
- Fulfilment: `orders.fulfillment_status` and append-only `rinovyx_order_fulfillment_events`.

These inputs can support catalogue size, profile completion (once its exact field rubric is versioned), published-store status, order volume and fulfilment reliability. They must be read from the database, not accepted from seller request payloads.

## 2. Evidence that must not be fabricated

The current schema does not establish a canonical verified-activation timestamp, nor a durable definition of distinct active seller-panel days. Request counts, product updates, or a single login timestamp are not equivalent to active days.

The current VIP evaluator accepts a compliance status, but the reviewed seller/store/order schema does not provide an authoritative compliance case source or a complete policy for mapping case states to `clear`, `review`, or `blocked`.

Until those sources exist:
- Do not infer activation from account creation or storefront publication.
- Do not infer active days from a rolling `updated_at` value.
- Do not default missing compliance evidence to `clear`.
- Missing or contradictory evidence must fail closed and make the seller ineligible for review.

## 3. Required evidence contract

Before persistence or UI integration, define a versioned, server-derived evidence snapshot with:

- `verifiedActivationAt`: timestamp issued by the approved seller-verification workflow.
- `activePanelDays`: count of distinct UTC or explicitly versioned store-timezone dates with qualifying authenticated seller actions; exclude background jobs, public storefront traffic and retries.
- `activeProducts`: count of non-archived eligible products under the store's tenant.
- `profileCompletionPercent`: calculated from a published, versioned required-field rubric.
- `ordersHandled` and `fulfilledOrders`: derived from authoritative order/fulfilment state, with cancellations and disputes handled by a versioned rule.
- `complianceStatus`: derived from a restricted compliance case/decision source; unresolved, missing or stale evidence is not clear.
- `evidenceAsOf`, `policyVersion`, and source watermarks sufficient to reproduce the decision.

A snapshot is evidence for review, not an entitlement grant.

## 4. Approval workflow requirements

A future review-request record must capture tenant, requesting seller, current and target levels, policy version, immutable evidence snapshot, evaluator result, request idempotency key, creation time and status.

Allowed lifecycle:
`eligible_for_review -> pending_review -> approved | rejected | withdrawn`

Only a separately authorized platform actor with an explicit VIP-review permission may approve or reject. The reviewer must differ from the requester. Decisions require a reason code and append-only audit event. Approval must re-check that the evidence and policy have not become stale before applying a versioned entitlement change. Rejection must not mutate the evidence snapshot.

Seller-facing endpoints must derive tenant identity from the authenticated tenant transaction. RLS must enforce tenant isolation for seller-visible requests. Platform review access must use the existing platform authorization boundary, not a seller-controlled role or request field.

## 5. Release gates

Do not expose VIP levels or benefits as active until all are true:

1. Verified activation and compliance sources are implemented and tested.
2. Active-day definition and event capture are implemented, privacy-minimized and tested against duplicate/retry/background traffic.
3. Evidence snapshots are deterministic, versioned and tenant-isolated.
4. Approval and rejection permissions, reviewer separation, stale-evidence checks and append-only audit are tested.
5. Entitlements are explicitly mapped to implemented product capabilities and enforced server-side.
6. Migration upgrade/idempotency, RLS cross-tenant denial, API authorization and browser tests pass.

No automatic promotion, customer-facing promise, AI quota increase, paid feature, or entitlement change is enabled by this contract.
