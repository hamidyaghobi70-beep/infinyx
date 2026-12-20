# RINOVYX V1 — Category Commission Schedule Proposal

- Document ID: RINOVYX-COMMISSION-SCHEDULE
- Revision: R0.1
- Status: FOUNDER REVIEW REQUIRED — NOT APPROVED; DO NOT SEED INTO PRODUCTION
- Scope: first ten pilot stores
- Calculation: category-based commission on the approved commission basis, not seller profit

## Recommended pilot rates

| Category ID | Seller-facing category | Proposed rate | Basis points |
|---|---|---:|---:|
| `jewelry_accessories` | Jewelry and accessories | 15.0% | 1500 |
| `apparel_bags_shoes` | Apparel, bags and shoes | 13.0% | 1300 |
| `decor_handicrafts_art` | Decor, handicrafts and art | 13.0% | 1300 |
| `cosmetics_personal_care` | Cosmetics and personal care | 12.0% | 1200 |
| `home_kitchen` | Home and kitchen | 11.0% | 1100 |
| `toys_children` | Toys and children's products | 10.0% | 1000 |
| `books_stationery` | Books and stationery | 8.0% | 800 |
| `food_grocery` | Grocery and low-margin food | 4.5% | 450 |
| `homemade_food` | Homemade/prepared food | 6.0% | 600 |
| `tools_equipment_parts` | Tools, equipment and parts | 9.0% | 900 |

## Rationale

The proposed schedule deliberately does not apply a uniform 70% increase to every earlier rate. A mechanical uplift would produce rates that may be too high for small sellers, especially low-margin grocery and food categories. The pilot needs enough contribution to cover payment review, infrastructure and marketing-agent costs without making seller acquisition uneconomic.

- Higher-margin discretionary categories carry higher rates.
- Grocery and low-margin food remain materially lower.
- Homemade/prepared food is separated from grocery because their cost structures differ.
- Books/stationery and tools/equipment remain moderate to reflect price competition and margin variation.

The simple unweighted mean of this proposal is 10.15%; actual realized average depends on the pilot's category mix and order volume. This is not a forecast of realized revenue.

## Calculation rules

1. Commission basis is the agreed sale-price basis, not seller profit.
2. Seller-funded discounts do not reduce the commission basis unless a later signed policy explicitly changes this.
3. For a mixed-category order, aggregate the commission basis by category, calculate each category's commission independently using integer minor units and round-half-up, then sum the category commissions into the buyer deposit.
4. The remaining balance is gross order total minus the total deposit and is paid directly to the seller at delivery.
5. The order snapshots the category, rate, policy version, basis and commission amount. Future rate changes never rewrite existing orders.
6. No generic flat-rate fallback is permitted. An unrecognized category or missing approved rate blocks financial snapshot creation.

## Pilot review

Review after the first 10 pilot stores or 100 completed orders, whichever occurs later. Examine:
- seller acceptance and onboarding drop-off by category;
- buyer conversion and deposit completion;
- seller-reported delivery completion;
- complaint, cancellation and refund rates;
- actual support and infrastructure cost per order;
- realized commission contribution by category.

Do not change rates automatically. Publish a new signed policy version with notice and effective date.

## Approval gate

Founder must approve the exact rates and category mapping. Legal, tax and accounting review must confirm the commission basis, invoice/tax treatment and seller contract. Until then, no rows may be inserted into `rinovyx_commission_policy_rates`, and real-money operation remains disabled.
