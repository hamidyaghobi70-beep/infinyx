# RINOVYX V1 — Ten-Store Pilot Product and Growth Model

**Decision status:** Founder-approved product direction for the first 10-store pilot.
**Implementation status:** Product contract on an isolated integration branch. This document does not authorize merge, production deployment, paid provider use, social publishing credentials, payment operations, or public activation.

## 1. Product promise

RINOVYX provides small and home-based businesses with three connected, free-to-start services:

1. **Seller panel:** manage the seller's brand, products, images, prices, stock, terms, contact details and orders.
2. **Dedicated storefront:** a branded shop link that the seller can share in Instagram bio, messages and other channels. Use a seller-branded RINOVYX subdomain by default; support a seller-owned custom domain as an optional later setup. Keep the private management panel separate from the public storefront URL.
3. **Smart Marketing Agent (عامل بازاریابی هوشمند):** a core V1 benefit that helps market the seller's own products. Start with local deterministic rules, templates and drafts; external paid AI and automatic social publishing stay disabled until separately authorized and safely budgeted.

The seller remains free to bring customers from Instagram, referrals and existing audiences. RINOVYX may also help attract buyers through seller-authorized marketing. The storefront and agent are complementary, not separate paid plans.

## 2. Simple V1 commercial model

- No monthly subscription for the V1 pilot.
- Seller panel, dedicated storefront and bounded Smart Marketing Agent access are free, subject to reasonable product and usage limits.
- RINOVYX earns a category-based commission only on completed sales whose orders were placed and tracked through the RINOVYX storefront/order system.
- The commission rule is the same regardless of who brought the customer: seller-originated, repeat/direct, referral-originated or agent-assisted orders are treated alike once placed through the RINOVYX order flow.
- A sale completed entirely outside RINOVYX, with no order recorded in the system, is outside the commission calculation.
- The commission obligation and category rate must be shown to and accepted by the seller before the store is activated. Do not apply a rate retroactively.

This is a commission-on-recorded-orders model, not a claim that RINOVYX can detect or charge for every sale a seller makes elsewhere.

## 3. Proposed pilot commission schedule

These are the selected working rates for the ten-store pilot and must be displayed clearly to each seller before activation:

| Product category | Commission |
|---|---:|
| Jewelry and accessories | 10% |
| Apparel, bags and shoes | 10% |
| Decor, handicrafts and art | 10% |
| Cosmetics and personal care | 8% |
| Home, kitchen and ordinary household goods | 8% |
| Furniture and large household appliances | 6% |
| Toys and children's products | 8% |
| Books, stationery and cultural products | 6% |
| Food and homemade food | 5% |
| Tools, equipment and parts | 7% |
| Mobile phones, computers and electronics | 5% |

Use one primary product category for each product. Do not create a separate “small/cheap item” category because price size cuts across product categories and would create ambiguous classification. If a product genuinely fits multiple categories, use the seller-selected primary category and make the applied rate visible before the product can be published.

### Commission calculation

- Calculate commission on the actual item amount paid after item-level discounts.
- Exclude separately stated shipping charges and taxes from the commission base.
- Do not treat unknown fees or missing financial values as zero; keep the commission pending until the required amount is known.
- For partial fulfillment or partial refunds, calculate only on the retained, completed item amount.
- Cancelled, unpaid, unfulfilled, fully refunded or disputed orders do not create a final commission.
- Show the seller an order-level commission preview and a clear breakdown before the amount becomes due.
- These pilot rates are not a guarantee of profitability. Review actual category margins, support burden, agent operating cost and seller retention before changing rates or expanding.

## 4. Simple order lifecycle

Every storefront checkout creates a unique, non-editable order ID and an auditable order record. Store the seller, customer, product and product-category snapshot, quantity, item price, discount, shipping/tax values when known, timestamps, order status and commission-rate snapshot. A later category-rate change must not silently rewrite an existing order's rate.

Use this minimum order flow:

1. **Placed:** buyer selects products and submits the order through the seller's RINOVYX storefront.
2. **Seller confirmation:** seller checks stock and accepts or rejects the order. No automatic promise of availability.
3. **Awaiting payment:** buyer pays the seller directly using the seller's disclosed payment method. RINOVYX does not collect or hold the purchase money.
4. **Payment reported:** seller records that payment was received. This is a seller assertion, not authoritative bank verification; do not label it independently verified unless a trusted payment source is actually integrated.
5. **Fulfillment / shipped:** seller prepares and sends the product and records delivery/tracking information when available.
6. **Buyer receipt confirmation:** buyer confirms receipt and whether the order was received as agreed. Keep the order pending if confirmation or required evidence is missing.
7. **Completed:** only an order with recorded fulfillment and buyer confirmation, and no open cancellation/refund/dispute flag, can become commission-eligible.
8. **Cancelled / returned / refunded / disputed:** keep the order out of final commission until its outcome is resolved. Recalculate proportionally for a documented partial refund.

Do not equate “order placed”, “seller says paid” or “seller marks shipped” with a completed sale. Do not fabricate payment verification from an uploaded receipt or a seller assertion. If evidence is insufficient, the financial status remains pending/unverified.

## 5. V1 operational boundary — keep logistics and disputes with the seller

The seller remains responsible for:
- product accuracy, availability, pricing and seller terms;
- buyer questions and direct communication;
- accepting/rejecting orders;
- collecting the purchase price directly;
- packaging, shipping, delivery and tracking;
- returns, refunds, warranties, complaints and after-sales resolution.

RINOVYX provides the software, storefront, order records, status notifications and marketing tools. It does not buy, store, source, package or ship products; it does not hold buyer funds; and it does not act as the seller's delivery provider or promise product quality/delivery. The platform must still meet its own applicable duties for software operation, privacy, security, truthful disclosures and handling reports about platform misuse. The seller-facing agreement and buyer-facing disclosures must explain this boundary clearly and be reviewed for applicable law before public launch.

## 6. Smart Marketing Agent — core, free, bounded

The agent is a core V1 benefit for every participating store, not a future add-on.

1. Read only the current seller's approved store and product data.
2. Prepare product descriptions, captions, promotional text, content ideas and campaign drafts.
3. Direct interested buyers to the seller's product/storefront link.
4. Use deterministic local rules, templates and caching first to keep operating cost near zero.
5. Publish only after a verified channel connection and explicit seller authorization; until then, prepare drafts for seller review.
6. Never spend on paid ads without a seller-approved budget and campaign.
7. Never change prices, stock, accept orders, collect payments, promise refunds, or make financial/legal decisions.
8. Apply per-store usage limits and a global cost cap. External model calls remain disabled until durable usage accounting, budgets, kill switch, privacy review, credentials and explicit authorization are in place.
9. Enforce tenant isolation and least-privilege access; one seller's agent must never read another seller's data.

## 7. Brand and links

- Public storefront: seller's brand is primary. Default URL uses a seller-branded subdomain under the RINOVYX domain.
- Where supported later, seller may connect their own domain without changing their store data or management panel.
- Private seller administration remains on a separate RINOVYX panel/login URL and is never the public shopping link.
- Show a discreet “Powered by RINOVYX” attribution on the free storefront so seller identity remains primary while RINOVYX gains organic discovery.

## 8. Ten-store pilot and measurement

Start with 10 small/home-based businesses. Initial acquisition focus remains home and kitchen, beauty, bags and shoes, and apparel; this is not a permanent restriction on the broader market.

- Pilot stores may receive up to 20 active product slots only when explicitly allowlisted.
- Do not assume every store receives 20 slots; the ordinary entitlement remains unchanged until separately approved.
- Measure completed storefronts, products with complete data, seller-shared links, agent drafts used, actual visits, completed orders, commission evidence, seller retention, per-store operating cost and support burden.
- Test whether commission income can sustainably cover hosting, support, agent and payment-evidence costs before scaling beyond the first cohort.

## 9. Explicit exclusions for V1

- Centralized marketplace or RINOVYX acting as merchant of record.
- RINOVYX collection/holding of buyer purchase funds or payout/settlement operations.
- RINOVYX-owned inventory, sourcing, warehousing, packaging or shipping.
- RINOVYX-run returns, refunds or adjudication of seller-buyer disputes.
- Paid advertising without explicit seller approval.
- Unrestricted autonomous AI, unapproved external model calls or autonomous social publishing.
- Human sales, marketing or order-processing staff as a required operating layer.

## 10. Release gates

This product contract is not a release approval. Before public pilot activation, verify the actual storefront-to-order journey, unique order IDs, immutable order snapshots, seller/customer access boundaries, tenant isolation, category-rate mapping, commission calculation and reversals, payment-status honesty, buyer receipt confirmation, seller terms, privacy disclosures, audit trail, operational monitoring, backup/recovery and a practical escalation path for reports of fraud or platform misuse.

No merge, production database change, migration execution, Render configuration, provider activation, paid spend, payment operation, deployment or public activation is authorized by this document. Each remains separately approval-gated.
