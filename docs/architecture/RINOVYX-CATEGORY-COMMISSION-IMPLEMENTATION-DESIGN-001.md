# RINOVYX Category-Based Commission Runtime — Implementation Design 001

> **SUPERSEDED — historical reference only (2026-12-23).** This document describes the retired seller-paid commission / receivable / statement / settlement / suspension / dispute / adjustment model. It is not an active V1 product or implementation contract. The controlling model is the buyer-paid 7% platform deposit, recognized as RINOVYX revenue only after actual receipt is verified and `deposit_verified` is committed; the seller independently receives the remaining 93% directly from the buyer. Current finance operations are buyer-deposit verification and separately authorized platform-share refunds/revenue reversals. Do not revive the seller-remittance model from this historical document. See `docs/RINOVYX-V1-ENGINEERING-HANDOFF.md` and `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`.


> **SUPERSEDED FOR V1 (2026-12-20).** Category-specific commission rates are no longer approved. The current rule is a flat 7% for every seller and every category, collected as a 7% buyer deposit and settled only after successful delivery under the seller-notice plus 2-hour buyer confirmation/objection rule; a timely objection holds settlement.


Status: engineering design for PR #201; not a production approval.
Scope: category-specific commission calculation for the ten-store pilot. This design does not authorize migration execution, merge, release, deployment, or live financial operations.

## 1. Verified current state

- Products have no category field. The product API accepts name, description, SKU and price only.
- Order items snapshot product name, SKU, quantity, price and currency, but not product category.
- Commission assessment is currently one row per order and reads one tenant-wide rate from `rinovyx_store_commission_rate_rules`.
- The assessment header has a required single `rate_bps`; this cannot truthfully represent a mixed-category cart.
- OFG-02 stores immutable per-item net merchandise allocations in `rinovyx_order_financial_item_allocations`.
- Migration 049 requires commission assessments to reconcile their eligible net basis to those item allocations and to carry financial snapshot provenance.
- The existing order API is a tenant-authenticated merchant-panel route. It does not prove that an order originated from a public RINOVYX storefront. Campaign attribution is not proof of storefront origin.
- Existing product/order records have no reliable category evidence. They must remain unclassified; no default category or rate may be backfilled.

## 2. Approved pilot rate schedule

Rates are stored as integer basis points and are versioned. The current pilot schedule is:

| Category code | Category | Rate |
| --- | --- | ---: |
| `jewelry_accessories` | Jewelry and accessories | 10.00% |
| `apparel_bags_shoes` | Apparel, bags and shoes | 10.00% |
| `decor_handicrafts_art` | Decor, handicrafts and art | 10.00% |
| `cosmetics_personal_care` | Cosmetics and personal care | 8.00% |
| `home_kitchen` | Home and kitchen | 8.00% |
| `furniture_large_appliances` | Furniture and large appliances | 6.00% |
| `toys_children` | Toys and children | 8.00% |
| `books_stationery_cultural` | Books, stationery and cultural goods | 6.00% |
| `food_home_made` | Food and homemade food | 4.00% |
| `tools_equipment_parts` | Tools, equipment and parts | 7.00% |
| `mobile_computer_electronics` | Mobile, computer and electronics | 5.00% |

The 8% figure is a portfolio weighted-average target, not a universal category rate. It must never be substituted for a missing category rate.

## 3. Data model for the forward migration

Additive migration 050 should introduce:

1. `products.category_code` nullable for legacy compatibility, constrained to the approved category taxonomy when non-null.
2. A versioned platform policy header, e.g. `rinovyx_commission_policy_versions`, and immutable category-rate rows, e.g. `rinovyx_commission_category_rates`. Seed the current approved schedule under one explicit version identifier; never edit a published version in place.
3. A tenant-scoped immutable seller acceptance record, e.g. `rinovyx_store_commission_policy_acceptances`, recording tenant, policy version, accepting user, accepted timestamp and a digest of the presented terms. A store is not eligible for commission under a policy version until that exact version has been accepted.
4. `order_items` snapshots for `category_code`, `commission_rate_bps` and `commission_policy_version`. They are captured transactionally when a draft order item is created from a categorized product and the tenant has accepted the matching active policy. Legacy rows remain NULL. Once an order is confirmed, normal order-item immutability protects these values.
5. A child commission evidence table, e.g. `rinovyx_commission_assessment_items`, keyed to the assessment and order item. It stores category, rate, policy version, item net merchandise basis and the allocated commission amount. The parent assessment remains one row per order, with totals equal to the sum of its children.
6. A parent assessment with mixed rates must not claim one fabricated rate. Make the legacy header `rate_bps` nullable for new mixed-category assessments; retain its value only when every assessed item uses the same rate. Existing historical rows remain unchanged.

All tenant-owned tables require ENABLE/FORCE RLS, tenant policies, least-privilege grants, immutable evidence guards and tenant/order/item foreign keys. Policy tables are platform-owned read-only data for tenant runtime roles.

## 4. Calculation and rounding

- Commission basis is the immutable OFG-02 `net_merchandise_minor_units` per item, after item-level discount allocation.
- Shipping, tax and other charges are excluded.
- For each item, calculate the exact numerator `net_minor_units * rate_bps`. Sum the numerators across all eligible items and round once, half-up, over 10,000 to preserve the existing one-rounding-per-order behavior.
- Allocate the rounded order commission to item evidence rows using a deterministic largest-remainder allocation, with `order_item_id` as the stable tie-breaker. The child allocations must sum exactly to the parent commission.
- The parent `eligible_net_minor_units` must equal the sum of item net bases; parent commission must equal the sum of child allocations.
- Missing category, missing policy rate, absent seller acceptance, absent storefront-origin evidence, incomplete financial snapshot, missing matching seller payment receipt, or non-fulfilled order means fail closed: no assessment.
- Unknown values are never interpreted as zero. Legacy subtotal-only snapshots do not establish item category or policy acceptance and must not receive a category-based assessment.

## 5. Storefront origin is a separate required proof

Add an explicit immutable order-origin field with a constrained vocabulary. The public RINOVYX storefront order-creation path must write `storefront` from server-side route context, never from a caller-supplied request field. Merchant-panel-created orders must be marked as a non-commissionable source (e.g. `merchant_panel`). The assessment route must require `storefront` origin. Do not infer origin from campaign IDs, customer IDs, UTM values or marketing-agent activity.

The current order router is merchant-authenticated and cannot be relabeled as a storefront path. A public storefront order flow, customer validation/rate limits and its authorization boundary must be implemented and tested before commission can be enabled for live storefront sales.

## 6. Safe rollout sequence

1. Add category selection and validation to product create/update APIs and UI; keep existing products NULL until sellers explicitly classify them.
2. Add the immutable policy/rate tables and seller acceptance workflow. Show the complete category schedule before acceptance.
3. Snapshot category, policy version and rate on newly created order items; do not rewrite historical items.
4. Add server-owned storefront origin and a distinct public storefront order flow. Keep merchant-panel orders non-commissionable.
5. Add line-level commission evidence and update the assessment transaction to calculate from OFG-02 item allocations.
6. Add PostgreSQL integration tests for RLS, immutability, tenant isolation, accepted/unaccepted policy, missing category, mixed-category carts, discount allocations, rounding, storefront-vs-panel origin, legacy rows and idempotency.
7. Only after code and CI review, request separate Founder approval for merge and any migration/deployment activity.

## 7. Explicit non-goals

This work does not enable customer payment custody, bank verification, seller payout, automated dispute resolution, human finance operations, retroactive rate changes, subscriptions during the ten-store pilot, or automatic public marketing publication.
