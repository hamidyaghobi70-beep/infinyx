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

- Workspace discovery
- Dashboard read endpoints
- Store profile and Product endpoints
- Customer/Lead endpoints
- Manual Order endpoints and lifecycle actions

The composition factory is still only a router. It must be supplied to `createAuthenticatedApiApp(...)` so OIDC BFF handling, PostgreSQL session authentication, CSRF validation and protected request parsing execute before business routes.

## Explicitly gated functionality

- Follow-up routes are intentionally not mounted. The existing product plan leaves the dedicated `customer.followup.manage` permission pending Founder approval.
- The permission is now reserved in the TypeScript contract but excluded from the active permission catalog and all role grants. It therefore remains default-deny for owner, admin, manager, editor and viewer.
- AI reply drafting, external message delivery, Instagram integrations, commission, payments, refunds and payouts remain out of this MVP route composition.

## Runtime boundary

The default `src/server.ts` still starts the private Core/API application and does not construct the authenticated RINOVYX app. The current authenticated app factory requires an explicitly supplied PostgreSQL pool, OIDC configuration, encryption keys, rate-limit HMAC key and API audience.

No provider discovery, production secret provisioning, live database migration, public listener, merge, release or deployment is performed by this change. The authenticated business routes remain inactive until a separately reviewed runtime bootstrap is configured and approved.

## Verification

- Route-composition tests assert the complete approved endpoint set and ensure the deferred Follow-up routes are absent.
- The tenant authorization unit test asserts that the deferred Follow-up permission is denied for every role.
- CI and browser E2E results must be read against the final exact branch SHA before this work is treated as verified. A green run on an earlier SHA is not evidence for a later commit.

## Release decision

**HOLD.** This change closes a source-composition gap; it does not establish production readiness. Remaining gates include a production-safe authenticated server bootstrap, approved OIDC provider and secret configuration, database grants/TLS/backup/recovery, migration review and controlled application, exact-head CI, independent security review, privacy/retention and operations controls, and separate Founder approval for merge/release/deployment.
