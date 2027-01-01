> **JANUARY 2027 SUPERSESSION NOTICE — HISTORICAL DEPOSIT NOTIFICATION.** This notification contract is tied to the old buyer-paid deposit and `deposit_verified` workflow. It is not the current seller-paid commission-at-acceptance or buyer-credit/seller-receivable workflow. Preserve its notification and audit implementation history; do not reuse `deposit_verified` as proof of seller commission or buyer-to-seller payment. Current financial cutover is tracked in draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

# RINOVYX V1 — Verified Purchase Admin Notifications

**Status:** Implemented and exact-head CI/PostgreSQL/browser validation passed on `3703b873a647162df5ac21808cac68eab4c13d3d`; release readiness remains subject to operational provisioning and final product/security review.  
**Related:** Issue #346; PR #343  
**Scope:** Internal platform/admin notification only. No UI mockup is required for the initial engineering stage.

## Product behavior

The platform team needs to know when a buyer's V1 purchase deposit has been genuinely verified. The notification is an operational signal, not a second payment confirmation or a settlement action.

The notification must be created only after the authoritative `deposit_verified` ledger event has been accepted and committed. It must not be created by:
- order creation or checkout intent;
- a buyer's `payment_reported` declaration;
- receipt/image upload;
- seller acceptance or delivery;
- a client-supplied verified flag.

V1 payment remains card-to-card. The 7% deposit is transferred to RINOVYX's configured destination account and verified by a trusted bank observation or an authorized, audited finance operator where no bank feed is provisioned. The seller receives the remaining 93% directly from the buyer at handoff. No payment gateway, PSP checkout, or gateway webhook is part of this notification feature.

## Required notification record

Persist an internal notification with:
- immutable source ledger event ID and a stable unique idempotency key;
- order reference and tenant/store reference;
- verified deposit amount in integer minor units and currency;
- trusted verification timestamp;
- notification type and schema version;
- creation timestamp.

Do not store or expose full payer card numbers, bank credentials, raw receipt contents, private storage URLs, or unnecessary buyer personal data in the notification payload.

## Delivery and recipient contract

- Generate the notification transactionally from the accepted `deposit_verified` event (or an equivalent transactional outbox consumer). The event and notification must never diverge after a partial commit.
- Deduplicate by the source event ID/idempotency key. A retried verification or worker retry must not create another notification.
- Resolve recipients from active platform staff role assignments and explicit platform notification-read permission. Never accept recipient IDs from a tenant, seller, buyer, or request body.
- Support an unread count, a bounded newest-first list, and an audited mark-as-read operation.
- Use the existing authenticated OIDC/BFF API boundary and platform permission checks. Return generic not-found/denied responses to prevent staff-directory or notification existence disclosure.
- Use `Cache-Control: no-store`, bounded pagination, and audit reads/read-state changes.
- If an asynchronous dispatcher is used, it must have durable claims/leases, retry/backoff, recovery after process/database failure, and a dead-letter/operational alert path. An in-app notification record itself must remain durable even when any optional external channel is unavailable.
- Email, SMS, push, and browser push are not required for V1; do not claim delivery through them.

## Repository findings (2026-12-21)

- Migration 108 already defines the append-only `rinovyx_deposit_ledger_events` and distinguishes `payment_reported` from trusted `deposit_verified`.
- Migration 121's `rinovyx_financial_outbox` is scoped to financial settlement operations. It is not an admin inbox, has no recipient/read-state model, and must not be repurposed as the user-facing notification feed.
- Platform staff authorization and permission tables exist (migration 039); a read-only audited platform customer-case API is a useful security pattern (migration 119 / `src/api/platform-case-review-router.ts`).
- Migration 123 creates a recipient-scoped durable notification table, a transactional `AFTER INSERT` trigger for `deposit_verified`, and separate non-login writer/reader database roles. Migration 126 adds only the conflict-key column SELECT needed by the writer's idempotent insert; table-level SELECT remains revoked from `PUBLIC` and `infinyx_app`.
- The authenticated `/api/platform/purchase-notifications` feed and `/api/platform/purchase-notifications/:notificationId/read` endpoint use the explicit `platform.purchase.notification.read` permission, no-store responses, bounded reads, and same-transaction audit records.
- Eligible recipients are active platform staff assigned one of the finance viewer/verifier/reviewer roles. Role assignment remains a controlled operational provisioning step; this change does not automatically grant staff roles.

## Implementation and verification status

1. **Implemented:** forward-only migration 123 creates the notification table, source-event/recipient uniqueness, forced RLS, separate least-privilege writer/reader roles, and the explicit platform permission.
2. **Implemented:** a database trigger emits one recipient row only after a trusted `deposit_verified` ledger insert; notification creation shares the ledger transaction and is idempotent by source event and recipient.
3. **Implemented:** authenticated platform API supports bounded newest-first feed, unread count, and recipient-only mark-as-read, with no-store headers and audit records.
4. **Implemented:** API tests, migration-boundary tests, PostgreSQL authorization/role tests, and CI migration-upgrade count update are included.
5. **Verified on exact head `26fc62ac18924e6a1e6cea2ad9f54dc3ec27af9a`:** PostgreSQL RLS Integration passed 15 files / 112 tests, including the verified-deposit notification trigger and authorization tests. Core Engine v1 and RINOVYX Browser E2E also completed successfully on that head. Full CI matrix was still in progress at the time of this update. The CI job confirmed successful typecheck/build, full unit/API suite on Node 22, security-focused suite on Node 24, PostgreSQL RLS integration, historical migration upgrade and rerun idempotency, Keycloak OIDC/PostgreSQL BFF interoperability, dependency security audit, and Windows/macOS/Linux validation.
6. **Implemented UI and browser-verified:** the platform finance workspace displays the verified-purchase feed, unread count, manual refresh, and recipient-only mark-as-read; it refreshes every 30 seconds while open. RINOVYX RTL Browser E2E passed on the exact head. The customer-case review page remains strictly read-only. No mockup was used.
7. **Operational follow-up:** provision only the intended active platform finance staff roles and validate real authenticated access in staging before release. This is not a production-readiness or legal/banking sign-off.
8. **Deferred:** no email, SMS, push, external provider, or payment gateway is included in V1. Keep PR #343 Draft; no merge or deployment.

## Acceptance criteria

- Exactly one internal notification is available to each eligible active platform recipient for one verified deposit event.
- Pending payment reports and receipt uploads produce zero confirmed-purchase notifications.
- Duplicate event/retry produces no duplicate notification.
- Seller/tenant users cannot read or mark platform notifications.
- Read-state mutation and privileged feed access are auditable.
- The notification survives rollback/retry/process failure without being silently lost.
- No payment gateway or external messaging provider is introduced for V1.


## Founder override — V1 payment verification is manual (2026-12-21)

The controlling founder decision is recorded in docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md, section 7. This notification feature must follow it:

- No payment gateway, PSP, bank API, bank feed, open-banking integration, webhook, automatic bank observation, or automated money movement exists in V1.
- The buyer's 7% deposit is transferred manually to RINOVYX's designated card number or IBAN. The remaining 93% is paid directly to the seller using the seller's disclosed card number or IBAN (or cash at handoff where supported).
- A buyer declaration, reference number or receipt upload is only a pending claim. An authorized RINOVYX admin checks the evidence and available recipient-side account records manually, then records the approval/rejection in the platform with reviewer identity and audit evidence.
- The existing deposit_verified event means **admin-approved after manual review** in V1. It must not be described as bank-observed or automatically provider-verified.
- Notifications are created only after that authorized manual approval is committed. No notification is generated merely from buyer declaration or receipt upload.
