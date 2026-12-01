# INFINYX — Trusted Identity & Secure Core Integration Gate 1 R0.1

- Document ID: INFINYX-GATE1-IDENTITY-CORE-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Scope
Gate 1A Trusted Identity: external authentication, internal identity mapping, and membership resolution. Gate 1B Trusted Operation: scoped operation grant, Core enforcement, and audit. This is a conceptual security design; no code or tests are asserted as complete.

## Identity validation
OIDC/JWKS validation covers issuer, audience, signature, expiry, not-before, key rotation, algorithm allowlist, and bounded clock skew. Internal identity maps (issuer, subject) to userId. Membership is separate from authentication.

## Server-derived context
Client-supplied actorId, tenantId, role, and membership are untrusted. Server resolves active membership and constructs a request-scoped AuthorizationContext. Suggested conceptual fields: identity userId/issuer/subject/authenticatedAt; tenantId; membershipId; authorizationVersion; correlationId.

## Core enforcement
Core executor accepts only trusted server-derived context or a narrowly scoped internal capability. Direct calls without valid context fail closed. TypeScript unique-symbol branding is compile-time aid only, not a security boundary. Module-private construction and runtime validation are required.

## Operation grant
In a Modular Monolith, prefer opaque, short-lived, server-internal capability bound to operation/resource and authorization version. Recheck sensitive membership/policy near execution. Grant does not authorize payment or asset transfer. Cross-process capability would require separate cryptographic design.

## Test matrix
Forged principal; missing/expired token; inactive membership; cross-tenant; revoked/stale membership; privilege escalation; mutation/replay; context leakage; JWKS outage; same subject/different issuer; disabled internal user; membership change between auth and execution; direct executor call; stale permission version; forged role claim; identity service outage; concurrent requests; duplicate grant; resource mismatch; policy change; membership expiry; audit failure.

## Acceptance
Reconcile current Core and Identity implementation; trace context end-to-end; prove no bypass path; execute security tests; ensure PostgreSQL/RLS tests are not silently skipped; bind CI to exact SHA; independent review; Founder approval.

## Open decisions
Identity provider, internal user lifecycle, membership cache/versioning, capability lifetime, audit failure behavior, and exact enforcement points.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
