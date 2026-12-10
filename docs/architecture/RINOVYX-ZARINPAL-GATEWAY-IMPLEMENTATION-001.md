# RINOVYX — ZarinPal Gateway Integration Foundation

**Revision:** R0.1.0  
**Status:** IMPLEMENTATION FOUNDATION — SANDBOX-ONLY / NOT BILLING-READY

## Founder-approved implementation scope

The Founder requested preparation of the first subscription-payment gateway under an individual merchant account, with a separate company merchant account to be obtained after RINOVYX is incorporated. Legal registration, KYC, tax documentation and merchant-account activation remain Founder-owned tasks.

## Provider and API boundary

The implementation target is ZarinPal REST API v4. The server-only client supports payment-authority creation, sandbox and production endpoint selection, exact whole-Rial amount input, exact whole-Toman to Rial conversion, server-side verification using the original authority and exact original Rial amount, distinct handling for first verification (provider code 100), already verified (101), and rejected verification, HTTPS callback validation, and injected transport for deterministic tests.

Merchant IDs must be supplied only through server-side secret configuration. They must never be committed, exposed to browser code, returned by an API, or included in logs.

## Currency rule

RINOVYX plan prices are displayed in Toman. The ZarinPal request amount is sent in Rials. Convert using integer arithmetic: 1 Toman = 10 Rials. For example, 448500 Toman = 4485000 Rials. Do not use floating-point arithmetic and do not mix gateway Rial amounts with the application's canonical ISO currency minor units.

## What this commit does not do

- It does not create a ZarinPal merchant account or complete KYC.
- It does not add or store a live merchant ID.
- It does not create invoices or payment-attempt persistence.
- It does not mount checkout or callback API routes.
- It does not activate paid plans or modify entitlements.
- It does not add a database migration, worker, webhook, refund or settlement workflow.
- It does not make a live network request or collect money.
- It does not deploy, merge, publish prices or enable customer billing.

## Required next work before sandbox end-to-end testing

1. Finalize Founder-approved plan versions, price snapshots, entitlement versions and effective windows.
2. Implement durable invoice/payment-attempt persistence with unique provider-account/authority identity and idempotent state transitions.
3. Add authenticated checkout creation and callback reconciliation routes behind the existing authenticated API and session/CSRF boundary.
4. On callback, use the stored attempt to recover the exact invoice and Rial amount; never trust an amount, store ID, plan code or success flag supplied by the browser.
5. Verify with ZarinPal from the server. Only a verified response for the exact stored amount may produce trusted payment evidence.
6. Process payment and activate the subscription atomically with the existing subscription payment unit-of-work, after the required schema exists.
7. Add failure, timeout, unknown-outcome and duplicate-callback tests.
8. Configure a ZarinPal sandbox merchant ID in a secret store and run sandbox end-to-end tests. Production credentials and live payment remain separately gated.

## Legal and operational gate

Before any real payment, the Founder must complete provider KYC and confirm merchant account, bank account, domain, tax and business-activity requirements with ZarinPal and qualified Iranian advisers. The initial individual merchant account is not automatically transferable to a company; after incorporation, obtain a separate company merchant account if required by the provider. Historical personal-period receipts remain under the original merchant's legal/accounting records.

## Source references

- ZarinPal: https://www.zarinpal.com/
- Developer documentation: https://www.zarinpal.com/docs/
