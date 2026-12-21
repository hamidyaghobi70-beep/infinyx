# RINOVYX Windows Local Runtime — Engineering Plan

**Status:** IMPLEMENTATION PLANNING — NOT YET RUNNABLE OR RELEASED  
**Target:** Windows 10/11 x64, local-only browser application  
**Source baseline:** `e8cd7167c617c075320bb00c22c6b949aa00a49d`  
**Working branch:** `feature/rinovyx-windows-local-runtime-20261221`

## 1. User-facing outcome

Deliver a reproducible, local-only runtime for the actual RINOVYX repository. The user starts the services on their Windows computer and opens the real application in a browser. This is not a native Windows desktop installer and must not be represented as one. It must not be a static HTML mock, screenshot, or independently fabricated demo.

The runtime must be isolated from production and cloud staging. No production database, Neon branch, Render service, real customer data, real payment, or live bank transfer is part of this environment.

## 2. Baseline facts verified from source

- The repository is a Node.js 22+ TypeScript/Express web application. Its package scripts include `build`, `typecheck`, `test`, `start`, `db:migrate:up`, and `test:keycloak`.
- The real seller workspace is served from the repository's public application assets; the browser test currently intercepts API calls and therefore is not sufficient as proof of live end-to-end integration.
- The application has an opt-in authenticated API composition, PostgreSQL-backed OIDC BFF/session components, schema-readiness checks, and a large ordered migration history through migration 130 at the source baseline.
- The current local Keycloak harness is Bash-based. It provisions a disposable Keycloak instance and tests OIDC interoperability; it is not a persistent all-in-one application runtime for Windows.
- The application configuration requires HTTPS-compatible OIDC issuer, public origin, and callback relationships, plus independent runtime secrets. The default server does not activate the authenticated API merely because dependencies are installed.
- The local developer environment used for this engineering task has no Docker executable, so no local Compose stack can be truthfully reported as built or run here.

## 3. Runtime design constraints

1. Pin container images to verified versions/digests; do not use floating `latest` tags.
2. Bind published ports to loopback only. Do not expose PostgreSQL or Keycloak to the LAN.
3. Use a disposable PostgreSQL database and a synthetic Keycloak realm/user.
4. Apply migrations only to that disposable local database. Never run migrations against Neon or any other shared environment as part of this task.
5. Use a local development CA/certificate and preserve HTTPS verification. Do not weaken OIDC validation, secure cookies, CSRF, RLS, or authorization checks to make the demo start.
6. Provision an explicit synthetic internal user, external identity, tenant, and owner membership. Unknown identities must continue to fail closed.
7. Keep finance/operator access distinct from seller access. Do not seed real bank account details, card numbers, IBANs, or payment credentials.
8. Disable all real payment and money-movement paths. Test data must be visibly synthetic.
9. Do not apply production migrations or change production secrets.
10. The runtime must have deterministic startup, health checks, clear shutdown, and a reset operation that only destroys its own disposable local volumes.

## 4. Required implementation work

- Design a Windows-friendly launcher and shutdown/reset scripts.
- Provide a Compose topology for the application, PostgreSQL, and Keycloak, with explicit health dependencies and loopback-only published ports.
- Resolve the local HTTPS hostname and trust model for both browser and containers without editing the user's hosts file silently.
- Create a disposable Keycloak realm/client import with exact redirect URIs, confidential client authentication, and PKCE S256.
- Add a local-only provisioning utility that reads the actual Keycloak subject and seeds only the minimum synthetic INFINYX identity/tenant rows using a restricted bootstrap connection.
- Establish the correct application database roles and grants by following repository migration/CI conventions; do not run the application as a superuser or bypass RLS.
- Configure the real server's opt-in authenticated API, session, transaction, rate-limit and audit settings from generated local-only secrets.
- Resolve the seller workspace's existing demo-session gate versus OIDC BFF authentication so the local flow has a clear and secure single entry path. Do not remove or weaken either production security boundary.
- Add genuine Playwright/API end-to-end tests against the live local server and disposable database. Keep mocked browser tests labelled as mocked tests.
- Add a health/status report and a Persian Windows quick-start guide.

## 5. Acceptance gates

The package is not ready to hand to the user until all of the following pass on a clean Windows-compatible environment:

- Fresh checkout and first-run setup work without undocumented manual steps.
- Docker images pull successfully and all services become healthy.
- PostgreSQL migrations complete from an empty disposable database.
- Keycloak discovery metadata reports the exact configured issuer and HTTPS endpoints.
- Synthetic user completes real Authorization Code + PKCE S256 login through the actual application BFF.
- Session creation, authenticated session lookup, CSRF-protected mutation, logout, and revoked-session denial are verified.
- Seller workspace loads the actual repository UI and its API requests are served by the real application/database, not intercepted fixtures.
- At least one safe seller operation is created/read/updated against PostgreSQL and verified after reload.
- RLS and least-privilege DB role behavior are verified.
- Reset removes only the dedicated local test database/volumes.
- No production credentials, financial identifiers, or secrets appear in Git, logs, test reports, or generated package files.

## 6. Explicit non-goals

- Native Electron/Tauri desktop application.
- Public hosting, DNS, Render provisioning, or deployment.
- Neon schema migration or production data import.
- Live payment gateway, bank transfer, deposit release, commission settlement, or real money movement.
- Claiming full product readiness based on unit tests, mocked browser tests, or the existing OIDC protocol harness alone.

## 7. Current status

Only the isolated working branch and this engineering plan are established at this stage. No Compose stack, Windows launcher, realm import, application bundle, or tested downloadable package has yet been produced. The next implementation step is to resolve the exact HTTPS hostname/trust topology and database role/migration bootstrap before authoring runtime files.
