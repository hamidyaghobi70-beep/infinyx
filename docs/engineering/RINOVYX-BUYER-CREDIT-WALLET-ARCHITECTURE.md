# RINOVYX Buyer Credit Wallet — Architecture Decision

**Status:** Approved product direction; implementation is staged and not enabled for live financial use.
**Scope:** Internal, non-cash, buyer-owned RINOVYX fee-credit wallet.
**Currency, initial market:** IRR accounting units; user-facing display may show toman (10 IRR = 1 toman).
**Out of scope:** Bank accounts, payment gateways, cash deposits/top-ups, cash withdrawals, transfers between users, seller balances, seller payouts, and external wallet providers.

## 1. Product decision

Every buyer has one persistent RINOVYX wallet, shared across every seller in the marketplace. The wallet is provisioned when the authenticated account first enters the buyer-wallet experience (or by an explicit buyer-registration hook); generic creation of a seller or platform-staff user must not automatically create a buyer wallet. The wallet stores only non-expiring, non-transferable RINOVYX platform-fee credits. It is not a bank account, deposit account, escrow, stored cash balance, or claim to seller proceeds.

A buyer can use eligible available credits against the RINOVYX platform fee on a later purchase from any seller. Credits cannot pay product price, shipping, taxes, seller charges, or any amount payable directly to a seller. The buyer pays any remaining platform fee through the normal, separately governed checkout/payment flow.

The seller receives the remainder of the product price directly from the buyer under their own agreement. RINOVYX does not manage seller proceeds or seller operating expenses.

## 2. Buyer remedy and credit issuance

A wallet credit is not an automatic consequence of a seller delivery dispute. The order remedy workflow must first establish an eligible outcome, using the existing delivery confirmation, buyer objection, order-case and refund review evidence.

Permitted grant sources:
- An approved RINOVYX platform-fee remedy for a verified non-delivery or other policy-defined eligible case.
- A separately authorized, audited platform correction.

A grant must reference the originating order/case, the exact fee amount or eligible portion, a policy version, an immutable decision/event identifier, and an idempotency key. A source order/case can never be credited twice.

**Important distinction:** wallet credit is a platform fee credit, not a cash refund. It must not be presented as a cash refund or as money held for withdrawal. Any mandatory/legal or policy-approved refund to the original payment method remains available through the separately governed refund process. A buyer must not be forced to accept wallet credit in place of a legally required cash refund.

## 3. Buyer identity and order ownership

The wallet is keyed by the stable internal user ID, never by a raw phone number, email address, seller customer row, browser cookie, or client-supplied buyer ID.

For authenticated buyer checkout, the order must persist the verified buyer user ID. For an order originally placed as a guest, the buyer must complete a secure order-claim process after account registration. That process must prove control of the order's existing buyer credential and verify the account contact through an approved identity step before attaching the order to the account. A seller must not be able to claim or attach a buyer order.

Do not infer ownership by matching name, phone, or email alone. Do not grant wallet credit for an order until its ownership has been established and the approved remedy is linked to that same buyer account. The current public storefront order-intent flow uses a buyer delivery-confirmation credential and does not yet persist an authenticated buyer account link; this is a required integration gate. No unverified guest order may silently create credit for an arbitrary account.

## 3. Balance and lifecycle

Wallet balance is derived from immutable ledger events, not maintained as a freely editable amount:
- Granted credits
- Redeemed credits
- Active checkout reservations
- Available credits = granted − redeemed − reserved

Credits do not expire and are not transferable. No buyer can top up the wallet, withdraw cash, send credits to another buyer, or receive seller proceeds into it.

Suggested lifecycle:
1. available: approved credit is posted to the wallet.
2. reserved: checkout reserves an amount against a specific order and a server-calculated fee quote.
3. redeemed: checkout atomically captures the reservation and records the fee offset.
4. released: abandoned, failed, or cancelled checkout releases the reservation.
5. frozen: risk, fraud, legal review, or account-security hold prevents spending without deleting history.

A reservation is order-bound, single-use, idempotent and expires only as a checkout reservation; the underlying credit itself never expires. A retry must return the original result, not create a second grant or redemption.

## 4. Checkout rules

- The server computes the authoritative fee quote. Never trust a client-supplied fee or balance.
- The wallet can offset no more than the platform fee due for that order.
- Available balance is locked/atomically reserved before checkout proceeds; concurrent checkouts cannot overspend it.
- A reservation is captured only for the same order, same buyer, same quote digest and exact reserved amount.
- If the checkout fails or is abandoned, release the reservation idempotently.
- If credits cover only part of the fee, the remaining fee follows the existing approved payment process.
- If credits cover the entire fee, checkout records the fee as satisfied by wallet credit; it must not fabricate a bank transaction or call an external payment provider.
- Product price, shipping, taxes and seller's direct payment remain outside the wallet.

## 5. Accounting integration (internal only)

The buyer wallet is a subledger of RINOVYX platform accounting. It is not an isolated UI balance.

Each financial movement must produce, in the same database transaction:
1. An immutable buyer-wallet ledger entry.
2. A balanced internal platform journal batch (debit = credit, same currency).
3. A durable source link to the originating order/case/checkout and policy decision.
4. A unique idempotency key and event identifier.

Proposed accounting treatment, subject to accounting/legal sign-off:
- Credit grant: debit platform fee-remedy expense / contra-fee revenue; credit buyer wallet-credit liability.
- Credit redemption: debit buyer wallet-credit liability; credit platform fee revenue/fee-offset account, with the checkout fee quote and order attached.
- Credit reversal/correction: append a compensating journal and wallet event; never update/delete historical financial evidence.

Use a dedicated platform-level accounting scope for this subledger. Do not force cross-seller buyer credit into a seller tenant's chart of accounts. The existing tenant/order accounting remains linked by source references but remains separate from the platform's global wallet liability.

The existing tenant-scoped journal API is not, by itself, sufficient for this cross-tenant wallet. A dedicated platform accounting scope and controlled posting function are required before enabling grants or redemptions.

## 5.1 Compatibility with the current fee-recognition policy

Migration 156 already implements the founder-approved immediate recognition policy: after the 7% fee receipt is manually verified, the platform-share recognition event and tenant-scoped commission-revenue journal are posted in the same transaction. The delivery/receipt-confirmation and two-hour workflow is operational; it does not defer revenue recognition. The legacy `rinovyx_try_settle_commission` entry point is now a compatibility-only lookup and cannot create a second recognition.

The platform-global wallet journal in migration 173 is a separate subledger for buyer wallet-credit liability and its movements. A credit grant must be an approved reversal of an eligible, already-recognized platform fee, and must be mutually exclusive with the existing cash-refund path. It therefore needs an explicit platform-finance approval, an explicit buyer election, a journal entry debiting platform fee remedy/contra-revenue and crediting buyer wallet-credit liability, but the buyer election function remains disabled for the application role until the legal-refund exception and compensating-credit workflow are implemented and audited. Migration 175 removes the trigger that could otherwise block a later legally required cash refund; it applies only when no wallet election or wallet-ledger credit history exists.

Credit redemption at checkout remains a separate release gate. The checkout must mark the order fee as satisfied by wallet credit without also triggering the existing cash-deposit recognition journal. Until the wallet payment-source/order-settlement integration is complete, the application exposes no credit grant or redemption API and the internal posting primitive remains unavailable to the application role.

## 6. Security and data boundaries

- Internal authenticated buyer identity is derived only from the verified RINOVYX session/principal. No request parameter can select another buyer.
- PostgreSQL RLS uses the transaction-local authenticated user context.
- Direct application-role writes to wallet financial tables are denied.
- Only narrowly scoped, audited database functions/service capabilities may grant, reserve, capture or release credit.
- Wallet ledger and accounting journal evidence are append-only; corrections use compensating entries.
- Use integer minor units (bigint), never floating-point amounts. IRR exponent is zero; convert to toman only for display.
- All wallet reads are private and Cache-Control: no-store; history is bounded and paginated.
- Apply idempotency, row locking/serializable-safe concurrency, rate limits, monitoring and anomaly detection.
- Do not expose full financial or personal details in logs.

## 7. User experience

Buyer wallet screen:
- Available credit, shown in toman with an explicit “اعتبار کارمزد رینوویکس” label.
- A clear explanation: “این اعتبار پول نقد یا موجودی قابل برداشت نیست؛ فقط برای پرداخت کارمزد خریدهای واجد شرایط در رینوویکس قابل استفاده است.”
- Ledger history with grant, use, release and correction entries; each entry shows date, amount, reason/order reference and status.
- At checkout: available credit, amount applied, remaining fee, and a clear confirmation before use.
- No expiry countdown, cash-out button, transfer button, top-up button, or bank details.

Suggested Persian terminology:
- Wallet: «کیف پول اعتباری»
- Balance: «اعتبار قابل استفاده»
- Grant: «افزودن اعتبار کارمزد»
- Redemption: «مصرف اعتبار برای کارمزد»
- Avoid describing a credit grant as “واریز پول” or “بازگشت وجه نقد”.

## 8. Seller monetization

Do not create a seller wallet. Seller proceeds and the remaining product price stay directly between buyer and seller. Future seller monetization should use a separate plans/subscriptions capability (for example, professional storefront tools, analytics, marketing automation, CRM features and enhanced Rina discovery), not a seller balance or payout ledger.

## 9. Implementation phases and release gates

1. Foundation: buyer wallet account, immutable ledger, RLS, authenticated read API, buyer-only on-demand zero-balance account provisioning, domain reducer and unit/API/migration tests. No grants/redemptions enabled.
2. Accounting: platform-global wallet accounts and balanced journal foundation are now present in migration 173; atomic ledger+journal posting, source references and reconciliation remain to be integrated and tested.
3. Remedy integration: connect approved case outcomes to credit grants; preserve original-payment refund rights and prevent duplicate remedies.
4. Checkout integration: quote-bound reservations, atomic capture/release, partial fee handling and cross-seller redemption.
5. UI and operations: the Persian buyer wallet page and its same-origin authenticated client are now implemented, including private balance/history reads and secure guest-order claiming. Checkout disclosure, support/audit views, reconciliation reports, alerts, runbooks and browser acceptance remain.
6. Independent assurance: migration upgrade/RLS integration, cross-buyer isolation, concurrency/double-spend tests, idempotent retries, journal balance/reconciliation, legal/accounting review and independent security review.

No live wallet credit grant, redemption, payment, bank connection, production migration or deployment is enabled by this architecture document. The foundation code is not production-ready until all phases and release gates are complete.

## 10. Current implementation boundary

The current branch contains migrations 172–175 and the initial wallet runtime foundation:

- A platform-wide buyer wallet with an append-only ledger, buyer RLS, authenticated summary/history reads, and on-demand account provisioning.
- A secure guest-order claim function and authenticated API route, bound to the original order-specific delivery-confirmation credential.
- Platform-global wallet accounts and a double-entry journal independent of seller tenant charts of accounts. Journal batches are idempotent, immutable, balanced in IRR and must link to exactly one wallet ledger entry.
- An MFA-gated platform-finance API route to approve an eligible buyer fee-credit offer. Approval alone does not grant credit.
- An authenticated buyer API route to read only that buyer's approved credit offers.
- A buyer election database function that can atomically post the wallet credit and central journal.

**The buyer election function is not exposed through an HTTP action and is now explicitly revoked from the application role by migration 175.** Migration 175 also removes migration 174's cash-refund-blocking trigger, but only after a preflight proves there are no existing wallet elections or wallet ledger entries. This restores the original-payment refund path while keeping credit election unavailable. Do not re-grant election execution or expose an election button until a narrowly authorized, auditable legal-refund exception and compensating-credit workflow are implemented and tested.

Checkout reservations/capture/release are not yet wired to actual order checkout. The domain reducer and reservation schema are foundations, not proof of persistent checkout orchestration. End-to-end PostgreSQL tests, full buyer-facing offer/election UI, legal/accounting approval and independent security review remain release gates.

No production migration, merge, deployment, bank connection, external payment integration, live payment or real wallet-credit grant has been performed.


## 11. Absolute wallet isolation boundary

The buyer credit wallet is a closed internal RINOVYX subledger. It has no banking or external payment connectivity, now or by implication in a later phase. Wallet code, database functions, API routes, background jobs and UI must not:
- Connect to, call, authenticate with, or exchange credentials/tokens with a bank, payment gateway, PSP, external wallet, or payment aggregator.
- Initiate or receive payment-provider webhooks, bank transfers, deposits, withdrawals, settlements, or cash-out operations.
- Store card, bank-account, IBAN, payment-instrument, gateway-token, or external-wallet identifiers.
- Represent internal credit as a payment transaction or as money received from a financial institution.

The only permitted wallet operation is applying existing internal RINOVYX fee credit against an eligible RINOVYX platform fee. The wallet may write its own internal ledger and platform accounting journal. If any amount remains payable through an independently governed checkout process, that process is outside the wallet boundary; the wallet itself does not connect to or control it. No bank or payment integration is a dependency or release requirement for this wallet.


## 12. Audited current checkout compatibility gate

A source-level review of the current public storefront and fee-recognition migrations confirms that wallet spending cannot safely be attached to the existing order-intent endpoint as it stands:

- Public storefront order intent is guest-first. The public `POST /api/public/storefront/orders` route accepts buyer contact/order data and issues an order-specific delivery-confirmation credential; it does not establish an authenticated buyer account link at creation time.
- The public `POST /api/public/storefront/deposit-quote` route calculates the full 7% RINOVYX platform fee. The browser quote is informational; the persisted order snapshot and server-side quote function remain authoritative.
- The current buyer platform-fee instruction flow exposes the immutable full fee amount for that order. The existing declaration/verification path expects the declared and verified amount to equal that immutable snapshot.
- Migration 156 recognizes the platform's full 7% fee only after the exact full amount is verified, and its accounting trigger records the corresponding platform revenue. A wallet offset cannot be inserted as a second payment event or silently reduce the amount in the old snapshot without changing the recognition and refund invariants.
- The secure order-claim function is available after guest order creation, but the current storefront checkout does not yet switch into an authenticated, buyer-owned fee checkout after claim.

Therefore, do not add a wallet reservation/capture call to the guest order-intent route, the buyer bank-instruction route, or the existing deposit declaration/verification path. Doing so could let an unauthenticated guest spend another buyer's credit, recognize the same fee twice, misstate the fee amount, or interfere with a legally required original-payment refund.

The correct implementation boundary is a new, authenticated fee-checkout orchestration layer after secure order claim. It must create an immutable fee-settlement snapshot that distinguishes (a) the gross platform fee, (b) internal wallet credit applied, and (c) any remaining amount collected through the separately governed existing fee-collection process. The same transaction must reserve/capture/release wallet credit, update the authoritative order fee state, and post exactly one balanced platform journal. The existing full-fee cash path must remain unchanged for guests and buyers who do not use credit. A fully credit-covered fee must be marked satisfied by internal credit, never as a bank transfer or external payment receipt.

Before enabling this path, implement and test all of the following together: authenticated buyer ownership on the order; immutable server-calculated fee quote and digest; fee-source/settlement state that prevents cash-plus-credit double recognition; atomic wallet reservation and journal posting; idempotent retry and concurrency protection; cancellation/failure release; partial-credit remainder compatibility; full-credit settlement without external payment evidence; and refund/compensating-entry rules that preserve original-payment refund rights. Until that complete vertical slice exists, keep all wallet mutations disabled and the buyer wallet read-only.


## 13. Application startup schema gate

The authenticated RINOVYX service now checks the presence of the wallet, platform-wallet journal, secure buyer-order claim, buyer saved-item tables, and their required read/claim functions before opening its HTTP listener. A database missing any required table or function fails startup with a typed readiness error that identifies the missing objects. This prevents a partially migrated database from appearing ready while buyer wallet or saved-item routes are already mounted.

This readiness check is deliberately limited to object presence. It does not certify column-level grants, RLS policy correctness, function ownership, journal invariants, migration history, backup/restore readiness, or live financial correctness. Those remain separate migration, PostgreSQL integration, security and operational release gates.

The current Neon main and staging branches were inspected read-only and do not yet contain the buyer-wallet or saved-item schema objects. No migration was applied to either branch as part of this engineering change. The new startup gate will therefore keep an authenticated service from starting against either incomplete schema until the approved migration process has been completed.


## 14. Checkout reservation expiry control

Migration 177 adds a bounded expiry timestamp to each future checkout reservation. A reservation defaults to a 15-minute lifetime and cannot exceed one hour from creation. A partial unique index permits at most one active reservation for a buyer/order pair. These limits apply only to the temporary checkout lock; the underlying buyer fee credit remains non-expiring.

Expired reservations are released by an isolated database function that locks rows with `FOR UPDATE SKIP LOCKED`, marks each reservation released, appends one immutable release event with a deterministic idempotency key, and increments the buyer wallet version in the same transaction. The function is executable by the dedicated `rinovyx_financial_worker` role only; it is not executable by `infinyx_app`. The Core worker validates that its login is a non-superuser, non-BYPASSRLS member of that role before it starts.

The worker is registered only when the separate financial-worker database connection is configured. This expiry mechanism does not create, capture, or spend wallet credit and does not call any bank, payment gateway, PSP or external wallet. Checkout reservation creation/capture remains disabled until the complete authenticated fee-settlement vertical slice is implemented and tested.

## 15. Authenticated read-only fee checkout quote

Migration 178 adds `public.rinovyx_get_buyer_fee_checkout_quote(uuid)` and the authenticated route `GET /buyer/orders/:orderId/fee-checkout-quote`.

The quote is available only when the order has an immutable ownership link to the current authenticated buyer and remains an unpaid, un-cancelled storefront draft. It reads the immutable order fee snapshot and the buyer's internal IRR wallet ledger, subtracts all active reservations from available credit, and returns:

- gross platform fee;
- available internal wallet credit;
- maximum credit applicable to this fee;
- remaining fee if that maximum credit were applied.

The calculation is server-side and integer-only in IRR minor units. The API independently validates the arithmetic before returning it. Unclaimed orders, another buyer's order, malformed identifiers, unsupported currencies, missing snapshots and already-paid fees fail closed. Responses are private and non-cacheable.

This is deliberately a read-only quote. It does not create a wallet, reserve or capture credit, change a payment declaration, record a bank event, or call any bank, PSP, gateway or external wallet. The existing guest-first order-intent and full-fee verification path remains unchanged. Wallet mutations stay unavailable until the authenticated checkout reservation/capture/release vertical slice and the corresponding cash-remainder accounting path are implemented and tested atomically.


## 16. Wallet executor deposit-data least privilege

Migration 180 removes the legacy table-wide `SELECT` grants previously held by `infinyx_rinovyx_wallet_executor` on buyer-order ownership links, orders, immutable deposit snapshots and deposit-ledger events. It restores only the columns required by the existing audited remedy functions and the read-only fee quote.

In particular, the wallet executor can no longer read bank transaction IDs, bank settlement timestamps, destination account references, transfer references, refund references, seller deposit-term acceptance IDs, or commission-policy metadata from those tables. This is a database-enforced privilege boundary, not merely an application response filter.

The PostgreSQL integration suite verifies both sides of the boundary: required columns remain readable, while table-wide reads and sensitive payment-evidence columns are denied. Checkout mutations remain disabled; this hardening does not change the fee collection process or introduce any external payment dependency.
