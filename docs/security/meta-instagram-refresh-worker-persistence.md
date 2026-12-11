# Meta Instagram refresh worker — persistence design

## Status and boundary

Design only. This document does not create database objects, provision a login, run migrations, schedule a job, connect a Meta account, or enable token refresh. The current worker remains an orchestration interface; it is not operational.

## Required database boundary

The worker must not reuse `infinyx_app`, an authenticated user's tenant transaction, a finance role, or a superuser connection. Use a dedicated non-login capability role named `infinyx_meta_refresh_worker`. A deployment-specific LOGIN principal may be provisioned separately and granted membership only after its secret is delivered through the host's secret manager. Do not grant this role to the ordinary application or finance roles.

The role must have no SUPERUSER, BYPASSRLS, CREATEDB, CREATEROLE, or REPLICATION attributes. It must have no direct table privileges. Its only database capabilities should be EXECUTE on narrowly scoped, reviewed routines for claiming, loading, and finishing refresh work.

## Durable work model

A future migration should introduce a refresh-work table keyed by tenant, provider, and provider account. It should record due time, bounded lease identifier and expiry, attempt count, last classified outcome, and timestamps. It must not store plaintext tokens, encryption keys, provider responses, or raw exception messages.

The claim routine must atomically select due, unleased/expired work using row locking with SKIP LOCKED, issue fresh unpredictable lease identifiers, cap batch size at 100, and return only tenant ID, provider account ID, and lease ID. Concurrent workers must never receive the same active lease.

The load routine must require the exact tenant/account/lease tuple and a non-expired lease, then return only the encrypted credential material and the minimum metadata required for refresh. It must not accept a caller-supplied tenant as authorization by itself. The routine must bind every read to the active lease and the exact provider account.

The finish routine must require the same tuple and lease, classify only `rotated`, `conflict`, or `failed`, persist no provider error text, and release the lease atomically. Stale or mismatched leases must update zero rows and must not affect another tenant's work.

## RLS and SECURITY DEFINER review gate

Cross-tenant scheduling cannot be implemented by casually disabling RLS or granting BYPASSRLS. If narrowly scoped SECURITY DEFINER routines are selected, each routine must use a fixed safe search_path, fully qualified object names, strict input validation, a non-login owner with only the minimum required privileges, revoked PUBLIC EXECUTE, and explicit grants to the worker capability role. Review FORCE ROW LEVEL SECURITY behavior and function-owner privileges against the actual migration role before writing SQL. Do not assume that SECURITY DEFINER automatically bypasses RLS.

Prefer a design in which tenant-scoped credential access remains enforced by an auditable database routine and compare-and-swap rotation. The existing application repository is bound to an authenticated tenant transaction and cannot be reused directly by an unattended worker.

## Scheduling and failure behavior

The host scheduler should invoke a bounded worker pass at a controlled interval. The scheduler must be idempotent; a missed tick must not lose due work. Expired leases must become reclaimable. Provider calls occur outside database transactions. Persist the refreshed encrypted token only through tenant/account-scoped compare-and-swap against the exact prior ciphertext and token timestamps.

Use bounded retries with backoff for transient failures and stop retrying credentials that are expired or permanently invalid until a user reconnects. Logs and metrics may include counts and classified outcomes only; never tokens, ciphertext, encryption keys, provider bodies, tenant secrets, or raw exceptions.

## Required validation before implementation

- Migration tests prove no direct table access is granted to PUBLIC, `infinyx_app`, finance roles, or the worker capability role.
- Privilege tests prove the worker role has no elevated role attributes and only the intended routine EXECUTE grants.
- Concurrency tests prove simultaneous claims do not overlap and leases expire/reclaim correctly.
- Tenant-isolation tests prove a lease cannot load or finish another tenant's account.
- Stale-lease tests prove old workers cannot finish or overwrite newer work.
- Token rotation tests retain the existing compare-and-swap guarantees.
- Failure tests prove provider/database details are not persisted or returned.
- CI validates migration syntax and unit/contract tests; a successful CI run does not authorize or perform migration execution.

## Explicitly not authorized by this design

No database migration execution, DB role/login provisioning, secret creation or rotation, scheduler creation, deployment, live Meta OAuth, token refresh, publishing, messaging, or outreach.
