# RINOVYX V1 — Seller Direct Payment Details

**Status:** Implemented on the RINOVYX V1 integration branch; exact-head automated CI, migration rehearsal, RLS integration and browser validation passed on `39595eb9393cd8972a2c76078a9466833c904442`. Independent security review and private-staging acceptance remain pending. This is not a live payment or payout integration.
**Scope:** Seller-owned receiving instructions for the 93% remainder paid directly by the buyer under the buyer-seller agreement.

## 1. Money-flow boundary

- V1 has no seller payout gateway, platform wallet, or automated bank transfer.
- The buyer pays the 7% deposit to RINOVYX through the separately controlled buyer-deposit process.
- The buyer pays the remaining 93% directly to the seller at the time and by the method agreed with the seller. RINOVYX must not receive, hold, route, or recognize that 93% as platform funds.
- Seller receiving details are instructions for a direct buyer-to-seller payment only. Saving them does not create a payout, payment, escrow, reconciliation, or settlement event.

## 2. Seller-selected receiving method

Each seller workspace has one active preferred receiving method:

| Method | Required seller fields | Optional fields |
|---|---|---|
| Cash (as agreed with the seller) | Method selection only | None |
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
- Seller receiving instructions are snapshotted in the same tenant transaction that confirms a storefront order. The snapshot records the selected method, ciphertext envelopes, masked suffixes, source settings version and accepting seller identity.
- Snapshot rows are tenant-scoped, forced-RLS, append-only/immutable, and protected by a trigger against update or delete. A seller changing bank details later cannot rewrite an accepted order's instructions.
- Buyer disclosure uses the existing 64-character order-bound delivery credential. The server hashes the supplied token, verifies the matching unexpired credential and accepted storefront order, and returns instructions only for that order. No client-supplied tenant or order ID is accepted.
- The buyer's order page offers an explicit “show seller payment instructions” action. It loads the instructions through a rate-limited POST endpoint, never browser storage or a URL parameter. Responses use no-store/no-referrer headers.
- Full bank values are decrypted only in the server process after token validation. The public storefront, catalogue, product page and unauthenticated order discovery never return seller bank details.
- Cash instructions contain no bank fields. Card/IBAN instructions are returned only for the matching accepted order; the buyer pays the 93% directly to the seller at the agreed time, outside RINOVYX custody.

## 5. V1 UI and validation

- Add a dedicated seller-panel section under Finance: “روش دریافت ۹۳٪ باقی‌مانده از خریدار”.
- Explain clearly that the seller receives the 93% directly from the buyer at handoff; RINOVYX does not receive or pay out this amount.
- Require method selection. For card transfer require a valid card number and account-holder name; for IBAN transfer require a valid Iranian IBAN and account-holder name; cash requires no bank fields.
- Validate card checksum and IBAN mod-97 on the server. Normalize whitespace and Persian/Arabic digits before validation; store only encrypted normalized values.
- After save, show masked identifiers and the selected method. Never prefill full secret values from the API.
- Do not represent a saved method as verified, connected to a bank, or capable of automatic settlement.

## 6. Release gates

- Dedicated encryption helper and key-operations runbook.
- Forward-only migrations 129–130 provide encrypted seller settings, forced tenant RLS, least-privilege grants, append-only change evidence, immutable accepted-order snapshots and order-token-bound buyer retrieval.
- Seller API tests cover unauthenticated access and malformed payloads; encryption tests cover AES-GCM, normalization, checksum validation and fail-closed key handling. Buyer API tests cover token hashing, authenticated decryption, no-store responses and malformed-token rejection.
- Exact-head CI, PostgreSQL migration-upgrade/RLS tests and RTL browser E2E must pass before this implementation is accepted. Additional independent security review and private-staging acceptance remain required.
- The buyer-facing instruction panel is implemented, but real deposit collection, bank verification, refund execution/reconciliation, legal/accounting approval and production activation remain disabled.
- No live payment, payout, migration to production, merge or deployment is authorized by this document.

## 7. Exact-head validation record — 2026-12-21

Validated candidate: `39595eb9393cd8972a2c76078a9466833c904442` (PR #343; still Draft).

- Push and pull-request CI each passed 9/9 jobs, including PostgreSQL RLS integration (15 files / 116 tests), Keycloak OIDC + PostgreSQL BFF interoperability, dependency audit (0 vulnerabilities), historical migration upgrade, and Node 22/24 checks across Ubuntu, Windows and macOS.
- PostgreSQL 17 migration rehearsal passed: all 126 migration sources applied, the ordered migration ledger matched, and a second run was a no-op.
- Push and pull-request Core Engine v1 each passed 3/3 jobs.
- Push and pull-request RTL Browser E2E each passed 1/1 job.
- Windows + Node 22 full suite passed: 215 test files passed / 16 skipped; 1,728 tests passed / 119 skipped.

These results establish automated validation only. They do not establish independent security acceptance, private staging, runtime encryption-key provisioning, legal/accounting approval, bank verification, refund/reconciliation readiness, production readiness or live-money activation. No Neon application migrations, secret configuration, merge or deployment were performed.


## Founder override — V1 manual payment only (2026-12-21)

The controlling decision is recorded in docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md, section 7. This seller receiving-details feature must follow it:

- Seller card/IBAN details are manual payment instructions for the buyer's direct payment of the 93% remainder. They are not connected to a bank, gateway, PSP, wallet, payout API or automatic settlement system.
- The buyer transfers the 93% directly to the seller at handoff. RINOVYX does not receive or move this amount. Where supported by the seller's selected method, cash at handoff remains a separate manual option.
- The buyer's 7% deposit is transferred manually to RINOVYX's designated card number or IBAN and is reviewed by an authorized RINOVYX admin. No bank integration or automatic verification is used.
- The buyer's declaration/receipt does not itself verify payment. Only the authorized admin's audited manual decision may mark the deposit approved.
- Do not describe seller details as bank-verified, bank-connected or automatically reconciled. Account-holder name remains a seller declaration unless a separate manual identity control is implemented.

## Manual V1 deposit review implementation — 2026-12-21

The buyer-declared 7% deposit now has a complete authorized finance-review path on the RINOVYX V1 integration branch:

- Migration 131 allows an authorized `admin` actor to append `deposit_verified` without fabricated bank transaction identifiers or bank settlement timestamps. The existing `bank`/`system` evidence shape remains valid for a future provider integration.
- The finance API exposes a bounded pending-declaration queue, declaration detail, manual verify and reason-required reject operations.
- Verification is protected by the existing platform finance permission and fresh MFA step-up. It appends the authoritative ledger event with the reviewer identity; it does not trust buyer-supplied references as proof.
- Rejection creates append-only reviewer evidence and a `reconciliation_exception` ledger event. Rejected declarations no longer appear in the pending queue.
- The platform finance page now displays these buyer deposit declarations separately from the existing seller settlement-submission queue.
- The existing verified-purchase notification trigger fires only after the admin-approved `deposit_verified` event commits. A buyer declaration alone never triggers it.

No bank API, feed, webhook, payment gateway, PSP or automatic money movement is required for this V1 path. Future provider-backed evidence remains supported by the schema and validation contract.


## 7. Founder-approved immediate buyer-deposit model — 2026-12-23

- The 7% buyer deposit becomes RINOVYX revenue immediately after authorized manual payment verification. It is not seller commission and is not held until delivery.
- The remaining 93% is paid directly by the buyer to the seller under their direct agreement.
- Buyer and seller agree on delivery and return conditions themselves. RINOVYX sets no universal delivery or return deadline and does not mediate ordinary disagreements.
- If the goods are actually returned and the seller confirms receipt, an authorized finance operator records the full 7% deposit refund after the manual transfer has actually been made.
- Migration 149 publishes the immutable V7 policy/terms. Migration 150 implements immediate revenue recognition, seller-scoped return confirmation, full-deposit refund accounting and the MFA-protected finance record endpoint.
- Seller confirmation endpoint: `POST /api/store/orders/:orderId/return-received`.
- Finance refund record endpoint: `POST /api/platform/finance/deposit-refunds/:orderId/record`. The endpoint records an already-completed manual transfer; it does not initiate a bank transfer.
- V7 unit, API-boundary and migration-structure tests have been added. Exact-head CI, PostgreSQL migration-upgrade/RLS and balanced-journal tests must pass before any live payment or refund activation.
- No live payment, actual refund transfer, production migration, merge or deployment has been performed. Accounting/tax treatment and legal wording remain subject to qualified review before live-money activation.
