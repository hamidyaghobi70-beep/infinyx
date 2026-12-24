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

Quota reservation is serialized with transaction-scoped advisory locks at both source-global and source/tenant/day scopes. A reservation is recorded before provider execution; success/failure is appended as a separate event. The ledger is immutable and duplicate request events are idempotently rejected. Registry and ledger tables, trigger functions and quota functions are explicitly inaccessible to PUBLIC and `infinyx_app`. Quota mutation is encapsulated in narrowly validated `SECURITY INVOKER` functions with a fixed `pg_catalog, public` search path. The migration grants no access to a worker role; after a dedicated role is provisioned, its table and function privileges must be narrowly granted and verified under that role. The migration does not grant those privileges to any role. The new `createPostgresRinovyxRinaSourceRegistry` adapter in `src/persistence/postgres-rinovyx-rina-source-registry.ts` accepts a separate worker pool, verifies `current_user` on every transaction, applies short statement/lock timeouts, validates registry rows, and invokes quota functions without seller principals. It remains dormant until the dedicated database role and narrowly scoped grants are provisioned.

The migration intentionally grants no access to a worker role: no dedicated worker login has been provisioned or verified. The functions are SECURITY INVOKER, so a future worker identity must receive narrowly scoped table/function grants and be tested under its actual database role before any connector is enabled. No provider registry rows are seeded and no source is active by this migration.

## Required production wiring gates

The module deliberately uses injected ports. Before server or dedicated worker
registration, implement and test all of the following:

- A dedicated non-owner PostgreSQL worker login with narrowly granted access.
- A worker-only target query and worker-safe queue persistence adapter are now
  implemented in Migration 164 and
  `src/persistence/postgres-rinovyx-rina-worker-persistence.ts`. They use
  exact-login RLS policies and SECURITY INVOKER functions; they do not reuse
  the seller-authenticated queue adapter or fabricate a user principal.
  They still require the dedicated login, narrow grants and negative RLS tests
  on the actual staging database before activation.
- A server-side connector registry that validates provider business-use approval,
  approval reference, expiry, supported discovery modes, per-provider result
  caps, credentials and provider-specific rate limits.
- A durable usage/rate-limit ledger and retry/circuit-breaker policy. In-memory
  scheduling is only a wake-up trigger; it is not a source of truth for quotas,
  leases or durable work.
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

**RLS design:** both routines are `SECURITY INVOKER`, not `SECURITY DEFINER`.
The migration adds additive RLS policies to the forced-RLS tables used by the
worker. Each policy requires the exact `session_user =
'rinovyx_rina_worker'`; product and tenant visibility is further limited to
tenants with an enabled seller preference, and lead/event writes require the
matching tenant+user preference to remain enabled. The worker does not receive
`BYPASSRLS`, does not turn RLS off, and cannot access disabled sellers through
these policies. The existing tenant/user policies remain intact.

The adapter in
`src/persistence/postgres-rinovyx-rina-worker-persistence.ts` verifies
`current_user` on every transaction, applies statement/lock timeouts, validates
seller scopes and payload bounds, and does not fabricate an authenticated
seller principal.

The discovery event records `actor_user_id = NULL` and
`metadata.actor_kind = system_worker`; the system does not falsely attribute
an automated discovery action to the seller. Seller review events continue to
require a real `actor_user_id`.

### External provisioning runbook (not executed)

Only after the dedicated login is independently provisioned and its password
stored outside the repository, grant the following narrow privileges while
connected as a database owner. Do not grant `BYPASSRLS`, table ownership, or
membership in an application-owner role:

```sql
GRANT SELECT (tenant_id, user_id, enabled, discovery_modes, last_discovery_at, updated_at)
  ON public.rinovyx_rina_prospect_preferences TO rinovyx_rina_worker;
GRANT UPDATE (last_discovery_at)
  ON public.rinovyx_rina_prospect_preferences TO rinovyx_rina_worker;
GRANT SELECT (id, name, business_description)
  ON public.tenants TO rinovyx_rina_worker;
GRANT SELECT (tenant_id, archived_at, availability_status, stock_quantity,
              name, updated_at, product_id, category_code)
  ON public.products TO rinovyx_rina_worker;

GRANT SELECT (tenant_id, user_id, source, source_fingerprint, review_state,
              observed_at, lead_id)
  ON public.rinovyx_rina_leads TO rinovyx_rina_worker;
GRANT INSERT (lead_id, tenant_id, user_id, source, source_fingerprint, public_url,
              observed_at, intent, category_match, seller_can_fulfil,
              explicit_business_contact_invitation, score, priority, reasons,
              review_state, expires_at)
  ON public.rinovyx_rina_leads TO rinovyx_rina_worker;
GRANT UPDATE (public_url, observed_at, intent, category_match, seller_can_fulfil,
              explicit_business_contact_invitation, score, priority, reasons,
              expires_at, updated_at)
  ON public.rinovyx_rina_leads TO rinovyx_rina_worker;
GRANT INSERT (event_id, tenant_id, user_id, lead_id, actor_user_id, event_type, metadata)
  ON public.rinovyx_rina_lead_events TO rinovyx_rina_worker;

GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_list_targets(integer)
  TO rinovyx_rina_worker;
GRANT EXECUTE ON FUNCTION public.rinovyx_rina_worker_ingest_prospects(text, uuid, jsonb)
  TO rinovyx_rina_worker;
```

These grants are a runbook only; they have not been executed. The role is not
created by migration 164. The source-registry adapter also requires its own
separately reviewed narrow grants on the registry and quota functions. Before
activation, run negative cross-tenant/disabled-consent tests using the actual
worker login and verify `current_user` and `session_user` against the intended
role.

Automated tests cover login rejection, bounded target mapping, seller-scope
mismatch, approval-gated ingestion, exact-login RLS policy declarations and
non-attributed system discovery events. These are code-level checks; no Neon
migration or live worker execution has occurred.
