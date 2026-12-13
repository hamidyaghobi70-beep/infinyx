# RINOVYX Documentation Index

This index is for engineers reviewing the active V1 private-pilot code line. The repository is **not production-ready**. Use the V1 integrated execution tracker for current status and release blockers; architecture and strategy documents describe contracts or intended direction unless backed by source and exact-head tests.

## Start here

- [V1 integrated execution tracker](audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — implementation status, verification evidence, partial work and blockers.
- [Architecture overview](architecture/overview.md) — system architecture and runtime boundaries.
- [Module boundaries](architecture/module-boundaries.md) — ownership and dependency rules.
- [Core Engine V1](architecture/core-engine-v1.md) — Core Engine structure and execution boundaries.

## Product and domain contracts

- [Store dashboard MVP contract](architecture/RINOVYX-STORE-DASHBOARD-MVP-CONTRACT.md)
- [Order management MVP contract](architecture/RINOVYX-ORDER-MANAGEMENT-MVP-CONTRACT.md)
- [V1 commission revenue reconciliation contract](architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md)
- [Financial domain architecture](architecture/FIN-001-RINOVYX-FINANCIAL-DOMAIN-ARCHITECTURE.md)
- [AI agent governance and usage ledger contract](architecture/RINOVYX-AI-AGENT-GOVERNANCE-AND-USAGE-LEDGER-CONTRACT.md)

## Security and identity

- [Tenant authorization policy V1](security/tenant-authorization-policy-v1.md)
- [RINOVYX platform authorization architecture](security/RINOVYX-PLATFORM-AUTHORIZATION-ARCH-001.md)
- [Mediated checkout security gate](security/RINOVYX-V1-MEDIATED-CHECKOUT-SECURITY-GATE.md)
- [Buyer-contact encryption key operations](security/RINOVYX-V1-BUYER-CONTACT-ENCRYPTION-KEY-OPERATIONS.md)
- [Platform finance MFA step-up](security/PLATFORM-FINANCE-MFA-STEP-UP-001.md)

## Operations and release readiness

- [Production-readiness gates](operations/PRODUCTION-READINESS-GATES.md)
- [Private staging runtime guide](operations/RINOVYX-STAGING-RUNTIME-001.md)
- [Database rollback and recovery policy](operations/RINOVYX-DATABASE-ROLLBACK-RECOVERY-POLICY.md)

## Audits and verification

- [V1 integrated execution tracker](audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)
- [V1 pilot order/commission compatibility audit](audits/RINOVYX-V1-PILOT-ORDER-COMMISSION-COMPATIBILITY-AUDIT-001.md)
- [Seller panel implementation audit](audits/RINOVYX-V1-SELLER-PANEL-13-ITEM-IMPLEMENTATION-AUDIT.md)
- [Commission settlement/suspension integration audit](audits/RINOVYX-COMMISSION-SETTLEMENT-SUSPENSION-INTEGRATION-AUDIT-001.md)

## Reading rules

1. Prefer the active V1 source tree and tests over older README claims or unverified status summaries.
2. Distinguish implemented code from default-runtime activation, external provisioning, production readiness and future roadmap.
3. Treat a design/strategy document as a contract or proposal, not proof of implementation.
4. For security-sensitive claims, inspect the exact code, database grants/migrations, negative tests and CI run on the commit under review.
5. Never infer that RINOVYX holds buyer funds, performs bank settlement, or runs fully autonomous production agents without explicit verified implementation and release approval.
