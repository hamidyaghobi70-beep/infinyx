# INFINYX Documentation Registry

**Registry ID:** DOC-REGISTRY-001  
**Status:** Active index  
**Last reviewed:** 2026-12-04

This is the canonical entry point for project documentation. Register every project document here in the same change that creates it. Chat drafts and uncommitted files are not registered records.

## Status vocabulary

- **DRAFT — NOT APPROVED:** proposal only; no implementation or operational authority.
- **UNDER REVIEW:** submitted for review; not approved.
- **APPROVED:** approved by the explicitly authorized decision-maker, with evidence recorded.
- **SUPERSEDED:** replaced by a newer identified version; retain for history.
- **RETIRED:** no longer applicable; retain with rationale.

Technical implementation, independent audit, Founder approval, and operational authorization are separate states.

## Architecture

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| ARC-ACCESS-001 | [Access Decision Contract](architecture/access-decision-contract-v1.md) | 1.6 | FOUNDER-APPROVED POLICY — IMPLEMENTATION IN PROGRESS |
| TST-RESOLVER-001 | [Resolver Test Matrix](architecture/resolver-test-matrix-v1.md) | 1.4 | FOUNDER-APPROVED EXPECTATIONS — VERIFICATION INCOMPLETE |

## API contracts and policies

| ID | Document | Version | Status |
| --- | --- | --- | --- |
| API-SCOPE-001 | [API Scope Enforcement Policy](contracts/api-scope-enforcement-policy-v1.md) | 1 | Implementation and test contract only |

## Audits and decisions

- [Audit Evidence Registry](audits/README.md)
- [Project Decision Registry](decisions/README.md)
- [DEC-RESOLVER-001 — Resolver Operational Failure HTTP Mapping](decisions/resolver-operational-failure-mapping-v1.md) — 1.2, **APPROVED — OPTION B**

## Current verification evidence

- Earlier baseline code snapshot: `eb7421a6447f12b493e2f905741fb4bd29c6aedd`; CI run [47234511852](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47234511852) completed successfully, 5/5 jobs.
- Cancellation code/test snapshot: `98843c42652bc0d442258e14f2f25d5f226e61b4`; CI run [47235743079](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47235743079) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit).
- A real TCP client-disconnect integration test passed CI run [47236137011](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236137011), 5/5 jobs, for exact code snapshot `4173b8e35b05835aa77379b4685e42101245fc9f`. It proves HTTP disconnect-to-Resolver AbortSignal propagation, not cancellation inside a concrete database/client driver.
- PostgreSQL host identity lookup was corrected to propagate operational database failures (so the API can map them to 503) and to check caller cancellation before query start/after query completion. Exact code/test snapshot: `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`. CI run [47236304175](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236304175) completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit).
- Intermediate source snapshot `35d3071064626e24e1db2f4ede91e2b679306b28`, CI run [47236285333](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236285333), failed on Ubuntu and Windows because the pre-existing test still expected database failures to resolve as `undefined`. That obsolete assertion was replaced in the next test commit; the corrected snapshot's CI is the successful run above.
- The PostgreSQL CI job installs `pg@8.16.3` ephemerally and runs the compiled TypeScript adapter against a live PostgreSQL service. This verifies normal lookup, authorization, and revocation behavior, not cancellation of an in-flight query. The driver remains undeclared as an application dependency and the adapter is not wired into server composition.
- Documentation CI run [47235797511](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47235797511), for documentation snapshot `a608c98b6d7b477ca23d056a5b42fc080c2239dd`, remains pending its macOS job; later documentation commits are not covered by that run.
- Documentation-triggered CI run [47236380776](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236380776) completed successfully, 5/5 jobs, for exact snapshot `dac176caaecb57777569eeccd72843c4d02b7eea`.
- Latest branch snapshot `c995363892daf1c413b0d49bfd291e144b056683` was verified by CI run [47236752422](https://github.com/hamidyaghobi70-beep/infinyx/actions/runs/47236752422), completed successfully, 5/5 jobs (Ubuntu, Windows, macOS, PostgreSQL Identity Integration, Dependency Security Audit). This is the current branch head at the time of this registry update; the registry update itself will have a new commit and requires its own CI evidence.
- Timeout budget remains **TBD**; no numeric timeout has been approved. Typed Resolver outcomes and finite timeout enforcement remain unimplemented.

## Registration rules

1. Use a stable document ID and version.
2. Update this registry whenever a document is added, superseded, retired, or materially renamed.
3. Preserve historical versions; never silently overwrite an approved or audited artifact.
4. Link implementation claims to exact commit SHAs and CI run IDs.
5. If evidence is unavailable, state **NOT VERIFIED**; never invent provenance.
6. Documentation changes do not authorize merge, release, deployment, runtime activation, or protected-route rollout.
