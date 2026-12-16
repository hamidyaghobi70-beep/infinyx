# INFINYX / RINOVYX

**INFINYX** is the repository and platform foundation. **RINOVYX** is the seller-facing commerce product built on it.

RINOVYX is being developed as a multi-tenant platform for independent online sellers. The codebase includes storefront, seller operations, customer and lead management, orders and fulfilment, commission evidence, analytics, and draft-only marketing assistance. The presence of a module or route does not mean that capability is enabled in every runtime or ready for customers.

## Current engineering status

**Development / private validation only — not production-ready.**

The active implementation is maintained on feature and integration branches. The default `main` branch is a preserved historical foundation, not the current RINOVYX integration line. Always check the active pull request's base branch and exact head SHA before reviewing code or relying on CI evidence. Do not assume that `main` contains the newest product implementation.

No production host, public DNS/TLS ingress, production identity provider, production database, or approved customer-facing deployment is established by this repository alone. Public checkout/payment activation, real-money settlement, paid AI-provider dispatch, and automated external marketing remain separately gated. Keep provider and payment capabilities disabled unless their documented release gates have been met.

## Technology

- Node.js 22.12+
- TypeScript 5.x with strict compiler options
- Express 5 and Zod
- PostgreSQL with ordered `node-pg-migrate` migrations and tenant-scoped access controls
- OIDC/BFF and PostgreSQL-backed web sessions for the private authenticated runtime
- Vitest, Supertest, Node.js process tests, PostgreSQL integration tests, and Playwright browser E2E

## Local setup

Use Node.js 22.12 or newer. The start script uses Node's built-in `--env-file-if-exists` support to load the local `.env` file.

```sh
nvm use
npm ci
cp .env.example .env
# Edit AUDIT_DB_PATH in .env to a valid absolute path on your operating system.
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
npm start
```

The example uses `/tmp/infinyx-audit.sqlite`, suitable for typical Unix-like development environments. On Windows, replace it with an absolute path to a directory that exists, for example a path under your user profile's temporary directory.

PostgreSQL-backed integration tests require a disposable test database configured for the test suite. Keycloak interoperability tests require the documented disposable Keycloak setup. Never point tests or migration commands at production or shared customer databases.

## Repository map

| Path | Responsibility |
|---|---|
| `src/core/` | Core runtime, policy boundaries, lifecycle, audit and memory foundations |
| `src/api/` | Express composition and domain/API routers |
| `src/agent/` | Agent contracts, orchestration, provider boundary and usage governance |
| `src/security/`, `src/web/` | Authorization, tenant security, OIDC/BFF, sessions and CSRF |
| `src/persistence/`, `src/storage/` | PostgreSQL persistence, migrations and private storage |
| `migrations/` | Ordered database migrations |
| `public/` | Seller-facing and private-demo web assets |
| `test/` | Unit, API, integration, persistence and security tests |
| `.github/workflows/` | CI, database, agent-quality and browser verification |
| `docs/` | Architecture, product, security, operations, audits and release gates |

## Engineering entry points

- [Documentation index](docs/README.md)
- [Contribution guide](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Architecture overview](docs/architecture/overview.md)
- [Module boundaries](docs/architecture/module-boundaries.md)
- [Security baseline](docs/security/security-baseline.md)
- [Tenant authorization policy](docs/security/tenant-authorization-policy-v1.md)
- [Production readiness gates](docs/operations/PRODUCTION-READINESS-GATES.md)
- [V1 essential scope](docs/release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md)
- [Integrated execution tracker](docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)

## Safety and release discipline

- A green workflow proves only the checks executed against that exact commit and environment.
- Do not infer deployment, production readiness, financial verification, or customer-data safety from source presence or a merged pull request.
- Run migrations only against explicitly provisioned disposable or approved environments.
- Do not commit credentials, private keys, customer data, or local database files.
- Keep tenant isolation, least-privilege database roles, audit durability, privacy, backup/restore, monitoring, and incident response as release gates.
