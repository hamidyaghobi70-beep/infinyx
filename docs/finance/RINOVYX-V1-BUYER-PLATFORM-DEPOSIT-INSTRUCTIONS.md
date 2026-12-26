# RINOVYX V1 — Buyer Platform Deposit Instructions

**Status:** V1 implementation contract; real-money collection and settlement remain disabled. CI acceptance is separate from staging migration and operational activation. This document does not authorize a live transfer.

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


## Delivery and buyer response workflow

After manual verification commits `deposit_verified`, the full 7% is immediately recognized as RINOVYX platform revenue. The seller receives the remaining 93% directly from the buyer; RINOVYX never holds or accounts for it.

A valid seller delivery notice starts the separate two-hour buyer confirmation/objection window. Buyer confirmation, objection or timeout changes operational order/case status only. It does not defer or trigger recognition of the 7%. A valid platform-share refund is a separately authorized and auditable revenue reversal linked to the original journal. Seller-side remedies and any repayment of the seller-direct 93% remain between buyer and seller. Applicable statutory consumer rights remain unaffected.

## Founder override — platform commission is revenue on receipt (2026-12-23)

This dated rule supersedes the earlier "delivery-window settlement and financial classification" section above:

- The 7% is RINOVYX's fixed platform commission, paid by the buyer as the order deposit. Once the designated account has actually received the funds and the authorized manual reviewer commits `deposit_verified`, the full amount is RINOVYX revenue immediately.
- It is not a seller balance, escrow, or customer-fund liability awaiting delivery or the two-hour response deadline. The seller does not pay a second commission.
- The remaining 93% is paid directly to the seller and is outside RINOVYX's books and custody.
- Delivery notice, buyer confirmation and objection remain operational order/case records. They do not defer the 7% revenue recognition. A valid platform-deposit refund is a separate governed, linked reversal of the original 7% revenue recognition.
- Shipping charges, shipping methods and fulfilment arrangements are exclusively agreed between seller and buyer. RINOVYX does not set, collect or settle them.

The buyer's declaration and receipt upload remain unverified until the authorized manual review confirms actual receipt. This override changes policy but does not enable real-money collection or refund execution.
