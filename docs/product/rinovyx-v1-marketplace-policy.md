> **JANUARY 2027 SUPERSESSION NOTICE — FINANCE AND ASSISTANT SCOPE.** The December 2026 deposit-era supersession note below is itself superseded for financial policy. The operative target is seller-paid flat 7% commission on final discounted merchandise value, excluding tax/shipping, assessed once at seller acceptance; buyer pays seller directly; RINOVYX-funded buyer credit is separate and seller redemption creates a distinct receivable. RINA marketing assistant is the only active V1 assistant. No RINOVYX-managed two-hour delivery deadline applies. Non-financial marketplace/privacy/acquisition ideas may remain historical reference only after review. Do not implement finance or assistant behavior from this document. See draft [PR #429](https://github.com/hamidyaghobi70-beep/infinyx/pull/429) and [PR #430](https://github.com/hamidyaghobi70-beep/infinyx/pull/429).

> **PARTIALLY SUPERSEDED FOR CURRENT V1 (2026-12-20).** The commission, buyer-payment, checkout, refund and financial-attribution statements in this older policy are superseded by the founder-approved refundable 7% buyer-deposit model and 2-hour delivery objection window. Do not use this document as financial or checkout authority. Its non-financial acquisition, seller-promotion, privacy and marketplace UX ideas may be retained only where they do not conflict with the current canonical decision register and are separately verified before implementation. Current authority: `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` and `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md`.

# RINOVYX V1 Marketplace and Commission Policy

Status: product direction for V1; implementation and legal review required before production.

## 1. V1 objective

RINOVYX V1 is a free-to-join, commission-based marketplace for small and home-based businesses. The primary objective is adoption, trust, repeat usage, and brand recognition. Short-term revenue maximization must not undermine marketplace growth.

Seller storefront creation and the core seller panel are free in V1. Optional paid plans, premium tools, promoted placements, advanced analytics, and expanded AI services are future-version opportunities, not launch prerequisites.

## Seller storefront link distribution requirement

Each seller should create and use a trackable store growth link with the `seller_social` channel for their Instagram bio and other relevant social profiles or business channels, and promote that same tracked link in stories, posts, reels, or equivalent formats. The plain storefront URL remains available for direct navigation, but it does not by itself establish trusted seller-owned referral provenance. Seller onboarding and the private panel must distinguish the two links and explain which one to share.

RINOVYX provides the storefront, product display, shareable URL, marketplace discovery, and Rina's ready-to-share marketing text. Sellers are expected to use these tools to direct their existing audience to their own RINOVYX storefront. The platform must not promise guaranteed traffic or sales, and it must not publish social content automatically in V1.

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

The commission payment deadline is 24 hours from the authoritative database-recorded seller receipt/report event defined in the versioned seller terms. The exact event, timezone, amount basis, payment confirmation evidence, and outage handling must be explicit and immutable for each assessed sale.

For V0.1/V1 pilot, **automatic storefront suspension is not enabled**. An overdue balance is recorded and surfaced with the underlying sale, rate/version, amount, deadline and payment status. Any manual restriction requires an authorized owner/admin decision, a recorded notice and reason, and a review path. The seller's private panel and access to balances, evidence and disputes remain available. Product, inventory, sales and financial records are never deleted or silently rewritten. A good-faith dispute must be reviewable without erasing the audit trail.

## 6. Seller responsibility and transaction boundary

In V1, buyer and seller complete payment, delivery, fulfillment, and any refund directly with each other. The seller remains responsible for product accuracy, price, stock accuracy, fulfillment, and transaction obligations.

RINOVYX provides marketplace discovery, storefront and product presentation, marketing tools, source analytics, seller reporting, and platform-rule enforcement. It does not act as payment processor, wallet, escrow, delivery operator, or settlement intermediary in this V1 model.



## V1 delivery, collection and payment arrangements

Buyer and seller agree directly on the delivery method, delivery cost, collection option, product payment method and payment timing. Lawful arrangements may include postal/courier delivery, in-person collection, online payment, bank transfer, cash or payment at handover; no single method is mandatory in the product policy. The seller must disclose final price, availability, delivery/collection terms and cancellation/return conditions before the buyer commits. RINOVYX does not receive, process, hold or refund buyer purchase funds and does not book carriers or coordinate handover.

The current public order-intent form is a specific delivery-request flow: it requires a delivery address, discloses buyer-paid delivery, and currently asks the buyer to pay the seller at handover. This is one supported arrangement, not a universal V1 rule. If a seller offers in-person collection or another lawful payment arrangement, it must be agreed directly between the parties outside this form; the platform must not imply that the form supports those alternatives. An order intent or chat is not proof of a completed sale.

Direct seller order requests are available only when the buyer enters through that store's active, single-use `seller_social` tracked link. The public storefront remains browseable from marketplace discovery or its plain URL, but the direct order form stays hidden and the API rejects submission without valid proof. The proof is short-lived, tenant-bound, single-use and consumed atomically with order creation. Invalid, expired, disabled, replayed or non-`seller_social` proofs fail closed. Buyers who arrive from marketplace discovery or an unknown source must ask the seller for the store's tracked social link; RINOVYX does not disclose their contact details to the seller through this flow.

## V1 sale reporting and buyer corroboration

The seller's completed-sale report and the buyer's optional purchase confirmation are separate, timestamped events. A report should identify the seller/store, product, quantity, gross amount, sale time and relevant order/reference where available. A buyer confirmation must not decrement stock again. A mismatch is preserved and flagged; neither event is silently overwritten to force a match.

Inventory movements remain operational evidence, not proof of sale. Manual adjustment, damage, loss, offline sale, correction, cancellation and return must remain distinguishable from sale-linked stock reduction. Clicks, views, referrals, order intents and AI purchase intent never establish a completed sale or commission by themselves. Commission assessment must fail closed when the required sale facts, approved rate/version or financial basis are missing or disputed.

## V1 purchase-report dispute and review boundary

When buyer and seller records conflict, preserve both original submissions and create a review record. Distinguish verified facts, statements, missing evidence and reviewer conclusions. Give the relevant parties a reasonable response path. An inconclusive case is not proof of seller misconduct. Automated checks may flag discrepancies and assemble evidence, but consequential findings or permanent account actions must not rely solely on an unreviewed model inference. The process must remain operationally lightweight and must not imply that RINOVYX can inspect external bank, courier, phone or social-media records.

## V1 AI and buyer-support boundary

The buyer assistant may use only the public marketplace catalogue and authorized public product/store facts. The seller assistant is read-only for V1 and may access only the authenticated seller's own store/catalogue context. Rina creates product titles, descriptions and share-ready text from seller-provided facts; it does not publish automatically. All three experiences share one server-side provider integration and explicit persona/tool allowlists. The model does not directly write to the database or decide prices, stock, sales, payment, refunds or commission. Provider credentials remain server-side; usage limits, timeouts, rate limits, usage accounting and a kill switch are required. External inference remains disabled until a provider and spend are separately approved.

## 7. Product principles

- Keep seller onboarding and buyer discovery simple.
- Make commission rules and seller balances transparent.
- Close practical reporting gaps without blocking legitimate growth.
- Do not treat inventory reduction or traffic analytics as proof of a sale by themselves.
- Preserve seller data and audit history through suspension.
- Prioritize marketplace adoption and trust over premature monetization complexity.


## Approved marketplace brand descriptor

Use the approved descriptive line «بازارچه آنلاین برای کسب‌وکارهای کوچک و خانگی» in the public marketplace metadata and brand description. This is the marketplace descriptor, not a replacement for the primary brand slogan «آینده همینجاست» or the supporting brand line `INNOVATE • AUTOMATE • GROW`. Keep these three elements in their distinct roles and do not invent alternate logo/tagline variants for V1.

## 8. Future monetization

Later versions may add optional paid seller plans, premium AI/marketing capabilities, promoted placements, advanced analytics, and other value-added services. These must provide clear incremental value and must not be prerequisites for a small seller to join V1.
