# RINOVYX

**The Future Is Here — آینده همینجاست**

RINOVYX is a revenue-first platform for small online stores. This repository continues the earlier INFINYX engineering foundation; the GitHub repository name remains `infinyx`.

## Current delivery status

**V0.1 — private 10-store pilot preparation. Not production-ready.**

The active pilot integration baseline is `feature/rinovyx-private-demo-panel-v0-1`. It contains the private seller demo and the current RINOVYX application foundation. The default `main` branch is an older INFINYX foundation and is not the current RINOVYX pilot release candidate. Do not deploy from `main` or treat this README branch as production approval.

The current product direction is a tightly scoped first revenue product: store workspace, products, customer/opportunity workflow, order records, seller-facing assistance, campaign-attributed commission and controlled finance review. The V0.1 pilot is commission-first; subscription billing and paid entitlements remain inactive.

## Technology

- Node.js `>=22.12`
- TypeScript strict mode
- Express 5, Zod and Pino
- PostgreSQL with tenant-scoped transactions and row-level security
- Vitest, Supertest, Node.js process tests and PostgreSQL integration workflows

## Local verification

Run from a clean checkout:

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

The first release prioritizes the **Smart Marketing Agent** and seller-reviewed assistance. Deterministic/local planning and draft generation may be used without an external model. The default model port remains disabled.

The seven-agent governance work is a draft foundation, not an activated autonomous workforce. AI usage reservations are not yet durable multi-instance accounting. No external AI provider, customer messaging, campaign publishing, ad purchasing, price changes, refunds, payouts, settlement finalization or dispute resolution may be activated by an agent. Do not send customer data to an AI provider until privacy, durable budget enforcement, provider controls, tests and separate Founder approval are complete.

## Important project documents

- [RINOVYX V0.1 product roadmap](docs/product/RINOVYX-MVP-PRODUCT-ROADMAP.md)
- [Integration readiness and execution plan](docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)
- [Repository hygiene and integration status](docs/operations/RINOVYX-REPOSITORY-HYGIENE-AND-INTEGRATION-STATUS-2026-12-12.md)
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
