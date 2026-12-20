# RINOVYX V1 — Staged Integration Assembly

**Status date:** 2026-12-20  
**Integration base:** `fix/rinovyx-marketplace-shop-pagination-20261220` at `af68ae4c9370b4b6256765ff34da1c7b1322a38a`  
**Assembly branch:** `integration/rinovyx-v1-staged-assembly-20261220`

## External connection matrix

See [RINOVYX V1 External Connection & Readiness Matrix](RINOVYX-V1-EXTERNAL-CONNECTION-MATRIX.md) for the concrete service-by-service wiring, required environment/secret references, owners, provisioning gates and staging acceptance order. It distinguishes code integration from a verified live provider.

## Execution contract

- Complete and validate each component before connecting it to the next.
- Integrate only on this assembly branch until the complete candidate passes the required gates.
- Do not merge to `main`, deploy, or run production migrations as part of this work.
- Core Engine and all RINOVYX domains are in this assembly scope. Implement and integrate them on this branch with dependency-ordered changes, explicit ownership, regression tests, migration checks and independent review; do not bypass financial or security controls.
- A green CI run or a source-level test is not evidence that external production credentials, providers, DNS, storage, or deployment configuration are live.

## Verified repository facts

1. The current assembly base contains the public marketplace assets, public storefront API, seller workspace API, seller dashboard UI, and OIDC BFF/session modules.
2. The current `public/index.html` requests `/auth/session`, loads `/api/workspaces`, and uses tenant-scoped dashboard endpoints. It redirects unauthenticated users to `/auth/login`.
3. The current `src/server.ts` requires OIDC issuer/client/redirect and session encryption configuration for its authenticated runtime path.
4. The repository has a real Keycloak/PostgreSQL integration test covering Authorization Code + PKCE, BFF session creation, session lookup, CSRF enforcement, workspace access, and logout/revocation. This is private CI evidence, not proof that a live RINOVYX staging or production identity provider is provisioned.
5. The production-readiness register marks real environment provisioning and several operational gates as partial/blocked.
6. Seller panel PR #238 is based on a substantially divergent older lineage. Comparing its head with the current assembly base reports a divergence (50 commits ahead / 2,214 behind at the time checked). It must not be merged wholesale. A direct file comparison confirms the current branch already contains byte-identical `rinovyx-workspace-router.ts`, `tenant-router.ts`, `workspace-directory.ts`, and migration `094_latest_membership_generation_authorization.cjs` from PR #238. The current branch also has newer tenant-transaction error handling and an additional buyer-shipping-details permission. The old PR's orange seller CSS is not transplanted over the current purple/cyan design; only compatible interaction safeguards are retained.
7. Marketplace PR #333 and pagination PR #342 have been developed on the current V1 lineage; PR #342 is the current assembly base.
8. The current candidate has a single ordered migration sequence through 120, including marketplace, deposit-policy and connected buyer delivery-confirmation workflow work. Reviews PR #332 remains a separate source of review/trust changes; inspect its exact migration dependencies and port compatible changes into the existing sequence rather than merging its conflicting historical migration prefix.
9. OIDC PR #143 is still draft, but several OIDC BFF/session source files are byte-identical between its head and the current assembly base. Its remaining integration changes must be reviewed by file and by ownership; do not assume the whole PR is missing or merge it wholesale.

## Staged completion and integration gates

| Stage | Component | Completion evidence required | State |
|---|---|---|---|
| 0 | Integration baseline and ownership boundary | Exact base SHA, branch isolation, full-domain dependency map, no unreviewed cross-domain changes | Started |
| 1 | Identity and account lifecycle | Staging OIDC provider/client, callback, login, session, CSRF, logout/revocation, recovery, tenant switch; real staging E2E | BFF login/session/logout code present; seller UI logout wired with CSRF and browser coverage added; exact-head CI and Browser E2E green; live environment unverified |
| 2 | Seller workspace | Reconcile PR #238 changes against current API/UI; settings, member permissions, dashboard, customers, orders, reports; tenant-isolation and browser tests | Current base is newer than PR #238; selected safeguards ported (browser timezone default, safe role/status labels, Escape/focus behavior); remaining PR #238 changes require selective review |
| 3 | Public marketplace | Catalogue, shop/product routes, search/filter/pagination, empty/error/retry states, responsive and accessibility checks | Existing candidate; revalidate after assembly |
| 4 | Reviews and trust | Port PR #332 review, moderation and payment-attestation work after migration graph reconciliation; add end-to-end moderation, tenant-isolation and financial regression tests | Blocked on migration reconciliation and integrated acceptance |
| 5 | Storage and media | Select approved private object-storage provider, configure secrets/bucket/policies, upload quarantine/scanning/access tests | Provider decision/configuration absent |
| 6 | Assistants and growth | Verify real provider adapters, quotas, tenant scoping, failure behavior, and UI/API contracts | Partial; provider/runtime evidence required |
| 7 | Runtime and operations | Staging DB, OIDC, encryption/rate-limit keys, HTTPS origin/callback, secrets, migrations, observability, backup/restore | Configuration and rehearsal unverified |
| 8 | Full end-to-end acceptance | Fresh account → login → create/select store → manage catalogue → discover marketplace → buyer intent → seller workspace → review flow; browser + API + DB tests | Not started |

## Implementation progress on assembly branch

- Seller entry now performs an explicit `GET /auth/session` before loading workspaces, stores the session CSRF token, and shows a logout action only for an authenticated session.
- Logout sends `POST /auth/logout` with the BFF CSRF header; on success the dashboard clears its tenant data and returns to the signed-out state. Network failures do not falsely claim that the session was revoked.
- Seller settings now default an unset timezone to the validated browser IANA timezone, safely labels unknown member role/status values, and closes the mobile navigation on Escape while restoring focus.
- `.env.example` now documents safe local defaults and the private-staging connection variable names (OIDC/MFA, PostgreSQL TLS, independent encryption keys, marketplace domain, private media and local-only AI) using placeholders only. It adds no credentials and leaves authenticated runtime, media and AI providers disabled by default.
- API/static and browser E2E coverage has been added for logout, CSRF, timezone defaults, unknown member metadata and keyboard navigation. Exact-head CI and Browser E2E passed on `e220be6d2119746b1f05879d976df5e5b51cb6fb` (push and pull-request runs).

## Immediate next actions

1. Reconcile seller-panel, assistant, Core Engine and financial/order changes from PRs #238 and #337 file-by-file; preserve the current candidate's canonical contracts and port only compatible changes with tests.
2. Build one browser acceptance path across authenticated seller workspace, store publication, public marketplace and buyer discovery.
3. Complete secret-safe staging provisioning and validate PostgreSQL, OIDC, wildcard DNS/TLS, private object storage and observability against the external connection matrix.
4. Port PR #332's six review migrations (105–110) into the current 105–119 sequence only after dependency, function-replacement, permission and historical-upgrade analysis; assign new ordered migration IDs and add PostgreSQL upgrade, rollback-safety, RLS and financial regression coverage.
5. Keep live payment, refund, settlement, public checkout activation and production release blocked until legal/banking approval, full Core and financial acceptance, staging acceptance and explicit founder authorization.

## Exact-head verification — 2026-12-20

- Latest implementation head: pending final CI result; current platform case-review implementation spans migrations 119, platform authorization, the new read-only API router, tests, and the 115-migration CI gate.

- Previously verified baseline: `4ff456da516fc06bb52f90a0e55a0a7488fd7809` passed PR CI 9/9, Core Engine 3/3 and RTL Browser E2E 1/1.
- Latest code/test candidate: `5d942cb7deb4b36d6c81b07c629798e38d89c30e`; documentation and CI-gate follow-up commits are on its branch descendants.
- Migration 118 now stamps the buyer credential's `confirmed_at` only for explicit buyer confirmation. It permits a same-key replay before rejecting a confirmed token and fixes objection replay state matching (`objection_open`).
- The first upgrade run exposed a stale CI expectation (113 records versus 114 actual migrations); the CI workflow count was corrected to 114 in `c5762314865eab428a38eea3d2c9c5708e262dfa`.
- Migration 119 adds a dedicated `platform_case_reviewer` role and `platform.customer.case.read` permission, with a separate BYPASSRLS SECURITY DEFINER executor restricted to case/event read columns and audit inserts. It exposes audited queue/detail reads only; it has no case mutation, adjudication, refund, ledger or settlement capability.
- Migration 120 makes buyer delivery outcomes recoverable after a lost HTTP response and browser reload: a still-valid buyer token can retrieve the persisted terminal state with a fresh request key, without duplicating a buyer case, confirmation event or ledger write. PostgreSQL integration coverage exercises recovery for late objections and operational auto-confirmation. The explicit buyer-confirmation terminal-recovery branch also has a seeded-state integration check, but a full initial confirmation + lost-response replay using a complete deposit/financial fixture remains outstanding.
- Added `src/api/platform-case-review-router.ts` and mounted it under the authenticated `/api/platform` boundary. The API validates bounded pagination/UUIDs before DB access, rejects unauthorized staff with the platform denial audit, and reads only through the dedicated database functions. Unit/API and migration-boundary tests were added.
- The historical migration CI gate is updated to 116 current migration records (36 → 116), including migration 120 for buyer delivery-response recovery; exact-head validation for the latest implementation is pending.
- The previous exact-head validation block below is historical evidence only.

- Fully verified code/test head: `f4cda8fbaf284777e7fa028ca456380330415a6e`.
- Full pull-request CI passed: run `50631469590` (9/9 jobs), including PostgreSQL RLS integration, historical migration upgrade, Keycloak/PostgreSQL BFF interoperability, dependency audit and Node 22/24 cross-platform verification.
- Core Engine v1 passed on Ubuntu, Windows and macOS: run `50631469542` (3/3 jobs).
- RINOVYX RTL Browser E2E passed: run `50631469567`.
- CI concurrency distinguishes Push and Pull Request events, preventing cross-event cancellation.
- Authenticated runtime requires a dedicated canonical base64 32-byte `RINOVYX_BUYER_CONTACT_ENCRYPTION_KEY`, validates it is distinct from session, transaction and rate-limit keys, and documents it in `.env.example`. The disposable Keycloak integration script generates a fresh ephemeral buyer-contact key.
- Core fulfilment and the legacy `/fulfill` endpoint fail closed after seller dispatch. RLS tests verify the 409 delivery-confirmation gate; the seller UI removes direct completion and prevents cancellation after dispatch.
- Migration 115 now issues an order-bound buyer delivery credential from the public order-intent route and persists only its SHA-256 digest. Migration 116 adds tenant-scoped delivery workflow persistence, seller notice, buyer confirmation/objection and deadline auto-confirmation. Migration 117 fixes concurrent same-key seller-notice replay by rechecking idempotency after the order lock. Migration 118 records `confirmed_at` only after explicit buyer confirmation, checks same-key replay before rejecting an already-confirmed credential, and aligns the objection replay guard with its normalized `objection_open` state; operational auto-confirmation and objections do not mark buyer consent.
- The seller panel now records delivery notice; the storefront displays the buyer token and exposes confirmation/objection controls; the Core lifecycle worker polls the persisted deadline function; and the ledger trigger blocks platform-share recognition until explicit buyer confirmation. Remaining blockers: audited objection resolution, outbound buyer notification/recoverable buyer portal, statutory-rights and reversal policy, and provisioned staging validation. Auto-confirmation is operational only and does not release funds. Issue #338 remains a release blocker.
- Live staging provisioning, external identity/provider credentials, bank/PSP, object storage, DNS/TLS/ingress and the complete buyer/seller/financial lifecycle remain unverified. No merge or deployment has been performed.

## Release rule

This branch is an integration candidate only. No claim of full integration or production readiness is permitted until all applicable gates above have test evidence and the exact candidate SHA has passed CI and independent review.
