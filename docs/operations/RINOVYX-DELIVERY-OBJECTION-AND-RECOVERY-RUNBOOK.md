# RINOVYX V1 — Delivery Notice, Buyer Objection & Recovery Runbook

**Status:** Internal operational guidance — draft for private-staging rehearsal  
**Policy baseline:** 2026-12-23 founder-approved delivery autonomy and immediate 7% revenue recognition  
**Scope:** Seller delivery notice, the two-hour buyer response window, late objections, idempotent recovery and escalation

This runbook describes the existing operational workflow. It does not authorize public checkout, live payment, refund execution, production migration, merge or deployment.

## 1. Non-negotiable product boundaries

- Seller and buyer agree directly on delivery time, method, place and cost. RINOVYX does not set a delivery deadline, approve extensions, set shipping charges or score/penalize seller delivery timing.
- A seller delivery notice starts a two-hour **operational** buyer response window. It is not independent proof that the goods physically reached the buyer.
- The two-hour timeout may update the delivery workflow to `auto_confirmed`; it must never impersonate a buyer, create a `buyer_receipt_confirmed` event, or extinguish statutory rights.
- The 7% platform share becomes RINOVYX revenue immediately after actual deposit receipt is manually verified by an authorized finance operator and the immutable `deposit_verified` event commits. Delivery notice, buyer confirmation, objection and timeout do not create, suspend or defer that revenue event.
- The seller receives the remaining 93% directly from the buyer. RINOVYX does not hold or settle it.
- A valid refund is a separate, audited financial reversal linked to the original journal. V1 supports only the approved full-deposit manual refund path; partial refunds remain blocked.

## 2. Normal delivery-notice workflow

1. Confirm the order is a storefront order, is confirmed and dispatched, and has the required seller acceptance and valid buyer delivery credential.
2. The seller submits the delivery notice through the authenticated seller order workflow. The database is authoritative for `notice_at` and `deadline_at`; the latter is exactly two hours after the former.
3. Preserve the returned timestamps. The seller UI should display the persisted values, not calculate a client-side deadline.
4. The buyer uses the order-specific bearer credential to:
   - confirm receipt, which records `buyer_confirmed`; or
   - object to delivery, which records `objection_open` and creates the delivery-issue case.
5. The same idempotency key must be reused for a retry of the same command. Replaying a committed seller notice returns the original persisted notice/deadline; it must not create another notice or move the deadline.

## 3. Window expiry and late objection

- At or after the persisted deadline, the operational workflow may transition from `awaiting_buyer` to `auto_confirmed`.
- `auto_confirmed` means only that the response window elapsed without a timely response. It is not a buyer confirmation, delivery receipt, waiver, or proof of physical delivery.
- A late buyer objection must be retained as `late_objection` and routed into the complaint/delivery-issue case path where the valid buyer credential permits it. Do not silently discard it because the two-hour window elapsed.
- If the buyer credential is expired or unavailable, do not bypass token checks or disclose order data through an alternate public route. Escalate through the authorized support/recovery process and preserve the order/case reference.
- Neither timeout nor a late objection changes the `deposit_verified` revenue event. A refund decision must use the separate authorized finance/refund workflow.

## 4. Failure and recovery matrix

| Situation | Required operator action | Prohibited action |
|---|---|---|
| Seller did not receive the notice response | Retry with the original idempotency key; use the returned persisted timestamps | Generate a new key and create a second notice |
| Notice already recorded | Treat the stored notice/deadline as authoritative; refresh the order | Reset or extend the two-hour window |
| Buyer response request timed out | Re-read the order/case state with the same buyer credential; retry only with the original response idempotency key | Assume the buyer action failed or submit a different action blindly |
| Window elapsed without buyer response | Explain that only operational state changed; retain access to lawful late-objection/support paths | Describe silence as proof of delivery or satisfaction |
| Late objection received | Preserve the case and evidence; route to authorized case handling | Reject solely because the two-hour window elapsed |
| Token or persistence unavailable | Fail closed; record the non-sensitive error/correlation reference and escalate | Bypass bearer-token, tenant or authorization checks |
| Case and order state disagree | Stop manual state changes; capture order/case IDs, timestamps and correlation IDs for engineering review | Edit database rows or fabricate a resolution |
| Buyer requests refund | Refer to the separate manual finance/refund workflow and its evidence requirements | Promise, initiate or record a refund from the delivery workflow |

## 5. Case handling and access boundaries

- Buyer case intake is scoped to the buyer's order bearer credential and constrained case/reason codes.
- Seller case reads and responses remain tenant-authorized and order-scoped.
- The current platform customer-case review API is read-only. Do not describe it as an adjudication or refund execution interface.
- Do not expose buyer contact data because a delivery notice, timeout or objection exists. Contact disclosure remains governed by the independent `deposit_verified` and order-scoped authorization rules.
- Record only the minimum operational evidence needed: order/case reference, persisted timestamps, event/correlation IDs, actor and non-sensitive error code. Do not copy raw bearer tokens, private contact details or bank data into logs or free-text notes.

## 6. Financial and audit invariants

Before any finance action, verify the immutable ledger history through the authorized finance workflow:
- `deposit_verified` is present and attributable to an authorized manual review;
- the original 7% revenue journal is preserved;
- any approved refund is a distinct reversal linked to that journal;
- no delivery workflow event is treated as payment evidence or as authority to refund;
- the seller's 93% direct payment remains outside RINOVYX custody.

Never delete or rewrite historical events to make the order appear delivered, confirmed, refunded or resolved. Corrections must be new, authorized, auditable business events.

## 7. Private-staging rehearsal checklist

- [ ] Seller notice stores one immutable server-side two-hour window.
- [ ] Same-key retries return the same notice/deadline; concurrent retries do not duplicate events.
- [ ] Buyer confirmation and timely objection are serialized against the deadline worker.
- [ ] Timeout produces only `auto_confirmed`, not a buyer confirmation or revenue event.
- [ ] Late objection is preserved and creates/links a delivery-issue case.
- [ ] Expired/invalid credentials fail closed without leaking order existence or contact data.
- [ ] Delivery state changes do not mutate `deposit_verified` or the 7% revenue journal.
- [ ] Refund execution remains in the separate authorized manual finance workflow.
- [ ] Tenant isolation, RLS, event immutability, retry and recovery tests pass on the exact staging build.

## 8. Escalation and release boundary

Escalate unresolved delivery/case discrepancies to the authorized support and engineering owners with non-sensitive references. Escalate any deposit/revenue/refund discrepancy to the authorized finance owner under Issue #348. Legal interpretation of late objections, withdrawal, return and warranty rights requires independent legal review.

This runbook is a draft for rehearsal, not proof of operational readiness. The complete workflow still requires private-staging validation, independent security review and legal/accounting acceptance. No operator may use it as authorization for live-money operations, production data changes, deployment or release.
