# RINOVYX — Merchant Suspension Runtime R0.1

- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Status: IMPLEMENTATION DRAFT — NOT APPROVED FOR PRODUCTION
- Scope: private MVP manual owner operations
- Time zone: Asia/Tehran

## Implemented boundary

- Manual owner-authorized start command accepts a Tehran settlement date and refuses to act before that date's next Tehran midnight.
- The suspension start instant is the actual calendar cutoff, not the time an operator runs the command. The minimum end is exactly 24 elapsed hours after that cutoff.
- A partial unique index permits at most one active suspension per tenant.
- Repeated start commands are idempotent and return the existing active suspension.
- Reactivation requires the minimum instant to have elapsed and every non-settled positive-balance statement to be cleared by the existing verified-payment workflow.
- Disputed statements fail closed. This schema revision has only statement-level dispute state; it has no line-level dispute records or dispute-resolution workflow. The runtime therefore refuses suspension/reactivation when a positive-balance statement is marked disputed rather than guessing the undisputed amount.
- Privileged start/reactivation operations write security audit events.
- Marketing campaign creation, campaign activation and local draft generation are blocked while a merchant has an active suspension. Read-only dashboard, statement, support and payment-submission paths are not blocked by this guard. Campaign pausing and non-activation edits remain available.

## Explicitly not implemented

- No scheduler, worker, reminder delivery or automatic cutoff execution.
- No automatic suspension of all marketing channels or external social-platform execution; the current marketing runtime is local campaign workspace/template functionality only.
- No line-level disputes, partial undisputed-balance calculation, refund/chargeback adjustments or dispute-resolution UI.
- No automated payment verification. A bank transfer must still be independently verified by an authorized owner.
- No production financial execution, provider integration, deployment or release.

## Required before a real pilot

1. Add line-level dispute/adjustment records and a documented dispute resolution process.
2. Add PostgreSQL integration tests for start/reactivation races, tenant RLS, idempotency and audit atomicity.
3. Add an operational scheduler only after manual command behavior and monitoring are accepted.
4. Review suspension notices, grace periods and merchant contract language with legal/accounting reviewers.

## Manual API contract

Both commands are mounted under the authenticated tenant API and require the existing \`commission.manage\` permission (owner-only in the current role matrix).

- \`POST /commission/suspensions/start?tenantId=...\` with \`{"settlementDate":"YYYY-MM-DD"}\`
- \`POST /commission/suspensions/reactivate?tenantId=...\` with an empty JSON object

A start request before the specified Tehran cutoff returns \`409 settlement_cutoff_not_reached\`. Disputed positive balances, unclosed statements, or the absence of an unpaid undisputed balance return explicit conflict responses. Reactivation returns a conflict until both the minimum time and verified settlement conditions are met.
