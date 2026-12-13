# Documentation map

This page is a navigation index for the active RINOVYX V1 engineering line.

**Important:** These links intentionally target `feat/rinovyx-v1-complete-pilot-20261212`. The default `main` branch preserves an older engineering foundation and is not the V1 integration source.

## Start here

1. [V1 integrated execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)
2. [V0.1 integration readiness and execution plan](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)
3. [V1 complete essential scope](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md)

## Documentation areas

| Directory | Purpose |
|---|---|
| `architecture/` | System architecture, domain contracts, integrations, and technical designs |
| `audits/` | Repository reality checks, implementation audits, evidence, and execution tracking |
| `decisions/` | Explicit product and engineering decisions |
| `engineering/` | Engineering standards, runtime contracts, and implementation guidance |
| `governance/` | Approval, review, and merge authority |
| `infrastructure/` | Hosting, domains, and infrastructure records |
| `operations/` | Production readiness, staging, recovery, and operational procedures |
| `product/` | Product scope, user-facing policies, pricing, and entitlements |
| `release/` and `releases/` | Release scope, acceptance gates, and release records |
| `rinovyx/` | RINOVYX-specific integration and execution plans |
| `security/` | Security architecture, threat boundaries, and security baselines |

## Key references

### Product and commercial scope
- [V1 complete essential scope](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md)
- [Product roadmap](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/product/RINOVYX-MVP-PRODUCT-ROADMAP.md)
- [Commission-rate review](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/RINOVYX-COMMISSION-RATE-REVIEW-2026-12-12.md)

### Architecture and engineering
- [Architecture overview](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/overview.md)
- [Module boundaries](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/module-boundaries.md)
- [V0.1 integration readiness plan](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)

### Security and operations
- [Security baseline](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/security/security-baseline.md)
- [Production readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md)
- [Database rollback and recovery policy](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/RINOVYX-DATABASE-ROLLBACK-RECOVERY-POLICY.md)

## How to maintain this index

- Add a document to the existing domain directory that owns its subject; avoid creating new top-level folders for one-off files.
- Update this index when a new documentation area or authoritative entry point is introduced.
- Keep historical, superseded, and draft records identifiable; do not delete them solely because a newer document exists.
- Link to the exact branch or commit that contains a document. Do not imply that a file exists on `main` when it only exists on an engineering branch.
- Prefer one authoritative current document per decision or contract, with older versions clearly marked as historical or superseded.
