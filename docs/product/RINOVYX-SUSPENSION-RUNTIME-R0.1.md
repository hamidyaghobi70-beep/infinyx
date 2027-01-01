> **JANUARY 2027 SUPERSESSION NOTICE — LEGACY SUSPENSION RUNTIME NOT REUSABLE.** This document describes the former overdue-daily-statement / 24-hour suspension design and its broad marketing restrictions. That model is superseded for RM10. The current founder-approved policy is a seller commission wallet only, with a maximum cumulative outstanding commission of 2,000,000 toman (20,000,000 IRR). Reaching the cap suspends acceptance of new orders only; login, seller panel, wallet/history, existing orders and follow-up remain accessible. The old statement-linked suspension table, minimum 24-hour period, routes and broad commercial-write guard must not be reused as the new cap suspension. The new policy is documented in the seller-only work package in draft PR #429 and is not yet implemented or activated.



# RINOVYX — Merchant Suspension Runtime R0.1

> **HISTORICAL IMPLEMENTATION DETAIL — DO NOT ACTIVATE FOR RM10.** The old buyer-paid deposit, fulfilled/delivery-gated commission and 24-hour overdue-statement rules described below are retired/superseded. Preserve their code and data for historical evidence only; do not treat them as the seller-acceptance 7% commission or the new 2,000,000-toman new-order-only cap suspension.


- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Status: IMPLEMENTATION DRAFT — NOT APPROVED FOR PRODUCTION
- Scope: private MVP manual owner operations
- Time zone: Asia/Tehran

## Implemented boundary

- Manual owner-authorized start command accepts no caller-supplied settlement date. It derives eligibility from persisted unpaid statements and anchors the cutoff to the latest overdue statement.
- A request cannot accelerate suspension by supplying an older date. The minimum end is exactly 24 elapsed hours after the latest unpaid statement's Tehran cutoff.
- A partial unique index permits at most one active suspension per tenant.
- Repeated start commands are idempotent and return the existing active suspension.
- Reactivation requires the minimum instant to have elapsed and every non-settled positive-balance statement to be cleared by the existing verified-payment workflow.
- Disputed balances fail closed for suspension/reactivation until the dispute workflow establishes the payable undisputed amount.
- Privileged start/reactivation operations write security audit events.
- Marketing campaign creation, campaign activation and local draft generation are blocked while a merchant has an active suspension. Read-only dashboard, statement, support and payment-submission paths are not blocked by this guard. Campaign pausing and non-activation edits remain available.

## Explicitly not implemented

- No scheduler, worker, reminder delivery or automatic cutoff execution.
- No automatic suspension of all marketing channels or external social-platform execution; the current marketing runtime is local campaign workspace/template functionality only.
- No automated bank/payment verification. A bank-transfer claim must be verified by a different authorized user from the submitter. The dedicated `commission.payment.verify` permission is granted to tenant owners and administrators; legacy submissions without a recorded submitter fail closed.
- No production financial execution, provider integration, deployment or release.

## Required before a real pilot

1. Add line-level dispute/adjustment records and a documented dispute resolution process.
2. Keep PostgreSQL integration coverage green for latest-unpaid cutoff selection, tenant RLS, payment separation, idempotency and audit atomicity.
3. Add an operational scheduler only after manual command behavior and monitoring are accepted.
4. Review suspension notices, grace periods and merchant contract language with legal/accounting reviewers.

## Manual API contract

Both commands are mounted under the authenticated tenant API and require the existing \`commission.manage\` permission (owner-only in the current role matrix).

- \`POST /commission/suspensions/start?tenantId=...\` with \`{"settlementDate":"YYYY-MM-DD"}\`
- \`POST /commission/suspensions/reactivate?tenantId=...\` with an empty JSON object

A start request before the specified Tehran cutoff returns \`409 settlement_cutoff_not_reached\`. Disputed positive balances, unclosed statements, or the absence of an unpaid undisputed balance return explicit conflict responses. Reactivation returns a conflict until both the minimum time and verified settlement conditions are met.

## DEC-FIN-09 V0.1 policy boundary — 2026-12-09

The authenticated `POST /commission/suspensions/start` command is disabled in V0.1 and returns `404 commission_suspension_not_enabled_in_v01`. The 24-hour due clock routes an obligation to manual finance review only; it does not authorize an arrears-based store restriction. The reactivation command remains available only as a restoration safeguard for any pre-existing legacy suspension record. No automatic worker, scheduler or access restriction is authorized. Any future restriction requires a separate Founder decision and operational authorization, valid notice, human review, appeal and restoration safeguards.
