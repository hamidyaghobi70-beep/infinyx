# RINOVYX V1 — Ten-Store Pilot Product and Growth Model

**Decision status:** Founder-directed product model for the first 10-store pilot.
**Implementation status:** Product contract on an isolated integration branch. This document does not authorize merge, production deployment, paid provider use, social publishing credentials, payment operations, or public activation.

## 1. Product promise

RINOVYX gives small and home-based businesses:
1. A private seller panel to manage the business profile, products, prices, stock and orders.
2. An independent, seller-branded storefront with a shareable RINOVYX subdomain.
3. One centrally operated Smart Marketing Agent (عامل بازاریابی هوشمند), managed by RINOVYX and available to every participating seller through the seller panel.

The agent is operated by RINOVYX on behalf of stores. It is one shared service with strict per-store data isolation, not multiple agents and not an agent owned or administered independently by each seller.

## 2. V1 commercial model

- No monthly subscription during the 10-store pilot.
- Seller panel, storefront and basic Smart Marketing Agent service are included without a fixed monthly fee.
- RINOVYX earns a category-specific commission on eligible completed sales recorded through the RINOVYX storefront/order flow.
- The applicable category rate is the same regardless of whether the buyer came from the seller's Instagram, existing audience, direct traffic, referral or the RINOVYX marketing agent.
- A sale completed wholly outside RINOVYX, with no order recorded in the system, is outside this commission calculation.
- The commission category, rate, calculation basis and seller acceptance must be shown before store activation. No retroactive rate changes.
- The 8% figure is a portfolio-level weighted-average revenue target across the actual category mix; it is not a flat rate and must never replace the category rate on an individual order.

This is a commission-on-recorded-orders model. RINOVYX does not claim to detect or charge for every sale a seller makes outside the platform.

## 3. Category commission schedule and calculation

The active immutable pilot schedule is policy `pilot-2026-12-v2`. By Founder direction, 0.8 percentage points were added to every category rate in v1. The v1 policy remains preserved for historical acceptances and order snapshots; new seller acceptances use v2.

| Product category | v1 historical | v2 active |
|---|---:|---:|
| Jewelry and accessories | 10.0% | 10.8% |
| Apparel | New split | 10.8% |
| Bags and shoes | New split | 10.8% |
| Decor, handicrafts and art | 10.0% | 10.8% |
| Cosmetics and personal care | 8.0% | 8.8% |
| Home, kitchen and ordinary household goods | 8.0% | 8.8% |
| Furniture and large household appliances | 6.0% | 6.8% |
| Toys and children's products | 8.0% | 8.8% |
| Books, stationery and cultural products | 6.0% | 6.8% |
| Food and homemade food | 4.0% | 4.8% |
| Tools, equipment and parts | 7.0% | 7.8% |
| Mobile phones, computers and electronics | 5.0% | 5.8% |

The legacy combined category `apparel_bags_shoes` remains supported at 10.8% in v2 so existing product classifications can be read without rewriting historical data. New products use separate apparel and bags/shoes categories.

The earlier 8% weighted-average figure is a portfolio planning assumption, not a category rate or a guaranteed result. Since v2 raises every category by 0.8 percentage points, recalibrate that planning assumption against the actual pilot category mix; it must not override the active category schedule.

- Use one primary product category for each product. If a product fits multiple categories, the seller-selected primary category and applicable rate must be visible before publication and order placement.
- Commission is calculated from the evidenced net merchandise amount actually paid after item-level discounts, multiplied by the snapshotted category rate. For quantity-based orders, the eligible item amount reflects unit price × quantity, less evidenced item discounts.
- Exclude separately stated shipping charges and taxes from the commission base.
- Unknown financial values remain pending; never treat missing values as zero.
- Cancelled, unpaid, unfulfilled, undelivered, fully refunded or actively disputed orders do not create final commission.
- Partial refunds reduce the eligible merchandise base proportionally, using auditable adjustments.
- The applied category, rate, rate-policy version and calculation basis must be snapshotted with the order and must not silently change later.
- The 8% weighted-average target is measured as total commission revenue divided by total eligible merchandise value across the portfolio. It is a planning metric, not a per-category rate, a guaranteed outcome or a reason to silently change a seller's rate.
- Commission is gross platform revenue, not net profit. Agent, hosting, support and operating costs must be measured separately.

## 4. Simple order lifecycle

Every storefront checkout creates a unique auditable order ID and snapshots seller, customer, product, quantity, price, discount, currency, applicable commission rate and status.

Minimum flow:
1. **Placed:** buyer submits an order through the seller's RINOVYX storefront.
2. **Seller confirmation:** seller checks stock and accepts or rejects the order.
3. **Awaiting payment:** buyer pays the seller directly. RINOVYX does not collect or hold purchase money.
4. **Payment reported:** seller may report receipt; this is a seller assertion, not independent bank verification.
5. **Fulfillment / shipped:** seller prepares and sends the product.
6. **Buyer receipt confirmation:** buyer confirms receipt; missing evidence remains pending.
7. **Completed:** only evidenced completed orders with no open cancellation, refund or dispute flag become commission-eligible.
8. **Cancelled / returned / refunded / disputed:** excluded from final commission until resolved; partial refunds use linked adjustments.

Do not equate order placement, seller payment assertion or seller shipment status with a completed sale.

## 5. Responsibility boundary

The seller remains responsible for product accuracy, stock, pricing, buyer communication, accepting orders, direct payment collection, packaging, shipping, returns, refunds, complaints, warranties and after-sales resolution.

RINOVYX provides the software, storefront, order records, status notifications and marketing service. It does not buy, store, source, package or ship products; hold buyer funds; or act as the seller's delivery provider. RINOVYX remains responsible for its own platform, privacy, security and applicable legal duties.

## 6. The single Smart Marketing Agent

The one RINOVYX-operated agent is a core V1 service. It:
- reads only the current store's approved business and product information;
- prepares simple product descriptions, captions and promotional text;
- helps direct interested buyers to the seller's storefront/product page;
- reports basic measurable marketing activity where reliable data is available;
- uses local deterministic rules, templates and caching first to keep cost low.

V1 deliberately excludes professional image editing/graphic design, complex marketing plans, multiple specialist agents, autonomous sales/support/finance tasks, and advanced analytics.

Publishing requires a verified channel connection and explicit seller authorization. Without those, the agent prepares drafts only. Paid advertising requires explicit seller approval and a defined budget. The agent cannot change prices or stock, accept orders, collect payments, promise refunds or make legal/financial decisions.

External paid AI remains disabled until durable usage accounting, tenant budgets, a global cost cap, a kill switch, privacy review, verified credentials and separate explicit authorization are in place.

## 7. Storefront and access

- The seller's brand is primary on its public storefront.
- Default public URL uses a seller-branded subdomain under RINOVYX.
- The private management panel remains separate from the public storefront.
- A discreet “Powered by RINOVYX” attribution may appear on the free storefront.
- The agent service is shared centrally but each request and data access is tenant-scoped.

## 8. Ten-store pilot and measurement

Start with 10 small/home-based businesses. Initial recruitment focus: home and kitchen, beauty, bags and shoes, and apparel.

Measure:
- completed and actively used storefronts;
- products published and seller-shared links;
- agent drafts used and authorized publications;
- storefront visits and completed orders;
- evidenced commission revenue and collection rate;
- per-store agent/hosting/support cost;
- seller retention and repeat use.

The pilot succeeds only if stores actually use their storefronts, the marketing agent contributes measurable value, and commission revenue can sustainably cover operating costs. Do not scale based on registrations or generated content alone.

## 9. Explicit V1 exclusions

- Centralized marketplace or RINOVYX acting as merchant of record.
- Buyer-fund custody, payout/settlement operations, inventory, sourcing, warehousing, packaging or shipping by RINOVYX.
- RINOVYX-run returns, refunds or adjudication of seller-buyer disputes.
- Multiple specialist agents or professional creative/marketing suites.
- Paid advertising without explicit seller approval.
- Unrestricted autonomous AI or unapproved external model calls.
- Human sales, marketing or order-processing staff as a required operating layer.

## 10. Release gates

Before public pilot activation, verify the storefront-to-order journey, immutable order snapshots, tenant isolation, category-specific commission calculation and reversals, honest payment status, buyer receipt evidence, seller terms, privacy disclosures, audit trail, monitoring, backup/recovery and escalation for fraud/platform misuse.

No merge, production database change, migration execution, Render configuration, provider activation, paid spend, payment operation, deployment or public activation is authorized by this document. Each remains separately approval-gated.
