# INFINYX — Integration & External Services Architecture R0.1

- Document ID: INFINYX-INTEGRATION-ARCH-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose
Isolate external providers behind stable internal ports and adapters.

## Domains
Payment, identity, email/SMS, AI, read-only blockchain intelligence, storage, and accounting integrations. Provider selection is not implied by this taxonomy.

## Contract
A normalized integration operation should carry providerId, integrationId, operationId, requestId, correlationId, providerReference, status, errorCode, occurredAt, and evidenceReference.

## Outcomes
SUCCESS, REJECTED, PENDING, UNKNOWN_OUTCOME, PROVIDER_UNAVAILABLE, RECONCILIATION_REQUIRED. Timeout or partial response is not proof of failure.

## Reliability
Use idempotency, bounded retries only where safe, circuit breakers, signed/replay-resistant webhooks, explicit timeout policy, and reconciliation. Never blind-retry ambiguous financial operations.

## Security
Secrets remain outside Git; least-privilege provider credentials; environment separation; credential rotation/revocation; minimized data transfer; webhook signature and replay protection.

## Suggested module boundaries
src/integrations/contracts, registry, policies, providers, webhooks, health, reconciliation, testing. Folder layout is conceptual, not evidence of existing code.

## Open decisions
Provider selection, secret manager, fallback policy, evidence retention, AI data-transfer scope, accounting provider, and webhook ownership require review.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
