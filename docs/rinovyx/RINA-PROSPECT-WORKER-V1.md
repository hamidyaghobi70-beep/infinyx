# Rina Prospect Worker — Internal V1 Contract

## Status

The bounded, lifecycle-managed worker orchestration module is implemented in
`src/core/rinovyx-rina-prospect-worker.ts`. It is intentionally not registered
in the HTTP server runtime yet. This is not a live discovery service and must
not be represented as one.

## Seller consent

Migration 162 adds `rinovyx_rina_prospect_preferences`, disabled by default and scoped by tenant/user under forced RLS. The seller panel now exposes an explicit opt-in control for both discovery tracks. The authenticated API reads preferences with `marketing.read` and changes them with `marketing.manage`; successful changes are recorded in the security audit stream. Opt-in is permission to consider the seller for future discovery, not evidence that a source is connected or a search has run.

## Worker cycle

1. Ask the injected seller-target port for a bounded set of sellers who have
   explicitly enabled prospect discovery.
2. Validate tenant, user UUID, query and category bounds; collapse duplicate
   tenant/user targets.
3. Resolve currently approved and unexpired provider adapters for that seller.
   The approved-adapter resolver reserves durable source/tenant quota before
   every provider request and records bounded success/failure outcomes.
4. Execute only the seller-selected tracks (`related_pages` and/or
   `buyer_intent`) with independent adapter timeouts, source business-use
   approval checks, scoring, freshness checks and URL deduplication.
5. Persist qualified candidates through a seller-scoped queue port only.
6. Continue processing other sellers after a seller-specific provider or queue
   failure; report aggregate counts without exposing prospect content in logs.

The worker uses bounded concurrency (default 2, maximum 5), bounded target
batches (default 25, maximum 100), a minimum one-minute schedule interval and
exponential backoff after failures. It does not send messages, follow accounts,
publish content, or approve CRM promotion.

## Source registry and durable quota ledger

Migration 163 adds a control-plane registry for approved public-source connectors and an append-only usage-event ledger. Registry entries are disabled by default and carry an approval reference/expiry, supported discovery modes, bounded result caps, global and per-tenant daily request limits, health state and a secret-reference *name* only. Secret values and OAuth tokens are never stored in these tables.

Quota reservation is serialized with transaction-scoped advisory locks at both source-global and source/tenant/day scopes. A reservation is recorded before provider execution; success/failure is appended as a separate event. The ledger is append-only and duplicate request events are idempotently rejected. Registry and ledger tables, trigger functions and quota functions are inaccessible to PUBLIC and `infinyx_app`. The two quota mutation routines use guarded `SECURITY DEFINER` execution with fixed `pg_catalog, public` search paths; they set `row_security = on` and fail closed unless their function owner is a non-superuser without `BYPASSRLS`. The worker receives no direct read/write access to the usage ledger. It receives column-limited SELECT on source configuration and EXECUTE on the quota functions only. The `createPostgresRinovyxRinaSourceRegistry` adapter in `src/persistence/postgres-rinovyx-rina-source-registry.ts` verifies `current_user` on every transaction, applies short statement/lock timeouts, validates registry rows, and invokes quota functions without seller principals.

No worker login or grants are provisioned by Migration 163. No provider registry rows are seeded and no source is active by this migration. The quota functions' owner must remain a non-superuser without `BYPASSRLS`; the worker login itself receives no table DML rights on the usage ledger. Migration 165 adds a per-source/per-seller retry state table and retry-aware wrapper functions. The table is forced-RLS and stores only counters and timestamps—never provider error text, secrets or payloads. Retry state is updated in the same transaction as the append-only usage outcome.

## Required production wiring gates

The module deliberately uses injected ports. Before server or dedicated worker
registration, implement and test all of the following:

- A dedicated non-owner PostgreSQL worker login with narrowly granted access.
- A worker-only target query and worker-safe queue persistence adapter are now
  implemented in Migration 164 and
  `src/persistence/postgres-rinovyx-rina-worker-persistence.ts`. They use
  exact-login RLS policies and RLS-checked SECURITY DEFINER functions; they do not reuse
  the seller-authenticated queue adapter or fabricate a user principal.
  They still require the dedicated login, narrow grants and negative RLS tests
  on the actual staging database before activation.
- The source registry (Migration 163), PostgreSQL registry/usage adapter and
  `src/core/rinovyx-rina-approved-adapter-resolver.ts` are implemented. The
  resolver checks approved source metadata, resolves secret references through
  an injected secret provider, reserves source/tenant quota before each call,
  and records success/failure. Provider-specific connector factories and the
  actual secret-manager integration remain to be supplied; no live connector
  is configured.
- Durable per-source/per-seller retry and circuit-breaker state is implemented
  in Migration 165. Backoff is bounded from 30 seconds to one hour; five
  consecutive failures open the circuit for 15 minutes, followed by a single
  two-minute half-open probe lease. The retry-aware SQL wrappers serialize
  reservation/outcome transitions with a source+tenant advisory lock and call
  the existing quota-ledger routines in the same transaction. The durable
  quota ledger remains the source of truth for request limits; in-memory
  scheduling is only a wake-up trigger.
- Explicit runtime configuration and operational activation after the dedicated
  identity and staging database are available.

No connector credentials, Meta application, OAuth grant, live provider, database
migration or external service is configured by this change. With no approved
connectors, the worker creates no candidates and performs no queue write.

## Tests

`test/core/rinovyx-rina-prospect-worker.test.ts` covers tenant-scoped queue
selection, no-source/no-fake-lead behavior, seller failure isolation, malformed
seller target rejection and safe scheduling bounds.

## Worker persistence boundary (Migration 164)

Migration 164 adds two narrowly scoped worker routines:

- `rinovyx_rina_worker_list_targets(limit)` claims a bounded batch of sellers
  with enabled preferences and at least one active, non-archived, in-stock (or
  untracked-stock) product. It uses `FOR UPDATE SKIP LOCKED` and a durable
  `last_discovery_at` rotation cursor, so repeated batches do not starve
  sellers after the first page. It returns bounded business context, category and
  selected discovery modes; no customer/prospect contact PII is selected.
- `rinovyx_rina_worker_ingest_prospects(tenant,user,signals)` rechecks seller
  opt-in at write time, validates bounded evidence and writes the lead plus
  immutable discovery event in one transaction. Duplicate pending evidence is
  refreshed; reviewed records are not reopened.

**RLS design:** the two routines use narrowly scoped `SECURITY DEFINER`
execution, but they do not disable RLS. They set `row_security = on`, and
fail closed unless their function owner is a non-superuser role without
`BYPASSRLS`. Forced RLS remains active for the table owner. The additive
policies require the exact `session_user = 'rinovyx_rina_worker'`; product and
tenant visibility is limited to tenants with enabled seller preferences, and
lead/event writes require the matching tenant+user preference to remain enabled.
The worker login itself receives EXECUTE only, not direct table DML privileges.
This prevents it from bypassing the payload validation by writing directly to
the queue. Existing tenant/user policies remain intact.

The adapter in
`src/persistence/postgres-rinovyx-rina-worker-persistence.ts` verifies
`current_user` on every connection transaction, applies statement/lock
timeouts, validates seller scopes and payload bounds, and does not fabricate
an authenticated seller principal.

The discovery event records `actor_user_id = NULL` and
`metadata.actor_kind = system_worker`; the system does not falsely attribute
an automated discovery action to the seller. The worker RLS policy allows
only this system-discovery event shape. Seller review events continue to
require a real `actor_user_id`.

### External provisioning runbook (not executed)

Provision the dedicated login separately, store its password outside the
repository, and ensure the migration/function owner is a non-superuser role
without `BYPASSRLS`. If the function owner has either privilege, the routines
refuse to run. Do not grant the worker `BYPASSRLS`, table ownership, or
membership in an application-owner role.

The worker login needs only column-limited source-registry SELECT and function
EXECUTE grants:

```sql
GRANT SELECT (source_key, enabled, allowed_modes, approval_reference,
              approval_expires_at, secret_reference_name, max_results_per_request,
              global_daily_request_limit, tenant_daily_request_limit,
              health_state, config_revision)
  ON public.rinovyx_rina_prospect_sources TO rinovyx_rina_worker;
GRANT EXECUTE ON FUNCTION public.reserve_rinovyx_rina_prospect_source_usage_with_retry(varchar, text, uuid, varchar, uuid)
  TO rinovyx_rina_worker;
GRANT EXECUTE ON FUNCTION public.record_rinovyx_rina_prospect_source_result_with_retry(varchar, text, uuid, varchar, uuid, varchar, smallint)
  TO rinovyx_rina_worker;
GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_list_targets(integer)
  TO rinovyx_rina_worker;
GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)
  TO rinovyx_rina_worker;
```

Do not grant direct SELECT/INSERT/UPDATE privileges on the usage ledger or on
tenant, product, preference, lead or event tables to the worker. The guarded
functions use their non-bypass owner privileges, while RLS policies evaluate
the immutable `session_user` login and active seller consent. The source
registry SELECT exposes configuration metadata and secret-reference names
only; secret values remain in the external secret manager.

These grants are a runbook only; they have not been executed. The role is not
created by migration 164. Before activation, run negative cross-tenant and
disabled-consent tests using the actual worker login and verify both
`current_user` and `session_user` against the intended role.

Automated tests cover login rejection, bounded target mapping, seller-scope
mismatch, approval-gated ingestion, exact-login RLS policy declarations,
non-attributed system discovery events, approved-adapter resolution, quota
reservation ordering and provider failure recording. These are code-level checks; no Neon
migration or live worker execution has occurred.


### Runtime activation gate (Migration 165+)

The Rina prospect worker is disabled by default. To enable its lifecycle in a
non-production authenticated runtime, configure both
`RINOVYX_RINA_PROSPECT_WORKER_ENABLED=true` and
`RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL` using the dedicated
`rinovyx_rina_worker` login for the same database. Startup verifies the exact
login and the presence of the seller-target, prospect-ingest, and retry-aware
source functions before registering the worker. The worker pool is separately
closed during Core shutdown.

The current server composition deliberately supplies an empty provider-factory
registry. Therefore this gate only enables the internal worker lifecycle and
seller/registry plumbing; it does **not** activate live prospect searches. No
provider is called until a provider-specific factory is implemented, reviewed,
registered, and backed by an enabled, healthy source row with valid commercial
approval and secret reference. Secret references resolve only from server-side
environment variables in this initial composition; they are never exposed to
the browser or written to the source registry. Keep the flag off until the
worker database role, Migrations 163–165, and grants have been provisioned.

Migration 165 retry state is keyed by `(source_key, tenant_id, subject_id)`,
so one seller's provider failures do not suppress another seller in the same
tenant. Daily request quotas remain tenant-scoped as designed.
