# RINOVYX Engineering Onboarding

**Audience:** software engineers, technical leads, architects, security reviewers and engineering partners.  
**Repository:** hamidyaghobi70-beep/infinyx  
**V1 source line:** [feat/rinovyx-v1-complete-pilot-20261212](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212)  
**Product identity:** RINOVYX

## 1. What is this system?

RINOVYX is being engineered as an AI Business Operating System: a platform that brings business workflows, commerce operations, growth tooling, governed AI assistance and business information together.

The active V1 repository is a TypeScript/Node.js **modular monolith**. It contains platform foundations and concrete domain/API implementations. It is not a microservice fleet, and it is not yet an approved production system.

The product vision, implemented code, tested behavior and enabled runtime capabilities are different evidence categories. Reviewers must keep them separate.

## 2. First understand the branch model

- main is a preserved historical foundation.
- V1 work is organized around feat/rinovyx-v1-complete-pilot-20261212.
- Some pull requests are stacked on particular commits or intermediate branches.
- A PR being open, mergeable or green on an earlier SHA does not prove that its dependencies are current.

Before changing code, fetch the latest repository state, identify the intended base branch, record the base/head SHAs, inspect the diff and open PR dependencies, then create a focused branch. Do not rebase, force-push, merge or delete another contributor's work without explicit authorization.

## 3. System architecture

RINOVYX uses a modular-monolith deployment model. The major code boundaries visible in the V1 source tree are:

| Boundary | Source location | Responsibility |
|---|---|---|
| Core Engine | src/core/ | Runtime lifecycle, module registry, policy engines, protected-operation execution, event bus, audit and memory foundations |
| Agent platform | src/agent/ and selected src/core/rinovyx-*-agent.ts modules | Agent contracts/runtime, planning, orchestration, model abstraction, mediated operation gateway and usage/cost governance |
| HTTP/API | src/api/ | Express application composition and API routers for platform and RINOVYX domains |
| Commerce/domain | src/domain/, selected src/core/ domain services | Order/financial calculations, evidence mapping and business policies |
| Identity and web security | src/web/, src/security/, selected src/core/ | OIDC/BFF, sessions, CSRF, MFA assurance, authenticated principals and tenant authorization |
| Persistence | src/persistence/, migrations/ | PostgreSQL adapters, tenant transactions, workspace membership, schema evolution and database rate-limit persistence |
| Core operational persistence | src/core/ | SQLite-backed Core audit/memory components where configured |
| Private object storage | src/storage/ | Provider-neutral private object-storage integration |
| Subscription and entitlements | src/subscriptions/ | Plans, entitlements, lifecycle, payment/reconciliation and refund workflows |
| Web experience | src/web/, public/ | Browser-facing composition, BFF and static/PWA assets |

### Architectural rules

1. Keep the modular monolith unless measured scaling or isolation needs justify a documented architecture decision.
2. Keep domain policy out of generic Core Engine primitives.
3. Depend on explicit contracts; do not reach into another module's private implementation.
4. Keep HTTP/transport concerns at API boundaries.
5. Validate untrusted input at boundaries.
6. Tenant-owned operations must use reviewed authorization and tenant-scoped persistence boundaries.
7. Sensitive operations must fail closed, be auditable and require human approval where policy requires it.
8. Do not treat in-process policy execution as a sandbox for arbitrary or adversarial code.

## 4. Technology stack

The active V1 package manifest declares the following baseline:

| Concern | Technology |
|---|---|
| Runtime | Node.js >=22.12.0 |
| Language | TypeScript 5.x |
| HTTP server | Express 5.x |
| Validation | Zod 4.x |
| Logging | Pino 9.x |
| PostgreSQL client | pg 8.x |
| Migrations | node-pg-migrate 7.6.x |
| OIDC client | openid-client 6.9.x |
| Tests | Vitest 5.x, Supertest 7.x, Node.js test runner |
| Web tooling | Vite 7.x |

The repository includes both PostgreSQL and SQLite components. Their ownership and transaction boundaries are not interchangeable. Read the relevant persistence contract before changing data flows.

## 5. Agent execution and safety model

The codebase contains agent contracts, runtime/orchestration components, a task planner, model abstraction, operation gateway and usage/cost controls. Their presence does not authorize unrestricted autonomous actions.

Any agent-to-tool or agent-to-domain operation must preserve:
- explicit identity and tenant context;
- least-privilege tool and operation authorization;
- policy evaluation and fail-closed behavior;
- bounded execution, idempotency and resource/cost limits;
- audit evidence and sensitive-data redaction;
- human approval for consequential external actions.

Do not add direct external publishing, outbound customer messaging, payments or settlement execution as a shortcut around these boundaries. Provider access and production activation require separate approval.

## 6. Identity, tenancy and data security

The V1 tree includes OIDC/BFF and session components, CSRF protections, MFA assurance, tenant authorization, authorized tenant-operation helpers, PostgreSQL persistence and security audit components.

Important review questions for every new endpoint or job:
- Is the caller authenticated, and where is the principal established?
- Is tenant identity derived from trusted server context rather than request-controlled data?
- Is the requested resource checked against tenant membership and resource-level permission?
- Does the database operation run within the intended tenant transaction/RLS boundary?
- Are audit events durable and free of secrets or unnecessary personal data?
- Are retries, revocation, expiry and failure paths tested?

Do not infer that every API router is mounted in the default runtime. Verify composition in the server/application entry points and tests.

## 7. Data, migrations and storage

- Database changes are versioned under migrations/.
- Migration ordering, grants, RLS policies and historical upgrade behavior are security-sensitive.
- PostgreSQL identity/session/security foundations do not automatically mean every commerce workflow is complete.
- SQLite Core operational audit/memory and PostgreSQL security/domain persistence have distinct responsibilities.
- The private object-storage adapter does not prove that a real bucket, credentials or private staging environment has been provisioned.

Never run migrations against production or a shared environment during local development. Use disposable databases and the approved test roles.

## 8. Verification workflow

### Local baseline

~~~bash
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
~~~

### Integration suites

- PostgreSQL-backed tests require a disposable PostgreSQL instance and the documented environment variables.
- Keycloak/OIDC integration tests require their local test setup.
- Browser E2E workflows have their own prerequisites and should be inspected before execution.

### CI evidence

The repository defines CI workflows for the main verification matrix, Core Engine checks, browser E2E, financial/PostgreSQL checks and private-demo verification. Inspect the exact workflow run and commit SHA. A workflow definition is not a passing result, and a passing run only validates the jobs it actually executed.

## 9. Current V1 status: read before making claims

The integrated execution tracker describes V1 as **partial**, with explicit blocked or unfinished acceptance work. Examples include:
- public mediated checkout remains fail-closed until buyer privacy, consent, idempotency, stock/order atomicity and end-to-end acceptance requirements are met;
- receipt evidence must remain unverified until an approved independent payment-verification source exists;
- private object-storage provider credentials and real private-environment verification remain outstanding;
- commission/settlement paths must not be represented as real-money payout capability;
- the Smart Marketing Agent remains bounded and must not autonomously publish or send customer messages;
- integrated seller-to-buyer journeys, mobile E2E, backup/restore evidence, operational monitoring and independent security review remain release gates.

These statements are tied to the tracker snapshot. Re-check the latest tracker and source before treating any item as current.

## 10. Pull request expectations

A high-quality contribution should include:
- a concise problem statement and scope;
- the relevant domain/module ownership;
- explicit security, tenancy and privacy impact;
- tests for normal, denial, failure, retry and cross-tenant cases as appropriate;
- migration/rollback considerations where data changes;
- exact test commands and results;
- screenshots or browser evidence for user-facing changes when useful;
- documentation updates for changed contracts or operational behavior.

Keep PRs narrow and independently reviewable. Do not combine unrelated brand, runtime, migration, infrastructure and security-policy changes without a clear dependency reason.

## 11. Production and release boundary

This repository is not a production deployment authorization. Public exposure, live customer data, production secrets, paid external providers, real payment/settlement, cloud provisioning, release and deployment each require their own completed engineering/security gates and explicit approval.

## 12. Recommended first review sequence

1. Read the [README](../../README.md) and this guide.
2. Inspect package.json, tsconfig.json and .github/workflows/ci.yml.
3. Trace src/server.ts into the Core and API composition roots.
4. Pick one vertical slice and follow it from router → domain/service → authorization → persistence → migration → tests.
5. Read the matching architecture/security contract and the latest execution tracker.
6. Run the local baseline, then the narrow integration suite relevant to the change.
7. Submit a focused PR against the verified active V1 base.
