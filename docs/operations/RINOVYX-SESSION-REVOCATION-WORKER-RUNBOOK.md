# RINOVYX session-revocation worker runbook

## Purpose

The identity-link and account-status outboxes immediately make affected sessions unusable. A dedicated worker completes the outbox records and marks the corresponding web sessions revoked, allowing the user to authenticate again after the account or identity state is valid.

The worker is intentionally separate from `rinovyx_runtime`, `infinyx_app`, and the financial worker identity.

## Database role

Migration 201 creates:

- `infinyx_session_revocation_executor`: `NOLOGIN`, `NOINHERIT`, `NOBYPASSRLS`; owns the four narrowly scoped SECURITY DEFINER routines and holds only the required outbox/session column privileges.
- `infinyx_session_revocation_worker`: dedicated `LOGIN NOINHERIT` role, non-superuser, no role memberships, no schema CREATE, no table-level or sequence privileges, and no direct access to `web_sessions`.

The worker login can read only the required outbox metadata and execute the completion/retry routines. It cannot update `completed_at`, modify session rows, or assume the executor role. Migration 201 deliberately does not set a password.

## Provisioning the connection

After migration 201 has been applied to the intended staging database:

1. Set a unique password for `infinyx_session_revocation_worker` using the database provider's secure role/credential interface. Do not paste the password into source control, issue comments, or chat.
2. Add the secret environment variable `RINOVYX_SESSION_REVOCATION_WORKER_DATABASE_URL` to the RINOVYX staging service.
3. Use the same PostgreSQL host, port, and database as `DATABASE_URL`, with username `infinyx_session_revocation_worker` and the newly provisioned password. Do not add URL TLS overrides; the worker inherits the service's validated database TLS configuration.
4. Restart the staging service. Startup must fail closed if the worker identity or its exact grants do not match the expected boundary.

The application intentionally refuses to start in authenticated private/free staging without this dedicated connection. Do not substitute the runtime, application, migration, or financial-worker credentials.

## Runtime behavior

- Poll interval: 30 seconds.
- Maximum batch size: 50 rows from each outbox per pass.
- Maximum attempts: 8, enforced both in the worker and in the database retry routines.
- Failed attempts record only the generic code `completion_failed`; raw database error details are not written to the outbox.
- Exhausted rows remain pending and require operator review. The worker logs a bounded count and does not silently discard them.
- The worker uses a pool capped at two connections and runs in the existing RINOVYX server process; no additional paid service is introduced.

## Verification

Before enabling authenticated staging, confirm:

- Migration 201 rehearsal and PostgreSQL integration tests pass.
- The worker startup privilege check succeeds using the dedicated login.
- A test identity-revocation event and a test account-suspension event both complete through the worker role.
- The corresponding outbox rows have `completed_at` set and the affected web sessions have `revoked_at` set.
- No exhausted outbox rows remain.
- The general runtime role cannot execute any completion or retry routine.

Do not merge or deploy this change solely on the basis of a successful migration rehearsal. The dedicated credential must be provisioned and the deployed worker readiness check must pass first.
