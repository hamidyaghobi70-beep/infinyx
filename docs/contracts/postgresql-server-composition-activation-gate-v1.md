# PostgreSQL Server Composition and Activation Gate Contract v1

Status: proposed implementation contract; no runtime activation authorized.

## Purpose

Define how the existing Keycloak verifier, PostgreSQL identity directory, PostgreSQL diagnostics authorizer, and CoreEngine may be composed by the server without creating an implicit database dependency or exposing a diagnostics route.

This contract is subordinate to:
- ENG-002 and its existing shutdown deadline semantics;
- PostgreSQL Identity and Authorization Storage Contract v1;
- the existing host identity and diagnostics authorization interfaces.

It does not amend PR #17, authorize production provisioning, or authorize deployment, release, or runtime activation.

## Composition boundary

The server composition root is the only layer allowed to:
- construct a PostgreSQL connection pool;
- construct PostgresHostPrincipalDirectory and PostgresDiagnosticsAuthorizer;
- pass trusted adapters into CoreEngine and the API host-identity resolver;
- own and close the pool.

CoreEngine and API handlers must receive interfaces, not environment variables, connection strings, or driver-specific objects.

The verified OIDC issuer and subject are the only external identity inputs to the host directory. HTTP callers must never supply an internal principal ID or runtime authorization scope as an authority-bearing value.

## Default-off activation gate

1. Database integration is disabled by default.
2. Missing or false activation configuration must not import or instantiate a pool, initiate a database connection, or silently substitute an in-memory authorizer.
3. Enabling the integration requires an explicit, validated server configuration flag and all required database settings.
4. If the flag is explicitly enabled but configuration is incomplete or invalid, startup must fail before listening; it must not start in a partially authenticated state.
5. This implementation phase must not set the activation flag, add credentials, provision a database, or expose a diagnostics HTTP route.
6. No environment-specific secrets or connection URLs may be committed.

## Configuration requirements

When implementation is authorized, validate at startup:
- an explicit boolean integration-enable flag, default false;
- a PostgreSQL connection URL supplied only by the deployment environment/secret store;
- TLS required for remote connections with certificate verification enabled;
- bounded pool size and connection acquisition timeout;
- connection timeout, idle timeout, statement timeout, and lock timeout;
- a non-empty exact runtime scope;
- a bounded shutdown/drain timeout consistent with existing CoreEngine configuration.

Reject insecure remote TLS settings, malformed URLs, invalid numeric bounds, and partial configuration. Do not log the URL or credentials. Prefer structured discrete connection options over string rewriting where supported by the selected driver.

## Pool and process lifecycle

- Create at most one application pool in the composition root.
- Do not connect at module import time.
- Bound pool size and acquisition/query durations.
- Use parameterized SQL exclusively through the existing PostgresQueryable boundary.
- On startup failure after pool creation, close the pool before propagating the failure.
- On process shutdown, stop CoreEngine first so its existing single monotonic handler/policy/delegate drain semantics remain authoritative; then close the pool with a bounded host-level timeout.
- Module cleanup remains outside the ENG-002 shared drain deadline. Pool closure must not be inserted into or redefine that deadline.
- Pool-close errors must be observable as host shutdown failures and must not be silently swallowed.

## Identity and authorization wiring

When the explicit activation gate is enabled:
1. Construct one PostgresQueryable-backed pool.
2. Construct PostgresHostPrincipalDirectory from that pool.
3. Construct the host identity resolver from that directory.
4. Configure API authentication only with the verified Keycloak access-token verifier.
5. Configure the API host identity resolver with the trusted host resolver.
6. Construct PostgresDiagnosticsAuthorizer with the same pool and exact configured runtime scope.
7. Construct CoreEngine with that authorizer and exact diagnostics scope.
8. Do not expose a diagnostics route as part of this contract. A separate route contract and security review are required before any HTTP diagnostics surface exists.

When disabled, keep identity resolution unavailable and diagnostics authorization absent. All protected diagnostics reads remain denied by the existing CoreEngine behavior.

## Failure behavior

- Unknown, disabled, ambiguous, or malformed identity mappings deny.
- Expired, revoked, missing, out-of-scope, or role-incompatible grants deny.
- Pool exhaustion, connection failure, TLS failure, query timeout, malformed database rows, and database shutdown deny authorization.
- No fallback to external subject, caller-supplied principal, in-memory permissive grants, stale authorization cache, or anonymous access.
- Client responses remain generic and must not reveal SQL, pool state, credentials, or internal principal IDs.

## Required tests

Before enabling the integration in any environment:
- default configuration creates no pool and opens no database connection;
- explicit enable with incomplete configuration fails before the HTTP listener starts;
- secure TLS and remote-connection validation are enforced;
- pool options are bounded and contain no accidental secret logging;
- startup failure closes any pool already created;
- enabled composition injects the same pool-backed directory and authorizer into the intended boundaries;
- unknown identity and every database failure mode deny;
- pool close occurs after CoreEngine stop and is bounded independently of the ENG-002 drain deadline;
- no diagnostics HTTP route is registered;
- existing Ubuntu, Windows, macOS, PostgreSQL integration, and dependency security checks pass.

## Approval gates

This contract permits implementation of default-off composition and tests only. It does not permit:
- setting the activation flag in a real environment;
- supplying production credentials or database URLs;
- provisioning or connecting a production database;
- adding a diagnostics HTTP route;
- deployment, release, publication, or runtime activation.

Any of those actions requires a separate, explicit Founder authorization and the applicable independent security review.

## Current implementation evidence

The PostgreSQL adapter has been exercised against a live ephemeral PostgreSQL instance in CI. The production server composition remains unwired. The PostgreSQL driver is installed ephemerally in CI for that integration test and is not currently a production dependency.
