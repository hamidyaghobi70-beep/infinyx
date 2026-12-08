# RINOVYX — Merchant Suspension Runtime R0.1

- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Status: IMPLEMENTATION DRAFT — FOUNDER APPROVED SUSPENSION SCOPE; NOT APPROVED FOR PRODUCTION
- Scope: private MVP manual owner operations
- Time zone: Asia/Tehran

## Implemented boundary

- The current implementation exposes a manual owner-authorized start command. It accepts no caller-supplied settlement date; it derives eligibility from persisted unpaid statements and anchors the cutoff to the latest overdue statement. This manual execution mode is not an explicitly approved substitute for the accepted 24-hour suspension policy.
- A request cannot accelerate suspension by supplying an older date. The minimum end is exactly 24 elapsed hours after the latest unpaid statement's Tehran cutoff.
- A partial unique index permits at most one active suspension per tenant.
- Repeated start commands are idempotent and return the existing active suspension.
- Reactivation requires the minimum instant to have elapsed and every non-settled positive-balance statement to be cleared by the existing verified-payment workflow.
- Disputed balances fail closed for suspension/reactivation until the dispute workflow establishes the payable undisputed amount.
- Privileged start/reactivation operations write security audit events.
- Founder-approved suspension boundary: **all new commercial operations are blocked** while a merchant suspension is active. The rule applies to product creation and edits, new lead/customer creation and lead conversion, new order creation and draft-order confirmation, campaign creation/activation/draft generation, new follow-up creation, marketing-agent planning and sales-reply suggestions.
- The shared guard acquires the same tenant-scoped PostgreSQL advisory transaction lock used by suspension start/reactivation, then checks for an active suspension inside the same transaction before any protected write or commercial-context read. Rejected operations return HTTP 423 `merchant_services_suspended`; no commercial record is inserted or activated.
- Existing obligations and account administration remain available: reading dashboards/reports/statements; editing existing customer and follow-up records; pausing/completing campaigns; cancelling or fulfilling existing orders; support and dispute handling; commission assessment/ledger work for existing orders; bank-transfer payment submission and independent finance verification/rejection. These are not permission to create new orders or sales activity.
- Product archiving to remove an existing listing remains available; restoring an archived product or changing an existing product's commercial details is blocked during suspension.
- Suspension checks are tenant-scoped and serialized against concurrent start/reactivation. A request racing suspension start cannot slip a new commercial operation through after the suspension commits.

## Explicitly not implemented

- No scheduler, worker, reminder delivery or automatic cutoff execution exists yet. Whether the accepted 24-hour policy must be enforced automatically or through a manual owner command remains a Founder decision; do not claim automatic suspension.
- No automatic suspension of all marketing channels or external social-platform execution; the current marketing runtime is local campaign workspace/template functionality only.
- No automated bank/payment provider integration. A submitted bank-transfer claim is independently verified by a RINOVYX platform finance verifier, not by the store owner or tenant administrator. Verification/rejection requires fresh provider-verified MFA, and the submitter must differ from the verifier/reviewer.
- No production financial execution, provider integration, deployment or release.

## Required before a real pilot

1. Implement and verify the Founder-approved full commercial suspension boundary across every create/activate path, while preserving existing obligations, support, dispute and finance workflows.
2. The current implementation still exposes a manual owner-authorized suspension command only. Automatic cutoff enforcement requires a separate scheduler/worker design, operational monitoring and explicit implementation approval.
3. Add line-level dispute/adjustment records and a documented dispute resolution process.
4. Keep PostgreSQL integration coverage green for latest-unpaid cutoff selection, tenant RLS, payment separation, idempotency and audit atomicity.
5. Add an operational scheduler only after automatic execution is approved and monitoring is accepted.
6. Review suspension notices, grace periods and merchant contract language with legal/accounting reviewers.

## Manual API contract

Both commands are mounted under the authenticated tenant API and require the existing \`commission.manage\` permission (owner-only in the current role matrix).

- `POST /commission/suspensions/start?tenantId=...` with an empty JSON object (`{}`). The server selects the latest eligible unpaid statement and derives its Tehran cutoff; clients cannot supply or override a settlement date.
- `POST /commission/suspensions/reactivate?tenantId=...` with an empty JSON object (`{}`).

A start request before the server-derived Tehran cutoff returns `409 settlement_cutoff_not_reached`. Disputed positive balances, unclosed statements, or the absence of an unpaid undisputed balance return explicit conflict responses. Reactivation returns a conflict until both the minimum time and verified settlement conditions are met.
