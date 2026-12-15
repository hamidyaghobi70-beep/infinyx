# INFINYX Tenant Authorization Policy V1.0

- Status: FOUNDER-APPROVED ROLE MATRIX (OWNER-ONLY FINANCIAL MUTATIONS) / IMPLEMENTED IN ISOLATED DRAFT BRANCH / NOT RELEASE-APPROVED
- PR: #143
- Scope: operation-level authorization inside an already authorized tenant transaction

## Contract

Authentication establishes a trusted internal principal. Tenant transaction setup proves active membership and binds the tenant context. Authorization then evaluates a specific permission for a specific resource tenant. These are separate checks.

The client-selected tenant identifier is only a selector. It is not proof of membership, and it cannot override the tenant bound to the transaction.

## Permission vocabulary

The initial permission contract is explicit and closed:

- Tenant: `tenant.read`, `tenant.settings.manage`
- Membership: `tenant.members.read`, `tenant.members.manage`
- Customer: `customer.read`, `customer.create`, `customer.update`, `customer.delete`
- Follow-up: `customer.followup.manage` is granted to `owner`, `admin` and `editor`; it is denied to `manager` and `viewer`, following the Founder approval recorded for PR #143.
- Product: `product.read`, `product.create`, `product.update`, `product.delete`
- Order: `order.read`, `order.buyer_contact.read`, `order.create`, `order.update`, `order.cancel`
- Marketing: `marketing.read`, `marketing.manage`
- Commission: `commission.read`, `commission.manage`
- Reporting: `report.read`
- Security: `security.audit.read`
- Integrations: `integration.manage`

Unknown permission strings are denied. There are no wildcard grants.

## Initial role matrix

| Role | Scope |
|---|---|
| owner | All declared permissions, including security audit access |
| admin | Tenant and operational administration, except security audit access, all financial mutations and integration management; commission read-only |
| manager | Operational customer, product, order and marketing permissions, including buyer-contact PII access; reporting and commission read-only; no membership or tenant administration |
| editor | Customer/product editing, order create/update, marketing management, customer Follow-up management and non-PII read access; commission read-only; no buyer-contact PII access, tenant administration or order cancellation |
| viewer | Read-only tenant, membership, customer, product, order metadata, marketing, commission and report access; no buyer-contact PII access |

This matrix is the Founder-approved role baseline for implementation. All permission keys under `commission.*` other than `commission.read` are financial mutations and are granted exclusively to `owner`. This includes payment verification/rejection, dispute submission/review, adjustment proposal/approval/posting, commission-rate changes, settlement close and suspension/reactivation. Non-owner roles may read commission data but cannot initiate or change financial state. This is not a substitute for resource-specific business rules. Owner governance, refunds, payout execution, support access and step-up authentication still require separate policy design before those operations are exposed.

## Runtime API

- `evaluateTenantPermission(role, permission)` is a pure, default-deny role policy.
- `authorizeTenantPermission(transaction, principal, permission, resourceTenantId)` resolves the active membership inside the transaction and returns a structured allow/deny decision.
- `requireTenantPermission(...)` is the throwing guard for domain services.
- `auditTenantPermissionDecision(...)` persists a structured `authorization.denied` event in the same tenant transaction and returns the deny decision without throwing, allowing the transaction to commit.
- `runAuthorizedTenantOperation(...)` is the application-layer entry point: it establishes the tenant transaction/RLS context, verifies membership, enforces and audits the permission decision, invokes protected work only on allow, commits the denial audit, and raises the authorization error after commit.
- The guard rejects unknown permissions, missing/inactive membership, role gaps and resource-tenant mismatch.
- Authorization consumes the exact membership snapshot locked by `withTenantTransaction` (`membershipId`, role, generation and version); it does not re-query the latest active membership mid-transaction, avoiding role-snapshot drift from a concurrent membership-generation insert.
- When membership bootstrap fails, the tenant transaction is rolled back and its PostgreSQL client is released before the global denial audit is written. This avoids holding a tenant connection while the audit sink acquires a pool connection, including single-connection pool configurations.
- The transaction itself is created by the existing tenant transaction boundary; callers cannot manufacture a trusted transaction context.

## Tests added

- Role matrix checks for owner, admin, manager, editor and viewer.
- Exhaustive permission-set regression: every declared `commission.*` permission except `commission.read` is denied to admin, manager, editor and viewer, and retained for owner.
- Denied authorization decisions are committed to the audit table before the operation fails.
- Protected callbacks are not invoked when membership, tenant matching, permission, or audit persistence fails.
- Audit persistence failure is fail-closed and rolls back the transaction.
- Default-deny behavior for unknown permissions.
- Active manager allowed for a declared order action.
- Buyer-contact PII has a dedicated `order.buyer_contact.read` permission: owner/admin/manager allowed; editor/viewer denied.
- Manager denied membership administration.
- Owner still denied when the resource tenant differs from the transaction tenant.
- Missing membership denied before protected work executes.

## Integration boundary and remaining gates

This policy module is implemented in the isolated PR #143 branch and is consumed by the Store/Product, Customer/Lead, Order and Dashboard route modules through `runAuthorizedTenantOperation(...)`. The approved manual MVP routers are composed by `createRinovyxAuthenticatedApiRouter(...)` and supplied to `createAuthenticatedApiApp(...)` through `createRinovyxAuthenticatedApiApp(...)`, which provides the OIDC BFF, session authentication and CSRF boundary. `src/server.ts` mounts this authenticated app only when `RINOVYX_AUTHENTICATED_API_ENABLED=true`; the flag defaults to `false`. The configuration schema rejects authenticated API activation in `NODE_ENV=production`, and non-loopback binding is restricted to the explicit `RINOVYX_DEPLOYMENT_ENV=private-staging` mode. Private Staging additionally requires `NODE_ENV=staging`, the authenticated API flag, persistent `/data` audit storage, and PostgreSQL TLS with an explicit CA and DNS server name. Therefore, the business routes are implemented and conditionally mountable, but are not enabled by default and are not production-approved. This is an activation boundary, not evidence of a deployed or live service. The Follow-up router is included in the authenticated MVP composition. Its dedicated permission is granted only to owner, admin and editor; manager and viewer remain denied. Each newly exposed domain operation must continue to use the permission guard and resource-specific audit rules. The decrypted buyer-contact endpoint uses the dedicated `order.buyer_contact.read` permission; manager access supports operational fulfilment, while editor and viewer roles cannot retrieve buyer PII. The endpoint returns `Cache-Control: no-store` to prevent browser caching of decrypted contact details.

The initial role matrix has Founder approval for implementation. Domain owners must still add resource-specific business rules before exposing sensitive operations. The exact integrated commit must pass CI and a security review. No live identity provider, production secrets, staging database, public endpoint or deployment is configured or authorized here.

**Implementation policy status: APPROVED FOR THIS INITIAL ROLE BASELINE. Release/security status: NOT APPROVED.**
