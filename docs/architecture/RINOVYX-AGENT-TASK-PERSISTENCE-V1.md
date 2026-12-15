# RINOVYX Agent Task Persistence — V1 Boundary

## Status

This change introduces a local persistence adapter and a namespace boundary for agent task metadata. It is an engineering foundation, not a production-ready persistence deployment.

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

Before production use, replace or complement the local adapter with a PostgreSQL-backed implementation using the existing database pool, tenant-scoped composite keys, least-privilege database role and row-level security. Add migration and integration tests proving cross-tenant and cross-persona isolation. Wire persistence into the runtime only after its failure semantics are defined: dispatch must fail closed if the initial reservation cannot be persisted; terminal-state write failures must remain visible and must never turn an unknown provider outcome into a retry.

## Independence policy

No external task queue, hosted memory product, paid API, external model provider or third-party task database is required by this foundation. Existing repository PostgreSQL is the intended production persistence substrate. Provider inference remains separately replaceable and disabled by default.

## Acceptance gates

1. Typecheck and build pass on the supported Node.js matrix.
2. Unit tests cover duplicate task IDs, optimistic revision conflicts, restart recovery, malformed identifiers, control characters, file permissions and tenant/persona namespace isolation.
3. PostgreSQL integration tests prove RLS isolation before production persistence is enabled.
4. Runtime wiring has explicit shutdown, timeout, cancellation, unknown-outcome and storage-failure behavior.
5. No merge or deployment occurs without owner approval.
