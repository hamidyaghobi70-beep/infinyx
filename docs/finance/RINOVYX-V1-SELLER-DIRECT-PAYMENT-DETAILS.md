# RINOVYX V1 — Seller Direct Payment Details

**Status:** Approved implementation contract; not a live payment or payout integration.
**Scope:** Seller-owned receiving instructions for the 93% remainder paid directly by the buyer at handoff.

## 1. Money-flow boundary

- V1 has no seller payout gateway, platform wallet, or automated bank transfer.
- The buyer pays the 7% deposit to RINOVYX through the separately controlled buyer-deposit process.
- The buyer pays the remaining 93% directly to the seller at handoff. RINOVYX must not receive, hold, route, or recognize that 93% as platform funds.
- Seller receiving details are instructions for a direct buyer-to-seller payment only. Saving them does not create a payout, payment, escrow, reconciliation, or settlement event.

## 2. Seller-selected receiving method

Each seller workspace has one active preferred receiving method:

| Method | Required seller fields | Optional fields |
|---|---|---|
| Cash at handoff | Method selection only | None |
| Card-to-card transfer | Account-holder name; valid 16-digit card number | None |
| Bank transfer | Account-holder name; valid Iranian IBAN (IR + 24 digits) | None |

The seller may change the preferred method later. A method-specific field is required only when that method is selected. Do not require card or IBAN from cash-only sellers. Do not collect both bank identifiers by default.

Account-holder name is a seller declaration, not verified KYC. Do not label it verified or claim it matches legal identity until a separate identity-verification control exists.

## 3. Data protection

- Store card number, IBAN and account-holder name only as authenticated ciphertext using AES-256-GCM and a dedicated server-side secret, separate from buyer-contact encryption.
- Never store plaintext bank identifiers, full card/IBAN values, or encryption keys in logs, analytics, GitHub issues, source, fixtures, or client storage.
- Expose only masked values to the seller UI after save (card last four; IBAN last four). Do not return ciphertext or full values on GET.
- A write operation must be authenticated, CSRF-protected, tenant-authorized with tenant.settings.manage, rate-limited, and audited.
- Tenant context comes from the authenticated workspace operation; the database enforces tenant isolation. The browser must not choose storage keys or another tenant's identity.
- Missing or malformed encryption configuration fails closed for bank-detail writes and reads. Do not fall back to plaintext.

## 4. Buyer disclosure boundary

- Do not expose seller bank details on public storefront pages, search results, product pages, or before a valid order exists.
- When the mediated checkout/order journey is implemented, disclose the selected receiving instructions only within the matching buyer order context and only after the seller has accepted that order.
- Buyer access must use the existing order-bound buyer credential or another reviewed order-bound authorization contract. Never accept a client-supplied tenant ID to retrieve seller bank details.
- A seller changing bank details must not silently rewrite the instructions attached to an already accepted order. The order must retain an immutable snapshot/version of the receiving instructions shown to that buyer.

## 5. V1 UI and validation

- Add a dedicated seller-panel section under Finance: “روش دریافت ۹۳٪ باقی‌مانده از خریدار”.
- Explain clearly that the seller receives the 93% directly from the buyer at handoff; RINOVYX does not receive or pay out this amount.
- Require method selection. For card transfer require a valid card number and account-holder name; for IBAN transfer require a valid Iranian IBAN and account-holder name; cash requires no bank fields.
- Validate card checksum and IBAN mod-97 on the server. Normalize whitespace and Persian/Arabic digits before validation; store only encrypted normalized values.
- After save, show masked identifiers and the selected method. Never prefill full secret values from the API.
- Do not represent a saved method as verified, connected to a bank, or capable of automatic settlement.

## 6. Release gates

- Dedicated encryption helper and key-operations runbook.
- Forward-only tenant-scoped migration with forced RLS, least-privilege grants, and append-only change evidence or equivalent immutable audit.
- API tests for auth, CSRF, tenant isolation, permission denial, malformed data, idempotency, encryption configuration failure and absence of plaintext responses/logging.
- Browser tests for method-specific required fields, workspace switching, masked display and save failures.
- Buyer-order disclosure/snapshot work is a separate dependency and must be completed before public checkout. Public checkout remains closed until its full security and financial acceptance gates pass.
- No live payment, payout, migration to production, merge or deployment is authorized by this document.