# RINOVYX MVP End-to-End Testing — Phase 2

- Product: RINOVYX
- Pull request: #143 (must remain Draft/Open/Unmerged)
- Branch: `feature/security-foundation-v1-integrated`
- Verified source/test SHA: `79646346af11ee40b449c75506e4409fda3c62b0`
- Status: **Server-side seller journey (real Keycloak BFF session through business APIs) implemented and verified in disposable CI; browser-level E2E remains open.**

## 1. Connected seller-journey coverage

Two complementary integration paths now cover the seller workflow.

### A. Real PostgreSQL domain/API journey

Added to `test/security/postgres-rls.integration.test.ts`. This path uses the actual RINOVYX domain routers and a module-authenticated synthetic principal against a disposable PostgreSQL 16 database:

1. Discover active workspaces and read the initial dashboard.
2. Create a Product and Customer.
3. Create an internal Follow-up for that Customer.
4. Create and confirm an Order using the Product and Customer.
5. Read the dashboard again and reconcile Product, Customer, Follow-up and confirmed Order counts.
6. Verify exact USD total reconciliation using integer minor units.
7. Verify private customer contact details and customer/follow-up/order notes are absent from the dashboard response.
8. Verify foreign-workspace access is non-enumerating (404) and anonymous workspace access is rejected (401).

### B. Real Keycloak session + BFF + RINOVYX business APIs

Extended the existing real-provider test in `test/security/keycloak-oidc.integration.test.ts`. It now:

1. Completes a real Keycloak Authorization Code + PKCE login.
2. Creates the mapped internal user, a disposable Store and its owner membership in the CI PostgreSQL database.
3. Creates the authenticated API app with the real RINOVYX Store, Customer, Follow-up, Order, Workspace and Dashboard routers.
4. Verifies anonymous access is rejected, then obtains a real BFF session cookie and CSRF token.
5. Uses that cookie and CSRF token to discover the Store, create a Product and Customer, create a Follow-up, create and confirm an Order, and read the workspace dashboard.
6. Verifies exact recorded order total, dashboard aggregates, no-store response headers and omission of seeded private contact/note values.
7. Verifies a foreign workspace selector is denied and the session no longer authorizes API access after logout.

The combined Keycloak/BFF test uses the disposable CI database connection configured by the workflow. Least-privilege/NOBYPASSRLS behavior is separately tested by the PostgreSQL RLS integration suite; this combined flow is not represented as a production runtime-role rehearsal.

## 2. Exact-head verification

Both workflow events ran against exact SHA `79646346af11ee40b449c75506e4409fda3c62b0`:

| Event | Run | Result |
|---|---:|---|
| Push | 47552855829 | completed / success |
| Pull request | 47552860190 | completed / success |

Both workflows completed **9/9 jobs successfully**:

- PostgreSQL RLS integration
- Keycloak OIDC and PostgreSQL BFF interoperability
- Dependency security audit
- Node 22 full verification on Ubuntu, macOS and Windows
- Node 24 security-focused verification on Ubuntu, macOS and Windows
- Type check, build, migration-source validation, private-alpha runtime smoke and process lifecycle checks

The PostgreSQL integration job ran 3 test files with **17 tests passed**; `postgres-rls.integration.test.ts` ran **12 tests passed**. The Keycloak integration job ran **2 tests passed**; the existing BFF test now includes the full seller journey through the authenticated business API composition.

## 3. What is now proven

- A seller can complete the server-side workflow from real Keycloak sign-in and BFF session through workspace discovery, Product and Customer creation, internal Follow-up, Order confirmation and dashboard reconciliation.
- Unsafe API requests in this path require the real session's CSRF token and expected Origin.
- Logout removes subsequent access through the same session cookie.
- Tenant authorization returns a non-enumerating denial for a foreign workspace selector.
- Dashboard amounts match the test Order exactly and private contact/note fields are not exposed.
- The tested source passed both push and pull-request CI on the exact SHA above.

## 4. Remaining Phase 2 exit criteria

Phase 2 is **not declared fully complete** until a real browser-level suite verifies the Persian RTL page itself, including:

- zero/one/multiple workspace selection behavior;
- loading, empty, unauthorized, forbidden, invalid-response and retry states;
- stale-data clearing during workspace changes and failures;
- date/time rendering in Store timezone and exact monetary display;
- keyboard navigation, focus visibility and narrow-screen responsive layout.

The current repository CI has no browser automation runtime or browser test suite. This must be added as a deliberate test dependency and CI job; a server-side HTTP test is not a substitute for rendering and interaction tests.

A controlled private staging rehearsal is a later operational gate, not a prerequisite to claim the disposable CI tests passed. It still requires separately approved hosting, PostgreSQL runtime role, OIDC configuration and external key management.

## 5. Explicit non-actions

- The default runtime was not mounted or activated.
- No live database was migrated.
- No external provider, cloud resource, secret or customer dataset was provisioned or connected.
- No merge, release or deployment was performed.
- PR #143 remains Draft/Open/Unmerged; PR #17 and #142 remain untouched.

## 6. Exit decision and next action

**Server-side Phase 2 seller journey: COMPLETE and exact-head CI verified.**

**Full Phase 2 End-to-End Testing: OPEN**, pending browser-level verification of the RTL page. The next safe engineering slice is to introduce a pinned browser automation tool and a CI job that exercises the real page against disposable test services, without activating the default runtime or using real customer data. Proceed to Phase 3 security hardening after that browser suite passes.

A green CI result proves only the tested source and disposable CI environment; it is not production readiness or deployment approval.
