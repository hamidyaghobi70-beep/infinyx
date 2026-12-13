# RINOVYX

**AI Business Operating System · TypeScript · Node.js · Modular Monolith**

RINOVYX is an AI-enabled business platform under active V1 private-pilot engineering. Its product direction combines commerce operations, seller workflows, growth and marketing capabilities, governed AI agents, and business intelligence in one coherent system.

This repository contains a substantial V1 engineering line. It is not the original empty/starter Private Alpha described by older repository documentation, and it is not a production release.

> **Release status: NOT PRODUCTION-READY.** Passing tests, source-code presence, a route factory, or a design document do not by themselves mean a capability is enabled in the default runtime, externally provisioned, or approved for real customer traffic.

## Product and engineering snapshot

| Area | Current repository position |
|---|---|
| Product | RINOVYX — AI Business Operating System |
| Architecture | TypeScript/Node.js modular monolith with explicit domain and platform boundaries |
| Runtime | Node.js >=22.12.0 |
| HTTP | Express 5 |
| Validation | Zod 4 |
| Logging | Pino |
| Identity foundations | OIDC, BFF/session, CSRF and MFA components |
| Persistence | PostgreSQL migrations and tenant-aware operations; SQLite is used for selected Core operational persistence |
| Agent foundations | Agent contracts, orchestration, task planning, model abstraction, operation gateway and usage/cost controls |
| Verification | Vitest, Supertest, process tests, PostgreSQL and Keycloak integration suites |
| Active V1 line | `feat/rinovyx-v1-complete-pilot-20261212` |
| Repository URL | `github.com/hamidyaghobi70-beep/infinyx` — repository slug retained during the RINOVYX brand transition |

## What engineers will find in the V1 source tree

The following are concrete implementation areas in the active V1 code line. Their presence does not imply that every workflow is complete, mounted in the default runtime, externally configured, or production-ready.

- **Core Engine:** module registration and lifecycle, policy evaluation, protected-operation execution, eventing, configuration, audit and memory-related ports.
- **Agent platform:** agent contracts/runtime, orchestration, task planning, model abstraction, operation gateway, usage reservation and cost controls. Agent reasoning is not execution authority; sensitive operations must pass through explicit authorization and domain boundaries.
- **Commerce and seller operations:** workspace/store, products, inventory, customers, orders, fulfilment, order cases, commission, marketing, analytics and dashboard API areas.
- **Financial domain:** deterministic order/commission calculations, ledger-related persistence and evidence/attestation workflows.
- **Identity and security:** OIDC/BFF, session and CSRF controls, MFA assurance, tenant authorization, authorized tenant operations and security audit.
- **Persistence and storage:** PostgreSQL adapters and ordered migrations, tenant transactions, selected SQLite Core persistence, and provider-neutral private object-storage abstractions.
- **Subscriptions and entitlements:** subscription, entitlement, payment-processing, reconciliation and refund workflow components.
- **Web experience:** seller/dashboard surfaces, storefront-related assets and private-demo/PWA-oriented components.

## Architecture boundaries that matter

- **Modular monolith, not microservices.** Logical module boundaries exist inside one application/runtime. Independent service deployment is not assumed.
- **Default runtime and authenticated runtime are different.** The private authenticated API is opt-in and must be reviewed through its actual bootstrap/composition path; a router or factory existing in source does not prove it is active.
- **Production activation is intentionally blocked.** Configuration rejects authenticated API activation in production. Do not remove this containment guard to force a deployment.
- **Private Staging is not provisioned.** Render in Frankfurt is the selected staging target, but no dedicated staging service or durable audit store is provisioned. No production provider, identity realm, database, secret manager, or external service should be inferred from configuration examples or tests.
- **Tenant authorization is separate from agent reasoning.** Agents cannot bypass the operation gateway, tenant permission checks, domain validation, audit, or approval requirements.
- **PostgreSQL and SQLite have distinct responsibilities.** Do not assume one atomic transaction across domain persistence and the Core audit store.
- **Direct-settlement evidence is not payment processing.** Seller-reported payment attestation is explicitly unverified; RINOVYX must not be described as holding buyer funds or performing bank settlement based on this code.
- **Test infrastructure is not production infrastructure.** PostgreSQL and Keycloak test suites use disposable local/CI resources; they do not prove external provisioning or operational readiness.

## Start here — engineering review path

1. [V1 integrated execution tracker](docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — current workstream status, evidence, partial implementation and release blockers.
2. [Architecture overview](docs/architecture/overview.md) — architectural constraints and runtime boundaries.
3. [Module boundaries](docs/architecture/module-boundaries.md) — logical ownership and dependency rules.
4. [Core Engine V1](docs/architecture/core-engine-v1.md) — Core Engine structure and execution boundaries.
5. [Store dashboard MVP contract](docs/architecture/RINOVYX-STORE-DASHBOARD-MVP-CONTRACT.md) — seller dashboard behavior and API contract.
6. [Order management MVP contract](docs/architecture/RINOVYX-ORDER-MANAGEMENT-MVP-CONTRACT.md) — order and fulfilment domain behavior.
7. [Tenant authorization policy](docs/security/tenant-authorization-policy-v1.md) — role/permission boundary and tenant controls.
8. [Mediated checkout security gate](docs/security/RINOVYX-V1-MEDIATED-CHECKOUT-SECURITY-GATE.md) — checkout security requirements and release gates.
9. [Production-readiness gates](docs/operations/PRODUCTION-READINESS-GATES.md) — operational and release blockers.
10. [Staging runtime guide](docs/operations/RINOVYX-STAGING-RUNTIME-001.md) — private staging configuration requirements and current provisioning status.

For an exact implementation-status decision, read the tracker and verify the referenced source/tests at the commit under review. Older documents may describe earlier milestones; treat the active V1 source and exact-head test evidence as authoritative for current implementation state.

## Local engineering checks

Use Node.js 22.12+ and npm. From the repository root:

```bash
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

PostgreSQL-backed integration tests require a disposable test database. Keycloak interoperability tests require their documented local test setup. Do not point test or migration commands at production or a shared database. Review each script and its required environment before running it.

The CI definitions include Node.js 22/24 verification across Linux, macOS and Windows, dependency security auditing, PostgreSQL integration, historical migration upgrades, Keycloak/BFF interoperability and a dedicated browser E2E workflow. A workflow file existing in the repository is not evidence that the latest run passed; inspect the run attached to the exact commit.

## Security and release policy

- Keep least-privilege tenant permissions, tenant isolation, auditability, idempotency and fail-closed behavior intact.
- Keep secrets out of Git. Use separate keys for separate cryptographic purposes and follow the key-operations runbook.
- Do not enable public production traffic while the production-readiness register is open.
- Do not claim real payment, bank settlement, provider integration, fully autonomous AI execution, or production operations without corresponding implementation, external provisioning, tests and approval.
- Sensitive actions, money movement, external communications and destructive operations require explicit authorization and, where specified, human approval.

## Repository contribution expectations

Changes should be scoped, tested and reviewable. Prefer an isolated branch and a focused pull request. Before changing shared branches, refresh the exact base/head SHAs and inspect concurrent work. Do not overwrite another contributor's changes. Record the evidence and limitations of each change; do not mark a feature complete merely because its files exist.
