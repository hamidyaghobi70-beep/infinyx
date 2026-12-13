# RINOVYX — Daily Settlement & Merchant Suspension Policy

- Document ID: RINOVYX-SETTLEMENT-POLICY-001
- Revision: R0.2
- Supersedes: R0.1
- Status: FOUNDER-DIRECTED PRODUCT POLICY — DEC-FIN-09 CONTROLS V0.1; CONTRACT / LEGAL / ACCOUNTING REVIEW REQUIRED
- Time zone: Asia/Tehran
- Runtime status: PRIVATE MVP PARTIALLY IMPLEMENTED — MANUAL ROUTES, POSTGRESQL RLS, LEDGER AND INTEGRATION TESTS; PRIVATE STAGING NOT PROVISIONED
- Financial execution: NOT AUTHORIZED

## 1. Daily settlement window

RINOVYX uses one fixed Tehran calendar-day settlement window, not a rolling 24-hour timer per order.

- Opens at 00:00:00 Asia/Tehran, inclusive.
- Closes at 00:00:00 Asia/Tehran on the following calendar day, exclusive.
- Sales at 13:00, 16:00 and 18:00 are grouped into the same daily merchant statement.
- The merchant is not asked to pay after each individual order.
- During the day, the merchant sees an accumulating statement and receives a small number of scheduled, respectful reminders.
- A reminder does not pause marketing or sales support.
- At the cutoff, the day's statement is closed and the full undisputed balance becomes due.

All statement totals are separated by currency. No implicit FX conversion is allowed.

## 2. Daily eligibility and commission

For the first release, a sale enters the daily commission statement only after:
1. The order is confirmed and attributable to RINOVYX.
2. The merchant confirms receipt of the customer's payment, or an explicitly approved reliable evidence source confirms it.
3. The eligible gross merchandise basis before store-funded discounts can be calculated from the immutable order snapshot.

For the V2 pilot, the Founder-approved category rates are recorded in `docs/RINOVYX-COMMISSION-RATE-REVIEW-2026-12-12.md` and the immutable `pilot-2026-12-v2` policy version. Commission is calculated from each order item's gross merchandise amount before store-funded discounts; separately identified tax, shipping, delivery and payment fees are excluded. Runtime assessment must fail closed unless the seller has accepted the exact active, versioned V2 terms and each order item has a matching immutable category/rate snapshot.

Commission is calculated per eligible order in integer minor units using half-up rounding. The basis excludes tax, shipping, delivery and separately stated payment fees, and excludes cancelled, duplicate, non-attributable and unpaid orders.

A later return, refund or chargeback creates a linked adjustment in a later statement; it never rewrites the original assessment or ledger history. The merchant agreement must clearly define the refund and dispute treatment before real collection begins.

## 3. Payment and reminders

- The daily statement is continuously visible to the merchant.
- Reminders are scheduled at configured times (initial proposal: 18:00, 21:00 and 23:30 Tehran time).
- Reminders are idempotent and do not create a new payable or duplicate ledger entry.
- The merchant pays the full undisputed daily amount by the 00:00 cutoff.
- A submitted screenshot or payment reference is not proof of receipt.
- Only an independent RINOVYX platform finance verifier, different from the submitter, may verify a payment after human bank reconciliation and fresh provider-verified MFA. Tenant owners and administrators cannot verify or reject platform payments. Legacy tenant verification/rejection routes are disabled.
- Partial payments remain recorded but do not settle the statement or prevent suspension unless a separately approved contract rule says otherwise.

## 4. Overdue finance review — no automatic suspension in V0.1

The 24-hour deadline is a review trigger, not an authorization to suspend a store.

1. The due clock is derived from the immutable, database-owned seller customer-payment receipt timestamp.
2. At expiry, the overdue item is routed to manual finance review with its statement, currency, payment claims, dispute state and audit evidence.
3. A seller assertion, buyer-uploaded screenshot, payment reference or elapsed deadline is not by itself proof that a commission balance is unpaid or payable.
4. Only trusted finance verification may settle a payment claim. Ambiguous payment outcomes remain unresolved; disputed amounts are excluded from enforcement while the undisputed amount remains reviewable.
5. **Automatic store suspension and automatic growth-service restriction are prohibited in V0.1.** No worker or scheduler may suspend a merchant.
6. Any future access restriction requires a separate Founder decision and operational authorization, valid notice, human review, appeal and a documented restoration mechanism.

The merchant retains dashboard access, statements, payment submission, support, dispute handling, existing customer orders and fulfilment obligations. No data or records may be deleted because of an overdue balance.

## 5. Failure and dispute handling

- A scheduler or database failure must not falsely suspend a merchant.
- If the system cannot prove an overdue unpaid balance, the merchant enters an operational review/hold state and operations are alerted; no automated suspension is asserted.
- Disputed line items are identified separately. The undisputed balance remains payable.
- A payment-verification outage is not treated as proof of non-payment.
- Manual overrides require a reason, actor, evidence and append-only audit record.

## 6. Technical and financial controls

- Use the IANA timezone identifier Asia/Tehran; never hard-code a UTC offset.
- Persist instants in UTC; derive statement dates using Asia/Tehran.
- Statements are unique by tenant, Tehran settlement date and currency.
- Assessment, statement, payment, suspension and ledger records are tenant-scoped and protected by forced PostgreSQL RLS.
- Suspension cutoff is derived from the latest overdue statement in the database; callers cannot supply a date to shorten the 24-hour minimum.
- The financial ledger is append-only.
- Every command is idempotent and every financial transition is auditable.
- No wallet custody, automatic deduction, customer-fund custody, payment initiation or payout is part of the MVP.
- Initial payment reconciliation may be manual to keep fixed costs near zero.

## 7. Approval boundaries

This policy authorizes design and implementation of the private MVP workflow only. It does not authorize production financial execution, external payment-provider connection, public launch, deployment or merge.

Founder approval of the commission percentage and calculation basis, merchant contract wording, and jurisdiction-specific legal, tax and accounting review are required before real commission collection.

## 8. Acceptance criteria

1. All eligible sales within one Tehran calendar day appear in one statement per currency.
2. No per-order immediate payment is requested.
3. Reminders do not stop sales before cutoff.
4. A verified full payment before cutoff prevents suspension.
5. An unpaid undisputed balance at cutoff starts a minimum 24-hour suspension.
6. Early payment does not shorten the minimum suspension period.
7. Reactivation requires both elapsed minimum time and verified payment.
8. Partial, duplicate or unverified payments cannot falsely settle a statement.
9. Refunds and chargebacks create linked adjustments without rewriting history.
10. RLS prevents cross-tenant reads and writes.
11. Duplicate close jobs and commands are idempotent.
12. Scheduler and payment-verification failures do not create false suspensions.
