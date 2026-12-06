# RINOVYX Private Alpha — Secure Dashboard Integration Design

Status: design baseline for repository-only implementation; not runtime activation.
Product: RINOVYX
Core Engine: existing modular-monolith infrastructure
Target: Instagram shops and small online sellers
PR: #143 (Draft/Open/Unmerged)

## 1. Decision summary

Build the first connected experience as a same-origin, session-authenticated web application backed by the existing Core Engine BFF and PostgreSQL tenant boundary. Keep the current Persian RTL page as the visual shell, then connect it only after a trusted workspace-selection contract exists.

The browser must never establish identity, membership, role, permission, or tenant ownership. A browser-selected workspace identifier may be treated only as an untrusted selector; the server must verify active membership and permission inside the tenant transaction before returning any data. Do not trust a tenant ID stored in localStorage, a query parameter, a hidden field, or page JavaScript as authorization.

No provider, database, secret manager, domain, or hosting choice is implied by this design.

## 2. Target request path

1. Browser loads the same-origin RINOVYX page.
2. The existing OIDC BFF handles login and callback; the PostgreSQL-backed web session is held in a secure, HttpOnly, SameSite cookie.
3. Same-origin API requests pass through the existing session-authentication middleware. Mutating requests additionally pass the existing CSRF/origin boundary.
4. The server creates the authenticated principal from the verified session; browser-supplied identity fields are ignored.
5. A workspace-selection service resolves a workspace the principal may access. The current repository does not yet expose a safe workspace-discovery/selection contract for the browser.
6. Every business read/write uses the existing authorization operation, tenant-scoped transaction, forced RLS, permission check and privacy-minimized audit.
7. The dashboard returns a read-only operational snapshot. Mutations remain on their own domain routes and permission checks.

## 3. Required server contract before UI data binding

### Workspace discovery and selection

Add a narrowly scoped authenticated workspace context contract before wiring dashboard fetches. It must:
- derive the user exclusively from the verified authenticated principal;
- return only active memberships and minimum display metadata needed to choose a workspace;
- never expose session tokens, identity-provider tokens, credential material, private membership audit data, or unrelated user records;
- enforce least-privilege database access and tenant isolation without trusting a browser-supplied tenant ID;
- define deterministic behavior for zero, one, and multiple accessible workspaces;
- record security-relevant denials without logging contact details or raw session data.

The exact SQL/RLS strategy and runtime database grants must be reviewed against the real schema and approved before implementation. Do not add a SECURITY DEFINER function, bypass RLS, broaden a database role, or invent a runtime credential to make discovery work.

### Dashboard read

Preferred browser-facing contract after workspace context is implemented:
- GET /api/store/dashboard
- workspace context is resolved server-side from the authenticated session/approved active-workspace mechanism;
- response schema follows RINOVYX-STORE-DASHBOARD-MVP-CONTRACT.md;
- no mutation, external delivery, payment behavior, or AI provider call.

The existing source router currently exposes GET /store/dashboard?tenantId=... . It is not mounted in the default runtime. Keep it unmounted until the trusted workspace context and mount configuration are implemented and tested. Do not point the static page at this route yet.

## 4. Frontend state model

The page should have explicit states rather than silently substituting zeros:

- signed_out: show sign-in entry point only when the approved OIDC web origin/configuration is available.
- loading_workspace: show a restrained loading state; do not infer a workspace.
- workspace_required: no active workspace; explain that access must be provisioned by an authorized owner.
- workspace_picker: multiple active workspaces; display only server-returned names and require an explicit selection.
- loading_dashboard: fetch the read-only snapshot with same-origin credentials.
- ready: render API values and server-provided timezone/currency metadata.
- empty: render real zero counts and empty collections only when returned by the API; never confuse this with disconnected state.
- unauthorized: session absent/expired; clear in-memory view state and show sign-in.
- forbidden_or_not_found: use a non-enumerating message; do not reveal whether another tenant exists.
- temporarily_unavailable: preserve no stale sensitive data; offer retry.
- invalid_response: fail closed and log only a correlation identifier.

Do not persist customer/order payloads, session tokens, or tenant authorization claims in localStorage/sessionStorage. Avoid service-worker caching of authenticated API responses. Use Cache-Control: no-store for sensitive workspace and dashboard responses.

## 5. Dashboard presentation rules

- Keep the Persian RTL layout, responsive mobile navigation and keyboard-visible focus.
- Use server-provided Store IANA timezone for date display; browser locale is not a substitute.
- Keep money as exact decimal strings and format using the returned currency code/exponent. Never convert money to JavaScript floating-point numbers for arithmetic.
- Label aggregates as «مبالغ ثبت‌شده سفارش‌ها»; they are not proof of payment, collected revenue, cash flow or profit.
- Distinguish no records from unavailable data.
- Upcoming follow-ups show only customer display name, title and due instant; never show private notes or contact details on the dashboard.
- Recent orders show status and recorded amount only.
- Do not add fabricated charts, growth percentages, conversion rates, stock levels, AI scores or marketing attribution.

## 6. Mutation boundaries

The dashboard remains read-only. Future UI actions must call their dedicated domain routes:
- Store profile: tenant.settings.manage
- Products: product.read, product.create, product.update
- Customers/leads: existing customer permissions
- Follow-ups: customer.read, customer.followup.manage
- Orders: dedicated order permissions and existing lifecycle validation

Every mutation requires server-side validation, tenant-scoped transaction, permission enforcement, RLS and audit. Confirmation must be explicit for material actions. Product archive is reversible; confirmed Order snapshots remain immutable. No hard-delete shortcut is added to the dashboard.

## 7. Test gates for connected private alpha

Before enabling the connected page, add tests covering:
- no session, expired session, invalid CSRF/origin and unauthorized API access;
- zero, one and multiple accessible workspaces;
- inactive/suspended membership and cross-tenant selector attempts;
- permission-denied and non-enumerating not-found behavior;
- tenant isolation under real PostgreSQL RLS;
- empty data versus unavailable service;
- exact decimal display for zero-, two- and three-minor-unit currencies;
- Store timezone formatting around date boundaries and daylight-saving transitions;
- safe retry, stale-data clearing and no authenticated-response caching;
- no private notes, email, phone, tokens or authorization claims in browser storage/logs.

## 8. Current implementation boundary

Already present in source:
- OIDC BFF and PostgreSQL-backed web sessions;
- authenticated API composition factory;
- tenant authorization, tenant transactions, forced RLS and audit foundation;
- Store, Product, Customer/Lead, Follow-up and Order routers;
- read-only dashboard router and Persian RTL static prototype.

Not enabled in the default runtime:
- default-runtime mounting of the RINOVYX authenticated router or OIDC BFF;
- live database migration application and least-privilege runtime grants;
- provider configuration, external key management and approved runtime secrets;
- real customer-data processing, public deployment or production launch.

## 9. Delivery sequence

1. Design and test trusted workspace discovery/selection against the current identity and membership model.
2. Add a server-owned active-workspace context to authenticated requests; preserve tenant membership checks inside each operation.
3. Compose a private authenticated router from approved domain routers; keep the existing unconfigured default app unchanged.
4. Add browser/API integration tests for session, CSRF, workspace isolation, empty/error states and exact formatting.
5. Connect the dashboard read-only endpoint and verify it on an approved private test environment.
6. Only after separate infrastructure/database approval, apply migrations and provision least-privilege runtime access.

PR #143 stays Draft/Open/Unmerged. This design does not authorize merge, release, deployment, external connections, live migrations, credential use or customer-data processing.


## 10. Concrete workspace-discovery design decision

Repository inspection found an important schema-level constraint that must shape implementation:

- `tenant_memberships` is protected by forced RLS scoped to `app.tenant_id`.
- The current membership transaction proves access only after a tenant selector is supplied.
- `internal_user_id` is the trusted internal UUID mapping used by the current tenant transaction; the legacy `user_id` text column must not be used as the identity authority.
- `tenants` is also forced-RLS and scoped to `app.tenant_id`.
- Therefore, the current schema does not yet provide a safe user-scoped way to enumerate a user's Stores. Do not solve this by disabling RLS, using a superuser/BYPASSRLS connection, broadening the runtime role, trusting a client tenant list, or adding an unreviewed SECURITY DEFINER function.

### Recommended least-privilege approach

Introduce a dedicated, read-only membership-directory transaction for the verified principal:

1. Begin a short database transaction.
2. Set transaction-local `app.user_id` from `principal.userId` only; never from request input.
3. Query only active rows in `tenant_memberships` where `internal_user_id = principal.userId::uuid`.
4. Join the corresponding `tenants` row to return only `tenant_id`, `membership_id`, `role`, `generation`, `version`, and the Store display name.
5. Commit and release the connection before any subsequent Store operation.
6. Return a minimal response; do not return identity-provider subject/issuer, contact information, invitation data, audit history, or other members.

The database migration should add narrowly scoped SELECT-only user-context RLS policies for this directory path:
- membership policy: permit SELECT only for rows whose `internal_user_id` equals transaction-local `app.user_id` and whose status is `active`;
- tenant policy: permit SELECT only where an active membership exists for that same transaction-local user and tenant;
- preserve existing tenant-scoped policies and all existing write policies unchanged;
- keep FORCE RLS enabled;
- do not grant INSERT, UPDATE, DELETE, TRUNCATE, or table ownership through this directory path.

The application helper must validate the principal with `isAuthenticatedPrincipal`, validate its UUID, set `app.user_id` using a parameterized transaction-local `set_config`, issue fixed read-only SQL, and clear/close the transaction on every path. The application query must still include the explicit `internal_user_id` and `status = 'active'` predicates; RLS is defense in depth, not a replacement for application authorization.

Before implementation, add PostgreSQL integration tests proving:
- user A sees only their own active memberships and Store names across multiple Stores;
- user B cannot see user A's memberships, even when both share a Store;
- suspended and removed memberships are not listed;
- a missing/invalid user context returns no rows;
- a transaction cannot leak user context to the next pooled connection;
- the existing tenant transaction and tenant RLS tests remain unchanged and green;
- the directory path is read-only and cannot mutate membership or Store records.

This design does not assume that a PostgreSQL runtime role, migration application, or production database is available. Any required grants must be reviewed against the actual host-managed role and approved separately.

### Browser-facing API contract

Use these version-one contracts once the directory service and tests exist:

- `GET /api/workspaces` — authenticated, read-only list of the caller's active Stores; `Cache-Control: no-store`.
- `GET /api/workspaces/:tenantId/dashboard` — authenticated read-only dashboard. The path value is an untrusted selector. The existing tenant transaction must prove the principal's active membership and `report.read` permission before any Store query is returned.
- The selected workspace identifier stays in page memory only. It is not an authorization token and must not be persisted as trusted state.
- No separate "set active workspace" endpoint is required for v1. This avoids introducing a mutable session preference or trusting client-side workspace state.
- The UI obtains the workspace list, lets the user choose one, and then calls the dashboard route. Every route independently verifies membership and permission.
- Return a generic non-enumerating not-found/denied response for inaccessible workspace selectors. Never disclose whether a foreign Store exists.

The browser-facing dashboard contract is `GET /api/workspaces/:tenantId/dashboard`. The path value remains an untrusted selector; the handler independently verifies active membership and `report.read` inside the tenant transaction. The older `GET /store/dashboard?tenantId=...` route remains available only as an internal compatibility route and is not used by the page.

## 11. Workspace directory vertical slice — implemented in source

The first source-only slice is now present on this draft branch:

- Migration `027_rinovyx_workspace_directory_rls.cjs` adds SELECT-only policies for the caller's own active membership rows and the corresponding Store rows. Existing tenant-scoped policies and all write policies are unchanged; FORCE RLS remains enabled.
- `listActiveUserWorkspaces` validates the module-authenticated principal, derives `app.user_id` only from its internal UUID, runs a fixed query in a `BEGIN READ ONLY` transaction, returns minimal membership/Store metadata, and releases or destroys the pooled client safely.
- `createRinovyxWorkspaceRouter` exposes `GET /api/workspaces` when explicitly mounted behind the existing authenticated API boundary. It returns `Cache-Control: no-store` and `Pragma: no-cache`.
- Unit and HTTP boundary tests cover forged principals, read-only transaction setup, empty results, sanitized persistence failures, release behavior, unauthenticated access, and no-store headers.
- The migration is included in `db:migrate:check`.

This slice is source-only. The migration has **not** been applied to a live database, no runtime role grants were invented, and the router is not mounted in the default server or authenticated production composition. Real PostgreSQL RLS integration coverage and exact-head CI remain verification gates before the next slice.

## 12. Implementation acceptance criteria

The next code change should be a self-contained source-only vertical slice:
- one migration adding the read-only user-scoped RLS policies;
- one dedicated membership-directory persistence helper;
- one authenticated `GET /api/workspaces` route;
- tests for principal validation, directory filtering, pooled transaction cleanup, and real PostgreSQL RLS;
- documentation and no-store response headers.

Do not combine this first slice with mounting every domain router, applying migrations to a live database, connecting external services, or changing the public deployment. After the directory slice passes CI, implement the authenticated dashboard adapter and UI fetch states as a separate source-only slice.


## 13. Authenticated dashboard and workspace-selection slice — implemented in source

- `createRinovyxAuthenticatedApiRouter(pool)` composes only the workspace-directory and read-only dashboard GET routes. A host may pass this router to `createAuthenticatedApiApp({ ... , router })`, which mounts it at `/api` behind the existing session-authentication and CSRF boundary.
- Browser contract: `GET /api/workspaces`, then `GET /api/workspaces/:tenantId/dashboard`. The selected tenant ID exists only in page memory. Each dashboard request independently verifies membership and `report.read`; the selector is never an authorization claim.
- The legacy `GET /store/dashboard?tenantId=...` route remains for internal compatibility but is not used by the browser.
- Both workspace and dashboard responses set `Cache-Control: no-store` and `Pragma: no-cache`.
- The RTL page now loads workspaces, auto-selects only when exactly one is available, requires explicit choice when multiple exist, and has distinct signed-out, no-workspace, loading, forbidden/not-found, unavailable and invalid-response handling. A retry control is provided. Stale dashboard values are cleared before a new selection or failed request.
- Dashboard values are rendered as text, not HTML; monetary strings remain exact decimal text, and timestamps are formatted using the Store IANA timezone. No session tokens, tenant IDs, customer records or authorization claims are written to browser storage.
- The page and composition router remain opt-in source. The default server does not mount them; the current deployment is not connected. No provider, credential, database migration, runtime grant, external service or public endpoint was configured.
- Unit composition tests and the existing workspace/dashboard route tests are included. Exact-head CI is the verification gate for this slice.

## 14. Current acceptance boundary

This completes the repository-only dashboard integration stage. It does not complete runtime activation. To activate it in a real private environment, an authorized operator must separately configure the approved OIDC issuer/client, PostgreSQL connection and least-privilege runtime grants, session and rate-limit keys, then apply reviewed migrations in the intended environment. Until then, a 404/unavailable state from the static page is expected because the default app deliberately does not mount the protected API.
