# RINOVYX V1 — Order, Deposit, Seller Agreement & Notifications

**Status:** Product decision record / V1 design baseline  
**Date:** 2026-12-20  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Scope:** V1 only. This document records the decisions discussed with the founder; it does not mean the flow is implemented, legally approved, or activated in production.

## Implementation status — 2026-12-20

- Migration 108 provides the append-only deposit ledger and immutable financial evidence foundation.
- Migration 109 adds a separate encrypted storefront order-intent function. It calculates the deposit on the server from the seller-accepted rate policy, snapshots product price/rate/deposit/remainder, and returns the quote with the draft order.
- Migration 110 adds a read-only public quote function and API. When a buyer selects products, the storefront requests a server-side quote and displays each agreed rate, the deposit total, the seller remainder, and the product total before order submission. The final order writer recalculates and snapshots the amounts; the browser quote is never trusted for order creation. Both database functions use the same private half-up rounding helper so the quote and order snapshot cannot drift on rounding rules.
- Migration 111 adds database-enforced gates: a deposit-backed storefront order cannot be confirmed by the seller until the latest payment-state ledger event is `deposit_verified` (later seller/fulfilment events do not invalidate it), and no legacy commission assessment can be inserted for an order whose deposit snapshot already represents RINOVYX's platform share.
- The public storefront order API now calls the deposit function, not the legacy direct-settlement function. Its response exposes the server-calculated totals and marks the order as `payment_not_enabled`; the UI explicitly tells buyers not to transfer money yet.
- The storefront form copy now describes the deposit model and the 72-hour seller fulfilment ceiling. It does not claim that payment has been received or that the seller has been notified.
- No seller deposit contract version is published in the database. Consequently, the database function fails closed until the legally reviewed contract is published and the seller accepts it.
- Bank statement ingestion, trusted payment verification, bank account display, actual refund execution, buyer/seller notifications, seller acceptance UI, post-acceptance contact disclosure, and the fulfilment SLA worker remain unimplemented.
- Migrations 108–111 are committed as source only and have not been applied to Neon, staging, or production. The public checkout remains unavailable for real transactions until the missing payment, seller-acceptance, notification, contact-disclosure, fulfilment, and refund controls are implemented and verified.

## 1. Commercial model

- The seller panel is free in V1; no mandatory seller subscription.
- Before a seller can receive orders, the seller must complete identity verification and accept the current seller agreement.
- RINOVYX and each seller agree on the applicable rate for each product/category. The agreed rate is the basis for calculating the buyer's order-registration deposit.
- The deposit amount is calculated from the selected product price and its applicable agreed rate: `deposit = product price × agreed rate`.
- The deposit is received by RINOVYX and represents the platform's agreed share under the separate commercial agreement with the seller. The seller does not separately remit that same commission after the sale.
- The seller receives the remaining product price directly from the buyer when the product is delivered.
- The seller's accepted order must reach the buyer within a maximum of 72 hours from seller acceptance. Faster same-day delivery is encouraged; 72 hours is the ceiling, not a target waiting period.
- Delivery method and any delivery charge are arranged directly between buyer and seller. The buyer bears delivery cost; RINOVYX does not collect, calculate, or administer it.
- Buyer-facing wording should call the amount **«بیعانه ثبت سفارش»**. Do not expose the internal seller commission calculation or commercial agreement to buyers as a routine part of the checkout. Buyer-facing information must still accurately show the deposit amount, the payment recipient, and applicable refund/cancellation terms; do not misrepresent the nature or conditions of the payment.
- Product rates and seller terms must be versioned. Rate changes apply prospectively after notice and acceptance of the updated agreement, not retroactively.

## 2. V1 payment rail and dedicated account

- V1 is a lightweight website/social-commerce launch driven primarily by Instagram and seller-owned social channels. It is not dependent on publishing a native app in Iranian app stores.
- V1 does not require an online payment gateway. The intended initial method is bank-card transfer or IBAN/Sheba transfer.
- The founder intends to dedicate one Bank Melli account/card in the founder's own name exclusively to RINOVYX receipts and related refunds. Personal day-to-day accounts remain separate.
- Record every transfer against a unique order reference, expected amount, payer details available lawfully, timestamps, and reconciliation status.
- A screenshot/receipt upload or buyer statement alone is not proof of settled funds. Until the transfer is verified through a reliable bank/account reconciliation process, the order remains **payment reported / awaiting verification** and must not trigger a confirmed-order notification. If verification initially fails or is inconclusive, the payment enters `reconciliation_exception`; a later confirmed bank match may resolve it to `deposit_verified`, while a definitive no-payment outcome returns it to `deposit_due` for a controlled retry. Neither resolution is available from a buyer assertion alone.
- Gateway integration is deferred to a later version.
- Before accepting real customer funds, verify that the account's intended commercial use and the refund process comply with applicable bank, tax, payment, and legal requirements. A dedicated account improves traceability but does not itself settle those compliance questions.

## 3. Buyer purchase flow

1. Buyer browses the store/product. Seller's phone number and address are hidden before the seller accepts the paid order.
2. Buyer presses the explicit **«خرید»** action. No order is created merely by viewing a product.
3. System calculates and displays the deposit for the selected product before payment. The buyer-facing explanation must state plainly that the deposit is RINOVYX's agreed share for that order, is paid to RINOVYX, and is not seller money or an escrow balance held for the seller. If cancellation or non-completion creates a refund obligation under the published terms or applicable law, RINOVYX refunds the amount through the stated refund process. The displayed amount and recipient must be explicit before payment.
4. Buyer transfers the deposit to the designated RINOVYX Bank Melli account/card and submits the transfer reference/evidence.
5. The payment is reconciled/verified. Until then, the purchase intent is not a confirmed paid order.
6. Once payment is verified, create the order, record the buyer/store/product/time/payment event, and notify the seller.
7. After verified payment and order creation, notify the seller. Reveal the seller's contact number and address to that buyer within that order only after the seller explicitly accepts the order and starts preparation. Do not expose them to other visitors or unrelated users. Enforce this access rule at API/database authorization level, not only in the UI.
8. Seller receives the remaining product price directly from the buyer upon delivery.

## 4. Seller notifications and acknowledgement

- Seller notification is automatic when a verified paid order is created. RINOVYX does not manually call/message the seller for every normal order.
- Show an immediate in-panel notification and play the distinct **«دینگ‌دینگ»** sound for a new order, subject to device/browser audio permissions.
- Seller panel provides an explicit **«تأیید سفارش»** action (and a reject/unavailable path).
- Buyer receives notifications for order registration, seller acceptance/rejection, preparation/delivery progress, delays, cancellation, and refund status.
- Seller receives notifications/reminders for new orders, pending acknowledgement, buyer payment verification, cancellation/return, and relevant order status changes.
- Notifications must be server-generated, durable, deduplicated, and retained in notification history; they must not depend on the user keeping a page open. Browser/mobile push is used only where supported and permitted by the user's device/browser.
- Do not claim a notification, SMS, or call was delivered unless the provider confirms the send/delivery state.

## 5. Seller response window and escalation

Proposed V1 operating schedule, to be validated during the 10-store pilot:

- Immediately after verified order creation: new-order notification with sound.
- If not acknowledged: reminder at 30 minutes.
- Further reminders at 1 hour and 2 hours.
- If still not acknowledged after the reminder sequence, RINOVYX enters the exception/escalation path and attempts seller contact (message/call, using connected services where available). Log each attempt and outcome.
- Target maximum initial acknowledgement/decision window: 24 hours, adjusted for the seller's declared operating hours. The order must not remain indefinitely pending.
- If seller accepts, the order does not auto-expire merely because time passes. It remains active until delivery, cancellation, return, or other recorded resolution.
- Seller preparation/delivery ETA is product-specific and must be declared by the seller. Track deadline, reminders, delays, and buyer notifications separately from the acknowledgement SLA.
- If seller repeatedly ignores orders, record the performance history and apply a defined restriction/review policy rather than silently leaving customers waiting.

## 6. Seller unavailable / alternative product / refund

- If seller rejects the order, cannot supply the product, or remains unreachable after escalation, offer the buyer a suitable alternative from the marketplace.
- Never substitute a different product or seller without the buyer's explicit consent. Show the alternative's identity, specifications, price, and any deposit difference before confirmation.
- If the buyer declines the alternative or no suitable alternative is available, initiate return of the deposit to the buyer using the recorded payment details and track the refund to completion.
- A seller's inability to supply must not be treated as a completed sale or retained platform share.
- Cancellation, buyer withdrawal, returns, defective goods, seller non-performance, and statutory consumer rights need distinct, clearly disclosed rules. Do not assume the deposit is automatically non-refundable in every circumstance.

## 7. Seller agreement and onboarding

Seller onboarding is gated:

1. Verify the seller's identity and relevant seller/account details.
2. Present the complete seller agreement and the seller's applicable rate table.
3. Explain that the seller panel is free in V1.
4. Explain the deposit model: the buyer pays an order-registration deposit to RINOVYX; under the separate seller agreement, that deposit represents the agreed RINOVYX share; the seller receives the remaining product price directly from the buyer upon delivery.
5. Explain order acknowledgement, preparation/delivery obligations, contact/escalation, substitution consent, cancellations, returns, refunds, and seller responsibility for product accuracy/quality/fulfilment.
6. Require affirmative acceptance before enabling the seller's storefront/order intake.
7. Preserve an immutable acceptance record: seller identity, verified phone, agreement version, rate-table version, exact agreement snapshot or content hash, timestamp, acceptance event, and OTP/verification evidence.
8. Material changes to commercial rates/terms require notice and renewed acceptance before they apply.

The agreement must also address prohibited bypass of RINOVYX for orders originating through RINOVYX, while avoiding overbroad or unenforceable restrictions.

## 8. Order and payment states (suggested domain model)

Keep order, payment, fulfilment, and deposit/refund state distinct. Suggested states include:

- Order: `purchase_intent`, `awaiting_deposit_verification`, `confirmed`, `seller_accepted`, `seller_rejected`, `preparing`, `delayed`, `ready_for_delivery`, `delivered`, `cancelled`, `returned`, `closed`.
- Payment/deposit: `deposit_due`, `payment_reported`, `deposit_verified`, `refund_pending`, `refund_in_progress`, `refunded`, `reconciliation_exception`.
- Seller acknowledgement: `pending`, `accepted`, `rejected`, `escalation_required`.
- Alternative: `alternative_offered`, `alternative_accepted`, `alternative_declined`.
- Every transition must have actor, timestamp, reason, and correlation/order ID. Enforce legal transitions server-side and make retries idempotent.

## 9. Pilot measurement

During the first 10-store pilot, measure:
- seller acknowledgement time and response rate;
- percentage of orders accepted, rejected, and unanswered;
- deposit verification and refund completion times;
- alternative-offer acceptance rate;
- preparation/delivery on-time rate;
- cancellations, returns, complaints, and payment reconciliation exceptions.

Use observed pilot data to tune reminder intervals and the 24-hour decision window. The proposed 30-minute / 1-hour / 2-hour reminders and 24-hour maximum are initial operating parameters, not universal standards.

## 10. Explicit exclusions / gates

- No V1 online gateway requirement; gateway integration is deferred.
- No automatic product substitution without buyer consent.
- No order marked paid solely from a receipt image or buyer assertion.
- No seller contact number exposed before verified deposit and order creation.
- No automatic expiry of an accepted order solely due to elapsed time.
- No claim that legal/bank/tax approval exists until verified.
- This document is a product/engineering decision record, not a legal opinion or a signed seller contract. Have the final seller agreement, consumer-facing deposit terms, account arrangement, and refund process reviewed for applicable Iranian law and banking/payment rules before real-money launch.
- Internal legal-review drafts: `docs/legal/RINOVYX-V1-SELLER-DEPOSIT-TERMS-DRAFT.md` and `docs/legal/RINOVYX-V1-BUYER-DEPOSIT-TERMS-DRAFT.md`. Neither draft is approved for publication or electronic acceptance.


## 11. Engineering implementation status

- The integer-safe calculation core is implemented. Rates are represented as basis points (for example, 800 = 8%), and calculations use integer minor currency units with half-up rounding. A deposit must be at least one minor unit and leave a positive seller remainder.
- Migration 109 implements the server-side deposit order-intent writer. It recalculates and snapshots the accepted, versioned product rate and amounts; browser-provided rates and amounts are never authoritative.
- Migration 110 and the public storefront API implement a read-only quote preview. The storefront displays the server-calculated per-product rate, deposit, seller remainder, and total before submission. The final writer recalculates the amounts independently.
- The legacy buyer receipt-evidence and receipt-confirmation routes are explicitly rejected in V1. The public order-intent response remains `payment_not_enabled`, and the buyer is told not to transfer money. This is scaffolding for the deposit journey, not a live checkout or proof that funds were received.
- Migration 111 enforces independent deposit verification before seller confirmation and blocks a second legacy commission assessment for deposit-backed orders.
- No live bank account/card details, payment instructions, or claim of verified payment may be displayed until the account, trusted reconciliation source, and refund procedure are approved and configured.
- Remaining gates include the buyer payment-declaration API, trusted bank-statement ingestion and verification writer, seller contract acceptance UI and OTP evidence validation, durable notifications, buyer-only seller-contact disclosure after acceptance, 72-hour SLA worker, and actual refund execution. Migrations 108–111 remain unapplied to all shared databases.


### Bank-transfer reconciliation guard

- The buyer's transfer declaration is not payment proof. Only an independently sourced bank observation may be matched.
- A match requires exact minor-unit amount, the RINOVYX destination-account identifier, and the order transfer reference. The bank transaction ID must not already have been consumed by another order.
- Persist bank transaction consumption with a database uniqueness constraint and the order/payment state change in one transaction. The pure matcher is not a substitute for this transactional database guard.
- Do not collect or persist full card numbers, CVVs, PINs, passwords, or unneeded bank statement data. Keep only the minimum bank transaction reference and audit metadata needed for reconciliation.
- Until a trusted bank feed or controlled statement reconciliation is available, do not expose an automated "payment verified" path to buyers or sellers.


### Append-only deposit ledger domain guard

- `src/core/rinovyx-deposit-ledger.ts` reduces an ordered, append-only event stream into a per-order financial snapshot.
- Bank-verified deposit, refund initiation, refund completion, delivery, and platform-share recognition are distinct events. A buyer declaration or uploaded receipt cannot create a `deposit_verified` event.
- A refund must be initiated before completion, and completion must match the exact refund reference and amount. Total refunds cannot exceed the verified deposit.
- The platform share is not recognized by this reducer until delivery is recorded; it is reduced by completed refunds and can be recognized only once.
- Duplicate event IDs, idempotency keys, and bank transaction IDs are rejected in the domain stream. The persistence layer must still enforce database uniqueness and append-only permissions transactionally; an in-memory reducer cannot prevent concurrent duplicate writes.
- This is a domain invariant layer only. It does not move money, query a bank, execute refunds, or establish that the account/refund policy is legally or operationally approved.


### Deposit persistence and append-only database ledger

- Migration 108 adds immutable order-level and order-item deposit snapshots. Each item captures the accepted category rate, original line total, calculated deposit and seller remainder; deferred database checks reconcile every item to the order header before commit.
- Buyer transfer declarations are immutable and must match the exact server-calculated deposit. A declaration is not proof of payment.
- The append-only deposit ledger records payment reported, independently bank-verified deposit, reconciliation exception, seller decision, delivery, refund initiation/completion and platform-share recognition as distinct events.
- Database uniqueness protects idempotency keys, bank transaction IDs, one payment report per declaration, one verified payment per order, one seller decision, one delivery, and one platform-share recognition. A seller rejection cannot commit unless a full-deposit refund obligation is appended in the same transaction. RLS is enabled and forced for all new tables; the application role can append order snapshots and buyer declarations but has read-only access to the financial event ledger. Direct application inserts into that ledger are intentionally blocked so a buyer-facing session cannot fabricate bank verification; trusted append functions and a bank-reconciliation identity must exist before live verification is enabled.
- Deposit snapshots must match the existing immutable order-item category/rate snapshots and the seller's accepted policy version. Platform share recognition is permitted only after delivery and after pending refunds are resolved; later completed refunds reduce the net recognized share in the event-derived balance.
- Migration 108 is committed as a code change only. It has not been executed against Neon, staging, or production. API orchestration, bank-source ingestion, seller agreement acceptance, customer-facing checkout, notification delivery and actual refund execution remain separate implementation gates.


### Financial meaning of the buyer deposit

- The buyer deposit is the agreed RINOVYX platform share for that order, collected by RINOVYX under its separate seller agreement. It is not seller money, not a seller settlement balance, and is never remitted to the seller.
- The seller's remaining product amount is paid directly by the buyer to the seller at handover, after the buyer has had the agreed opportunity to inspect the product. RINOVYX does not collect or route that remainder.
- Refund events record cases in which RINOVYX must return its own collected share because the transaction is not completed or a refund is otherwise due under the published terms and applicable law. The deposit is RINOVYX's share, not seller proceeds and not escrow or a trust balance held for the seller.
- The final seller agreement, refund policy, customer wording and accounting treatment must be reviewed together before activation; the database model does not by itself establish legal ownership or regulatory classification.


### Seller deposit-contract acceptance gate

- A deposit snapshot now requires a separate immutable seller acceptance for contract version `rinovyx-seller-deposit-v1`; the older direct-settlement commission acceptance alone is not sufficient.
- The acceptance archives the exact contract text and its SHA-256 digest, the accepted commission-policy version and terms digest, the accepting seller owner/admin identity, a verified-phone digest, OTP event reference, identity-verification time, phone-verification time and acceptance time.
- The database requires the accepting user to be the authenticated `app.user_id` and an active tenant owner/admin. The tenant must already have an immutable acceptance record for the exact commission rate policy; the current owner/admin then accepts that rate-policy version as part of the deposit contract. The acceptance stores a unique identity-verification reference, verified-phone digest and single-use OTP event reference per tenant. The application must validate the referenced OTP and identity-verification evidence before inserting the acceptance.
- Deposit snapshots reference the exact seller acceptance and policy version. A later order cannot rely on the legacy direct-settlement contract or on an acceptance by a user who is no longer an active tenant owner/admin.
- This is a technical evidence gate, not a legally approved contract. The archived contract text and customer refund terms still require Iranian legal review before the gate is used in production.


- Published seller deposit contracts live in a separate immutable global version table. The acceptance trigger checks that the seller accepted the exact currently published snapshot and SHA-256 digest. Migration 108 intentionally publishes no contract version; until the legally reviewed Persian contract is separately approved and published, seller deposit acceptance and deposit snapshots remain blocked.
