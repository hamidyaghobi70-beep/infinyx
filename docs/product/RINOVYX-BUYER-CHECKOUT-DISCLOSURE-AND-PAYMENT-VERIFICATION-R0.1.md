# RINOVYX — Buyer Checkout Disclosure, Payment Evidence & Verification Flow R0.1

**Decision status:** FOUNDER-DIRECTED PRODUCT RULE  
**Document status:** DRAFT — NOT APPROVED FOR PRODUCTION  
**Scope:** Buyer-facing purchase disclosure, buyer acknowledgement, order-specific payment instructions, receipt submission, independent finance verification and auditability.

## 1. Product rule

A buyer must be informed of all material purchase and payment conditions before final order confirmation and before making any bank transfer. The buyer must explicitly acknowledge the displayed disclosure. After paying the seller's designated account, the buyer must submit the receipt to RINOVYX for the specific order. The receipt is evidence of a payment claim, not proof of settlement. An independent RINOVYX finance officer verifies it. No order may be represented as payment-confirmed before this verification.

The seller-facing manual order workflow is not a substitute for a buyer checkout. Buyer consent must be captured in a buyer-controlled flow, not inferred from a seller creating or confirming an order.

## 2. Mandatory pre-purchase screen

Before the final action, show a clear, readable, mobile-first purchase summary containing at least:

- Seller/store display name and a stable order reference.
- Product name, selected variant/options where applicable, quantity, unit price, line total and currency.
- Product subtotal, shipping/other separately itemized charges, discounts and final payable total.
- Delivery method, expected dispatch/delivery estimate or an explicit statement where an estimate is unavailable.
- Seller's cancellation, return and refund conditions applicable to this item, plus the platform complaint/support route.
- Payment method, exact beneficiary/account instructions and any payment deadline only when a deadline has been formally configured.
- The mandatory receipt-submission and independent-verification notice.
- A link to buyer terms, privacy notice and the relevant seller/product conditions.

Founder policy sets the buyer-facing shipping charge to zero in V0.1; display and record that zero explicitly with its policy source/version. Never default an unknown shipping amount to zero. Do not invent delivery promises, return exceptions, payment deadlines or seller bank details. If another material value is missing or inconsistent, block final confirmation and request correction rather than showing a misleading checkout.

### Required Persian notice

> **مهم — پیش از تأیید نهایی سفارش**  
> لطفاً مشخصات کالا، تعداد، مبلغ نهایی، هزینه ارسال و شرایط تحویل و مرجوعی را بررسی کنید. پرداخت این سفارش فقط باید به حسابی انجام شود که در دستور پرداخت همین سفارش در RINOVYX نمایش داده می‌شود. پس از پرداخت، بازگشت به RINOVYX و بارگذاری رسید برای همین سفارش الزامی است. ارسال رسید به‌تنهایی به معنی تأیید پرداخت نیست. واحد مالی مستقل RINOVYX اطلاعات پرداخت را بررسی می‌کند و تا زمان تأیید این بررسی، پرداخت شما در وضعیت «در انتظار بررسی» باقی می‌ماند. نتیجه بررسی و در صورت رد رسید، دلیل آن در صفحه سفارش اعلام می‌شود. اگر مبلغ یا مقصد پرداخت با اطلاعات سفارش مطابقت ندارد، پرداخت را انجام ندهید و از پشتیبانی پیگیری کنید.

The notice is a minimum disclosure, not a replacement for the complete order summary or applicable terms.

## 3. Explicit acknowledgement

- Use an unchecked-by-default checkbox immediately adjacent to the final order action.
- The buyer must actively check it. A page view, scroll, preselected control, or generic terms acceptance is not sufficient.
- The final order endpoint must independently validate the acknowledgement; client-side validation alone is insufficient.
- Store an immutable acknowledgement record containing buyer principal/order capability, order ID, exact disclosure version and content hash, locale, timestamp, and the material order-summary snapshot/hash acknowledged.
- If material terms change (price, quantity, shipping, seller, payment destination, return conditions or disclosure version), invalidate the previous acknowledgement and require a new one.
- Prevent replay across orders and prevent acknowledgement from one buyer being used by another.
- Provide an accessible text alternative and keyboard/screen-reader operation.

Suggested control label: «مطالب بالا، مبلغ و شرایط سفارش را مطالعه کردم و با ادامه ثبت سفارش موافقم.»

## 4. Order and payment lifecycle

Keep order fulfilment state separate from payment verification state. Do not overload the existing seller order status values.

Recommended payment state machine:

1. `awaiting_payment` — order has been placed and payment instructions are available.
2. `receipt_submitted` — buyer submitted evidence linked to this order.
3. `under_finance_review` — evidence awaits independent review.
4. `verified` — finance officer verified the transfer against reliable evidence.
5. `rejected` — evidence is insufficient or mismatched; buyer receives a reason and may submit a replacement where permitted.
6. `disputed` — duplicate, reversed, conflicting or suspicious evidence requires escalation.
7. `reversed` — a previously verified transfer was subsequently reversed or returned, with a linked financial event.

Allowed transitions must be explicit, transactional and audited. A receipt replacement creates a new submission; it never overwrites the previous file or decision. A reviewer cannot silently move a disputed or reversed payment back to verified without a recorded resolution.

## 5. Receipt submission and secure file handling

- Buyer may submit only against an order they are authorized to access.
- Bind receipt to one order, seller tenant, expected amount and currency; never trust buyer-supplied totals or tenant IDs.
- Accept only allowlisted file types and bounded file sizes; verify actual file signature, not only extension or MIME header.
- Store privately outside the public web root. Use opaque object identifiers and short-lived authorized download links for reviewers; never expose public bucket URLs.
- Quarantine uploads pending malware/content scanning. Reject active content and malformed files.
- Compute a cryptographic digest; use it and normalized bank reference data for duplicate detection, while allowing legitimate identical receipts only through an explicit reviewed exception.
- Strip unnecessary image metadata where appropriate, preserve the original evidence securely, and log any derived preview separately.
- Apply upload rate limits, idempotency keys, abuse controls and safe error messages.
- Never log raw receipt contents, full account numbers, credentials, one-time passwords or unnecessary personal data.
- Define retention, deletion, legal hold and access logging with privacy/legal review before production.

## 6. Independent finance review

Only an authorized RINOVYX finance role may verify or reject evidence. The seller, buyer, and ordinary store members must not have this permission.

Review must compare, where available:
- Exact amount and currency against the immutable order snapshot.
- Beneficiary and destination account against the order's authorized seller payment instructions.
- Bank reference/trace number, transaction date/time and available bank-side confirmation.
- Duplicate, reversal and dispute indicators.

A screenshot, OCR result, buyer-entered reference or seller assertion alone must never automatically confirm payment. OCR may assist indexing only; it is not an approval authority.

Each decision records reviewer identity, role/permission context, timestamp, decision, reason code, human-readable explanation, evidence references and correlation ID. High-risk cases should require second-person review according to a separately approved finance control matrix. The system must prevent a reviewer from approving their own related financial action where separation of duties applies.

No bank API, bank statement connector or automatic confirmation is assumed by this specification.

## 7. Notifications and buyer experience

Provide clear, non-sensitive status messages:
- Order awaiting payment.
- Receipt successfully received (not yet verified).
- Finance review in progress.
- Payment verified.
- Receipt rejected with actionable reason and resubmission guidance.
- Payment disputed or reversed, with a support path.

Notifications must not disclose bank details or receipt images to unauthorized parties. The order page remains the authoritative status view; notifications are advisory and must not create state transitions.

## 8. Financial and commission controls

- Receipt submission is not a commission event.
- Payment verification is a prerequisite, not by itself sufficient to assess commission.
- Commission remains blocked until all existing completion, fulfilment and attribution conditions are satisfied.
- Use the approved commission basis: net merchandise actually collected after discounts. Separately identified tax, shipping and other charges are excluded. A non-zero discount must fail closed until an auditable item/category allocation is approved and verified. Keep payment amount, buyer-paid amount and commission basis as distinct values.
- Reconcile partial payments, overpayments, underpayments, multiple receipts, refunds, chargebacks and reversals through explicit states and financial adjustment records. Do not silently edit the order snapshot or historical ledger.
- A cancelled, rejected, unverified or reversed payment must not create a normal payable commission assessment.
- Never let receipt status alone mark an order fulfilled or delivered.

## 9. API and data architecture

Implement a dedicated buyer-facing API boundary, separate from seller tenant-management routes. The buyer identity or high-entropy order capability must be verified server-side and scoped to a single order. Seller tenant context is derived from the persisted order, not accepted from the client.

Required capabilities (final route names are implementation choices):
- Read buyer-safe checkout summary and current disclosure version.
- Submit final order acknowledgement and create/place the order atomically.
- Read buyer-safe order/payment status.
- Upload receipt using a private upload flow.
- List buyer's own receipt submissions and review outcomes.
- Finance-only queue, evidence view, verify/reject/dispute/reversal actions.

Suggested persistence concepts:
- Immutable disclosure/policy version registry.
- Order acknowledgement record referencing order, buyer, policy version, content hash, order-summary hash and timestamp.
- Payment instruction snapshot on the order (beneficiary/account version and display-safe instructions).
- Payment receipt submission records with immutable file reference, digest, uploader, timestamp and status.
- Append-only receipt review/decision events.
- Separate payment verification state or ledger entry linked to order and receipt.
- Security audit events for every sensitive read, upload and decision.

Apply tenant isolation/RLS to seller-owned records, but do not make buyer-facing access depend on trusting a caller-supplied tenant ID. Finance staff access must use explicit platform-staff authorization and least privilege, not a broad database bypass role for routine application traffic.

## 10. Failure and edge-case handling

The implementation and tests must cover:
- Buyer refresh/retry after a timeout without duplicate order or duplicate receipt.
- Stale checkout price, changed stock, changed shipping or changed payment destination.
- Missing acknowledgement, old disclosure version and tampered acknowledgement payload.
- Cross-buyer and cross-tenant order/receipt access attempts.
- Wrong amount, currency, beneficiary, transaction date or reference.
- Duplicate file digest/reference across orders.
- Oversized, malformed, spoofed MIME, malware-positive and unsupported files.
- Finance reviewer lacking permission, seller attempting self-approval and reviewer conflict.
- Receipt replacement while an earlier review is pending.
- Rejection, dispute, reversal, refund and chargeback after verification.
- Notification delivery failure without losing the underlying state transition.
- Commission assessment attempt before payment verification and fulfilment.
- Audit trail completeness and restricted evidence access.

## 11. Rollout gates

1. Product/legal review of buyer terms, privacy notice, return/refund disclosures and payment model.
2. Security review of buyer identity/capability, upload pipeline, private storage, RLS and finance permissions.
3. Database migration review and rollback/forward recovery plan.
4. Unit, API, PostgreSQL/RLS, file-security and browser end-to-end tests.
5. Finance operations runbook, reviewer training, escalation and reconciliation procedures.
6. Staging validation with synthetic data and no live money.
7. Separate Founder approval for production migration, deployment, payment-provider/bank integration and live financial operation.

## 12. Current implementation boundary

The currently inspected application exposes seller-side authenticated order routes and a public help page. The inspected order route creates seller-managed draft orders; it is not a buyer checkout and does not capture buyer acknowledgement. Therefore, adding explanatory text to the help page does not satisfy the pre-purchase gate.

This specification deliberately does not pretend the buyer checkout, receipt upload, finance queue or bank verification is implemented. Build them as a dedicated buyer purchase/payment workflow, preserve existing seller order functionality, and keep the work in a draft PR until all gates pass.

**No production migration, deployment, bank/provider activation or live financial execution is authorized by this document.**
