# RINOVYX Windows Local Runtime — Engineering Plan

**Status:** IMPLEMENTATION IN PROGRESS — NOT YET ACCEPTANCE-TESTED ON A USER WINDOWS MACHINE  
**Target:** Windows 10/11 x64, local-only browser application  
**Source baseline:** `e8cd7167c617c075320bb00c22c6b949aa00a49d`  
**Working branch:** `feature/rinovyx-windows-local-runtime-20261221`

## 1. User-facing outcome

Deliver a reproducible, local-only runtime for the actual RINOVYX repository. The user starts the services on their Windows computer and opens the real application in a browser. This is not a native Windows desktop installer and must not be represented as one. It must not be a static HTML mock, screenshot, or independently fabricated demo.

The runtime is isolated from production and cloud staging. No production database, Neon branch, Render service, real customer data, real payment, or live bank transfer is part of this environment.

## 2. Verified implementation baseline

- The repository is a Node.js 22+ TypeScript/Express application with an ordered PostgreSQL migration history through migration 134 (130 migration files/ledger entries in the current CI upgrade path).
- The real seller workspace is served from repository application assets. Its existing browser test intercepts API calls and is not sufficient proof of live end-to-end integration.
- The authenticated runtime uses PostgreSQL-backed OIDC BFF sessions and a separately enforced API session/CSRF boundary.
- The authenticated application protects `/seller`, `/seller/growth`, the seller panel CSS/JS assets, and the separate `/demo` surface with the same revocable OIDC session. The public `/seller/invite` route remains available for token-bound invitation acceptance.
- A dedicated `local-container` configuration mode is restricted to development/test, the internal Compose database hostname, the local Keycloak issuer, the local HTTPS app origin, authenticated API activation, and the isolated container bind address.
- GitHub Actions was extended to run on the Windows local-runtime working branch. Run #14081 (commit `f2bf8d9438e3ab45218cd5a04b4b7890f66b6b11`) passed all 10 jobs: Node 22/24 verification across Windows, Linux and macOS (macOS on Node 24), PostgreSQL RLS integration, historical migration upgrade (36 → 130 with a no-op rerun), Keycloak OIDC/BFF interoperability, dependency security audit, and the isolated real-app Docker Compose smoke test.
- The follow-up CI Run #14083 (commit `5d2d02c74d6b2c564994db9784f886243e81afb5`) also passed all 10 jobs. Its PostgreSQL RLS job added an `infinyx_app`-role CRUD proof for OIDC login transactions: INSERT, constrained SELECT, atomic consume, replay rejection, expired/old-consumed purge, and explicit denied column privileges. The disposable Keycloak integration passed exact issuer discovery, Authorization Code + PKCE S256, real Keycloak authentication through the BFF, PostgreSQL session creation, logout, authenticated runtime startup/health, and graceful shutdown. The isolated real-app Compose smoke built and started the app/proxy stack, applied migrations and bootstrap, and passed real app health, Keycloak discovery, public marketplace, OIDC-protected seller page, and BFF login-redirect checks.
- CI Run #14085 (commit `e0152bbb8c2158daf0119a1949558048da884fd2`) passed all 10 jobs after upgrading all 7 `actions/checkout` uses to v7 and all 6 `actions/setup-node` uses to v7 (Node 24 action runtimes). The run passed Windows Node 22/24, Linux Node 22/24, macOS Node 24, PostgreSQL RLS integration, historical migration upgrade (36 → 130), Keycloak/BFF/PostgreSQL session integration, dependency security audit, and the isolated real-app Docker Compose smoke test. Logs confirm `actions/setup-node@v7` ran Node `v24.24.0`; the previously reported Node 20 deprecation warning was absent from the checked Windows Node 24, PostgreSQL, Keycloak, and Compose logs.
- CI Run #14086 (commit `f4b129b924437c1f8cd75ac8bc3371ec44f88dfa`) passed all 10 jobs after the Run #14085 evidence was recorded in this plan. This documentation-only follow-up revalidated the same source baseline: Windows Node 22/24, Linux Node 22/24, macOS Node 24, PostgreSQL RLS integration, historical migration upgrade (36 → 130), Keycloak/BFF/PostgreSQL session integration, dependency security audit, and the isolated real-app Docker Compose smoke test. No application or runtime source changed in this follow-up.
- CI Run #14089 (commit `8c6d5c063f90eb4c1aaffd87577a6c10b1bee3c1`) passed all 10 jobs after adding the Windows quick-start guide. The subsequent package-workflow commits were pushed while this run was active and their immediate run records had no jobs; a fresh run against the final package-workflow commit is still required before trusting or distributing an archive.
- CI Run #14087 (commit `0d0ba60c5b64fcafecac505a5a615ca97ebea84c`) passed all 10 jobs. It revalidated dependency security, PostgreSQL RLS, historical migration upgrade (36 → 130), Windows/Linux Node 22/24, macOS Node 24, the disposable Keycloak Authorization Code + PKCE S256/BFF/PostgreSQL session integration, and the isolated real-app Docker Compose smoke. Compose logs confirm all images built, migrations and bootstrap completed, the app health check passed, the HTTPS proxy started, and the smoke assertions passed for the real app health endpoint, Keycloak discovery, public marketplace, OIDC-protected seller routes, and BFF login redirect. Windows Node 22 logs also confirm the full unit/API suite and private-alpha/process lifecycle smoke tests passed. This remains CI evidence, not user-PC acceptance.
- The local engineering container has no Docker executable. No local Compose stack has been built or run in this environment.

## 3. Runtime topology

- Docker Compose owns an isolated PostgreSQL 16 database and a pinned Keycloak 26.8.2 instance.
- The actual RINOVYX Node application and a small HTTPS reverse proxy run in separate containers on a private internal Docker network.
- Only the HTTPS application proxy and Keycloak are published, and both are bound to Windows loopback. PostgreSQL has no published host port; the application container is not directly published.
- The browser uses `https://app.localhost:18444`; the OIDC issuer is `https://keycloak.localhost:18443/realms/rinovyx-local`.
- A locally generated certificate is trusted only in the current Windows user's certificate store. The same certificate is mounted read-only into the Keycloak and proxy containers; the app and bootstrap containers verify Keycloak TLS using the exported PEM certificate. TLS verification is not disabled.
- A generated synthetic Keycloak owner is mapped to a generated internal user and one local demo tenant. The application database role is the migration-created least-privilege `infinyx_app` role; the bootstrap step enables login for this isolated local database only.
- PostgreSQL migrations run only against the dedicated local Compose volume. The runtime has no Neon, Render, production or real-payment connection.

## 4. Local scripts and safeguards

- `Start-Rinovyx.cmd` is the double-click launcher; `scripts/Start-Rinovyx.ps1` creates local-only random secrets, a localhost certificate, a synthetic Keycloak realm/user, then starts the Compose project and waits for the real app health endpoint.
- `scripts/Stop-Rinovyx.ps1` stops containers but preserves the local database, Keycloak and audit volumes.
- `scripts/Reset-Rinovyx.ps1` requires an exact confirmation phrase and removes only the `rinovyx-local` Compose project volumes and its generated local certificate trust.
- [Windows local runtime quick start](RINOVYX-WINDOWS-LOCAL-RUNTIME-QUICKSTART.md) documents prerequisites, extraction, startup, stop/preserve, reset, isolation and limitations.
- A gated `windows-local-runtime-source-package` CI job now creates a ZIP from the exact tested Git commit only after the Node matrix, PostgreSQL RLS, historical migration upgrade, dependency audit, Keycloak/BFF integration and real-app Compose smoke all pass. It rejects tracked/generated secret paths, validates required launch/runtime files, checks the ZIP, validates Compose configuration, and publishes a checksum alongside the archive for 14 days. This is a source/runtime bundle, not a native installer; it must not be described as a completed user acceptance test.
- Generated passwords, private keys, certificates, realm secrets and runtime configuration live under the ignored `.local-runtime/` directory and are never committed.
- All published ports are loopback-only. The Compose network is internal. The database and application have no public or LAN listener.
- Real payment, bank transfer, settlement and production financial credentials remain disabled and absent.

## 5. Acceptance gates still required

The package is not ready to hand to the user until all of the following pass on a clean Windows-compatible environment:

- Docker Desktop with WSL 2 is available and the Docker Engine is running.
- Compose configuration validates and all pinned images pull successfully.
- PostgreSQL migrations complete from an empty disposable volume.
- Keycloak discovery metadata reports the exact configured issuer and HTTPS endpoints.
- The synthetic owner completes real Authorization Code + PKCE S256 login through the actual application BFF.
- Session creation, authenticated session lookup, CSRF-protected mutation, logout, and revoked-session denial are verified.
- Seller workspace loads the actual repository UI and its API requests are served by the real application/database, not intercepted fixtures.
- At least one safe seller operation is created/read/updated against PostgreSQL and verified after reload.
- RLS and least-privilege DB role behavior are verified using the runtime login.
- Reset removes only the dedicated local test volumes and generated local certificate trust.
- No production credentials, financial identifiers, or secrets appear in Git, logs, test reports, or generated package files.

## 6. Explicit non-goals

- Native Electron/Tauri desktop application.
- Public hosting, DNS, Render provisioning, or deployment.
- Neon schema migration or production data import.
- Live payment gateway, bank transfer, deposit release, commission settlement, or real money movement.
- Claiming full product readiness based on unit tests, mocked browser tests, or the existing OIDC protocol harness alone.


**Latest CI record:** [Run #14087](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/50720742232) — success, 10/10 jobs, commit `0d0ba60c5b64fcafecac505a5a615ca97ebea84c` (2026-12-21). It passed the isolated real-app Docker Compose smoke, disposable Keycloak/BFF/PostgreSQL session integration, PostgreSQL RLS, historical migration upgrade, dependency security audit, and Windows/Linux/macOS matrix checks.

## 7. Current status

The OIDC seller-page gate, isolated local-container config mode, Compose topology, Windows start/stop/reset scripts, local bootstrap, and HTTPS proxy are present on the working branch. CI Run #14087 is the latest verified run, passed all 10 jobs on commit `0d0ba60c5b64fcafecac505a5a615ca97ebea84c`; it revalidated the local runtime source baseline and documented CI evidence. It confirms OIDC login-transaction least-privilege CRUD/replay/purge boundaries under `infinyx_app`, the disposable Keycloak Authorization Code + PKCE S256/BFF/PostgreSQL session and logout path, and the isolated real-app Docker Compose smoke path. The historical migration test verified an upgrade from 36 to 130 records, preservation of historical names, and an idempotent second run. These results establish CI-level integration evidence only: the stack has not been accepted on the user's Windows machine, and the new gated source-package workflow is awaiting CI validation before an archive can be offered.
