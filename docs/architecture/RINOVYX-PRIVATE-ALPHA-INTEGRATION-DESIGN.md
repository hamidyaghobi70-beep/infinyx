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

Not yet enabled:
- a trusted browser workspace-discovery/selection contract;
- default-runtime mounting of the RINOVYX domain routers;
- live database migration application and least-privilege runtime grants;
- connected dashboard fetches and browser integration tests against an approved runtime;
- any external provider, customer-data import, public deployment or production launch.

## 9. Delivery sequence

1. Design and test trusted workspace discovery/selection against the current identity and membership model.
2. Add a server-owned active-workspace context to authenticated requests; preserve tenant membership checks inside each operation.
3. Compose a private authenticated router from approved domain routers; keep the existing unconfigured default app unchanged.
4. Add browser/API integration tests for session, CSRF, workspace isolation, empty/error states and exact formatting.
5. Connect the dashboard read-only endpoint and verify it on an approved private test environment.
6. Only after separate infrastructure/database approval, apply migrations and provision least-privilege runtime access.

PR #143 stays Draft/Open/Unmerged. This design does not authorize merge, release, deployment, external connections, live migrations, credential use or customer-data processing.
