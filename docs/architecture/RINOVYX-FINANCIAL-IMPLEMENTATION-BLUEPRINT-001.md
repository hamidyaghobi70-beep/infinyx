> **JANUARY 2027 SUPERSESSION NOTICE — COMMISSION POLICY/CONSUMER BOUNDARY.** This is a historical technical design from the earlier PR #177 / hybrid-revenue / seller-remitted commission lineage. Its existing banner's reference to the December 20 buyer-paid refundable deposit and its fulfillment/campaign/receipt-gated commission assumptions are themselves superseded. Current target: seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, excluding tax/shipping; buyer pays seller directly; RINOVYX-funded buyer credit is a separate liability with a distinct seller receivable; no RINOVYX-managed two-hour delivery deadline applies. Preserve useful immutable snapshot, discount allocation, currency, tenant-isolation and audit concepts only after review. Do not reuse the old receipt/fulfillment/campaign commission trigger or claim the target is implemented. Current gap review: draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/430).

> **HISTORICAL TECHNICAL BASELINE — NOT THE CURRENT V1 COMMERCIAL CONTRACT (2026-12-20).** This artifact belongs to the earlier PR #177 / hybrid-revenue / seller-remitted commission design. Its technical findings may remain useful as historical evidence, but its DEC-FIN-01/02/04/05/09 commercial assumptions, subscription model, commission eligibility/basis, per-store rates, seller remittance and 24-hour enforcement are superseded for current V1. Use the founder-approved current-model contract, canonical decision register and current buyer-deposit reconciliation contract before implementation. Reuse only technical patterns independently verified as compatible; this document does not authorize implementation, migration, payment, provider, merge, release or deployment.

# RINOVYX Financial Implementation Blueprint
**ID:** RINOVYX-FIN-IMPLEMENTATION-BLUEPRINT-001  
**Revision:** R0.1.0  
**Status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION  
**Parent:** RINOVYX-FIN-BACKLOG-001  
**Applies to:** RINOVYX V0.1 hybrid revenue architecture  
**Decision baseline:** DEC-FIN-01 through DEC-FIN-10 and DEC-SEC-01, within their approved policy/design scopes

> **Governance boundary:** This blueprint is a dependency and implementation design. It does not authorize code changes, database migrations, database roles/grants/RLS changes, provider selection or connection, paid tests, payment collection, refunds, money movement, invoice issuance, worker/scheduler activation, quota enforcement, automatic suspension, production exposure, publication, merge, release or deployment. Each requires its own explicit authorization. PR #177 must remain Draft/Open/Not Merged.

## 1. Executive disposition

The financial system is not one billing feature. It is four independently owned financial records domains plus shared order and identity foundations:

1. Subscription billing and entitlements.
2. Customer AI usage/credit accounting.
3. AI provider-cost accounting.
4. Store commission and settlement.

Order financial decomposition is an upstream prerequisite for compliant commission calculation. Shared tenant security, canonical money, immutable audit evidence and idempotency are cross-cutting prerequisites. Reporting may read across domains but must not merge their balances or posting authority.

**Current disposition: DESIGN READY FOR TECHNICAL REVIEW; NOT READY FOR IMPLEMENTATION OR CUSTOMER FINANCIAL ACTIVATION.** Repository evidence does not establish operational subscription billing, AI quota/cost accounting, or the approved net-merchandise commission basis end to end. Written Iran-specific legal/accounting review and numeric commercial/provider inputs remain open.

## 2. Architectural ownership and boundaries

| Bounded context | Owns | Must not own |
|---|---|---|
| Identity & Tenant Access | Authenticated principal, active membership, tenant context, role/permission decisions | Financial balances or provider settlement |
| Order | Confirmed order snapshot, lines, discounts, tax/shipping/other charges, customer payable and seller receipt evidence | Commission rate or commission ledger posting |
| Subscription | Plan/price/discount/entitlement snapshots, subscription lifecycle, invoices, payment attempts/events, subscription refunds | AI usage, provider cost or commission balance |
| AI Usage | Monthly allowance grants, reservations, measured customer usage, credit debits/releases/adjustments | Provider invoice truth or subscription cash balance |
| AI Provider Cost | Provider usage/cost observations, model price schedules, normalized provider cost and variance | Customer credit balance |
| Commission | Accepted store agreement versions, eligibility, assessment, statements, disputes, adjustments, settlement evidence | Subscription/AI balances or order mutation |
| Financial Audit & Reporting | Immutable audit index, cross-domain read models, reconciliation status and evidence manifests | Cross-domain posting, netting or authoritative ledger mutation |
| Operations | Dormant outbox/inbox/scheduler contracts, runbooks, recovery and monitoring | Autonomous financial action before separate activation authorization |

Each domain owns its transaction boundaries, idempotency namespace, event schema, authorization policy and authoritative ledger. Shared IDs and correlation references are allowed; shared mutable balances are not.

## 3. Dependency graph and delivery order

The sequence below is a dependency graph, not a calendar estimate. A downstream wave cannot bypass a failed upstream acceptance gate.

| Order | Workstream | Required predecessor / exit condition |
|---|---|---|
| 0 | Exact baseline and evidence freeze | Confirm PR head, branch, migrations, routes, tests and existing ownership; no implementation |
| 1 | Canonical money + tenant/security contracts | IRR integer minor units, toman display conversion, tenant context, RLS/grant test design |
| 2 | Order financial decomposition | Immutable line/component snapshot and deterministic discount allocation |
| 3 | Commission-basis alignment | Consume order merchandise net; retain attribution, fulfillment, receipt and agreement gates |
| 4 | Shared financial event/audit envelope | Idempotency, append-only corrections, actor, tenant, correlation and evidence |
| 5 | Subscription persistence and invoice lifecycle | Plan/entitlement versions, invoices, payment events, refunds, lifecycle |
| 6 | AI allowance/reservation/usage ledger | Versioned allowance, atomic reservation, usage settlement and UNKNOWN_OUTCOME |
| 7 | Provider-cost ingestion/reconciliation | Provider evidence, model price schedule, variance workflow and benchmark |
| 8 | Operational recovery and read models | Outbox/inbox, reconciliation, backup/restore, cross-domain reporting |
| 9 | Exact-HEAD acceptance and legal review | PostgreSQL/RLS, concurrency, fault injection, exact SHA, written legal/accounting sign-off |
| 10 | Separately authorized activation | Provider, paid test, worker, billing, production, release and deployment approvals |

**Critical path:** tenant/money foundations → order decomposition → commission basis; shared event/audit/security foundations → subscription and AI domains; provider-cost reconciliation follows AI metering and provider authorization; final acceptance follows every domain and operational control.

Subscription and AI implementation may proceed in parallel only after shared persistence/security/event contracts are accepted and separate domain ownership is preserved.

## 4. Target persistence model (logical entities, not migration instructions)

Names below describe logical responsibilities. They are not approved physical table names or column specifications.

### 4.1 Shared foundations
- Tenant-scoped actor/membership reference and effective permission evidence.
- Immutable financial event envelope: event identity, domain, tenant, aggregate, event type/version, actor/system principal, correlation/causation IDs, idempotency key, occurred/recorded timestamps and evidence reference.
- Inbox/deduplication record for externally delivered events.
- Outbox record for durable internal work intent, with lease, attempt, next-attempt and terminal/review state.
- Policy/version registry for money conversion, price, discount, entitlement, commission agreement, AI credit conversion and provider model price.

### 4.2 Order domain
- Order financial snapshot and currency/display snapshot.
- Order merchandise lines and deterministic discount allocations.
- Typed tax, shipping and other charge components.
- Seller full-payment receipt evidence referencing the immutable payable snapshot.
- Refund/return/chargeback case and per-component allocation records.

Required invariant: customer payable = merchandise subtotal − merchandise discount + tax + shipping + other charges, using one canonical currency/exponent and checked integer arithmetic. The commission input is the immutable net merchandise amount, not customer payable or gross order total.

### 4.3 Subscription domain
- Versioned plan, price, discount and entitlement catalog.
- Subscription aggregate and billing-period snapshots.
- Invoice header and immutable invoice line/tax/discount snapshots.
- Payment attempt, provider event/inbox and reconciliation record.
- Refund request, approval, provider handoff and linked refund outcome.
- Subscription-specific append-only ledger/projection and audit references.

No entitlement is activated by browser redirect or an unverified callback. Payment outcome must be verified and reconciled. UNKNOWN_OUTCOME remains held.

### 4.4 AI usage and provider cost
Customer usage domain:
- Allowance grant/period record.
- Logical AI request and provider-attempt references.
- Atomic credit reservation and reservation state.
- Measured usage event and exactly-once settlement.
- Release, expiry and correction events.

Provider-cost domain:
- Provider account/model price schedule version.
- Provider usage/cost observation and source invoice/export reference.
- Raw units/currency and normalized cost evidence.
- Match/variance/discrepancy record linking internal request to provider evidence.

Customer credits and provider cost are separate facts. Unknown billable dimensions must not be treated as zero.

### 4.5 Commission domain
- Store-specific versioned commission agreement and store acceptance evidence.
- Eligibility decision snapshot referencing fulfillment, campaign attribution, full seller receipt and order financial snapshot.
- Assessment and immutable commission ledger posting.
- Statement, seller payment submission, platform verification and settlement evidence.
- Dispute, hold and append-only adjustment/reversal records.

The numeric commission rate remains unset until a separate Founder decision. Missing or ineffective accepted agreement means fail closed.

## 5. Canonical money and rounding

- Canonical currency is ISO 4217 IRR for Iran; do not encode Toman as IRT.
- Store money as integer minor units using the pinned currency exponent; preserve original display amount, TOMAN denomination and immutable conversion-rule version.
- For IRR exponent zero, 1 toman = 10 IRR units. Use checked integer arithmetic; never binary floating point.
- Preserve source/provider currency and amount separately from normalized amounts and retain FX source/rate/time/version if conversion is ever approved.
- All components in one order or invoice must use the same currency and exponent.
- Rounding and discount allocation require deterministic versioned rules and stable tie-breaks. Sum of allocated line discounts must equal the authorized discount total exactly.
- No implicit conversion, negative merchandise net, client-authoritative totals or retroactive rewriting of historical snapshots.

## 6. Transaction boundaries and idempotency

1. A domain command authenticates the actor, derives tenant from server-side identity/membership and checks domain permission.
2. Validate aggregate state and policy versions before any financial write.
3. Persist the command result, immutable event/audit evidence and outbox intent atomically where external work follows.
4. Enforce tenant-scoped unique idempotency keys and request fingerprints. Same key/same fingerprint returns the original outcome; same key/different fingerprint is rejected.
5. External handoff occurs only after durable intent/reservation. Provider responses and raw event evidence are persisted before projection changes.
6. Ledger posting and aggregate transition are atomic within the owning domain. A duplicate event cannot create a second posting.
7. Cross-domain effects are references/events, not distributed mutable balance updates. Consumers are replay-safe and rebuildable.
8. A failed audit append must fail the financial transaction; no financial mutation without its required audit evidence.
9. Concurrency controls include optimistic version fencing, unique constraints and row/aggregate locking appropriate to the invariant. Test simultaneous refund totals, quota reservations, payment events and commission assessment.

### UNKNOWN_OUTCOME rule
A timeout or connection loss after possible external handoff is not proof of failure. Preserve request/attempt evidence and any reservation/hold. Do not blindly retry, release or settle. Reconcile against provider evidence; only proven non-execution or documented provider idempotency permits another attempt. Every manual resolution requires privileged role, reason, source evidence and immutable audit entry.

## 7. API and permission surface (logical only)

| Command/query family | Authorized actor | Required checks |
|---|---|---|
| Order confirm / financial snapshot | Store owner or delegated order role | Active membership, order ownership, immutable pricing calculation |
| Seller payment receipt | Store owner or delegated finance role | Full payable amount/currency match; DB-owned receipt timestamp; idempotency |
| Subscription view/change/cancel | Store owner with subscription permission | Tenant scope, effective offer version, explicit renewal consent |
| Subscription invoice/payment event | Platform billing service; provider event through verified adapter | Signature/account verification, replay defense, invoice match, trusted status |
| Subscription refund approval | Restricted platform finance role | Refundable remainder, approval policy, linked original transaction |
| AI request | Authenticated store actor with AI entitlement | Feature entitlement, allowance, limits, atomic reservation before dispatch |
| AI usage/cost reconciliation | Restricted platform finance/reconciliation role | Provider evidence, request mapping, price version, variance handling |
| Commission agreement acceptance | Authorized store representative | Version, effective dates, explicit acceptance |
| Commission assessment/settlement | Domain service; platform finance verification for settlement | Fulfillment, campaign attribution, receipt, effective accepted rate |
| Dispute/adjustment | Store dispute role / restricted platform finance reviewer | Scope, deadlines, evidence, immutable correction |
| Cross-domain reports | Read-only tenant or platform role | Tenant-scoped projections; no posting or netting permissions |

All routes must be composed through the authenticated router and server-derived principal. Client-supplied tenant IDs are never authorization evidence. Platform-finance permissions must be distinct from store roles and ordinary service execution.

## 8. Migration and rollout strategy (planning only)

No migration is created by this document. Before drafting any migration, produce a verified schema/route inventory at the exact candidate SHA and map every proposed entity to existing migrations and constraints.

Recommended phases:
- **M0 — Inventory:** map existing order, receipt, commission ledger, commission agreement, audit, tenant/RLS and outbox structures. The prior review identifies migrations 026 (order baseline), 041 (seller payment receipt) and 042–046 (outbox safeguards) as relevant; re-fetch and verify exact definitions before any migration design. Confirm the complete branch migration inventory rather than assuming old counts.
- **M1 — Expand:** additive nullable fields/tables/indexes/constraints only, preserving old readers/writers. Do not rename/drop/reinterpret existing financial columns in place.
- **M2 — Backfill:** deterministic, idempotent backfill with source provenance, dry-run counts, mismatch report and restart checkpoint. Never fabricate missing tax/shipping/discount facts; mark historical rows as legacy/insufficient evidence where reconstruction is impossible.
- **M3 — Validate:** compare old and new projections, enforce component arithmetic, currency consistency, tenant ownership, uniqueness, ledger totals and RLS/grant behavior. No cutover while discrepancies remain unexplained.
- **M4 — Shadow read:** compute new order net-merchandise basis and new financial projections without posting or changing customer outcomes. Compare against legacy totals and produce auditable variance.
- **M5 — Controlled cutover:** only after exact-head acceptance and explicit Founder implementation/activation approvals. Route one domain at a time; retain rollback switch and old read path for the approved compatibility window.
- **M6 — Contract:** remove obsolete paths only after stable operation, backup/restore proof, data retention review and separate approval. Destructive schema contraction is not part of this blueprint.

Rollback means disable the new feature path or revert routing while preserving every event, invoice, receipt, ledger posting, provider observation and audit record. Never roll back by deleting financial history or reversing a posted record without a linked correction.

## 9. Reconciliation, workers and recovery

- Outbox/inbox workers remain dormant until separately authorized.
- Every worker needs bounded batch size, lease/claim semantics, idempotent handlers, poison-message quarantine, retry ceiling, dead-letter/manual-review state, metrics and replay tooling.
- A worker must never turn UNKNOWN_OUTCOME into success/failure without source evidence.
- Commission overdue flow in V0.1 is notice + manual finance review; no automatic suspension. Disputed amount is held out of enforcement; partial payment settles only verified amount.
- Subscription renewal/expiry and AI provider-cost reconciliation require independent schedulers/workers and activation approvals.
- Recovery runbooks cover process crash before/after handoff, database failure after provider response, duplicate/out-of-order webhooks, lease expiry, restore from backup, replay and ledger reconstruction.
- Reconciliation reports are domain-specific; cross-domain reports are read-only and cannot net liabilities or credits.

## 10. Security and privacy acceptance

- Server-derived authenticated identity and active membership; deny by default.
- Tenant isolation at route/service/repository/database layers.
- RLS and grants verified under actual runtime roles, not merely table presence.
- Pooled connection tenant context is transaction-scoped and cleared on success, error and rollback.
- Separate least-privilege roles for subscription, AI usage, provider-cost reconciliation, commission and platform finance.
- Negative tests cover forged tenant IDs, cross-tenant object references, idempotency collisions, provider references, exports and privileged operations.
- Secrets never enter logs; provider payloads are minimized and redacted. Retention/deletion policy requires legal counsel and accounting review.
- Backup/restore, point-in-time recovery and post-restore ledger reconstruction must be demonstrated before production.

## 11. Verification matrix

| Test layer | Required scenarios | Required evidence |
|---|---|---|
| Unit/domain | State transitions, money arithmetic, discounts, entitlement, eligibility, corrections | Deterministic test output and policy version |
| API/contract | Auth, membership, permissions, error semantics, idempotency | Contract suite on exact SHA |
| PostgreSQL integration | Constraints, transactions, audit atomicity, RLS/grants, tenant context | DB version, migration set, runtime role and logs |
| Concurrency | AI reservations, duplicate payment events, refund caps, assessment uniqueness | Reproducible race tests and invariant assertions |
| Provider sandbox | Signature/replay, timeout, idempotency, refund and usage evidence | Explicitly authorized sandbox account and bounded budget |
| Failure injection | Crash at each pre/post-handoff boundary, DB outage, worker lease loss | Recovery/replay report |
| Ledger reconstruction | Rebuild each domain independently from append-only events | Opening/closing totals and discrepancy report |
| Security | Cross-tenant negative matrix, least privilege, secret/log inspection | Independent security review |
| Backup/restore | Restore and replay without duplicate posting or history loss | Restore drill report |
| Release candidate | Full suite tied to exact candidate commit | SHA, workflow IDs, artifacts, reviewers and unresolved-risk register |

A test source file, older green CI, successful browser E2E or schema-presence guard is not acceptance evidence. The exact candidate SHA must pass all required suites.

## 12. External and commercial gates

Before any commercial financial activation:
- Written Iran-specific legal/accounting sign-off on operating entity, tax status, seller-of-record boundaries, platform subscription/commission invoices, store-to-customer invoices, VAT/e-invoice applicability, consumer disclosures, payment acquiring and retention.
- Founder decision on numeric commission rate and effective agreement mechanics where not already fixed.
- Provider/model price evidence and authorized benchmarks before numeric AI quotas/credit conversion.
- Approved plan catalog, price/discount versions and customer-facing terms before publication.
- Provider choice, credentials, sandbox tests, paid tests and production use each require separate authorization.
- Any collection, refund execution, money movement, statutory invoice issuance, worker activation, automatic enforcement and customer onboarding require their own explicit operational approvals.

## 13. Known blockers carried forward

1. Order schema does not yet expose separately attributable merchandise discount, tax, shipping and other charges; existing assessment uses gross total_minor_units, so DEC-FIN-02 is not implemented.
2. Subscription plan catalog remains draft; subscription-specific persistence/API/invoice/provider/renewal/refund/worker path is not proven end to end.
3. AI customer usage ledger, atomic quota reservation, metering API and provider-cost reconciliation are not established.
4. Commission rate is not numerically approved; rate provisioning/acceptance and agreement lifecycle remain incomplete.
5. Full RLS/grant equivalence, pooled connection isolation, cross-tenant negative tests and restore proof remain outstanding.
6. Outbox exists but operational consumers remain dormant; no worker activation is authorized.
7. Legal/accounting review for Iran has not been received or verified.
8. Exact-current-HEAD integrated financial acceptance has not been established.

## 14. Approval and status record

This revision is a design proposal for technical review. It is not an implementation ticket and must not be interpreted as permission to begin code or database work.

Separate authorization checkpoints:
- **A — Implementation:** code changes and migration drafting/execution.
- **B — Security/database:** RLS, grants, role, secrets and production data access.
- **C — External providers/tests:** provider selection/connection and paid/sandbox budget.
- **D — Operations:** worker/scheduler activation, enforcement and financial operations.
- **E — Commercial activation:** plan publication, billing, commission collection and customer onboarding.
- **F — Delivery:** merge, release and deployment.

Each checkpoint requires explicit Founder authorization with scope. A prior approval for another checkpoint does not carry over.

**Final status:** DRAFT — TECHNICAL DESIGN ONLY — NOT APPROVED FOR IMPLEMENTATION.  
**PR requirement:** #177 remains Draft, Open and Not Merged.
