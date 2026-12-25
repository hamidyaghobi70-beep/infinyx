# INFINYX / RINOVYX

INFINYX is the repository and technical platform foundation. **RINOVYX** is the commerce product being built in this repository. The canonical product spelling is always `RINOVYX`; do not create a second repository for it.

## RINOVYX long-term ecosystem vision

The founder-approved [RINOVYX Master Ecosystem Roadmap](docs/product/RINOVYX-MASTER-ECOSYSTEM-ROADMAP.md) defines the ten permanent product pillars and the staged path toward a globally ready business-growth ecosystem. All ten pillars are strategic commitments; staged delivery does not mean any pillar is dropped. This roadmap does not override the current V1 product, finance, security, or release gates.

## Current RINOVYX V1 source of truth

**Documentation index:** [docs/README.md](docs/README.md) — a single navigation map with current sources and historical/deferred documents clearly labeled.

**Engineering handoff (current consolidated reference):** [RINOVYX V1 Engineering Handoff](docs/engineering/RINOVYX-ENGINEERING-HANDOFF-2026-12-22.md). This document consolidates the current PR map, branch decisions, implementation blockers, exact-head CI status and engineering acceptance criteria. It supersedes conflicting historical status snapshots; it does not authorize merge or production operations.

Read these references first for product, finance, category, assistant and fulfilment decisions:

1. [Canonical decision register and engineering audit](docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md)
2. [Founder-approved current V1 model](docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md)
3. [Historical three-assistant contract](docs/product/rinovyx-v1-three-assistants-contract.md) — retained for history; the newer V1 scope in the engineering handoff limits active V1 to Rina, the product-marketing assistant.
4. [Buyer deposit and commission reconciliation engineering contract](docs/architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md)
5. [Buyer deposit terms draft](docs/legal/RINOVYX-V1-BUYER-DEPOSIT-TERMS-DRAFT.md) and [seller deposit terms draft](docs/legal/RINOVYX-V1-SELLER-DEPOSIT-TERMS-DRAFT.md)
6. [Master requirements and decisions](docs/rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md)
7. [Official brand/logo standard](docs/rinovyx/RINOVYX-OFFICIAL-LOGO-STANDARD.md)
8. [Historical integrated execution tracker](docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — dated 2026-12-13; use only as historical evidence.
9. [Historical PR #337](https://github.com/hamidyaghobi70-beep/infinyx/pull/337) — closed without merge; reference only. [Current integration candidate PR #365](https://github.com/hamidyaghobi70-beep/infinyx/pull/365) is Draft; its latest founder override is recorded, but mutual delivery-extension, seller-term acceptance and legal/staging gates remain open. It is not an accepted baseline.

When an older document conflicts with these current references, treat it as historical only. Do not revive superseded commission, service-fee, category, assistant or fulfilment rules. Preserve historical decision records and mark them clearly as superseded.

Open implementation/founder-decision blockers: [Issue #338 — 2-hour delivery objection state machine](https://github.com/hamidyaghobi70-beep/infinyx/issues/338), [Issue #339 — contact disclosure, delivery and shipping terms](https://github.com/hamidyaghobi70-beep/infinyx/issues/339), and [Issue #340 — 30-day attribution vs 30-minute proof token](https://github.com/hamidyaghobi70-beep/infinyx/issues/340).

## RINOVYX V1 — approved product baseline

- Launch objective: the ten-store pilot (`مسیر ۱۰ فروشگاه`) with small, home-based and online sellers.
- Seller panel, store creation and basic storefront are free in V1; there is no mandatory seller subscription or paid plan in V1. Marketplace revenue is a flat **7% commission**.
- Exactly eight top-level product categories are enabled in V1. Every current and future category uses exactly 7%; migration 148 enforces the rate for all newly inserted category-policy rows.
- Buyer pays a 7% refundable deposit when initiating purchase. It remains a liability until successful completion; after success it settles the seller's 7% commission. The remaining 93% is paid directly to the seller.
- Seller delivery notice starts a **2-hour buyer confirmation/objection window**. A seller notice alone is not proof of successful delivery. A timely objection pauses deposit release. Statutory consumer rights remain separate.
- Only one assistant is active in V1: Rina, the product-marketing assistant. Separate buyer and seller assistants are deferred beyond V1.
- V1 is Persian-only and RTL. The initial seller catalogue limit is 50 products; growth to 100 requires review.
- No live deposit collection, refund execution, bank reconciliation, production migration, merge, release or deployment is authorized by this README or by a green CI run.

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

