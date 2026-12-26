# RINOVYX Rina prospect worker runbook

## Security boundary

The Rina prospect worker is disabled by default. It must not use the privileged migration identity `rinovyx_app`.

Migration 202 provisions two separate database roles:

- `infinyx_rina_worker_executor`: `NOLOGIN NOINHERIT NOBYPASSRLS`. It owns the six Rina `SECURITY DEFINER` routines and receives only the column-level table privileges those routines require. The existing RLS policies remain active because this owner does not bypass RLS.
- `rinovyx_rina_worker`: dedicated `LOGIN NOINHERIT NOBYPASSRLS`, connection limit 2, no role memberships, no table-level or sequence privileges. It can read only approved source-registry metadata columns and execute the four worker-facing functions.

The worker login cannot read seller preferences, products, tenants, leads, lead events, usage events, or retry state directly. RLS policies scope function access using the authenticated `session_user` value `rinovyx_rina_worker`. The executor functions verify both the worker session identity and that their own function owner does not have `BYPASSRLS`.

Migration 202 does not set a database credential.

## Provisioning

After migration 202 has passed PostgreSQL rehearsal and is applied to the intended staging database:

1. Set a unique password for `rinovyx_rina_worker` using the database provider's secure role/credential interface. Do not paste it into source control, issue comments, or chat.
2. Set `RINOVYX_RINA_PROSPECT_WORKER_DATABASE_URL` in the RINOVYX service to the same PostgreSQL host, port, and database as `DATABASE_URL`, using username `rinovyx_rina_worker` and that password.
3. Keep `RINOVYX_RINA_PROSPECT_WORKER_ENABLED=false` until the approved provider adapters, their API permissions, seller-consent behavior, quota limits, and operational review are complete.
4. Do not substitute `rinovyx_app`, `infinyx_app`, or `rinovyx_runtime` credentials.

When enabled, startup validates the exact worker login, role flags, absence of role memberships, function ownership and row-security settings, function execution grants, source-registry column access, and absence of unexpected table, column, sequence, or SECURITY DEFINER privileges. Any mismatch fails closed.

## Operational and privacy constraints

- The current worker has no provider factories configured. It does not perform external scraping or outreach until a reviewed provider adapter is added.
- Discovery is limited to seller preferences with explicit opt-in and enabled discovery modes.
- A prospect signal is stored as a pending lead for seller review. The `explicit_business_contact_invitation` field is evidence/metadata; it does not itself send a message.
- No automatic messages, calls, or contact attempts are enabled by this worker.
- Transfer into a seller CRM or any seller-directed action must follow the seller's explicit authorization and the approved product workflow.
- Source credentials are not stored in the database. The source registry contains only a secret-reference name; actual values remain in the service secret manager.
- The worker runs in the existing RINOVYX server process with a pool capped at two connections. It does not require a separate paid service.

## Verification before activation

- Migration 202 rehearsal and the Rina PostgreSQL integration test pass.
- The worker can list only consent-enabled targets through the SECURITY DEFINER API.
- Ingest succeeds only for the matching enabled seller preference and records a pending lead plus a discovery event.
- Source reservation and outcome recording work through the retry wrappers, with quota and circuit state protected by RLS.
- The worker login cannot directly read seller, product, tenant, lead, event, or retry tables.
- The worker login cannot execute the internal base quota functions or any unexpected SECURITY DEFINER routine.
- No source provider is activated until its API terms, authorization, cost, rate limits, and data-retention requirements are approved.

Do not enable the worker merely because its database role exists. Enablement requires the provider and consent gates above to pass independently.
