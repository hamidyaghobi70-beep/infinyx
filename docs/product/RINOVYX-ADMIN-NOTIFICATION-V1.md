# RINOVYX V1 — Verified Purchase Admin Notifications

**Status:** Approved product requirement; implementation pending  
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
- No dedicated admin notification/inbox table, API router, or notification UI asset was found in the integration branch tree.
- The current authenticated API composition mounts platform finance and customer-case routers under `/api/platform`.

## Implementation sequence

1. Add a forward-only migration for notification records/recipient read state, with source-event uniqueness, strict constraints, least-privilege database functions, RLS/privileged executor boundaries, and explicit platform notification permission.
2. Emit records only from the trusted `deposit_verified` persistence path, in the same transaction. Ensure duplicate source events cannot fan out duplicate recipients.
3. Add authenticated platform API endpoints for bounded list/unread count and mark-read, using the existing platform authorization/audit pattern.
4. Add integration tests for verified vs unverified event behavior, retry/idempotency, unauthorized staff, tenant isolation, read-state audit, and transaction rollback.
5. Add a minimal admin display only when the product/UI phase is requested; no mockup is a prerequisite now.
6. Run migration-upgrade, PostgreSQL security/RLS, API and browser tests on the exact candidate SHA. Keep PR #343 Draft; no merge or deployment.

## Acceptance criteria

- Exactly one internal notification is available to each eligible active platform recipient for one verified deposit event.
- Pending payment reports and receipt uploads produce zero confirmed-purchase notifications.
- Duplicate event/retry produces no duplicate notification.
- Seller/tenant users cannot read or mark platform notifications.
- Read-state mutation and privileged feed access are auditable.
- The notification survives rollback/retry/process failure without being silently lost.
- No payment gateway or external messaging provider is introduced for V1.
