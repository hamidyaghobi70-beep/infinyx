# RINOVYX V1 — Buyer Platform Deposit Instructions

**Status:** Implemented in the platform-deposit-instructions work branch; exact-head CI and staging acceptance pending. This document does not authorize real-money activation.

## Purpose and money boundary

The buyer transfers the immutable 7% order deposit manually to RINOVYX. The remaining 93% is paid directly to the seller and never enters RINOVYX custody. V1 has no payment gateway, PSP, bank API/feed, open-banking connection, webhook, automatic bank observation, payout transfer or refund transfer.

The buyer-facing instructions are distinct from seller receiving instructions. Never reuse the seller's 93% payment-instructions endpoint or seller receiving snapshot for the platform's 7% deposit.

## Runtime-only configuration

Configure these values only in the selected runtime's secret manager:

- `RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF`: stable internal accounting alias used by the declaration API; it is not a card number or IBAN and is never returned to the browser.
- `RINOVYX_DEPOSIT_ACCOUNT_HOLDER_NAME`: exact account-holder display name.
- `RINOVYX_DEPOSIT_CARD_NUMBER`: optional valid Iranian 16-digit card number.
- `RINOVYX_DEPOSIT_IBAN`: optional valid Iranian IBAN beginning with `IR`.

At least one of card number or IBAN is required. If both are configured, both are displayed. Invalid or incomplete configuration fails closed. Do not place actual values in source, docs, fixtures, GitHub, database rows, analytics, error messages or logs.

## Buyer API contract

`POST /api/public/storefront/orders/platform-deposit-instructions`

- Accepts only the 64-character order-bound buyer token.
- Validates the token hash against the existing order confirmation record and checks expiry, storefront origin, completion and deposit state through migration 134.
- Derives the amount and currency only from the immutable deposit order snapshot.
- Returns account-holder/card/IBAN details only after credential authorization and only from runtime secrets.
- Uses `Cache-Control: no-store`, `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff` and the shared buyer-instructions rate limit.
- Does not return the internal destination alias, tenant ID, order ID, database key or secret configuration state to an invalid credential.

The browser retains the token only in page memory. It must not write the token to localStorage, sessionStorage, cookies, URLs, analytics or logs.

## Declaration and manual review

The buyer must enter the transfer reference and submit the existing `deposit-payment-declaration` endpoint. The response remains pending/unverified. A reference or optional receipt is a claim, not proof of payment.

Only an authorized platform finance admin, after fresh MFA, may manually inspect the available evidence and recipient-side account records and approve or reject the declaration. The approved manual decision creates the audited ledger event and internal notification. Do not fabricate bank transaction IDs or bank settlement timestamps for manual approval.

## Activation hold

If runtime secrets are missing or invalid, the buyer must be told not to transfer money. Keep live-money collection disabled until the runtime secret manager is configured, private staging is accepted, legal/accounting review is complete, independent security review passes, and the refund/reconciliation controls are accepted. No production migration, merge, deployment or live transfer is authorized by this implementation.
