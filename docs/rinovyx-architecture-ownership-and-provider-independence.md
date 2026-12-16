# RINOVYX Architecture Ownership and Provider Independence

## Decision

RINOVYX owns its product logic, data model, policies, orchestration, validation, and operational records. External services are replaceable infrastructure or capability providers; they must not become the source of truth for RINOVYX business behavior.

This is an architectural direction, not a claim that every infrastructure component must be self-hosted in V1. Reimplementing commodity infrastructure prematurely can increase security, reliability, and operating costs. The acceptance test is control and portability: RINOVYX must be able to replace a provider or operate in a degraded local mode without losing its core business rules or authoritative data.

## What RINOVYX owns

- Domain rules, product behavior, permissions, workflow state machines, and policy decisions.
- Seller, product, order, commission, settlement, and audit data models and their migrations.
- Marketing-agent orchestration, prompt construction, trusted context selection, Persian quality rules, safety gates, output validation, and fallback behavior.
- Trusted purchase destinations, prices, stock state, CTAs, and all financial calculations.
- Provider interfaces, adapters, health/timeout policy, usage limits, and provider selection configuration.
- Tests, synthetic evaluation corpora, operational telemetry, data export, and recovery procedures.

A model or infrastructure provider must never decide or become authoritative for price, inventory, order state, payment status, commission, refunds, permissions, or seller/customer identity.

## What may be supplied externally

Use an external service only when building and operating the capability ourselves is disproportionate for the current stage or depends on regulated/physical infrastructure. Likely examples include compute/network hosting, payment rails and bank settlement, SMS carrier delivery, email delivery, and optional language-model inference.

Prefer free or low-cost plans during development and pilots when their limits and data handling are acceptable. A free tier is not automatically suitable for production: sleep behavior, ephemeral storage, quotas, backups, support, uptime, and data-retention limits must be checked before relying on it.

## Mandatory provider boundary

- Put each external capability behind a narrow, typed internal port and a provider-specific adapter.
- Keep provider SDKs, request formats, credentials, and endpoint details inside the adapter; domain services depend only on the internal port.
- Use configuration to select a provider. Do not scatter provider names, URLs, or credentials through business logic.
- Keep secrets in deployment secret storage; never commit them, log them, or send them to unrelated providers.
- Minimize outbound data. Do not send customer, bank, payment, authentication, or tenant-sensitive records to a language model.
- Bound requests with timeouts, response-size limits, rate/cost ceilings, and explicit enable/disable controls.
- Treat provider output as untrusted. Validate it locally before use.
- Define deterministic fallback or a clear unavailable state for every non-essential provider capability.
- Persist authoritative business state in RINOVYX-controlled schemas and maintain portable exports and documented migrations.

## Failure and exit requirements

For every external dependency, document: data sent, data retained, region, contractual terms, cost/usage limits, failure modes, fallback, export path, and replacement procedure.

A provider outage must not corrupt records or bypass policy. If no safe fallback exists, fail closed and preserve the user's work for retry. Provider changes must not require rewriting domain logic or migrating authoritative business rules into the provider.

## Application to the Smart Marketing Agent

The local deterministic policy engine remains authoritative. The language model is an optional copy-drafting capability only. The current OpenAI-compatible HTTP integration is an adapter protocol, not a commitment to a specific vendor. Future providers should implement the same internal contract; provider-specific differences belong in adapters. If no provider is enabled, unavailable, over budget, or returns invalid output, the local draft remains available.

Only synthetic data may be used for provider evaluation until privacy, retention, routing, and spend controls are reviewed. A live provider must remain disabled by default and must never be activated merely because credentials exist.

## Scope and ownership

This document establishes a repository-wide architecture principle. Implementation changes in this workstream remain limited to the Smart Marketing Agent and its documentation. Seller-panel implementation and files owned by Parvaneh are out of scope and must not be modified by this workstream.

## Review trigger

Revisit this decision only when a new external dependency is proposed, a provider changes its data-processing terms, the product's scale materially changes, or an outage reveals a missing portability/fallback control. Do not turn this into recurring architecture review without a concrete trigger.
