# INFINYX — Unified Security Architecture R0.1

- Document ID: INFINYX-SECURITY-ARCH-001
- Version: R0.1
- Date: 2026-12-01
- Status: DRAFT — CONCEPTUAL ARCHITECTURE
- Provenance: Consolidated from recorded Founder decisions and prior design summaries; not represented as verbatim recovered source.
- Implementation status: Not asserted. No implementation or test execution is evidenced by this document.

## Purpose and principles
Unify security controls across identity, APIs, Core modules, tenant boundaries, finance, integrations, monitoring, and recovery. Principles: Zero Trust, Least Privilege, Defense in Depth, Fail Closed, Separation of Duties, Immutable Audit, Human Approval.

## Identity
OIDC/JWKS validation must cover issuer, audience, signature, expiry, not-before, key rotation, algorithm allowlist, and bounded clock skew. Map external identity by (issuer, subject) to internal user identity. Authentication and membership authorization are separate. Client-supplied actorId, tenantId, or role is never trusted.

## Enforcement
API middleware creates server-derived request context. Core boundaries independently enforce trusted context/capabilities; TypeScript branding alone is not a security boundary. Direct module invocation must not bypass enforcement. Fail closed on missing, stale, or invalid authorization.

## Application and data
Validate schemas; rate-limit; use idempotency; avoid sensitive details in errors/logs; enforce tenant-scoped data access and RLS as defense in depth. RLS does not replace application authorization.

## Protection
Encrypt in transit/at rest; minimize personal data; store secrets outside Git; separate environments; rotate/revoke keys; protect backups; audit sensitive access.

## Financial and agent boundaries
Immutable Ledger, idempotency, independent approval, provider evidence and reconciliation. Agent/Tool execution remains disabled; future use requires separate identity, scoped permissions, approval, audit, revocation, and no direct DB/key access.

## Supply chain and response
Dependency scanning, provenance, license review, branch protection, CI/CD permission review, artifacts bound to exact SHA. Incident lifecycle: detect, classify, contain, investigate, recover, verify, review.

## Threat model
Use STRIDE: Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege.

## Acceptance gate
Reconcile current code and trust boundaries; threat model; owner map; executable security tests; exact-SHA CI; independent review; resolve critical/high findings; Founder approval.

## Open decisions
Identity provider, secrets manager, key management, security monitoring stack, retention, and detailed policy mappings remain open.

## Governance boundary
This document is documentation-only. It does not authorize code, schema, database, runtime, provider, Agent, production financial changes, merge, release, or deployment. Founder approval and independent review remain required.
