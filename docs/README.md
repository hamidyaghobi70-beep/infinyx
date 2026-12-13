# RINOVYX Documentation and Engineering Index

This is the navigation hub for engineers, reviewers, security assessors and product/architecture stakeholders.

**Branch model:** the active V1 implementation is maintained on [feat/rinovyx-v1-complete-pilot-20261212](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212). The default main branch is a preserved historical foundation and is not the V1 integration source. Always verify the exact branch and commit SHA before reviewing a path or citing test evidence.

## New engineer entry point

1. [Engineering onboarding guide](engineering/ENGINEERING-ONBOARDING.md) — product/technical orientation, architecture map, stack, local checks and contribution workflow.
2. [Technical architecture review map](engineering/TECHNICAL-ARCHITECTURE-REVIEW-MAP.md) — source-first architecture, runtime activation, agent governance, tenancy and external review checklist.
2. [V1 integrated execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md) — implementation status, evidence, blockers and acceptance path.
3. [Architecture overview](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/overview.md) and [module boundaries](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/module-boundaries.md).
4. [Security baseline](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/security/security-baseline.md) and [production-readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md).

## Documentation domains

| Directory | Responsibility |
|---|---|
| architecture/ | System architecture, domain contracts, integration design and technical decisions |
| audits/ | Repository reality checks, implementation audits, evidence and execution tracking |
| decisions/ | Explicit product and engineering decisions |
| engineering/ | Onboarding, engineering standards, runtime contracts and implementation guidance |
| governance/ | Approval, review, branch and merge authority |
| infrastructure/ | Hosting, domains, infrastructure and environment records |
| operations/ | Staging, production readiness, recovery and operational procedures |
| product/ | Product scope, user-facing policies, pricing and entitlements |
| release/ and releases/ | Release scope, acceptance gates and release records |
| rinovyx/ | RINOVYX-specific integration and execution plans |
| security/ | Security architecture, threat boundaries and security baselines |

## Product and delivery

- [V1 complete essential scope](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md)
- [Product roadmap](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/product/RINOVYX-MVP-PRODUCT-ROADMAP.md)
- [V0.1 integration readiness and execution plan](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)

## Architecture and security

- [Architecture overview](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/overview.md)
- [Module boundaries](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/module-boundaries.md)
- [Security baseline](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/security/security-baseline.md)
- [AI agent governance and usage ledger contract](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/RINOVYX-AI-AGENT-GOVERNANCE-AND-USAGE-LEDGER-CONTRACT.md)

## Operations and evidence

- [Production-readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md)
- [Database rollback and recovery policy](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/RINOVYX-DATABASE-ROLLBACK-RECOVERY-POLICY.md)
- [V1 integrated execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)

## Documentation maintenance rules

- Keep one clearly identified authoritative current document for each active contract or policy.
- Label historical, superseded and draft records; do not delete them merely because a newer document exists.
- Link to the branch or immutable commit that actually contains the target document.
- Reconcile documentation with source code, tests, migrations and runtime composition before making implementation claims.
- Separate design intent, code presence, test evidence, default-runtime activation, staging readiness and production approval.
- Avoid creating new top-level documentation folders for one-off files; place new material in the domain directory that owns the subject.
