# RINOVYX MVP Phase 0 — Permission Mapping and API/Domain Contracts

- Status: engineering specification for Founder review
- Scope: documentation only; no runtime or schema changes
- Repository branch: `feature/security-foundation-v1-integrated`
- Baseline reviewed: `1b0ae1ea28652735215a52ba694d56a2b6a81512`
- PR: #143 (must remain Draft/Open/Unmerged)

## 1. Purpose and non-goals

This specification translates the approved RINOVYX MVP roadmap and the existing tenant authorization implementation into a consistent first-pass contract for Store profile, Product, Lead/Customer, Follow-up, Order and reporting.

It does not authorize migrations, API routes, default-runtime mounting, provider connections, customer-data import, deployment, release or merge. It does not approve commercial, privacy, retention, payment or AI-provider decisions.

## 2. Existing repository facts (verified at the baseline SHA)

1. The tenant root already exists as `tenants(id, name, created_at)`. A RINOVYX Store is the product/domain meaning of an existing tenant; do not create a parallel `stores` root table or rename `tenants`.
2. `tenant_memberships` already constrains roles to `owner | admin | manager | editor | viewer`. The runtime `TenantRole` allow-list uses the same five values. There is no `staff` role.
3. `src/security/tenant-authorization.ts` contains a closed permission vocabulary and default-deny role policy. Unknown permission strings are denied.
4. `runAuthorizedTenantOperation` is the application boundary for tenant-owned operations: it opens the trusted tenant transaction, verifies active membership, evaluates and audits permission denial, and only then executes the protected callback.
5. The tenant transaction binds `app.tenant_id`; tenant-owned repositories must use that transaction rather than an unscoped pool query.
6. `src/api/tenant-router.ts` demonstrates the current authenticated route pattern. Its comment requires mounting behind `createAuthenticatedApiApp`; the default server entry point does not currently activate the authenticated business API.
7. The migration directory currently contains migrations through `022_api_rate_limit_counters.cjs`, with intentional gaps in numbering. Any future migration must re-read the exact branch head and migration registry; do not assume the next filename or number.
8. The existing membership authorization policy is documented as the Founder-approved initial role baseline in `docs/security/tenant-authorization-policy-v1.md`. That approval does not approve new domain permissions or sensitive business rules.

## 3. Role and permission mapping

### 3.1 Existing role mapping — retain names and behavior

| Existing role | RINOVYX operational interpretation | Existing authorization boundary |
|---|---|---|
| `owner` | Store owner | All currently declared permissions |
| `admin` | Store administrator | All currently declared permissions except security-audit read, commission management and integration management |
| `manager` | Store operations manager | Customer/product/order operations, marketing management, commission read and reports; no membership or tenant administration |
| `editor` | Store operator / staff-like user | Read access plus customer/product create-update, order create-update and marketing management; no order cancellation or tenant administration |
| `viewer` | Read-only collaborator | Read-only tenant, membership, customer, product, order, marketing, commission and reporting access |

The product UI may describe an `editor` as a staff/operator role, but API/database values remain `editor`. Do not add or rename a role without a separate compatibility and migration decision.

### 3.2 Existing permission catalog and MVP use

| MVP capability | Existing permission(s) | Notes |
|---|---|---|
| Store profile read | `tenant.read` | Existing profile route uses this |
| Store profile update | `tenant.settings.manage` | Catalogued; route not yet implemented |
| Team/member listing | `tenant.members.read` | Existing route |
| Team/member lifecycle management | `tenant.members.manage` | Existing status route; role assignment/owner transfer remain separate |
| Lead/customer read/create/update/delete | `customer.read/create/update/delete` | Existing catalog; no lead/customer business route yet |
| Product read/create/update/delete | `product.read/create/update/delete` | Existing catalog; no product business route yet |
| Order read/create/update/cancel | `order.read/create/update/cancel` | Existing catalog; order state rules still require design |
| Basic reporting | `report.read` | Existing catalog |
| Marketing | `marketing.read/manage` | Do not interpret as permission to send messages |
| Commissions | `commission.read/manage` | Outside MVP; do not expose |
| Audit/integrations | `security.audit.read`, `integration.manage` | Not part of MVP UI |

The current policy is the source of truth for exact grants. In particular, `manager` and `editor` have different order-cancellation rights. Do not reproduce an independently maintained UI-side role matrix; derive affordances from the server policy or a safe capability response.

### 3.3 Permission gaps requiring explicit policy before exposure

The current catalog has no dedicated Follow-up permissions and no AI-draft permission. Do not silently reuse `marketing.manage` for either capability.

Proposed additions for review only:
- `followup.read`, `followup.create`, `followup.update`, `followup.complete`
- `assistant.reply.draft` (draft generation only; no send capability)

These names and their role grants are proposals, not implemented permissions. Until approved and added with tests, Follow-up and AI-draft endpoints must not be exposed. Existing `customer.*` permissions can guard Lead/Customer records in the first MVP, with resource-level rules added where needed.

## 4. Domain model and ownership contracts

### 4.1 Store

- Identity: existing `tenants.id`; one tenant is one RINOVYX Store.
- Existing name: `tenants.name` is the current Store name and must remain authoritative unless a reviewed compatibility design says otherwise.
- Approved Store profile contract for the MVP:
- Store name is required and continues to use the existing `tenants.name` field; do not duplicate it in a new profile table.
- Optional profile fields: business description (maximum 500 characters), public business email, public business phone number and website URL.
- Public contact fields are business-facing contact details, not authentication or account-recovery identifiers. Do not silently copy personal account contact details into them.
- Validate supplied email and URL syntax and normalize phone numbers only under an explicitly documented format; do not claim contact ownership verification unless a separate verification policy is approved.
- Store profile updates require `tenant.settings.manage` and a tenant-scoped transaction. Changes to profile settings must be auditable without copying unnecessary contact values into audit payloads.
- Extend the existing `tenants` record additively; do not create a parallel `stores` root or a second source of truth for Store name.

Approved Store timezone contract for the MVP:
- The Store owner explicitly selects a valid IANA timezone identifier during Store creation. If no selection is made, persist the explicit default `UTC`; never infer a timezone from IP address, device/browser locale or language.
- Persist instants/timestamps in UTC. Use the Store's configured IANA timezone for local display, calendar boundaries, date-based reports and date-sensitive Store workflows.
- Use a timezone-aware library/database implementation backed by the IANA timezone database; do not implement daylight-saving transitions with manual offsets.
- A timezone change is a Store settings change protected by `tenant.settings.manage` and must be auditable. It changes future local presentation and calendar interpretation only; it must not rewrite stored UTC instants or historical event timestamps.
- Until a Store timezone is explicitly available, use UTC rather than guessing.

### 4.2 Product

Proposed logical fields:
- `productId`: server-generated UUID
- `tenantId`: tenant ownership, never accepted as proof of access
- `name`: required, bounded text
- `description`: optional text
- `sku`: optional; when provided, it must be unique within the same Store. SKU normalization/case-sensitivity rules remain to be specified before implementation.
- `priceAmount`: decimal-safe amount, represented in JSON as a decimal string
- `currency`: ISO 4217 code, subject to Founder decision on single-Store versus per-product currency
- `status`: proposed `draft | active | archived`
- `createdAt`, `updatedAt`, and optimistic concurrency/version metadata

Do not use binary floating point as authoritative money. Do not add inventory, variants, tax, discounts, payment, commission or payout behavior in this phase. Product deletion policy: a Product that has never been referenced by an Order may be permanently deleted. Once a Product has been referenced by at least one Order, permanent deletion is prohibited; it may only be archived so historical Order records remain intact. Archival is reversible: an authorized user may restore an archived Product to the active catalog. Restoring it must not alter historical Order snapshots. Order items must snapshot product name/reference, unit price and currency at order time.

### 4.3 Lead and Customer

- A Lead/Customer record belongs to exactly one tenant.
- A Lead may later be converted/linked to a Customer only through an explicit, audited lifecycle operation; avoid duplicate parallel records without a defined conversion rule.
- Source attribution is structured but may be `manual`, a known source, or `unknown`; never invent an Instagram attribution from incomplete data.
- Contact fields are personal data: minimize collection, redact from logs and generic audit payloads, and do not send to an AI provider without separate approval.
- Do not ingest message histories, scrape Instagram or connect unofficial APIs.

### 4.4 Follow-up

- Internal task linked to a Lead/Customer in the same tenant.
- Proposed states: `open | completed | cancelled`; due date and optional active-member assignee.
- Parent and assignee must be validated in the same tenant transaction.
- No email, SMS, push, social-message delivery or autonomous sending.

### 4.5 Order

- An Order is a manually recorded operational commitment, not a payment, invoice, proof of collection or accounting settlement.
- An Order may optionally link one Customer/Lead. Every linked record and every Product line item must belong to the same tenant; cross-tenant references fail closed.
- MVP quantity is a positive whole number (integer) per line item. Fractional quantities for weight, length or other measured units are deferred; do not approximate them or introduce implicit rounding.
- At draft creation, each line item snapshots the selected Product's name/reference, SKU when present, unit price in integer minor units, Store currency code and ISO 4217 minor-unit exponent. Later Product edits, price changes, archival or deletion must not rewrite the snapshot.
- A line total is exact integer arithmetic: snapshotted unit-price minor units multiplied by the positive integer quantity. Order subtotal/total is the exact sum of line totals.
- The Order total has no additional components in the MVP: no discount, tax, shipping, service fee, tip, commission or currency conversion. Therefore `total = subtotal = sum(line totals)`.
- No manual line-price override in the first MVP. If a negotiated price or discount is needed, record it outside the system until a separately designed policy exists; do not mutate the Product price or silently introduce a discount.
- Reject an Order if any line total or aggregate total exceeds the supported monetary maximum (15 integer digits plus the Store currency's permitted minor-unit precision), if exact integer arithmetic would overflow signed 64-bit storage, or if any input precision is invalid. Never round, clamp or truncate.
- Draft Orders may have line items added, changed or removed. Once confirmed, the Order's commercial snapshot and totals are immutable. A confirmed Order may be fulfilled or cancelled; cancellation preserves the complete historical record and does not erase or reprice it. Fulfilled and cancelled are terminal in the MVP; no reopen or reverse transition.
- Proposed lifecycle: `draft -> confirmed -> fulfilled` or `draft -> cancelled`; `confirmed -> cancelled` is also permitted. No other transition is valid.
- No payment credentials, payment gateway, collection tracking, refund, commission, payout, tax calculation or settlement logic.
- Reports must call these recorded Order totals, never collected revenue, net revenue or profit.

## 5. Proposed API contracts (not implemented)

All routes below are proposed under the authenticated API composition boundary. They must not be mounted in the default runtime as part of Phase 0.

| Resource | Proposed route | Permission | Contract summary |
|---|---|---|---|
| Store profile | `GET /tenant/profile` | `tenant.read` | Existing route; returns tenant id and name |
| Store profile | `PATCH /tenant/profile` | `tenant.settings.manage` | Allow-listed profile fields only; version-aware update |
| Products | `GET /products` | `product.read` | Tenant-scoped list with bounded pagination/filtering |
| Product | `POST /products` | `product.create` | Validate fields; server assigns ID and tenant |
| Product | `GET /products/:productId` | `product.read` | Tenant-scoped lookup; no cross-tenant existence leak |
| Product | `PATCH /products/:productId` | `product.update` | Allow-listed patch, version check and audit |
| Product | `DELETE /products/:productId` | `product.delete` | Permanently delete only if no Order references the Product; otherwise reject permanent deletion. Provide explicit archive and restore lifecycle operations guarded by the approved Product update permission. |
| Leads/Customers | `/customers` resource family | matching `customer.*` | Manual CRUD and explicit conversion/link operation |
| Follow-ups | `/follow-ups` resource family | proposed `followup.*` | Internal tasks only; blocked pending permission approval |
| Orders | `/orders` resource family | matching `order.*` | Manual draft/confirm/fulfil/cancel lifecycle; immutable snapshots after confirmation; exact totals |
| Reports | `GET /reports/summary` | `report.read` | Tenant-scoped counts and recorded Order totals grouped by the Store's single currency and status; never payment/revenue/profit claims |

API invariants:
- Authentication must produce a trusted `AuthenticatedPrincipal`; caller-supplied user or tenant identifiers never establish identity.
- Tenant selector is only a selector. Membership, permission and resource ownership must be verified in the transaction.
- Every tenant-owned read/write uses `runAuthorizedTenantOperation` (or a reviewed equivalent preserving its transaction/audit semantics).
- Validate input at the HTTP boundary and enforce relational/business invariants transactionally.
- Use parameterized SQL, bounded pagination, explicit response DTOs and generic authorization errors that do not reveal cross-tenant resource existence.
- Material writes and lifecycle transitions require appropriate audit events. Never put contact data or secrets in audit payloads.
- Use idempotency for create operations where retries could duplicate commercial records.
- A route existing in source does not mean it is active; runtime composition must be verified separately.

## 6. Proposed additive schema direction (design only)

No migration is created by this specification.

### Store profile
- Extend the existing `tenants` row rather than creating `stores`.
- Add only approved nullable profile columns in a future additive migration; retain `tenants.id` and `tenants.name`.
- Keep operational identity and membership foreign keys stable.
- Add field constraints and update metadata only after field and privacy decisions are settled.

### Products and Orders
- Introduce a tenant-owned `products` table with UUID primary key and `tenant_id` foreign key to `tenants(id)`.
- Introduce tenant-owned `orders` and `order_items` with same-tenant relational integrity. An item references its Product while preserving immutable-at-order product name/reference, optional SKU, unit-price minor units, currency code and minor-unit exponent.
- Use restrictive Product references so a Product with Order history cannot be permanently deleted. Draft item edits are transactional; confirmed Order snapshots and totals are immutable.
- Store quantities as positive integers in the MVP. Compute line totals and Order totals using exact integer arithmetic; enforce the supported amount ceiling and signed 64-bit bounds before persistence. No fractional quantities or rounding.
- No discount, tax, shipping, fees, payment, refund, commission, payout or currency-conversion columns/logic in this increment.
- Enforce tenant-scoped uniqueness for non-null SKU values, using the approved Store-level uniqueness rule. Define normalization/case-sensitivity and the matching database constraint before implementation.
- Add tenant-scoped indexes for list/status/name access patterns after query design.
- Enable and FORCE RLS with both `USING` and `WITH CHECK` bound to `current_setting('app.tenant_id', true)`.
- Add explicit least-privilege database grants; do not assume the migration owner role is the runtime role.
- Enforce Order-to-Product references so a Product referenced by any Order cannot be permanently deleted (for example, restrictive foreign-key behavior). Products with no Order references may be permanently deleted; referenced Products may only be archived. Archival must be reversible through an authorized restore operation, without changing historical Order snapshots.
- Validate up/down behavior, constraints, RLS and cross-tenant isolation in disposable PostgreSQL integration tests.

Migration numbering and registry must be re-read immediately before any future migration. The currently observed highest migration is `022_api_rate_limit_counters.cjs`; this is an observation, not authorization or a reserved migration number.

## 7. Required tests before implementation can be considered complete

- Role/permission matrix tests for every exposed operation; unknown permissions fail closed.
- Missing principal, inactive membership, cross-tenant selector/resource mismatch and unauthorized role cannot invoke protected callbacks.
- Store profile cannot update identity or security-controlled columns.
- Product validation, tenant-scoped SKU uniqueness (trimmed and case-insensitive), optimistic concurrency, permanent deletion only when no Order references exist, reversible archive/restore behavior after an Order reference exists, and immutable Order snapshots.
- Order tests cover positive integer quantities, exact line multiplication and summation, currency/exponent snapshots, maximum amount and BIGINT overflow rejection, no rounding, no price override, draft-only item editing, immutable confirmed Orders, permitted lifecycle transitions, and cancellation preserving history.
- Report tests distinguish recorded Order totals from collected payments, revenue and profit, and group totals by the Store's single currency/status.
- PostgreSQL integration proves cross-tenant reads and writes are blocked under the actual non-owner runtime role with forced RLS.
- Audit rows are tenant-scoped and append-only; required audit failure fails the operation closed.
- API tests verify response DTOs, pagination bounds, generic 404 behavior and authentication/CSRF middleware ordering.
- No test or API contract introduces external message sending, scraping, payment collection or AI-provider calls.

## 8. Remaining approval gates before schema/API implementation

The following are still deliberately gated and must not be inferred from the delegated design work:
1. Follow-up permission names and exact role grants.
2. Whether AI draft generation is included in the first pilot; if yes, separately approve a dedicated permission, provider, permitted context/data minimization, retention and spend limit.
3. External provider, hosting, database, key-management, privacy/retention, backup and deployment choices.
4. Any future fractional Product quantities, negotiated line-price overrides, discounts, tax, shipping, fees, payments, refunds, commissions, payouts, currency conversion or rounding policy.
5. Contact verification, invitation delivery and other external identity/delivery policies.

The Store profile, timezone, currency, SKU, Product lifecycle and Product monetary constraints recorded in the Founder decision sections below are settled as policy. The Order calculation and lifecycle defaults above are engineering design decisions made under the Founder-delegated authority to complete the MVP design; they do not activate code or runtime behavior. The existing Founder-approved membership role matrix remains unchanged.

## 9. Exit criteria and next gate

Phase 0 documentation is ready for review when this mapping and contract are read back from the branch and the exact commit is recorded. The next code-bearing increment may cover Store profile and Product only after the relevant Founder decisions are resolved and implementation is explicitly authorized. Follow-up and AI drafting remain separately gated.

PR #143 must remain Draft/Open/Unmerged. No merge, release, public deployment, default runtime activation or customer-data use is authorized.


## Founder decision record — Store profile and timezone policy

- Decision: the MVP Store profile consists of the existing required Store name plus optional business description (maximum 500 characters), public business email, public business phone number and website URL.
- Store name remains `tenants.name`; profile extension is additive and must not create a parallel Store root or duplicate name field.
- Public business contact details are distinct from owner authentication/account-recovery details. No automatic copying of personal account contact data is permitted.
- Profile changes are authorized by the existing `tenant.settings.manage` permission within a tenant-scoped transaction and must be auditable while minimizing personal/contact data in audit records.
- Decision: the Store owner selects an IANA timezone during Store creation. If none is selected, the system explicitly stores `UTC`; no location, IP, language or device/browser inference is permitted.
- Store timestamps represent UTC instants. Local display, calendar boundaries and date-based Store reports use the configured IANA timezone and its timezone-database rules, including daylight-saving changes.
- A later timezone change is a protected and auditable Store settings change. It affects future local display and calendar interpretation but never rewrites stored UTC instants or historical event timestamps.
- This is a product/architecture policy decision only. It does not implement profile fields, validation, timezone selection UI, APIs, migrations, audit behavior or runtime activation.

## Founder decision record — Store currency for MVP

- Decision: **one currency per Store** for the initial RINOVYX MVP.
- Meaning: every Product in a Store uses the same Store-level currency; individual Products cannot choose a different currency.
- Rationale: keep the first version simple and avoid mixed-currency totals and reporting complexity.
- This decision does not select the Store's actual currency. The Store's currency code must be explicitly configured; do not assume GBP, IRR, USD or any other currency from location or language.
- Product prices remain decimal-safe strings in API contracts and must use the Store's configured ISO 4217 currency.
- Changing a Store's currency after Products or Orders exist requires a separately designed policy; do not silently reinterpret or convert historical amounts.

## Founder decision record — Store currency selection and change control

- Decision: **the Store owner selects the Store's single currency during Store creation**.
- The selected currency applies to the Store and all of its Products; Product-level currency selection is not supported in the MVP.
- The currency must be an explicit owner selection using a valid ISO 4217 currency code. It must not be inferred from the owner's location, device locale, language or IP address.
- A later change to the Store currency is allowed only while the Store has **no Products and no Orders**, and only after explicit owner confirmation.
- Once at least one Product or Order has been recorded, changing the Store currency is blocked in the MVP. This protects existing price and Order history from being reinterpreted under a different currency.
- Any future exception or migration path after Products or Orders exist would require a separately designed and explicitly Founder-approved policy covering authorization, historical amount interpretation, audit trail and data integrity; no such path is approved now.
- This is a Founder product-policy decision recorded for design. It does not implement a setup flow, currency-change endpoint, migration, conversion, runtime behavior or permission grant.


## Founder decision record — Store currency change eligibility

- Decision: **the Store currency may be changed only before the Store has any Products or Orders**, and only with explicit confirmation by the Store owner.
- If one or more Products or Orders exist, currency change is blocked for the MVP.
- Rationale: preserve the meaning and integrity of existing product prices and order snapshots; do not silently reinterpret historical amounts or convert them.
- Any future exception for a Store with existing Products or Orders requires a separately designed and explicitly Founder-approved policy. No exception, conversion flow, migration or runtime behavior is authorized by this decision.


## Founder decision record — Product SKU policy

- Decision: **SKU is optional** for a Product in the initial RINOVYX MVP; a seller may create a Product without entering an SKU.
- If an SKU is provided, it must be **unique within that Store**; two Products in the same Store cannot share the same SKU.
- This does not require global uniqueness across different Stores.
- SKU comparison policy: trim leading and trailing whitespace before checking uniqueness, and compare case-insensitively. Therefore, values such as `ABC-12` and `abc-12` are treated as the same SKU within one Store.
- SKU remains optional, and uniqueness is enforced within the Store only after the agreed trimming and case-insensitive comparison. This decision does not prescribe a global uniqueness constraint or a particular display-casing/storage representation.
- No migration, API, validation code or runtime behavior is implemented by this documentation decision.


## Founder decision record — Product deletion and archival policy

- Decision: a Product that has never been used in any Order may be permanently deleted.
- Once a Product has been referenced by at least one Order, it must not be permanently deleted; it may only be archived.
- **Archival is reversible:** an authorized user with the applicable Product update permission may restore an archived Product to the active catalog.
- Restoring a Product does not rewrite, reprice or otherwise alter any historical Order or its immutable item snapshots.
- The rule is based on whether any Order references the Product, not merely the Product's current status.
- This is a product-policy decision for the MVP design. It does not implement DELETE/archive/restore endpoints, database constraints, migrations, repository behavior or runtime activation; those require the separately authorized implementation phase.


## Founder decision record — Product price precision and monetary representation

- Decision: the Store's explicitly selected ISO 4217 currency determines the permitted fractional precision for Product prices. Use the currency's ISO 4217 minor-unit exponent (for example, zero, two or three fractional digits as defined by the maintained currency metadata); do not assume every currency has two decimal places.
- API contracts represent monetary amounts as decimal strings, never as JSON binary floating-point numbers. Accept a valid decimal representation with no more fractional digits than the configured currency permits; reject excess precision rather than rounding it.
- Persist monetary values using exact integer minor units, paired with the currency code and the applicable minor-unit exponent so the amount's meaning remains unambiguous. Order line-item snapshots must preserve the currency and exponent used at order time.
- Currency metadata must come from a maintained, authoritative ISO 4217 dataset. Do not infer currency or precision from locale, language, IP address or location. Invalid, unsupported or ambiguous currency metadata must fail closed.
- No automatic rounding is authorized for Product price input. Any future calculation that can produce fractional minor units (for example, a later tax, discount or allocation feature) requires a separately specified and approved rounding mode and rounding stage before implementation.
- Display formatting may be locale-aware, but display formatting must not alter the stored amount or its currency/exponent interpretation.
- Founder decision: the maximum Product price has **15 digits before the decimal separator**, with fractional precision determined by the Store currency's ISO 4217 minor-unit exponent. The amount is rejected if its integer part exceeds 15 digits or its fractional part exceeds the currency exponent; never clamp or round it. With a three-digit exponent, the maximum is `999999999999999.999` (minor-unit integer `999999999999999999`), which fits within a signed 64-bit integer (`BIGINT`). The implementation must still validate positive-range bounds and use exact integer arithmetic.
- No larger amount, additional precision or per-currency exception is authorized without a separate Founder decision.
- This is a product/architecture policy decision only. It does not implement money libraries, currency metadata loading, database columns, migrations, validation code, APIs, rounding behavior or runtime activation.


## MVP Order calculation and lifecycle — delegated design baseline

- The first MVP supports only positive whole-number quantities. Fractional/measured quantities are deferred to avoid introducing an unapproved precision and rounding model.
- An Order line snapshots the Product's identity/display data and exact unit price, currency and minor-unit exponent at draft creation. A line total is unit-price minor units multiplied by an integer quantity; Order total is the exact sum of line totals.
- No discounts, taxes, shipping, fees, tips, price overrides, payment collection, refunds, commissions, payouts or currency conversion are included. In the MVP, total equals subtotal and the sum of line totals.
- Reject invalid precision, non-positive/non-integer quantities, per-line or aggregate totals above the supported 15-integer-digit amount limit, and any signed 64-bit overflow. Never round, clamp or truncate.
- Draft items are editable. Confirmation freezes the Order's commercial snapshot and totals. A confirmed Order can be fulfilled or cancelled; draft can be confirmed or cancelled. Fulfilled and cancelled Orders are terminal. Cancellation preserves history.
- Reports expose recorded Order totals only and must not describe them as collected payments, revenue or profit.
- These are design defaults, not claims of Founder-selected commercial/accounting policy. Any expansion listed above requires separate product, accounting, permission and implementation review.
- Documentation only: no schema, migration, API, repository, UI, test implementation, provider connection or runtime activation is created by this design record.


### 4.4 Internal customer follow-ups

Follow-ups are private operational reminders attached to an active customer record. They are not customer communications and do not trigger email, SMS, push notifications, Instagram messages, external delivery, or background jobs.

- `GET /store/follow-ups`: requires `customer.read`; supports optional `status` and `customerId` filters and returns at most 100 records.
- `POST /store/follow-ups`: requires `customer.followup.manage`; requires an active customer in the same tenant, a bounded title, an explicit due instant with a UTC offset, and optional bounded notes.
- `PATCH /store/follow-ups/:followUpId`: requires `customer.followup.manage`; permits title, due instant, notes, and status updates.
- Statuses are `open`, `completed`, and `cancelled`. Completion timestamps are set by the database operation and cleared when a completed reminder is reopened or cancelled.
- Reminder instants are stored as PostgreSQL `timestamptz` (UTC instant semantics). The client displays them in the Store's configured IANA timezone; timezone changes do not rewrite the instant.
- Follow-ups are tenant-scoped with forced RLS and a composite foreign key to the same tenant's customer. Archiving a customer does not delete its follow-up history.
- Reads use `customer.read`; mutations use the dedicated `customer.followup.manage` permission, granted to owner, admin, manager, and editor roles, but not viewer.
- Mutation audit records contain the follow-up ID and tenant/actor context only, not customer contact values, reminder title, or notes.
- No autonomous reminder sender, scheduled worker, external integration, or runtime route mount is enabled by this contract.
