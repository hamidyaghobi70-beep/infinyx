# RINOVYX

**The Future Is Here — آینده همینجاست**

RINOVYX is an **AI Business Operating System** in active engineering development. It is being built to help businesses operate, sell, grow, and make better decisions through connected commerce capabilities and governed AI assistance.

> Product direction is not the same as shipped functionality. The current V1 work is a private-pilot engineering effort, not a production release.

## Project at a glance

| Area | Current position |
|---|---|
| Product identity | RINOVYX |
| Product direction | AI Business Operating System |
| Engineering stage | V1 private-pilot preparation |
| Architecture direction | Modular TypeScript/Node.js monolith |
| Default branch | `main` — preserved historical foundation |
| Active V1 engineering line | [`feat/rinovyx-v1-complete-pilot-20261212`](https://github.com/hamidyaghobi70-beep/infinyx/tree/feat/rinovyx-v1-complete-pilot-20261212) |
| Repository address | `hamidyaghobi70-beep/infinyx` (intentionally unchanged) |

## Where to start

- **[V1 integrated execution tracker](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)** — current workstreams, evidence, blockers, and acceptance path.
- **[V0.1 integration readiness plan](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/rinovyx/RINOVYX-V0.1-INTEGRATION-READINESS-AND-EXECUTION-PLAN-001.md)** — integration dependencies and release boundaries.
- **[Architecture overview](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/architecture/overview.md)** — current technical shape and module boundaries.
- **[Production readiness gates](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/operations/PRODUCTION-READINESS-GATES.md)** — operational and release requirements.
- **[Security baseline](https://github.com/hamidyaghobi70-beep/infinyx/blob/feat/rinovyx-v1-complete-pilot-20261212/docs/security/security-baseline.md)** — implemented controls and explicit gaps.
- **[Documentation map](docs/README.md)** — guide to the repository's documentation areas.

## Repository layout

```text
.github/       CI workflows and repository automation
docs/          Product, architecture, security, operations, and audit records
migrations/    Versioned database migrations
src/           TypeScript application and platform source
test/          Automated tests
```

The layout above describes the active V1 engineering line. Always open the linked branch when reviewing those paths; `main` is not currently the V1 integration source.

## Branch and change discipline

- Keep `main` as the preserved historical foundation; do not merge the entire pilot history into it as a shortcut.
- Base V1 changes on the active V1 engineering line and use focused branches and pull requests.
- Reconcile stacked PR dependencies before merging; a green check on an older commit is not evidence for a newer head.
- Preserve historical branches and audit records unless a reviewed cleanup explicitly establishes that they are safe to remove.
- Keep documentation, runtime changes, migrations, and infrastructure changes clearly scoped and independently reviewable.

## Safety and release status

**RINOVYX is not declared production-ready by this README.** Do not deploy from `main`, run production migrations, activate real payment or settlement flows, connect paid AI providers, or onboard live customers based on repository navigation documentation. Those actions require exact-head verification, passing relevant tests, closure of security and operational gates, and separate authorization.

## Naming

The product is named **RINOVYX**. The GitHub repository slug remains **infinyx** by decision; links should continue to use the existing repository URL.
