# RINOVYX — Founder-approved Offer Catalog

**Document ID:** RINOVYX-OFFER-CATALOG-003  
**Version:** 2026-12-10.1  
**Status:** DRAFT CATALOG — NON-PURCHASABLE — RELEASE HOLD

## Approved capacity and monthly price schedule

All listed fixed prices are whole Toman amounts. The catalog code stores them as decimal-free strings; gateway conversion must use exact integer arithmetic.

| Offer | Active products | Monthly price |
|---|---:|---:|
| Free | 0–3 | Free |
| Base | 4–30 | 448,500 Toman |
| Professional | 31–150 | 1,048,500 Toman |
| Commercial | 151–500 | 2,235,000 Toman |
| Enterprise | 501–2,000 | Individually quoted; no fixed price |

## Product rules

- The free plan is ongoing; there is no trial period and no automatic trial-to-paid conversion.
- The first paid tier begins at 4 active products. The 3-product allowance belongs to Free.
- Capacity bands are contiguous and non-overlapping.
- Enterprise is quote/contract based. The catalog must not infer a fixed price from any earlier “starting from” figure.
- Price values are stored as whole-Toman strings. ZarinPal requests use whole Rials after exact multiplication by 10.
- No discount, tax, fee, or additional charge is inferred by this catalog.

## Publication and financial controls

The code exposes these offers only as draft reference data. Every entry remains non-purchasable. This document does not issue invoices, define statutory tax treatment, certify legal readiness, activate checkout, or authorize payment collection, database migration, merge, deployment, or public release.

Before commercial publication, the Founder must separately approve the effective-dated price version and the required Iran-specific legal/accounting review must confirm the responsible supplier, tax treatment, invoice type and merchant structure. Subscription invoices remain separate from commission invoices and store-to-customer sale invoices.

## Implementation reference

- Source: `src/subscriptions/rinovyx-offer-catalog.ts`
- Tests: `test/subscriptions/rinovyx-offer-catalog.test.ts`
- Related gateway PR: #179
