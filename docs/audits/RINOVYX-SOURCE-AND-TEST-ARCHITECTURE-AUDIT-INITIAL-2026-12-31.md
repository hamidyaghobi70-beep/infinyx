# RINOVYX Source and Test Architecture Audit — Initial Evidence Register
Date: 2026-12-31
Baseline: `main` snapshot `a7c57aac4e9d6e1abbbd1503fb55cbfa7f9bcf31`
Status: Initial static configuration review; not a complete source or test audit.

## 1. Preservation and non-destructive maintenance rule

This audit authorizes no deletion of branches, files, commits, tags, history, migrations, tests, or documentation. No cleanup operation may remove or overwrite original evidence. When a repair is justified, preserve the original state through Git history and record the exact before/after paths, reason, evidence, validation command, result, and commit. Prefer additive corrections, compatibility shims, redirects, annotations, and new tests. A destructive or irreversible change is out of scope unless separately and explicitly authorized by the founder.

## 2. Files directly inspected

| Path | Observed evidence | SHA |
|---|---|---|
| `package.json` | Node engine >=22.12.0; TypeScript build/typecheck; Vitest test command; separate process, PostgreSQL, and Keycloak test scripts; Express 5, Zod 4, pg, openid-client dependencies. | `0497bd97b7c9a710e9d4fc7e7c7d2489d7ab75b2` |
| `tsconfig.json` | Strict TypeScript; NodeNext; ES2022; source include `src/**/*.ts`; tests excluded from TypeScript project build. | `8a92cefbb4fc78d7c6508a6c3d13f594c9127e14` |
| `vitest.config.ts` | Node environment; only `test/**/*.test.ts` included; clearMocks and restoreMocks enabled. | `7a2fffc46e43f0b2d9db9f25ebb93c122a5f0bfb` |
| `.github/workflows/ci.yml` | CI matrix across Ubuntu/Windows Node 22 and 24, macOS Node 24; typecheck/build/migration checks; Vitest suites; runtime smoke test; process tests; PostgreSQL security integration job. | `10db060e246d7e27566b408b6ddbb234e2d6b35a` |

## 3. Confirmed configuration observations

1. The repository's configured default `npm test` executes `vitest run`; the Vitest include pattern selects TypeScript files matching `test/**/*.test.ts`.
2. The TypeScript build excludes the `test` directory. Test compilation/validation therefore follows Vitest and any explicit test scripts rather than the main `tsconfig.json` compilation.
3. `test:postgres` explicitly lists 15 integration test paths. This list includes marketplace/order/commission/deposit/two-hour settlement themed test files. This is evidence of configured test targets, not proof that the tests pass or that those capabilities are production-ready.
4. CI contains explicit references to public marketplace catalogue SQL and Migration 038 helper grants. This is evidence that the current main CI still verifies some marketplace-era database behavior. It does not establish that the founder's newer SaaS pivot is implemented in code.
5. CI's PostgreSQL job applies migrations and performs database-level assertions. These checks must be distinguished from application-level end-to-end verification.
6. The CI workflow's branch filters are selective. A branch not matching a push filter may still be validated by a PR workflow depending on its base branch and event configuration. Do not infer that an unlisted branch has no tests.

## 4. Product-direction reconciliation warning

The inspected configuration is from `main` at the stated baseline. It retains marketplace-era test names and CI assertions. The founder's later Instagram-first Business Growth OS direction is documented elsewhere on the working branches, but this audit has not yet inspected every source file or every branch. Therefore:
- Do not present marketplace-era code/tests as the current launch product promise.
- Do not delete or disable marketplace-era code/tests during this audit.
- Preserve and catalogue these assets as historical/current repository evidence until their exact dependencies and replacement coverage are mapped.
- Any future test-suite or CI adjustment must be additive or otherwise non-destructive, and must include evidence that no existing coverage or historical information is lost.

## 5. Not yet assessed

The following remain explicitly unassessed:
- All 428 TypeScript files as a complete semantic set.
- All 239 files under `test` as a complete semantic set.
- Source entry points, route-to-service-to-database call chains, dependency graph, runtime reachability, and test-to-symbol traceability.
- Whether each test is currently runnable, skipped, flaky, stale, duplicated, or passing.
- Coverage percentages and meaningful branch coverage.
- Runtime behavior, deployment state, provider activation, and production readiness.
- Full contents of all 484 branches and all documents across those branches.

## 6. Next audit sequence

1. Inventory every source and test path without filtering out any item.
2. Group files by module and identify entry points, exports, imports, routes, services, adapters, schemas, migrations, and test suites.
3. Map each test to the exact implementation symbols and requirements it exercises; mark unmatched tests and untested implementation.
4. Inspect each branch's complete tree and all document paths; compare branch tips and preserve divergent versions.
5. Record safe repair candidates separately. Apply only reversible, evidence-backed corrections, retaining original history and adding regression evidence.
6. Update this register with exact commands, run IDs, commit SHAs, results, and remaining unknowns.

## 7. Evidence discipline

A file existing is not proof of a working feature. A test file existing is not proof that it ran. A passing unit test is not proof of integration or production behavior. A design document is not proof of implementation. Any future status claim must include a concrete path/symbol and an exact test or runtime evidence reference.
