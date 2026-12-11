# Meta Instagram refresh worker: non-production database readiness

Status: preparation only. This runbook does not authorize or execute database changes, role creation, credential rotation, scheduling, deployment, or Meta API requests.

## Current verified boundary

- The feature branch contains Meta OAuth and encrypted provider-connection migrations 056 and 057.
- Both migrations reference the pre-existing `tenants` table; migration 057 also grants table access to the established `infinyx_app` role.
- The worker refresh orchestration is implemented behind a port, but no PostgreSQL adapter, durable queue, worker database identity, or scheduler is connected.
- The standard `db:migrate:up` command applies the repository's entire ordered migration chain. It is not a safe substitute for a narrowly scoped Meta migration run on an empty database.
- No migration has been run on the Render development database as part of this work.

## Safe execution sequence (requires separate Founder authorization)

1. Confirm the target by immutable Render database ID and verify it is the named disposable development database. Abort if the target is production, unknown, or not empty as expected.
2. Verify PostgreSQL version, database owner, installed extensions, schema state, migration ledger, and existing role attributes without printing connection strings or secrets.
3. Review the complete migration lineage and classify every migration 001–055 by schema dependencies, data effects, role changes, and irreversible operations. Do not infer safety from filenames or CI syntax checks.
4. Obtain explicit authorization for the exact baseline migration set and target. A grant to run migrations 056–057 alone does not authorize 001–055.
5. Apply only the approved baseline in a disposable environment, with a recorded migration ledger and stop-on-first-error behavior. Never run the unrestricted package script unless the approval explicitly covers the full chain.
6. Apply 056 and 057 only after their referenced schema, roles, grants, and RLS prerequisites are verified.
7. Implement the worker-specific database functions and least-privilege roles only after a separate review of function ownership, SECURITY DEFINER search paths, RLS behavior, function ACLs, and role membership.
8. Run real-PostgreSQL tests for concurrent claims, tenant isolation, stale/expired leases, compare-and-set rotation, privilege denial, and secret-safe error handling.
9. Do not provision a scheduler or deploy until the database URL previously exposed in chat has been rotated through the hosting provider, required secrets are provisioned through the secret manager, and Founder approval explicitly authorizes activation.

## Mandatory stop conditions

Stop without making changes if the database identity is ambiguous, the migration ledger is unexpected, a role already exists with unknown memberships or privileges, a migration has unreviewed data effects, required schema is missing, or a test requires production credentials.

## Secret handling

Never copy database URLs, passwords, Meta app secrets, encryption keys, access tokens, ciphertext, or provider response bodies into source control, logs, pull request comments, or chat. Use only the hosting provider's secure secret-management interface for credential rotation and provisioning.
