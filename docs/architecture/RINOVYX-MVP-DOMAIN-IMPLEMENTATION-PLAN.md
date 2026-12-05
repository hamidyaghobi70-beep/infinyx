# RINOVYX MVP — Domain Implementation Plan

**Status:** Engineering plan proposal; not implementation authorization  
**Baseline branch:** `feature/security-foundation-v1-integrated`  
**Product scope:** Private MVP for Instagram shops and small online businesses  
**Related design:** `docs/product/RINOVYX-MVP-DOMAIN-MODEL-AUTHORIZATION.md`  
**Current boundary:** Documentation only. No business schema, migration, repository, API route, or runtime activation is included in this plan.

## 1. Purpose

Translate the approved-for-review domain model into a safe implementation sequence that reuses the existing tenant/security foundation. Avoid creating isolated CRUD endpoints or duplicating identity, membership, audit, or tenant-boundary mechanisms.

The first usable vertical slice should support:

1. An authenticated Store member opens their Store workspace.
2. The member manages products.
3. The member records a lead and its manually entered source.
4. The member creates an internal follow-up.
5. The member records an order with immutable item snapshots.
6. A basic report summarizes the Store's recorded leads and orders.

AI drafting is a later slice. No external message sending is in scope.

## 2. Repository baseline discovered

The following are observations from the current branch, not new design assumptions:

- The tenant root is currently the PostgreSQL `tenants` table, with `id` and `name`; do not introduce a parallel `stores` tenant table.
- `tenant_memberships` already has membership identity, generation, status, version, and role. Its database role allow-list is `owner | admin | manager | editor | viewer`.
- The existing transaction helper establishes `app.tenant_id` within a transaction, verifies an active membership for the trusted internal principal, and exposes a transaction-scoped context.
- The existing authorization operation boundary and tenant permission catalog should be reused. New business operations must not implement ad-hoc role checks or trust a tenant ID supplied by the caller.
- Existing tenant tables use PostgreSQL Row Level Security with forced RLS and tenant context policies.
- Security and tenant-governance audit tables already exist, including append-only protections. Business audit events must be added through the established trusted audit path, not by writing directly from untrusted request data.
- Migrations currently present through `022_api_rate_limit_counters.cjs`. Before any future migration is authored, re-read the branch and migration registry; do not assume a migration number remains available.
- The current tenant API router exposes tenant profile and membership operations, but the default application does not mount authenticated tenant business routes. A router existing in source is not evidence that it is active in the runtime.

## 3. Compatibility decisions required before schema work

These items must be resolved in the design review before implementation:

### 3.1 Store naming and profile

Map the product concept **Store** to the existing **tenant** record. Keep the database tenant ID as the authoritative Store ID. Extend the existing tenant profile only after agreeing the minimum fields and migration compatibility; do not create a second Store identity.

Initial profile extension candidates: business category, timezone, locale, and optional public business contact. Store status/closure lifecycle remains out of scope until policy is approved.

### 3.2 Role mapping

The proposed product matrix uses the word **Staff**, while the existing security model uses **editor**. The current database and permission catalog must remain authoritative until a reviewed mapping is approved.

Do not silently rename `editor` to `staff`, add a role, or assume that the proposed permission matrix is already implemented. Produce a role/permission mapping review first, then add explicit operation permissions through the existing authorization mechanism.

### 3.3 Lead and Customer shape

The domain design proposes one Store-scoped lead/customer record for MVP. Confirm this is adequate for repeat buyers and multiple inquiries before selecting uniqueness constraints or relationship cardinality. Do not add global customer identity or cross-Store deduplication.

### 3.4 Orders and money

Before schema implementation, approve currency representation, decimal precision, quantity rules, rounding, discounts, and confirmed-order correction behavior. No tax, payment, refund, commission, payout, or currency-conversion model is implied.

## 4. Proposed implementation sequence

### Phase 0 — Authorization and contract alignment

Deliverables:
- Map each proposed operation to the existing permission catalog.
- Resolve `editor` versus Staff naming and record-level visibility.
- Define request/response contracts and validation limits for each entity.
- Confirm Store profile field additions and lead/customer cardinality.
- Define audit event names, required fields, and mutation failure behavior.
- Define order decimal/rounding rules.

Exit criteria:
- Reviewed operation-to-permission matrix.
- Reviewed entity contracts and lifecycle transitions.
- No unresolved cross-tenant relationship or monetary invariant.

### Phase 1 — Store profile and Product

Scope:
- Extend the existing tenant profile rather than creating a duplicate tenant root.
- Add tenant-scoped Product persistence.
- Add validation, repository/service boundaries, and authenticated API operations.
- Support create, list/read, update, availability change, archive/restore.
- Enforce Store-unique SKU only when SKU is supplied.

Security and data rules:
- Every query and mutation runs inside the established tenant transaction.
- Use composite tenant-aware foreign keys/constraints where relationships are introduced.
- Apply forced RLS to every tenant-owned table.
- Check operation permission and resource ownership within the trusted transaction.
- Audit product creation, material edits, price/availability changes, and archive/restore.
- Never expose another Store's record existence.

Exit tests:
- Cross-tenant reads and writes fail under real PostgreSQL RLS.
- A product cannot be updated through another Store's tenant context.
- SKU uniqueness is tenant-local and handles null/empty values deliberately.
- Archived product behavior is consistent for new orders and historical reads.

### Phase 2 — Lead/Customer and source attribution

Scope:
- Add Store-scoped lead/customer records.
- Add controlled contact-channel and source values, optional contact value, minimal notes, and lifecycle state.
- Record original source and source-edit actor/time.
- Support manual creation and editing only.

Security and privacy rules:
- No global customer identity or cross-Store deduplication.
- Contact values and notes are restricted fields; omit them from logs and generic audit payloads.
- Do not ingest message histories, scrape Instagram, or connect unofficial APIs.
- Do not pass contact data to an AI provider in this phase.

Exit tests:
- A lead cannot be read, changed, or linked across Stores.
- Invalid lifecycle transitions are rejected and audited.
- Contact fields are not present in application logs or audit event payloads.
- Unknown/incomplete source attribution remains representable.

### Phase 3 — Internal Follow-up

Scope:
- Add internal follow-up tasks linked to a lead/customer.
- Support due date, optional membership assignment, open/completed/cancelled states.
- Provide due/overdue views using the Store timezone policy selected in Phase 0.

Security rules:
- Parent lead and assignee must belong to the same Store.
- Assignment is checked against an active membership at creation/reassignment.
- Historical actor references remain auditable when a membership later becomes inactive.
- No email, SMS, push, or social-message delivery is added.

Exit tests:
- Cross-Store parent/assignee references fail.
- Unauthorized users cannot reassign or complete restricted tasks.
- Completion/cancellation transitions are validated and audited.
- Timezone boundaries and daylight-saving transitions have tests.

### Phase 4 — Orders and order items

Scope:
- Add manually recorded orders and child order items.
- Snapshot product name/reference, unit price, and currency at order time.
- Support draft, confirmed, fulfilled, and cancelled states only after transition policy is approved.
- Link an order to an optional lead/customer in the same Store.

Security and financial rules:
- Use decimal-safe storage and calculations; never use binary floating-point as authoritative money.
- Enforce same-Store relationships for customer and product references.
- Restrict and audit changes after confirmation.
- An order is not a payment and must never be reported as collected revenue.
- Do not add payment credentials, payment gateway integration, refunds, commissions, or payouts.

Exit tests:
- Order items preserve snapshots after catalog edits.
- Cross-Store links fail at both application and database layers.
- Invalid quantities/currencies/amounts are rejected.
- Confirm/cancel/fulfil transitions and audit events are tested.
- Reports distinguish order totals from payments (which are not modeled).

### Phase 5 — Basic reporting

Scope:
- Tenant-scoped counts for leads by status/source.
- Order counts and recorded totals grouped by currency and status.
- Follow-up due/completed/overdue counts.
- Explicit labels for manually entered, unknown, or incomplete attribution.

Rules:
- Report queries use the same tenant authorization and RLS boundary.
- Never combine different currencies without a separately approved conversion policy.
- Exclude cancelled orders from active-order totals but retain them in operational counts.
- Do not label recorded order totals as profit, collected revenue, or ad-attributed conversions.

Exit tests:
- Report values reconcile to authorized source records.
- Cross-tenant aggregation is impossible through ordinary Store APIs.
- Currency groups remain separate.
- Date ranges follow the approved Store timezone behavior.

### Phase 6 — AI reply drafting (separate approval gate)

Only after the manual workflow is stable:
- Define a provider-neutral draft-generation interface.
- Specify exactly which Store/product/lead context can be included.
- Redact or omit unnecessary personal data.
- Obtain explicit provider, retention, budget, and privacy approval before external processing.
- Require seller review and an explicit approval action.
- Keep sending disabled; generated text cannot trigger external communication or mutate orders.

Exit tests:
- Provider outage does not block manual workflows.
- No send action exists in the MVP API.
- Draft generation cannot mutate customer, product, follow-up, or order records.
- Tests prove that seller review is required before any future send capability could be considered.

## 5. Cross-cutting engineering requirements

For every phase:

- Use the existing authenticated principal and tenant transaction infrastructure.
- Reuse the existing authorization operation boundary and permission catalog.
- Enforce tenant ownership in application queries and PostgreSQL constraints/RLS.
- Validate all input at the API boundary and again where invariants require transactional enforcement.
- Use idempotency where retries could create duplicate commercial records.
- Add append-only audit events for material changes and authorization denials.
- Decide and test audit failure semantics; never silently discard a required audit event.
- Keep personal/contact data out of logs, metrics labels, exception text, and audit payloads.
- Add unit, API, migration, and real PostgreSQL RLS integration tests.
- Update architecture and operational documentation to match actual mounted runtime behavior.
- Do not claim an API is available merely because its router or service exists in source.

## 6. Migration and rollout strategy

No migration is created by this plan.

When implementation is separately approved:
1. Re-read the exact branch head and migration registry.
2. Design additive migrations first; avoid destructive renames or table rewrites.
3. Add tenant-aware constraints, indexes, RLS enablement, forced RLS, and policies as part of each tenant-table migration.
4. Validate migration up/down behavior against disposable PostgreSQL and existing data fixtures.
5. Do not weaken or bypass existing RLS to make tests pass.
6. Ensure the runtime database role has only the grants required by the new operations and cannot bypass RLS.
7. Verify exact-head CI after each coherent implementation increment.
8. Keep default runtime activation separate from code/schema creation and require the relevant provider, database, and key-management approvals.

## 7. Explicitly excluded work

This plan does not authorize or include:
- Merge, release, public deployment, or production activation.
- Provisioning cloud resources or selecting a hosting/database/key-management provider.
- Connecting Meta/Instagram, email, SMS, payment, analytics, or AI providers.
- Creating real customer records or importing production customer data.
- Autonomous messaging, scraping, browser automation, or external follow-up delivery.
- Subscription billing, commissions, payout, tax, refund, or payment settlement logic.
- Automatic retention/deletion behavior before the relevant policy is approved.

PR #143 remains Draft/Open/Unmerged. Existing private runtime behavior must remain unchanged until the separate activation gates are satisfied.

## 8. Immediate next engineering task

The first code-bearing increment, after review, should be **Phase 0 only**: produce the permission mapping and API/domain contract specification, then propose the additive Store-profile and Product migration design. Do not implement all phases at once. Do not create a migration or API route until the Phase 0 decisions are reviewed and the Founder explicitly authorizes implementation.
