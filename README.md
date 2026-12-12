# RINOVYX

**The Future Is Here — آینده همینجاست**

RINOVYX is the current product name and continuation of the earlier INFINYX project. The GitHub repository remains `hamidyaghobi70-beep/infinyx`.

## Current delivery status

**V0.1 — private 10-store pilot preparation. Not production-ready.**

The current working integration line is `integration/rinovyx-agent-governance-pilot-20261212` (PR #199), based on the preserved pilot foundation `feature/rinovyx-private-demo-panel-v0-1`. This is the single active RINOVYX code-integration target for the next work batch. The foundation branch is retained as its parent baseline. Do not create parallel RINOVYX integration branches unless a verified dependency requires one.

The default `main` branch is an older INFINYX engineering foundation. It is materially diverged from the RINOVYX pilot line and is not a deployment source. Do not merge the pilot line wholesale into `main`.

The first release is a revenue-first, commission-led private pilot: store workspace, product catalogue, purchase/sales opportunities, customer acquisition, order records and controlled finance evidence. Subscription billing remains inactive.

## Repository status and branch discipline

The exact-head audit found **262 branches (71 RINOVYX-named)** and **140 open pull requests**. This is a historical backlog, not permission to merge everything.

- Active code integration: `integration/rinovyx-agent-governance-pilot-20261212`.
- Preserved pilot parent: `feature/rinovyx-private-demo-panel-v0-1`.
- Documentation/hygiene proposal: PR #198, stacked on the active integration line.
- Main-branch landing-page proposal: PR #200; documentation only.
- Migration validation and referral branches remain blocked pending one reconciled migration lineage.
- Historical Core Engine, Stage 4, audit and experiment branches are preserved; do not delete them merely due to age.

New RINOVYX changes must branch from the active integration line, include focused tests, and open a Draft PR against that same line. Do not merge, delete branches, rewrite migration history, deploy, or alter persistent data without the relevant Founder authorization.

## Technology and verification

- Node.js `>=22.12`
- TypeScript strict mode
- Express 5, Zod and Pino
- PostgreSQL with tenant-scoped transactions and row-level security
- Vitest, Supertest, Node.js process tests and PostgreSQL integration workflows

From a clean checkout:

```sh
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
```

PostgreSQL, OIDC/Keycloak and browser end-to-end checks require their dedicated CI fixtures and must be evaluated on the exact commit under review. A passing workflow on an earlier SHA is not evidence for a later commit.

## AI and agent boundary

The first-release priority is the **Smart Marketing Agent**. Local planning and draft generation remain deterministic and provider-free by default. The agent governance work in PR #199 is a foundation, not a production autonomous workforce. Durable multi-instance AI budget accounting is not complete.

No external AI provider, customer messaging, campaign publishing, ad purchasing, price changes, refunds, payouts, settlement finalization or dispute resolution may be activated by an agent. Do not send customer data to an AI provider until privacy, durable budget enforcement, provider controls, tests and separate Founder approval are complete.

## Important project documents

- [RINOVYX V0.1 product roadmap](docs/product/RINOVYX-MVP-PRODUCT-ROADMAP.md)
- [Integration readiness and execution plan](docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)
- [Repository hygiene and integration status](docs/operations/RINOVYX-REPOSITORY-HYGIENE-AND-INTEGRATION-STATUS-2026-12-12.md)
- [Migration chain reconciliation](docs/rinovyx/RINOVYX-V0.1-MIGRATION-CHAIN-RECONCILIATION-001.md)
- [Production readiness gates](docs/operations/PRODUCTION-READINESS-GATES.md)
- [Security baseline](docs/security/security-baseline.md)

## Deployment and data safety

- Do not run migrations against a persistent or production database as part of ordinary CI or branch cleanup.
- Do not enable buyer checkout, receipt upload, product media upload, settlement workers, subscription payments or external provider integrations until their documented security and operational gates are closed.
- Private media requires durable private storage, a verified malware scanner, quotas, retention controls and tested backup/restore.
- The 24-hour seller-payment evidence clock must use authoritative, immutable evidence; do not infer timestamps from upload or review time.
- Keep demo/sample data visibly separate from real customer and financial records.
- Never commit API keys, OAuth tokens, passwords, keystores or other credentials.

## Governance

This branch and its documentation do not authorize merging application work into `main`, running migrations, changing a persistent database, connecting paid/external providers, collecting payments, deploying publicly or activating the pilot. Those actions require their own explicit approval after exact-head verification and release gates.

The canonical domain for RINOVYX is **`rinovyx.ir`**.
