# RINOVYX Buyer Fee Checkout — Split-Tender Architecture and Implementation Gate

Status: engineering design, not an enabled payment path  
Scope: internal buyer fee-credit wallet + existing manually reviewed RINOVYX platform-fee collection  
Policy baseline: 7% RINOVYX platform fee; seller's remaining 93% is paid directly by buyer to seller and is outside platform custody.

## 1. Non-negotiable boundary

The buyer wallet is an internal, non-cash credit subledger. It may only reduce the RINOVYX platform fee on a later purchase. It must never connect to a bank, PSP, payment gateway, external wallet, bank feed, or external payment API. It has no cash top-up, withdrawal, transfer, seller balance, or settlement capability.

The existing manual card-to-card / IBAN fee collection is a separate platform-fee collection workflow. It is not a wallet integration. The wallet must not create or impersonate bank declarations, bank evidence, `payment_reported`, `deposit_verified`, refund events, or external transaction identifiers.

All amounts are persisted in integer IRR minor units (exponent 0). UI may display toman without discarding rial precision.

## 2. Verified current implementation facts

- `rinovyx_deposit_order_snapshots.deposit_minor_units` is the immutable 7% platform-fee amount, despite legacy "deposit" naming.
- `rinovyx_get_buyer_fee_checkout_quote(uuid)` currently returns this full amount as `grossFeeMinorUnits`, plus available credit and the maximum credit applicable.
- The current declaration table and validator require the declared transfer amount to equal the entire immutable `deposit_minor_units`.
- The current manual finance verification path also requires the declaration amount to equal the entire snapshot.
- A manually verified `deposit_verified` event creates `platform_share_recognized`; the latter posts the current full platform commission journal.
- Storefront seller confirmation currently requires the latest relevant event to be `deposit_verified`.
- Wallet reservation tables and expiry worker exist, but no buyer-facing reserve/capture/release mutation endpoint is enabled.
- Wallet credit election remains disabled pending the legally compliant cash-refund exception and compensating-credit workflow.
- Existing wallet redemption accounting posts a debit to buyer wallet-credit liability and a credit to platform fee revenue.

## 3. Critical accounting incompatibility

A partial wallet redemption cannot be bolted onto the current full-fee declaration flow.

If a buyer applies wallet credit and then declares only the remaining fee against the existing deposit declaration endpoint, the exact-amount validator rejects it. If the flow instead declares/verifies the full 7% amount while also capturing wallet credit, the platform may recognize the wallet-funded portion twice: once through wallet redemption journal and again through the full `platform_share_recognized` commission journal.

A 100% wallet-funded fee has a second incompatibility: it has no bank declaration or `deposit_verified` event, while current seller confirmation expects that event. Creating a synthetic bank/deposit event is prohibited.

Therefore the existing deposit declaration, deposit verification, refund, and commission-recognition paths must not be modified by a superficial wallet endpoint or by faking existing event types.

## 4. Required fee-checkout aggregate

Introduce a distinct fee-checkout aggregate, separate from deposit/bank evidence:

- `rinovyx_buyer_fee_checkouts`: one immutable checkout identity bound to buyer, tenant, order, immutable fee snapshot, currency/exponent, gross fee, wallet amount, remaining manual fee, policy version, quote digest, idempotency key and lifecycle state.
- `rinovyx_buyer_fee_checkout_events`: append-only state transitions such as `created`, `wallet_reserved`, `cash_fee_declared`, `cash_fee_verified`, `wallet_captured`, `completed`, `cancelled`, `expired`, and `exception`. No event may carry bank credentials or fabricate bank evidence; cash-fee evidence belongs to a separately governed manual collection record.
- Explicit unique constraints: one active checkout per buyer/order; unique buyer idempotency key; one capture per checkout; one cash verification per declaration; unique source-event-to-journal mapping.
- Immutable quote snapshot: gross fee, applied credit, cash remainder, IRR exponent 0, order snapshot identity and policy version. The server recomputes and compares the quote under row locks; client-provided amounts are never authoritative.

Migrations 181–186 implement this separate aggregate against the existing order and finance guards. The legal refund workflow remains a separate activation gate; do not duplicate or shadow existing bank-evidence records.

## 5. State machine and atomicity

Allowed progression:

1. `created`: authenticated buyer owns the claimed order; order is an eligible storefront draft; exact immutable fee snapshot exists.
2. `wallet_reserved`: optional internal credit reservation is created in the same transaction as the checkout state/event. Lock buyer wallet and order; recompute available balance; enforce one active reservation per buyer/order; bind reservation to buyer/order/fee quote digest and expiry.
3. `cash_fee_declared`: only if cash remainder > 0. Record a separate order-bound manual fee collection declaration for exactly the remainder. It must not be accepted by the legacy full-deposit declaration validator.
4. `cash_fee_verified`: only after an authorized platform finance reviewer performs the existing MFA/permission/audit controls against the exact remainder and evidence. Buyer declaration alone is never verification.
5. `wallet_captured`: capture the exact reservation amount only after all required cash remainder is verified (or immediately for a zero cash remainder). In one DB transaction: lock checkout/reservation/wallet, revalidate buyer/order/quote/expiry, insert immutable wallet redemption ledger entry, post balanced platform-global journal, append reservation event and checkout event, and update wallet version.
6. `completed`: only when captured wallet amount + manually verified cash remainder = immutable gross fee exactly. Then and only then make the order eligible for seller confirmation.
7. `cancelled` / `expired`: release reservation idempotently only for incomplete checkouts that have not entered cash-declaration review; no ledger redemption or fee revenue is posted. A pending cash declaration older than 24 hours moves to `exception` and retains its reservation for finance review. A completed checkout cannot be cancelled until its separate legal refund case is resolved.

All state transitions must be idempotent and concurrency-safe. Use row locks and unique constraints, not read-then-write checks alone. Retry with the same idempotency key returns the same result only if every bound field matches; otherwise fail with a conflict. Reservation expiry releases credit but never expires the underlying wallet credit.

## 6. Accounting rules

For wallet redemption amount W:
- Debit `BUYER_WALLET_CREDIT_LIABILITY` W.
- Credit `PLATFORM_FEE_REVENUE` W.

For manually verified cash remainder C:
- Use the separate fee-checkout cash journal: debit `PLATFORM_FEE_CASH_CLEARING`, credit `PLATFORM_FEE_REVENUE`, exactly C. This is internal accounting for a manually reviewed claim, not a bank or PSP integration.
- The legacy no-wallet path must continue to recognize the full gross fee F exactly once.
- For every completed checkout: W + C = F.
- The total recognized platform fee revenue across wallet and cash journals must equal F, never exceed it, and never be recognized twice.
- If W = F, no cash declaration, no cash verification, and no `deposit_verified` event is created. Seller confirmation must rely on the completed fee-checkout aggregate, not a synthetic deposit event.
- If W = 0, retain the existing approved manual collection path unless a later migration safely unifies both paths.
- Journal batches must be balanced, immutable, IRR-denominated and atomically committed with the matching wallet ledger entry. Corrections use compensating entries only.

Do not reuse tenant-scoped seller accounting as the platform wallet ledger. Seller 93% remains outside RINOVYX custody.

## 7. Legal refund and remedy interaction

Wallet redemption is not a refund, deposit, or buyer-to-seller settlement. A wallet credit may only be granted through a separately approved, case-bound remedy after the legal cash-refund option and compensating-credit logic are complete. No wallet credit is issued merely because a dispute exists or a timer expires.

The original-payment refund right must remain available where legally required. A wallet credit cannot force a waiver, block a lawful cash refund, or be silently substituted for one. Existing Migration 175 disabled remedy election for this reason; do not re-enable it without a separate reviewed migration and tests.

## 8. Required acceptance tests before enabling mutations

PostgreSQL integration:
- Full cash (W=0), partial credit (0<W<F), full credit (W=F).
- Exact arithmetic and IRR exponent 0; no floating-point arithmetic.
- Quote tampering, stale quote, order reassignment, buyer mismatch, cross-tenant access.
- Concurrent reservations and competing checkouts; no double-spend.
- Reservation expiry, cancellation, retry, duplicate events and idempotency-key collision.
- Failure injection between every journal/ledger/event write; transaction rolls back atomically.
- Journal exactly two balanced lines and wallet ledger one-to-one linkage.
- Revenue recognition equals F exactly for each completed checkout, not F+W.
- Full-credit order can be confirmed without any bank/deposit event.
- Partial-credit order cannot be confirmed until exact cash remainder is manually verified.
- Existing no-wallet deposit/refund/commission and two-hour delivery workflows remain regression-green.
- No bank/PSP/payment-gateway/external-wallet call or identifier is introduced into wallet code or schema.
- Buyer can read only their own wallet and checkout state; app role cannot directly read/write financial tables.
- Seller cannot access or mutate buyer wallet records.

## 9. Implementation sequence

A. Add the separate fee-checkout schema and immutable event model with strict preflight, RLS, least-privilege executor grants and forward-only migration.
B. Implement reserve/release and checkout lifecycle SQL functions; do not expose capture until accounting/revenue integration is ready.
C. Implement the separate manual cash-remainder declaration and finance review path; retain MFA, audit, duplicate evidence and legal refund controls.
D. Implement atomic capture and split revenue recognition; adapt seller-confirmation eligibility to accept only a completed fee checkout or the existing verified legacy payment path.
E. Add API/UI, concurrency and failure-injection integration tests; keep mutations disabled until every acceptance test passes.
F. Independent security/accounting review, exact-head CI and private staging before any activation.

No merge, deployment, production migration, or real-money activation is authorized by this design.


## Implementation status — forward-only foundation

Migration 181, `181_rinovyx_buyer_fee_checkout_foundation.cjs`, now creates a separate buyer fee-checkout aggregate and append-only lifecycle event table. The financial split is immutable at creation (`gross fee = internal wallet credit + manual cash remainder`), denominated in IRR with exponent 0, bound to the claimed buyer/order, and protected by forced owner-scoped RLS, unique active-checkout/idempotency constraints, bounded expiry, immutable quote fields and append-only event evidence.

The dedicated fee-checkout executor role is created without table privileges. The application role and existing wallet executor have no direct access to the new aggregate. No reserve, release, capture, cash-declaration, finance-verification or completion API is enabled by Migration 181. This is intentionally a schema foundation only.

The read-only buyer fee quote API now returns a SHA-256 quote fingerprint bound to the authenticated buyer, order, currency/exponent, gross fee, available credit, maximum applicable credit, remaining fee and policy version. This fingerprint detects stale quote snapshots; it is not an authorization token and cannot replace server-side recomputation under database row locks.

### Remaining implementation gates before any mutation

1. Add an atomic checkout creation/reservation lifecycle with buyer/order/quote binding, exact balance recomputation, concurrency safety, expiry and idempotent release.
2. Implement a separate manual cash-remainder declaration and MFA-gated finance verification path. It must not reuse the legacy full-fee declaration validator or read wallet-only banking evidence.
3. Post the cash-remainder receipt and wallet redemption without double recognition; the combined recognized revenue must equal the immutable gross fee exactly.
4. Define and test the legal remedy for a later valid refund after wallet credit has been redeemed, including restoration/reversal of internal credit where required while preserving the original-payment refund right.
5. Update seller-confirmation eligibility to accept a completed fee checkout without fabricating `deposit_verified`; preserve the legacy full-cash path unchanged.
6. Add PostgreSQL integration tests for full cash, partial wallet, full wallet, concurrent reservations, rollback, idempotency, exact revenue, legal refunds, RLS and legacy regressions; then complete independent security/accounting review.

Until every gate passes, wallet mutation remains disabled and no operational or production migration is authorized.


## Implementation status — authenticated reservation slice (Migrations 181–182)

Migration 182 now adds the first transactional mutation in the separate fee-checkout domain: `public.rinovyx_create_buyer_fee_checkout(uuid,bigint,bytea,text)`.

The implementation is staged behind `POST /buyer/orders/:orderId/fee-checkouts`, with strict request validation for:
- the claimed order ID in the path;
- an integer-string internal fee-credit amount;
- the SHA-256 digest returned by the authenticated read-only quote API;
- a bounded `Idempotency-Key` header.

**The endpoint is hard-disabled by a source-level false feature gate and returns 503 without opening a database connection. Migration 182 also deliberately withholds EXECUTE from `infinyx_app`.** The database function is therefore not callable by the application, even if a route-level mistake were introduced. No buyer can currently create a live reservation through the application.

The buyer identity is derived only from the verified principal and transaction-local `app.user_id`. The database function locks the claimed order, checks any active checkout, locks existing buyer reservations in stable ID order, and then locks the buyer wallet. This reservation-before-wallet order matches the expiry worker and prevents deadlocks with concurrent reservation release. It independently recomputes the current fee quote and digest, rejects stale quotes or amounts above the currently applicable credit, and atomically writes the checkout aggregate, wallet reservation, reservation event and checkout lifecycle events. It uses a transaction-scoped advisory lock for idempotency-key serialization and the existing one-active-reservation-per-buyer/order constraint for cross-request safety.

Only the requested internal credit is reserved. The remainder is frozen as a fee-checkout cash-remainder snapshot; no cash declaration, bank evidence, payment verification, wallet ledger redemption, journal posting, revenue recognition, seller confirmation or external provider call is performed by this slice. A zero-credit request creates a full-cash checkout snapshot without creating a wallet reservation.

A dedicated non-login fee-checkout executor owns the SECURITY DEFINER functions. Its table and column privileges are scoped to claimed-order eligibility, fee snapshots, wallet balance/reservation columns and the new checkout aggregate. It cannot read bank transaction identifiers or obtain table-wide access to the wallet or deposit-ledger tables. The application role has no EXECUTE privilege on the create-reservation function. The existing financial worker alone can run the new expiry function; expiry releases a still-reserved wallet amount at most once and records immutable events. The existing `rinovyx-wallet-reservation-expiry-worker` now invokes both the legacy reservation-expiry function and the fee-checkout expiry function in bounded batches, and startup readiness fails closed unless the dedicated non-superuser financial-worker identity can execute both functions.

The staged handler contains response validation for a reservation receipt, but the hard-disabled feature gate prevents it from reaching the database function. No reservation receipt is currently issued by the live application. Wallet capture and cash collection remain unavailable.

### Acceptance gates still open

1. Execute Migration 182 in the PostgreSQL historical-upgrade and RLS integration CI suites; inspect actual role ACLs and function ownership.
2. The live PostgreSQL integration suite now creates a claimed IRR storefront order, provisions an internal credit grant with a balanced platform journal, verifies the server quote, runs two concurrent identical reservation attempts, and checks the exact split, wallet balance, immutable events, no redemption, no synthetic deposit verification and denied application privileges. Add explicit expiry-race/rollback coverage next.
3. Build the separately governed manual cash-remainder declaration and MFA finance-review path without changing the legacy full-fee validator.
4. Implement one atomic finalization transaction: wallet capture + matching immutable wallet ledger entry + balanced platform journal + cash-remainder recognition, with total recognized platform revenue exactly equal to the frozen gross fee.
5. Define and test post-finalization legal refund remedies and the corresponding compensating entries; never substitute non-cash credit for a legally required refund.
6. Update seller-confirmation eligibility to accept the completed fee-checkout aggregate without fabricating a `deposit_verified` event; preserve legacy full-cash behavior.
7. Keep all capture, finance-verification and real-money operations disabled until the complete integration and independent security/accounting review pass.

## Implementation status — Migration 183 cash-remainder declaration and review foundation

Migration 183 adds a separate buyer fee cash-declaration aggregate and append-only event history. It is bound to the immutable fee-checkout identity and amount split:

- The buyer cannot submit an amount. The declaration amount, currency and exponent are copied from the server-created checkout's immutable cash remainder.
- Each declaration is bound to checkout, tenant, order and authenticated buyer; attempt numbers and idempotency keys are unique and replayed requests must match the original transfer reference and evidence reference/digest.
- The buyer can submit only a transfer reference; it is an unverified claim, not proof of receipt. Client-supplied evidence-object references and URLs are not accepted. Finance must independently reconcile the receiving-account record and preserve the review actor and reason; a governed private evidence-upload workflow remains a separate future requirement.
- Finance review records the reviewer identity and mandatory review reason. The reviewer must be a different user from the buyer and must hold the relevant active platform permission. The SQL security-definer functions independently recheck platform_check_permission; the API review handlers additionally use the existing fresh-MFA transaction guard.
- A rejection is retained as an immutable attempt and returns the checkout to created or wallet_reserved, allowing a new declaration attempt while preserving the previous record.
- Direct application table access is revoked. Only narrowly scoped security-definer functions are executable by infinyx_app; buyer and finance API routes are currently hard-disabled.
- No wallet ledger redemption, platform revenue journal, legacy deposit_verified, or platform_share_recognized event is written by declaration or review.

Added API contracts:
- POST /buyer/fee-checkouts/:checkoutId/cash-declarations
- GET /finance/buyer-fee-cash-declarations
- POST /finance/buyer-fee-cash-declarations/:declarationId/verify
- POST /finance/buyer-fee-cash-declarations/:declarationId/reject

The finance handlers use platform.finance.payment.read, platform.finance.payment.verify, and platform.finance.payment.reject; verify/reject are protected by the existing fresh-MFA gate. These routes intentionally return unavailable while the feature flag remains false.

PostgreSQL integration coverage now exercises a claimed IRR order with a partial wallet reservation, server-derived cash remainder declaration, idempotent buyer retry through the app role, denial of an unauthorized buyer-side finance review, separate least-privilege verifier and rejection-reviewer roles, mandatory review reason, `cash_fee_verified` transition, rejection followed by a second declaration attempt, and immutable attempt history. Migration/API source tests cover evidence integrity, lock order, database-enforced permissions, direct-table denial and fail-closed routing.

## Implementation status — Migration 184 atomic capture and split accounting

Migration 184 adds the capture primitive and a platform-global double-entry journal for the manually verified cash remainder:

- The wallet-funded component W is captured from the existing reservation exactly once. It creates one `credit_redeemed` ledger entry and the existing wallet journal posts debit to buyer wallet-credit liability and credit to platform fee revenue.
- The cash-funded component C is posted to a separate platform fee cash journal: debit `PLATFORM_FEE_CASH_CLEARING`, credit `PLATFORM_FEE_REVENUE`. This is an internal accounting record for manual finance verification, not a bank or PSP integration.
- A deferred completion constraint prevents a checkout from remaining `completed` unless the wallet journal is exactly W, the cash journal is exactly C, and W + C equals the immutable gross fee F. The cash journal itself must balance exactly and reference the same completed checkout event.
- Capture rechecks the buyer's order claim, storefront origin, draft status, cancellation state and absence of legacy `deposit_verified`; it then locks order, checkout, reservation and wallet in a consistent order.
- The generic wallet-reservation expiry worker now excludes reservations attached to fee checkouts. The checkout-aware expiry worker handles only `created` and `wallet_reserved`; declared or verified cash checkouts retain their reservation until capture or a separately governed refund/reconciliation decision.
- Application EXECUTE is explicitly withheld for buyer declaration, finance review, finance queue and capture SQL functions. The new capture API route exists but is hard-disabled. This prevents a direct app-role call from bypassing the unfinished refund and seller-confirmation lifecycle.

The PostgreSQL integration test now exercises the partial split (W=2,500 IRR, C=4,500 IRR), exact 7,000 IRR revenue across the two journals, idempotent capture, and the full-cash case (W=0, C=7,000 IRR). It also moves a declared reservation past its original expiry and confirms that the generic expiry worker does not release it during finance review.

**New test coverage added, awaiting exact-head CI:** full-wallet W=F capture (7,000 IRR) with zero cash declaration/journal and exactly one wallet redemption; reservation expiry must be positive, bounded to one hour and approximately 15 minutes from creation; and a fresh function timestamp is taken immediately before reservation creation to avoid stale expiry calculations. The partial split and cash-only paths remain covered as described above.

Migration 185 adds the seller acceptance bridge. The seller order-confirmation path now uses a controlled security-definer gate instead of reading fee-checkout tables directly. In the same order transaction, after the fee checkout is completed and before the canonical order-confirmation transition, the seller acceptance function appends the seller's acceptance event; a database trigger requires this evidence before confirmation. The existing delivery-notice and buyer-response workflow then proceeds through operational `seller_accepted`, `delivered`, and `buyer_receipt_confirmed` events. No `deposit_verified` or `platform_share_recognized` event is fabricated, and the two-hour delivery workflow does not recognize revenue a second time. A completed checkout remains active to prevent a second fee charge; seller cancellation is blocked until a lawful refund path is available. An end-to-end PostgreSQL test now covers the full-wallet capture and seller/delivery lifecycle; exact-head CI is pending.

Migration 186 adds a bounded reconciliation timeout for a buyer-declared cash remainder: after 24 hours without finance review, the checkout moves to `exception` and remains visible in the pending finance queue. The worker deliberately retains any reserved wallet credit; it does not verify or reject the declaration, release credit, refund cash, or recognize revenue. Finance can still verify or reject the pending declaration from the exception state, with the actual prior state preserved in the immutable event log. This is an operational review deadline, not a payment deadline or an automatic adverse decision.

The legacy manual refund functions are intentionally not reused for a completed fee checkout: they are bound to the legacy deposit snapshot and full-deposit amount, while this checkout has an immutable split between wallet credit and cash remainder. A compliant fee-checkout refund must be a separate, case-bound workflow with two non-interchangeable legs: (1) any legally refundable cash-funded amount returned through the lawful original payment method with independently reviewed evidence; and (2) any wallet-funded amount restored only through a separately authorized compensating wallet/journal entry when the buyer's explicit election and applicable policy permit it. Neither leg may be substituted for the other, and no refund may be marked complete until all required legs reconcile exactly to the approved remedy. No automatic transfer, bank API, PSP integration, or cash-to-wallet conversion is implied. Seller cancellation remains blocked while this case is unresolved.

**Still not implemented:** the separate legal refund workflow for a completed split-tender fee checkout. It must restore/reverse the consumed wallet component only under an explicitly approved buyer remedy and return any legally refundable cash-funded component through the lawful original-payment method. Migration 186 has implemented the 24-hour stale-declaration reconciliation hold; this is not a refund, auto-rejection, or automatic reservation release. All buyer/finance mutation routes and app-role SQL execution remain disabled. No merge, deployment, Neon migration, or real-money operation has occurred.
