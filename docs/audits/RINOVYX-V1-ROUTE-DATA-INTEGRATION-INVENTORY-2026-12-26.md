# RINOVYX V1 — Route, Data and Integration Dependency Inventory

**Audit date:** 2026-12-26  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Audit branch:** `engineering/rinovyx-v1-engineering-audit-20261226`  
**Audited HEAD:** `87a9b8eef95fa4579f6c1904598ca389add98361`  
**Baseline:** `integration/rinovyx-v1-staged-finance-20261222` at `89efb36ef262046fc88bb50c3a1137cef6992663`

This is a source-level inventory, not a production-readiness certificate. Route paths below were extracted from the router source on the audited branch. Where an endpoint's permission or idempotency behavior was not individually traced to its handler and tests, it is deliberately not inferred.

## 1. Runtime composition and trust boundaries

- `createRinovyxAuthenticatedApiApp` composes the authenticated router, public storefront router, public order-case router and public-review router.
- The authenticated API is mounted at `/api` only after the OIDC security BFF and the PostgreSQL-backed web-session middleware. Session authentication and CSRF validation run before the protected JSON body parser and authenticated handlers.
- The public storefront/router set is mounted before the authenticated `/api` session gate. Those endpoints are intentionally unauthenticated; they must rely on narrow input validation, endpoint rate limits, privacy-safe responses and narrowly scoped database functions. The public JSON parser is bounded to 100 KB.
- Platform finance endpoints have an additional finance-operator session gate, followed by platform authorization and fresh MFA step-up for sensitive financial actions.
- The external `/v1` agentic API is optional and is not mounted unless explicitly enabled. The authenticated API itself defaults disabled in configuration; activation requires the reviewed non-production staging configuration and dedicated secrets.
- The authenticated router's child modules independently check the trusted principal and, for tenant operations, membership, permission, tenant transaction and RLS context. Observed patterns include `getAuthenticatedPrincipal`, `runAuthorizedTenantOperation` and buyer-context wrappers.
- RINA catalog reads use `marketing.read`; RINA conversation writes use `marketing.manage`, a tenant-scoped transaction, security audit and a mandatory `Idempotency-Key`. RINA provider configuration is loopback-only when enabled, consistent with the zero-AI-spend rule.

## 2. Public, unauthenticated routes

These are mounted outside the authenticated `/api` session gate. They are public by design, not anonymous trust-free operations.

### Public storefront and marketplace — `rinovyx-public-storefront-router.ts`

| Method | Route |
|---|---|
| GET | `/products/:productId` |
| GET | `/` |
| GET | `/api/public/storefront` |
| GET | `/api/public/storefront/products/:productId/image` |
| GET | `/api/public/marketplace/stores/:storeSlug/products/:productId/image` |
| GET | `/seller/invite` |
| POST | `/api/public/growth/landing` |
| POST | `/api/public/storefront/attribution-proof` |
| POST | `/api/public/storefront/deposit-quote` |
| POST | `/api/public/storefront/orders` |
| POST | `/api/public/storefront/orders/platform-deposit-instructions` |
| POST | `/api/public/storefront/orders/deposit-payment-declaration` |
| POST | `/api/public/storefront/orders/payment-instructions` |
| POST | `/api/public/storefront/orders/current-status` |
| POST | `/api/public/storefront/orders/seller-contact` |
| POST | `/api/public/storefront/orders/delivery-response` |
| GET | `/api/public/marketplace/config` |
| GET | `/api/public/marketplace/catalogue` |

Legacy buyer receipt-evidence, receipt-confirmation, token-status and platform-managed delivery-deadline paths are deliberately failed closed by early middleware (404) even though legacy handlers remain in the file. The buyer receipt-evidence read path is also behind the retired-flow guard. Do not revive these paths as part of V1.

### Public review and order-case routes

- `rinovyx-review-router.ts`: GET `/api/public/storefront/reviews/:slug`; POST `/api/public/storefront/orders/reviews`; POST `/api/public/storefront/orders/reviews/:reviewId/report`.
- `rinovyx-buyer-order-case-router.ts`: POST and GET `/api/public/storefront/orders/cases`; POST `/api/public/storefront/orders/cases/:caseId/respond`.

The public order-intent route has bounded validation and per-store idempotency in the implementation lineage. Public endpoints also use persistent PostgreSQL rate-limit namespaces in the production composition. Every public mutation still requires handler-by-handler abuse, replay and privacy verification.

## 3. Authenticated `/api` routes

The following paths are relative to the `/api` mount.

### Tenant, workspace and dashboard

- `tenant-router.ts`: POST `/tenant`; GET `/tenant/profile`; GET `/tenant/members`; PATCH `/tenant/members/:membershipId/status`.
- `rinovyx-workspace-router.ts`: GET `/workspaces`.
- `rinovyx-dashboard-router.ts`: GET `/workspaces/:tenantId/dashboard`; GET `/store/dashboard`.

### Seller store, products and inventory

- `rinovyx-store-router.ts`: GET/PATCH `/store/receiving-details`; GET/PATCH `/store/profile`; GET/POST `/store/products`; PATCH `/store/products/:productId`; PATCH `/store/products/:productId/archive`; POST/GET `/store/products/:productId/image`; GET/PATCH `/store/storefront`; POST `/store/storefront/publish`; POST `/store/storefront/unpublish`.
- `rinovyx-inventory-router.ts`: GET/PATCH `/store/products/:productId/inventory`.

### Orders, fulfilment and cases

- `rinovyx-order-router.ts`: GET `/store/orders/:orderId`; GET `/store/orders`; GET `/store/orders/:orderId/buyer-contact`; GET `/store/orders/:orderId/shipping-details`; POST `/store/orders`; PATCH `/store/orders/:orderId`; POST `/store/orders/:orderId/payment-receipt`; POST `/store/orders/:orderId/confirm`; POST `/store/orders/:orderId/fulfill`; POST `/store/orders/:orderId/cancel`.
- `rinovyx-fulfillment-router.ts`: GET `/store/orders/:orderId/fulfillment`; POST `/store/orders/:orderId/fulfillment/advance`; POST `/store/orders/:orderId/delivery-notice`; POST `/store/orders/:orderId/delivery-deadline-extension`.
- `rinovyx-order-case-router.ts`: GET `/store/orders/:orderId/customer-cases`; POST `/store/orders/:orderId/customer-cases/:caseId/respond`.
- `rinovyx-review-router.ts`: GET `/store/reviews`; POST `/store/reviews/:reviewId/respond`.

### Customers and follow-up

- `rinovyx-customer-router.ts`: GET/POST `/store/customers`; PATCH `/store/customers/:customerId`; POST `/store/customers/:customerId/convert`; PATCH `/store/customers/:customerId/archive`.
- `rinovyx-follow-up-router.ts`: GET/POST `/store/follow-ups`; PATCH `/store/follow-ups/:followUpId`.

### Marketing and RINA

- `rinovyx-growth-router.ts`: GET `/growth/attribution`; GET `/growth/referrals`; GET/POST `/growth/links`; GET `/growth/links/:linkId/qr`; POST `/growth/links/:linkId/disable`.
- `rinovyx-marketing-router.ts` mounts the legacy `/marketing/campaigns` subrouter.
- `rinovyx-marketing-agent-router.ts`: GET `/marketing/agent/catalog-search`; GET `/marketing/agent/catalog/:productId`; POST `/marketing/agent/conversation`. Catalog access is tenant-scoped and read-only; conversation execution is permission-gated, audited and idempotency-keyed. Publication is not enabled by this draft endpoint.
- Buyer and seller companion assistants are not mounted by this V1 authenticated-router composition; they remain outside the V1 RINA marketing scope.

### Buyer wallet and engagement

- `rinovyx-buyer-wallet-router.ts`: POST `/buyer/orders/:orderId/claim`; GET `/buyer/orders/:orderId/fee-checkout-quote`; POST `/buyer/orders/:orderId/fee-checkouts`; POST `/buyer/fee-checkouts/:checkoutId/cash-declarations`; POST `/buyer/fee-checkouts/:checkoutId/capture`; GET `/buyer/wallet`; GET `/buyer/wallet/credit-offers`; GET `/buyer/wallet/entries`.
- `rinovyx-buyer-engagement-router.ts`: GET/POST/DELETE `/buyer/saved-items` resources (products and sellers); GET/PUT `/buyer/preferences`; GET/POST/DELETE `/buyer/saved-searches`.

**Critical gate:** the buyer fee-checkout reservation, cash-declaration and capture feature flags are literal `false` in the audited source. Do not activate them until the full financial, refund, legal-rights and replay/idempotency lifecycle is reconciled and tested.

### Seller terms, commission and phone verification

- `rinovyx-commission-router.ts`: GET `/commission/policy`; POST `/commission/policy/accept`.
- `rinovyx-seller-terms-router.ts`: GET `/seller/deposit-terms`; POST `/seller/deposit-terms/accept`.
- `rinovyx-phone-otp-router.ts`: POST `/phone-verification/challenges`; POST `/phone-verification/challenges/:eventId/verify`. The SMS provider is optional and is not assumed active merely because the routes exist.

### Platform operations

- `platform-finance-router.ts`: GET `/finance/capabilities`; GET `/finance/deposit-declarations`; GET `/finance/deposit-declarations/:declarationId`; POST verify/reject declaration; POST buyer-wallet credit approval; GET refund queue/detail/evidence; POST refund beneficiary and completion; GET buyer fee cash declarations; POST verify/reject buyer fee cash declaration.
- `platform-seller-identity-router.ts`: POST `/seller-identity-verifications`.
- `platform-case-review-router.ts`: GET `/customer-cases`; GET `/customer-cases/:caseId`.
- `platform-purchase-notification-router.ts`: GET `/purchase-notifications`; POST `/purchase-notifications/:notificationId/read`.
- `platform-review-moderation-router.ts`: GET `/customer-reviews`; POST `/customer-reviews/:reviewId/moderate`.
- `rinovyx-agentic-api-key-management-router.ts`: GET/POST `/tenants/:tenantId/agentic-api-keys`; POST `/tenants/:tenantId/agentic-api-keys/:keyId/rotate`; DELETE `/tenants/:tenantId/agentic-api-keys/:keyId`.

The finance router also contains a literal disabled flag for buyer fee-cash review. Platform finance is separately session-gated and permission/MFA protected; it is not an ordinary seller endpoint.

## 4. Data and persistence inventory

This is a verified partial logical map based on migration sources, API SQL and integration-test references. It is not a complete table-by-table schema dump.

| Domain | Verified persistence objects / boundaries | Main access path |
|---|---|---|
| Tenant and membership | Tenant-scoped business data, membership and permission checks; tenant transaction context and RLS | Authenticated tenant routers through `runAuthorizedTenantOperation` |
| Store and catalogue | Products, storefront/profile data, inventory, immutable order-item/product snapshots, private product-image objects and cleanup/quota controls | Seller store/inventory routers; public catalogue reads through narrow public functions |
| Orders and buyer privacy | `orders`, `order_items`, encrypted private buyer contact/shipping data, buyer order/account links, public order receipt confirmations | Order/public storefront routers; contact disclosure through restricted database functions |
| Deposit and financial evidence | `rinovyx_deposit_order_snapshots`, `rinovyx_deposit_payment_declarations`, append-only `rinovyx_deposit_ledger_events`; verified-deposit event is the authoritative manual-review result | Public declaration path plus platform finance verification; no trust in buyer-supplied receipt alone |
| Double-entry platform accounting | `rinovyx_financial_accounts`, `rinovyx_financial_journal_batches`, `rinovyx_financial_journal_lines`, settlement holds/events and `rinovyx_financial_outbox` | Restricted finance executors and audited platform finance operations |
| Buyer wallet | `rinovyx_buyer_wallets`, `rinovyx_buyer_wallet_ledger_entries`, reservations and reservation events | Buyer wallet API and restricted database functions; checkout/capture flags remain off |
| Platform wallet and order claim | `rinovyx_platform_wallet_accounts`, platform wallet journal batches/lines, buyer order/account links | Buyer claim and platform wallet accounting functions |
| Buyer retention | Saved products, saved sellers, growth preferences, interest categories and saved searches | Buyer engagement API and RLS-protected buyer context |
| RINA lead discovery | `rinovyx_rina_prospect_preferences`, `rinovyx_rina_prospect_sources`, `rinovyx_rina_prospect_usage_events`, `rinovyx_rina_lead_events`, `rinovyx_rina_prospect_source_retry_state` | RINA source registry, lead queue and worker persistence adapters; live worker requires explicit consent gate |
| Seller identity and reviews | `rinovyx_seller_identity_verifications`, seller terms acceptances, order-backed review/events/responses/reports | Platform identity verification, seller terms and review routers |
| Authentication and sessions | PostgreSQL web sessions/login transactions, external identity lifecycle and revocation outboxes; migration 191 removes broad runtime grants | OIDC BFF and PostgreSQL session store; migration 201 is a required pending ACL repair |

### Database security findings

- CI on the audited SHA passed disposable PostgreSQL RLS/session integration and historical migration-upgrade jobs. These are isolated test databases, not Neon production/staging evidence.
- Migration 191 deliberately removes broad direct grants from `rinovyx_runtime`, leaving the NOLOGIN `infinyx_app` privilege group as the reviewed grant boundary.
- The currently open PR #369 adds migration 201 to restore only the specific session/login-transaction grants required by the actual restricted runtime login. Its migration documentation explicitly notes that several auth metadata tables do not have row-level security in the inspected staging schema; they therefore have table-level read-only visibility constrained by application queries, not per-user database isolation. This remains a residual design consideration.
- Migration 200 is present on the audited baseline and removes retired delivery-deadline fields from the public order-status function. The historical 72-hour seller delivery deadline and platform-managed extension flow must not be reintroduced.
- The baseline migration source set reaches 200. The next four proposed migrations are spread across three open PRs: 201 (#369), 202 (#370), 203 and 204 (#371). Their ancestry is not yet a single reviewed stack.

## 5. Open integration stack — release blockers

All three PRs below are open, draft and unmerged, each based directly on the same integration baseline. They are not yet one serially rebased stack.

| Order | PR | Proposed change | Exact head | Observed check status |
|---|---|---|---|---|
| 1 | [#369](https://github.com/hamidyaghobi70-beep/infinyx/pull/369) | Migration 201: minimum PostgreSQL ACLs for actual OIDC/session runtime login | `229bdeeaf1b9da43a0e046cb16a63787619b7480` | CI, Core Engine, PostgreSQL 17 rehearsal and Browser E2E succeeded |
| 2 | [#370](https://github.com/hamidyaghobi70-beep/infinyx/pull/370) | Migration 202: exact customer/seller label «کارمزد رینوویکس», V6 policy and V11 seller terms; associated API/UI copy and tests | `44bfb777f84078be124e7cf89c4a8d1478b11963` | Earlier runs succeeded; runs associated with the latest push were cancelled. Exact-head green checks still need confirmation |
| 3 | [#371](https://github.com/hamidyaghobi70-beep/infinyx/pull/371) | Migrations 203–204: refund-event chronology guard and verified-deposit buyer-contact disclosure gate | `8df88f980ec429f372d450f2bc9c38576fc2b03d` | CI, Core Engine and Browser E2E succeeded |

### Integration constraints

1. Reconcile/rebase in numeric dependency order 201 → 202 → 203 → 204 on one isolated engineering integration branch, then run the complete exact-head CI and migration rehearsal again. Do not treat the three independent PR green checks as proof that the combined stack is green.
2. PR #369 changes `.github/workflows/ci.yml`, which overlaps the CI workflow path already adjusted on this engineering branch. Reconcile the diff rather than blindly copying either version.
3. PR #370 changes `public/index.html` and seller-facing copy. PR #377 is the separate design/UI branch and also changes `public/index.html`. Preserve the design branch's visual implementation; port only approved terminology/content semantics through a reviewed conflict resolution. Do not overwrite design assets or styling.
4. PR #371's refund chronology and buyer-contact disclosure gates are financially and privacy significant. Preserve them in the final stack; verify refund reversal linkage, chronological ordering, tenant scoping and buyer-contact consent in disposable PostgreSQL.
5. The current base has 200 migrations; do not run the proposed 201–204 migrations on Neon or any persistent database as part of this audit. First prove a single ordered source manifest, the expected historical ledger, forward-upgrade behavior and a second-run no-op in a disposable database.
6. No merge, deploy, real payment, SMS activation, live migration, external AI spend or paid infrastructure is authorized by this audit.

## 6. Next engineering actions

- Obtain the final macOS result for CI run [51955095406](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/51955095406); all other enumerated CI jobs and both Browser E2E jobs passed on the audited SHA.
- Build a complete exact-head migration manifest with file hashes and dependency edges for migrations 001–204, then validate the ordered ledger against the historical baseline in disposable PostgreSQL.
- Reconcile PR #369/#370/#371 into one isolated branch without touching PR #377 design files.
- Expand this partial route inventory into a machine-checked endpoint matrix containing handler permission, tenant context, RLS dependency, idempotency behavior and named test coverage per route.
- Build a complete table/function/RLS/executor-role/API reader-writer map from migrations and SQL tests. Do not infer live Neon state from source or CI.


## 7. Permission, tenant and replay-control observations

The following permission identifiers are present in the corresponding handler source. This is a module-level summary; each route still needs its own final endpoint row in the machine-checked acceptance matrix.

| Router | Observed permissions / access boundary |
|---|---|
| Store | `product.read`, `product.create`, `product.update`, `tenant.read`, `tenant.settings.manage` |
| Inventory | `product.read`, `product.update` |
| Orders | `order.read`, `order.create`, `order.update`, `order.buyer_contact.read`, `order.shipping_details.read` |
| Fulfilment | `order.read`, `order.update` |
| Customers | `customer.read`, `customer.create`, `customer.update` |
| Follow-up | `customer.read`, `customer.followup.manage` |
| Order cases | `order.read`, `order.update` |
| Seller reviews | `order.read`, `order.update` |
| Growth | `marketing.read`, `marketing.manage` |
| Dashboard | `report.read` |
| Commission / seller terms | `tenant.read`, `tenant.settings.manage` |
| Tenant membership | `tenant.read`, `tenant.members.read`, `tenant.members.manage` |
| RINA | `marketing.read`, `marketing.manage`; tenant context, audit sink and idempotency key |
| Buyer wallet / engagement | Authenticated buyer principal and buyer-context transaction wrappers; do not substitute seller tenant permission checks |
| Platform finance | Explicit platform permission including `platform.finance.payment.verify`, separate finance session and MFA step-up |
| Other platform review/identity routes | Platform principal/authorization gates; the exact per-action permission mapping must be added to the endpoint matrix |

### Idempotency and tests

- RINA conversation requires an `Idempotency-Key`; its durable AI-usage reservation and settlement path is tenant-scoped and audited.
- Buyer fee-checkout reservation and cash-declaration handlers validate idempotency keys, but their feature flags are false. Capture is also false. A route's presence is not permission to enable it.
- Fulfilment transitions carry idempotency handling in the route implementation. Public order-intent and declaration flows have persisted idempotency handling in the public storefront/database-function lineage. Refund operations use a durable idempotency/reconciliation path in the platform-finance implementation and integration tests.
- A source scan found no explicit `Idempotency-Key` header read in the order router itself; do not infer that every order mutation is idempotent merely because adjacent finance/fulfilment paths are.
- Existing direct API test files are present for store, order, fulfilment, public storefront, review, buyer wallet, buyer engagement, marketing agent, commission, seller terms, platform finance, seller identity and authenticated-router composition. The audited PR #365 file inventory did not show dedicated direct API test files named for the inventory, customer, follow-up, order-case, platform purchase-notification or platform review-moderation routers. Some behavior may be covered by integration/security tests; those modules need explicit coverage mapping before the endpoint matrix is called complete.
- PostgreSQL integration coverage includes RLS, buyer-private-contact, deposit ledger, refund idempotency, platform wallet, buyer wallet and saved-item boundaries. The CI result is meaningful evidence for the tested disposable database, not proof that all routes or the live Neon schema are correct.

## 8. Current exact-head CI after this inventory commit

The inventory was added as documentation-only commit `a927abaab093724bce9376dcbb422aab027828c7` on the engineering branch. GitHub started a fresh CI and Browser E2E run for that exact SHA:

- CI: [run 51956403780](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/51956403780)
- Browser E2E: [run 51956403786](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/51956403786)

At the last inspection, dependency security audit had passed; PostgreSQL historical migration upgrade, PostgreSQL RLS, Linux/Windows verification and both Browser E2E engines were still running; Keycloak interoperability and macOS verification were queued. No final conclusion is recorded until these exact-head jobs complete.


## 9. Route inventory correction from mounted-router test cross-check

A second pass cross-checked the route source against `test/api/rinovyx-authenticated-router.test.ts`. The RINA marketing router exposes nine mounted endpoints, not only the first three identified in the initial extraction:

- GET `/marketing/agent/catalog-search`
- GET `/marketing/agent/catalog/:productId`
- POST `/marketing/agent/conversation`
- POST `/marketing/agent/draft`
- GET and PUT `/marketing/agent/prospect-preferences`
- GET `/marketing/agent/leads`
- POST `/marketing/agent/leads/:leadId/review`
- GET `/marketing/agent/performance`

The initial endpoint list above is therefore superseded by this complete RINA list.

The `rinovyx-marketing-router.ts` campaign path is not a functioning campaign CRUD router. It is an authenticated fail-closed `410 campaign_management_not_in_v1` response at `/marketing/campaigns`. Campaign management is deferred; the endpoint must not be represented as active V1 functionality.

The same mounted-router test asserts the complete authenticated route composition and explicitly excludes buyer/seller companion assistants and several retired/unfinished RINA endpoints. It is a useful route-registration contract, but it does not replace handler-level authorization, tenant/RLS, idempotency and behavior tests.
