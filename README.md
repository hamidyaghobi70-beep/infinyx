# INFINYX / RINOVYX

INFINYX is the repository and technical platform foundation. **RINOVYX** is the commerce product being built in this repository. The canonical product spelling is always `RINOVYX`; do not create a second repository for it.

## RINOVYX long-term ecosystem vision

The founder-approved [RINOVYX Master Ecosystem Roadmap](docs/product/RINOVYX-MASTER-ECOSYSTEM-ROADMAP.md) defines the ten permanent product pillars and the staged path toward a globally ready business-growth ecosystem. All ten pillars are strategic commitments; staged delivery does not mean any pillar is dropped. This roadmap does not override the current V1 product, finance, security, or release gates.

## Current RINOVYX V1 source of truth

Read the current approved product/financial direction first. The January 2027 seller-commission architecture is being reconciled in two **draft, unmerged** review artifacts: [PR #429 — deprecated register and dependency/gap audit](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430 — seller commission wallet target architecture ADR](https://github.com/hamidyaghobi70-beep/infinyx/pull/430). These PRs document the approved target and current implementation gaps; they are not permission to activate financial operations.

- [Master requirements and decisions](docs/rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md) — consult only where not superseded by the January 2027 decisions.
- [Official brand/logo standard](docs/rinovyx/RINOVYX-OFFICIAL-LOGO-STANDARD.md).
- [Historical integrated execution tracker](docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — dated 2026-12-13; historical evidence only.

The December 2026 buyer-paid 7% deposit/fee, 93% seller remainder, eight-category buyer-fee terms, three-assistant contract and two-hour delivery workflow are historical and must not be treated as current policy. Preserve their documents, migration history and records; do not silently rewrite or reactivate them.

## RINOVYX V1 — approved product baseline

- Launch objective: the ten-store pilot (`مسیر ۱۰ فروشگاه`) with small, home-based and online sellers.
- Seller panel, store creation and basic storefront are free in V1; there is no mandatory seller subscription for the basic seller experience.
- Marketplace commission target: a flat **7% seller-paid commission**, assessed once when the seller accepts the order.
- Commission base: final merchandise value after seller discounts; separately stated tax and shipping are excluded. The trusted discount-evidence and complete financial-snapshot integration is not yet implemented on current main, so the approved calculation is not yet live.
- Buyer pays the seller directly under their agreement. RINOVYX does not collect or hold the buyer's merchandise payment and no payment gateway is enabled.
- The buyer wallet and buyer-credit feature are outside the current RM10 design and implementation scope. Do not expose buyer balances, credit reservations, redemptions or seller credit-redemption receivables in this release.
- Each seller has a tenant-isolated commission wallet that only records commission assessed, verified payments/adjustments and outstanding commission owed to RINOVYX. It is not a cash or withdrawable wallet.
- The maximum cumulative outstanding commission is **2,000,000 toman (20,000,000 IRR)** per seller tenant and currency. Reaching the cap suspends acceptance of new orders; an order that would push the projected balance above the cap cannot be accepted. Login, seller panel, wallet/history and existing-order access remain available. Reinstatement follows authorized payment verification and a balance below the cap.
- The only active V1 AI assistant is the marketing assistant **RINA**. Buyer and seller companion assistants are outside V1.
- V1 is Persian-only and RTL. The initial seller catalogue limit is 50 products; growth to 100 requires review.
- There is no RINOVYX-managed two-hour delivery deadline or automatic no-objection settlement workflow. Buyer/seller delivery arrangements remain between them, subject to applicable legal rights.
- No live seller-commission collection, payment confirmation without approved evidence, refund execution, bank reconciliation, production migration, merge, release or deployment is authorized by this README or by a green CI run.

## Engineering baseline

- Node.js 22+; TypeScript strict mode; Express 5; Zod; Pino.
- Tests: Vitest, Supertest, PostgreSQL integration/RLS and browser E2E where configured.
- Database changes are forward-only migrations and must be tested from the supported historical baseline.
- Financial events must be immutable, auditable and idempotent. Money calculations use integer minor units and server-side snapshots.
- Public checkout and AI provider activation remain fail-closed until their explicit release gates are satisfied.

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
- Work on RINOVYX V1 must stay on the reviewed feature branch/PR path.
- CI success is evidence for the exact tested commit only; it is not permission to merge or deploy.
- Never run a production migration, enable real-money payment, merge, release or deploy without the founder's explicit approval.

## Architecture and security references

- [Architecture overview](docs/architecture/overview.md)
- [Module boundaries](docs/architecture/module-boundaries.md)
- [Security baseline](docs/security/security-baseline.md)
- [Policy cancellation and runtime containment](docs/security/policy-cancellation-runtime-containment.md)
- [Private Alpha v0.1.0 scope and restrictions](docs/releases/private-alpha-v0.1.0.md)

## Platform security and deployment limitations

RINOVYX V1 is under active development and is not approved for production financial operations. A successful CI run validates only the tested commit; it does not establish legal, banking, operational or production readiness.

The repository also contains the INFINYX policy/runtime foundation. Its default policy denies requests and does not configure an evaluator. The in-process `FailClosedPolicyEngine` validates and snapshots requests, but cancellation is cooperative: a delegate that ignores `AbortSignal` may continue running. `ProcessIsolatedPolicyEngine` runs policy code in a separate Node.js child process and can require confirmed process termination before accepting an Allow decision. This is a process boundary, not an operating-system sandbox; filesystem, network, identity and resource restrictions still require deployment-level controls and independent security review.

Do not expose an unreviewed runtime to the public internet or use this starter policy runtime for sensitive/production workloads. Authentication, authorization, tenant isolation, durable audit, secret management and deployment controls must be verified for the exact deployed application and environment.

Financial operations, payment collection, refunds, bank reconciliation, privileged module execution and unrestricted external API access remain fail-closed until their documented gates are met. Never commit credentials, private keys, bank secrets, OTPs, personal identity data or production connection strings.

