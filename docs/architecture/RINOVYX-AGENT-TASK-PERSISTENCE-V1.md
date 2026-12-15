# RINOVYX Agent Task Persistence — V1 Boundary

## Status

This change introduces local SQLite metadata persistence, tenant/persona namespace isolation, and a PostgreSQL-backed adapter using the existing authenticated tenant transaction boundary. The PostgreSQL migration and integration tests are now part of the branch; runtime wiring and production activation remain intentionally separate.

## Scope

- Persist bounded task lifecycle metadata only: task identifier, lifecycle status, execution state, start/finish timestamps and a short reason.
- Do not persist prompts, model output, customer content, tool arguments, provider credentials or secrets.
- Use optimistic revisions to reject stale updates.
- Treat work interrupted by process restart as unresolved. Never replay it automatically; reconcile its outcome before any retry.
- Restrict the SQLite database file to owner read/write permissions on POSIX systems.
- Namespace task identifiers by verified tenant context and one of the explicit persona IDs: `hana`, `hamid`, `rina`.

## Security boundary

The namespace adapter is not authentication. Its caller must derive `tenantId` from authenticated server-side identity and membership checks. Never accept tenant scope or persona authority directly from an untrusted request body.

The low-level SQLite adapter is single-process and its database is not encrypted. It must not be used for sensitive production records or shared multi-instance deployment. The namespace wrapper prevents accidental task-key collisions across tenant/persona scopes; it does not replace database row-level security or authorization.

## Production path

The PostgreSQL adapter uses the existing `TenantSqlPool` and `withTenantTransaction` path. It checks the authenticated principal against the verified transaction context, and the database enforces a composite `(tenant_id, agent_id, task_id)` key with forced RLS and no app-role DELETE privilege. Migration 095 and an opt-in PostgreSQL integration test cover persona separation, tenant membership denial, optimistic revisions and least-privilege grants. This adapter is not yet wired into AgentRuntime. Runtime wiring must fail closed if the initial reservation cannot be persisted; terminal-state write failures must remain visible and must never turn an unknown provider outcome into a retry.

## Independence policy

No external task queue, hosted memory product, paid API, external model provider or third-party task database is required by this foundation. Existing repository PostgreSQL is the intended production persistence substrate. Provider inference remains separately replaceable and disabled by default.

## Acceptance gates

1. Typecheck and build pass on the supported Node.js matrix.
2. Unit tests cover duplicate task IDs, optimistic revision conflicts, restart recovery, malformed identifiers, control characters, file permissions and tenant/persona namespace isolation.
3. PostgreSQL integration tests prove RLS isolation, active-membership enforcement and persona separation before production persistence is enabled.
4. Runtime wiring has explicit shutdown, timeout, cancellation, unknown-outcome and storage-failure behavior.
5. No merge or deployment occurs without owner approval.
