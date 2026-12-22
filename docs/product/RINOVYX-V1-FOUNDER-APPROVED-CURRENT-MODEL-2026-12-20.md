# RINOVYX V1 — Founder-approved product, category, assistant and money-flow contract

**Decision date:** 2026-12-20  
**Status:** Founder-approved product direction; engineering implementation and legal/banking acceptance remain in progress.  
**Repository:** `hamidyaghobi70-beep/infinyx`

This document consolidates the founder's latest V1 decisions and supersedes conflicting draft scope statements. It does not authorize a production migration, live payment activation, merge, release or deployment.

## 1. V1 product categories

V1 exposes exactly these eight top-level product categories:

| Code | Persian label | Included examples |
|---|---|---|
| `apparel_bags_shoes` | پوشاک، کیف و کفش | Apparel, bags, shoes and clothing accessories |
| `jewelry_accessories` | زیورآلات و اکسسوری | Jewellery, costume jewellery, watches, glasses and personal accessories |
| `home_kitchen_decor` | خانه، آشپزخانه و دکوراسیون | Household goods, kitchenware, home décor and practical home products |
| `handicrafts_art` | صنایع‌دستی و محصولات هنری | Handmade, resin, pottery, woodwork, knitting, paintings and craft products |
| `beauty_personal_care` | زیبایی و مراقبت شخصی | Cosmetics and personal-care products that meet applicable rules |
| `food_grocery` | خوراکی و محصولات غذایی | Permitted packaged food, homemade food, sweets, cakes and dry goods |
| `toys_children` | کودک، اسباب‌بازی و سرگرمی | Toys, educational games and eligible child products |
| `books_stationery` | کتاب، نوشت‌افزار و لوازم تحریر | Books, notebooks, planners, stationery and art supplies |

Do not expose additional top-level categories in V1. Category-specific subcategories may be added later without changing the commission rate. Restricted, high-risk, regulated or operationally unsuitable goods remain blocked according to applicable policy and law. Category admission does not imply legal approval of every item.

## 2. One deposit rate

- The buyer deposit is **7% (700 basis points)** of the eligible merchandise subtotal for every product and all eight categories.
- After payment is received and manually approved/recorded, the 7% deposit is RINOVYX platform revenue. It is not a seller commission and is not held until delivery.
- There are no category-specific deposit rates in V1.
- Sales attribution window: **30 days** from a valid, auditable RINOVYX attribution event. A view or impression alone is not proof of a purchase and must not independently trigger commission attribution. The attribution evidence and timestamp must be recorded server-side; this rule does not change the flat 7% rate.
- The rate and applicable policy version must be calculated server-side and snapshotted immutably on each order.
- A future rate change requires a new explicit founder decision, a new policy version and prospective seller-term acceptance. It must not rewrite historical orders.

## 3. Buyer deposit and seller-buyer agreement

The simple V1 model is a buyer-paid 7% deposit that becomes RINOVYX revenue as soon as the payment is received and manually approved/recorded. It is not a seller commission and is not held until delivery.

1. When the buyer places an order, the deposit is calculated as 7% of the eligible merchandise subtotal and paid to the designated RINOVYX account through the V1 manual-transfer process.
2. Once payment is received and its manual approval is recorded, the deposit is immediately available to RINOVYX. There is no delivery-based waiting period and no two-hour buyer acceptance window.
3. The remaining 93% of the merchandise amount is paid directly by the buyer to the seller, outside RINOVYX.
4. The buyer and seller agree directly on the product, price, delivery method and timing, inspection, and any return conditions. These terms may differ from one seller to another. RINOVYX does not set a universal delivery deadline or return period.
5. If the goods are actually returned to the seller and the seller confirms receipt, RINOVYX refunds the 7% deposit to the buyer. In V1, the refund decision and evidence are recorded and the transfer is performed manually.
6. RINOVYX does not inspect product quality, decide ordinary buyer-seller disagreements, or operate a general return/dispute service. The seller and buyer handle their agreement directly.
7. Under this model, the 7% deposit is RINOVYX revenue; it is not applied to seller commission, and no separate seller commission is charged for the same order under this deposit rule.
8. Money calculations use integer minor units, deterministic rounding and immutable order snapshots. Payment approval and refunds must be auditable and idempotent. No payment gateway, PSP, bank API, bank feed or automated transfer is enabled in V1.

### Sales attribution window

- The RINOVYX attribution window is **30 days** from a valid, server-recorded and auditable attribution event.
- A view or impression alone is not proof of acquisition, a completed sale or deposit eligibility.
- Attribution evidence and order/payment evidence are separate: an attribution event does not prove that money was paid.
- The 30-day window does not change the flat 7% deposit rate.
- Open implementation discrepancy (Issue #340): the 30-day attribution eligibility window is distinct from the current 30-minute, single-use proof-token TTL. The qualifying attribution event and behavior for missing/invalid proof remain unresolved. Do not silently shorten the 30-day policy to 30 minutes or weaken order authorization without an explicit decision.

The deposit basis is the product price stored in the immutable order snapshot; shipping and separately stated tax are excluded. The policy version is rinovyx-flat-7-percent-eight-categories-v1. A future change to the deposit rate or basis requires a new policy version and prospective disclosure.

## 4. Three mandatory V1 assistants

All three assistants are required product capabilities in V1. None may be removed, merged into another, or described as deferred.

### Seller assistant
- Available only to the authenticated seller in that seller's tenant context.
- Guides store, product, inventory, order and seller-panel workflows.
- Can prepare changes, but sensitive changes require validated backend commands and explicit seller confirmation.
- Cannot bypass tenant permissions, audit, business rules or financial controls.
- **Current implementation boundary:** PR #337 currently exposes read-only seller store-profile/catalogue tools. Seller-side write commands, inventory mutations and order actions are not claimed as implemented; they require separately authorized backend commands, explicit seller confirmation and regression tests.

### Buyer assistant
- Available in the public marketplace.
- Uses only published catalogue and other explicitly public information.
- Helps buyers discover, understand and compare products and guide them through the purchase flow.
- Must not expose private seller data, another buyer's information, internal notes or unverified order/payment/delivery states.

### Marketing assistant (Rina)
- Helps sellers improve product titles/descriptions and prepare product-focused, share-ready marketing copy using verified catalogue information.
- The seller's product and store remain visually and verbally primary; RINOVYX branding remains secondary.
- No automatic social publishing, unsolicited promotional messaging, paid ads or autonomous campaign execution in V1.

The three assistants may share one provider adapter, runtime, model configuration and cost-control gateway, but each must have a distinct role, authorized context, narrowly scoped tools, tenant/privacy boundary, quota accounting and regression tests. No assistant may independently approve payments, refunds, commission recognition or other financial state transitions.

## 5. V1 implementation boundaries

- Persian-only user experience and right-to-left layout.
- Keep the existing approved RINOVYX brand/logo assets; do not replace them with demo artwork.
- Keep the initial seller catalogue limit at 50 products, with a reviewed path up to 100 for eligible stores; do not silently make catalogues unlimited.
- Keep AI usage bounded and cost-accounted. Seller assistant and Rina currently share the conversation usage class; the anonymous buyer assistant currently has a request-rate limit but not a durable token-cost reservation. Do not enable a paid or remote provider in production until each assistant has its own budget reservation and cost reconciliation.
- **V1 operating model:** routine marketing, buyer/seller guidance and normal order workflows should be handled by the three assistants plus deterministic backend workflows, without routine human marketers, support agents, order/receipt reviewers or payment/settlement operators. Human founder/admin oversight remains necessary for exceptional disputes, security, fraud, legal/compliance and governance. No LLM may approve payments, refunds, delivery, revenue recognition or settlement.
- Do not activate real-money checkout until buyer ownership, seller agreement acceptance, the V1 manual deposit-review path, refund execution, reconciliation, legal/accounting review and end-to-end staging tests pass.
- **Checkout alignment (Issue #339):** the public UI and API must not impose a universal 72-hour delivery promise or platform-wide return period. Delivery and return terms are agreed directly between buyer and seller. Review contact disclosure and shipping presentation separately; do not activate public checkout until displayed terms reflect the current model and required privacy/legal controls.
- Do not run a production migration, merge, release or deploy as part of this implementation branch without the required explicit approval.

## 6. Conflict-resolution rule

This contract supersedes any draft that:
- describes V1 as having only one assistant;
- marks the buyer or seller assistant as deferred;
- describes the 7% deposit as seller commission or money held until delivery;
- requires a two-hour buyer inspection/acceptance window or fixed 72-hour platform delivery deadline;
- assigns RINOVYX ordinary product-quality investigation or dispute mediation;
- defines variable deposit rates or more than the eight approved V1 top-level categories.

Historical migrations and immutable financial records must not be edited or deleted to make documentation appear consistent. Resolve persisted-schema differences with a reviewed forward migration and compatibility tests.


## 7. Founder override — V1 manual payment only (2026-12-21)

**This section is the controlling payment decision for RINOVYX V1. It supersedes every earlier sentence in this document or another V1 draft that requires a bank feed, trusted bank/provider observation, automatic bank verification, bank API, payment gateway, PSP, or automated transfer. Do not ask the founder to decide this again unless the founder explicitly reopens it.**

- V1 has **no payment gateway, PSP checkout, bank API, bank feed, open-banking connection, automated transaction verification, automated payout, or automated refund transfer**.
- V1 uses manual direct transfers only. The buyer pays the 7% deposit to RINOVYX's designated card number or IBAN (Sheba), and pays the remaining 93% directly to the seller using the seller's disclosed card number or IBAN (or cash at handoff if that seller-selected method is supported).
- The buyer submits a payment declaration and reference/evidence through the product flow. A declaration, reference number, or uploaded receipt is **not** proof of payment by itself.
- An authorized RINOVYX admin manually checks the payment using the available evidence and the recipient's own banking records outside the product, then records an audited approve/reject decision in the platform. The platform must not imply that a bank connection or automatic verification occurred.
- Until the admin approves the 7% deposit, the order remains unpaid/pending and must not proceed as a paid order. Duplicate declarations and admin retries must be idempotent and auditable.
- The platform records payment declarations, manual review decisions, timestamps, reviewer identity, amounts, masked destination identifiers and references. Never store banking passwords, one-time codes, or unnecessary full payer card data.
- Seller's 93% is a direct buyer-to-seller payment outside RINOVYX custody. RINOVYX does not collect, hold, route, verify automatically, or pay out that 93%.
- Once the 7% deposit payment is manually approved and recorded, it is immediately available as RINOVYX revenue. If the goods are actually returned and the seller confirms receipt, RINOVYX records and manually executes the deposit refund. There is no two-hour post-delivery hold or platform-wide delivery deadline.
- Any later introduction of a gateway, PSP, bank integration, bank feed, or automated payment/refund capability requires a new explicit founder decision and a separately reviewed release plan. It is not part of V1.

**Implementation note:** Existing schema/events named deposit_verified may remain as the internal result of an authorized manual admin review; their semantics must be documented as *manually reviewed and approved*, not bank-observed or provider-verified. Remove or revise code/docs that require bank_transaction_id, bank_settled_at, or trusted bank actor semantics where those requirements incorrectly block this manual V1 workflow. Preserve immutable history; use reviewed forward migrations for schema changes.

## 8. Founder decision record — simple immediate deposit release and seller-buyer agreement (2026-12-23)

**This dated record is consolidated into Sections 2, 3 and 7 above. Those sections are the operative wording; this section is retained as decision history.**

- The buyer pays the deposit to RINOVYX as part of the purchase. Once the payment is received/approved through the V1 manual payment process, the deposit is immediately available to RINOVYX; there is no waiting period tied to delivery or a two-hour buyer response.
- If the buyer and seller complete their transaction under their own agreement, the deposit remains with RINOVYX.
- If the goods are actually returned to the seller and the seller confirms receipt of the returned goods, RINOVYX refunds the deposit to the buyer under its stated refund commitment.
- The seller and buyer agree directly with each other on the transaction, product, delivery, timing, inspection, return and any other terms. Those terms may differ from one seller to another.
- RINOVYX's role is to introduce the buyer and seller, provide the storefront/order platform and receive the deposit. RINOVYX does not set a universal delivery deadline, inspection window or ordinary return policy, and does not mediate ordinary disagreements between buyer and seller.
- Do not describe the deposit as a seller commission, do not apply it to a seller commission, and do not charge a second seller commission under this deposit rule.
- The deposit refund condition in this simple V1 model is confirmation by the seller that the goods have actually been returned to them. Do not add a mandatory two-hour inspection process, a platform-run product-quality investigation or a general dispute-resolution workflow.
- Keep the existing V1 manual payment method: no payment gateway, PSP, bank API, bank feed, automated bank verification, automated payout or automated refund transfer. Record the refund decision and execution evidence; actual refund transfer remains manual in V1.
- Historical migrations, financial records and old decision text must not be silently erased or rewritten. This dated founder override is the current rule; old two-hour/72-hour/commission-settlement text is historical and must not be implemented as the current V1 policy.
- This documentation decision does not itself authorize a production migration, merge, release, deployment or live-money activation.
