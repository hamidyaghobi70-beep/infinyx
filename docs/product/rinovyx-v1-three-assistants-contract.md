# RINOVYX V1 — Three Product Areas and Assistant Boundaries

Status: implementation contract for the V1 continuation. This document does not authorize provider credentials, paid usage, production deployment, migration execution, public activation, or merge.

## Product structure

RINOVYX V1 has three user-facing areas:

1. **Buyer** — discovers products and stores, asks questions, compares options, and reports purchase intent or a completed purchase through the marketplace workflow.
2. **Seller** — manages the seller's own store, products, stock, and recorded sales through the private seller panel.
3. **Marketing** — helps sellers present and promote their products using Rina, the RINOVYX marketing assistant.

Each area has a dedicated assistant experience. This is three product roles, not three independently operated AI systems. The initial architecture should reuse one provider integration, one server-side gateway, one approved model configuration, and role-specific instructions, context, and narrowly scoped tools.

## Assistant responsibilities

### Buyer assistant

- Speaks directly with the buyer in natural Persian.
- Answers questions using only public, currently published marketplace, store, product, price, availability, and seller-declared fulfilment information.
- Helps clarify needs, search and compare available products, and explain relevant differences.
- May guide the buyer to submit an order/request or record a buyer-side purchase confirmation using deterministic application workflows.
- Must not claim that payment, dispatch, delivery, refund, or a completed transaction has been verified merely because the buyer said so.
- Must not expose private seller data, internal seller notes, other buyers' data, or another tenant's information.
- Must not invent price, stock, shipping, payment, return, or delivery terms. If evidence is absent or stale, say so and ask the buyer to confirm with the seller through the platform's mediated workflow.

### Seller assistant

- Speaks directly with the authenticated seller inside the private seller panel.
- Explains panel features and guides the seller through store/product/stock/sale workflows.
- Reads only the authenticated seller's tenant-scoped data and permissions.
- May prepare actions, but price, stock, publication, store settings, and sale records are changed only through validated backend commands and explicit seller confirmation.
- Cannot directly write to the database or bypass authorization, validation, audit, or business rules.

### Rina — marketing assistant

- Helps the seller improve product titles and descriptions and creates ready-to-share marketing text based on verified product information.
- Keeps the seller's brand and product as the main subject; RINOVYX branding remains secondary.
- Does not publish automatically, send promotional messages, buy ads, edit images professionally, or run autonomous campaigns in V1.
- Uses the existing Rina conversation and marketing capabilities where they pass tenant-isolation, provider, quota, and security checks.

## Existing foundations verified at the implementation baseline

- Rina already has a multi-turn conversation runtime, a tenant-scoped tool registry, PostgreSQL conversation persistence, usage reservations/settlement, and a seller-facing API route.
- The Rina provider adapter and server lifecycle wiring already exist. It is explicitly opt-in and currently restricted to loopback HTTP; remote inference is disabled by the zero-AI-spend policy. Enabling it requires the local provider configuration and explicit runtime flag.
- The current Rina toolset covers store profile, catalogue search/product lookup, marketing planning, and marketing draft creation. It is not yet a complete seller-panel operations assistant.
- A deterministic sales-reply suggestion exists, but it is a seller-reviewed local draft, not a buyer-facing conversational assistant and it never sends messages.
- A public storefront and public order-case APIs exist, but a buyer-facing AI conversation endpoint and buyer assistant UI were not found in the inspected V1 implementation.

## Implementation progress

- The shared Rina conversation runtime now accepts a server-selected assistant persona while retaining the same provider adapter, conversation store, usage reservation, timeout and output limits.
- The seller panel now has a separate seller-assistant conversation entry point. The API chooses the seller persona server-side; the browser cannot supply custom instructions.
- The seller assistant receives a reduced read-only tool allowlist: own store profile, own catalogue search and own product details. Marketing-plan and marketing-draft tools are removed and rejected in seller mode.
- Rina retains the marketing persona and marketing tools. Both experiences remain behind the authenticated seller API and the existing tenant authorization, CSRF and usage controls.
- The buyer assistant is not implemented yet. It needs a separate public-catalogue-only toolset and a safe public conversation/rate-limit design; do not reuse the authenticated seller tenant context or expose seller-only tools.

## Shared architecture

- One provider adapter and one server-side AI gateway; never expose provider credentials to browsers or mobile clients.
- Three explicit roles: `buyer`, `seller`, and `marketing`. Each role has a distinct system instruction, context builder, tool allowlist, and authorization policy.
- Provider/model selection remains configurable through server-side environment/configuration. The existing Rina adapter is local/loopback-only by default; any remote provider requires a separate security, privacy, cost, and founder approval gate.
- Provider-neutral interfaces must permit replacing the provider without changing product workflows.
- All database access occurs through application-owned, tenant-aware and permission-checked tools. The model never receives raw database credentials or unrestricted SQL.
- Enforce request and response size limits, timeouts, rate limits, per-user/store quotas, monthly global spend caps, usage ledger reconciliation, and a kill switch.
- Treat provider timeouts/unknown outcomes as uncertain; reconcile usage before retrying billable requests.
- Store only the conversation data needed for continuity, security, and product operation under a documented retention policy.

## Deterministic business rules

AI output is advisory. Application code remains authoritative for:
- current product price and stock;
- order and purchase status;
- seller sale reporting and stock movements;
- buyer/seller event matching and mismatch states;
- commission calculation and financial ledger;
- permissions, store ownership, publication, and suspension.

A chat message, recommendation, click, or buyer statement is not by itself proof of payment, delivery, seller fulfilment, or commission eligibility.

## V1 acceptance gates

1. Buyer assistant has a Persian UI entry point in the public marketplace and a read-only public-catalogue toolset.
2. Seller assistant has an authenticated UI entry point in the seller panel and tenant-scoped read tools plus confirmation-gated commands.
3. Rina remains available for bounded product marketing drafts through the existing marketing workspace.
4. The three roles cannot invoke each other's tools or cross tenant boundaries.
5. Unknown facts produce an explicit uncertainty response, never fabricated values.
6. Provider adapter, usage reservations/settlement, quota enforcement, timeout handling, and global kill switch are tested.
7. Tests cover authorization, cross-tenant isolation, prompt/tool injection attempts, stale stock/price, provider failures, and explicit confirmation for writes.
8. Exact-head CI passes before the draft PR can be considered for review.

## Out of scope for V1

Autonomous social posting, outbound promotional messaging, advanced image editing, complex campaign automation, multi-agent orchestration, payment custody, shipping orchestration, and AI adjudication of financial or fulfilment disputes.

## Implementation sequence

1. Verify the existing Rina provider lifecycle wiring and usage ledger.
2. Extract or add a shared provider adapter/gateway without breaking existing Rina behavior.
3. Add the seller-assistant role using the existing authenticated seller context and a strictly bounded tool set.
4. Add the buyer-assistant runtime and public read-only catalogue tools.
5. Add the two UI entry points and role-specific conversation persistence.
6. Run focused tests and full CI; document any provider credential/configuration still requiring founder setup.
