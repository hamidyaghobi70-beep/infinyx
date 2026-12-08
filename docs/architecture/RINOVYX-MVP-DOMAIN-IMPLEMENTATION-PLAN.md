# RINOVYX MVP — Domain Implementation Plan

- Status: Phase 1 implementation in progress on Draft PR #143; no migration has been applied to a live database and no runtime route is activated
- Product: RINOVYX
- Infrastructure: existing Core Engine / modular monolith
- PR: #143 (Draft/Open/Unmerged)

## 1. Goal

Deliver the first useful RINOVYX workflow for Instagram shops and small online sellers:

Store profile → Product catalog → Lead/Customer context → internal Follow-up → manual Order → basic reporting.

AI reply drafting is a later, separately gated capability. Generated text remains a draft requiring seller review; no sending capability is included.

## 2. Existing foundation and implementation constraints

- A tenant is the existing Store boundary. Reuse `tenants`; do not create a parallel Store root.
- Reuse `tenant_memberships`, existing roles and the default-deny permission catalog.
- Reuse `runAuthorizedTenantOperation`, trusted principals, tenant transactions, RLS and append-only audit.
- Existing roles are `owner | admin | manager | editor | viewer`; do not invent `staff` as a database role.
- The authenticated tenant router exists in source but is not mounted by the default application runtime.
- Every tenant-owned query must be scoped through the trusted transaction.
- Founder has authorized integrated code and documentation work within the MVP scope on Draft PR #143. Schema/API code may be prepared and tested in the repository; applying migrations to a live database, mounting routes in a public runtime, connecting providers, merge, release and deployment remain separately gated.

## 3. Delivery phases

### Phase 0 — permission mapping and API/domain contracts

Documentation-only Phase 0 specification has been created at:

`docs/architecture/RINOVYX-MVP-PHASE-0-API-PERMISSION-CONTRACTS.md`

It records the existing role/permission mapping, proposed API contracts, Store/Product/Lead/Follow-up/Order ownership rules, additive schema direction, test requirements and unresolved Founder decisions.

The specification was read back from GitHub and committed on the PR branch. It does not authorize schema or runtime changes. Follow-up permissions and AI-draft permission remain proposals, not implemented policy.

### Phase 1 — Store profile and Product

Store profile and timezone policy are decided. The MVP profile uses the existing `tenants.name` plus optional business description (maximum 500 characters), public business email, public business phone and website URL; public contact details are separate from account/authentication identifiers. Profile changes use `tenant.settings.manage`, tenant-scoped transactions and privacy-minimized audit records. The Store owner selects an IANA timezone at creation; explicit `UTC` is stored if none is selected. Timestamps remain UTC instants, while local display and calendar/report boundaries use the Store timezone. A later timezone change is protected and auditable and never rewrites stored instants. Product currency and precision policy is now decided: use the Store's ISO 4217 minor-unit exponent, exact decimal-string API amounts, integer minor-unit persistence paired with currency/exponent, and reject excess fractional precision without rounding. The maximum Product price is also decided: 15 digits before the decimal separator, with the fractional digits limited by the Store currency's ISO 4217 minor-unit exponent. For a three-digit exponent, the maximum is `999999999999999.999`; its minor-unit integer fits signed 64-bit `BIGINT`. Values outside these limits are rejected, never rounded or clamped. Implementation is authorized on the PR branch. Runtime activation and live-database migration remain separate gates. The SKU policy is decided: SKU is optional, trimmed for uniqueness comparison, compared case-insensitively and unique within its Store. Product deletion policy is decided: Products with no Order references may be permanently deleted; Products referenced by any Order may only be archived, and archival is reversible through an authorized restore that leaves historical Order snapshots unchanged.

- Extend the existing `tenants` record additively; do not rename the tenant root.
- Add tenant-owned Products with forced RLS, least-privilege grants and tenant-scoped indexes.
- Implement protected routes and repositories through the existing authorization/transaction boundary.
- Test tenant isolation, validation, concurrency and audit behavior with real PostgreSQL.

### Phase 2 — Lead/Customer and source attribution

- Add tenant-owned Lead/Customer records and explicit lifecycle/linking rules.
- Keep attribution manual/known/unknown; never infer a source from missing data.
- Minimize contact data and exclude it from logs and generic audit payloads.
- Do not ingest message histories, scrape Instagram or connect unofficial APIs.

### Phase 3 — Internal Follow-up

- Add internal tasks linked to a Lead/Customer.
- Use explicit due-date/timezone behavior and active-member assignment.
- Obtain approval for dedicated Follow-up permission names and grants before exposing routes.
- No external delivery or autonomous messaging.

### Phase 4 — Orders and order items

- Add manual Orders and immutable line-item snapshots, with optional same-Store Customer/Lead association.
- MVP quantities are positive whole numbers only. Fractional/measured quantities are deferred.
- Snapshot Product identity/display data, unit price in integer minor units, Store currency and ISO 4217 minor-unit exponent when the draft line is created.
- Compute line totals by exact integer multiplication and Order totals by exact integer summation. Enforce the 15-integer-digit amount ceiling and signed 64-bit bounds; reject invalid inputs and overflow. Never round, clamp or truncate.
- No line-price override, discount, tax, shipping, fee, tip, currency conversion or other total adjustment. MVP total equals subtotal and the sum of line totals.
- Draft items are editable. Confirmation freezes the commercial snapshot and totals. Draft may transition to confirmed or cancelled; confirmed may transition to fulfilled or cancelled; fulfilled and cancelled are terminal. Cancellation preserves history.
- An Order is not a payment; do not add payment collection, refund, commission, payout or settlement behavior.
- Reports use the phrase recorded Order totals, never collected payments, revenue or profit.

### Phase 5 — Basic reporting

- Provide tenant-scoped counts and recorded Order totals grouped by currency/status.
- Keep unknown/manual attribution explicit.
- Never label Order totals as collected revenue or profit.

### Phase 6 — AI reply drafting (separate approval gate)

- Approve provider, budget, privacy, retention and allowed context first.
- Add a dedicated permission rather than reusing `marketing.manage`.
- Generate drafts only; seller approval is mandatory.
- Provider outage must not block manual workflows; no send action is included.

## 4. Cross-cutting requirements

- Trusted principal and active membership for every protected operation.
- Tenant ownership enforced in application queries and PostgreSQL constraints/RLS.
- Input validation at API boundaries and transactional invariant enforcement.
- Idempotency where retries can create duplicate commercial records.
- Append-only audit for material changes and authorization denials.
- No personal/contact data in logs, metrics labels, exception text or generic audit payloads.
- Unit, API, migration and real PostgreSQL RLS integration tests.
- Documentation must distinguish source presence from default-runtime activation.

## 5. Migration and rollout strategy

No migration is created by this plan.

Before any future migration:
1. Re-read the exact branch/PR head and migration registry.
2. Design additive changes; avoid destructive renames or rewrites.
3. Add tenant-aware constraints, indexes, RLS enablement, FORCE RLS and policies.
4. Validate up/down behavior against disposable PostgreSQL and existing fixtures.
5. Do not weaken RLS to make tests pass.
6. Verify least-privilege runtime database grants.
7. Run exact-head CI after each coherent increment.
8. Keep runtime activation separate from schema/code work and require provider/database/key-management approvals.

## 6. Explicit exclusions

- Merge, release, public deployment or production activation.
- Cloud resource provisioning or unapproved hosting/database/key-management selection.
- Meta/Instagram, email, SMS, payment, analytics or AI-provider connections.
- Production customer-data import.
- Autonomous messaging, scraping, browser automation or external follow-up delivery.
- Subscription billing, commissions, payout, tax, refund or payment settlement logic.
- Automatic retention/deletion before policy approval.

## 7. Next gate

The Phase 0 specification records the completed Store, Product and delegated MVP Order design contracts. Product currency/precision and maximum amount are decided: 15 integer digits, plus only the currency's permitted minor-unit fractional digits. The MVP Order design baseline is positive integer quantities, immutable price/currency snapshots, exact integer totals, no discounts/taxes/shipping/fees/price overrides/payment logic, and a constrained draft/confirmed/fulfilled/cancelled lifecycle. Follow-up permissions and AI-draft provider/permission/privacy/budget remain gated, as do infrastructure, key custody, retention and external integrations.

The Founder has authorized integrated MVP code and documentation work on the PR branch. The initial additive Store/Product schema migration has been prepared, but not applied to any live database. API routes, repository behavior and integration tests remain in progress; default/public runtime activation is not authorized. Any expansion to fractional quantities, discounts, taxes, shipping, fees, price overrides, payments, refunds, commissions, payouts or rounding requires separate design and approval.

PR #143 remains Draft/Open/Unmerged. PR #17 and PR #142 remain untouched and unmerged. No merge, release, deployment or customer-data use is authorized.


## Delegated MVP Order design baseline

The Phase 0 contract now defines the initial Order calculation and lifecycle consistently:

- Positive integer quantities only; no fractional/measured units in the first MVP.
- Product identity, unit price, currency and minor-unit exponent are snapshotted when a draft line is created.
- Exact integer multiplication and summation; reject values above the existing supported amount ceiling or signed 64-bit bounds. No rounding or clamping.
- No discount, tax, shipping, fees, tips, negotiated price overrides, currency conversion or payment behavior. Total equals subtotal.
- Draft line items remain editable until confirmation. Confirmation freezes commercial data. Draft can be confirmed/cancelled; confirmed can be fulfilled/cancelled; fulfilled/cancelled are terminal.
- Cancellation preserves the historical Order. Reports show recorded Order totals, not collected revenue or profit.

These are design defaults authorized for documentation by the Founder. They do not constitute implementation approval, accounting policy approval, or runtime activation.


## Implementation progress — Phase 1 (repository only)

- Added migration `023_rinovyx_store_profile_and_products.cjs` with additive Store profile fields on the existing `tenants` table, explicit Store timezone defaulting to UTC, paired Store currency metadata, and a tenant-owned Product table.
- Added database enforcement for valid PostgreSQL/IANA timezone names, Store currency immutability after a Product exists, Store currency selection before Product creation, Store-currency-dependent 15-integer-digit price ceiling, tenant-scoped SKU uniqueness (trimmed and case-insensitive), and Product tenant RLS with FORCE RLS.
- Added the migration to the `db:migrate:check` syntax-check script.
- The migration is source code only: it has not been applied to a live database. Product API/repository, profile API, audit events for business changes, and PostgreSQL integration coverage are not yet complete.
- The current money metadata helper uses Node ICU/CLDR through `Intl`; before it becomes the authoritative Store currency selector, its currency coverage and ISO 4217 maintenance guarantees must be independently validated or replaced with a pinned maintained ISO dataset.
- Currency changes are blocked at the database layer once a Product exists. The Order table does not exist yet; Phase 4 must extend the same invariant so any Order also permanently locks the Store currency.
- No runtime router is mounted by this migration or by this progress entry. PR #143 remains Draft/Open/Unmerged.
