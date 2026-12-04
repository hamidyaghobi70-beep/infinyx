# PostgreSQL Query Port — Cancellation Signal Design

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Design only. No source, tests, dependencies, lockfiles, runtime configuration, or CI workflows were changed.

- Document ID: `ARC-PG-QUERY-SIGNAL-001`
- Version: 1.0
- Status: `INTERFACE DESIGN — IMPLEMENTATION NOT AUTHORIZED`
- Repository branch: `implementation/eng-002-audit-identity-capabilities`
- Related: `ARC-PGJS-REPO-ASSESS-001`, `ARC-PGJS-ADAPTER-001`, `TST-PGJS-PIPELINE-RACE-001`
- Candidate driver: `postgres@4.2.0` — not selected

## 1. Decision to be made

The current `HostPrincipalDirectory` and its Resolver already carry an optional `AbortSignal`, but `PostgresQueryable.query(text, values?)` does not. This document proposes the smallest interface extension that allows the identity lookup to pass the caller's signal to a cancellation-capable driver without changing diagnostics authorization call sites.

This is a proposal, not an approved interface change.

## 2. Current interface

Current conceptual signature:

```ts
export interface PostgresQueryable {
  query<Row extends Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<PostgresQueryResult<Row>>;
}
```

The identity directory currently invokes:

```ts
database.query<IdentityRow>(sqlText, [issuer, subject])
```

The request signal is checked before and after the database promise, but is not attached to the query. Therefore, a running database query may continue after caller disconnect.

The diagnostics authorizer invokes the same interface without a request signal. It has a separate authorization/error policy and is not in scope for behavior changes in this proposal.

## 3. Candidate minimal extension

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

Proposed identity lookup call:

```ts
const result = await this.database.query<IdentityRow>(
  identityLookupSql,
  [issuer, subject],
  signal
);
```

Requirements:

- The third argument is optional; existing two-argument call sites remain unchanged.
- The signal is an operation-scoped cancellation input, not a global pool cancellation switch.
- The adapter must attach the exact signal to the exact query object for this call.
- The returned promise must represent settlement of that same query and its cancellation lifecycle.
- The adapter must not resolve successfully with a late result after the signal has aborted.
- SQL text remains static/adapter-owned; values remain a separate positional parameter array.
- No caller-controlled SQL fragments or interpolated values are introduced.

## 4. Compatibility analysis

### 4.1 Existing query implementations

Implementations that accept only the existing two parameters can generally continue to be called with two parameters. TypeScript structural compatibility of implementations with fewer parameters must nevertheless be confirmed by the repository's exact compiler settings and a typecheck test before implementation is accepted.

A two-argument implementation that ignores the new third parameter is not cancellation-capable. It may preserve the old pre-abort and late-result checks, but it must not be reported as providing active database cancellation.

### 4.2 Diagnostics authorizer

`PostgresDiagnosticsAuthorizer` continues to call:

```ts
database.query<GrantRow>(diagnosticsSql, values)
```

No request AbortSignal is added to diagnostics authorization in this proposal. Its current behavior, per-call grant lookup, short-lived grant semantics, and denial-on-database-error behavior must remain unchanged.

### 4.3 Alternative: separate identity query port

If the shared `PostgresQueryable` contract becomes confusing or causes broad interface churn, an alternative is a narrow `CancellableIdentityQueryable` used only by `PostgresHostPrincipalDirectory`, while the diagnostics authorizer retains the existing `PostgresQueryable`.

Do not implement both patterns. Choose one after checking all repository implementations and test doubles. The minimal third-parameter extension is the initial candidate because it avoids a second abstraction, but the decision remains open until typecheck and call-site inventory.

## 5. Postgres.js bridge behavior

For the pinned candidate only, the proposed bridge flow is:

1. Receive static SQL text, positional values, and optional AbortSignal.
2. Build the query using the documented `sql.unsafe(text, values)` API. Do not concatenate values into SQL.
3. If a signal is supplied, attach it to the resulting query using the documented `.signal(signal)` method.
4. Await the original query object/promise.
5. Convert its rows to the repository's `PostgresQueryResult<Row>` shape without changing row values.
6. Propagate driver errors and cancellation outcomes. Do not turn operational failures into an empty row set or an unmapped identity.

The exact v4.2.0 declarations and runtime semantics must be checked before code is written. Do not assume a generic node-postgres Pool adapter can implement this behavior merely by accepting a third parameter.

## 6. Required test cases

| ID | Test | Required assertion |
| --- | --- | --- |
| PORT-001 | Existing two-argument call | Existing diagnostics and identity test doubles compile and run unchanged where no signal is required. |
| PORT-002 | Three-argument signal call | Exact signal object is forwarded to the adapter's query operation. |
| PORT-003 | Pre-aborted signal | No SQL is submitted; operation rejects with cancellation. |
| PORT-004 | Active query abort | Driver cancellation is requested for this query; original promise settles before connection reuse. |
| PORT-005 | Late result | Aborted operation cannot return a principal mapping even if a late result is observed by the adapter. |
| PORT-006 | Queue abort | A queued identity query is withdrawn promptly and never executes after Pool capacity becomes available. |
| PORT-007 | Pipeline race | Aborting one query does not cancel or misattribute an unrelated query; execute the dedicated pipeline race matrix. |
| PORT-008 | Independent concurrency | Aborting one caller's query does not affect a second caller on a different connection. |
| PORT-009 | Operational error | Non-cancellation database failure propagates and remains mapped to HTTP 503. |
| PORT-010 | Unknown identity | Zero or ambiguous mapping rows remain an identity denial (403 at API boundary), not an operational error. |
| PORT-011 | Diagnostics regression | Diagnostics authorizer still calls the query port without a signal and all existing grant tests retain their behavior. |
| PORT-012 | Driver-neutral compatibility | Any non-cancel-capable adapter is explicitly identified as such; it must not silently claim active cancellation. |

## 7. Error and cancellation semantics

- Caller abort: propagate cancellation; never translate it into an unmapped identity or a 503 outage.
- Explicitly unmapped or invalid principal mapping: preserve 403 behavior.
- Operational database failure: propagate to the API boundary and preserve 503 behavior.
- Missing authentication: 401.
- Missing route scope: 403.
- Late query result after caller abort: reject/ignore; never expose or cache it as an identity mapping.
- No retry is introduced.
- No numeric Resolver timeout is introduced. The latency budget remains unresolved.
- Driver cancellation timeout, if configured in a future implementation, is distinct from the service Resolver timeout and requires separate review.

## 8. Composition and lifecycle

The real process entry point currently creates a bare `CoreEngine`; the PostgreSQL composition factory and default-off activation helper are not wired into `src/server.ts`. This interface change alone does not activate the database identity resolver.

Any future server wiring must separately prove:

1. default-off startup does not create a database pool;
2. explicit opt-in creates exactly one host-owned pool;
3. the same pool is injected into the intended identity and diagnostics adapters;
4. `configureApiHostIdentityResolver` is installed only for the explicitly enabled composition;
5. shutdown stops CoreEngine before closing the pool;
6. request cancellation flows end-to-end to the identity query.

No activation or server wiring is authorized by this design.

## 9. Acceptance gates

Before implementation:

- inspect every `PostgresQueryable` implementation and call site on the target branch;
- prove TypeScript compatibility for two-argument implementations and generic query methods;
- decide shared-interface extension versus separate identity port;
- verify exact Postgres.js v4.2.0 types and public API;
- execute the pipeline cancellation matrix under separate authorization;
- define driver ownership, Pool shutdown, and default-off activation tests;
- preserve all existing 401/403/503 mappings;
- keep the Resolver numeric timeout unresolved until Founder supplies an approved latency budget.

## 10. Governance

This is design-only. It does not authorize implementation, test changes, CI changes, package installation, dependency selection, runtime configuration, server activation, merge, release, tag, publication, deployment, or protected-route activation.

PR #17 remains untouched and unrelated. No request is to be sent to Haniyeh. Independent audit and explicit Founder approval remain required before protected-route activation.
