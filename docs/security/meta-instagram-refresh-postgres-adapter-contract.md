# Meta Instagram refresh worker: PostgreSQL adapter contract

Status: design only. This document does not authorize or implement a migration, database role, credential, scheduler, deployment, or live Meta refresh.

## Why the adapter is not wired to the tenant repository

`createPostgresMetaProviderConnectionRepository` requires a `TenantTransaction` created after an authenticated principal and active tenant membership have been verified. A scheduled worker has no user session and must not manufacture one, impersonate a store owner, or reuse a tenant transaction context.

The worker therefore needs a separate database capability. It must not receive the ordinary `infinyx_app` login, membership in `infinyx_platform_finance_api`, table-wide access, or an unrestricted connection string. The existing Meta connection table is FORCE-RLS tenant scoped; bypassing that boundary must be confined to narrowly audited database functions.

## Required durable work state

The durable work record is keyed by `(tenant_id, provider, provider_account_id)` and is tied by a composite foreign key to the matching Meta connection. It contains only scheduling metadata:

- `due_at`, `lease_id`, `lease_expires_at`, `attempt_count`, `last_outcome`, `last_attempt_at`, and bounded retry metadata.
- No plaintext access token, encryption key, provider response, raw exception, or ciphertext copy.
- A due row is eligible when its schedule is due and its lease is absent or expired.
- Retry scheduling uses bounded exponential backoff with jitter, a maximum attempt policy, and a terminal/manual-review state for non-retryable provider outcomes.

The migration must define how existing connections are backfilled and how newly connected or rotated credentials schedule the next refresh. No implicit mass refresh should occur on migration.

## Narrow database operations

The adapter may call only these narrowly typed operations, all parameterized and all returning bounded results:

1. **claim due work**: atomically select due rows with row locking and `SKIP LOCKED`, assign a cryptographically random lease identifier and expiry, increment attempts, and return at most 100 exact `(tenant_id, provider, provider_account_id, lease_id)` tuples. Concurrent workers must never receive the same active lease.
2. **load leased connection**: return one connection only when all four tuple fields match and the lease is still active. The operation returns the encrypted token envelope and the minimum metadata needed for refresh; it never returns unrelated tenant rows.
3. **finish lease**: compare-and-set on the exact four-field tuple. Accept only the classified outcomes `rotated`, `conflict`, or `failed`; persist next due/retry state and release the lease atomically. A stale or expired lease must affect zero rows.
4. **persist rotated token**: compare-and-set on tenant, provider, account, old ciphertext, old issue time, old expiry, and current active lease. A stale worker must not overwrite a newer token. The network request must happen outside a database transaction.

A failed finish operation leaves the lease to expire naturally; the worker must not fabricate a successful release.

## Database privilege boundary

- A non-login worker API role has no table privileges and no membership in application or finance roles; it receives EXECUTE only on the four audited entry points.
- Any SECURITY DEFINER implementation must have a fixed safe `search_path`, schema-qualified object references, a non-login function owner, revoked PUBLIC EXECUTE, and explicit function ACLs.
- The function owner’s RLS behavior must be deliberate and tested. Do not solve cross-tenant scheduling by granting BYPASSRLS to a login role, granting direct table access, or disabling FORCE ROW LEVEL SECURITY.
- If a narrowly scoped privileged function owner is required, it must have no interactive login, no superuser/role-creation/database-creation rights, no inherited application privileges, and only the minimum table/sequence rights. Audit its ownership and effective privileges in the migration itself.
- The migration must fail closed if pre-existing roles, memberships, function owners, or ACLs differ from the expected clean state. It must never adopt unknown roles or silently broaden privileges.

## Required integration tests before enabling a scheduler

- Two concurrent claimers cannot claim the same due row; `SKIP LOCKED` behavior is exercised against real PostgreSQL.
- Claim limit is enforced in SQL, not only in TypeScript.
- A claim from tenant A cannot load or finish tenant B work, even with a valid account identifier and lease identifier from another row.
- Wrong, expired, replaced, or replayed lease identifiers affect zero rows.
- Lease expiry permits recovery after worker termination; finishing after expiry cannot commit a stale result.
- A stale token ciphertext/version cannot replace a newer credential (compare-and-set).
- Rotation HTTP requests run without an open database transaction.
- The worker API role cannot SELECT/INSERT/UPDATE/DELETE the tables, read MFA/signing-key data, or execute unrelated finance/security functions.
- `infinyx_app` cannot execute worker-only functions or inherit worker role membership.
- Returned errors and logs contain no token, ciphertext, key material, provider response body, or raw database exception.

## Activation gates

Do not add a cron job or deploy a worker until the migration and real-PostgreSQL privilege/concurrency tests pass, the worker secret is provisioned through the hosting secret manager, credential rotation has been completed for any previously exposed database URL, and a Founder approval explicitly authorizes the operational activation. This design document alone authorizes none of those actions.
