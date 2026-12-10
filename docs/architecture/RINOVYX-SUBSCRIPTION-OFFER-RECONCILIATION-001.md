# RINOVYX V0.1 — Subscription Offer and Price Reconciliation

**Revision:** R0.1.0  
**Date:** 2026-12-10  
**Status:** Founder-approved design baseline; NOT PUBLISHED / NOT PURCHASABLE

## Source of truth

The current V0.1 offer schedule is the Founder-approved catalog version `2026-12-10.2` in `src/subscriptions/rinovyx-offer-catalog.ts`.

Any earlier financial-architecture draft that lists different plan names, prices or capacity bands is superseded for V0.1 offer presentation by this catalog. The old draft values must not be used to issue invoices or activate entitlements.

## Approved product capacity and monthly price schedule

| Offer | Active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | 0 toman |
| Base | 4–30 | 448,500 toman |
| Professional | 31–100 | 1,048,500 toman |
| Commercial | 101–300 | 2,235,000 toman |
| Enterprise | 301–1,000 | Individual quote |
| Special | 1,001+ | Individual quote |

No free trial is offered.

## Seller identity decision

Founder-provided intended invoice issuer for the initial Iran operation: **حمیدرضا یعقوبی (Hamidreza Yaghobi), Iran**. This records the selected natural-person name and country only. It does not assert that the individual is registered or tax-authorized to issue the intended invoice, nor does it establish a tax identifier, economic code, registered address, invoice type, VAT status, or payment-provider merchant approval. Those items remain unverified and must be confirmed with the relevant Iranian tax authority/accountant and ZarinPal before invoice issuance or live checkout.

## Activation gate

All offers are intentionally marked `draft`, `purchasable: false`, and `trialDays: 0`. A catalog entry is not a published price version and does not grant a paid entitlement.

Before a payable invoice or checkout can be enabled, the Founder must confirm the legal seller identity and jurisdiction, invoice form/required fields, tax treatment, and any mandatory customer disclosures. Unknown tax or other financial components must not be silently set to zero or estimated. The selected merchant account must also be approved by the payment provider for the seller identity and domain.

## Runtime rule

Until the legal and accounting gate is closed and a versioned offer/entitlement set is explicitly published, no route may create a payable invoice, initiate checkout, or activate a paid plan. The free product limit remains the only active capacity rule.

This document reconciles design references only. It does not authorize publication, billing activation, payment collection, migration execution, deployment, merge or release.
