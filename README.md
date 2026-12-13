# RINOVYX

**AI Business Operating System · TypeScript · Node.js · Modular Monolith**

RINOVYX is an AI-enabled business platform under active engineering. Its product direction brings commerce operations, seller workflows, growth capabilities, governed AI agents, and business intelligence into one coherent system.

This repository contains a substantial V1 engineering line: a TypeScript application, a Core Engine, commerce and financial domains, authenticated API and identity foundations, tenant-aware persistence/security components, agent orchestration, migrations, and automated tests.

> **Engineering status:** V1 private-pilot development. The repository is not a production release. Source-code presence, a passing test, or a design document does not by itself mean a feature is enabled in the default runtime or ready for real customers.

## Project at a glance

| Dimension | Current repository position |
|---|---|
| Product | RINOVYX — AI Business Operating System |
| Engineering architecture | Modular monolith with explicit domain and platform boundaries |
| Primary language | TypeScript |
| Runtime | Node.js 22.12+ |
| HTTP layer | Express 5 |
| Validation | Zod 4 |
| Logging | Pino |
| Data access | PostgreSQL driver and versioned SQL migrations; SQLite is also used for selected Core operational persistence |
| Identity foundations | OpenID Connect / BFF / session components |
| Agent foundations | Agent contracts, orchestration, task planning, model port, operation gateway, usage/cost controls |
| Automated verification | Vitest, Supertest, Node process tests, PostgreSQL and Keycloak integration suites |
| Default branch | main — preserved historical foundation; not the V1 integration source |
| Active V1 engineering line | [feat/rinovyx-v1-complete-pilot-20261212](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212) |
| Repository URL | github.com/hamidyaghobi70-beep/infinyx — slug intentionally retained |

## What is being engineered

The active V1 source tree contains concrete implementation areas for:

- **Core Engine:** module registry, lifecycle and shutdown handling, policy engines, protected-operation execution, event bus, configuration, audit and memory ports.
- **Agent platform:** agent contracts/runtime, orchestrator, task planner, model abstraction, operation gateway, usage reservation and cost controls.
- **Commerce APIs and domains:** workspace/store, customer, inventory, order, fulfilment, dispute, commission, growth, marketing, analytics and dashboard routes.
- **Financial domain:** deterministic order/financial calculation and evidence-mapping/orchestration components.
- **Identity and security:** OIDC/BFF, session and CSRF components, MFA assurance, tenant authorization, authorized tenant operations and security audit.
- **Persistence and storage:** PostgreSQL adapters, tenant transactions, migration history, SQLite Core persistence and provider-neutral private object-storage adapter.
- **Subscriptions and entitlements:** plan catalog, entitlements, lifecycle, payment-processing/reconciliation and refund workflow components.
- **Web experience:** server-rendered/application web surfaces and private-demo/PWA-related assets.

These are repository-level implementation areas, not a blanket claim that every route or workflow is enabled, complete, externally configured, or production-ready. See the [V1 execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) for verified scope, partial work, blockers and acceptance requirements.

## Architecture at a glance

~~~mermaid
flowchart TB
    UX["Web / Seller / Storefront Experiences"] --> API["HTTP API and BFF Boundary"]
    API --> AUTH["Identity, Session and Tenant Authorization"]
    API --> DOM["Commerce and Financial Domains"]
    API --> AG["Agent Runtime and Orchestration"]
    AG --> GOV["Policy / Protected Operation Gateway"]
    DOM --> CORE["Core Engine and Domain Contracts"]
    AG --> CORE
    CORE --> DATA["PostgreSQL / SQLite / Private Object Storage"]
    AUTH --> DATA
    DOM --> DATA
    GOV --> AUDIT["Audit and Operational Evidence"]
    CORE --> AUDIT
~~~

The deployment model is a **modular monolith**, not a collection of independently deployed microservices. Logical boundaries are enforced in code and contracts; splitting services is not assumed and requires measured justification plus an architecture decision.

## Technology baseline

Versions below are taken from the active V1 branch's package manifest, not inferred from marketing material.

| Layer | Technology |
|---|---|
| Runtime | Node.js >=22.12.0 |
| Language | TypeScript 5.x |
| HTTP | Express 5.x |
| Input/schema validation | Zod 4.x |
| Structured logging | Pino 9.x |
| PostgreSQL client | pg 8.x |
| Database migrations | node-pg-migrate 7.6.x |
| Identity protocol client | openid-client 6.9.x |
| Unit/API testing | Vitest 5.x, Supertest 7.x |
| Web tooling | Vite 7.x |

PostgreSQL and SQLite have distinct responsibilities in the current architecture. Do not assume one shared transaction across the Core audit store, security audit, and domain persistence.

## Repository navigation

| Path | What engineers will find |
|---|---|
| src/core/ | Core Engine, lifecycle, policy, audit and memory foundations |
| src/agent/ | Agent contracts, runtime, orchestration and usage governance |
| src/api/ | HTTP application composition and domain/API routers |
| src/domain/ and src/money/ | Domain calculations and monetary primitives |
| src/security/ and src/web/ | Authorization, tenant security, OIDC/BFF, sessions and CSRF |
| src/persistence/, src/storage/, src/subscriptions/ | Persistence, private storage and subscription/payment workflows |
| migrations/ | Ordered database migrations |
| test/ | Unit, API, integration, persistence and security tests |
| .github/workflows/ | CI and focused verification workflows |
| docs/ | Architecture, product, security, operations, audits and decisions |

## Start here — engineering review path

1. **[Engineering onboarding guide](docs/engineering/ENGINEERING-ONBOARDING.md)** — architecture map, stack, local verification and contribution workflow.
2. **[Technical architecture review map](docs/engineering/TECHNICAL-ARCHITECTURE-REVIEW-MAP.md)** — source-first runtime, Core Engine, agent governance, tenancy and external review route.
2. **[V1 integrated execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)** — workstream status, evidence, blockers and acceptance path.
3. **[Architecture overview](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/overview.md)** — architectural constraints and runtime boundaries; read alongside the current source tree.
4. **[Module boundaries](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/module-boundaries.md)** — logical ownership and dependency rules.
5. **[Security baseline](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/security/security-baseline.md)** — implemented controls and explicit security gaps.
6. **[Production-readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md)** — operational and release blockers.
7. **[Documentation index](docs/README.md)** — domain-organized documentation catalogue.

## Local engineering checks

Use Node.js 22.12+ and npm. From the repository root:

~~~bash
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
~~~

PostgreSQL-backed integration tests require a disposable test database and the documented test environment. Keycloak tests require their local test setup. Do not point test or migration commands at production or a shared database. Review each script and its required environment before running it.

The CI definitions include a Node.js 22/24 verification matrix across Linux, macOS and Windows, PostgreSQL integration coverage, and focused Core Engine, browser and private-demo workflows. A workflow file existing in the repository is not evidence that its latest run passed; inspect the run attached to the exact commit under review.

## Current safety and release boundary

- V1 is a private-pilot engineering effort; production readiness has **not** been approved.
- Some product paths remain deliberately fail-closed. For example, the integrated tracker records public mediated checkout as unavailable until its release-blocking requirements are met.
- Commission/settlement, AI-provider usage, private object storage, external identity configuration and other sensitive flows must be treated according to their exact implementation and environment status; do not infer live operation from source files.
- Tenant isolation, authentication, authorization, audit, privacy, backup/recovery, operational monitoring and independent security review remain release gates.
- Do not use real customer data, expose the service publicly, run production migrations, enable real-money movement, provision paid infrastructure, or deploy without the required explicit approvals.
- A green CI run proves only the checks executed against its exact commit and test environment.

## Branch and contribution discipline

- The active V1 engineering line is the review starting point; main is a preserved historical foundation.
- Confirm the current base branch and exact head SHA before creating or updating a PR. Several changes may be stacked; reconcile dependencies before proposing a merge.
- Keep changes focused. Separate application code, migrations, security policy, infrastructure and documentation where practical.
- Add or update tests with behavior changes. Migration changes require upgrade, rollback/recovery and least-privilege review as applicable.
- Record architecture decisions when changing module ownership, public contracts, persistence, tenancy or deployment topology.
- Never treat a successful build, a merged PR, or a preview deployment as authorization for production release.

## Naming

The product is **RINOVYX**. The GitHub repository slug remains **infinyx** by explicit decision. Some historical records and the pending brand-migration work may retain the former name for provenance; verify the exact branch/PR before treating package metadata or historical documents as migrated.
