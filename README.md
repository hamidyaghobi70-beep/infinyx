# INFINYX / RINOVYX

INFINYX is the repository and technical platform foundation. **RINOVYX** is the commerce and business-growth product built in this repository. The canonical product spelling is always `RINOVYX`. This is the single official project repository; do not create a parallel RINOVYX repository.

## Start here — RINOVYX Project Control Center

**Before doing project work, read the [RINOVYX Project Control Center](docs/governance/RINOVYX-PROJECT-CONTROL-CENTER.md).**

It is the central navigation and governance entry point for:
- Current founder decisions and document authority.
- V1 pilot and long-term Intelligence Core delivery tracks.
- Product capabilities, architecture, security, finance and operations.
- Branches, pull requests, migrations, tests and exact-head evidence.
- Work status, dependencies, conflicts, blockers and next actions.

The [2027-01-01 repository inventory snapshot](docs/governance/RINOVYX-REPOSITORY-INVENTORY-SNAPSHOT-2027-01-01.md) records the observed main tree, all branch names and all pull requests returned at that snapshot. It is not live; refresh it before branch deletion, merge or release decisions.

## Current delivery direction

RINOVYX has two coordinated tracks:

1. **V1 pilot — immediate priority:** seller panel, seller-owned storefront, catalogue, marketplace discovery, identity, order lifecycle and essential financial/operational correctness for a ten-store pilot.
2. **RINOVYX Intelligence Core — long-term architecture:** trusted business data, business context, analytics, opportunity detection, explainable decisions, permissioned actions and measured learning.

The Intelligence Core must not delay the V1 pilot. Introduce shared foundations incrementally when they improve V1 correctness, security, observability or future integration readiness. The architecture proposal is documented in [RINOVYX Intelligence Core Reference Architecture](docs/architecture/RINOVYX-INTELLIGENCE-CORE-REFERENCE-ARCHITECTURE.md).

## Current founder-approved decisions — read the Control Center first

The repository contains older V1 documents and PRs with historical buyer-paid fee, deposit, product-cap and assistant-scope assumptions. Some have not yet been reconciled to newer founder decisions. Do not implement a stale rule merely because it appears in a document on `main`.

The current decision direction includes:
- Free seller panel, seller store and basic marketplace presence.
- No commercial product-count cap; reasonable technical resource and abuse limits remain.
- Fixed 7% seller commission on discounted final merchandise value, excluding tax and shipping, assessed as seller debt when the seller accepts the order.
- Global RINOVYX buyer identity and separate buyer/seller wallets backed by an auditable central double-entry ledger.
- Buyer debt enforcement only after independent RINOVYX review; debt blocks new orders, not account/history/dispute access.
- Separate RINA Seller and RINA Marketplace data scopes and product roles.

See the Control Center and the linked current decision/contract PRs for exact scope, status and unresolved implementation work. Documentation approval does not mean code, tests, migration execution or production activation is complete.

## Repository structure

- `src/api/` — HTTP/API routes.
- `src/core/` — application and domain capabilities.
- `src/domain/` — domain calculations and models.
- `src/persistence/`, `src/storage/` — persistence and storage adapters.
- `src/security/` — security and authorization controls.
- `src/agent/` — agent-related implementation; verify actual wiring and scope.
- `migrations/` — forward database migrations.
- `test/` — unit, API, integration, persistence, security and domain tests.
- `docs/` — product, architecture, finance, legal, security, operations and governance artifacts.
- `.github/workflows/` — CI and automation definitions.

The current main-branch inventory snapshot observed 803 tracked files, 129 migration files (highest numbered migration 201) and 11 GitHub Actions workflows. File presence does not prove runtime wiring or database application.

## Engineering baseline

- Node.js 22+; TypeScript strict mode; Express 5; Zod; Pino.
- Tests: Vitest, Supertest, PostgreSQL integration/RLS and browser E2E where configured.
- Database changes are forward-only migrations and must be tested from the supported historical baseline.
- Financial events must be immutable, auditable and idempotent. Money calculations use integer minor units and server-side snapshots.
- Authentication, authorization and tenant isolation must be verified for the exact application path and environment.
- AI provider and agent activation must respect explicit scopes, consent, quotas, cost limits and fail-closed behavior.

## Local development

```sh
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm start
```

Copy `.env.example` to `.env` only for local configuration. Never commit credentials, private keys, bank secrets, OTPs, personal identity data or production connection strings.

## Repository governance

- The sole project repository is `hamidyaghobi70-beep/infinyx`.
- Before starting work, search existing branches and PRs; avoid duplicate workstreams.
- Every change must be tied to a reviewed base SHA, a branch/PR and an acceptance criterion.
- CI success is evidence for the exact tested commit only; it is not permission to merge or deploy.
- Preserve historical documents and branches until unique work and dependencies have been reviewed.
- Never run a production migration, enable real-money payment, merge, release or deploy without the required founder approval and documented evidence gates.
- Do not claim a capability is implemented or verified from a design document, UI mock or migration file alone.

## Platform security and deployment limitations

RINOVYX is under active development. Repository code and successful CI do not, by themselves, establish legal, banking, operational or production readiness.

The repository also contains the INFINYX policy/runtime foundation. Its default policy denies requests and does not configure an evaluator. The in-process `FailClosedPolicyEngine` validates and snapshots requests, but cancellation is cooperative: a delegate that ignores `AbortSignal` may continue running. `ProcessIsolatedPolicyEngine` runs policy code in a separate Node.js child process and can require confirmed process termination before accepting an Allow decision. This is a process boundary, not an operating-system sandbox; filesystem, network, identity and resource restrictions still require deployment-level controls and independent security review.

Do not expose an unreviewed runtime to the public internet or use this starter policy runtime for sensitive/production workloads. Authentication, authorization, tenant isolation, durable audit, secret management and deployment controls must be verified for the exact deployed application and environment.

Financial operations, payment collection, refunds, bank reconciliation, privileged module execution and unrestricted external API access remain fail-closed until their documented gates are met. Never commit credentials, private keys, bank secrets, OTPs, personal identity data or production connection strings.
