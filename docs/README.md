# Engineering documentation index

This index is the starting point for engineers and reviewers. It distinguishes design intent, implemented code, test evidence, runtime activation, and release approval; these are not interchangeable.

## Start here

- [Contribution guide](../CONTRIBUTING.md)
- [Security policy](../SECURITY.md)
- [Pull request template](../.github/PULL_REQUEST_TEMPLATE.md)
- [Latest repository engineering reassessment](audits/RINOVYX-REPOSITORY-ENGINEERING-REASSESSMENT-2026-12-15.md)
- [Branch and pull-request lifecycle inventory](operations/BRANCH-AND-PR-LIFECYCLE.md)
1. [Architecture overview](architecture/overview.md)
2. [Module boundaries](architecture/module-boundaries.md)
3. [Security baseline](security/security-baseline.md)
4. [Tenant authorization policy](security/tenant-authorization-policy-v1.md)
5. [Production readiness gates](operations/PRODUCTION-READINESS-GATES.md)
6. [V1 essential scope](release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md)
7. [Integrated execution tracker](audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md)

## Documentation domains

| Directory | Contents |
|---|---|
| `architecture/` | Architecture, domain contracts, financial and integration designs |
| `audits/` | Exact-head audits, implementation evidence and execution tracking |
| `decisions/` | Product and engineering decisions |
| `engineering/` | Engineering protocols, runtime contracts and roadmaps |
| `governance/` | Merge and review authority |
| `infrastructure/` | Hosting, domains and environment records |
| `integration/` | Integration and staging readiness |
| `legal/` | Legal and tax readiness notes |
| `operations/` | Production gates, database recovery and runtime operations |
| `privacy/` | Data retention and deletion policies |
| `product/` | Product scope, pricing, entitlements and operating policies |
| `release/`, `releases/` | Release scope and acceptance records |
| `security/` | Security architecture, threat boundaries and controls |

## Maintenance rules

- Keep one clearly identified authoritative document for each active contract or policy.
- Mark historical, superseded and draft records; preserve their provenance instead of deleting them blindly.
- Link to the branch or immutable commit that actually contains the referenced document.
- Reconcile documentation against source, tests, migrations and runtime composition before claiming a capability is implemented.
- Record exact commit SHAs for CI evidence and release decisions.
- Do not create another overlapping design document when an existing contract can be updated.
