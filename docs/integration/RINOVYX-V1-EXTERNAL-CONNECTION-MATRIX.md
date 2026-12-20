# RINOVYX V1 — External Connection & Operational Readiness Matrix

**Status date:** 2026-12-20  
**Assembly branch:** `integration/rinovyx-v1-staged-assembly-20261220`  
**Purpose:** distinguish code-level integration from a provisioned, reachable, tested external service. No credential values belong in this document or the repository.

## Readiness rule

A connection is complete only when all four conditions are evidenced on the same staging candidate:
1. the application adapter and route are mounted in the real server composition;
2. the required environment and secret references are provisioned in the target environment;
3. a non-production end-to-end test proves authentication, authorization, failure handling and recovery;
4. operational ownership, monitoring, rotation and rollback are documented.

A green unit/CI run proves code behavior in its test environment. It does not prove that a live provider, DNS record, secret, bucket, bank account or deployment exists.

## Connection matrix

| Connection | Repository integration | Required external provisioning | Current state / release gate |
|---|---|---|---|
| PostgreSQL | Pool, tenant transaction/RLS boundaries, schema readiness and migration runner exist. | Private staging database, least-privilege runtime role, TLS CA/server name, backup and restore. | Code and CI integration tested; real staging DB and restore rehearsal unverified. |
| Identity / OIDC | BFF login, callback, session, CSRF, logout and revocation path; Keycloak/PostgreSQL interoperability test. | OIDC issuer, client registration/secret, HTTPS callback and public origin, MFA ACR/AMR, independent 32-byte session/transaction/rate-limit keys. | Code and Keycloak CI tested; live IdP/client, callback and secrets not provisioned/verified. Runtime is opt-in via `RINOVYX_AUTHENTICATED_API_ENABLED=true`. |
| Marketplace domain / storefront routing | Public catalogue, host-bound marketplace config, seller subdomain resolution and dynamic marketplace return links. | Registered base domain, wildcard seller-subdomain DNS, TLS certificates, ingress host preservation, configured `RINOVYX_BASE_DOMAIN`. | Code-level host validation and custom-domain browser/API tests exist; DNS/TLS/ingress and real domain routing unverified. Never trust forwarded host as a substitute for trusted ingress configuration. |
| Private product media | Upload/download adapters use S3 Signature V4 and server-side object keys; disabled by default. | S3-compatible HTTPS endpoint, private bucket, access key/secret, region, lifecycle/retention, least-privilege bucket policy, backup and malware/content scanning decision. | Fail-closed. Requires `RINOVYX_OBJECT_STORAGE_ENDPOINT`, `RINOVYX_OBJECT_STORAGE_BUCKET`, `RINOVYX_OBJECT_STORAGE_ACCESS_KEY_ID`, `RINOVYX_OBJECT_STORAGE_SECRET_ACCESS_KEY`, `RINOVYX_OBJECT_STORAGE_REGION` and explicit operator confirmation `RINOVYX_OBJECT_STORAGE_PRIVATE_BUCKET_CONFIRMED=true`. No provider/bucket is verified. |
| Seller assistant | Seller-facing assistant UI/API is present on the founder-decision workstream; current integration must preserve tenant-scoped tools and read-only V1 permissions. | No external provider is approved for the zero-spend baseline. If local inference is later approved, private loopback endpoint, model, quota and durable usage accounting are required. | Do not equate the local companion responder with a completed, tool-connected seller assistant. Validate the exact candidate's route, tools and tenant isolation before acceptance. |
| Buyer assistant | Public assistant adapter is restricted to public marketplace catalogue fields; rate limit is database-backed. | Approved local inference runtime and model; independent quota/cost accounting before any metered provider. | Provider is opt-in and currently shares the Rina local provider path. No external/paid provider is approved. Keep unavailable/fail-closed when provider is absent. |
| Rina marketing assistant | Draft-only marketing adapter and output grounding checks exist; external processing is opt-in. | Approved local inference endpoint/model and durable token-budget reservation/reconciliation; approved brand portrait asset source. | No production provider activation. Marketing provider currently accepts loopback HTTP only; external processing and publishing remain disabled. Seller/buyer/Rina budgets must be independently accounted before any metered provider. |
| Bank / PSP / deposits / refunds | Order-intent, deposit policy and financial lifecycle code exist in the candidate; no claim of bank verification or refund execution. | Founder-approved bank/PSP, legal/accounting approval, merchant account, verified transaction feed/webhooks, refund API, reconciliation and incident procedures. | Code-level policy only. No provider or credentials selected. Live collection, refund, settlement and public checkout activation remain disabled pending founder/legal/banking approval and integrated financial acceptance. |
| Delivery confirmation / objection | Current seller fulfilment state machine records preparation, dispatch and completion; it does not implement the founder-approved seller delivery notice plus 2-hour buyer confirmation/objection deadline. | Persisted delivery-notice event/deadline, buyer confirmation and objection commands, dispute hold, authorized resolution, idempotent deadline worker and statutory-rights path. | Not implemented; tracked by Issue #338. Seller completion must not release deposit or recognize commission until this state machine and its concurrency/race tests are complete. |\n| Sales attribution | 30-minute single-use proof issuance/consumption exists; current order-intent route and migration 106 require valid proof for every storefront order. | Canonical qualifying attribution event and 30-day server-side eligibility window; unknown-provenance fallback and proof replay/expiry behavior. | Policy/code mismatch tracked by Issue #340. The 30-day eligibility window is distinct from 30-minute token TTL; do not activate checkout or alter eligibility semantics until the qualifying event is explicitly resolved and tested. |\n| Reviews / trust | PR #332 contains seller/public/platform review routes, UI, moderation logic and six migrations numbered 105–110. The current candidate already uses 105–114 for marketplace, attribution and deposit policy. | Ordered migration graph, staging data, moderation permissions and browser/API acceptance. | Not yet assembled. Directly applying PR #332 migrations would collide with existing migration IDs and may replace receipt-confirmation behavior. Port as a reviewed forward-only sequence after auditing dependencies, function semantics, permissions and financial regression coverage. The proposed buyer receipt/payment attestation is not a substitute for the missing 2-hour delivery-notice state machine. |
| Hosting / ingress / secrets / observability | Server supports explicit private-staging mode and validates required settings. | Private runtime, persistent `/data`, secret manager, HTTPS ingress, health probes, log/metric/alert routing, backup/restore and rollback. | Not provisioned or verified. Private staging requires `NODE_ENV=staging`, `RINOVYX_DEPLOYMENT_ENV=private-staging`, `HOST=0.0.0.0`, authenticated API enabled, persistent audit DB path and PostgreSQL TLS CA/server name. |
| CI / browser acceptance | Cross-platform Node 22/24 CI, PostgreSQL RLS, historical migration upgrade, Keycloak interoperability, dependency audit and Chromium RTL E2E. | Branch protection / required checks and a protected staging environment. | Code/test pipeline passed on documented exact commits. CI is not a substitute for live staging acceptance or release authorization. |

## Dependency and execution boundaries

- **Unified engineering ownership:** Core Engine, order state machine, inventory semantics, delivery confirmation/objection, payment/deposit, commission, settlement, refund, financial ledger, seller panel, marketplace, identity, storage, assistants, deployment and observability are all within this assembly scope.
- **Mandatory controls:** financial and security changes require dependency analysis, migration-upgrade tests, idempotency/concurrency tests, tenant-isolation checks, failure/recovery tests and independent review. Unified ownership does not waive these controls.
- **Product/legal/founder gate:** approved seller/buyer terms, seller contact disclosure, shipping promise and payer, bank/PSP selection, live money movement, and final brand master assets.
- **Older seller panel PR #238:** divergent historical branch; use as a reference for selective UI/accessibility improvements only. Do not merge its history or migration wholesale.
- **Founder-decision PR #337:** separate stacked branch with current product decisions, category policy, assistant wiring and Core/financial changes. Do not merge wholesale; reconcile file-by-file against the current candidate and port only compatible changes with tests.
- **Verified-review PR #332:** separate branch with a migration-prefix conflict and payment-attestation work. Integrate only after the migration graph is reconciled and financial/security regression tests pass.

## Staging acceptance sequence

1. Provision private staging PostgreSQL, OIDC, secrets, persistent storage, domain/DNS/TLS and ingress; validate config without printing secret values.
2. Start the server in private-staging mode; verify schema readiness, OIDC discovery/login/callback/session/CSRF/logout and tenant isolation.
3. Create a fresh seller workspace; create and publish a store; verify product/catalogue operations and private media fail-closed or succeed against the approved private bucket.
4. Open marketplace on the base domain and a seller subdomain; verify search, filters, pagination, product/shop navigation and public-only buyer-assistant context.
5. Exercise seller assistant and Rina draft flows with separate roles, tenant scope, quotas and no unapproved external calls.
6. Run the integrated Core Engine order/delivery/objection/payment acceptance suite, including concurrency, idempotency, ledger reconciliation and tenant-isolation cases.
7. Port the PR #332 review capability into new ordered migrations after dependency analysis; run review/moderation acceptance including receipt confirmation, payment-attestation, open-case blocking and order-state transitions.
8. Complete backup/restore, monitoring, incident/rollback rehearsal and a final exact-SHA security review.
9. Keep live payments, public checkout activation, production migrations, merge and deployment behind explicit founder approval.

## Current decision

The application has meaningful code-level integrations, but **RINOVYX is not yet a provisioned staging system and is not production-ready**. The next engineering work is to complete the non-Core assembly and produce an executable, secret-safe staging runbook; external service provisioning must use approved accounts and credentials rather than guessed values.
