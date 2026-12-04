# PostgreSQL Query Port — Cancellation Signal Design

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Limited interface/call-site implementation recorded below. Driver adapter, runtime wiring, and active/queued database cancellation remain unimplemented and unverified.

- Document ID: `ARC-PG-QUERY-SIGNAL-001`
- Version: 1.4
- Status: `INTERFACE DESIGN — LIMITED SIGNAL-FORWARDING SLICE IMPLEMENTED; DRIVER CANCELLATION NOT VERIFIED`
- Repository branch: `implementation/eng-002-audit-identity-capabilities`
- Verified implementation HEAD: `96bbc640413b433b5d2da21834ae22b9514f526d`
- CI Run: `47306721105` — all five required jobs passed
- Related: `ARC-PGJS-REPO-ASSESS-001`, `ARC-PGJS-ADAPTER-001`, `TST-PGJS-PIPELINE-RACE-001`
- Candidate driver: `postgres@4.2.0` — not selected

## 1. Purpose and decision

The HostPrincipalDirectory and Resolver already carry an optional `AbortSignal`. This document proposed an optional third positional `AbortSignal` on `PostgresQueryable.query`. That narrow interface/call-site slice has now been implemented on the exact commits listed in Section 2.3. The concrete database driver adapter and runtime wiring remain absent.

The signal is needed only on the host identity lookup path. Diagnostics authorization retains its existing two-argument query call and current behavior.

The implementation record below is limited to the approved interface and forwarding slice. It does not select a driver or authorize adapter implementation, runtime wiring, or activation.

## 2. Verified repository surface

The following files were inspected as the pre-change baseline on the branch named above:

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

This is a targeted inventory of the PostgreSQL identity/diagnostics path, not a proof that no other structural query-like interfaces or database calls exist elsewhere in the repository. A repository-wide search remains an acceptance gate.

## 2.2 TypeScript compatibility proof — design

The current production tsconfig has `strict: true` and `exactOptionalPropertyTypes: true`, but includes only `src/**/*.ts` and explicitly excludes `test`. The package's `typecheck` script runs only `tsc --noEmit -p tsconfig.json`. Vitest is the test runner; no test typecheck script is declared. Therefore, a green `npm run typecheck` alone would not prove compatibility of test doubles.

A dedicated test-only type fixture and tsconfig have since been added and executed. The fixture uses no casts for its compatibility assertions and covers these shapes:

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

The checked-in fixture is `test/types/postgres-queryable-compatibility.ts`, compiled with `tsconfig.type-tests.json` using the `typecheck:tests` package script. It remains excluded from production build output. The exact CI evidence is recorded in Section 2.3.

The fixture also declares a three-argument signal-aware implementation and verifies the optional third parameter's type. A separate Vitest assertion verifies exact runtime forwarding; compile-time assignability alone does not prove forwarding.

Acceptance evidence must include:
- the exact `npm run typecheck:tests` command and successful exit status;
- no `as unknown as` or other casts in the compatibility fixture;
- the two-argument pool mock still assigned structurally to `PostgresApplicationPool`;
- the three-argument signal-aware implementation typechecks;
- the production `npm run typecheck` remains green;
- diagnostics runtime tests still prove no signal argument is passed.

## 2.3 Implemented interface/call-site slice and CI evidence

The following limited implementation is present on the branch:

| Commit | File | Change |
| --- | --- | --- |
| `03264ccd9863aa8392cce8e83d1a126e225e4560` | `src/api/postgres-identity-authorization.ts` | `PostgresQueryable.query` accepts optional third `signal?: AbortSignal`; `PostgresHostPrincipalDirectory` forwards the exact caller signal as argument three. |
| `96bbc640413b433b5d2da21834ae22b9514f526d` | `test/api/postgres-identity-authorization.test.ts` | Adds a test asserting that the exact `AbortSignal` instance reaches the query port. |
| `c525cea29d7f89ca8161c6c174fe7a70bcead60d`, `a2887df708c69869e9153a52d673b7aec9057fd9`, `b477bdc5dd2213ed6d3f5be031bdbe995bd79e57`, `f0780a8b037ca4ae6205bc9d5dcfdda2207e8f7d`, `297703ef6593122d3f3679dfe3ad585fb7022ff8` | `test/types/postgres-queryable-compatibility.ts`, `tsconfig.type-tests.json`, `package.json`, `.github/workflows/ci.yml` | Adds a strict compile-only compatibility fixture, dedicated tsconfig/script, CI step, and explicit type annotation for the signal-aware queryable. |

**CI evidence:** Run `47306721105`, head SHA `96bbc640413b433b5d2da21834ae22b9514f526d`, conclusion `success`. All five required jobs passed: Ubuntu, Windows, macOS, PostgreSQL Identity Integration, and Dependency Security Audit. The compatibility fixture passed on all three OS verification jobs. The identity adapter integration test against live PostgreSQL passed in the PostgreSQL job.

**What this proves:** the optional interface extension compiles across the CI OS matrix; two-argument compatibility fixture and three-argument signal-aware fixture typecheck; the identity directory forwards the exact caller signal to its query-port mock; the existing PostgreSQL integration job passed.

**What this does not prove:** no concrete production Postgres.js adapter exists in this slice; no runtime pool wiring or driver selection was added; the signal is not yet proven to cancel active SQL or promptly withdraw queued SQL through the production adapter; no pipeline-isolation claim is made. The exact-signal test uses a test double. Resolver timeout remains unset pending an approved latency budget.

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

The optional third parameter preserves the existing call shape for diagnostics and existing two-argument callers. The dedicated strict test typecheck now proves the declared two-argument compatibility fixture and three-argument signal-aware fixture. It does not prove compatibility of every uninspected adapter or runtime driver behavior.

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

`PostgresApplicationPool` extends the query port, so the selected adapter must implement the optional signal behavior for identity queries. Existing two-argument implementations remain source-compatible in the dedicated compile-only fixture. This does not substitute for a complete repository-wide call-site inventory. Remove no casts and weaken no assertions merely to make the new signature pass.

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

Before any driver adapter implementation:
- complete the repository-wide inventory beyond the targeted identity/diagnostics path recorded above;
- retain the dedicated compile-only fixture and CI check; the production typecheck alone excludes tests and is insufficient;
- review whether the shared port remains the narrowest safe abstraction;
- verify exact Postgres.js v4.2.0 public types and behavior;
- obtain separate authorization for pipeline matrix execution and any source/test/CI work;
- preserve 401/403/503 mappings and diagnostics behavior;
- keep the Resolver timeout unset until an approved latency budget exists.

## 10. Governance

This record documents only the previously authorized interface/call-site implementation slice and its CI verification. It does not authorize additional source/test changes, package installation, driver selection, lockfile changes, runtime configuration, server activation, merge, release, tag, publication, deployment, or protected-route activation.

PR #17 remains untouched and unrelated. No request is to be sent to Haniyeh. Independent audit and explicit Founder approval remain required before protected-route activation.
