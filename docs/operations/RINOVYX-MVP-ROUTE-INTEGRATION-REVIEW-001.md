# RINOVYX MVP — Route Integration Review 001

- Status: IMPLEMENTED IN DRAFT BRANCH / NOT RELEASE-APPROVED
- Repository: `hamidyaghobi70-beep/infinyx`
- Pull request: #143 — Draft / Open / Unmerged
- Source branch: `feature/security-foundation-v1-integrated`
- Integration base: `release/core-engine-b01-baseline`
- Scope: authenticated route composition and permission-gate consistency

## Findings

The MVP route modules existed in the source tree, but `createRinovyxAuthenticatedApiRouter` previously mounted only workspace discovery and dashboard reads. Store profile/Product, Customer/Lead and Order endpoints therefore existed as source but were not part of the composed authenticated API.

The authenticated router now composes:

- Authenticated Store onboarding (`POST /tenant`) that creates the Store and initial owner membership in one RLS-scoped transaction, records a security audit event, and requires an explicit ISO 4217 currency code and timezone
- Workspace discovery
- Dashboard read endpoints
- Store profile and Product endpoints
- Customer/Lead endpoints
- Follow-up endpoints and lifecycle actions
- Manual Order endpoints and lifecycle actions

The composition factory is still only a router. It must be supplied to `createAuthenticatedApiApp(...)` so OIDC BFF handling, PostgreSQL session authentication, CSRF validation and protected request parsing execute before business routes.

## Seller workflow UI

The RTL dashboard now includes authenticated forms and lists for Product creation, Customer/Lead creation, internal Follow-up scheduling, and draft Order creation. Supported actions include Product/Customer archival, Lead conversion, Follow-up completion/cancellation, and Order confirmation/fulfilment/cancellation. Write requests retrieve the session CSRF token in memory and send it with the mutation; the UI does not persist session or business data in browser storage. Read-only roles see the workspace data but have mutation controls disabled, while the API remains the authoritative permission boundary.

Store onboarding requires an explicit ISO 4217 currency code; there is no inferred or hard-coded currency default. Product and Order creation remain unavailable until the Store has a valid currency. Follow-up due times are submitted as offset-aware timestamps and displayed using the Store timezone.

## Explicitly gated functionality

- Follow-up routes are mounted in the authenticated MVP composition after Founder approval.
- The dedicated `customer.followup.manage` permission is granted to owner, admin and editor. Manager and viewer are denied by default.
- AI reply drafting, external message delivery, Instagram integrations, commission, payments, refunds and payouts remain out of this MVP route composition.

## Runtime boundary

The default `src/server.ts` still starts the private Core/API application and does not construct the authenticated RINOVYX app. The current authenticated app factory requires an explicitly supplied PostgreSQL pool, OIDC configuration, encryption keys, rate-limit HMAC key and API audience.

No provider discovery, production secret provisioning, live database migration, public listener, merge, release or deployment is performed by this change. The authenticated business routes remain inactive until a separately reviewed runtime bootstrap is configured and approved.

## Verification

- Route-composition tests assert the complete authenticated endpoint set, including Store onboarding and Follow-up list/create/update routes.
- PostgreSQL RLS integration coverage exercises Store creation, owner membership creation, and workspace discovery under the restricted application database role.
- Browser E2E coverage exercises seller CRUD/lifecycle workflows, CSRF headers, currency-aware onboarding, role-based UI restrictions, and stale-data clearing.
- The tenant authorization unit test asserts that Follow-up permission is granted only to owner, admin and editor.
- CI and browser E2E results must be read against the final exact branch SHA before this work is treated as verified. A green run on an earlier SHA is not evidence for a later commit.

## Release decision

**HOLD.** This change closes a source-composition gap; it does not establish production readiness. Remaining gates include a production-safe authenticated server bootstrap, approved OIDC provider and secret configuration, database grants/TLS/backup/recovery, migration review and controlled application, exact-head CI, independent security review, privacy/retention and operations controls, and separate Founder approval for merge/release/deployment.
