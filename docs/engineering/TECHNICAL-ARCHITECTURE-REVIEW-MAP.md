# RINOVYX Technical Architecture Review Map

**Audience:** senior engineers, software architects, platform engineers, security assessors and prospective engineering partners.  
**Product:** RINOVYX — AI Business Operating System  
**Repository:** `hamidyaghobi70-beep/infinyx` (the repository slug is intentionally retained)  
**Implementation reference:** [active V1 engineering line](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212)

This guide is a source-first review route. It explains what is present in the V1 codebase, how its major boundaries relate, and where implementation maturity must not be overstated. Always pin your review to the exact branch and commit SHA you inspect.

## 1. Executive technical characterization

RINOVYX V1 is structured as a **TypeScript / Node.js modular monolith**. Its engineering surface combines:

- a reusable Core Engine with lifecycle, module registration, policy evaluation, protected-operation execution and audit interfaces;
- an Express HTTP/API layer with optional authenticated composition;
- commerce and financial domain services, API routers and versioned PostgreSQL migrations;
- identity, session, CSRF, tenant authorization and PostgreSQL row-level-security foundations;
- an agent platform with contracts, runtime/orchestration, model abstraction, operation governance and usage/cost controls;
- separate persistence responsibilities, including PostgreSQL domain/security data and SQLite Core operational audit;
- automated unit, API, process, security and database-backed integration tests.

This is a repository architecture description, not a claim that every subsystem is active in the default runtime or ready for production. The system is not a fleet of independently deployed microservices.

## 2. Runtime composition: follow the actual entry point

Start with [src/server.ts](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/server.ts).

The server loads validated configuration, creates the Private Alpha Core and selects the HTTP application. The default path uses the default API application. When the explicit private authenticated-API configuration is enabled, the server creates a PostgreSQL pool, verifies database/schema readiness, composes the OIDC-backed RINOVYX application, and registers pool cleanup with Core shutdown.

The authenticated application factory is [src/api/rinovyx-app.ts](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/api/rinovyx-app.ts). It composes public storefront/order-case routes and the authenticated API behind the shared authentication/CSRF application boundary. The domain router composition is visible in [src/api/rinovyx-authenticated-router.ts](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/api/rinovyx-authenticated-router.ts).

Important runtime distinctions:

- Default runtime and private opt-in authenticated runtime are different configurations.
- The private authenticated path is not a production deployment approval.
- The application factory does not itself open a listener, apply migrations or provision providers.
- Provider credentials, approved external identity configuration, staging infrastructure and production controls remain separate gates.
- Do not infer route activation from the existence of a router or factory. Verify the selected composition root and its tests.

## 3. Architecture map

```mermaid
flowchart TB
  ENV["Validated runtime configuration"] --> SERVER["src/server.ts"]
  SERVER --> CORE["Private Alpha Core"]
  SERVER --> DEFAULT["Default HTTP application"]
  SERVER --> OPTIN["Private authenticated API composition"]
  OPTIN --> BFF["OIDC / BFF / Session / CSRF"]
  OPTIN --> ROUTES["Authenticated RINOVYX API routers"]
  ROUTES --> DOMAIN["Commerce and financial domain services"]
  ROUTES --> TENANT["Tenant authorization and scoped transactions"]
  DOMAIN --> PG["PostgreSQL + versioned migrations"]
  TENANT --> PG
  CORE --> POLICY["Policy and protected-operation boundary"]
  POLICY --> AUDIT["Core audit persistence"]
  AGENT["Agent contracts / runtime / orchestration"] --> GATEWAY["Agent operation gateway"]
  GATEWAY --> POLICY
  GATEWAY --> DOMAIN
  CORE --> SQLITE["SQLite Core operational audit"]
```

The diagram is a logical review map, not a claim that every edge is enabled in the default runtime. In particular, agent modules and authenticated business routes must be traced through their actual composition and configuration before describing them as live runtime capabilities.

## 4. Core Engine and controlled execution

Review these implementation points:

- [Core Engine](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/core/core-engine.ts)
- [Protected-operation executor](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/core/protected-operation-executor.ts)
- [Fail-closed policy engine](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/core/fail-closed-policy-engine.ts)
- [Private Alpha composition root](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/core/private-alpha-core.ts)
- [Protected-operation audit integration test](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/test/core/protected-operation-audit.integration.test.ts)

The protected-operation executor is a controlled in-process execution boundary: it validates registered operations and policy decisions, tracks invocation lifecycle/cancellation, and records audit intent/outcome through its audit port. It is not a general-purpose sandbox for untrusted code. Its in-memory duplicate suppression must not be described as durable replay protection or exactly-once execution.

The Private Alpha composition root owns SQLite audit persistence and its lifecycle. PostgreSQL security/domain audit paths are separate; do not assume a distributed or cross-store atomic transaction.

## 5. Agent platform: distinguish reasoning from authority

Review:

- [Agent contracts and runtime](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212/src/agent)
- [Agent orchestrator](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/agent/agent-orchestrator.ts)
- [Agent operation catalog](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/agent/rinovyx-agent-catalog.ts)
- [Agent operation gateway](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/agent/rinovyx-agent-operation-gateway.ts)
- [Usage reservation and cost controls](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212/src/agent)

The code separates agent identity/operation authorization from execution. The operation gateway can deny an operation or return an approval-required result without executing it. Persistence and domain authorization must independently enforce authority; the agent gateway is not a replacement for tenant authorization.

An orchestrator/model response is not itself permission to perform an external action. Verify agent registration, operation catalog, gateway wiring, model/provider configuration, budget controls, audit and approval flow before claiming an agent is autonomous or operational. Do not describe the presence of a marketing or analytics router as permission for autonomous publishing, messaging or financial actions.

## 6. Commerce, finance and data boundaries

The active V1 tree contains API routers and domain/policy components for workspace/store, customers, inventory, orders, fulfilment, growth, marketing, analytics, commissions, disputes and adjustments. Trace each vertical slice through:

1. HTTP router and input validation;
2. authenticated principal and tenant membership;
3. resource-level authorization;
4. tenant-scoped transaction / PostgreSQL RLS;
5. domain policy and persistence;
6. migration history;
7. positive, denial, failure, retry and cross-tenant tests.

Useful starting points:

- [RINOVYX API routers](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212/src/api)
- [Domain services](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212/src/domain)
- [Tenant authorization](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/security/tenant-authorization.ts)
- [Authorized tenant operation boundary](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/security/authorized-tenant-operation.ts)
- [Tenant transaction boundary](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/src/persistence/tenant-transaction.ts)
- [PostgreSQL RLS integration tests](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/test/security/postgres-rls.integration.test.ts)

PostgreSQL and SQLite have distinct responsibilities. Review transaction ownership, tenant context propagation, RLS roles/grants, migration rollback limits and audit durability explicitly. Do not infer complete financial settlement or real-money payout capability from commission, ledger or payment-related source files.

## 7. Engineering evidence map

| Review question | Primary evidence |
|---|---|
| What starts the application? | `src/server.ts`, `src/core/server-runtime.ts` |
| Which routes are active in a runtime mode? | `src/server.ts`, `src/api/app.ts`, `src/api/rinovyx-app.ts` and runtime configuration |
| How are operations policy-gated? | `src/core/protected-operation-executor.ts`, `src/core/fail-closed-policy-engine.ts` |
| How are agents mediated? | `src/agent/rinovyx-agent-catalog.ts`, `src/agent/rinovyx-agent-operation-gateway.ts` |
| How is tenant access enforced? | `src/security/authorized-tenant-operation.ts`, `src/security/tenant-authorization.ts`, `src/persistence/tenant-transaction.ts` |
| How does the schema evolve? | `migrations/`, `scripts/check-migrations.mjs` |
| What is tested? | `test/` and `.github/workflows/` |
| What remains blocked? | [Integrated V1 execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) and [production-readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md) |

## 8. Verification and review protocol

The active package manifest defines these baseline commands:

```bash
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

Use disposable PostgreSQL and the documented local identity-provider setup for integration suites. Never run local tests or migrations against production or shared databases.

The repository defines CI workflows for type checking, build, migration validation, test suites, runtime smoke tests and database-backed security integration. A workflow definition is not a successful run. Record the exact commit SHA, workflow run, jobs executed, environment and result for every review claim. The current documentation PR does not substitute for CI evidence on the active V1 implementation head.

For every material change, reviewers should examine:
- security and tenant-isolation impact;
- default-deny and fail-closed behavior;
- auditability, data minimization and secret redaction;
- idempotency, retries, concurrency and cancellation;
- migration upgrade/recovery behavior;
- test coverage for denial and failure paths;
- operational monitoring, backup/restore and rollback;
- exact branch/base/head dependency state.

## 9. Current maturity and non-claims

The integrated execution tracker and production-readiness gates are the controlling status sources. At the time of the referenced tracker snapshot, the product remains in private-pilot engineering with partial acceptance work and explicit blockers. Public mediated checkout remains fail-closed; receipt evidence is not independent payment verification; private object-storage credentials and staging verification remain outstanding; commission/settlement code must not be represented as production payout capability; and production infrastructure, operational resilience and independent security review remain release gates.

Re-check the tracker at the exact V1 head under review. Do not copy a dated status snapshot forward without verification.

## 10. Suggested external engineering review

A productive technical review should return evidence, not just impressions:

1. Architecture and module-boundary findings.
2. Runtime composition and feature-activation map.
3. Threat model covering identity, tenant isolation, agents, tools and sensitive operations.
4. Data-flow, persistence and migration review.
5. CI/test coverage assessment against the exact head SHA.
6. Performance, reliability and operational-readiness risks.
7. Prioritized findings with severity, reproduction steps and remediation acceptance criteria.

**Review principle:** RINOVYX should be evaluated on the implementation and evidence in the inspected commit—not on roadmap language, a diagram alone, or the number of files in the repository.
