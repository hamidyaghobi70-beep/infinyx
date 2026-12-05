# RINOVYX MVP End-to-End Testing — Phase 2

- Product: RINOVYX
- Pull request: #143 (must remain Draft/Open/Unmerged)
- Branch: `feature/security-foundation-v1-integrated`
- Verified source/test SHA: `404f88e5330b41df8802d27ce9f3322996063bb9`
- Status: **API-level seller journey implemented and verified in disposable CI; full browser/session E2E remains open.**

## 1. What was added

Added one connected seller-journey test to `test/security/postgres-rls.integration.test.ts`. It uses a real disposable PostgreSQL 16 service in CI and the repository's actual RINOVYX routers:

1. Discover the authenticated user's active workspaces.
2. Read the initial workspace dashboard.
3. Create a Product.
4. Create a Customer record.
5. Create an internal Follow-up for that Customer.
6. Create and confirm an Order using the Product and Customer.
7. Read the workspace dashboard again and reconcile the new Product, Customer, Follow-up and confirmed Order.
8. Verify the exact USD order-total delta using integer minor units.
9. Verify the dashboard does not expose customer email, phone, private notes or order/follow-up notes.
10. Verify a foreign workspace selector is non-enumerating (404) and an anonymous workspace request is rejected (401).

The test composes the production workspace/dashboard router with the existing domain routers. It uses a synthetic, module-authenticated principal in the route test so the business API and database journey can be isolated and tested deterministically.

## 2. Exact-head verification

Both workflows ran against the exact SHA above:

| Event | Run | Result |
|---|---:|---|
| Push | 47552536564 | completed / success |
| Pull request | 47552541792 | completed / success |

Both workflows completed **9/9 jobs successfully**. This includes:

- PostgreSQL RLS integration
- Keycloak OIDC and PostgreSQL BFF interoperability
- Dependency security audit
- Node 22 full verification on Ubuntu, macOS and Windows
- Node 24 security-focused verification on Ubuntu, macOS and Windows
- Type check, build, migration-source validation, private-alpha runtime smoke and process lifecycle checks

The PostgreSQL integration job ran 3 test files with **17 tests passed**. The updated `postgres-rls.integration.test.ts` ran **12 tests passed**. The Keycloak interoperability job ran **2 tests passed**, including the existing real Keycloak login/session/refresh/logout path.

## 3. What this evidence proves

- The API-level seller workflow can complete against the actual domain routers and a disposable PostgreSQL database.
- The dashboard reflects the resulting Product, Customer, Follow-up and confirmed Order state.
- The tested order amount is reconciled as an exact decimal amount, without floating-point arithmetic.
- The tested dashboard response omits the seeded private contact and note values.
- The current CI suite still passes on the exact source/test SHA.

## 4. Remaining Phase 2 exit criteria

Phase 2 is **not declared fully complete** yet. The following evidence is still missing:

1. A single test that traverses the real Keycloak-issued BFF session cookie and CSRF boundary into the RINOVYX business routers. The existing Keycloak test validates the BFF/session lifecycle separately; the new seller-journey test uses a trusted synthetic principal.
2. A real browser-level test of the Persian RTL page: workspace selection, dashboard loading, retry, sign-out/session expiry, stale-data clearing, keyboard operation and responsive layout. The current CI does not run a browser automation suite.
3. A controlled private staging rehearsal using an explicitly approved host, PostgreSQL runtime role, OIDC configuration and external key management. No such staging environment is provisioned or authorized by this phase.

These gaps must not be filled by silently mounting the default runtime, inventing credentials, applying migrations to a live database, provisioning cloud services or using customer data.

## 5. Explicit non-actions

- No production or public runtime was activated.
- No live database was migrated.
- No external provider, cloud resource, secret or customer dataset was provisioned or connected.
- No merge, release or deployment was performed.
- PR #143 remains Draft/Open/Unmerged; PR #17 and #142 remain untouched.

## 6. Exit decision and next action

**API-level Phase 2 seller journey: COMPLETE and exact-head CI verified.**

**Full Phase 2 End-to-End Testing: OPEN**, pending the real-session-to-business-router test and browser-level verification. The next safe engineering slice is to extend the disposable Keycloak/PostgreSQL integration harness so the real session cookie and CSRF token exercise the same RINOVYX domain router composition, then add browser automation for the current RTL page. Only after those tests pass should the project proceed to the Phase 3 security-hardening review.

A green CI result is evidence for the tested source and disposable CI environment only; it is not production readiness or deployment approval.
