# RINOVYX External Dependency Boundary — V1

## Binding decision

For RINOVYX V1, the only general-purpose infrastructure service intentionally procured from an outside provider is application hosting (compute/networking supplied by the selected host). RINOVYX owns its application logic, APIs, data model, orchestration, business rules, agent engines, memory boundaries, task scheduling, observability and operational automation.

This decision does not mean that software can replace physical or regulated networks. Banking/payment rails, telecom/SMS delivery, internet transit, DNS/domain registration, certificate trust and social-network platforms remain external edge systems when a product flow genuinely requires them. They are not to be used as substitutes for RINOVYX-owned business logic. Each must be isolated behind a narrow adapter, use only official interfaces, fail safely, and be replaceable without rewriting the platform.

## Dependency classes

### A. RINOVYX-owned software — implement internally

- Public and authenticated application APIs, business workflows and policy enforcement.
- Core Engine, Intelligence Core, and independent HANA, HAMID and RINA engines.
- Tenant/persona-scoped memory, task metadata, evaluation and versioning.
- Task scheduling and durable execution metadata; use PostgreSQL-backed coordination rather than a hosted queue.
- Authentication/session orchestration, authorization, MFA policy enforcement, audit records and rate limiting. The identity protocol implementation can remain standards-based; the identity provider itself should be self-hosted under RINOVYX control.
- Relational persistence, schema migrations, backup/restore orchestration and data portability.
- Private file storage, metadata, quotas, integrity checks and access authorization. Use a local filesystem adapter on the host for V1; do not require a third-party S3/object-storage service.
- Structured logs, metrics, health checks, diagnostics and alert rules that can run on the selected host.
- Model registry, inference gateway, quotas, resource accounting and safe model lifecycle. No hosted LLM API is a core runtime dependency.
- Internal notifications and in-product messaging. Do not build telecom delivery networks or claim that an internal notification is an SMS.
- QR generation, referral/link tracking foundations, attribution evidence and internal reporting where already in V1 scope.

### B. Self-host on the selected application host

- PostgreSQL (or another explicitly approved local relational service only if measured requirements justify it).
- Identity provider supporting the existing OIDC integration (for example, a self-hosted OIDC server). Its issuer URL must resolve to infrastructure controlled by RINOVYX; no consumer identity SaaS is required.
- Local filesystem/blob storage, with tenant-scoped metadata in PostgreSQL.
- Local inference runtime and approved model artifacts, only after license review and measured capacity validation.
- Local worker/scheduler processes and observability components.
- Backup encryption, rotation, restore drills and host monitoring.

The application-host provider is a rented physical/virtual infrastructure substrate, not an application-data or AI decision provider. Avoid optional managed add-ons unless a documented exception is approved.

### C. External edge integrations — cannot honestly be replaced by application code

- Bank account verification, bank transfer rails, settlement and payment gateway acquiring/confirmation.
- SMS/voice carrier delivery, if phone OTP or transactional SMS is required.
- Internet transit, domain registration/DNS and publicly trusted TLS certificate issuance/renewal.
- Social networks and marketplaces when users explicitly choose to publish or retrieve information there.
- Email delivery only if product requirements make email a required communication channel.

These integrations are out-of-process dependencies, not the platform's source of truth. Keep provider-specific code in adapters; validate signed callbacks, authenticate outbound requests, enforce timeouts/rate limits, persist idempotency keys and immutable event evidence, and represent ambiguous outcomes as unknown/reconciliation-required. Do not auto-replay financial or externally visible actions with uncertain outcomes. Provide a manual or alternative flow where possible.

For V1, automated social posting, promotional messaging and other previously excluded growth features remain out of scope. Do not add a new external integration just because it is available.

## Repository audit snapshot (branch at decision date)

| Area | Current evidence | V1 direction |
|---|---|---|
| Application APIs | Express routers and application-owned API composition | Keep internal; no API gateway SaaS |
| Database | PostgreSQL pool, migrations, tenant transactions and RLS | Self-host PostgreSQL on selected host |
| Identity | OIDC BFF and JWKS discovery use a configured issuer | Retain OIDC protocol; self-host issuer/provider; remove consumer identity SaaS dependency |
| AI | ModelPort currently has a disabled safe default; no live provider is enabled by this code | Implement local inference adapter and server-side allowlisted registry; no hosted LLM |
| Task queue | Existing in-process scheduler foundations and durable task metadata | Use local workers + PostgreSQL leases/records; no hosted queue |
| Memory | Guarded memory ports and local stores | Keep tenant/persona isolation; no hosted memory/vector service |
| File/object storage | Tenant-scoped local private filesystem blob store now supports atomic no-overwrite writes, 0600 files, tenant namespace isolation, bounded size/type validation, SHA-256 metadata, safe reads and deletes; S3 URL signer remains separate legacy adapter code | Use the local filesystem store for V1; PostgreSQL remains authoritative for ownership/content-type/hash metadata. HTTP upload/download authorization and DB metadata integration remain required before production use |
| Payments | Subscription payment processing is a provider-neutral reconciliation/application contract, not a live gateway integration | Use official bank/gateway rails only where required; keep all accounting and idempotency inside RINOVYX |
| SMS/social/email | No V1 permission to add automatic promotional delivery or social posting | Keep out of V1 unless a mandatory authentication/transactional requirement is separately approved |
| Observability | Pino/local runtime logging | Keep local; no observability SaaS requirement |
| Deployment | Application runtime is independent of Cloudflare Workers | Do not make Cloudflare or another edge deployment product a runtime prerequisite |

This is a repository snapshot, not proof that every path has passed production validation. Any new connector or SDK must be added to this inventory before use.

### Local private blob store implementation boundary

`src/storage/local-private-blob-store.ts` is an internal filesystem implementation, not a complete upload API. It writes opaque object IDs beneath a SHA-256 tenant namespace, rejects symlinked root/tenant directories, creates files with owner-only permissions, uses a same-directory temporary file plus atomic no-overwrite link, enforces an administrator-configured byte ceiling and allowlisted media types, and returns SHA-256/size metadata. Reads return bytes plus a freshly computed hash; the caller must compare that hash and size with the authoritative PostgreSQL metadata row. Content type is intentionally not inferred from the filesystem. The store does not expose filesystem paths or public URLs.

Not yet implemented: authenticated HTTP upload/download routes, streaming multipart parsing, malware scanning, database metadata lifecycle, quota reservation/settlement, orphan reconciliation, backup/restore integration, and production filesystem mount hardening. Do not mark the blob path production-ready until those gates pass.

## Engineering rules

1. No business-critical logic, customer data, agent memory, prompts, model output or financial ledger is authoritative in an external SaaS.
2. Every optional integration has an internal port and a replaceable adapter. No vendor SDK leaks into domain logic.
3. All outbound endpoints are server-configured and allowlisted. Never accept arbitrary endpoint URLs, credentials or provider selection from a tenant prompt or client request.
4. Network calls have bounded timeouts, response-size limits, retry budgets and explicit failure/unknown states.
5. Side-effecting operations require idempotency, durable evidence and reconciliation. Never infer success from a timeout or transport exception.
6. Tenant and persona isolation applies to storage, caches, task records, logs, model context and backups.
7. External callbacks are authenticated and replay-protected; financial callbacks are verified against the provider's authoritative evidence before ledger mutation.
8. Build only the internal capability RINOVYX needs. Do not attempt to recreate telecom carrier networks, banks, payment schemes, public certificate authorities or social platforms.
9. Keep the system deployable to a plain Linux host using documented, reproducible configuration. Do not make Cloudflare Workers, hosted inference, hosted queues, hosted object storage or observability SaaS mandatory.
10. No host purchase, paid API, model download or service subscription is authorized until the application passes local acceptance gates and the exact next test requires a hosted environment.

## Delivery sequence before asking the owner to procure hosting

1. Complete local application and agent foundations; no host is needed.
2. Replace any production-required external managed service with an internal or self-hostable implementation, beginning with local file storage, local identity-provider deployment configuration and local worker/task coordination.
3. Add provider contract tests, failure/unknown-outcome tests, tenant isolation tests and offline tests proving the core application works with all optional external endpoints disabled.
4. Run typecheck, build, unit/API tests, migration checks and security tests in CI.
5. Produce a host sizing and deployment specification from measured resource use. Only then ask the owner to procure hosting.
6. On the rented host, deploy RINOVYX-owned components and self-hosted dependencies; run end-to-end, backup/restore, security and load acceptance tests before any production launch.

## Explicit non-goals

- Building a bank, payment network, telecom carrier, internet service provider, domain registrar, public CA or social network.
- Claiming zero external dependencies in the physical world.
- Purchasing or selecting a particular host/GPU before measurements.
- Enabling V1 automated social publishing, promotional SMS or referral payout systems that were previously excluded.
- Merging or deploying this work without the owner's explicit approval.
