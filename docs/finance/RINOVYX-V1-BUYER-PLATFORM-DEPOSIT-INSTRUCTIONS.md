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


## Delivery-window settlement and financial classification

After the deposit has been independently verified and the order becomes final, a valid seller delivery notice starts the buyer's separate two-hour response window:

- Once an authorized RINOVYX admin confirms actual receipt and commits `deposit_verified`, the full 7% is immediately recognized as RINOVYX platform revenue. This recognition does not wait for delivery, buyer satisfaction or the two-hour response deadline. No second 7% is charged.
- If the buyer records a valid objection within the two-hour window, deposit release and commission recognition are held until the governed case is resolved.
- If the buyer makes no response by the server-enforced two-hour deadline, the same deposit is automatically released and recognized as RINOVYX's 7% commission under the founder-approved V1 rule. Silence is not proof of physical receipt and does not waive statutory withdrawal, return, warranty or consumer rights.
- The seller receives the remaining 93% directly from the buyer at handoff. That amount never becomes RINOVYX custody, revenue, settlement cash or refund liability. The seller remains responsible for product quality, conformity, delivery and any seller-side repayment/remedy on that amount.
- A valid post-settlement complaint, warranty claim or return is distinct from the ordinary two-hour operational window. Any legally required reversal of RINOVYX's 7% must use the linked immutable deposit/commission reversal path. A complaint is not a refund; a refund request is not a transfer; a transfer is not complete until independently reconciled. Partial refunds remain blocked pending a separately approved policy.

Manual deposit declaration and verification remain separate from this delivery-window settlement rule. A transfer reference or uploaded receipt is a claim, not proof of payment. No real-money flow is enabled by this document.

## Founder override — platform commission is revenue on receipt (2026-12-23)

This dated rule supersedes the earlier "delivery-window settlement and financial classification" section above:

- The 7% is RINOVYX's fixed platform commission, paid by the buyer as the order deposit. Once the designated account has actually received the funds and the authorized manual reviewer commits `deposit_verified`, the full amount is RINOVYX revenue immediately.
- It is not a seller balance, escrow, or customer-fund liability awaiting delivery or the two-hour response deadline. The seller does not pay a second commission.
- The remaining 93% is paid directly to the seller and is outside RINOVYX's books and custody.
- Delivery notice, buyer confirmation and objection remain operational order/case records. They do not defer the 7% revenue recognition. A valid platform-deposit refund is a separate governed, linked reversal of the original 7% revenue recognition.
- Shipping charges, shipping methods and fulfilment arrangements are exclusively agreed between seller and buyer. RINOVYX does not set, collect or settle them.

The buyer's declaration and receipt upload remain unverified until the authorized manual review confirms actual receipt. This override changes policy but does not enable real-money collection or refund execution.
