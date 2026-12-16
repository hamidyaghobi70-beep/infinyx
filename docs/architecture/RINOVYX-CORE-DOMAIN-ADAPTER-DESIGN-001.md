# RINOVYX Core Domain Adapter — Design Gate 001

**Status:** DESIGN ONLY — NOT IMPLEMENTED  
**Scope:** Seller store profile and product catalogue, non-financial paths only  
**Parent:** Core readiness/event lifecycle work (PR #295)  
**Safety:** No migrations, schema changes, financial writes, authorization-policy changes, deployment or merge are authorized by this document.

## 1. Decision

Do not move tenant authorization, RLS setup, or domain SQL from the API boundary into Core modules.

The first integration seam should be an application-layer domain adapter between authenticated HTTP routes and existing domain operations:

`HTTP route → application adapter → runAuthorizedTenantOperation → tenant transaction/RLS → domain command/query`

Core may own lifecycle, module registration, operation coordination and non-critical in-process notifications. It must not become a second source of tenant identity or membership truth.

## 2. Verified current boundaries

The current authenticated router composes store, inventory, order, fulfillment, marketing and finance routes under the authenticated API boundary. Its comments require each child router to enforce trusted-principal, membership, permission, tenant-transaction and RLS checks.

`getAuthenticatedPrincipal(request)` returns only a principal carrying the module-private authenticated marker. `runAuthorizedTenantOperation` then:
- establishes the tenant transaction and transaction-scoped RLS context;
- verifies active tenant membership;
- evaluates the requested tenant permission and records denial evidence;
- applies the merchant-suspension serialization/check for configured write permissions;
- invokes the domain callback only inside the authorized transaction.

The transaction context is held in a private WeakMap and can only be retrieved from the live transaction object. This is a valuable boundary and must not be replaced with caller-supplied tenant/user IDs.

Core's `ProtectedOperationCaller.actorId` is explicitly caller-supplied authorization context. Core does not authenticate that actor. Therefore `actorId = principal.userId` is not, by itself, proof that the request has an authenticated principal or tenant membership.

## 3. Proposed adapter contract

Introduce a private application-layer adapter (name to be finalized during implementation) with these responsibilities:

1. Accept the verified `AuthenticatedPrincipal` object, untrusted tenant selector, resource identifier, typed command/query input, and correlation ID.
2. Reject a principal unless `isAuthenticatedPrincipal(principal)` succeeds. Never accept a raw `actorId` as a substitute.
3. Delegate authorization and transaction creation to `runAuthorizedTenantOperation`; do not reimplement membership, permission, suspension, audit or RLS checks.
4. Invoke a domain service with the live `TenantTransaction` only from the authorized callback.
5. Keep SQL and persistence details inside the domain service/repository; keep HTTP status mapping in the route.
6. Return typed domain results. Do not expose transaction handles, database clients, raw principal markers, or Core operation handles to request payloads.

The adapter must not accept a pre-authorized boolean, role string, membership ID, tenant context object, or caller-provided policy decision.

## 4. Core integration rule

For the first proof of concept, keep the existing tenant authorization transaction as the mandatory authority. If a Core protected operation is used as an additional policy/coordination gate, it must be invoked only by a private trusted composition adapter after the authenticated principal has been validated. The operation handler must still call `runAuthorizedTenantOperation` before any tenant-owned database read or write.

A Core allow decision never grants tenant access. A Core denial may narrow access, but a Core allow must not bypass:
- active membership verification;
- permission checks;
- tenant-scoped transaction setup and RLS;
- suspension checks;
- security audit behavior.

Do not put `ProtectedOperationCaller` construction in route code that can accept client-controlled actor fields. Do not expose protected operation handles or the Core executor through public APIs.

If the Core policy integration cannot preserve these rules without duplicating or weakening the existing authorization path, do not integrate the protected-operation port yet. Use Core only for lifecycle and non-critical notifications until a separately reviewed trusted-principal bridge exists.

## 5. First vertical slice: seller store profile read/update

Start with the seller store profile, not orders, payments, commissions, settlements, refunds or financial snapshots.

Suggested sequence:
1. Extract the existing store-profile read into a typed domain query without changing SQL semantics.
2. Add adapter tests proving that an unmarked/plain-object principal is rejected before any pool connection or query.
3. Add tests proving that a marked principal still passes through `runAuthorizedTenantOperation` and the existing permission name.
4. Add tenant A / tenant B isolation tests, including a resource ID belonging to the other tenant.
5. Add denial-path tests for inactive membership, insufficient permission, suspended merchant (where the permission is suspension-blocked), and database failure.
6. Add parity tests comparing current route responses and adapter-backed route responses.
7. Only after the read path is stable, consider a profile update as a separate slice. Preserve existing input validation, audit, transaction and suspension semantics.

Product catalogue is the next non-financial slice after store-profile parity. Product writes require careful preservation of product-capacity checks, image privacy checks, currency validation, SKU uniqueness, audit and transaction boundaries. Do not combine image storage refactoring with the first adapter slice.

## 6. Event and consistency rules

The Core event bus is in-memory and process-local. It is not a durable queue and must not be used as the source of truth for product, order, payment, commission or settlement events.

For the first store/catalogue slice:
- publish only best-effort, non-authoritative notifications after the database transaction has committed;
- never publish a success event before commit;
- do not make a committed database operation appear rolled back merely because an in-memory observer failed;
- include correlation ID and stable aggregate identifiers, but no secrets or unnecessary personal data;
- document that process crashes can lose notifications.

Any event that must survive a process crash, trigger a consequential workflow, or be replayed requires a separately approved transactional outbox/inbox design and durable idempotency. That is not part of this slice.

## 7. Required test evidence

Before implementation can be considered safe:
- forged/plain principal rejected before database access;
- authenticated principal with no active membership denied;
- authenticated principal with insufficient permission denied;
- RLS/tenant isolation prevents cross-tenant read and write;
- route and adapter preserve the same permission names and response behavior;
- database failures fail closed and do not produce success notifications;
- write operations remain atomic within the existing tenant transaction;
- duplicate requests do not create duplicate side effects where the operation is intended to be idempotent;
- Core policy denial cannot be bypassed, and Core policy allow cannot bypass tenant authorization;
- notification failure after commit is observable but does not misreport the committed domain result.

## 8. Explicit exclusions and approval gates

This design does not authorize:
- financial, commission, payment, refund, settlement or ledger implementation;
- migrations or database role/grant changes;
- changes to OIDC/session authentication, tenant authorization, RLS policies or security boundaries;
- activation of new infrastructure, secrets, providers, paid services or deployment;
- merging PR #295 or any other PR.

Any change to authorization/security boundaries, financial behavior, migration execution, secrets or deployment requires separate explicit approval.

## 9. Engineering conclusion

The correct first step is not to make Core the owner of all business logic. It is to establish a narrow, testable application adapter that reuses the already-verified tenant security boundary. The seller-store profile read is the smallest useful vertical slice. Product catalogue follows only after parity and isolation evidence are green.
