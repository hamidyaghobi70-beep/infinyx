# RINOVYX — Merchant Suspension Runtime R0.1

- Document ID: RINOVYX-SUSPENSION-RUNTIME-001
- Status: IMPLEMENTATION DRAFT — SUSPENSION SCOPE REQUIRES FOUNDER DECISION; NOT APPROVED FOR PRODUCTION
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
- The current limited guard blocks marketing campaign creation, campaign activation, campaign-template draft generation and marketing-agent plan generation while a merchant has an active suspension. This is a growth-service restriction only; it does not yet block creation of new products, customers or orders.
- Dashboard, statements, support, dispute handling, payment submission, existing orders and fulfilment are currently left available by this draft implementation. This preservation boundary was proposed during implementation but has not been explicitly approved by Founder. It must not be treated as the final account-suspension policy.
- Growth-service checks share the same tenant-scoped PostgreSQL advisory transaction lock as suspension start/reactivation, preventing a concurrent request from bypassing the suspension boundary.

## Explicitly not implemented

- No scheduler, worker, reminder delivery or automatic cutoff execution exists yet. Whether the accepted 24-hour policy must be enforced automatically or through a manual owner command remains a Founder decision; do not claim automatic suspension.
- No automatic suspension of all marketing channels or external social-platform execution; the current marketing runtime is local campaign workspace/template functionality only.
- No automated bank/payment provider integration. A submitted bank-transfer claim is independently verified by a RINOVYX platform finance verifier, not by the store owner or tenant administrator. Verification/rejection requires fresh provider-verified MFA, and the submitter must differ from the verifier/reviewer.
- No production financial execution, provider integration, deployment or release.

## Required before a real pilot

1. Founder must decide the suspension boundary: growth/marketing services only, or all new commercial operations (including product/customer/order creation), and explicitly confirm which existing obligations and support/finance functions remain available.
2. Founder must confirm whether the 24-hour cutoff triggers automatic suspension or a manual owner command; the current implementation is manual-only.
3. Add line-level dispute/adjustment records and a documented dispute resolution process.
4. Keep PostgreSQL integration coverage green for latest-unpaid cutoff selection, tenant RLS, payment separation, idempotency and audit atomicity.
5. Add an operational scheduler only after automatic execution is approved and monitoring is accepted.
6. Review suspension notices, grace periods and merchant contract language with legal/accounting reviewers.

## Manual API contract

Both commands are mounted under the authenticated tenant API and require the existing \`commission.manage\` permission (owner-only in the current role matrix).

- `POST /commission/suspensions/start?tenantId=...` with an empty JSON object (`{}`). The server selects the latest eligible unpaid statement and derives its Tehran cutoff; clients cannot supply or override a settlement date.
- `POST /commission/suspensions/reactivate?tenantId=...` with an empty JSON object (`{}`).

A start request before the server-derived Tehran cutoff returns `409 settlement_cutoff_not_reached`. Disputed positive balances, unclosed statements, or the absence of an unpaid undisputed balance return explicit conflict responses. Reactivation returns a conflict until both the minimum time and verified settlement conditions are met.
