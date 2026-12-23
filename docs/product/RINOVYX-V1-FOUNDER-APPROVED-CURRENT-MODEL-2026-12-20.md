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

Do not expose additional top-level categories in V1 without a reviewed taxonomy change. When categories or subcategories are added in a later release, the commission remains exactly 7%; the database rejects any newly inserted category rate other than 700 basis points. Restricted, high-risk, regulated or operationally unsuitable goods remain blocked according to applicable policy and law. Category admission does not imply legal approval of every item.

## 2. One commission rate

- The commission rate is **exactly 7% (700 basis points)** for every product and seller, across all current categories and every category added in the future.
- There are no category-specific exceptions or variable rates, now or when new categories are added. Adding a category or subcategory never changes the 7% rate.
- Sales attribution window: **30 days** from a valid, auditable RINOVYX attribution event. A view or impression alone is not proof of a purchase and must not independently trigger commission attribution. The attribution evidence and timestamp must be recorded server-side; this rule does not change the flat 7% rate.
- The rate and applicable policy version must be calculated server-side and snapshotted immutably on each order.
- A future rate change requires a new explicit founder decision, a new policy version and prospective seller-term acceptance. It must not rewrite historical orders.

## 3. Buyer deposit and seller commission settlement

The operative V1 model is a **buyer-paid 7% platform deposit that becomes RINOVYX platform revenue immediately after actual receipt is confirmed through authorized manual review and `deposit_verified` is committed**. It is not seller money and does not wait for successful delivery.

1. When the buyer presses the purchase button, the server creates an order intent and calculates a deposit equal to 7% of the eligible merchandise subtotal.
2. The buyer must pay that deposit manually to the designated RINOVYX collection account and submit the transfer reference. The order remains unpaid/pending until an authorized RINOVYX admin independently checks the receiving account and records an audited manual approval. A buyer declaration or receipt is not proof of payment. Provider-backed bank observation is reserved for a future version.
3. Immediately after actual receipt is confirmed through authorized manual review and `deposit_verified` is committed, the full 7% is recognized as RINOVYX platform revenue. A valid refund obligation from this amount is a separate, authorized and auditable revenue reversal linked to the original journal.
4. The seller's accepted agreement sets the seller commission at 7%. On successful completion, the buyer deposit is applied as settlement of that seller commission. RINOVYX must not charge the seller a second 7% commission for the same order.
5. The remaining 93% of the merchandise amount is settled directly between buyer and seller, outside RINOVYX's custody, subject to the seller's disclosed payment and fulfilment terms.
6. If the order is rejected, cancelled, not fulfilled, or otherwise unsuccessful under the agreed terms, the deposit is fully refundable and no commission is earned. Partial delivery, partial return, complaints, chargebacks and statutory withdrawal rights require explicit versioned rules before activation; do not infer a pro-rata result.
7. Deposit collection, seller acceptance, delivery notice, buyer response, dispute/return status, commission settlement and refund execution are separate state dimensions and immutable ledger events. A seller's delivery notice starts the response window but does not release the deposit immediately; if no buyer objection is recorded by the two-hour deadline, the approved timeout rule below permits commission settlement.
8. All money calculations use integer minor units, deterministic rounding and immutable order snapshots. Retries must be idempotent. Unknown bank outcomes must not cause duplicate payment requests or duplicate orders.

### Delivery notice, immediate handoff and two-hour settlement window — founder decision

- The seller records a delivery notice at the time the goods are handed to the buyer. This persisted server-side notice timestamp starts the two-hour response window.
- The buyer is expected to inspect the goods at handoff and immediately record either receipt/satisfaction or an objection. The seller receives the remaining 93% directly from the buyer at handoff; RINOVYX does not hold or settle that remainder.
- An explicit buyer confirmation can complete the ordinary delivery workflow and permit settlement of the 7% deposit as the seller's 7% commission, subject to all other financial controls.
- A buyer objection recorded within the two-hour window pauses deposit settlement and routes the order to the dispute process.
- **If the buyer records neither confirmation nor objection within two hours of the valid seller delivery notice, the system automatically closes the ordinary response window and applies the 7% deposit to the seller's 7% commission for RINOVYX.** The seller and RINOVYX must not wait indefinitely for a buyer response. The timeout must be computed server-side from the persisted notice timestamp; client clocks are not authoritative.
- The timeout is a narrowly defined operational and contractual settlement rule. It is not evidence that the buyer actually inspected or received the goods, and it does not waive statutory withdrawal, return, warranty, chargeback or consumer-protection rights. A legally valid later claim must have an accessible handling path and, where required, a funded refund/reversal process.
- A timely objection, cancellation, failed/invalid delivery notice, or other qualifying hold must prevent timeout settlement. The deadline worker and buyer-response path must serialize on the order and be idempotent so a response racing the deadline cannot both settle and open an objection.
- Delivery notice, buyer response, timeout settlement, dispute/return status, commission settlement and any refund/reversal must be separately recorded as auditable, immutable events.
- The remaining 93% is paid directly by the buyer to the seller at handoff. A buyer's direct-payment assertion is not independent bank verification; RINOVYX must not claim to verify that off-platform payment unless a trusted provider actually confirms it.
- This two-hour ordinary workflow does not shorten, waive or replace statutory consumer rights. Partial delivery, partial return, chargeback and post-settlement reversal rules must be explicitly implemented and legally reviewed before live-money activation.

**Founder clarification — 2026-12-20 (supersedes the prior explicit-confirmation-only settlement rule):** The seller receives the remaining 93% directly from the buyer at handoff. The buyer should record satisfaction or objection at that moment. If the buyer records neither within two hours after the seller's valid delivery notice, RINOVYX automatically applies the held 7% deposit to the seller's 7% commission. The seller and RINOVYX do not wait indefinitely. Timely objections block settlement. Statutory consumer rights remain independent and must be supported by a lawful post-settlement remedy; silence does not erase those rights.

### Sales attribution window

- The RINOVYX attribution window is **30 days** from a valid, server-recorded and auditable attribution event.
- A view or impression alone is not proof of acquisition, a completed sale or commission eligibility.
- Attribution evidence and order/payment/delivery evidence are separate: an attribution event does not prove that money was paid or that an order was successfully delivered.
- The 30-day window does not change the flat 7% rate or the buyer-deposit/commission settlement sequence.
- **Implementation status (Issue #340):** policy is resolved. The qualifying event is a server-validated seller-owned referral landing/click, recorded at server-side proof issuance (`issued_at`); views, impressions, analytics-only events and seller-entered CRM codes do not qualify. The 30-minute single-use proof is a separate order-intent credential. Migrations 132–133 implement the approved rule that missing, malformed, expired, replayed or unavailable proof leaves provenance `unknown` without rejecting an otherwise-valid order. The current implementation does **not** yet preserve attribution continuity across visits for the full 30-day window; a separate durable continuity mechanism and its boundary tests remain required. Do not extend the bearer proof to 30 days. Referral commissions/rewards remain outside V1, and attribution never substitutes for payment, delivery, buyer consent or contact authorization.

The V1 commission basis is the product price stored in the immutable order snapshot; the V1 product form has no separate list-price/discount field. Shipping and separately stated tax are excluded from the merchandise basis. The current seller-facing policy text is versioned as `rinovyx-flat-7-percent-universal-categories-v3`; the prior v1 remains immutable history. If discount functionality or a different basis is introduced later, it requires a new policy version and seller acceptance.

## 4. V1 assistant scope — one marketing assistant only

**Founder decision 2026-12-22: V1 includes only the product-marketing assistant (Rina).** The buyer assistant and seller assistant are deferred to V2. They are not V1 launch requirements and must not be exposed as active V1 capabilities.

### Marketing assistant (Rina)
- Helps sellers improve product titles/descriptions and prepare product-focused, share-ready marketing copy using verified catalogue information.
- The seller's product and store remain visually and verbally primary; RINOVYX branding remains secondary.
- No automatic social publishing, unsolicited promotional messaging, paid ads or autonomous campaign execution in V1.
- Use a narrowly scoped marketing context and tool allowlist, tenant/privacy boundaries, usage quota, reservation, unknown-outcome handling and regression tests.
- No assistant may approve payments, refunds, delivery, commission recognition or other financial state transitions.

Buyer and seller assistants are V2 scope. Keep architecture modular for later addition, but do not allocate V1 provider usage, UI entry points or launch acceptance requirements to them.

## 5. V1 implementation boundaries

- Persian-only user experience and right-to-left layout.
- Keep the existing approved RINOVYX brand/logo assets; do not replace them with demo artwork.
- Keep the initial seller catalogue limit at 50 products, with a reviewed path up to 100 for eligible stores; do not silently make catalogues unlimited.
- Keep Rina usage bounded and cost-accounted with per-store quota, reservation, unknown-outcome handling and reconciliation. Do not enable paid or remote inference in V1 without explicit cost and security approval. Buyer and seller assistants are V2 scope.
- **V1 operating model:** routine product marketing is supported by Rina; checkout, order state, inventory and fulfilment use deterministic backend workflows. An authorized RINOVYX admin manually reviews and approves buyer deposit declarations. Human oversight also remains necessary for disputes, refunds, security, fraud, legal/compliance and governance. No LLM may approve payments, refunds, delivery, revenue recognition or settlement.
- Do not activate real-money checkout until buyer ownership, seller agreement acceptance, the V1 manual deposit-review path, refund execution, reconciliation, legal/accounting review and end-to-end staging tests pass.
- **Remaining checkout hold (Issue #339):** the founder's 2026-12-22 override has settled order-scoped contact disclosure after manual deposit approval and the 72-hour delivery commitment with mutual recorded extensions. Do not treat those two decisions as unresolved. Shipping-cost allocation, acceptable fulfilment evidence and legal/wording consistency remain open; public checkout and live-money operations stay disabled until these remaining items and all other release gates are closed.
- Do not run a production migration, merge, release or deploy as part of this implementation branch without the required explicit approval.

## 6. Conflict-resolution rule

This contract and the dated founder override in section 11 supersede any older draft that:
- describes three active assistants in V1 or exposes buyer/seller assistant routes as V1 capabilities;
- describes the buyer's 7% payment as a non-refundable buyer service fee;
- says the buyer's 7% payment is not a deposit or cannot be refunded before successful delivery;
- defines variable category commission rates or more than the eight approved V1 top-level categories;
- treats seller phone/address disclosure or the 72-hour delivery commitment as undecided for V1 after the 2026-12-22 override.

The three-assistant contract and earlier Issue #339 contact/deadline hold are historical. The remaining Issue #339 work concerns shipping-cost allocation, acceptable fulfilment evidence and consistency/legal review of the final wording; it does not reopen the founder's recorded contact or 72-hour decisions.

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
- The existing 7% commission/deposit, refund liability, two-hour buyer response and consumer-rights rules remain subject to their approved business/legal terms; this override changes the **payment execution and verification method only**, not the agreed money split or consumer rights.
- Any later introduction of a gateway, PSP, bank integration, bank feed, or automated payment/refund capability requires a new explicit founder decision and a separately reviewed release plan. It is not part of V1.

**Implementation note:** Existing schema/events named deposit_verified may remain as the internal result of an authorized manual admin review; their semantics must be documented as *manually reviewed and approved*, not bank-observed or provider-verified. Remove or revise code/docs that require bank_transaction_id, bank_settled_at, or trusted bank actor semantics where those requirements incorrectly block this manual V1 workflow. Preserve immutable history; use reviewed forward migrations for schema changes.

## 10. Founder decision — unknown-provenance order intents and attribution windows (2026-12-21)

- An otherwise valid storefront order intent must not be rejected solely because attribution proof is missing, malformed, expired, replayed, or otherwise invalid. It may be recorded with immutable `unknown` acquisition provenance.
- The 30-minute, single-use proof is only a short-lived order-intent security credential. It is distinct from the 30-day attribution eligibility window.
- The 30-day window must be backed by durable, server-recorded, tenant-bound attribution evidence and its qualifying event timestamp. It must not be implemented by extending the lifetime of the bearer proof token.
- The qualifying event must be a server-validated seller-owned referral landing/click, not a view or impression alone. Seller-entered CRM codes cannot establish acquisition provenance.
- Unknown provenance never unlocks seller contact disclosure. The existing contact gate remains fail-closed; buyer consent is a separate requirement.
- This decision does not authorize production migrations, payment activation, public checkout launch, merge, release, or deployment.

## 11. Founder override — V1 assistant scope, contact disclosure and seller delivery commitment (2026-12-22)

**This section records the founder's latest decisions and controls over conflicting earlier draft text in this document, storefront copy, seller terms and implementation notes.**

### One assistant in V1
- V1 includes **only the marketing assistant (Rina)**.
- The buyer assistant and seller assistant are deferred to V2. They are not V1 launch requirements and must not be exposed as active V1 capabilities.
- Keep the architecture modular so the two deferred assistants can be added later without expanding V1 now.
- Rina remains limited to product-focused marketing help. No automatic social publishing, unsolicited promotional messages, paid ads or autonomous campaign execution in V1.

### Contact and address disclosure
- Before the buyer's 7% deposit is manually reviewed and approved by an authorized RINOVYX finance admin, neither party receives the other's private contact details. Clicking the purchase button or submitting a transfer declaration does not unlock contact information.
- The seller's **city** may be shown publicly on the storefront so buyers know the seller's general location. Do not show the seller's phone number, direct messaging details or exact street address publicly.
- After the deposit approval is committed and the paid order is made visible to both parties, the buyer may see the seller's phone number and the delivery/pickup address needed for fulfilment. The seller may see the buyer's phone number and complete delivery address for that same order.
- Disclosure is order-scoped: only the buyer and seller associated with that approved order may access the relevant details. No other buyer or seller may access them.
- The existing consent, encryption, authentication, tenant isolation and audit controls remain required. The disclosure gate must be tied to the authoritative server-side deposit-approval event, not merely to a client flag, order-intent creation, seller attribution, or buyer declaration. If the current implementation has additional gates that prevent disclosure after an approved deposit, reconcile them through reviewed forward-only changes; do not weaken tenant or order ownership checks.

### Seller delivery commitment — 72 hours
- The seller agreement must state that, once the manually approved deposit causes the confirmed order to appear in the seller's panel, the seller has **72 hours** to deliver the purchased goods into the buyer's possession.
- The 72-hour clock starts from the authoritative server timestamp when the approved order becomes visible/available to the seller, not from the buyer's initial purchase-button click or unverified payment declaration.
- The seller may choose any practical delivery method, including post, Tipax, Snapp, courier, in-person delivery or another method agreed by the parties. The commitment is delivery to the buyer, not merely handing a parcel to a carrier or generating a tracking number.
- After the order is confirmed and contact details are disclosed, the seller and buyer may agree to a different delivery deadline. The agreement must be recorded against that order with the agreed deadline and both parties' acknowledgement. The buyer is not asked to negotiate or record an extension before placing the order or paying the deposit.
- If the seller does not deliver within the applicable deadline and no later agreement is recorded, record a delivery breach and a negative seller/store rating event. Repeated breaches may inform seller restrictions under a separately versioned enforcement policy.
- The system must retain the original deadline, any agreed replacement deadline, who accepted the change, timestamps, delivery evidence and any resulting breach. A carrier handoff alone must not be recorded as successful delivery.
- The two-hour buyer response window after the seller's delivery notice is a separate post-delivery workflow; it does not replace, shorten or start the 72-hour fulfilment deadline.

### Implementation and activation boundary
- Update the seller agreement, buyer-facing checkout terms, seller order panel, buyer order panel, contact-access functions and regression tests to match this override.
- Do not edit historical migrations or immutable financial events. Any required database changes must be forward-only and tested against existing upgrade paths.
- This override does not authorize live-money activation, production migrations, merge, release or deployment.

### Implementation status — 2026-12-22
- The seller profile stores the delivery/pickup address as authenticated encryption ciphertext. Storefront publication requires a city, seller phone number and private delivery address; only the city is included in public storefront data.
- The public storefront database function omits seller phone, email and website. Buyer-side seller contact is retrieved through the order-specific bearer credential only after the authoritative `deposit_verified` event; seller-side buyer contact/shipping reads require the same verified deposit event and exact tenant/order scope. Unknown marketing attribution no longer blocks this post-deposit disclosure.
- The 72-hour deadline is anchored to the server timestamp of the committed `deposit_verified` event that makes the order available to the seller. It is exposed in both seller order reads and the buyer's order-token status view.
- The lifecycle-managed worker contains the immutable negative seller score behavior, but the 72-hour breach scan is **disabled by default** and restricted to explicit Private Staging opt-in. It must remain off until mutual deadline-extension recording, seller-term acceptance and regression/integration tests are complete. The policy has a recorded effective timestamp so older orders are not penalized retroactively. The seller notice remains a claim of delivery and the separate two-hour buyer response/objection workflow remains active.
- **Still required before V1 activation:** the order-scoped mutual extension/acknowledgement workflow and applying accepted replacement deadlines to both buyer/seller views and the breach worker. Until that is complete and tested, do not activate the 72-hour penalty worker in production.


## 12. Founder override — mandatory SMS infrastructure and seller phone verification (2026-12-23)

This decision supersedes earlier V1 statements that SMS infrastructure is not required. It does not change the separate rule that email/SMS/push delivery is not required for the internal verified-purchase admin notification feature.

- **Mandatory platform capability:** RINOVYX V1 must include an operationally configurable SMS delivery capability. SMS is not a deferred optional infrastructure dependency for the seller onboarding and verification flow.
- **Mandatory seller use:** seller phone ownership must be verified by a one-time code before the seller can complete the applicable seller activation and deposit-contract acceptance flow. A delivery receipt or provider callback alone is not proof of phone ownership; the seller must submit the correct one-time code.
- **No blanket SMS requirement:** SMS is not required for every customer action or every notification. Each additional SMS use case must be explicitly defined, rate-limited and cost-controlled.
- **Provider independence:** product logic owns OTP generation, challenge lifecycle, verification, rate limits, audit events and authorization. A narrow typed provider adapter owns carrier delivery only. Provider selection and country-specific implementation remain pending confirmation of the pilot sellers' phone-number regions.
- **Secure defaults:** OTP values must be generated with a cryptographically secure random source, stored only as a keyed digest, expire quickly, be single-use, and have bounded verification attempts and resend cooldowns. Phone numbers must be normalized before hashing. Provider message IDs and delivery status may be retained, but OTP plaintext and provider credentials must never be logged or committed.
- **No live sends by default:** local tests use a mock provider. Production SMS sending remains disabled until a provider account is provisioned and its credentials are placed in the runtime secret manager. No provider account purchase, credit top-up, or live message send is authorized by this decision.
- **Existing acceptance contract alignment:** the implementation must supply the existing immutable deposit-acceptance evidence fields verified_phone_sha256, otp_event_id and phone_verified_at; it must not treat phone OTP as a substitute for any separate identity verification requirement represented by identity_verification_ref and identity_verified_at.

