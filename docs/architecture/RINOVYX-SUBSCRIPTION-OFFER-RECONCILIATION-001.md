# RINOVYX V0.1 — Subscription Offer and Price Reconciliation

**Revision:** R0.1.1  
**Date:** 2026-12-10  
**Status:** Founder-approved design baseline; NOT PUBLISHED / NOT PURCHASABLE

## Source of truth

The current V0.1 offer schedule is the Founder-approved catalog version `2026-12-10.3` in `src/subscriptions/rinovyx-offer-catalog.ts`.

Any earlier financial-architecture draft that lists different plan names, prices or capacity bands is superseded for V0.1 offer presentation by this catalog. The old draft values must not be used to issue invoices or activate entitlements.

## Approved product capacity and monthly price schedule

| Offer | Active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | 0 toman |
| Base | 4–30 | 448,500 toman |
| Professional | 31–150 | 1,048,500 toman |
| Commercial | 151–500 | 2,235,000 toman |
| Enterprise | 501–2,000 | Individual quote |

No free trial is offered.

## Seller and brand ownership decision

The Founder confirms that **حمیدرضا یعقوبی (Hamidreza Yaghobi), in Iran, is the founder and owner of the RINOVYX business/brand**. For the RINOVYX platform's commercial relationship, Hamidreza Yaghobi is the seller/operator behind the RINOVYX brand; RINOVYX is the seller-facing business/brand identity, not a separate unrelated seller.

For legal invoice and payment-provider records, the intended initial seller is the natural person **حمیدرضا یعقوبی**, operating under the RINOVYX brand in Iran. This decision records the ownership and operating relationship supplied by the Founder. It does not by itself establish a registered company, business licence, tax registration, tax/economic identifier, registered business address, invoice type, VAT status, or ZarinPal merchant approval. Those formal details must match the records accepted by the Iranian tax authority and payment provider before invoice issuance or live checkout.

## Activation gate

All offers are intentionally marked `draft`, `purchasable: false`, and `trialDays: 0`. A catalog entry is not a published price version and does not grant a paid entitlement.

Before a payable invoice or checkout can be enabled, the Founder must confirm the legal seller identity and jurisdiction, invoice form/required fields, tax treatment, and any mandatory customer disclosures. Unknown tax or other financial components must not be silently set to zero or estimated. The selected merchant account must also be approved by the payment provider for the seller identity and domain.

## Runtime rule

Until the legal and accounting gate is closed and a versioned offer/entitlement set is explicitly published, no route may create a payable invoice, initiate checkout, or activate a paid plan. The free product limit remains the only active capacity rule.

This document reconciles design references only. It does not authorize publication, billing activation, payment collection, migration execution, deployment, merge or release.


## Founder confirmation — 2026-12-10

The Founder explicitly confirmed that the Free offer is capped at **3 simultaneously active products per store**. This supersedes the earlier conflicting note proposing 20 free active products. The approved V0.1 schedule has no separate Special tier. Catalog version `2026-12-10.3` reflects the corrected bands; all offers remain draft and non-purchasable pending the activation gate above.


## Capacity enforcement limitation

The current V0.1 API and migration 042 database trigger both enforce a fixed maximum of 3 active products for every tenant; neither currently reads a paid-plan entitlement. This is intentionally restrictive while every paid offer remains draft and non-purchasable. Before any paid offer is published or activated, both enforcement layers must use one authoritative entitlement source and the database must enforce the limit transactionally. The catalog's higher capacity bands are commercial definitions only and are not currently delivered runtime entitlements.
