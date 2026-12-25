# RINOVYX Platform Customer-Case Read-Only Review Design
**ID:** RINOVYX-PLATFORM-CASE-REVIEW-DESIGN-001  
**Status:** DRAFT — implementation contract; no adjudication or financial policy approved  
**Target branch:** `integration/rinovyx-v1-staged-assembly-20261220`  
**Baseline:** `60a28320d894584e6907fe173993be412b54a69c`

## 1. Verified implementation gap

The current platform permission vocabulary contains finance, access-administration and security-audit permissions, but no customer-case review permission. The platform roles likewise contain no case-review role. Seller-side case routes are tenant-authorized with `order.read` and `order.update`; a seller can close a case using `closed_no_order_change`, which records a seller response but does not adjudicate a delivery objection or resolve the delivery-confirmation workflow.

The case schema stores structured case type/reason/state, seller and buyer response codes, timestamps, and append-only case events. It does not provide a platform adjudication record or a platform resolution transition. The delivery workflow and financial ledger independently prevent release of platform share before explicit buyer satisfaction or the server-enforced two-hour no-response deadline. A timely objection holds settlement; timeout is not proof of receipt and does not waive statutory remedies.

## 2. Narrow capability to add

Introduce one read-only platform permission:

- Permission: `platform.customer.case.read`
- Role: `platform_case_reviewer`
- Grant: only `platform.customer.case.read`; no finance, access-management, seller, tenant, refund, settlement, or ledger permission.

This capability is for viewing a bounded queue and individual case history so authorized platform staff can inspect and escalate cases. It is not a decision, adjudication, resolution, refund, reversal, or funds-release capability.

## 3. Authorization boundary

- Derive the actor only from the authenticated internal principal.
- Require an active internal account, active platform staff account, non-revoked assignment, and the explicit permission in the same database transaction.
- Do not accept a tenant ID, role, actor ID, or permission from request input.
- Do not use tenant membership as proof of platform authority.
- Do not reuse the finance executor role. Create a dedicated non-login, narrowly privileged case-reader function owner.
- Grant that role only the column-level SELECT privileges needed on `rinovyx_public_order_cases` and `rinovyx_public_order_case_events`, plus the minimum staff/permission lookup and audit insert privileges.
- Keep raw table access unavailable to `infinyx_app`; expose only narrowly scoped SECURITY DEFINER functions.
- The function owner must not receive UPDATE, DELETE, TRUNCATE, INSERT on case/event data, ledger privileges, or schema CREATE after setup.

## 4. Read model and API contract

Suggested platform routes, mounted under the existing authenticated `/api/platform` boundary:

- `GET /customer-cases?limit=50`: newest cases, bounded to 100 records per request.
- `GET /customer-cases/:caseId`: one case and its ordered append-only event history.

The response may include only:
- case ID, tenant ID, order ID;
- case type, structured reason code, current case state;
- buyer/seller response codes;
- submission/update/closure timestamps;
- event actor kind, event code, and event timestamp (latest 500 events, returned chronologically, with an explicit truncation indicator).

Do not expose buyer contact details, addresses, free-text content, bearer tokens, payment evidence, credentials, or unrelated order/customer records. Validate UUIDs and bounded pagination input before acquiring a database connection. A missing case must not disclose whether another tenant's resource exists.

Every successful queue/detail read must append a platform audit event in the same transaction, identifying the staff actor, permission, resource, outcome, and correlation ID. Denials must use the existing platform authorization-denial audit contract. Audit failure fails the read closed.

## 5. Explicitly prohibited behavior

This read-only capability must not:
- change case state or append a platform decision event;
- mark a delivery objection resolved;
- close a seller or buyer case;
- confirm delivery on behalf of a buyer;
- recognize platform share or change ledger entries;
- create a refund, reversal, adjustment, settlement, or payout;
- infer statutory deadlines, consumer-rights outcomes, or legal entitlement.

A future adjudication workflow requires a separate product/legal policy and a separately reviewed permission and state machine. Any post-confirmation/post-settlement reversal policy must be explicit before implementation.

## 6. Required tests before implementation is accepted

1. Unauthenticated users are rejected before database access.
2. Tenant owner/admin/manager/editor/viewer without platform staff permission are denied.
3. Inactive staff, inactive internal accounts, revoked assignments, and unknown permissions are denied.
4. `platform_case_reviewer` can read only; it cannot access finance, access administration, or security-audit capabilities.
5. The finance viewer/verifier/reviewer and access administrator cannot read cases unless separately granted the case permission.
6. Cross-tenant queue/detail reads work only through the dedicated SECURITY DEFINER function; caller-supplied tenant filters are not accepted.
7. App-role direct SELECT of case/event tables remains denied.
8. The returned shape contains no buyer contact or payment evidence fields.
9. Queue size is bounded; invalid limits and malformed IDs are rejected before DB access.
10. Case event ordering is deterministic and event history remains append-only.
11. Successful reads and authorization denials are audited atomically; audit failure rolls back/fails the read.
12. The dedicated executor has no case mutation, ledger, finance mutation, or general schema-creation privilege.
13. Historical migration upgrade and rerun idempotency pass on the complete migration chain.

## 7. Release boundary

This document authorizes no live adjudication, financial transition, merge, or deployment. The existing delivery objection remains on financial hold until a separately approved resolution policy is implemented and independently tested. PR #343 remains Draft/Open/Unmerged.
