# RINOVYX — Database Role Separation Audit

- Document ID: RINOVYX-DB-ROLE-AUDIT-001
- Revision: R0.1
- Status: DRAFT — READ-ONLY AUDIT; NOT FOUNDER-APPROVED
- Exact code baseline: PR #143 head `a822257c4fd3bc3f119e199c0e299d393fc8fa1c`
- Review date: 2026-12-07

## 1. Scope

Read-only review of database connection configuration, migration invocation, CI provisioning, and the PostgreSQL integration-test role. No source code, migration, database, credential, CI workflow, or infrastructure was changed.

## 2. Evidence reviewed

- `package.json` blob `56a34a770bf8d13965a0e3ae52a56d30c3779725`: `db:migrate:up` invokes `node-pg-migrate up --migrations-dir migrations`; there is no separate migration script or explicit migration connection variable in the package scripts.
- `src/persistence/postgres-pool-config.ts` blob `d0d5664d80a012c4f5feb49f62ef9d7365dfac82`: application pool reads `DATABASE_URL`; pool max defaults to 5 and is bounded 1–20; TLS is enforced outside local development/test. The module does not define or validate a separate migration role.
- `src/persistence/postgres-pool.ts` blob `03831a6795e957c1f90cbc3f241c730ced590b4d`: creates the application pool from that configuration.
- `.github/workflows/ci.yml` blob `d175c331ddced3b4707b98eaee04c49edfff5516`: PostgreSQL CI service defines `POSTGRES_USER=postgres`; migration step runs `npm run db:migrate:up` with `DATABASE_URL=postgresql://postgres:postgres@localhost:5432/infinyx`. Only after migrations does CI create `infinyx_session_test` with `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`.
- The same CI job grants the test role selected application-table DML permissions and runs PostgreSQL integration tests using `INFINYX_TEST_DATABASE_URL`.
- `test/security/postgres-rls.integration.test.ts` blob `6fdc82e44e05d6afa7626006282693110a82d40d`: test setup creates a separate `NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE` role. It deliberately grants selected UPDATE/DELETE privileges on some tables to exercise database triggers; the rate-history table receives only SELECT and INSERT in this test role.
- `docs/operations/RINOVYX-STAGING-RUNTIME-001.md` blob `6ccad87af3d954774c860be7d5d7eb23f4c23fcc`: staging requirements describe one `DATABASE_URL` and instruct a separately authorized operator to run `npm run db:migrate:up`; they do not define a distinct runtime URL and migration URL or role grant matrix.

## 3. Confirmed findings

### DBR-01 — CI migration runs as PostgreSQL superuser

The CI migration command inherits the service's `DATABASE_URL`, whose user is `postgres`. The workflow therefore does not demonstrate least-privilege migration execution. The restricted test role is created only after migrations have been applied.

Severity: HIGH architectural hardening gap; exploitability in deployed staging is not established by this CI evidence.

### DBR-02 — Runtime and migration credentials are not explicitly separated

Application pool code consumes `DATABASE_URL`. The documented migration command also runs under the process environment and no distinct `MIGRATION_DATABASE_URL`/migration-role interface is present in the reviewed scripts and runbook.

This does not prove the production operator will reuse the same credential, but the repository does not enforce or document the separation as a verifiable invariant.

Severity: HIGH least-privilege and operational-control gap.

### DBR-03 — Test role is not evidence of actual staging Runtime role

The integration-test role is explicitly created with no superuser, no BYPASSRLS and no database/role creation privileges. Its table grants are test-specific and partly broader than a desired production role to exercise triggers. No inspected evidence proves that the actual staging application uses an equivalent role or that its effective privileges are restricted to required operations.

Severity: evidence gap; actual staging role does not yet exist/provisioning is not authorized.

### DBR-04 — Rate-history immutability is not established by role test alone

The PostgreSQL integration test grants the test role SELECT and INSERT on `rinovyx_store_commission_rate_rules`, which is a useful least-privilege pattern. However, it does not prove the role used by the deployed application has the same grants. Migration 034 itself does not create an immutability trigger. A separate test must attempt UPDATE and DELETE using the exact intended runtime role and verify denial at the database layer.

Severity: defense-in-depth gap, not proof of an API exploit.

## 4. Required role model (proposed, not implemented)

| Role | Purpose | Must not have |
|---|---|---|
| `rinovyx_migrator` | Manually authorized schema migrations in disposable/staging DB | Superuser, BYPASSRLS, CREATEDB, CREATEROLE; no production access by default |
| `rinovyx_runtime` | Application request processing | CREATE/ALTER/DROP schema privileges; ownership of protected tables; superuser/BYPASSRLS/CREATEDB/CREATEROLE |
| `rinovyx_test_admin` | Disposable CI database setup and fixture provisioning only | Any credential reuse in application runtime or persistent staging |
| `rinovyx_test_runtime` | CI application integration tests | Superuser, BYPASSRLS, CREATEDB, CREATEROLE; only explicitly granted application privileges |

The role names are illustrative and must be finalized before implementation. The migration role may need object ownership to perform DDL; if so, ownership must be limited to the dedicated staging database and must not be inherited by the runtime role. Runtime must not be a member of the migrator role, directly or transitively.

## 5. Required verification matrix

Before closing this finding, tests must run against a disposable PostgreSQL instance using the exact role identities intended for staging:

1. Assert `pg_roles.rolsuper = false`, `rolbypassrls = false`, `rolcreatedb = false`, and `rolcreaterole = false` for both runtime and migrator roles.
2. Assert runtime is not owner of financial tables, is not a member of migrator, and has no effective CREATE privilege on schema `public`.
3. Assert runtime cannot CREATE/ALTER/DROP tables, functions, triggers, indexes, policies, or schemas.
4. Assert runtime cannot UPDATE/DELETE commission rate history; it may perform only the approved SELECT/INSERT operations.
5. Assert runtime cannot disable triggers, alter RLS policies, set role to a privileged role, or bypass tenant policies.
6. Assert migrator can apply and reverse only in the isolated test database under the explicitly documented migration policy; it must not be superuser or BYPASSRLS.
7. Assert migration credentials are not present in the runtime process environment or runtime secret set.
8. Assert CI uses a disposable bootstrap/admin identity only to create roles/database, then runs migrations with the restricted migrator identity and application tests with the runtime identity.
9. Verify effective privileges, including inherited role membership and PUBLIC grants, rather than checking only direct grants.
10. Verify the runtime connection cannot access another database or create new roles/databases.

A migration owner role may own schema objects, but the runtime role must not inherit that ownership or membership. Evaluate default privileges so newly created tables/functions do not accidentally become runtime-writable beyond the approved grant matrix.

## 6. Operational prerequisites

- Use separate secrets for runtime and migration identities.
- Migration execution remains manual and separately authorized.
- Rotate any bootstrap credentials used in CI and never reuse them in staging.
- Record role memberships, object ownership, schema ACLs, table ACLs, function EXECUTE grants, default privileges, and RLS policies as a versioned acceptance artifact.
- Do not put credentials, passwords, or connection strings in this document or commit history.

## 7. Disposition

Confirmed: current CI migrations run as PostgreSQL superuser; current application configuration and runbook do not establish enforced runtime/migrator credential separation. The integration-test role is restricted but does not prove staging runtime posture.

Not established: the actual privileges of a future staging database role, because no staging database or credentials have been provisioned.

**Status: HOLD — ROLE-SEPARATION DESIGN REQUIRED; IMPLEMENTATION AND DATABASE PRIVILEGE EVIDENCE MISSING.**

No code changes, migration changes, role creation, credential generation, database provisioning, deployment, merge, release, provider activation, or financial operation is authorized.
