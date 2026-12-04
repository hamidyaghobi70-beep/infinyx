# PostgreSQL Query Port — Cancellation Signal Design

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design only. No source, tests, dependencies, lockfiles, runtime configuration, or CI workflows were changed.

- Document ID: `ARC-PG-QUERY-SIGNAL-001`
- Version: 1.3
- Status: `INTERFACE DESIGN — IMPLEMENTATION NOT AUTHORIZED`
- Repository branch: `implementation/eng-002-audit-identity-capabilities`
- Inspected branch HEAD: `e326f61ba41b86677bd5a64138958852df2ef53`
- Related: `ARC-PGJS-REPO-ASSESS-001`, `ARC-PGJS-ADAPTER-001`, `TST-PGJS-PIPELINE-RACE-001`
- Candidate driver: `postgres@4.2.0` — not selected

## 1. Purpose and decision

The HostPrincipalDirectory and Resolver already carry an optional `AbortSignal`, but the database query port does not. This proposal selects a **candidate interface shape** for review: an optional third positional `AbortSignal` on `PostgresQueryable.query`.

The signal is needed only on the host identity lookup path. Diagnostics authorization retains its existing two-argument query call and current behavior.

This document does not approve implementation.

## 2. Verified repository surface

The following files were inspected on the branch named above:

| File | Blob SHA | Finding |
| --- | --- | --- |
| `src/api/postgres-identity-authorization.ts` | `2a542681c232cc442aa595afd1f166b35bc7f1b2` | Shared `PostgresQueryable.query(text, values?)`; identity directory checks abort before/after await but cannot cancel active SQL; diagnostics uses same port without a signal. |
| `src/api/postgres-server-composition.ts` | `87dff5e49f437ee7e0b126d19341399d15c0f805` | Injected pool extends `PostgresQueryable`; one pool is supplied to both adapters. |
| `test/api/postgres-identity-authorization.test.ts` | `41c06b92ef05fc4b59191c589f0a76c7ad0268a7` | Identity tests use two-argument query mocks; pre-abort and late-result checks exist. Diagnostics tests assert existing values. |
| `test/api/postgres-server-composition.test.ts` | `07d47ecd6950c5ad707cb4bfba4d11ec71b8e6e2` | Composition uses a two-argument mock query and exercises both identity and diagnostics paths. |
| `tsconfig.json` | `8a92cefbb4fc78d7c6508a6c3d13f594c9127e14` | Strict TypeScript; `exactOptionalPropertyTypes: true`; tests excluded from production tsconfig. |

The repository evidence identifies the shared port, its two consumers, the injected pool boundary, and current test doubles. This is not a complete repository-wide call-site inventory and no compiler run was performed for a proposed signature.

## 2.1 Query-port call-site inventory (inspected subset)

A targeted inspection of the production composition, adapter, activation, API, and relevant tests identified:

| Location | Use | Signal impact |
| --- | --- | --- |
| `src/api/postgres-identity-authorization.ts` — `PostgresHostPrincipalDirectory` | One identity lookup call | The only current production call that should receive the request signal. |
| `src/api/postgres-identity-authorization.ts` — `PostgresDiagnosticsAuthorizer` | One diagnostics grant call | Remains two-argument; no request signal added. |
| `src/api/postgres-server-composition.ts` | `PostgresApplicationPool extends PostgresQueryable` | Injected pool must support the new optional argument for the identity path. |
| `src/api/postgres-activation.ts` | Pool factory returns `PostgresApplicationPool` | No direct query call; factory contract inherits the port. |
| `test/api/postgres-identity-authorization.test.ts` | Query mocks for both adapters | Existing mocks are typed through casts in several cases; these casts must not be treated as compatibility proof. |
| `test/api/postgres-server-composition.test.ts` | One injected pool mock used by both paths | Existing mock function declares fewer parameters; add a compile-time compatibility assertion without changing runtime behavior. |
| `test/api/postgres-activation.test.ts` | Pool factory test doubles | No direct query invocation found in the inspected test. |

This is a targeted inventory of the PostgreSQL identity/diagnostics path, not a proof that no other structural query-like interfaces or database calls exist elsewhere in the repository. A repository-wide search remains an acceptance gate. No compiler or test command was run during this documentation-only step.

## 2.2 TypeScript compatibility proof — design

The current production tsconfig has `strict: true` and `exactOptionalPropertyTypes: true`, but includes only `src/**/*.ts` and explicitly excludes `test`. The package's `typecheck` script runs only `tsc --noEmit -p tsconfig.json`. Vitest is the test runner; no test typecheck script is declared. Therefore, a green `npm run typecheck` alone would not prove compatibility of test doubles.

A future, separately authorized test-only change should add a dedicated type fixture and a dedicated tsconfig for it. The fixture should use no casts and should assert all of these shapes:

```ts
import type {
  PostgresQueryable,
  PostgresQueryResult
} from "../../src/api/postgres-identity-authorization.js";
import type {
  PostgresApplicationPool
} from "../../src/api/postgres-server-composition.js";

const legacyTwoArgumentQuery = async <
  Row extends Record<string, unknown>
>(
  _text: string,
  _values?: unknown[]
): Promise<PostgresQueryResult<Row>> => ({ rows: [] });

const legacyQueryable: PostgresQueryable = {
  query: legacyTwoArgumentQuery
};

const pool: PostgresApplicationPool = {
  query: legacyTwoArgumentQuery,
  end: async () => undefined
};

void legacyQueryable;
void pool;
```

This is a proposed compile-only fixture, not a verified passing test. It should be compiled under the repository's exact strict compiler options, with test files included in a dedicated config (or an equivalent explicit command). It must not be added to the production build output.

A second fixture should declare a three-argument implementation and verify that the third argument is typed as `AbortSignal | undefined`. Runtime forwarding belongs in Vitest and is a separate assertion; compile-time assignability does not prove that the identity adapter forwards the exact signal instance.

Acceptance evidence must include:
- the exact test typecheck command and its successful exit status;
- no `as unknown as` or other casts in the compatibility fixture;
- the two-argument pool mock still assigned structurally to `PostgresApplicationPool`;
- the three-argument signal-aware implementation typechecks;
- the production `npm run typecheck` remains green;
- diagnostics runtime tests still prove no signal argument is passed.

## 3. Candidate interface

Proposed signature:

```ts
export interface PostgresQueryable {
  query<Row extends Record<string, unknown>>(
    text: string,
    values?: unknown[],
    signal?: AbortSignal
  ): Promise<PostgresQueryResult<Row>>;
}
```

Identity directory call:

```ts
const result = await this.database.query<IdentityRow>(
  identityLookupSql,
  [issuer, subject],
  signal
);
```

The optional third parameter preserves the existing call shape for diagnostics and existing two-argument callers. TypeScript generally permits an implementation with fewer parameters to satisfy a method signature that accepts more parameters, but this exact generic interface change must be proven with a dedicated typecheck and all actual adapters before acceptance. The existing test file uses casts for some mocks, so those casts alone do not prove compatibility.

### Required semantics

- The signal is scoped to one query invocation, never a global pool cancellation switch.
- An already-aborted signal prevents SQL submission.
- A live signal is attached to the exact driver query created for this invocation.
- The adapter awaits settlement of that original query and its cancellation lifecycle before treating the operation as settled or making the connection reusable.
- A late result after caller cancellation cannot become a principal mapping.
- SQL remains static; issuer and subject remain separate positional values. No interpolation or caller-controlled SQL fragments.
- An adapter that accepts but ignores the third argument is not cancellation-capable and must not be described as providing active cancellation.

## 4. Consumer separation and compatibility

### Host identity lookup

`PostgresHostPrincipalDirectory` is the only current consumer that receives the request signal. It should pass that exact signal as argument three. Its existing checks before query submission and after query settlement remain defense-in-depth; they do not replace driver cancellation.

### Diagnostics authorization

`PostgresDiagnosticsAuthorizer` continues to call `query<GrantRow>(sql, values)` with two arguments. Do not thread request cancellation into this path as part of this change. Preserve its per-call grant lookup, short-lived grant behavior, and current deny-on-database-error behavior.

### Pool and test doubles

`PostgresApplicationPool` extends the query port, so the selected adapter must implement the optional signal behavior for identity queries. Existing two-argument mocks in the two inspected test files are expected to remain source-compatible, but this is not yet verified by a clean typecheck. Remove no casts and weaken no assertions merely to make the new signature pass.

### Alternative kept in reserve

A separate `CancellableIdentityQueryable` could isolate cancellation from the generic query port. Do not implement both approaches. Revisit this alternative only if the complete call-site inventory or typecheck reveals meaningful compatibility churn or an unsafe ambiguity.

## 5. Postgres.js bridge shape

For the unselected `postgres@4.2.0` candidate, the proposed adapter flow is:

1. Receive static SQL, positional values, and optional signal.
2. Construct the query through documented `sql.unsafe(text, values)`; never concatenate values into SQL.
3. Attach the exact signal to that query through documented `.signal(signal)`.
4. Await the original query promise.
5. Map returned rows into `PostgresQueryResult<Row>` without changing row values.
6. Propagate cancellation and operational errors distinctly; never turn a database failure into an empty identity result.

The bridge must not claim driver-level cancellation until the exact package types and runtime behavior have been verified in the repository adapter.

## 6. Required verification

| ID | Test | Required assertion |
| --- | --- | --- |
| PORT-001 | Legacy two-argument callers | Diagnostics and current two-argument mocks compile and retain behavior without casts being used as proof. |
| PORT-002 | Signal forwarding | The exact AbortSignal instance reaches the adapter for the identity query. |
| PORT-003 | Pre-abort | No SQL submission; cancellation propagates. |
| PORT-004 | Active abort | Driver cancellation applies to this query; original promise settles before connection reuse. |
| PORT-005 | Late result | Aborted operation cannot return a principal mapping. |
| PORT-006 | Queue abort | Waiting identity query is promptly withdrawn and never executes after cancellation. |
| PORT-007 | Pipeline race | Cancellation cannot affect or misattribute an unrelated query; execute the dedicated pipeline matrix under separate authorization. |
| PORT-008 | Independent concurrency | One caller's cancellation does not affect another connection/query. |
| PORT-009 | Operational error | Non-cancellation database failure propagates and remains HTTP 503. |
| PORT-010 | Unknown identity | Zero/ambiguous mapping remains 403, not an operational failure. |
| PORT-011 | Diagnostics isolation | Diagnostics invokes the port without a signal; grant tests and authorization semantics remain unchanged. |
| PORT-012 | Adapter honesty | Non-cancellation-capable adapters are explicitly identified; accepting an optional argument is not proof of cancellation. |
| PORT-013 | Composition disconnect | A real request disconnect reaches the identity query through the actual composition and adapter. |

## 7. Error and cancellation mapping

- Caller abort: propagate cancellation; do not convert it to unmapped identity or Resolver outage.
- Explicitly unmapped identity: 403.
- Operational database failure, missing configuration, or Resolver outage: 503 under the Founder-approved Option B policy.
- Invalid/missing authentication: 401.
- Missing route scope: 403.
- Late result after abort: reject/ignore; never expose or cache it as an identity mapping.
- No retry is introduced.
- No numeric Resolver timeout is introduced; latency budget remains unresolved.
- Driver cancellation timeout, if any, is distinct from the service Resolver timeout and requires separate review.

## 8. Composition and activation boundary

The inspected composition factory receives an injected pool, but the repository assessment records that the process entry point does not install this PostgreSQL composition or host resolver. Changing this query port alone does not activate database identity resolution.

Future server wiring requires separate evidence for default-off startup, explicit opt-in, single host-owned pool, resolver installation, shutdown ordering (CoreEngine before pool close), and end-to-end request cancellation. No activation is authorized here.

## 9. Acceptance gates

Before implementation:
- complete the repository-wide inventory beyond the targeted identity/diagnostics path recorded above;
- add and run the dedicated compile-only fixture described in Section 2.2; the production typecheck alone excludes tests and is insufficient;
- review whether the shared port remains the narrowest safe abstraction;
- verify exact Postgres.js v4.2.0 public types and behavior;
- obtain separate authorization for pipeline matrix execution and any source/test/CI work;
- preserve 401/403/503 mappings and diagnostics behavior;
- keep the Resolver timeout unset until an approved latency budget exists.

## 10. Governance

Design only. This document does not authorize source or test changes, package installation, dependency selection, lockfile changes, CI changes, runtime configuration, server activation, merge, release, tag, publication, deployment, or protected-route activation.

PR #17 remains untouched and unrelated. No request is to be sent to Haniyeh. Independent audit and explicit Founder approval remain required before protected-route activation.
