# PostgreSQL Query Cancellation Design — Draft

> **ARCHITECTURE DRAFT — NOT APPROVED**
>
> Research/design only. This document does not authorize implementation, production configuration, adapter wiring, protected-route activation, merge, release, or deployment.

- Document ID: `ARC-PG-CANCEL-001`
- Version: 1.25
- Status: `DRAFT — TECHNICAL VALIDATION REQUIRED`
- Related: `ARC-ACCESS-001`; PostgreSQL Identity and Authorization Storage Contract v1
- Driver under evaluation: `pg@8.16.3` (currently installed ephemerally in CI only)

## 1. Problem statement

The current adapter accepts an `AbortSignal` and checks it before starting a database query and after the query resolves. This prevents starting work after an already-observed cancellation and prevents a late result from being returned. It does **not** interrupt a query already executing in PostgreSQL.

The required behavior is to propagate caller cancellation through the adapter and, where supported, request cancellation of the exact in-flight database operation. The adapter must still wait for the driver's query lifecycle to settle before releasing or reusing its connection.

This is separate from Resolver timeout enforcement. No production timeout value is specified or implied here.

## 2. Research findings

### 2.1 PostgreSQL server capability

PostgreSQL 16 documents `pg_cancel_backend(pid)`, which sends a cancellation signal to the current query of a backend identified by process ID. Its use is permission-gated: by default it is restricted, with documented allowances for the target role's members or roles granted `pg_signal_backend`; a non-superuser cannot cancel a superuser backend.

This establishes a server-side cancellation capability, not a complete application design. A PID-only cancellation design would need careful handling of permissions, target-session identity, and races. It is **not selected** by this draft.

### 2.2 node-postgres driver status — exact 8.16.3 source inspected

The CI currently installs `pg@8.16.3` ephemerally. The exact published package metadata identifies the package and its dependency set.

The exact published `lib/client.js` contains an instance method with the effective signature `Client#cancel(client, query)`. Its implementation:
- checks whether the supplied query object is the target client's active query;
- opens a separate connection using the cancel-client instance's connection settings;
- sends a PostgreSQL CancelRequest using the target client's `processID` and `secretKey`;
- removes the query from the target client's queue if it has not started yet.

The target `Client` receives `processID` and `secretKey` from PostgreSQL BackendKeyData. The exact published `lib/connection.js` serializes and writes the CancelRequest message.

**Important API qualification:** this method is present in the shipped JavaScript source, but it is not described in the current node-postgres public Client API documentation located during this review. It is a low-level method with a non-obvious two-object/query signature, not an AbortSignal-aware `PoolClient.query()` API. The promise form of `client.query()` returns a Promise rather than exposing the internal Query object needed by `cancel(client, query)`; the callback/query-object path therefore needs separate investigation. Do not treat this method as a stable supported public API without maintainer documentation or a pinned-version integration contract.

The implementation has no Promise/callback result indicating that the server canceled the target query. PostgreSQL's protocol intentionally provides no direct response to a CancelRequest. The original query must still be awaited, and a cancellation request may have no effect if it arrives after the query has completed.

The exact tagged source also exposes important lifecycle concerns:
- `Client#cancel(client, query)` is invoked on a separate Client instance (`this` supplies the cancellation connection), while `client` is the target connection. The source method opens the separate connection and sends the CancelRequest on its `connect` event.
- The method itself does not install an explicit `error` listener on the cancellation connection, does not return a completion promise/callback, and does not explicitly close the cancellation connection after dispatch. The normal client connection setup attaches the Client's error and end handlers; the cancellation method does not call that setup path. The PostgreSQL server is expected to close the CancelRequest connection, but client-side errors and lifecycle are not managed by this method.
- In the pinned source, the method sends the CancelRequest immediately on the raw TCP `connect` event. The normal client connection path explicitly sends an SSLRequest on `connect`, waits for `sslconnect`, and only then sends its startup message. The cancellation method does none of those steps: it neither requests SSL nor waits for TLS establishment. Therefore this method does not correctly implement the normal TLS path and must not be used for TLS-enabled production connections.
- The active-query path compares the target client's active Query object by identity. The queued-query path removes the object from the queue. The method does not provide an explicit result to distinguish successful server cancellation from a race or a dispatch failure.
- The documented `Submittable`/Query-object form of `client.query(query)` can retain a Query object, but that does not make the undocumented cancellation method a supported public contract.

**Still unverified:** behavior with real pooled clients, error/close handling, TLS, race behavior, cancellation connection cleanup, and safe pool reuse. No project integration test proves these properties.

Do not infer that a newer release's behavior or an undocumented low-level method is a supported AbortSignal contract.

### 2.3 Type declarations, query timeout semantics, and upstream tests

The current DefinitelyTyped `types/pg/index.d.ts` declaration inspected during this review exposes `ClientBase`, `Client`, `PoolClient`, and the `Submittable` query-object overload, but contains no `cancel` member. This is a type-surface cross-check, not proof of the exact `@types/pg` version used by this repository; the project must pin and inspect its own declaration dependency before relying on any internal member.

The exact upstream source tree at the Git commit associated with the published `pg@8.16.3` package contains no cancellation test under the pure-JavaScript `packages/pg/test` tree. The only test path matching cancellation is `packages/pg-native/test/cancel.js`. That test exercises the separate `pg-native` implementation, whose `Client#cancel(callback)` is a different API backed by the native libpq binding. It is not evidence that the pure-JavaScript `pg@8.16.3` `Client#cancel(client, query)` path is supported or verified.

The pure-JavaScript driver's `query_timeout` handling is also not server-side cancellation: the inspected implementation reports a client-side "Query read timeout", calls the query error handler, and removes a queued query if present. It does not send a PostgreSQL CancelRequest for an already active query. The server-side `statement_timeout` setting can bound statement execution when configured by the database/session, but it is a separate server policy and is not an AbortSignal-linked cancellation mechanism. Neither setting may be substituted for a production Resolver timeout budget without explicit policy approval.

The separate `pg-native@3.5.2` source has a `Client#cancel(callback)` method that calls `this.pq.cancel()` and reports the native call's immediate result through a callback. Its package declares `libpq` as a dependency. In the corresponding `node-libpq` native binding source, this delegates to `PQgetCancel`, `PQcancel`, and `PQfreeCancel`; the binding returns true when libpq reports the cancel request was sent, not when PostgreSQL confirms the target statement stopped. The upstream cancellation test covers an active `pg_sleep` query, cancellation with no active query, and cancellation before connection. This is stronger package-specific evidence than exists for the pure-JS method, but it remains only a native binding test: it does not prove this repository's deployment can build/load the native dependency, preserve the current Pool abstraction, satisfy TLS policy, or handle request-disconnect races.

The native binding's installation documentation requires system `libpq`, `pg_config` on PATH, and native build tooling (`node-gyp`, compiler toolchain); its build is therefore materially different from the current ephemeral pure-JS `pg@8.16.3` CI install. **Correction from the previous draft:** current official node-postgres documentation explicitly demonstrates `pg.native` exporting both `Client` and `Pool`, so generic `pg.native.Pool` construction is an officially documented integration surface. The same documentation warns that native and pure-JavaScript implementations can still differ subtly and recommends choosing one consistently across development and production. This resolves the earlier blanket uncertainty about whether a native Pool exists, but it does **not** establish that cancellation works correctly through a checked-out pooled client, that the pool remains safe after cancellation, or that this repository's deployment can build and load the native module. The exact `pg-native@3.5.2` cancellation test is Client-level; no Pool-specific cancellation test was found in the inspected upstream test tree. Treat native Pool availability as documented, but pooled cancellation semantics and this project's runtime compatibility as unverified.



### 2.4 Native Pool API and deployment qualification

The current official node-postgres Native Bindings guide documents this usage shape:

- install both `pg` and `pg-native`;
- access `pg.native`;
- obtain both `native.Client` and `native.Pool` from that namespace.

This is direct evidence that a native Pool constructor is part of the documented integration, correcting the earlier concern that `pg.native.Pool` might not be supported at all. The Pool API is therefore a credible candidate for a controlled prototype; it is not merely an assumed constructor.

The same official guide warns that native bindings may have subtle behavioral differences from the pure-JavaScript driver and recommends using one implementation consistently in development and production. It also documents platform-level prerequisites: PostgreSQL client libraries/tools and `pg_config`; examples include `libpq-dev` plus compiler/build tooling on Debian-based systems and PostgreSQL client binaries/DLLs on Windows.

The documentation does not specify that a cancellation call on a client acquired from `native.Pool` is fully supported, nor does it promise AbortSignal integration, cancellation acknowledgement, exact-once release, or safe reuse after a cancellation race. The upstream `pg-native@3.5.2` cancellation test remains Client-focused. Consequently:
- documented native Pool construction: **SUPPORTED BY UPSTREAM DOCUMENTATION**;
- `Client#cancel(callback)` on a checked-out native Pool client: **NOT ESTABLISHED BY THE DOCUMENTATION**;
- cancellation lifecycle and pool reuse under races: **REQUIRES PROJECT-SPECIFIC LIVE TESTS**;
- exact production build, OS matrix, libpq version, certificate policy, and TLS configuration: **NOT VERIFIED FOR THIS REPOSITORY**.

Because `pg-native` delegates PostgreSQL protocol work to libpq, it is a more plausible TLS-capable candidate than the pure-JavaScript `Client#cancel` method that bypasses the normal SSL negotiation path. That is a reason to test it, not evidence that the exact pinned package, libpq build, connection options, and production certificates already satisfy this project's TLS policy. No plaintext fallback is acceptable.


### 2.5 Exact repository dependency and adapter compatibility check

The implementation branch's `package.json` and lockfile do not declare `pg`, `pg-native`, or `pg-pool` as application dependencies. The PostgreSQL CI workflow installs `pg@8.16.3` into a temporary runner directory and symlinks it only for the live adapter integration test. Therefore the exact driver used by a production runtime is currently **NOT DECLARED / NOT SELECTED**. The test driver installation is not evidence that the application has a reproducible runtime driver dependency.

The inspected `pg@8.16.3` package source builds `pg.native` as a `PG` namespace with a Pool class bound to the native Client constructor. The native Client wrapper has a Promise-returning `connect()` when no callback is supplied and a Promise-returning `query()` for ordinary string/config queries when no callback is supplied. Its lower-level cancellation method is `client.cancel(query)`, where `query` must be the exact active NativeQuery object; this differs from the pure-JavaScript driver's two-argument `cancel(client, query)` method.

The native wrapper's `query(config, ...)` implementation returns the supplied object itself when it is a Submittable/Query object, rather than a Promise. The native Client's cancellation method compares that exact object with its active query and invokes libpq cancellation. This suggests a possible adapter shape in which a checked-out native Pool client is given an explicit Query object and the adapter separately observes its callback settlement while passing the same object to `cancel`. It does **not** make the current `PostgresQueryable` interface directly compatible: that interface promises a Promise result from `query(text, values)`, while the cancellation-capable Submittable path returns a Query object and requires explicit callback/lifecycle coordination.

The exact Pool source calls `client.connect(callback)` and later installs a `release` function on the checked-out client. The native Client supports callback-style `connect`, and the documented native Pool constructor binds that Client. This establishes source-level construction compatibility, not end-to-end cancellation correctness. The following still require a pinned, executable prototype and PostgreSQL 16 integration tests: callback ordering, cancellation of the exact Query object, original-query settlement, SQLSTATE 57014 handling, release exactly once, client destruction on connection failure, and subsequent Pool borrower health.

**Repository consequence:** before any implementation, the owner must explicitly select and declare the runtime driver and its exact versions. Adding a dependency or changing the adapter contract is a separate architecture/dependency decision; this research draft does not authorize either change.


### 2.6 Native cancellation error visibility and Query object lifecycle — exact source finding

A further exact-source check narrows the native candidate materially. The `pg-native` package's own `Client#cancel(callback)` invokes `this.pq.cancel()` and reports the immediate libpq dispatch result to its callback. However, the `pg@8.16.3` wrapper's `pg/lib/native/client.js` implements its public-facing `Client#cancel(query)` by calling `this.native.cancel(function () {})`: it supplies a no-op callback, returns no result, and therefore discards the native cancellation-dispatch error. A caller using `pg.native.Pool`'s checked-out Client cannot observe that error through this wrapper method. The native package's standalone callback behavior must not be attributed to the wrapper API.

The exact `pg/lib/native/query.js` source adds another lifecycle detail. `NativeQuery` is an EventEmitter and is also thenable (`then`/`catch` lazily create a Promise observing its `end` and `error` events). Its `submit()` method marks it `running`, and on completion emits `_done` asynchronously before delivering the result/error through its callback or events. The native Client's `cancel(query)` checks object identity against `_activeQuery`; if the exact object is queued, it removes that object from the queue. Thus any proposed adapter must preserve the exact `NativeQuery` instance from submission through cancellation and completion. Reconstructing an equivalent query object, retaining only SQL text, or invoking cancellation with a different object will not target the active operation.

The wrapper's `query(config, ...)` recognizes a Submittable object by its `submit` method and returns that same object. Ordinary string/config queries without a callback are wrapped in a Promise and do not expose the internal NativeQuery object. The cancellation-capable route therefore requires explicit Query-object construction/retention and a separately verified settlement observer. Although the NativeQuery is thenable, its event/callback completion, `_done` pool-queue progression, and cancellation callback are distinct signals; do not treat any one of them as proof that the Pool client is safe to release until exact integration tests establish ordering.

**Updated native-candidate assessment:** native Pool construction is documented; checked-out-client cancellation exists in exact source; but the `pg` wrapper suppresses cancellation dispatch errors, and exact pooled lifecycle/reuse remains unverified. A future adapter would need either an independently observable libpq cancellation path or a reviewed wrapper/API that preserves dispatch errors. This is a material limitation, not a cosmetic implementation detail.


### 2.7 Direct pg-native with pg-pool — constructor support is not connection-config compatibility

A further compatibility check distinguishes two claims that should not be collapsed:

- Upstream `pg-pool` documentation explicitly shows both `new Pool({ Client: require('pg').native.Client })` and `new Pool({ Client: require('pg-native') })`. This is evidence that the Pool package intends to support a custom native Client constructor.
- The standalone `pg-native` API documents `client.connect(params, callback)`, where `params` is a libpq connection string (or omitted to use environment variables). In contrast, `pg-pool`'s generic checkout flow constructs the Client with the Pool config object and calls `client.connect(callback)`; it does not, by that generic call shape alone, translate a JavaScript `{ host, user, password, database, ssl }` object into a libpq connection string.

An archived upstream issue documents this exact integration hazard: a caller supplied ordinary object-style connection settings with `Client: require('pg-native')`, but the native client expected a libpq-format connection string at `connect` time and consequently fell back to environment-based connection settings. This issue is historical evidence of a real interface mismatch, not proof that every current `pg-pool`/ `pg-native` combination fails. It means the README's custom-constructor example must not be interpreted as proof that the repository's existing object-based database configuration will be honored unchanged.

**Required compatibility gate:** any future native-Pool prototype must prove, using the exact pinned `pg-pool` and `pg-native` versions, that the intended connection parameters (including TLS and certificate verification) reach libpq correctly. A reviewed adapter/configuration bridge may be required. Do not silently rely on environment variables, and do not infer TLS behavior from the presence of an `ssl` property on a JavaScript config object.

### 2.8 Revised native candidate status

The native route now has a more precise status:

- Native Pool construction with a custom Client constructor: **DOCUMENTED UPSTREAM**.
- Direct `pg-native` cancellation callback: **DOCUMENTED PACKAGE API**, with dispatch result rather than server acknowledgement.
- `pg.native.Client#cancel(query)` wrapper: **DISPATCH ERROR HIDDEN** by the no-op callback behavior already recorded in §2.6.
- Existing object-style Pool connection configuration passed through to standalone `pg-native`: **NOT ESTABLISHED; KNOWN INTERFACE MISMATCH RISK**.
- Exact pinned-version Pool checkout, parameter delivery, TLS, cancellation, query settlement, release/discard, and reuse: **REQUIRES PROJECT-SPECIFIC LIVE TESTS**.

The direct `pg-native` plus `pg-pool` route may preserve the package-level cancellation callback, but it does not automatically solve configuration adaptation, connection lifecycle, or the current Promise-based `PostgresQueryable` contract. It remains a prototype candidate only; no dependency or implementation is selected.


### 2.9 Exact native wrapper configuration and TLS serialization — source-level blocker

The exact source inspection at the Git commit associated with `pg@8.16.3` (`8f8e7315e8f7c1bb01e98fdb41c8c92585510782`) resolves part of the configuration question and exposes a separate TLS risk:

- `pg-pool@3.10.1` constructs a configured Client with `new Client(poolOptions)`, then invokes `client.connect(callback)`.
- The standalone `pg-native` Client constructor only uses its constructor object for native type/array options. Its `connect(params, callback)` forwards the first argument as libpq connection parameters. It does not itself translate the ordinary `{ host, user, password, database, ssl }` Pool options into a libpq connection string. The direct `pg-native` custom-Client route therefore retains the documented connection-configuration mismatch risk in §2.7.
- This is distinct from `pg.native.Client`: the `pg@8.16.3` wrapper constructs `ConnectionParameters` from the Pool options and its callback-style `connect` calls `getLibpqConnectionString()` before invoking the underlying native Client. Thus ordinary host/user/database/port/password settings have a conversion path in the wrapper. This does **not** establish correct TLS conversion.
- The exact `ConnectionParameters.getLibpqConnectionString()` implementation copies only the nested SSL keys `sslmode`, `sslca`, `sslkey`, `sslcert`, and `sslrootcert` into the libpq string. It does not translate the standard node-postgres TLS object keys `ca`, `cert`, `key`, or `rejectUnauthorized`. Passing a conventional Node TLS object through `pg.native.Pool` therefore does not prove that the intended CA/client certificate or verification policy reaches libpq.
- The exact `pg-connection-string` parser also transforms URL SSL parameters into a Node-style `ssl` object (for example, loading `sslrootcert` into `ssl.ca`) while retaining some parsed values at the top level. The native wrapper's `ConnectionParameters` serializer then reads the nested libpq-style keys listed above. This creates a source-level risk that connection-string SSL settings are not preserved as intended by the native serialization path. It must be tested against the exact package versions rather than assumed to work.
- When `this.ssl` is a boolean, the native serializer treats a truthy value as an `sslmode` value rather than mapping it to a valid libpq mode. Do not infer that `ssl: true` or `PGSSLMODE=verify-full` is correctly represented by this path merely because the normal JavaScript driver accepts those forms.
- The wrapper source contains a `nativeConnectionString` override, but its support/stability and the security of feeding it a raw libpq connection string are not established as a public project contract. It is not selected here.

**Revised assessment:** `pg.native.Pool` does have a conversion path for ordinary connection fields, unlike the direct standalone `pg-native` Client route. However, the exact source does not establish that the repository's existing TLS configuration is preserved, that certificate verification remains enabled, or that plaintext fallback is impossible. The native route remains blocked until exact-version integration tests demonstrate connection-field propagation and strict TLS behavior end to end.



### 2.10 Native connection-string override — possible configuration route, not approved

The exact `pg@8.16.3` Native Client source exposes a `nativeConnectionString` configuration property. During connection setup, the wrapper first builds a connection string from `ConnectionParameters`, then replaces it with `nativeConnectionString` when that property is present, and passes the replacement directly to the underlying libpq binding.

This establishes a possible source-level route for supplying libpq-native connection parameters (including explicit libpq SSL parameters) without relying on the incomplete Node TLS-object serialization described in §2.9. It does **not** establish that this route is a safe or acceptable project solution:

- It bypasses the wrapper's generated connection string, so ordinary Pool fields such as host, port, user, database, and password must be deliberately represented in the override; accidental omission can change connection targets or authentication behavior.
- The override is not established here as a documented, stable public API contract. Its presence in the pinned source is evidence of implementation behavior only.
- Secret handling, escaping, environment-variable precedence, certificate file paths, certificate rotation, and logging/redaction behavior require explicit tests and operational design.
- libpq SSL mode semantics must be selected explicitly. The project must not accept a mode that permits plaintext fallback or disables server identity verification unless separately approved by the security owner.
- No production TLS mode, CA path, client certificate, connection string, or timeout is inferred or invented by this draft.

**Required verification before considering this route:** exact-version tests must inspect the effective connection behavior against a controlled PostgreSQL endpoint, prove certificate and hostname verification, reject an untrusted certificate and hostname mismatch, prove no plaintext fallback, validate secrets are not logged, and confirm the override is used consistently in CI and production packaging.

**Assessment:** `nativeConnectionString` is a possible configuration escape hatch in the exact source, not a resolution of the TLS blocker. Keep the native route unselected until those tests and an explicit security/configuration decision exist.


### 2.11 Ephemeral CI dependency graph — transitive version not evidenced

The repository workflow installs the PostgreSQL test driver with:

`npm install --prefix "$driver_dir" --no-save pg@8.16.3`

The exact `pg@8.16.3` package metadata declares `pg-pool` as `^3.10.1`. The upstream source commit inspected for the package contains `pg-pool@3.10.1`, but that source-tree version is not proof of the version resolved by the repository's ephemeral npm installation. The caret range permits later compatible `3.x` releases.

The retained PostgreSQL CI job log for run `47236304175` (job `144716232113`, checked-out repository SHA `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`) confirms the ephemeral install command and reports only that 14 packages were added. It does not print the resolved dependency tree, preserve the temporary install's lockfile as an artifact, or record the exact `pg-pool` version. The application's own lockfile does not lock this separate temporary installation.

**Evidence correction:** the research may accurately say that `pg@8.16.3` declares a `^3.10.1` dependency range and that the corresponding upstream source snapshot contains `pg-pool@3.10.1`. It must **not** claim that CI actually exercised `pg-pool@3.10.1` unless the resolved version is captured from that run. The precise transitive version used by the retained CI run is **NOT RECOVERABLE FROM ITS RETAINED LOG**.

Before relying on any `pg-pool` lifecycle behavior for a cancellation design, the test setup must pin or lock the complete driver dependency graph and record the resolved tree (for example, an `npm ls --all --json` artifact or equivalent) alongside the run. The same graph must be used by the relevant prototype and production-like validation. This is a reproducibility requirement, not authorization to add dependencies or alter CI.

**Assessment:** `pg@8.16.3` is pinned in the current ephemeral test command; its transitive Pool implementation is not shown to be pinned or recorded. Native cancellation and Pool lifecycle conclusions must remain version-qualified until the exact resolved graph is captured.


### 2.12 Reproducible test-driver installation — preferred design, not implemented

The repository has two distinct dependency graphs:

- The root `package-lock.json` locks the application and its development dependencies. It does not contain `pg`, `pg-pool`, or `pg-native`.
- The PostgreSQL integration workflow installs `pg@8.16.3` into `$RUNNER_TEMP/pg-driver` with `npm install --prefix ... --no-save`, then symlinks only the resulting `pg` package into the repository's `node_modules`.

The workflow therefore does not use the root lockfile to resolve the temporary driver graph. Merely printing `npm ls` after this installation would improve observability, but would not make a future installation reproduce the same transitive versions.

**Preferred future design (requires separate authorization):** maintain a test-only manifest and lockfile under a dedicated PostgreSQL test-driver directory, with `pg@8.16.3` declared there and the complete resolved graph committed. In CI, copy those two files into the temporary driver directory and run `npm ci --prefix "$driver_dir"`. Then record the npm and Node versions and capture `npm ls --prefix "$driver_dir" --all --json` as a retained artifact or job-summary evidence. Continue to load the driver from that isolated directory; do not add `pg` to the application's runtime dependencies merely to make the test work.

The lockfile is the reproducibility control; the `npm ls` output is the evidence that the runner installed the expected graph. Both are needed. A version report without a lockfile is observational only; a lockfile without a retained resolved-tree report is less auditable. The test-only manifest must not be conflated with production driver selection or deployment packaging.

Before adopting this design, verify that the chosen npm version supports the committed lockfile format, that `npm ci` succeeds on the target CI runner, that the symlink resolves all package dependencies from the isolated installation, and that the artifact contains no credentials or environment values. This section proposes a reproducibility pattern only; no manifest, lockfile, workflow, application dependency, or runtime configuration has been changed.

**Assessment:** the current workflow proves it asked npm for `pg@8.16.3`; it does not preserve a lock for the temporary dependency graph or evidence of its exact resolved transitive versions. A test-only lockfile plus `npm ci` and a retained dependency-tree report is the clearest path to deterministic, reviewable driver provenance.


### 2.13 Cancellation mechanism comparison — protocol request vs SQL signaling

PostgreSQL documents two distinct ways to request cancellation of a running backend query. Neither is a per-HTTP-request cancellation primitive, and neither provides a direct guarantee that the intended query was canceled.

**A. Protocol CancelRequest (driver-managed path)**

- Uses a separate connection and the target session's PID plus secret key obtained during startup.
- The server sends no direct acknowledgement on the cancellation connection; the client must continue observing the original query connection until its normal protocol response arrives.
- The request may arrive after the original query has completed. PostgreSQL explicitly states that cancellation may then have no effect.
- The secret key prevents an arbitrary unauthenticated PID-only cancellation request, but it does not identify a unique SQL statement or application request. The target is the backend's currently executing query when the request is processed.
- For this repository, the pure-JavaScript `pg@8.16.3` cancellation method is undocumented and has TLS/error-lifecycle issues already recorded above. The `pg.native` wrapper has separate cancellation observability limitations. The protocol is a sound conceptual primitive, but no currently inspected driver integration is approved or proven production-safe.

**B. SQL `pg_cancel_backend(pid)` (control-connection path)**

- The function sends a cancellation signal to the current query of the backend identified by PID and returns whether the signal was successfully sent; this is not proof that the intended statement stopped.
- PostgreSQL permits the call for a role that is a member of the target role or has `pg_signal_backend`; superuser backends remain restricted to superusers. The predefined role is explicitly intended to allow trusted non-superusers to signal other backends.
- A separate control connection executing `pg_cancel_backend(pid)` does not carry the target session's CancelRequest secret key. Its authority comes from database role privileges, which is a broader capability that must be treated as a security-sensitive grant.
- PID identifies a backend session, not a particular query. If the original statement finishes and that backend starts another statement before the signal is processed, a cancellation request can affect the backend's then-current query rather than the statement that caused the HTTP disconnect. This race is inherent in targeting the current query by backend PID; it is not solved by treating the function's boolean return as query-completion evidence.
- This approach also introduces a separate privileged control connection, role-grant lifecycle, and authorization boundary. No database role, grant, or control connection is approved or configured for this project.

**C. Required lifecycle invariant for either path**

1. Keep ownership of the exact checked-out client while the original query is pending.
2. Do not dispatch another query on that backend while cancellation is being requested or while the original query's completion remains unobserved.
3. Treat cancel dispatch completion, SQL function return, and original query settlement as three different events.
4. Only after the original query settles, decide whether the connection is protocol-healthy and can be returned to the Pool; destroy it if transport/protocol state is uncertain.
5. Test the race where the query completes immediately before cancellation, immediately after cancellation dispatch, and while a queued next query is waiting. Assert that no subsequent operation is accidentally canceled.

**Comparative assessment:** prefer a driver-managed protocol CancelRequest over a separate SQL control-plane as the conceptual baseline because it uses the target session's protocol cancellation credentials and avoids granting the application a broad `pg_signal_backend` capability. This is not a driver selection or implementation approval: the exact driver must still demonstrate TLS correctness, observable dispatch failures, original-query settlement, and safe Pool reuse. `pg_cancel_backend(pid)` remains a documented server capability, not the preferred application adapter design. Do not use backend termination as a substitute for query cancellation.



### 2.14 What a successful cancellation dispatch actually proves

The PostgreSQL 16 function reference states that server-signaling functions return true when the signal was successfully sent and false when sending failed. For `pg_cancel_backend(pid)`, the documented action is to cancel the backend session's *current query*. Therefore:

- A `true` result is evidence of successful signal dispatch, not evidence that the intended statement stopped, returned SQLSTATE `57014`, rolled back its transaction, or left the connection reusable.
- A `false` result is not proof that the original query is still running; it only says the signal could not be sent.
- A protocol CancelRequest has an even less observable dispatch path: PostgreSQL gives no direct reply on the cancellation connection. The original query connection remains the authoritative source for settlement.
- In both paths, the target is a backend's current query, not an immutable statement/request identifier. A completion-versus-cancel race must be considered. In particular, do not release or reuse the backend between deciding to cancel and observing the original query's terminal response.
- A test that only asserts the cancellation API returned true, or that the HTTP caller observed an abort, is insufficient. A controlled PostgreSQL integration test must observe the original statement's terminal outcome and then verify the next statement on that same checked-out client behaves correctly.

Additional required race and state tests:

| Case | Required evidence |
|---|---|
| Query finishes before cancellation dispatch | Original completion is observed; no later operation is affected |
| Cancellation signal arrives while original query is active | Original query returns its expected cancellation outcome; backend reaches a protocol-ready state |
| Original query completes between cancel decision and signal processing | No subsequent query on the same backend is accidentally canceled; if this cannot be guaranteed, discard the client |
| Cancellation dispatch reports failure | Original query is still awaited; client is not released early |
| Caller disconnects while query is queued, not yet active | Queued work is removed or safely prevented from starting; no unrelated active query is canceled |
| Transaction is active when statement is canceled | Transaction state is explicitly observed; do not assume the connection is ready for ordinary reuse |
| Cancellation followed by Pool release and reacquisition | Exact same backend is tested for safe reuse, or deliberately destroyed; no double release and no late result leakage |

**Design consequence:** cancellation dispatch and query settlement are separate events; query settlement and transaction/connection health are also separate decisions. The adapter must model all three explicitly. Until exact-driver PostgreSQL integration tests prove the full lifecycle, the conservative behavior is to keep the client checked out and destroy it if protocol or transaction state cannot be established safely.



### 2.15 Transaction state is distinct from connection health

PostgreSQL exposes transaction status separately from connection status. The libpq API distinguishes idle, active, valid-transaction, and failed-transaction states (`PQTRANS_IDLE`, `PQTRANS_ACTIVE`, `PQTRANS_INTRANS`, and `PQTRANS_INERROR`). A transport-healthy connection is therefore not necessarily ready for another application query.

When a statement is canceled inside an explicit transaction block, the application must not assume the transaction can continue normally. A canceled statement is an error outcome; unless the application has deliberately established and tested a savepoint-based recovery policy, the conservative transaction policy is to roll back the transaction before returning the client to general Pool use. The adapter must not issue that rollback concurrently with the still-pending original query; it first awaits the original query's terminal response, then performs transaction cleanup under exclusive ownership of the checked-out client.

Required distinctions:

- **Connection health:** whether the PostgreSQL protocol/transport session remains usable.
- **Transaction health:** whether the backend is idle, in a valid transaction, or in a failed transaction block.
- **Operation settlement:** whether the original query has delivered its terminal result/error and the driver has completed its own queue/lifecycle bookkeeping.

A client may be transport-healthy but in a failed transaction. Conversely, an error outcome may coincide with a broken transport. Pool release policy must account for both dimensions, not infer one from the other.

The exact current `PostgresQueryable` interface does not expose a transaction-status query or a dedicated rollback lifecycle. Any future cancellation adapter must either own and track transaction boundaries explicitly or conservatively discard clients whose transaction state cannot be proven safe. Do not silently add an automatic `ROLLBACK` to an interface that does not own transaction semantics.



### 2.16 Repository interface assessment and adapter boundary

Exact implementation inspection on the current implementation branch establishes:

- `PostgresQueryable.query(text, values?)` returns only a Promise of rows. It does not expose a checked-out Pool client, a driver Query/Submittable object, cancellation dispatch, query settlement events, transaction status, or release/destroy operations.
- `PostgresHostPrincipalDirectory.resolvePrincipalId(..., signal?)` checks the signal before starting work and after the Promise resolves. Its own comment correctly records that the injected query interface cannot cancel an in-flight database operation.
- `HostPrincipalDirectory` accepts an AbortSignal, but that is only a propagation contract; it does not guarantee that the implementation can interrupt the underlying operation.
- The storage contract says to use node-postgres `pg`, but the application package manifest and lockfile do not declare the runtime driver, and the adapter is not wired into the server. No production driver/pool behavior can be inferred from the current structural interface.

**Recommended boundary (design proposal, not implementation):**

1. Keep `PostgresQueryable` as the minimal query-only port for operations that do not require explicit cancellation ownership. Do not falsely imply that its optional AbortSignal cancels a running query.
2. Introduce a separate cancellation-capable operation port only if the product requires active database cancellation. It should own the checked-out client for the full operation and expose distinct lifecycle concepts: start/submit, request cancellation, await original-query settlement, inspect/establish transaction cleanup, and release-or-destroy exactly once.
3. Keep driver-specific objects and callbacks inside the infrastructure adapter. Do not leak a `pg` Query object, PID, secret key, or driver-specific cancellation method into core authorization or HTTP route code.
4. The operation port must not allow the caller to release a client while a query is pending. A cancellation request is a signal only; the adapter remains the owner until the original query settles and the transaction/connection disposition is known.
5. The adapter should accept a cancellation signal from the HTTP/Resolver boundary, but must internally handle races, cancellation dispatch failures, late results, query queue state, transaction state, and exactly-once Pool disposition.
6. If the selected driver cannot expose all required lifecycle signals with a supported and TLS-safe API, do not emulate cancellation by timing out the Promise and returning the connection to the Pool. Keep the existing documented limitation or select another explicitly approved driver integration.

**Why not widen `PostgresQueryable`?** Adding `signal?: AbortSignal` to `query()` without a concrete driver contract would create a misleading abstraction: implementations could ignore the signal, and callers could mistake caller-side Promise abandonment for server-side cancellation. It would also blur a simple query port with Pool checkout, transaction ownership, and driver-specific state management.

**Why not make the Resolver own Pool clients?** The Resolver should express identity lookup intent and propagate caller cancellation. It should not know about Pool checkout/release, SQL transaction state, native Query objects, backend PIDs, or libpq. Those are infrastructure responsibilities.

**Current recommendation:** preserve the existing `PostgresQueryable` contract and document its non-canceling behavior. If active cancellation becomes a requirement, design and review a separate infrastructure-owned cancellable operation adapter, with exact driver/version selected before implementation. This recommendation does not approve a new interface, driver dependency, transaction policy, or code change.



### 2.17 Driver alternatives — documented cancellation and TLS surface

A documentation-level comparison identifies two alternative JavaScript drivers worth evaluating against the current `pg@8.16.3` baseline. This is a shortlist for exact-version validation, not a driver selection.

**A. Existing `pg@8.16.3` (node-postgres)**

- Preserves the project's already inspected driver family and existing `PostgresQueryable` adapter shape.
- The exact 8.16.3 source has the low-level `Client#cancel(client, query)` method described above, but the public API documentation does not document it as a supported cancellation API.
- The method's cancellation-connection behavior and TLS compatibility remain problematic in the exact source analysis already recorded in sections 2.2 and 2.10. It does not expose a straightforward AbortSignal-aware query operation.
- node-postgres documents TLS configuration, including certificate verification controls and PostgreSQL 17 direct TLS negotiation. This does not resolve the undocumented cancellation method's TLS behavior.
- Assessment: lowest migration cost, but does not currently meet the required supported, observable cancellation contract without additional design or a different approved mechanism.

**B. `postgres` (Postgres.js, upstream v4 documentation)**

- Its current upstream documentation describes per-query `.signal(AbortSignal)`, explicit `.cancel()`, and waiting for the original query outcome rather than treating dispatch as settlement.
- The docs describe queue cancellation before a query is sent, server-side cancellation for a running query, SQLSTATE `57014`, a `cancel_timeout` after which an unanswered connection is closed, and distinct `CANCEL_UNANSWERED` / `CONNECTION_DESTROYED` outcomes.
- The same documentation explicitly warns about cancellation races with pipelined queries: a cancellation can affect another query already pipelined behind the target. It documents safeguards around sending later work after a cancellation request, but already-pipelined work remains a risk. This requires an exact-version test with the project's concurrency model; do not assume setting or disabling pipelining is safe without transaction tests.
- TLS configuration is documented, including `ssl: 'verify-full'`, certificate-authority support through TLS options, and SCRAM channel binding. Modes such as `require` and `prefer` do not verify the server certificate; production policy must not use them as a substitute for verified identity.
- Assessment: strongest documented high-level cancellation API in this shortlist, but exact version pin, query scheduling/pipeline race tests, transaction rollback behavior, error mapping, TLS verification, and integration with the project's narrow repository port remain unverified.

**C. `postgrejs` (PostgreJS; a separate package, not Postgres.js)**

- The package's current documentation describes AbortSignal support for query/execute operations, out-of-band PostgreSQL cancellation, and waiting for the original operation to settle before rejecting. It explicitly notes that cancellation is a request and may lose a race with normal query completion.
- Its documentation exposes explicit TLS options based on Node.js `tls.ConnectionOptions`, including CA material and `rejectUnauthorized`, plus `requireSSL` to fail if the server refuses TLS. It also documents SCRAM channel binding and direct TLS negotiation for PostgreSQL 17+.
- The npm package metadata observed during this review reports a recent 3.17.x release and Node.js 22+ compatibility. Its own feature-comparison page is package-authored and compares older pinned versions; it is not independent validation of current behavior.
- Assessment: promising documented cancellation and explicit TLS surface, but it is a newer and distinct driver family. Exact package tarball/source, Node runtime compatibility, API stability, pool/transaction lifecycle, SQL/type behavior, security posture, and real PostgreSQL integration all require independent validation before it can be considered a candidate.

**Comparison conclusion**

- Keep `pg@8.16.3` as the existing CI-only baseline; do not silently replace the storage contract's selected driver.
- Add `postgres` v4 and `postgrejs` as research candidates only. No package is selected by this comparison.
- A candidate passes only after its exact pinned package and transitive graph are captured, its cancellation API is supported/documented for that version, and tests prove queue-vs-active cancellation, original-query settlement, pipeline/concurrency race safety, transaction cleanup, Pool reuse or connection destruction, cancellation-dispatch failure handling, TLS certificate/hostname verification, no plaintext fallback, and secret redaction.
- Driver selection is a separate architecture decision requiring explicit Founder approval. Until then, no application dependency, lockfile, workflow, runtime configuration, or adapter code changes are authorized by this draft.



### 2.18 Exact tagged-source validation and repository runtime fit

The prior candidate shortlist has now been checked against exact release tags rather than only rolling documentation.

**Postgres.js `postgres@4.2.0`**
- Exact npm package metadata at upstream tag `v4.2.0` identifies package `postgres`, version `4.2.0`, ESM entry `src/index.js`, TypeScript declarations, and Node.js engine `>=18`; package metadata declares no runtime dependencies.
- The annotated tag resolves to upstream commit `757b6c2be80c32674ed649225e282d86d4fca076`. Tag object `c14ce1c8b5702d3df9767177db7cb0ee9353cb16` is unsigned; do not treat tag signature verification as provenance evidence.
- Exact tagged `src/query.js` exposes `.signal(signal)` and `.cancel()`; exact tagged `src/connection.js` owns cancellation, tracks cancellation state, blocks subsequent writes while cancellation is pending, and destroys the connection if `cancel_timeout` expires without a server response. The default `cancel_timeout` is 5 seconds in source; it is a driver cancellation-response bound, not an approved INFINYX Resolver timeout.
- Exact tagged README documents that cancellation is best-effort, that a query still queued for a connection is withdrawn without being sent, and that an active query receives a PostgreSQL CancelRequest. It also documents that a query already pipelined behind the target can still be affected by the server's cancel race. The source and changelog show cancellation serialization/connection-close handling; this is stronger evidence than a generic AbortSignal claim but does not replace repository integration tests.
- Exact tagged type declarations accept Node TLS `ConnectionOptions`; README documents `ssl: 'verify-full'`, certificate options, channel binding, and PostgreSQL 17 direct TLS negotiation. Production must explicitly configure and test CA/hostname verification; no mode is selected here.
- License is Unlicense. ESM-only package metadata is relevant to integration; INFINYX is already `type: module`.

**PostgreJS `postgrejs@3.17.1`**
- Exact npm package metadata at upstream tag `v3.17.1` identifies package `postgrejs`, version `3.17.1`, BSD-3-Clause, ESM package entry, and Node.js engine `>=22.0`. INFINYX declares Node.js `>=22.12.0`, so the declared engine ranges overlap; actual CI/runtime compatibility still requires tests.
- The annotated tag resolves to upstream commit `f83bbe0d7ed11c5e70f83a4c4974918a21851aaa`. Tag object `5f998f7c371c0fd5969eb832c35664572589c2bb` is unsigned.
- Exact tagged `withAbortSignal` implementation attaches an abort listener, requests cancellation, awaits the original query promise, then reports the signal's reason with the database error (including SQLSTATE 57014) as `cause`. Cancellation-dispatch failure is swallowed so it does not replace the original query outcome.
- Exact tagged tests cover active query cancellation, script execution, prepared statement execution, timeout reason, already-aborted signals, connection reuse after cancellation, listener cleanup, and Pool cancellation with pipelining requested. The test specifically asserts that signal-bearing Pool operations take an exclusive connection; Pool source also excludes signal-bearing operations from its shared pipelined path.
- Exact tagged Pool/Connection source exposes connection acquisition/release/destroy lifecycle and routes AbortSignal operations through an exclusive connection. This is a more directly testable Pool ownership model than a bare promise-only query port, but integration into INFINYX still needs an adapter and its own tests.
- The package has eight runtime dependencies, including `lightning-pool`; its transitive graph must be locked and reviewed. Exact package source metadata lists `pg`, `postgres`, and test tooling as dev dependencies only; those are not runtime requirements of the published package.
- Exact `postgrejs` QueryOptions source documents that an AbortSignal-bearing Pool operation is not shared/pipelined. Exact cancellation tests are source evidence, not proof of our database, network, TLS, or deployment behavior.
- Exact package TLS configuration and certificate/hostname verification have not yet been audited at source level in this document. Therefore PostgreJS does not pass the TLS gate yet.

**Repository fit and revised ranking**
- INFINYX `package.json` declares Node.js `>=22.12.0`, ESM, and does not currently declare a PostgreSQL runtime driver. Both exact candidate engine ranges are compatible on paper.
- Postgres.js 4.2.0 has the smaller runtime dependency surface (zero declared dependencies) and a documented cancellation lifecycle, but requires careful integration around its tagged-template/Promise-like query API and its pipeline semantics.
- PostgreJS 3.17.1 has explicit AbortSignal and Pool exclusivity behavior, and source-level cancellation tests, but adds eight runtime dependencies and still lacks a completed TLS audit here.
- No candidate is selected. If a candidate advances first to a controlled proof of concept, Postgres.js 4.2.0 and PostgreJS 3.17.1 are both eligible for the same test harness; the evidence currently favors neither as production-ready.
- Required next validation is symmetrical: exact lockfile, TLS CA/hostname verification, no plaintext fallback, server-side cancellation observed in PostgreSQL, cancellation dispatch race, original query settlement, transaction state/rollback, connection reuse or destroy, concurrent callers, error redaction, and the repository's supported Node/OS/PostgreSQL CI matrix.
- Driver selection and dependency addition remain separate Founder decisions. This research adds no code, dependencies, lockfiles, CI workflow changes, or runtime configuration.




### 2.19 Exact-tag TLS audit of cancellation connections — source findings, tests still required

The TLS review was performed against the exact release tags previously evaluated. This closes the earlier source-inspection gap, but it does not establish a passing TLS integration test or select either driver.

**Postgres.js v4.2.0**

- The startup path retains the selected host, port, and backend key for the established session. Its cancellation closure calls the cancellation routine with those same selected host/port values and the original driver options.
- The cancellation routine opens a separate socket through the ordinary socket factory and runs the same TLS negotiation function before writing the PostgreSQL CancelRequest. Therefore, the cancellation connection does not intentionally bypass the configured TLS negotiation.
- For Node.js, the TLS socket upgrade passes the configured TLS options to `tls.connect` and supplies the hostname as `servername` when the target is a DNS name. With the driver's `ssl: 'verify-full'` mode, the default Node TLS verification behavior is retained; the documented mode validates the certificate chain against trusted authorities and checks the host identity.
- The exact source maps `ssl: 'require'`, `'prefer'`, and `'allow'` to `rejectUnauthorized: false`. These modes encrypt when TLS is available but do not authenticate the server certificate. `prefer` and `allow` explicitly permit plaintext fallback if the server answers that TLS is unavailable; `require` and `verify-full` reject that fallback.
- A caller-supplied TLS options object can override Node TLS defaults. Any explicit `rejectUnauthorized: false` or custom identity-check override would weaken verification and must not be accepted by a production policy.
- The exact v4.2.0 upstream test suite does include **one cancellation-over-TLS test**: `tests/connection.js` starts a proxy, runs a long query, cancels it, and expects the first protocol code observed on both the primary and cancellation sockets to be PostgreSQL's SSLRequest. It configures `ssl: 'require'`. This proves that the cancellation socket negotiates TLS in that test; because `require` disables certificate verification in this driver, it does not prove CA trust or hostname verification. The inspected test suite does not establish trusted/untrusted CA, DNS hostname mismatch, IP SAN, or verified-mode cancellation coverage.
- Source inspection establishes parity of TLS negotiation between the main and cancellation sockets. It does not replace repository-specific tests with trusted/untrusted CA, DNS hostname mismatch, IP-address SAN, TLS refusal, and cancellation under the approved verified TLS mode.

**PostgreJS v3.17.1**

- `PgSocket.cancel()` opens a separate short-lived socket, targets the actual host selected for the established session (including after multi-host selection), and sends the CancelRequest using that session's process ID and secret key. It sends no StartupMessage or separate login.
- The cancellation socket uses the same socket-creation and TLS-negotiation methods as the established connection. The source explicitly describes this as shared TLS handling for the main and cancellation paths.
- On Node.js, TLS options are passed to `tls.connect`; the selected DNS hostname is supplied as `servername`. Unless the caller overrides Node's defaults, certificate verification is enabled. A custom `ssl` object can, however, override verification behavior; `rejectUnauthorized: false` must not be allowed by a production policy.
- **Fail-closed distinction:** `ssl` causes TLS negotiation to be attempted, but when the server answers that TLS is unavailable, the source accepts the plaintext socket unless `requireSSL` is true. Therefore, `ssl` by itself does not prove that plaintext fallback is rejected. `requireSSL: true` makes the TLS refusal fail the connection, including on the cancellation path because it shares the same negotiation function.
- The source sets `servername` for DNS names but not IP literals. The exact behavior of certificate identity verification for an IP-literal endpoint must be demonstrated by a test using an IP subjectAltName; do not infer it from the DNS-name path.
- The exact v3.17.1 cancellation suite `09-cancel.spec.ts` exercises active-query, script, prepared-statement, timeout, already-aborted, connection-reuse, listener-cleanup, and Pool cancellation, but creates its connection from the default environment and does not configure TLS. The separate `12-ssl-negotiation.spec.ts` exercises SSLRequest/direct negotiation and a TLS connection, but does not exercise cancellation. Thus the inspected upstream tests do not establish cancellation over TLS, CA trust, DNS hostname mismatch, IP SAN verification, or plaintext-fallback rejection. Those remain explicit integration requirements.

**Assessment**

Both candidates implement cancellation over a separate connection and route that connection through their configured TLS negotiation. Their fail-closed configuration contracts differ:

- Postgres.js: use a verified mode such as `verify-full`; do not use `prefer`, `allow`, or `require` where server identity verification is required.
- PostgreJS: require both `requireSSL: true` and a verification-preserving TLS configuration; reject `rejectUnauthorized: false`; separately prove DNS and IP identity behavior.

This is source-level evidence only. Neither candidate has passed the repository-specific TLS/cancellation matrix. No driver is selected, and no implementation or dependency change is authorized.

## 3. Design principles

1. Cancellation must target only the query associated with the caller's active operation.
2. Do not cancel by an untrusted or caller-supplied backend PID.
3. Do not use `pg_terminate_backend` for routine request cancellation; terminating a backend is more disruptive than canceling its current statement.
4. Prefer a driver-supported PostgreSQL protocol cancellation mechanism, if its exact behavior is verified against the pinned driver version.
5. Do not release a checked-out client to the pool while its query/cancellation lifecycle is unsettled.
6. If cancellation cannot be confirmed, never return a late identity mapping or authorization result to the canceled request.
7. Distinguish caller cancellation from database failure. A database error with no caller cancellation remains an operational failure and maps to the existing 503 policy.
8. Do not add a production timeout or copy the 5-second CI fixture settings as a production value.
9. Do not log tokens, identity values, SQL parameter values, connection strings, or cancellation secrets.

## 4. Options under research — no selection or implementation approval

No acceptable production cancellation API has been established for the current pure-JavaScript `pg@8.16.3` driver. The source-level method is not suitable as written: it lacks managed cancellation-connection lifecycle, omits TLS negotiation, has no acknowledgement, and is absent from the inspected type declaration and pure-JavaScript upstream cancellation tests.

The next research phase should compare these distinct options without implementing any of them:

1. **A separately maintained PostgreSQL CancelRequest transport.** It would need to own the complete protocol and TLS handshake, obtain the backend PID/secret only from the exact checked-out target client, manage a dedicated cancellation socket with bounded connection establishment and complete error/close handling, and still await the original query. The current driver's internals are not a supported stable interface, so extracting its PID/secret may itself require a reviewed adapter boundary or upstream driver support.
2. **A maintained driver/API that exposes cancellation.** Evaluate whether a supported driver provides an AbortSignal-aware query API and verified pool semantics. A switch of driver is a dependency and architecture decision, not a local patch.
3. **The separate `pg-native` implementation.** Upstream `pg-native@3.5.2` wraps libpq and has an active-query cancellation test, unlike the pure-JS method. It requires system `libpq`, `pg_config`, and `node-gyp`; the native binding's success means the request was sent, not that the backend acknowledged cancellation. Pool compatibility, TLS configuration, callback semantics, error handling, and deployment platform support remain unverified.
4. **Permissioned `pg_cancel_backend(pid)`.** This remains a separate SQL-based alternative requiring least-privilege review, exact session binding, and race controls. It is not an automatic fallback.

Do not treat `query_timeout` as server cancellation. `statement_timeout` may be considered separately as a database execution ceiling only after an approved policy value exists; it does not replace caller-disconnect cancellation or the Resolver timeout decision.

### 4.1 Pure-JavaScript driver method — not suitable as written

The source-level `Client#cancel(client, query)` uses the target client's backend PID plus secret key and opens a separate CancelRequest connection. However, it is undocumented, absent from the inspected type declaration and pure-JS cancellation tests, has no cancellation acknowledgement, and requires the actual Query object. The pinned implementation does not manage cancellation-connection error/close lifecycle and omits the normal SSLRequest / TLS handshake. It is rejected for production use as written. Reconsideration would require an upstream-supported API or a separately maintained and reviewed implementation, plus real TLS, error-path, race, and pool integration tests.

### 4.2 Why PID-only SQL cancellation is not the default

Calling `pg_cancel_backend(pid)` from a second connection is server-supported, but it introduces additional requirements: the application role needs the relevant signaling permission; the target PID must be tied to the exact active operation; and cancellation must not race with release/reuse of that backend. Granting `pg_signal_backend` expands the database role's authority and needs explicit least-privilege review.

A PID-only mechanism must not be added as a convenience fallback when driver cancellation fails. Failure to cancel must be surfaced as an operational limitation, not silently redirected to a broader privilege path.


### 4.3 Native pg.native.Pool — documented constructor, cancellation still unproven

The official node-postgres Native Bindings guide explicitly documents `const { Client, Pool } = pg.native`. Therefore, native Pool construction is an upstream-supported integration shape and should be treated as a viable research candidate rather than rejected for lack of a Pool API.

The remaining gap is narrower and more important: upstream documentation does not establish that `Client#cancel(callback)` is a supported operation on a client checked out from that Pool, or define how a canceled query affects the Pool's release/reuse lifecycle. The published `pg-native@3.5.2` cancellation test exercises a Client, not the repository's intended Pool checkout path. The callback reports an error if sending the cancel request fails; success means libpq reported dispatch, not that PostgreSQL confirmed the statement stopped.

A prototype, if separately authorized later, must use the exact same native implementation in tests and production-like runtime, and must verify at minimum: Pool checkout; active query cancellation; original query settlement; SQLSTATE/error precedence; one-time release or client discard; subsequent borrower health; concurrent-client isolation; TLS certificate verification; and build/runtime support for each deployment image and OS. It must not be introduced as a silent replacement for the existing pure-JavaScript Pool.

No driver selection or implementation is approved by this draft.

## 5. Proposed lifecycle

The following is a behavioral outline, not implementation instructions or an approved algorithm:

1. Acquire one dedicated checked-out client for the identity lookup.
2. Associate the request's AbortSignal with that one in-flight query operation.
3. If already aborted, do not submit the query.
4. If the signal aborts while the query is active, invoke only the verified cancellation facility for that exact query.
5. Await settlement of the original query. The CancelRequest sender cannot confirm success directly; cancellation is best-effort and must be inferred from the original query's result/error and controlled database-side test evidence.
6. Treat SQLSTATE `57014` as caller cancellation only when the caller's signal is actually aborted; otherwise retain normal operational-error handling.
7. Ensure the client is either known-safe for pool reuse or is discarded using a documented driver-supported path.
8. Remove listeners and release resources exactly once.
9. Re-check the signal before returning any result.

The exact ordering, error precedence, and connection disposal rules remain subject to driver-source inspection and integration tests.

## 6. Required verification matrix

| ID | Scenario | Required evidence |
| --- | --- | --- |
| PG-CAN-001 | Signal is aborted before query submission | No SQL query is sent; client lifecycle remains clean |
| PG-CAN-002 | Signal aborts during a long-running query | The exact query is canceled by PostgreSQL; query settles |
| PG-CAN-003 | Query completes immediately before cancellation | No unrelated or subsequent query is canceled |
| PG-CAN-004 | Cancellation request races with query completion | No double settlement, unhandled rejection, or leaked client |
| PG-CAN-005 | Query is canceled and client is returned to pool | A subsequent borrower can execute a clean query |
| PG-CAN-006 | Cancellation facility cannot connect or dispatch | No late result; cancellation failure is observable and safely handled |
| PG-CAN-007 | SQLSTATE 57014 without caller abort | Treated as query/database operational failure, not caller disconnect |
| PG-CAN-008 | Caller abort plus SQLSTATE 57014 | Caller cancellation is recognized without returning a result |
| PG-CAN-009 | Pool exhaustion during cancellation | No unbounded wait or leaked checked-out client |
| PG-CAN-010 | Repeated abort notifications | Cancellation is idempotent; resources released once |
| PG-CAN-011 | Two concurrent requests on different clients | Cancellation of one request never affects the other |
| PG-CAN-012 | Driver connection loss during query | No late result; client is not reused unsafely |
| PG-CAN-013 | Real PostgreSQL 16 CI service | Evidence confirms backend query stops, not merely that the HTTP request stops |
| PG-CAN-014 | Least-privilege database role | Cancellation works without superuser credentials or unjustified broad grants |
| PG-CAN-015 | TLS-enabled PostgreSQL connection | Cancellation uses the configured TLS policy and certificate verification; no plaintext fallback |
| PG-CAN-016 | Driver/type declaration parity | The chosen cancellation API is documented and typed for the exact pinned driver version, or an explicit reviewed adapter boundary is defined |
| PG-CAN-017 | Native-driver deployment, if considered | Supported build/runtime matrix, libpq version, TLS configuration, and production image compatibility are evidenced |
| PG-CAN-018 | Native Pool checkout and cancellation | Exact pinned native Pool checks out a client; cancellation is invoked on that checked-out client; original query callback settles before release |
| PG-CAN-019 | Successful cancellation and Pool reuse | After confirmed query settlement with SQLSTATE `57014`, the client is released exactly once only after protocol state is known clean; a subsequent borrower succeeds |
| PG-CAN-020 | Cancellation dispatch failure | Native cancel callback reports dispatch error; original query remains awaited; no premature release or late result; final client disposition is evidenced |
| PG-CAN-021 | Cancellation SQL error versus connection failure | Distinguish query-level cancellation (`57014`) from transport/protocol failure; test whether the client is reusable or must be destroyed |
| PG-CAN-022 | Native Pool consistency across environments | Same native implementation and compatible libpq configuration are used in development, CI, and production-like images; no silent JS/native mix |
| PG-CAN-023 | Native Pool ordinary connection configuration | Exact pinned `pg.native.Pool` receives the intended host, port, user, database, and credential values; deliberately conflicting environment variables prove no silent fallback |
| PG-CAN-024 | Native Pool TLS option serialization | Exact pinned native wrapper preserves the approved CA/client certificate and hostname-verification policy; plaintext fallback is rejected |
| PG-CAN-025 | Native connection-string SSL semantics | URL and object forms for the approved SSL policy produce equivalent, verified libpq settings; invalid or dropped SSL options fail closed |
| PG-CAN-026 | Native connection-string override completeness | Exact override includes the intended endpoint and authentication fields; no silent fallback to environment/default connection targets |
| PG-CAN-027 | Native connection-string TLS verification | Untrusted CA, hostname mismatch, and plaintext fallback are rejected; approved libpq SSL mode is demonstrated |
| PG-CAN-028 | Native connection-string secret redaction | Credentials and certificate material are absent from logs, errors, traces, and test artifacts |
| PG-CAN-029 | Ephemeral driver dependency graph reproducibility | Exact resolved versions of `pg`, `pg-pool`, and all transitive driver dependencies are captured and reproducible from the same lockfile across CI and production-like validation |
| PG-CAN-030 | Test-only driver lockfile installation | A dedicated test-driver manifest and lockfile install successfully with `npm ci`; the resolved dependency tree is retained and matches the committed lockfile without adding the driver to application runtime dependencies |
| PG-CAN-031 | Protocol CancelRequest lifecycle and race safety | Exact checked-out backend receives cancellation only while owned by the originating operation; original query settlement is observed; no queued/subsequent query is accidentally canceled; connection is safely reused or destroyed based on verified state |
| PG-CAN-032 | SQL `pg_cancel_backend` privilege and race assessment | Any control role is least-privilege and explicitly approved; PID-targeting races are tested; function return is not treated as proof of statement cancellation; no unrelated query can be affected |
| PG-CAN-033 | Cancellation dispatch versus query settlement | Tests distinguish dispatch result from original-query terminal response; no client release or reuse occurs before settlement |
| PG-CAN-034 | Transaction state after canceled statement | Exact PostgreSQL transaction state is observed after cancellation; adapter does not assume a canceled statement leaves the transaction or connection reusable |
| PG-CAN-035 | Cancel/completion/next-query race | A controlled integration test proves that a cancellation racing with query completion cannot cancel a subsequent statement; otherwise the client is discarded |
| PG-CAN-036 | Transaction status after cancellation | Integration tests distinguish connection status from transaction status; a canceled statement inside an explicit transaction is rolled back or the client is discarded before Pool reuse |
| PG-CAN-037 | Transaction cleanup ownership | Rollback/cleanup begins only after the original query settles and while the operation exclusively owns the checked-out client; no implicit transaction policy is added to the current query-only interface |
| PG-CAN-038 | Query-only port does not claim cancellation | `PostgresQueryable` implementations and callers cannot interpret AbortSignal propagation or Promise abandonment as in-flight database cancellation |
| PG-CAN-039 | Cancellable adapter owns Pool lifecycle | Driver-specific adapter retains checked-out client and query handle through settlement, transaction disposition, and exactly-once release/destroy; core and HTTP layers never own driver objects |
| PG-CAN-040 | Supported driver lifecycle contract | Exact selected driver/version exposes a supported, TLS-safe cancellation path and observable query settlement/error lifecycle; unsupported or undocumented methods are not used as production contract |
| PG-CAN-041 | Postgres.js v4 cancellation race | Exact pinned Postgres.js version proves queue cancellation, active-query cancellation, pipelined-query race behavior, original-query settlement, and connection disposition under concurrent load |
| PG-CAN-042 | PostgreJS cancellation and TLS | Exact pinned `postgrejs` version proves AbortSignal cancellation, settlement, transaction/Pool lifecycle, CA and hostname verification, and no plaintext fallback |
| PG-CAN-043 | Driver selection evidence | Candidate dependency graph, runtime compatibility, license/security review, API stability, migration tests, and CI evidence are captured before any driver-selection decision |
| PG-CAN-044 | Postgres.js 4.2.0 cancellation lifecycle | Exact tag proves signal/cancel API, queued withdrawal, active CancelRequest, serialization of subsequent writes, cancellation timeout, and connection destruction on unanswered cancellation |
| PG-CAN-045 | PostgreJS 3.17.1 cancellation lifecycle | Exact tag proves AbortSignal listener and original-query settlement behavior, signal-bearing Pool exclusivity, connection reuse test, and cancellation error-cause handling |
| PG-CAN-046 | Exact candidate runtime and dependency graph | Exact package tags, Node engine ranges, module format, license, runtime dependency graph, and INFINYX engine compatibility are recorded before proof-of-concept selection |
| PG-CAN-047 | Candidate TLS source audit | Exact selected candidate version proves CA trust, hostname verification, explicit TLS requirement, and rejection of plaintext fallback in controlled integration tests |

| PG-CAN-048 | Postgres.js cancellation TLS parity | Preserve upstream v4.2.0's existing CancelRequest-over-TLS test as baseline; add verified-mode cancellation tests for trusted/untrusted CA, DNS hostname mismatch, IP SAN, TLS refusal, and plaintext-fallback rejection using the selected host/port and same TLS options |
| PG-CAN-049 | PostgreJS cancellation TLS fail-closed behavior | Add cancellation-over-TLS tests (not present in inspected upstream cancellation suite); prove actual selected host and shared TLS negotiation, `requireSSL: true` rejects TLS refusal, trusted/untrusted CA and DNS hostname mismatch, and policy rejects `rejectUnauthorized: false` |
| PG-CAN-050 | PostgreJS IP-literal certificate identity | Exact pinned driver proves IP subjectAltName verification for TLS connections and cancellation connections when the endpoint is an IP literal; otherwise IP-literal endpoints are disallowed by the approved connection policy |

Tests must use a controlled long-running test query and observable database-side evidence that the backend query has stopped. An HTTP client receiving an abort error alone is insufficient evidence.


### 6.2 Candidate TLS + cancellation integration plan — proposed, not executed

This plan turns PG-CAN-048 through PG-CAN-050 into an executable acceptance sequence. It is a test-design artifact only. It does not select a driver, add fixtures, change CI, or authorize dependency/code changes.

**Fixture and evidence requirements**

1. Use an isolated PostgreSQL test service and a test-only certificate authority. Create server certificates with separate DNS-name and IP-address subjectAltName cases. Retain the CA, server certificate, and key only as ephemeral test fixtures; never commit private keys or production credentials.
2. Provide endpoints for: (a) TLS enabled with the trusted test CA, (b) TLS enabled with an untrusted CA, (c) a trusted certificate whose SAN does not match the requested DNS name, (d) a certificate with the matching IP SAN, and (e) a server/socket that refuses PostgreSQL TLS negotiation. Keep a plain-only endpoint solely to prove fail-closed behavior.
3. Record the exact driver version, full resolved dependency graph, Node.js version, PostgreSQL version, operating system, connection options with secrets redacted, and test result. Pin the driver and lock the complete test-only dependency graph before treating a run as reproducible.
4. For every cancellation case, retain evidence for both sockets: primary connection TLS negotiation and the separate CancelRequest connection TLS negotiation. A successful TLS handshake on the primary socket alone is not enough.
5. For active-query cases, run a controlled long-duration query and capture the backend PID plus server-side evidence that the target statement ended (for example, the original query's terminal SQLSTATE and a follow-up observation that the backend is no longer executing that statement). Client-side AbortError alone is not proof of server-side cancellation.

**Required test sequence for each candidate**

- **TLS-01 — trusted CA / matching DNS SAN:** connect using strict certificate and hostname verification; run a controlled query; cancel it; prove the cancellation socket also negotiated TLS and the original query settled with the expected cancellation outcome.
- **TLS-02 — untrusted CA:** the primary connection must fail closed. Separately exercise cancellation-socket certificate validation using a controlled harness where the primary session is established under a trusted configuration and the cancellation endpoint's presented certificate is deliberately untrusted; cancellation must not silently proceed over plaintext or accept the untrusted certificate. If the harness cannot vary the two sockets safely, document that limitation and test the shared TLS path at the socket layer.
- **TLS-03 — DNS hostname mismatch:** strict verification must reject a certificate whose chain is trusted but whose DNS SAN does not match the configured host. Repeat at the cancellation-socket layer; no rejectUnauthorized=false workaround is permitted.
- **TLS-04 — TLS refusal / plaintext fallback:** the endpoint that refuses TLS must cause connection or cancellation failure. Assert that no PostgreSQL StartupMessage or CancelRequest is sent over plaintext after TLS refusal. For Postgres.js, use a verified mode such as ssl: 'verify-full'; do not treat require as certificate verification. For PostgreJS, set requireSSL: true together with verification-preserving Node TLS options.
- **TLS-05 — IP SAN:** when connecting by IP literal, the certificate must contain the matching IP subjectAltName and verification must succeed; a different IP SAN must fail. If the exact driver/runtime combination cannot demonstrate this for both primary and cancellation sockets, the approved endpoint policy must prohibit IP-literal database hosts.
- **CANCEL-01 — active query:** abort after the backend has begun the query; observe cancellation dispatch separately from original-query settlement; assert server-side cancellation evidence.
- **CANCEL-02 — completion race:** allow the original query to finish immediately before cancellation dispatch; ensure the adapter still awaits the original terminal result and does not misclassify a late/no-effect CancelRequest as proof of cancellation.
- **CANCEL-03 — Pool exclusivity:** run a cancellation-bearing query with concurrent work requested; prove that the target cancellation cannot affect another caller's statement. For PostgreJS, retain its existing Pool/pipelining regression as baseline; add the equivalent INFINYX adapter concurrency test.
- **CANCEL-04 — release and reuse:** do not release the checked-out client until the original query has settled and any required transaction cleanup has completed. Verify a subsequent query succeeds on a healthy client; deliberately inject transport/protocol failure and verify the client is destroyed rather than returned idle.
- **CANCEL-05 — transaction cleanup:** cancel inside an explicit transaction, await the terminal query result, then verify the transaction is rolled back or the client is discarded before Pool release. Do not infer connection health from transaction state.
- **CANCEL-06 — observability and secrecy:** ensure connection strings, passwords, private-key material, certificate contents, backend secret keys, and raw tokens are absent from logs and retained CI artifacts.

**Candidate-specific configuration gates**

- Postgres.js v4.2.0: the upstream cancellation-over-TLS test using ssl: 'require' is a transport-negotiation baseline only. INFINYX acceptance requires a verified mode such as ssl: 'verify-full', trusted CA configuration, hostname validation, and explicit proof that TLS refusal cannot trigger plaintext fallback.
- PostgreJS v3.17.1: its upstream cancellation tests do not configure TLS. Acceptance requires a new combined cancellation-over-TLS test, requireSSL: true, trusted CA and hostname verification, and proof that a TLS refusal cannot trigger plaintext fallback.
- Both candidates: reject caller-supplied rejectUnauthorized: false in the production configuration policy. Test the exact pinned release and resolved transitive graph; do not rely on mutable latest documentation or source from another version.

**Acceptance rule**

A candidate remains NOT VALIDATED if any required TLS, cancellation, race, transaction, Pool, or secrecy case is missing, skipped without an approved rationale, or lacks retained evidence. Passing upstream tests alone is insufficient. Driver selection requires a separate explicit decision after the complete matrix is run against the repository adapter and exact CI environment.

### 6.5 Candidate fit against the same PostgreSQL 16 fixture — source-based assessment

This is a read-only compatibility assessment of the two previously researched pinned candidates against the repository's existing PostgreSQL 16 CI service. It is not a live execution, driver selection, dependency approval, or claim that either candidate has passed the repository test matrix.

**Common PostgreSQL 16 protocol fit**

Both candidates use PostgreSQL's protocol-level CancelRequest mechanism for an active backend query. PostgreSQL 16 supports this protocol: the cancellation request is sent on a separate connection and identifies the target backend using its process ID and secret key. The server closes the cancellation connection and does not send a direct success acknowledgement. Therefore, for either driver:

- the same PostgreSQL 16 server can be used as the target for a candidate-specific cancellation test;
- the test must retain and await the original query's result independently of cancellation dispatch;
- a cancellation socket closing, a dispatch Promise resolving, or an HTTP AbortError is not proof that the server stopped the target statement;
- if the original statement wins the race and finishes first, the CancelRequest may have no effect;
- server-side observation and original-query terminal outcome are both required.

This establishes wire-protocol compatibility, not driver lifecycle correctness. Run candidates in isolated test processes or isolated databases/roles so a candidate's pool, credentials, or outstanding work cannot contaminate the other's test.

**Postgres.js v4.2.0**

- Repository runtime fit: package is ESM and requires Node.js >=18; INFINYX is ESM and declares Node.js >=22.12.0, so the declared engine ranges overlap.
- Cancellation API: the exact tagged source exposes query-level `.signal(AbortSignal)` and `.cancel()`. The driver's cancellation path opens a separate socket to the selected host/port, negotiates TLS using the same options, sends the CancelRequest, closes the cancellation socket, and settles the cancellation-dispatch operation independently from the original query Promise.
- Pool/pipeline qualification: the driver supports pipelining. Its documentation and source history identify races where a CancelRequest can reach a backend after the target statement has finished and affect another query that is then current on the same connection. The project harness must explicitly exercise same-connection queued/pipelined work and prove another caller's statement cannot be canceled. Do not infer safety from a simple single-query test.
- Timeout qualification: `cancel_timeout` bounds how long the driver waits for a canceled query's response; if the server does not answer, the driver destroys the connection and reports an unknown cancellation outcome. This is a driver-level safety setting, not an approved Resolver timeout budget. No value is selected here.
- Upstream evidence: the v4.2.0 upstream suite includes a cancellation-over-TLS test and checks SSLRequest negotiation on both the primary and cancellation sockets, but configures `ssl: 'require'`. That proves TLS transport negotiation in that fixture, not CA trust or hostname verification. INFINYX must still run TLS-01 through TLS-05 with strict verification.
- Integration shape: the driver's tagged Query object is Promise-like and can be retained while attaching a signal. A future adapter can keep the original Promise as the settlement authority, but it must own the connection/pool concurrency boundary and transaction cleanup.

**PostgreJS v3.17.1**

- Repository runtime fit: package requires Node.js >=22.0; INFINYX's declared Node.js >=22.12.0 satisfies that minimum. The package is ESM. Its inspected package metadata lists eight runtime dependencies, so a separate exact test-only lockfile and dependency audit are required.
- Cancellation API: the exact tagged implementation accepts an AbortSignal and routes active-query cancellation through an out-of-band CancelRequest connection. Its wrapper waits for the original query Promise to settle before reporting the abort outcome; cancellation-dispatch failure does not replace the original query's terminal result.
- Pool/pipeline qualification: the exact source makes signal-bearing Pool operations use an exclusive connection path rather than the shared pipelined path. Its upstream tests cover active query cancellation, already-aborted signals, listener cleanup, connection reuse, and Pool cancellation with pipelining requested. This is useful upstream evidence, but the INFINYX adapter must still verify caller isolation, exact-once release, transaction cleanup, and behavior with its own Pool lifecycle.
- TLS qualification: the exact upstream cancellation test suite does not configure TLS. TLS negotiation is covered in a separate suite, not combined with cancellation. The tagged socket implementation uses the same configured socket/TLS path for the cancellation connection, and the package offers a fail-closed `requireSSL: true` option. Nevertheless, cancellation-over-TLS, CA validation, hostname/IP SAN behavior, and no-plaintext-fallback must be proven in the INFINYX fixture; they are not established by separate upstream tests.
- Integration shape: the AbortSignal interface is closer to the current adapter's signal propagation than the Postgres.js query-level method, but the Pool's exclusive cancellation path and dependency graph still need exact pinned integration tests.

**Comparison for the proposed PostgreSQL 16 harness**

| Requirement | Postgres.js 4.2.0 | PostgreJS 3.17.1 |
|---|---|---|
| Node.js >=22.12 compatibility by declared engine | Yes | Yes |
| PostgreSQL protocol CancelRequest | Yes, separate socket | Yes, separate socket |
| AbortSignal surface | Query-level `.signal(signal)` | Driver operation / Pool AbortSignal integration |
| Original query settlement must be awaited | Yes | Yes, wrapper explicitly awaits it |
| Upstream cancellation tests | Yes | Yes |
| Upstream cancellation + TLS test | Yes; transport-only `ssl: 'require'` coverage | No combined cancellation/TLS test found |
| Upstream Pool cancellation / concurrency evidence | Pipeline race remains a required project test | Exclusive signal-bearing Pool path and regression tests |
| TLS trust + hostname verification proven by cancellation tests | No | No |
| Full INFINYX adapter and transaction lifecycle proven | No | No |
| Runtime dependency graph | Zero runtime dependencies reported for pinned package | Eight runtime dependencies reported for pinned package |

**Recommended order of evaluation, not driver selection**

1. Use the same PostgreSQL 16 TLS fixture and the same test data/observer role for each candidate, but run each in a separate process with its own exact lockfile and isolated database role.
2. Run the transport/TLS cases first. A candidate that cannot demonstrate strict TLS and no plaintext fallback on both sockets is disqualified before query-cancellation lifecycle testing.
3. Run active cancellation, completion race, concurrent caller isolation, transaction rollback, healthy connection reuse, broken connection destruction, and secrecy tests.
4. Compare retained evidence, not feature descriptions. Prefer no driver if either candidate cannot meet every mandatory gate.
5. Keep the existing `pg@8.16.3` adapter baseline unchanged; it is not silently replaced by either candidate.

**Decision:** PostgreSQL 16 is a viable common test-server target for both candidates at the protocol level. Postgres.js has stronger upstream cancellation-over-TLS transport evidence but still lacks proof of strict certificate verification and has a pipeline-race gate. PostgreJS has stronger AbortSignal/Pool lifecycle evidence but lacks an upstream combined cancellation-over-TLS test and has a larger dependency graph. Neither candidate currently wins; both remain NOT VALIDATED for INFINYX.

### 6.6 Exact candidate API shape and PostgreSQL observer permissions — source/docs cross-check

This section narrows the proposed test harness to the public API shapes documented for the pinned candidates. It does not execute the harness or select a driver.

**Postgres.js v4.2.0 — reserved physical connection**

The upstream documentation describes `await sql.reserve()` as obtaining a client bound to one physical connection, and `reserved.release()` as returning that connection to the pool. The tagged v4.2.0 query source exposes `.signal(signal)` on a Query object. The test should therefore:

1. Create a client with strict certificate verification and pool size constrained for deterministic ownership.
2. Reserve one connection and issue `SELECT pg_backend_pid()` through that reserved client.
3. Start the marked long-running query through the same reserved client and attach the caller's AbortSignal to that Query.
4. Trigger abort only after the observer confirms the marked backend query is active.
5. Await the original Query Promise to its terminal outcome before calling `reserved.release()`.
6. Run a subsequent query through the same reserved client or pool and verify that the connection is healthy and not carrying a prior caller's work.

The harness must not infer that the cancellation operation itself settled the SQL query. The original Query Promise is the settlement authority. Any cancellation dispatch result is supporting evidence only.

**PostgreJS v3.17.1 — explicitly acquired Pool connection**

The official API documents `new Pool(config)`, `pool.acquire()`, and `pool.release(connection)`; the connection API documents `connection.query(sql, { signal })`. The test should therefore:

1. Create a Pool with strict TLS verification and deterministic capacity.
2. Acquire one connection and issue `SELECT pg_backend_pid()` on that connection.
3. Start the marked long-running query on the same connection with the AbortSignal in QueryOptions.
4. Trigger abort only after the observer confirms the marked backend query is active.
5. Await the original `connection.query()` Promise to settle, inspect its abort reason and database-error cause where present, and only then return the connection with `pool.release(connection)` or the documented equivalent `connection.close()`.
6. Acquire again and prove connection reuse is safe; separately prove an unhealthy connection is discarded rather than returned as reusable.

The explicit acquire/release API gives the test a clear ownership boundary. It does not remove the need to test cancellation races, transaction cleanup, and concurrent callers.

**PostgreSQL 16 observer permissions**

The PostgreSQL 16 monitoring documentation states that ordinary roles can see detailed activity for sessions belonging to their own role membership; superusers and members of `pg_read_all_stats` can see details for all sessions. The fixture should use the same dedicated test role for the target connection and observer connection, then verify that the observer can read the target's `pid`, `state`, `query`, and application marker without granting broad monitoring privileges. Do not make the CI test role a superuser merely to simplify observation.

The observer must use a separate connection and issue each poll outside a long-lived transaction so it does not reuse a stale statistics snapshot. The test should confirm that the target backend is active with the expected marker before abort, then observe the target statement leave the active state and independently await the original query's terminal result. SQLSTATE `57014` is expected only when the server actually processes the cancellation; if the query wins the completion race, the test must record that race rather than falsely count it as a cancellation pass.

**TLS evidence boundary**

A successful query over TLS on the primary connection does not by itself prove the short-lived CancelRequest connection also negotiated TLS. For Postgres.js, upstream v4.2.0 tests inspect SSLRequest negotiation on both sockets but use `ssl: 'require'`, not strict certificate verification. For PostgreJS, upstream cancellation tests and TLS negotiation tests are separate. The INFINYX fixture must therefore retain independent evidence for the primary and cancellation socket paths and must reject any plaintext fallback. Where the ephemeral cancellation socket cannot be directly inspected through server-side statistics, use a controlled protocol-observing proxy/fixture and document precisely what it proves.

**Readiness update:** the API call shapes and same-role `pg_stat_activity` observer approach are now grounded in upstream documentation. The TLS fixture, live cancellation, cancellation-socket instrumentation, completion race, transaction cleanup, Pool reuse, and CI execution remain NOT RUN / NOT VALIDATED. No source code, dependency manifest, lockfile, workflow, application runtime setting, or production adapter has been changed by this section.

### 6.10 Staged candidate experiment plan — execution gates and evidence

This section turns the candidate comparison into a bounded experiment sequence. It is a test plan only; it does not authorize dependency, source, or CI changes.

**Stage 0 — reproducible test-only installation**

Run each candidate in a separate isolated test directory with its own manifest and lockfile:

- Candidate A: exact `postgres@4.2.0`.
- Candidate B: exact `postgrejs@3.17.1`.
- Pin the Node version to the repository's supported Node 22 line and record the exact patch version.
- Generate and commit only the test-only lockfiles if a later implementation step is explicitly authorized.
- Retain the full resolved dependency tree as CI evidence; do not install either package into application runtime dependencies.
- Verify package import, Pool construction, exclusive connection acquisition, and clean shutdown before attempting cancellation.

**Stage 1 — minimal live PostgreSQL 16 smoke test**

Use the existing PostgreSQL 16 service and a dedicated test role. For each candidate:

1. Acquire one exclusive connection using the documented candidate API.
2. Execute `SELECT pg_backend_pid()` and retain the PID.
3. Execute a short marked query and verify its result.
4. Release the connection exactly once.
5. Acquire again and verify the Pool remains usable.

This stage validates the basic adapter shape only. It does not test TLS, cancellation, transaction recovery, or strict security acceptance.

**Stage 2 — active cancellation and caller isolation**

Use a unique marker in a deliberately long-running test query. A separate observer connection, using the same dedicated test role, polls `pg_stat_activity` until the target PID and marker are visible as active. Only then abort the caller's signal.

Required evidence:

- The observer confirms the target query was active before abort.
- The cancellation request is attempted for the exact operation/connection.
- The original query Promise reaches a terminal result before the connection is released.
- The observer confirms the marked operation is no longer active.
- If PostgreSQL processed cancellation, record SQLSTATE `57014`; do not require that code for a completion-before-cancel race.
- A second concurrent caller's query remains unaffected.
- The connection is either proven reusable after cleanup or explicitly destroyed.

Do not infer success solely from an AbortError, a resolved cancellation-dispatch callback, elapsed time, or a successful subsequent query on a different connection.

**Stage 3 — transaction and race safety**

Test cancellation:
- before Pool acquisition completes;
- after acquisition but before query submission;
- while the marked query is active;
- immediately after the original query completes;
- inside an explicit transaction;
- while another caller is executing concurrently.

For an explicit transaction, await the original query terminal result, then rollback under exclusive ownership. If transaction or connection state cannot be established, destroy the connection rather than returning it to the Pool.

**Stage 4 — strict TLS and cancellation socket**

Use the isolated TLS PostgreSQL fixture described in Section 6.4. Verify:
- trusted CA + matching DNS SAN succeeds;
- untrusted CA fails closed;
- trusted certificate with wrong DNS SAN fails;
- server refusing TLS does not cause plaintext fallback;
- matching IP SAN works, and mismatching IP SAN fails if IP-literal hosts are supported;
- both primary and cancellation socket paths negotiate TLS and preserve certificate verification.

A successful primary TLS query is not evidence that the separate cancellation socket is also protected. If the harness cannot directly observe the cancellation socket, use a protocol-observing proxy/fixture or leave this acceptance item NOT VALIDATED.

**Stage 5 — decision record**

A candidate can be recommended only if all required stages pass on the exact pinned version and complete dependency graph, with retained logs and test artifacts that contain no secrets. Compare:
- cancellation correctness and caller isolation;
- TLS verification on both sockets;
- transaction recovery;
- connection reuse/destroy behavior;
- dependency footprint and maintenance surface;
- API clarity and adapter complexity;
- reproducibility across supported CI environments.

A failure or missing evidence in a mandatory stage means NOT VALIDATED, not a conditional pass. If both candidates pass, select only through a separate explicit decision. If neither passes, retain the current non-cancellable query adapter and keep the cancellation design unimplemented.

**Execution boundary**

No stage in this section has been run. No dependency manifest/lockfile, fixture, test script, CI workflow, production source, or runtime setting was changed. No numeric production timeout was introduced. No driver is selected.

### 6.9 Candidate-driver fit against the proposed port — design comparison

This comparison maps the proposed driver-neutral port to the exact candidate API shapes reviewed in Sections 2.18–2.19 and 6.5–6.6. It is not a driver selection or implementation authorization.

**Port-to-driver mapping**

| Port responsibility | Postgres.js 4.2.0 | PostgreJS 3.17.1 |
|---|---|---|
| Acquire an exclusive physical connection | `await sql.reserve()` | `await pool.acquire()` |
| Execute on that connection | Reserved SQL client/tag | Acquired connection's `query()` |
| Supply caller cancellation | Query builder's `.signal(signal)` | Query options `{ signal }` |
| Retain original operation outcome | Await the returned query Promise | Await the returned query Promise; cancellation error may carry server error as cause |
| Release after settlement | `reserved.release()` | `pool.release(connection)` |
| Isolate signal-bearing work from shared Pool pipeline | Reserved connection provides an exclusive connection; project-specific race tests still required | Source/docs describe exclusive connection handling for signal-bearing Pool operations; project-specific race tests still required |
| Prove cancellation dispatch succeeded | Driver cancellation lifecycle does not make dispatch equivalent to settlement; inspect exact version behavior and original Promise | AbortSignal helper requests out-of-band cancellation and awaits original query; dispatch failure must still be distinguished from query settlement |
| Strict TLS on primary and cancel sockets | Node TLS options and `verify-full` path; upstream cancel TLS test only used `ssl: 'require'` | Node TLS options plus `requireSSL: true`; upstream cancellation and TLS suites are separate |

**Assessment**

- Both candidate APIs can be wrapped behind the proposed public port without exposing driver types to the Resolver or HTTP layer.
- Both can bind a single operation to an exclusive connection, which is essential to prevent cancellation from affecting another caller's query.
- Postgres.js has the smaller runtime dependency footprint and a documented reserve/query-signal/release shape. Its cancellation behavior with this repository's transaction and Pool lifecycle remains unverified.
- PostgreJS has an AbortSignal-oriented query API and upstream tests for cancellation and connection reuse, with source-level exclusive handling for signal-bearing Pool work. Its larger runtime dependency graph and combined strict-TLS/cancellation behavior remain unverified.
- Neither candidate has passed the repository-specific strict certificate validation, cancellation-socket instrumentation, completion-race, transaction cleanup, or full Pool reuse matrix.
- The existing application runtime does not declare either driver. Candidate fit does not authorize adding either to application dependencies.

**Preferred contract refinement**

Keep the public port driver-neutral and minimal:

- Accept `issuer`, `subject`, and an optional `AbortSignal`.
- Return only a mapped principal or explicit unmapped result.
- Reject on caller cancellation and operational failure; use distinct internal error types so the API boundary can distinguish caller abort from service failure.
- Keep acquire, query handle, cancel dispatch, settlement, transaction state, and release/destroy private to the infrastructure adapter.

Do not put driver-shaped `cancel()`, Query handles, backend PID, Pool connection, or release methods on the public port. Those are implementation details and would couple the host identity boundary to one driver.

**Decision:** no winner. The two candidates are interface-compatible at the conceptual level, but not yet evidence-equivalent. Driver selection remains blocked on the executable test plan in Section 6.2 and the repository-specific CI extension in Section 6.4.

**Readiness:** comparison only. No package, source, tests, lockfile, CI workflow, runtime configuration, or production adapter changed. No candidate selected; no acceptance test executed.

### 6.8 Driver-neutral TypeScript port proposal — design only, not implementation

This section proposes a narrow contract between the identity directory and an infrastructure-owned cancellable database adapter. It is not approved implementation code and does not change repository source.

**Design goals**

- The caller supplies only the trusted issuer, subject, and optional AbortSignal.
- The adapter owns Pool acquisition, driver Query handles, cancellation dispatch, original-query settlement, transaction cleanup, and release/destroy.
- The caller receives only a mapped principal identifier or an explicit unmapped result.
- Cancellation is not represented as an identity denial or an operational outage.
- Driver-specific types never appear in the API, Resolver, or core layers.

**Proposed port shape**

```ts
export type PrincipalLookupResult =
  | { readonly kind: "mapped"; readonly principalId: string }
  | { readonly kind: "unmapped" };

export interface CancellableHostPrincipalDirectory {
  resolvePrincipalId(
    issuer: string,
    subject: string,
    options?: { readonly signal?: AbortSignal }
  ): Promise<PrincipalLookupResult>;
}
```

The discriminated result makes an absent mapping explicit. Operational failures should reject the Promise and be translated to the already-approved HTTP 503 behavior at the API boundary. Caller cancellation should reject with the caller's abort reason (or a normalized cancellation error) and must not be translated to 403 or 503 when the request has disconnected.

**Infrastructure-only execution seam**

The driver-specific implementation may use a private internal operation record. The following is conceptual pseudocode, not a public port:

```ts
interface ActiveDatabaseOperation {
  readonly backendPid: number;
  readonly queryHandle: unknown; // exact driver-specific object, private to adapter
  readonly settled: Promise<unknown>;
}

interface OwnedConnection {
  readonly query: (operation: unknown) => Promise<unknown>;
  readonly cancel: (operation: ActiveDatabaseOperation) => Promise<void>;
  readonly rollbackIfNeeded: () => Promise<void>;
  readonly release: () => void;
  readonly destroy: (error?: Error) => void;
}
```

The actual adapter must not treat `cancel()` resolving as proof that PostgreSQL stopped the query. It must always await `settled`. It must not expose `unknown`, Pool clients, Query handles, or release methods through the public directory port. A candidate whose cancellation API cannot report dispatch failure may still be usable only if the original query outcome and connection health can be established independently.

**Error and cancellation semantics**

| Condition | Port behavior | HTTP boundary |
|---|---|---|
| Exactly one active mapping | `{ kind: "mapped", principalId }` | Continue identity response |
| No mapping / invalid directory row | `{ kind: "unmapped" }` | 403 |
| Resolver/database unavailable or operational failure | Reject with operational error | 503 |
| Caller abort before acquire or before query starts | Reject as cancellation; start no SQL | No response after disconnect |
| Caller abort during active query | Request cancellation, await original settlement and cleanup, then reject as cancellation | No response after disconnect |
| Cancellation/cleanup leaves connection state uncertain | Destroy connection; reject | No response after disconnect if caller aborted |

Do not use a generic `undefined` result for both unmapped identity and cancellation. Do not silently convert driver errors into an unmapped result. Do not return a connection to the Pool while the original query is pending or transaction state is uncertain.

**Open design decisions before implementation**

1. Whether the public port returns the discriminated result above or retains `string | undefined` and uses a dedicated cancellation error. The discriminated result is preferred for clarity, but requires coordinated updates to existing tests and adapter callers.
2. The exact cancellation error shape and whether the caller's original `signal.reason` is preserved as the rejection value or as `cause`.
3. Whether a canceled statement always triggers explicit rollback when inside a transaction, or whether the adapter destroys the connection whenever transaction state cannot be proven.
4. The selected driver, exact pinned version, complete test-only dependency graph, and TLS policy.
5. The production timeout budget. No numeric value is proposed here.

**Compatibility constraint**

The existing `HostPrincipalDirectory` contract currently returns `Promise<string | undefined>`. This proposal must not silently replace it. A future implementation must either introduce the new port as a separate interface and adapt it at a narrow boundary, or explicitly version and migrate the existing contract with matching tests. No production wiring is authorized by this document.

**Readiness:** proposed contract only. No TypeScript source, tests, dependencies, lockfiles, CI workflows, runtime configuration, or production adapter were changed. No driver selected; no cancellation or TLS acceptance test executed.

### 6.7 Exact INFINYX adapter seam and executable test ordering — repository-source review

This section is based on the exact implementation-branch source read at this review. It does not change or authorize changes to that source.

**Current repository seam**

- `PostgresQueryable.query(text, values?)` returns only a Promise of rows. It does not expose a checked-out Pool client, backend PID, driver Query object, cancellation operation, transaction state, or release/destroy lifecycle.
- `PostgresHostPrincipalDirectory.resolvePrincipalId(issuer, subject, signal?)` checks the signal before and after the database Promise. The comment in the implementation explicitly records that the signal cannot interrupt an in-flight query through the current port.
- `createHostIdentityResolver` passes the signal through to the directory and rejects a late result.
- `/api/identity` creates an AbortController for the HTTP request/response lifecycle and passes its signal to the resolver. It suppresses a response after disconnect and maps a non-cancellation resolver failure to 503.
- The current live PostgreSQL test constructs a node-postgres Pool with max 2 and verifies identity lookup, exact issuer/subject matching, diagnostics grant and revocation. It does not obtain a checked-out client or inspect backend activity.
- `PostgresDiagnosticsAuthorizer` also uses the query-only port, but its catch currently returns an authorization denial on database errors. This is a separate error-mapping behavior and must not be changed incidentally as part of identity-query cancellation work.

**Architectural consequence**

Do not widen `PostgresQueryable` to pretend that its Promise-only `query()` can cancel active work. Keep it as the simple query port for existing ordinary queries. If active cancellation is approved later, add a separate infrastructure-owned cancellable identity-directory adapter/port whose operation owns all of the following as one lifecycle:

1. Acquire one exclusive physical Pool connection.
2. Record the target backend PID on that exact connection.
3. Submit the target Query through that same connection and retain the driver's exact Query/operation handle.
4. Register the caller AbortSignal before the operation can become active; handle already-aborted and abort-during-acquire cases without starting SQL.
5. On abort, request cancellation for only the retained operation; do not treat dispatch as query completion.
6. Await the original query's terminal outcome, including SQLSTATE `57014` when PostgreSQL processes cancellation.
7. Establish transaction state and either rollback under exclusive ownership or destroy the connection when safe state cannot be proven.
8. Release or destroy the checked-out connection exactly once.
9. Remove AbortSignal listeners and redact all driver/backend secrets from logs.

The driver-specific Query object and Pool client must remain inside this infrastructure adapter. They must not leak into `HostPrincipalResolver`, the HTTP layer, or core authorization contracts.

**Deterministic test order for either candidate**

| Order | Test | Required observable assertion |
|---|---|---|
| 1 | Already-aborted signal | No backend query starts; no connection leaks |
| 2 | Abort while waiting for Pool acquisition | Once acquired, no target SQL starts; connection is returned or discarded exactly once |
| 3 | Active query cancellation | Observer sees exact PID + unique marker active before abort; original query settles; server no longer reports marker active |
| 4 | Completion-before-cancel race | Original successful result is preserved; cancellation is not misreported as a guaranteed server stop |
| 5 | Concurrent callers | Aborting caller A never cancels caller B's query, including with Pool capacity 1 and capacity >1 |
| 6 | Cancellation in explicit transaction | Original query settles first; transaction is rolled back or connection destroyed before release |
| 7 | Reuse after cancellation | Next borrower runs a distinct query successfully and observes no residual transaction/work |
| 8 | Connection/protocol failure | Client is destroyed, not returned as healthy; release/destroy happens once |
| 9 | Signal listener cleanup | Repeated operations do not accumulate listeners or trigger later cancellation |
| 10 | Secret redaction | Logs and CI artifacts contain no password, connection URI, TLS private key, CancelRequest secret key, or bearer token |

The active-query test must use a unique SQL marker, not rely on timing alone. The observer should confirm both the backend PID and marker before aborting. Use a test-side bounded wait only to prevent a hung CI job; it is not a production Resolver timeout policy. Polling should be on a separate observer connection and outside a long-lived transaction.

**Non-goals and boundaries**

- This work does not change `PostgresDiagnosticsAuthorizer` error mapping.
- It does not wire a production Pool into `src/server.ts`.
- It does not choose Postgres.js or PostgreJS, add a package, change the lockfile, or edit CI.
- It does not set a production query/Resolver timeout.
- It does not enable any protected route or runtime identity capability.

**Readiness:** the current adapter seam and exact code limitation are confirmed from repository source. The separate cancellable adapter is a proposed design only. Every test in the ordering table remains NOT RUN for both candidate drivers in INFINYX.

### 6.4 Minimum CI extension proposal — design only, not authorized

This section proposes the smallest separable harness that could execute the missing cases identified in 6.3. It is not a workflow patch, implementation authorization, or driver selection. No workflow, Dockerfile, test fixture, dependency, or application code is changed by this document revision.

**A. Preserve the existing job as the control path**

- Keep the current PostgreSQL 16 service and its existing migration, SQL constraints, and live adapter tests unchanged as the non-TLS baseline.
- Do not silently change the existing plaintext fixture into a TLS fixture: that would alter the meaning and coverage of the established adapter integration test.
- Continue to label the existing 5-second pool/query settings as test-only values; they do not establish the Resolver timeout budget.

**B. Add an isolated TLS fixture only after ephemeral certificates exist**

The current GitHub Actions `services.postgres` container starts before workflow steps. A certificate generated in a later step therefore cannot simply be mounted into that already-started service. The minimum practical design is a second PostgreSQL 16 container started explicitly by a job step after generating the test CA and server credentials:

1. Generate an ephemeral CA and a short-lived server key/certificate under `$RUNNER_TEMP`. Include a DNS SAN for the chosen test hostname and an IP SAN for the chosen loopback address. Generate a second trusted certificate with a deliberately different DNS SAN for the hostname-mismatch case.
2. Keep private keys outside the repository and outside uploaded artifacts. Set restrictive permissions and arrange container ownership/permissions for PostgreSQL's private-key checks. Remove the fixture directory in an unconditional cleanup step.
3. Start a separate `postgres:16` container with the certificate directory mounted read-only, PostgreSQL SSL enabled, and an explicit `pg_hba.conf` that accepts the intended TLS test role over TLS and rejects non-TLS host connections. Use a distinct loopback port so the existing service remains untouched.
4. Wait for readiness using `pg_isready`, then connect with a test-only role/database. Do not reuse production credentials or alter application runtime configuration.
5. Export only the public CA certificate to the test process. Never copy the private CA key or server private key into repository files or CI artifacts.

The exact Docker invocation, ownership handling, PostgreSQL configuration, host-name mapping, and cleanup commands must be validated on the selected GitHub-hosted Ubuntu runner before this proposal can become an executable workflow change. The workflow currently has no TLS container fixture, so this section does not claim that these steps have already run successfully.

**C. Execute the candidate TLS checks against the isolated endpoint**

- Trusted CA + matching DNS SAN: establish the primary connection using strict certificate and hostname verification.
- Trusted CA + wrong DNS SAN: map a deliberately different hostname to the same loopback endpoint and assert hostname verification fails.
- IP SAN: connect by the matching loopback IP and then by a different loopback IP; require the matching SAN to succeed and the mismatch to fail. If the hosted runner's port mapping does not reliably support the second loopback address, use a dedicated local listener/container network and record the exact topology rather than weakening verification.
- TLS refusal / plaintext fallback: use the existing plain-only PostgreSQL service as the negative endpoint and assert the candidate's strict TLS configuration fails rather than falling back to plaintext.
- Cancellation socket: run a real long query through the candidate driver and instrument the TLS fixture so the test can establish that both the primary connection and the separate cancellation connection negotiated TLS. A successful primary handshake alone does not satisfy this test.

A trusted/untrusted CA check on the primary socket does not by itself prove how a separate cancellation socket handles certificate validation. The cancellation connection must be observed independently. The proposed single-server fixture can prove TLS negotiation on both sockets and certificate validation for the configured shared trust policy; independently presenting a different certificate only to the cancellation socket requires a controllable proxy or equivalent test harness and remains a separate advanced case.

**D. Prove cancellation at the database, not just at the client**

- Check out one dedicated client for the long-running query and capture its backend PID using that same client.
- Use a separate observer connection to inspect `pg_stat_activity` for that PID while the query is running. Confirm the observer role can see the target session and record the minimum fields needed (PID, state, and a test marker); do not collect backend secret keys or unrelated query text.
- Abort the request, observe the driver's cancellation dispatch separately, and await the original query's terminal result. Where PostgreSQL reports query cancellation, assert SQLSTATE `57014`; do not treat an AbortError or a cancellation-dispatch callback alone as proof that the server stopped the query.
- Poll the observer with a bounded test deadline and assert the target statement is no longer active. The test deadline is a harness guard, not a production Resolver timeout.
- Verify completion-race behavior, concurrent callers, transaction rollback/discard, and exactly-once Pool release as separate tests. Never release the checked-out client from the cancellation-dispatch callback.

The current ephemeral CI database user may be able to inspect its own session through `pg_stat_activity`, but the repository has no such observer test today. Visibility, permissions, and the exact observation query must be proven in the harness; this document does not assume them.

**E. Keep the driver evaluation symmetric and reproducible**

- Run each candidate in a separate test-only driver environment with an exact version and complete resolved dependency lock. Do not add either driver to application runtime dependencies as part of this test proposal.
- Record Node.js, npm, PostgreSQL, OS, exact driver and transitive versions, TLS options with secrets redacted, and per-test evidence.
- Keep the candidate-specific configuration gates in section 6.2: Postgres.js requires strict `verify-full` behavior; PostgreJS requires `requireSSL: true` together with verification-preserving TLS options. Reject `rejectUnauthorized: false`.
- Initially run the new TLS/cancellation harness on Ubuntu, where the current PostgreSQL integration job already runs. A three-OS PostgreSQL matrix is a later expansion, not an assumption about current coverage.

**Minimum change boundary if separately authorized later**

A future implementation proposal would be limited to: (1) a test-only TLS fixture script or equivalent checked-in harness, (2) a test-only dependency manifest/lockfile for the selected candidate, (3) a dedicated cancellation integration test, and (4) a narrowly scoped CI step/job with cleanup and evidence retention. It must not wire the candidate into `src/server.ts`, change production database configuration, alter route activation, or modify unrelated CI jobs without separate explicit authorization.

**Readiness decision**

The existing CI can be reused for the non-TLS baseline and current adapter tests. The TLS container, certificate generation, cancellation-socket instrumentation, backend observation, Query lifecycle, Pool concurrency/reuse, and transaction cleanup are new test infrastructure. Until those fixtures and tests exist and run against an exact pinned candidate, every cancellation/TLS acceptance item remains NOT VALIDATED and no driver is selected.

### 6.3 Existing CI infrastructure fit — read-only assessment (v1.13)

This section records what the current repository workflow can and cannot execute for section 6.2. It is based on the implementation-branch snapshot inspected for this revision. It is not a test run and does not change CI.

**Observed infrastructure**

- The PostgreSQL integration job runs on `ubuntu-latest` with service image `postgres:16`, exposes port `5432`, and configures database/user/password as `infinyx_test`. The service health check is `pg_isready`.
- The same job installs Node.js 22, runs `npm ci` and `npm run build`, then installs `pg@8.16.3` ephemerally under `$RUNNER_TEMP/pg-driver` and symlinks that package into root `node_modules`. The root application manifest and lockfile do not declare this driver.
- The migration and SQL integration script run using a `DATABASE_URL` whose host is `localhost:5432` and which contains no TLS parameters. The workflow does not configure a CA, server certificate, DNS name, IP SAN, TLS-refusal endpoint, or TLS-required PostgreSQL service.
- The live adapter test creates a `pg.Pool` with `max: 2` and 5-second `connectionTimeoutMillis`, `idleTimeoutMillis`, `statement_timeout`, and `query_timeout` values. These are test-fixture settings for this existing adapter test only; they are not an approved Resolver timeout budget.
- The live test seeds and removes one principal, external identity, and grant. It verifies exact issuer/subject resolution, case-sensitive and issuer mismatch denial, diagnostics authorization, and revocation visibility on the next read. It does not issue a deliberately long-running query, inspect `pg_stat_activity`, capture a backend PID for cancellation, issue CancelRequest, or assert server-side query termination.
- The existing adapter boundary remains `PostgresQueryable.query(text, values?) => Promise`. The test passes a Pool into that query-only interface; it does not check out a PoolClient, retain a driver Query object, call a cancellation API, observe query settlement events, inspect transaction state, or test release/destroy behavior.
- The generic `verify` job runs Node.js 22 on Ubuntu, macOS, and Windows, but the PostgreSQL service is defined only for the separate Ubuntu PostgreSQL job. Therefore the current CI does not establish PostgreSQL adapter behavior across the three-OS matrix.

**Readiness against section 6.2**

| Capability / test group | Existing CI evidence | Readiness |
|---|---|---|
| PostgreSQL live service and schema setup | PostgreSQL 16 service; migration and SQL constraints script | Available |
| Existing adapter lookup / authorization / revocation | Two live TypeScript adapter tests execute against PostgreSQL | Available |
| Node.js runtime evidence | Node.js 22 in PostgreSQL job; generic runtime summary records Node/npm | Available, exact patch version is runner-resolved |
| Three-OS PostgreSQL cancellation matrix | PostgreSQL service is only in Ubuntu job | Not available |
| TLS-01 trusted CA + DNS SAN | Current service and URL have no TLS fixture or certificate setup | Not available |
| TLS-02 untrusted CA; TLS-03 hostname mismatch; TLS-05 IP SAN | No CA generation, certificate fixtures, SAN endpoints, or TLS assertions | Not available |
| TLS-04 TLS refusal / no plaintext fallback | No TLS-refusal or plain-only test endpoint; current URL is plaintext | Not available |
| Cancellation socket TLS evidence | No cancellation socket is created or instrumented | Not available |
| CANCEL-01 active query and server-side termination evidence | No long-running cancellation test, backend PID capture, or server-side observation | Not available |
| CANCEL-02 completion/cancel race | No cancellation dispatch or race harness | Not available |
| CANCEL-03 Pool exclusivity / cross-caller isolation | Pool max is 2, but existing tests are sequential and do not test cancellation concurrency | Not available |
| CANCEL-04 release, reuse, and destroy semantics | Pool is closed in teardown; no explicit checked-out-client lifecycle assertions | Not available |
| CANCEL-05 transaction rollback after cancellation | No explicit transaction or cancellation cleanup test | Not available |
| CANCEL-06 log/artifact secrecy for cancellation material | No cancellation credentials, backend keys, TLS fixture, or cancellation artifact path exists in this job | Not exercised |

**What can be reused without changing the workflow**

The existing PostgreSQL service, migration, compiled adapter, and ephemeral test-driver installation are useful starting points for a future integration suite. The existing job can host ordinary PostgreSQL adapter tests, but none of the section 6.2 cancellation/TLS acceptance cases can be marked executable or passed from the current workflow as written. The current two live tests are not evidence of cancellation support.

A future test harness may be able to observe backend activity using PostgreSQL system views, but the current repository tests do not do so and this assessment does not assume or claim that such observation has been validated. Any future observation query must be designed with explicit role privileges and must avoid exposing backend secret material.

**Evidence snapshot**

- Workflow `.github/workflows/ci.yml`: Blob `98ba7e8fd53f5b5063154e63a7caf6fbad600809`.
- Live adapter test `test/postgres/adapter-live.integration.mjs`: Blob `7043031bf90df17ec7fbe48972f24538929d704b`.
- Migration `migrations/0001_identity_authorization.sql`: Blob `35303890e29181b2a4494812a99245396771b081`.
- SQL integration checks `test/postgres/identity-authorization.integration.sql`: Blob `3cfb00c5d4ae01c9df4d12afc103d3e14ad4b82d`.
- Root `package.json`: Blob `8e1fef9110f6d6e2b5ffee70c33182dc658c7f3e`; root `package-lock.json`: Blob `990f1034d83ea72b321a066a6e9835494a7d69b2`.
- Adapter query-only interface `src/api/postgres-identity-authorization.ts`: Blob `2a542681c232cc442aa595afd1f166b35bc7f1b2`.

This assessment is limited to repository configuration and source inspection. It does not claim that TLS, cancellation, Pool lifecycle, transaction cleanup, or cross-platform PostgreSQL behavior has been tested. Driver selection and implementation remain separate decisions.

### 6.1 Pool release semantics — required distinction

Upstream node-postgres Pool documentation requires a checked-out client to be released after its work settles. The documented release callback accepts an optional error; supplying a truthy error instructs the Pool to destroy the client rather than return it to the idle set. This creates two distinct decisions that must not be conflated:

- **Query cancellation result:** SQLSTATE `57014` may represent a server-side statement cancellation while the underlying connection remains protocol-healthy. The project must verify this behavior with the exact native driver and PostgreSQL service before deciding whether a normal release is safe.
- **Connection/protocol failure:** a broken or uncertain client must not be returned as healthy; use the driver's documented destruction path after the original query/callback lifecycle has settled.

The native cancellation callback reports whether libpq encountered an error sending the cancellation request. It is not a completion signal for the original query. Therefore the checked-out client must remain owned by the operation until the original query callback settles, regardless of whether the cancel callback has already returned.

Do not call `release()` from the cancellation callback. Do not release twice. Do not infer that every query error requires destroying a client, or that every `57014` guarantees a reusable client; both decisions require exact-driver integration evidence.

## 7. Error mapping and governance

- Caller disconnect/cancellation: do not send a response to a disconnected caller; do not return a late identity result. A CancelRequest is best-effort; do not claim server-side cancellation merely because the request was dispatched.
- Explicitly unmapped identity: retain 403 behavior.
- Resolver/database operational failure: retain 503 behavior.
- Invalid/missing authentication: retain 401 behavior.
- Missing route scope: retain 403 behavior.

This document does not change the Founder-approved HTTP mapping. It does not set a timeout budget. It does not approve driver dependency declaration, production pool configuration, database role grants, adapter wiring, or protected-route activation.

## 8. Open questions / blockers

- Exact source-level method `Client#cancel(client, query)` exists in `pg@8.16.3`, but is undocumented, untyped in the inspected DefinitelyTyped declaration, lacks pure-JS upstream cancellation tests, and is not safe for TLS as written.
- Official node-postgres documentation supports constructing `pg.native.Pool` and documents checked-out-client release semantics. Supplying an error to the release callback destroys the client; it remains unverified whether a native Pool client that receives SQLSTATE `57014` after `Client#cancel` is safe for ordinary release or must be discarded.
- The promise-based query path does not expose the internal Query object required by that method; a safe adapter shape is not established.
- The current low-level method does not manage cancellation-connection error/close lifecycle.
- The separate `pg-native@3.5.2` API is a research alternative backed by libpq and has an upstream Client cancellation test.
- The exact `pg.native.Client` wrapper converts ordinary connection fields to a libpq connection string, but its SSL serializer does not directly map the standard Node TLS object shape; TLS mode/certificate preservation and no-plaintext-fallback behavior are unresolved. Upstream documents `pg.native.Pool`; however, cancellation through a checked-out Pool client, callback ordering against original query settlement, `57014` client reusability, destruction on transport failure, exact TLS configuration, and this repository's native build/runtime matrix remain unverified.
- `query_timeout` does not send a server CancelRequest; `statement_timeout` is a separate server-side execution policy.
- PostgreSQL does not acknowledge CancelRequest success; cancellation races and pool-client reuse semantics need live integration evidence. Pool release with an error destroys the client; exact policy for a canceled-but-otherwise-healthy native client is unresolved.
- Production database role and least-privilege grants are not defined.
- No production Resolver timeout budget has been supplied.
- The ephemeral CI install pins `pg@8.16.3` but does not retain evidence of the resolved `pg-pool` version under the declared `^3.10.1` range; do not attribute exact Pool-source behavior to the CI run until its dependency graph is captured.
- A test-only driver manifest/lockfile plus `npm ci` and a retained `npm ls --all --json` report is the preferred reproducibility design, but it has not been implemented or approved.
- Protocol CancelRequest is the preferred conceptual baseline over a privileged SQL control connection, but exact driver TLS, dispatch-error visibility, query-settlement ordering, race safety, and Pool reuse remain unverified.
- A successful `pg_cancel_backend(pid)` return confirms signal dispatch only; it does not prove statement termination or transaction/connection reusability. The protocol CancelRequest path provides no direct cancellation acknowledgement at all. The original query's terminal response remains mandatory evidence.
- Connection health and transaction health are separate. A canceled statement inside an explicit transaction can leave the transaction failed even when the transport remains usable; safe Pool reuse requires a verified rollback/transaction cleanup policy or discarding the client.
- Repository inspection confirms `PostgresQueryable` is a query-only Promise interface and cannot perform in-flight cancellation. Preserve it for ordinary queries; any future cancellation capability belongs in a separate infrastructure-owned adapter that retains Pool/query/transaction lifecycle ownership.
- `pg_cancel_backend(pid)` is a documented server capability, not the selected adapter design; no `pg_signal_backend` grant or separate control connection is approved.
- Exact-tag inspection covers `postgres@4.2.0` and `postgrejs@3.17.1`. Both have Node engine ranges compatible on paper with INFINYX `>=22.12.0`; Postgres.js has zero declared runtime dependencies, while PostgreJS declares eight. Exact source/tests show materially different cancellation and Pool exclusivity models. Neither is selected. The source-level TLS audit is recorded in section 2.19; candidate-specific TLS/cancellation integration tests remain unverified.
- The proposed executable TLS/cancellation acceptance sequence is recorded in section 6.2. No candidate has run this repository-specific matrix; no test fixture, test-driver lockfile, workflow, dependency, or runtime code has been added.


## 10. Research references

- Exact Postgres.js v4.2.0 package metadata: https://api.github.com/repos/porsager/postgres/contents/package.json?ref=v4.2.0; exact tag object `c14ce1c8b5702d3df9767177db7cb0ee9353cb16` resolves to commit `757b6c2be80c32674ed649225e282d86d4fca076`.
- Exact Postgres.js v4.2.0 sources: `src/query.js`, `src/connection.js`, `src/index.js`, `types/index.d.ts`, and `README.md` at tag `v4.2.0`: https://github.com/porsager/postgres/tree/v4.2.0. Establishes cancellation, connection serialization, timeout/destroy behavior, TLS option types, and ESM/runtime metadata.
- Exact PostgreJS v3.17.1 package metadata: https://api.github.com/repos/panates/postgrejs/contents/packages/postgrejs/package.json?ref=v3.17.1; exact tag object `5f998f7c371c0fd5969eb832c35664572589c2bb` resolves to commit `f83bbe0d7ed11c5e70f83a4c4974918a21851aaa`.
- Exact PostgreJS v3.17.1 sources/tests: `packages/postgrejs/src/util/abort-signal.ts`, `src/connection/connection.ts`, `src/connection/pool.ts`, `src/interfaces/query-options.ts`, and `test/B-connection/09-cancel.spec.ts` at tag `v3.17.1`: https://github.com/panates/postgrejs/tree/v3.17.1. Establishes AbortSignal semantics, Pool exclusivity, cancellation tests, runtime engine and dependency metadata.
- INFINYX `package.json` at inspected implementation branch: Node.js engine `>=22.12.0`, ESM package; no PostgreSQL runtime driver declared.
- PostgreJS official documentation, **Cancellation & Timeouts**: https://www.postgrejs.com/docs/guides/cancellation. Documents AbortSignal cancellation and waiting for the original query's completion; cancellation remains a best-effort request.
- PostgreJS official documentation, **SSL/TLS & Authentication**: https://www.postgrejs.com/docs/guides/ssl-tls. Documents Node TLS options, CA validation, `requireSSL`, channel binding, and PostgreSQL 17 direct TLS negotiation.
- PostgreJS npm package metadata: https://www.npmjs.com/package/postgrejs. Package identity, published version metadata, engine requirements, and package-authored feature comparison; not independent evidence of repository compatibility.
- node-postgres, **SSL**: https://node-postgres.com/features/ssl. Documents TLS options, direct TLS negotiation, and channel binding for the existing driver family.
- node-postgres, **Native Bindings** (documents `pg.native.Client` and `pg.native.Pool`, native build prerequisites, and behavioral-difference caveat): https://node-postgres.com/features/native
- Exact `pg@8.16.3` source at Git commit `8f8e7315e8f7c1bb01e98fdb41c8c92585510782`: `packages/pg/lib/connection-parameters.js`, `packages/pg/lib/native/client.js`, `packages/pg-pool/index.js`, and `packages/pg-connection-string/index.js` (connection-field and SSL serialization behavior).
- Exact `pg@8.16.3` package metadata at upstream commit `8f8e7315e8f7c1bb01e98fdb41c8c92585510782`: `pg-pool` dependency range is `^3.10.1`; the source snapshot's `packages/pg-pool/package.json` says `3.10.1`. This does not prove the version resolved by the repository's ephemeral CI install.
- Repository PostgreSQL Identity Integration CI run `47236304175`, job `144716232113`, checked out SHA `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`: retained job log confirms `npm install --prefix "$driver_dir" --no-save pg@8.16.3` and reports 14 packages added, but does not record the resolved dependency tree or exact `pg-pool` version.
- Repository workflow file `.github/workflows/ci.yml` at the inspected branch snapshot (Blob `98ba7e8fd53f5b5063154e63a7caf6fbad600809`), root `package.json` (Blob `8e1fef9110f6d6e2b5ffee70c33182dc658c7f3e`), and root `package-lock.json` (Blob `990f1034d83ea72b321a066a6e9835494a7d69b2`): the PostgreSQL driver install is isolated under `$RUNNER_TEMP/pg-driver`; root lockfile does not declare or lock `pg`.
- Repository source at the inspected implementation branch: `src/api/postgres-identity-authorization.ts` defines `PostgresQueryable` as Promise-only `query(text, values?)`; `PostgresHostPrincipalDirectory` checks AbortSignal before and after the awaited query and explicitly documents that it cannot interrupt in-flight database work. `src/api/host-identity.ts` passes the signal to the directory but does not add driver cancellation semantics. These exact source facts establish the current abstraction boundary, not a future implementation.
- node-postgres, **Callback Support** (documents callback-style Pool checkout and Client query usage): https://node-postgres.com/features/callbacks
- node-postgres, **Pool API** (documents checked-out client release and pool lifecycle): https://node-postgres.com/apis/pool
- pg-native package documentation (documents `Client#cancel(callback)` and the callback's dispatch-error semantics): https://www.npmjs.com/package/pg-native
- node-postgres, **Pool API** (checkout, release callback, and destroying a client by passing an error): https://node-postgres.com/apis/pool
- node-postgres, **Callback Support** (callback-style checkout and query lifecycle): https://node-postgres.com/features/callbacks
- pg-native package README (cancel callback reports an error if sending the request fails): https://github.com/brianc/node-postgres/blob/master/packages/pg-native/README.md

- Exact Postgres.js v4.2.0 upstream TLS cancellation test: `tests/connection.js` Blob `e1fb866652eb0ba789bcd9f43f144030b592d84a` at https://github.com/porsager/postgres/blob/v4.2.0/tests/connection.js. The test verifies that both the primary and cancellation connections begin with SSLRequest when `ssl: 'require'`; it does not verify the server certificate.
- Exact PostgreJS v3.17.1 test sources: `packages/postgrejs/test/B-connection/09-cancel.spec.ts` Blob `3664710eb0a6a6e79b59ebd0207ab6ca16449757` and `12-ssl-negotiation.spec.ts` Blob `e8337fdf860e6af7907ec85fe1b306ed3549b2c1`. The cancellation suite does not configure TLS; the SSL suite does not exercise cancellation.
- Exact Postgres.js v4.2.0 TLS/cancellation source: `src/socket.js` Blob `643cac01220daa535df02cabe63bf4bda2b8ca7a`, `src/startup.js` Blob `b5d555e126a7dc61ad49dcdd10aa85b3fad9c519`, `src/connection.js` Blob `b212fcf3240900e19508294b486c0a15b7efed31`, and `src/index.js` Blob `3bf546a89aa0f49dea5af2e3ce19dca38de3323d` at https://github.com/porsager/postgres/tree/v4.2.0. These exact files establish TLS mode handling and that the CancelRequest socket uses the same TLS negotiation function and selected endpoint.
- Exact PostgreJS v3.17.1 TLS/cancellation source: `packages/postgrejs/src/protocol/pg-socket.ts` Blob `a2712d5094030cc9cbd2107f012cedfe4f1a9ad3`, `packages/postgrejs/src/connection/intl-connection.ts` Blob `6ed2f900c8bd70aa674893dd8be3cadc08465dc7`, `packages/postgrejs/src/interfaces/database-connection-params.ts` Blob `01abf911818ee05e3a0c2bb5af0bceb827601611`, and `packages/postgrejs/src/util/abort-signal.ts` Blob `cb1f7ac26518bded6cd8a204eb9ac5f57da473d1` at https://github.com/panates/postgrejs/tree/v3.17.1. These exact files establish the separate cancellation socket, shared TLS negotiation, `requireSSL` fallback behavior, Node TLS option forwarding, and AbortSignal settlement behavior.
- PostgreJS official documentation, **SSL/TLS & Authentication**: https://www.postgrejs.com/docs/guides/ssl-tls. Its documented distinction between Node TLS options and `requireSSL` is consistent with the exact source review; documentation does not replace IP SAN or cancellation-over-TLS integration tests.

These references establish upstream API/documentation claims only. They do not replace exact-version source inspection, repository-specific integration tests, CI evidence, or independent review.

## 9. Approval boundary

This is a research draft only. It must not be represented as approved architecture, implemented behavior, passing tests, or operational readiness. Implementation requires a separately approved design, exact pinned-driver evidence, real PostgreSQL cancellation tests, CI evidence for the resulting exact commit, and independent security review. No merge, release, tag, deployment, or runtime activation is authorized by this document.


### 6.10 Stage 0 — isolated runner installation and reproducibility gate (version 1.21)

**Purpose:** establish whether each candidate can be installed reproducibly on a clean Node.js runner before building PostgreSQL/TLS fixtures. This stage does not test cancellation, TLS correctness, Pool safety, or production suitability.

**Execution status:** PLAN ONLY — NOT RUN. The earlier local attempt did not produce a completed installation result. No successful npm installation is claimed.

**Isolation rules**
- Use two separate temporary directories, one per candidate. Do not share a package manifest, lockfile, `node_modules`, or npm install prefix.
- Do not install either candidate into the repository root or modify the application manifest/lockfile.
- Pin exact direct versions: `postgres@4.2.0` and `postgrejs@3.17.1`.
- Record the runner image/OS, architecture, exact Node.js and npm versions, registry URL, and install exit code. Do not record credentials or authenticated registry URLs.
- Preserve each candidate's generated `package.json`, `package-lock.json`, and redacted `npm ls --all --json` output as test evidence. Review the dependency graph before any later stage.
- Run `npm ci` in a fresh directory copied from each candidate's manifest and lockfile. A successful first `npm install` without a successful clean `npm ci` is not a reproducibility pass.
- Apply a bounded runner-level job timeout only as infrastructure protection. It is not a production Resolver timeout budget and must not be copied into application configuration.

**Candidate A — Postgres.js**
```sh
mkdir -p "$RUNNER_TEMP/infinyx-pg-candidate-a"
cd "$RUNNER_TEMP/infinyx-pg-candidate-a"
npm init -y
npm install --save-exact postgres@4.2.0
npm ls --all --json > dependency-tree.json
```
Then copy only `package.json` and `package-lock.json` to a new clean temporary directory and run `npm ci` followed by `npm ls --all --json`. Verify the installed top-level package is exactly `postgres@4.2.0`.

**Candidate B — PostgreJS**
```sh
mkdir -p "$RUNNER_TEMP/infinyx-pg-candidate-b"
cd "$RUNNER_TEMP/infinyx-pg-candidate-b"
npm init -y
npm install --save-exact postgrejs@3.17.1
npm ls --all --json > dependency-tree.json
```
Repeat the clean-directory `npm ci` check and verify the installed top-level package is exactly `postgrejs@3.17.1`.

**Acceptance criteria**
1. Both isolated installs finish with exit code zero on the designated clean runner.
2. Each exact direct version is confirmed from the installed package metadata.
3. Each dependency tree is complete, parseable, and retained without secrets.
4. Each lockfile reproduces the install in a fresh directory using `npm ci`.
5. Node/npm/OS/architecture and any warnings or native build activity are recorded.
6. No repository root files, application dependencies, production configuration, or runtime adapter are modified.

**Failure handling**
- Network/registry timeout, DNS failure, rate limiting, or runner interruption means BLOCKED/NOT RUN, not package incompatibility.
- A deterministic package resolution, engine, install-script, or clean-install failure is recorded separately with its exact log excerpt and environment metadata.
- Do not retry indefinitely or silently change versions, registry, npm flags, or TLS settings to force a pass.
- Do not continue to TLS/cancellation integration tests until both candidate installation records are reproducible, or explicitly record one candidate as blocked with evidence.

**Authorization boundary:** this section is a manual execution recipe only. It does not authorize editing `.github/workflows/ci.yml`, adding a test harness, adding dependencies or lockfiles to the repository, or running any installation against the production application. A dedicated CI job would require a separate implementation decision and exact-scope authorization.

**New evidence rows**
- PG-CAN-051 — Postgres.js exact-version isolated installation and dependency-tree capture.
- PG-CAN-052 — PostgreJS exact-version isolated installation and dependency-tree capture.
- PG-CAN-053 — Clean-directory `npm ci` reproducibility for each candidate.
- PG-CAN-054 — Repository/application dependency isolation remains unchanged.

All four rows remain NOT RUN until retained runner evidence exists.


### 6.11 Stage 0 runner probe — network-blocked, no package install (version 1.22)

A bounded environment probe was attempted after §6.10 was added. The runner reported:
- Node.js: `v22.16.0`
- npm: `10.9.2`
- Command attempted: `npm view postgres@4.2.0 version` followed in the same shell command by `npm view postgrejs@3.17.1 version`.
- The first registry metadata request did not complete before the 30-second command timeout. Because the command chain used `&&`, the second metadata request did not execute.
- No `npm install`, `npm ci`, package extraction, or dependency-tree capture was completed.

**Interpretation:** this is an environment/registry connectivity BLOCKER, not evidence that either package is incompatible or uninstallable. Both candidates remain NOT RUN for Stage 0. The Node/npm versions are a runner observation only and do not establish an approved CI runner image.

**Next valid execution:** repeat §6.10 on a GitHub Actions runner with registry access, using isolated candidate directories and retained lockfiles/dependency trees. Do not weaken TLS, switch to an unreviewed registry, alter package versions, or add repository dependencies to work around the timeout.

Evidence row update:
- PG-CAN-051 through PG-CAN-054: NOT RUN.
- Stage 0 environment probe: BLOCKED by registry metadata request timeout; no package compatibility conclusion.


### 6.12 Existing GitHub Actions runner has demonstrated npm registry access (version 1.23)

A read-only review of the existing PostgreSQL Identity Integration workflow and its retained historical run provides a better execution route than the local runner probe:

- Workflow: `.github/workflows/ci.yml`; PostgreSQL job runs on `ubuntu-latest`, sets up Node.js 22, and already installs an ephemeral PostgreSQL driver under `$RUNNER_TEMP/pg-driver`.
- Historical run: `47236304175`; PostgreSQL job: `144716232113`; checkout SHA: `8aed6ccecd4a211b37fd6fb6f60215e9a341d849`.
- Retained job log shows the exact command `npm install --prefix "$driver_dir" --no-save pg@8.16.3` completed with `added 14 packages in 665ms`.
- The same job subsequently completed its PostgreSQL adapter test successfully. This is direct historical evidence that this GitHub-hosted runner could reach npm and install the existing `pg@8.16.3` test driver at that time.

**What this proves and does not prove**
- Proven: the existing GitHub Actions PostgreSQL runner had working npm package installation for `pg@8.16.3` in that historical run.
- Not proven: that the registry is reachable now, that either candidate package installs, that their dependency graphs are reproducible, or that candidate TLS/cancellation behavior works.
- The local 30-second metadata timeout recorded in §6.11 is specific to that local execution environment and must not be generalized to GitHub Actions.

**Most direct future route:** extend the existing PostgreSQL integration job with two isolated Stage 0 candidate directories and the §6.10 clean-lockfile checks. Keep the existing ephemeral `pg@8.16.3` adapter setup separate and unchanged. Because the current workflow has no manual dispatch input and its source must be changed to add these steps, this route requires a separate explicit authorization to modify `.github/workflows/ci.yml`. No workflow edit or run was performed as part of this documentation update.

Evidence:
- Historical successful driver install: run `47236304175`, job `144716232113`, log timestamp 2026-12-04 00:27:36 UTC.
- Workflow source Blob at inspected branch snapshot: `98ba7e8fd53f5b5063154e63a7caf6fbad600809`.

Status of PG-CAN-051..054 remains NOT RUN. The next step is not to change candidate versions or weaken registry/TLS policy; it is to obtain explicit authorization for the narrowly scoped test-only CI extension.


### 6.13 Stage 2 — live query-cancellation integration evidence (version 1.24)

**Execution status: PASS for the bounded Stage 2 checks below.** This is candidate-specific test evidence against the ephemeral PostgreSQL 16.16 TLS fixture; it is not driver selection, production approval, or full cancellation/TLS acceptance.

- Workflow run: `47246775780` (Run #2310)
- Exact tested commit: `0a48c262aca3cfb2838cdda7aad7bf32690e9b71`
- PostgreSQL Identity Integration job: `144751936845` — SUCCESS
- Overall CI run: SUCCESS; all five jobs completed successfully (PostgreSQL Identity Integration, Dependency Security Audit, Ubuntu, macOS, Windows).
- Environment: Node.js `v22.23.5`; npm `10.9.9`; PostgreSQL `16.16`; ephemeral test-only candidate installs; strict-TLS fixture.
- Stage 2 evidence artifact: `postgres-cancellation-stage2`, artifact ID `15794702609`, 802 bytes, SHA-256 `a4e74c4bf142fcf97f71e48ee89d3b5c79e67357154c8e899344dd446a756874`. Artifact is retained by GitHub Actions under the run's 30-day artifact policy.

**Observed passing checks**
- Independent observer connection established verified TLS.
- Postgres.js `4.2.0`: reserved connections were distinct; an active query cancellation settled with SQLSTATE `57014`; the same reserved connection was reusable after settlement; cancellation of one of two concurrent reserved sessions did not cancel the other; both sessions were reusable; canceled explicit transaction was explicitly rolled back before reuse.
- PostgreJS `3.17.1`: acquired connections were distinct; active cancellation settled with cause SQLSTATE `57014`; the same connection was reusable after settlement; cancellation remained isolated across two concurrently acquired sessions; both sessions were reusable; canceled explicit transaction was explicitly rolled back before reuse.
- The script emitted a completion marker only after both candidate suites finished.

**Scope and limitations — do not overstate this result**
- This run demonstrates active cancellation and the listed connection/transaction behaviors for these exact package versions on this runner and PostgreSQL fixture.
- The Stage 1 fixture separately verifies CA trust, DNS/IP SAN validation, and plaintext rejection for its PostgreSQL client checks. The Stage 2 run confirms TLS on the observer and primary candidate connections, but it does **not** directly instrument the separate CancelRequest sockets to prove their TLS handshake and certificate validation. Candidate cancellation-socket TLS remains NOT VALIDATED.
- No explicit completion-race matrix, pool saturation/queued-abort matrix, broken-connection destroy path, or cross-platform PostgreSQL integration matrix was executed.
- These tests use the candidate libraries in isolated test directories; neither package was added to the application manifest or root lockfile.
- No production adapter, application source, runtime configuration, Resolver timeout, or driver selection was changed or authorized.
- Passing candidate tests are comparative evidence only. They do not establish which driver should be selected, nor do they authorize production integration, merge, release, deployment, or route activation.

**Evidence matrix update**
- Active query cancellation and original-query settlement: PASS for both pinned candidates in this run.
- SQLSTATE `57014` observed: PASS for both pinned candidates.
- Same-connection reuse after settlement: PASS for both pinned candidates.
- Concurrent cancellation isolation: PASS for both pinned candidates.
- Explicit transaction rollback before reuse: PASS for both pinned candidates.
- Candidate primary-connection TLS: PASS in the exercised configuration.
- CancelRequest socket TLS and certificate verification: NOT VALIDATED.
- Completion-race, queued-abort, broken-connection disposal, and full cross-platform PostgreSQL matrix: NOT RUN.
- Driver selection / production readiness: NOT APPROVED.


### 6.14 Stage 3 — CancelRequest socket TLS protocol observation (version 1.25)

**Execution status: PASS for TLS protocol transport observation; per-socket negative certificate-validation test remains NOT RUN.** This remains test-only comparative evidence.

- Workflow run: `47247519567` (Run #2312)
- Exact tested commit: `3374c7b7035c09b6aa81fe46b92b12417f30bbcc`
- PostgreSQL Identity Integration job: `144754464386` — SUCCESS
- Overall CI run: SUCCESS; all five jobs completed successfully.
- PostgreSQL fixture: PostgreSQL `16.16`; ephemeral test CA; TLS-required HBA; `hostnossl` rejected; candidate clients configured with the trusted CA and strict certificate verification options.
- Test-only TCP observer: pass-through proxy inspected the first eight bytes on each candidate TCP connection, recorded the PostgreSQL SSLRequest code, then forwarded bytes unchanged to the TLS-required PostgreSQL endpoint. It did not terminate TLS, decrypt query or cancellation payloads, or record backend secret keys.

**Observed evidence**
- Postgres.js `4.2.0`: separate CancelRequest sockets for the active-query, both concurrent-cancellation, and transaction-cancellation cases each began with PostgreSQL SSLRequest. The original query then settled with SQLSTATE `57014` for the tested cancellation cases.
- PostgreJS `3.17.1`: the same four categories of separate CancelRequest sockets each began with PostgreSQL SSLRequest; original query settlement returned the expected `57014`.
- All candidate connections traversed the same strict TLS endpoint. The fixture rejects plaintext host connections. The successful cancellations therefore show that the observed CancelRequest connections proceeded beyond the SSLRequest prelude and reached the PostgreSQL cancellation path over the TLS-required endpoint.
- Stage 3 artifact: `postgres-cancellation-stage3-tls`, artifact ID `15794708518`, 394 bytes, SHA-256 `cef79458ff5214c46e61a21dce5c67aeb835d7441c1cc8fa042f7ff1def8108b`.

**Important limitation**
- The proxy is a TCP pass-through observer. It observes SSLRequest on each distinct socket; it does not directly observe the TLS Finished message or PostgreSQL's internal `pg_stat_ssl` row for the short-lived CancelRequest connection.
- The cancellation sockets use the same configured endpoint and TLS options as their respective primary sockets, and successful cancellation through the TLS-required endpoint is positive evidence of TLS negotiation.
- However, this harness does not present an untrusted CA or wrong-host certificate exclusively to the CancelRequest socket while allowing the primary socket to remain trusted. Therefore a per-cancellation-socket negative test proving rejection of an invalid certificate is still NOT RUN. Do not mark the entire cancel-socket certificate-validation matrix complete.
- No TLS downgrade was enabled; plaintext is rejected by the fixture.
- This does not cover completion races, queued-abort, broken-connection disposal, or cross-platform PostgreSQL integration.

**Evidence matrix update**
- Distinct CancelRequest socket observed for Postgres.js: PASS.
- Distinct CancelRequest socket observed for PostgreJS: PASS.
- SSLRequest observed on each tested CancelRequest socket: PASS.
- Successful cancellation through TLS-required PostgreSQL endpoint: PASS for both pinned candidates.
- Per-CancelRequest-socket untrusted-CA / wrong-host negative test: NOT RUN.
- Full candidate TLS/cancellation acceptance: PARTIAL — remaining negative certificate, race, pool disposal, and cross-platform tests are outstanding.
- Driver selection / production readiness: NOT APPROVED.
