# RINOVYX Architecture Overview

## Product and technical identity

RINOVYX is the product identity. The repository currently contains the Core Engine and platform foundations intended to support the product; the product roadmap and commercial scope are separate from the technical architecture.

The current implementation is a **Modular Monolith** built with Node.js 22+ and TypeScript. Logical modules are not independently deployable services. Microservices, distributed infrastructure, and additional data stores require a documented technical justification and an explicit architecture decision.

## Current runtime composition

The default server entry point:

1. Loads validated runtime configuration.
2. Creates the Private Alpha Core composition root.
3. Starts the shared server lifecycle with the default API application.
4. Binds to loopback by default; production configuration rejects non-loopback hosts until authenticated route integration is approved.

The default API application serves the dashboard and a liveness endpoint. It does not mount the OIDC BFF middleware or an authenticated tenant API router. The API factory exposes optional composition seams for those components, but availability of a factory is not equivalent to runtime activation.

The Private Alpha Core currently composes the Core Engine with host-owned SQLite audit persistence. The audit writer is not exposed to modules or handlers.

## Security and persistence boundaries

The repository contains identity, OIDC, session, tenant-membership, PostgreSQL transaction/RLS, and security-audit foundations. These components are not all active in the default HTTP runtime.

- OIDC BFF middleware and the authenticated API composition seam remain opt-in.
- Provider configuration, production database credentials, external key management, and operational controls remain approval gates.
- PostgreSQL supports identity/session/tenant security foundations; this does not mean RINOVYX commerce-domain persistence is complete.
- SQLite Core operational audit and PostgreSQL security audit are separate stores. Do not assume a shared transaction or implicit dual-write between them.
- Tenant business operations must use a reviewed authorization boundary, tenant-scoped persistence, and auditable resource-level permission checks.
- No customer-facing business API should be represented as active until it is mounted, protected, and tested end to end.

## Trust boundary

The Private Alpha runtime is intended for trusted, reviewed in-process Handler and Policy Delegate code only. It is not a general-purpose sandbox and does not provide complete isolation for arbitrary or adversarial code. Untrusted execution would require a separately reviewed process/container boundary and restricted IPC design.

Sensitive operations must fail closed, use explicit authorization, and require human approval where the product policy calls for it. Credentials and sensitive payloads must not be written to logs or audit metadata.

## Product-domain evolution

The initial RINOVYX commercial product is not yet fully represented by domain models in this foundation. Store, customer/lead, product, order, attribution, subscription, and any commission concepts require explicit product contracts, ownership boundaries, data classification, retention rules, and acceptance tests before implementation.

Keep business-domain policy out of the Core Engine. Domain services should depend on explicit contracts and use the shared security/persistence foundations without bypassing them.

## Architectural constraints

- Keep the deployment topology a Modular Monolith unless measured needs justify a documented change.
- Depend on contracts, not another module's private implementation.
- Keep transport-specific types at the API boundary.
- Validate untrusted input at boundaries.
- Preserve default-deny authorization and tenant isolation.
- Do not introduce a second listener for BFF integration; mount the reviewed middleware in the existing HTTP process when approved.
- Do not add external providers, production credentials, cloud resources, or public endpoints without explicit Founder approval.
- Do not enable autonomous external actions without authorization, audit, bounded execution, and human-approval controls.

## Evidence and change control

Distinguish implemented code, tested integration, default-runtime activation, staging readiness, and production approval. A passing CI run proves only the checks executed against its exact commit and test environment.

Any change to module ownership, public contracts, persistence, tenancy, or deployment topology must be recorded as an architecture decision before implementation. Release, deployment, and production activation remain separate Founder decisions.
