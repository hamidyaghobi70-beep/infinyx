# RINOVYX V1 Marketplace and Commission Policy

Status: product direction for V1; implementation and legal review required before production.

## 1. V1 objective

RINOVYX V1 is a free-to-join, commission-based marketplace for small and home-based businesses. The primary objective is adoption, trust, repeat usage, and brand recognition. Short-term revenue maximization must not undermine marketplace growth.

Seller storefront creation and the core seller panel are free in V1. Optional paid plans, premium tools, promoted placements, advanced analytics, and expanded AI services are future-version opportunities, not launch prerequisites.

## 2. Marketplace sale and commission rule

A sale is commissionable when it results from the seller's product/store presence and discovery through RINOVYX. The buyer's original acquisition channel does not change commission eligibility: Instagram, WhatsApp, Telegram, search engines, direct links, and other sources are treated equally.

Acquisition source is recorded for analytics only. It must never determine the commission rate.

A visit, impression, click, or referral alone is not a sale and must never create a commission. Commission is calculated only against a real sale reported and recorded under the published seller agreement, with a process for buyer/seller confirmation and discrepancy review.

The commission rate and category schedule remain a separate commercial decision; this document does not set a final percentage.

## 3. Inventory and sale records

Sellers maintain an available quantity for each product. Each product's inventory history records opening/current quantity, manual quantity changes with actor/time/reason, sale-linked reductions, corrections, cancellations, returns, and out-of-stock transitions.

A recorded sale reduces available stock. At zero stock, the product is shown as unavailable. Inventory changes are evidence and an operational control, not conclusive proof of a sale: manual adjustments, damage, offline sales, and data-entry errors can also change stock. Commission decisions must use sale records and discrepancy review, not stock deltas alone.

## 4. Source analytics and anti-evasion controls

V1 should capture source attribution where technically available, using tagged storefront/product links and referral codes. Unknown or untagged traffic is recorded as direct/unknown rather than guessed.

Priority controls:
1. unique, trackable storefront and product links;
2. optional campaign/referral codes;
3. seller sale reporting with product, quantity, amount, and sale time;
4. buyer purchase confirmation where practical;
5. inventory movement history;
6. a seller-facing ledger showing reported sales, commission basis, amount due, payment deadline, and status.

RINOVYX must not claim that a click proves a purchase. The seller agreement must define a commissionable sale, attribution window, evidence standards, and discrepancy review. Current product direction retains a 30-day attribution window, subject to final contract wording.

Anti-evasion controls should be proportionate. Do not hide contact details or add unnecessary checkout friction merely to force users to transact inside RINOVYX. Prefer transparent reporting, useful seller tools, fair commission, and consistent enforcement.

## 5. Commission payment and suspension

The V1 policy direction is that commission on a recorded, commissionable sale becomes payable within 24 hours of the sale being recorded in the platform's authoritative ledger. The exact timestamp, timezone, payment confirmation source, and handling of payment-provider outages must be specified in implementation and seller terms.

If the amount remains unpaid after the deadline:
- automatically suspend the public storefront for at least 24 hours;
- keep the seller's private panel available to view the balance, pay, and submit a dispute;
- keep product, inventory, sales, and financial records intact;
- continue suspension beyond the minimum period until the outstanding amount is settled or a documented review resolves the balance;
- restore public visibility only after payment/review is verified.

Suspension removes active marketplace visibility; it does not delete the seller account or business data. Show the seller the exact sale records, commission calculation, due time, and dispute path. Good-faith disputes over a specific record should be reviewable without erasing the audit trail. Repeated deliberate non-reporting may trigger stronger restrictions under published terms.

## 6. Seller responsibility and transaction boundary

In V1, buyer and seller complete payment, delivery, fulfillment, and any refund directly with each other. The seller remains responsible for product accuracy, price, stock accuracy, fulfillment, and transaction obligations.

RINOVYX provides marketplace discovery, storefront and product presentation, marketing tools, source analytics, seller reporting, and platform-rule enforcement. It does not act as payment processor, wallet, escrow, delivery operator, or settlement intermediary in this V1 model.

## 7. Delivery, collection and payment arrangements

- Buyer and seller agree directly on the delivery method, delivery cost, collection/pickup option, timing, product payment method and payment timing.
- Possible arrangements may include postal or courier delivery, in-person collection, online payment, bank transfer, cash, or payment at handover, where lawful and mutually accepted. No single method is mandatory in V1.
- The seller must clearly communicate product availability, final product price, any delivery charge, delivery/collection method, expected timing and relevant cancellation/return conditions before the buyer commits to the transaction.
- RINOVYX does not set, collect, process, hold, transfer, guarantee or refund the product price or delivery charge. It does not book carriers, coordinate handover, resolve payment disagreements or mediate fulfilment.
- An order request or chat message is not proof of a completed sale. Sale reporting and commission rules remain separate and must be based on the defined sale-recording process.
- Buyer and seller remain responsible for their agreement and performance, subject to applicable law and the platform's published rules. RINOVYX may act only on violations of its own platform rules, not as a transaction intermediary.

## 8. AI-mediated buyer support and seller assistant

- V1 buyer conversations are handled by the RINOVYX buyer-facing AI agent. The default experience is not a direct buyer-to-seller chat.
- The buyer-facing agent answers product and store questions using only the published product catalogue, seller-provided policies, current stock data, and other authorized platform records. It may guide the buyer through product selection and capture purchase intent.
- The agent must not invent availability, prices, delivery promises, payment status, product attributes, or seller commitments. If required information is missing, stale, ambiguous, or contradictory, it must say so and request clarification or route the question to the seller through an internal workflow rather than guessing.
- A separate seller-facing AI assistant is available inside the seller panel to help the seller manage store/product information and prepare or handle routine text responses and marketing content. It must respect seller permissions and must not silently change prices, stock, policies, or publish commitments without the seller's authorization.
- AI conversations, buyer intent, and product references may be linked to the purchase-reporting workflow. A conversation or an AI-captured intention is not proof of a completed sale, payment, or delivery.
- V1 remains text-first. Voice/video calls, file attachments, payment processing, carrier booking, and platform-mediated fulfilment are out of scope.
- Conversation data must be private, access-controlled, rate-limited, safely rendered, and retained under a clear privacy policy. Provide a way to report incorrect or abusive AI responses and preserve the relevant audit context.
- The seller remains responsible for the accuracy of product details, prices, stock, delivery terms, and transaction fulfilment. RINOVYX provides the AI communication layer and marketplace tools; it does not become a party to the buyer-seller transaction.
- If seller phone contact is enabled, it is shown only according to the seller's explicit, revocable display preference and verified contact settings. Showing a phone number does not turn the AI conversation into direct messaging.
## 9. Buyer purchase confirmation and inventory reconciliation

- After the buyer and seller have actually completed the transaction under their direct agreement (the buyer has received/collected the product and paid as agreed), the buyer may select **"خریدم انجام شد"** and submit the purchased product, quantity, and amount.
- The seller records the completed sale in the seller panel. The sale-linked inventory reduction is recorded against the same product and sale record. The system must not decrement stock a second time when the buyer later confirms the purchase.
- The buyer confirmation and the seller's sale/inventory record are separate, timestamped events. RINOVYX presents them together in one reconciliation view, matched by product, seller/store, quantity, and the relevant sale reference/time where available.
- A matching example is: buyer reports 2 units purchased; seller's sale-linked inventory record shows 2 units deducted for that product. Show both records and their match status side by side in the seller/admin reporting view.
- Reconciliation statuses should remain simple: **matched**, **waiting for buyer confirmation**, **waiting for seller sale/inventory record**, or **quantity/details mismatch**. A mismatch must be visible for review; do not silently alter either party's record to force a match.
- A manual stock adjustment, stock loss, damaged item, offline sale, or unrelated inventory correction must remain distinguishable from a sale-linked deduction. A generic decrease in stock must never be automatically treated as proof of a RINOVYX-attributed sale.
- If the buyer reports a different quantity or amount from the seller's sale record, retain both submissions and flag the difference. Do not automatically calculate final commission from a buyer-only confirmation or an unexplained inventory delta.
- The buyer confirmation is a purchase-reporting event, not an invoice, receipt, payment, or guarantee issued by RINOVYX. RINOVYX does not verify the external payment or delivery and does not become a party to the transaction.
- Preserve an auditable history of who submitted each event, when it was submitted, the product, quantity, reported amount, and any later correction or review. Corrections must append history rather than overwrite the original event.


## 10. Purchase-report disputes, evidence review and seller enforcement

- A buyer's "خریدم انجام شد" action is an allegation/confirmation submitted by the buyer, not conclusive proof of payment, delivery, or a completed sale. An inventory decrease is also not conclusive proof: it may be a manual adjustment, offline sale, damage, loss, or correction.
- When buyer and seller records conflict, create a review case and preserve both parties' original, timestamped submissions. Do not automatically decide against either party, assess final commission, or punish a seller based only on a buyer click or stock delta.
- Review available, lawfully collected evidence proportionately: buyer and seller statements; the matched product, quantity, amount and timestamps; sale-linked inventory movements and their recorded reasons; relevant RINOVYX in-platform messages; and voluntarily submitted, appropriately redacted payment or delivery evidence. Do not claim access to external bank, courier, phone, or social-media records that RINOVYX does not actually have.
- Give both parties a reasonable opportunity to respond and submit relevant evidence. Clearly distinguish verified facts, conflicting statements, missing evidence, and reviewer conclusions. Keep an auditable record of the evidence considered, decision, reviewer/system actor, timestamp, and appeal/correction.
- Possible review outcomes: buyer report confirmed; seller report confirmed; accidental/unsupported buyer report; seller record/inventory mismatch; or inconclusive due to insufficient evidence. An inconclusive case must not be represented as proven seller misconduct.
- If reliable evidence establishes deliberate seller misconduct or deliberate concealment of a commissionable sale, apply proportionate, published enforcement: documented warning for a first/minor violation; temporary restriction or storefront suspension for serious or repeated violations; and account termination only for substantiated serious/repeated misconduct, with notice and an appeal path where appropriate.
- If the buyer's report is shown to be mistaken or unsupported, mark it as such, do not count it as a confirmed sale or commission basis, and do not penalize the seller. Preserve the audit history without treating an honest mistake as intentional abuse.
- Enforcement must target platform access and seller privileges. RINOVYX must not threaten, intimidate, publicly shame, or claim powers it does not have. Use clear contractual notices explaining the observed conduct, evidence summary, applicable rule, consequence, and appeal route.
- V1 review must be operationally lightweight. Automated checks may flag mismatches and assemble evidence, but consequential findings and permanent account deletion must not be made solely by an unreviewed automated inference.

## 11. Product principles

- Keep seller onboarding and buyer discovery simple.
- Make commission rules and seller balances transparent.
- Close practical reporting gaps without blocking legitimate growth.
- Do not treat inventory reduction or traffic analytics as proof of a sale by themselves.
- Preserve seller data and audit history through suspension.
- Prioritize marketplace adoption and trust over premature monetization complexity.

## 12. Future monetization

Later versions may add optional paid seller plans, premium AI/marketing capabilities, promoted placements, advanced analytics, and other value-added services. These must provide clear incremental value and must not be prerequisites for a small seller to join V1.

## 13. V1 AI architecture and strict scope

- Use one AI provider integration, one API credential, and one initially selected text model for all V1 AI experiences. Do not build or purchase three independent AI services or introduce a multi-agent orchestration framework in V1.
- Route requests through one server-side AI gateway with three explicit modes/personas: buyer support, seller-panel assistance, and Rina product-marketing copy. Each mode receives only the context and tools required for its task.
- Buyer support may read published product/store information and current inventory through controlled server-side functions. It may explain products, answer questions, and guide purchase-intent capture. It must not claim that payment or delivery occurred based only on chat.
- Seller assistance may answer operational questions and help prepare product information. Any consequential mutation (including price, stock, publication state, or seller settings) must use authorized application functions and require explicit seller confirmation where appropriate.
- Rina V1 is limited to text generation for product titles, descriptions, and ready-to-share marketing copy based on seller-provided facts. Advanced image editing, autonomous social posting, campaign automation, and broad marketing planning remain out of scope.
- AI does not directly write to the database. The application validates identity, tenant/store ownership, permissions, arguments, business rules, and confirmation before executing any tool/function call. Inventory, purchase records, commission, and reconciliation remain deterministic application logic, not model judgments.
- Keep provider credentials server-side; never expose API keys in browser/mobile code. Add per-user/store usage limits, request/output token limits, timeouts, rate limits, usage logging, and a configurable monthly spending cap. Use a provider/model adapter so the provider can be changed later without rewriting product workflows.
- If the provider is unavailable, the AI response is uncertain, or the requested action is unsupported, fail safely and offer a simple non-AI path or a clear retry message. Do not invent product facts, stock, prices, payment status, or seller commitments.
- V1 acceptance target: one API integration serving all three limited modes, with basic automated tests for role separation, authorization, hallucination-sensitive product facts, usage limits, and safe failure. Do not expand into autonomous agents or advanced workflows before V1 is stable.

