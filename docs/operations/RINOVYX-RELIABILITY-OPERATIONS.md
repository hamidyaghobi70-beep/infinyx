# RINOVYX Reliability & Operations

**Status: engineering controls in progress — not a staging or production approval.**

This document describes the operational contract implemented in the repository and the evidence still required before controlled Staging.

## Scope and safety boundary

- This work is limited to HTTP health semantics, safe structured logging, operational guidance and repeatable tests.
- No order, inventory, settlement, financial, Core Engine or image-engine behavior is changed.
- No migrations, live database writes, external accounts, paid services, deployment or release actions are part of this work.
- Existing CI PostgreSQL services are disposable test infrastructure; they are not backup/restore evidence for a separately operated Staging database.

## Current operational contract

### Health probes

| Endpoint | Meaning | Expected behavior |
|---|---|---|
| `GET /health` | Legacy process liveness | 200 while the HTTP process can answer |
| `GET /health/live` | Explicit process liveness | 200 while the HTTP process can answer |
| `GET /health/ready` | Dependency readiness | 200 only when an injected readiness check resolves; otherwise 503 |

Readiness is deliberately fail-closed. The authenticated server runtime wires `readinessCheck` to a fresh `SELECT 1` on the application PostgreSQL pool for each `/health/ready` request. Pool connection and statement timeouts are bounded by the central pool configuration. Other API factory consumers that do not provide a probe remain not-ready by default. Probe failures return a generic response and never expose the underlying error.

The current default server still serves the legacy `/health` response. Do not configure an orchestrator to interpret that endpoint as database readiness.

The legacy and explicit health endpoints are excluded from the general per-IP API rate limit and use a separate 300-request-per-15-minute budget. Frequent orchestrator probes therefore cannot consume the public API quota, while readiness remains bounded because it performs a dependency query. This policy is limited to the exact `/health`, `/health/live` and `/health/ready` paths; it does not exempt application API routes.

### Logging and sensitive data

The Pino logger recursively redacts sensitive field names at every depth, including nested objects and arrays and common snake_case/camelCase variants (for example password, access/refresh tokens, client secrets, API keys, authorization and cookies). Non-plain values such as Date and Buffer objects are preserved. Redaction is defense in depth, not permission to log request bodies or connection strings.

Operational logging rules:

- Never log `DATABASE_URL`, OIDC client secrets, encryption keys, raw cookies, bearer tokens, passwords, recovery codes or full request bodies.
- Log stable error codes, request IDs, operation names and durations instead of raw credential-bearing values.
- Avoid adding arbitrary user-controlled strings as log keys or labels.
- Keep exception messages out of public HTTP responses.
- Restrict log access and retention in the eventual Staging platform; repository code cannot provision those controls.

### Metrics and alerting architecture

Use a provider-neutral instrumentation boundary. The application should emit or expose, at minimum:

- HTTP request count by bounded route template and status class;
- request duration histogram (p50/p95/p99);
- 5xx rate and sustained latency;
- process uptime, event-loop delay, memory and CPU saturation;
- PostgreSQL pool total/idle/waiting counts and bounded connection/query failures;
- readiness failures and restart counts.

Do not label metrics with raw paths, user IDs, emails, tenant IDs, SQL, tokens or arbitrary exception messages.

A free/self-hostable Prometheus-compatible collector and Alertmanager-compatible receiver are acceptable future options, but neither is required by this change. A Staging owner must select the actual collection endpoint, retention, access policy, notification destination and alert owner before enabling export. No external or paid service is provisioned here.

Suggested initial alert policy (tune against observed Staging baseline):

| Signal | Initial condition | Response |
|---|---|---|
| Service unavailable | readiness fails for 2 minutes | page/on-call notification; check dependency and recent changes |
| HTTP errors | 5xx > 5% for 5 minutes with meaningful traffic | investigate application and dependency errors |
| Latency | p95 > 1 second for 10 minutes | inspect route, pool wait and saturation |
| PostgreSQL pool pressure | waiting clients persist for 2 minutes | inspect slow queries, leaked clients and pool budget |
| Disk / memory | > 85% for 10 minutes | check growth, retention and workload; avoid emergency destructive cleanup |
| Backup freshness | no successful backup inside approved RPO window | stop promotion; escalate to database owner |

Alerts must have an owner, severity, runbook link, deduplication key and recovery condition. Do not page on a single transient probe failure.

## Incident runbooks

### Service unavailable / restart loop

1. Confirm the affected environment and exact release SHA.
2. Check platform events, process exit code, recent configuration changes and redacted logs.
3. Query `/health/live` and `/health/ready` separately.
4. If liveness fails, inspect process startup and resource exhaustion.
5. If liveness passes but readiness fails, inspect the dependency probe result through approved internal diagnostics.
6. Do not repeatedly restart a process with invalid secrets or an unavailable database.
7. Roll back only through the environment owner's approved procedure; this repository task does not deploy or roll back services.
8. Record timeline, impact, mitigation, recovery time and follow-up actions.

### PostgreSQL unavailable or pool exhausted

1. Confirm whether the failure is DNS/network, TLS identity, authentication, database availability or pool saturation.
2. Check database service status and connection budget through the approved provider console.
3. Verify TLS CA and DNS server name; do not disable TLS as a workaround.
4. Inspect pool waiting/idle/total counts and query duration using approved telemetry.
5. Reduce or pause nonessential incoming workload through the platform owner if connection exhaustion is confirmed.
6. Do not increase pool size blindly; check the database-wide connection budget first.
7. Do not run migrations, terminate sessions, edit grants or change persistent data during initial diagnosis.
8. Restore service only after connectivity and readiness checks pass; record the incident.

### Suspected credential exposure

1. Treat the affected credential as compromised; do not copy it into an issue or chat.
2. Identify the credential owner and scope from the approved secret inventory.
3. Rotate/revoke through the secret owner using the documented provider procedure.
4. Review access logs and the time window of exposure.
5. Confirm the new secret is present only in the approved secret store and is not emitted in logs.
6. Record evidence without recording the secret value.

## PostgreSQL backup and restore rehearsal

**Status: CI disposable-database rehearsal added; real Staging rehearsal remains blocked.**

The `PostgreSQL Disposable Backup and Restore Rehearsal` CI job uses the PostgreSQL 16 service container created for that exact GitHub Actions job. The workflow obtains that service's container ID from the Actions job context and invokes the rehearsal script through `docker exec` against that ID; it does not connect to a host-published port or rely on a database marker to infer target identity. The script checks the expected CI environment and connection settings, refuses to reuse either rehearsal database if it already exists, creates fresh source and restore databases, writes synthetic fixture rows, performs a custom-format `pg_dump`, restores with `pg_restore`, verifies restored fixture content, records a SHA-256 checksum and elapsed time, and cleans up only databases it created. GitHub Actions removes the job-scoped service container after the job. This narrows destructive operations to the container created and controlled by that CI job; it is not authorization to run against local, Staging or Production databases. This demonstrates the repository's backup/restore toolchain against disposable PostgreSQL; it does not prove backup freshness, retention, encryption, RPO or RTO for a separately operated Staging database.

Before Staging approval, the database owner must provide a disposable PostgreSQL target and approved test credentials. Perform the rehearsal only against a newly created disposable database, never the persistent Staging or Production database.

Required evidence:

1. Source database identifier, PostgreSQL major version and migration/schema version.
2. Backup timestamp, method, encryption status, retention and checksum.
3. Restore target identity proving it is disposable and isolated.
4. Restore command/tool version and completion result.
5. Schema and row-count checks for approved synthetic fixtures.
6. Application smoke tests against the restored disposable database.
7. Measured RPO and RTO, compared with owner-approved objectives.
8. Evidence that credentials and personal data are absent from logs and artifacts.

Example command pattern for an owner-operated rehearsal (replace placeholders only with approved disposable-target values):

```sh
pg_dump --format=custom --no-owner --no-acl "$SOURCE_TEST_DATABASE_URL" > staging-rehearsal.dump
pg_restore --list staging-rehearsal.dump
createdb "$DISPOSABLE_RESTORE_DATABASE_NAME"
pg_restore --exit-on-error --no-owner --no-acl \
  --dbname="$DISPOSABLE_RESTORE_DATABASE_URL" staging-rehearsal.dump
```

Do not run these commands against a persistent environment. The repository task did not execute them because no disposable database credentials or target were supplied.

## Staging acceptance gates

- [ ] Runtime owner wires a bounded PostgreSQL readiness check and proves fail-closed behavior.
- [ ] Staging owner selects a metrics collector and protected scrape/export path.
- [ ] Alert destinations, severity thresholds and on-call owner are approved.
- [ ] Log retention/access controls are configured and reviewed.
- [ ] Disposable PostgreSQL backup/restore rehearsal passes with measured RPO/RTO.
- [ ] Recovery runbook is rehearsed by the operational owner.
- [ ] CI is green on the exact PR head SHA.
- [ ] Founder approves any environment provisioning or staging activation separately.

Passing repository tests is not proof that a Staging environment, external monitoring, backups or alert destinations exist.
