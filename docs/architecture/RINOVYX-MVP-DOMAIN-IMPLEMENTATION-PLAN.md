# RINOVYX MVP — Domain Implementation Plan

- Status: staged engineering plan; implementation remains gated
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
- No schema migration, route, runtime activation, external provider connection, merge, release or deployment is authorized by this plan.

## 3. Delivery phases

### Phase 0 — permission mapping and API/domain contracts

Documentation-only Phase 0 specification has been created at:

`docs/architecture/RINOVYX-MVP-PHASE-0-API-PERMISSION-CONTRACTS.md`

It records the existing role/permission mapping, proposed API contracts, Store/Product/Lead/Follow-up/Order ownership rules, additive schema direction, test requirements and unresolved Founder decisions.

The specification was read back from GitHub and committed on the PR branch. It does not authorize schema or runtime changes. Follow-up permissions and AI-draft permission remain proposals, not implemented policy.

### Phase 1 — Store profile and Product

Store profile and timezone policy are decided. The MVP profile uses the existing `tenants.name` plus optional business description (maximum 500 characters), public business email, public business phone and website URL; public contact details are separate from account/authentication identifiers. Profile changes use `tenant.settings.manage`, tenant-scoped transactions and privacy-minimized audit records. The Store owner selects an IANA timezone at creation; explicit `UTC` is stored if none is selected. Timestamps remain UTC instants, while local display and calendar/report boundaries use the Store timezone. A later timezone change is protected and auditable and never rewrites stored instants. Product currency and precision policy is now decided: use the Store's ISO 4217 minor-unit exponent, exact decimal-string API amounts, integer minor-unit persistence paired with currency/exponent, and reject excess fractional precision without rounding. The maximum Product price is also decided: 15 digits before the decimal separator, with the fractional digits limited by the Store currency's ISO 4217 minor-unit exponent. For a three-digit exponent, the maximum is `999999999999999.999`; its minor-unit integer fits signed 64-bit `BIGINT`. Values outside these limits are rejected, never rounded or clamped. Implementation must still be explicitly authorized before Phase 1 begins. The SKU policy is decided: SKU is optional, trimmed for uniqueness comparison, compared case-insensitively and unique within its Store. Product deletion policy is decided: Products with no Order references may be permanently deleted; Products referenced by any Order may only be archived, and archival is reversible through an authorized restore that leaves historical Order snapshots unchanged.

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

- Add manual Orders and immutable line-item snapshots.
- Enforce same-Store references to Products and optional Lead/Customer.
- Use exact decimal-string API amounts and integer minor-unit persistence with the Store currency and exponent; reject excess input precision. No rounding is authorized. Any future calculation requiring rounding needs a separately approved policy.
- An Order is not a payment; do not add payment, refund, commission or payout behavior.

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

Phase 0 documentation is complete and available for review. Product currency/precision and maximum amount are decided: 15 integer digits, plus only the currency's permitted minor-unit fractional digits. Remaining Founder decisions listed in the Phase 0 specification are still open. After those decisions, a separate explicit implementation authorization is required before creating Store-profile/Product migrations, repositories or routes.

PR #143 remains Draft/Open/Unmerged. PR #17 and PR #142 remain untouched and unmerged. No merge, release, deployment or customer-data use is authorized.
