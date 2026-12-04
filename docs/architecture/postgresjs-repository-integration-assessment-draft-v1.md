# Postgres.js Repository Integration Assessment

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Read-only repository inspection and design assessment. No source code, dependencies, lockfiles, runtime configuration, or CI workflows were changed.

- Document ID: `ARC-PGJS-REPO-ASSESS-001`
- Version: 1.1
- Status: `REPOSITORY INSPECTED — ADAPTER DESIGN REQUIRED`
- Repository branch: `implementation/eng-002-audit-identity-capabilities`
- Inspected branch HEAD: `e326f61ba41b86677bd5a64138958852df2ef53c`
- Candidate: `postgres@4.2.0`
- Exact upstream tag commit: `757b6c2be80c32674ed649225e282d86d4fca076`

## 1. Executive finding

The repository already has a suitable high-level cancellation boundary, but the current PostgreSQL query port drops the cancellation signal before it reaches the database driver.

- `HostPrincipalDirectory.resolvePrincipalId(issuer, subject, signal?)` accepts an optional `AbortSignal`.
- `PostgresHostPrincipalDirectory.resolvePrincipalId(..., signal?)` checks cancellation before starting the query and after the query resolves.
- The current `PostgresQueryable.query(text, values?)` interface has no signal parameter and no query-handle/cancel operation.
- Therefore, the current adapter cannot interrupt an in-flight database query. It only avoids starting an already-aborted operation and rejects a late result.
- `src/server.ts` currently constructs `new CoreEngine()` directly. It does not construct the PostgreSQL composition or install the host identity resolver.
- `configureApiHostIdentityResolver` exists in `src/api/app.ts`, but no call from the server composition root was found in the inspected source.

A Postgres.js integration is not a drop-in replacement for the existing query port: Postgres.js exposes a tagged-template client and a documented `sql.unsafe(query, args)` method rather than node-postgres's `pool.query(text, values)` method. A bridge cannot preserve the current `PostgresQueryable` method signature unchanged, because the request signal is not passed into `database.query`. The smallest candidate change is an optional third `signal?: AbortSignal` parameter on `PostgresQueryable.query`, forwarded by `PostgresHostPrincipalDirectory` and ignored by adapters that do not support cancellation. A Postgres.js implementation can then construct the parameterized query with `sql.unsafe(text, values)`, attach `.signal(signal)`, and await that same query. Alternatively, introduce a separate cancellation-aware identity-query port while leaving diagnostics queries unchanged. The choice requires explicit interface-impact review and tests; neither has been implemented.

## 2. Exact repository locations and inspected evidence

| Concern | File | Blob SHA | Finding |
| --- | --- | --- | --- |
| Host identity port | `src/api/host-identity.ts` | `2f961f4f72768d2896e6ab54dad533d95efac500` | `HostPrincipalDirectory` already accepts optional AbortSignal. |
| PostgreSQL query port and directory | `src/api/postgres-identity-authorization.ts` | `2a542681c232cc442aa595afd1f166b35bc7f1b2` | `PostgresQueryable.query(text, values)` has no cancellation input; directory checks before/after only. |
| Server composition factory | `src/api/postgres-server-composition.ts` | `87dff5e49f437ee7e0b126d19341399d15c0f805` | Accepts an injected pool, builds directory/resolver/authorizer/CoreEngine, and exposes pool close. |
| Default-off activation helper | `src/api/postgres-activation.ts` | `c5b47baaef35875d9559286c83f7373cdff26ea9` | Validates opt-in config and delegates pool creation to a supplied factory; does not import a driver. |
| API authentication and host resolver slots | `src/api/app.ts` | `ec67c5b57b36862963905b6e3e1eb10b77fb7411` | Exposes `configureApiAuthentication` and `configureApiHostIdentityResolver`; request disconnect signal is passed to the resolver. |
| Server composition root | `src/server.ts` | `cc6ab6ef0523b095acc215c749c06910106db3f7` | Constructs bare CoreEngine and configures Keycloak verifier; no PostgreSQL composition or host resolver installation. |
| Runtime package manifest | `package.json` | `8e1fef9110f6d6e2b5ffee70c33182dc658c7f3e` | Neither `pg` nor `postgres` is a declared runtime dependency. |
| Composition tests | `test/api/postgres-server-composition.test.ts` | `07d47ecd6950c5ad707cb4bfba4d11ec71b8e6e2` | Tests injected query pool, identity mapping, authorizer, and close behavior; not a production server wiring test. |

## 3. Current request-to-database path

The intended current path is:

```text
HTTP /api/identity
  -> Keycloak bearer verification
  -> route scope check (identity:read)
  -> request/response lifecycle AbortController
  -> hostIdentityResolver(authenticated issuer, subject, signal)
  -> createHostIdentityResolver
  -> HostPrincipalDirectory.resolvePrincipalId(issuer, subject, signal)
  -> PostgresHostPrincipalDirectory
  -> PostgresQueryable.query(text, values)
  -> database driver
```

The AbortSignal reaches the directory implementation but is not forwarded into the current query port. The API handler correctly avoids responding after disconnect and maps a non-cancellation resolver failure to 503. The directory correctly rethrows operational database errors rather than turning them into an unmapped-identity denial. However, the active SQL operation may continue after the HTTP caller disconnects.

## 4. Composition-root findings

`src/api/postgres-server-composition.ts` is a factory, not the active process composition root. It receives a pre-created pool and returns:

- a CoreEngine configured with the PostgreSQL diagnostics authorizer;
- a host identity resolver built over the PostgreSQL principal directory;
- a close function for the injected pool.

It does not itself call `configureApiHostIdentityResolver` or configure the Keycloak verifier.

`src/api/postgres-activation.ts` provides a default-off helper. It returns without invoking the pool factory unless `POSTGRES_IDENTITY_ENABLED === true`. When enabled, it requires a PostgreSQL URL with `sslmode=verify-full` and a runtime scope. This helper is not currently called from `src/server.ts`.

The current server entry point configures Keycloak authentication if issuer and audience are present, but still uses a bare `new CoreEngine()`. Therefore, do not describe the PostgreSQL identity directory or authorizer as active server wiring.

## 5. Candidate bridge shape — design only

A possible future bridge is an adapter that implements the existing `PostgresQueryable` interface over Postgres.js:

1. Receive the existing static SQL text and positional values.
2. Construct a Postgres.js query through the documented `sql.unsafe(text, values)` API; do not concatenate values into SQL text.
3. Attach the exact caller AbortSignal to that query through the documented query `.signal(signal)` API.
4. Await the original query promise and return a result shape compatible with `PostgresQueryResult<Row>`.
5. Preserve driver errors and cancellation outcomes; do not translate cancellation into an unmapped identity.
6. Ensure diagnostics authorization queries, which currently do not accept request AbortSignal, retain their existing contract unless separately redesigned and approved.

This bridge must be validated against the exact v4.2.0 types and runtime behavior. The fact that `sql.unsafe` accepts a query string plus a separate values array is not permission to interpolate caller values into the SQL string. The SQL text must remain adapter-owned/static, and every data value must remain a positional parameter.

A separate design question is whether one shared Postgres.js client/pool can serve both the host identity directory and diagnostics authorizer while preserving the pipeline isolation gate. The P1 `max_pipeline: 1` setting is a test candidate only; it is not an approved runtime setting. The dedicated matrix `TST-PGJS-PIPELINE-RACE-001` must be executed under separate authorization before making a claim about pipeline safety.

## 6. Required follow-up design and test work

Before any implementation proposal can be considered complete:

1. Confirm the exact Postgres.js v4.2.0 TypeScript declaration for `unsafe`, query `.signal()`, result shape, and Pool/client lifecycle.
2. Decide whether to add an optional AbortSignal argument to `PostgresQueryable.query` or introduce a separate cancellation-aware identity-query port. The current method signature cannot carry the signal and must not be described as already cancellation-capable. Prefer the smallest interface change that makes signal flow explicit without changing diagnostics authorization semantics.
3. Prove the signal flows from the HTTP request through HostPrincipalDirectory and the PostgreSQL query port to the exact Postgres.js query object, and that the returned Promise is the original query's settlement.
4. Run queue-abort and pipeline-race tests for the adapter bridge, including prompt removal of queued work and no execution after abort.
5. Verify the adapter's error mapping: caller abort remains cancellation; unknown mapping remains 403; operational database failure remains 503.
6. Verify pool shutdown ordering and ownership in the real server lifecycle. CoreEngine stop must complete before pool close; do not redefine the ENG-002 drain deadline.
7. Add a server-composition test proving the default-off path does not create a pool, and the enabled path wires the same injected pool to directory and authorizer and installs the host resolver only when explicitly enabled.
8. Keep the diagnostics HTTP route absent; this assessment does not authorize creating one.
9. Keep the Resolver numeric timeout unresolved until the Founder approves a latency budget.

## 7. Governance and boundaries

This assessment is read-only design work. It does not authorize:

- editing source code or tests;
- adding `postgres` or changing `pg` dependencies;
- changing package manifests or lockfiles;
- changing runtime Pool options or enabling PostgreSQL integration;
- executing the pipeline-race test matrix or changing CI;
- selecting a database driver;
- setting a Resolver timeout;
- merge, release, tag, publication, deployment, or runtime activation;
- requesting an audit from Haniyeh.

PR #17 remains untouched and unrelated. Protected-route activation remains separately gated by independent audit and explicit Founder approval.

## 8. Exact upstream Postgres.js references

- v4.2.0 tag commit: `757b6c2be80c32674ed649225e282d86d4fca076`
- `src/index.js`: `unsafe(string, args, options)` creates a Query object.
- `src/query.js`: Query exposes `.signal(signal)`.
- `README.md`: documents `sql.unsafe(query, args)` with values kept separately as positional parameters; also documents `max_pipeline` and the cancellation race warning.

Relevant immutable upstream files:
- https://github.com/porsager/postgres/blob/757b6c2be80c32674ed649225e282d86d4fca076/src/index.js
- https://github.com/porsager/postgres/blob/757b6c2be80c32674ed649225e282d86d4fca076/src/query.js
- https://github.com/porsager/postgres/blob/757b6c2be80c32674ed649225e282d86d4fca076/README.md
