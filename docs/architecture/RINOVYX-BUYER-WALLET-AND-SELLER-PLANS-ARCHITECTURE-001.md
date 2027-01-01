# RINOVYX — Buyer Wallet & Seller Plans Architecture

**Document ID:** RINOVYX-WALLET-PLANS-ARCH-001  
**Revision:** 0.1.0  
**Status:** Architecture baseline — design only; implementation and activation gates remain open  
**Target market:** Iran (V1)  
**Related:** FIN-002, RINOVYX-PLAN-ENTITLEMENT-MATRIX-001, RINOVYX-SUBSCRIPTION-BILLING-CONTRACT-001, RINOVYX-V1-MANUAL-REFUND-GOVERNANCE-DESIGN-001, RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001

> This document defines the target architecture. It does not create database migrations, activate subscriptions, issue wallet credit, collect subscription payments, execute refunds, connect a PSP/bank, merge, or deploy. Existing V1 behavior remains unchanged until implementation, tests, legal/accounting review and explicit release approval are complete.

## 1. Product decisions

### 1.1 Buyer wallet — accepted product direction

Every registered buyer has one platform-level RINOVYX wallet, independent of any seller/store tenant. The wallet is usable across all participating sellers in the RINOVYX marketplace.

The wallet is a **non-transferable platform-fee credit account**, not a bank account, deposit account, seller balance, payment instrument or cash custody facility. It exists to preserve eligible RINOVYX service-fee refunds as reusable purchasing power inside the marketplace.

Primary use case:
1. A buyer pays the RINOVYX platform fee for an order.
2. A seller non-delivery or another legally/contractually eligible case is reviewed and approved.
3. The buyer is offered the legally permitted remedy. If the buyer freely elects platform credit where lawful, RINOVYX posts the approved amount to the buyer wallet.
4. The buyer may apply some or all of that credit to the RINOVYX fee on a later order from any seller.
5. The seller's merchandise balance remains a direct buyer-to-seller matter and never enters the wallet.

**Cash-refund rights are never replaced or waived by wallet credit.** Wallet credit must not be forced as the only remedy. Where law, payment method rules, contract or the buyer's valid choice requires return to the original payment method, the existing governed refund path remains available. Do not present wallet credit as equivalent to cash or as a way to avoid statutory refund obligations.

### 1.2 Seller financial account — explicitly not required

RINOVYX will not create a seller wallet, seller balance, seller receivable, seller payout account or seller settlement ledger for the 93% merchandise remainder. That amount is paid directly by the buyer to the seller and is outside RINOVYX custody and accounting.

Seller commercial growth is handled by **plans/subscriptions and optional feature add-ons**, not a wallet:
- A seller may have a free baseline account/store.
- Future paid plans can unlock independently implemented seller capabilities and measured capacity.
- A seller subscription invoice/payment record is a commercial billing record, not a balance held for the seller.
- Subscription refunds, credits or billing adjustments belong to the subscription billing domain and must not be mixed with buyer wallet credit or commission revenue.

### 1.3 Commission and seller plan separation

The 7% platform fee policy is independent of seller plan. A plan upgrade must not automatically reduce, waive, defer or otherwise change the 7% fee. Any future commission exception requires its own separately versioned agreement and approval workflow.

## 2. Bounded context and ownership

| Context | Aggregate / owner | Responsibility | Must not own |
|---|---|---|---|
| Buyer Wallet | BuyerWallet (platform scope) | Credit grants, reservations, redemption, balance and wallet audit | Seller proceeds, bank account, order delivery decision |
| Buyer Refund Remedy | Order case + refund remedy | Eligibility, evidence, human decision, buyer remedy election | Wallet balance calculation or direct journal editing |
| Platform Accounting | Double-entry ledger | Recognize fee, reverse eligible fee, recognize wallet liability, redeem wallet liability | UI state or seller-direct 93% |
| Order & Marketplace | Order / seller / buyer | Order lifecycle, seller delivery notice, buyer response/objection | Deciding financial refund by UI or AI |
| Seller Subscription | StoreSubscription | Plan selection, invoice, payment reconciliation, entitlement snapshots | Buyer wallet, commission ledger, seller payout |
| Entitlements | Store-scoped snapshot | Server-side authorization for paid seller features | Trusting client plan labels |
| Rina / Growth | Marketing capabilities | Suggest opportunities and usage under approved limits | Issuing wallet credit, changing plans or approving refunds |

The buyer wallet is platform-global and buyer-owned. It must not be tenant-scoped to the seller whose order caused the credit. Every API still derives buyer identity from the authenticated account and applies object-level authorization.

## 3. Buyer wallet domain model

### 3.1 Proposed logical records

These are logical schema contracts, not claims that tables currently exist.

- `rinovyx_buyer_wallets`: one wallet per stable buyer principal; status, canonical currency, version and timestamps.
- `rinovyx_buyer_wallet_ledger_entries`: immutable credit/debit entries with unique business event identity, entry type, signed amount, currency, source reference, actor, reason code, policy version and creation time.
- `rinovyx_buyer_wallet_reservations`: short-lived/explicit reservation against a specific new-order fee quote; state, amount, order/quote reference, idempotency key and expiry.
- `rinovyx_buyer_wallet_remedy_elections`: buyer's informed choice between available lawful remedies, tied to the reviewed case and policy version.
- `rinovyx_buyer_wallet_audit_events`: append-only security and administrative audit, including freeze/unfreeze and privileged correction decisions.

The ledger is the financial source of truth. A cached balance or wallet summary is a rebuildable projection, never the authoritative record.

### 3.2 Entry types

Minimum typed events:
- `refund_credit_granted`: approved wallet credit from an eligible RINOVYX fee reversal.
- `fee_credit_reserved`: credit temporarily reserved for a specific order fee quote.
- `fee_credit_reservation_released`: reservation released after cancellation, expiry or failed checkout.
- `fee_credit_redeemed`: reserved credit captured against the RINOVYX fee for a verified new order.
- `administrative_adjustment`: tightly controlled correction with reason, case reference, dual evidence and privileged audit; no silent balance edit.
- `wallet_frozen` / `wallet_unfrozen`: security/abuse controls; these are status events, not money entries.

No arbitrary buyer top-up, peer-to-peer transfer, cash withdrawal or seller payout is in the initial scope.

### 3.3 Balance and currency

- Store amounts as integer minor units; never use floating point.
- Use ISO currency code and currency exponent as canonical values. For the Iran-first release, preserve an explicit IRR canonical amount and a separate toman display conversion snapshot/rule. Do not mix rial and toman integer values in one column.
- One wallet has one currency. Cross-currency conversion is out of scope until a separately designed and approved multi-currency product exists.
- Available balance = posted credit entries − posted debit entries − active reservations, calculated under a consistent wallet lock/version.
- Credit does not expire by product policy and is not transferable. This does not remove any legal right to a cash refund or other remedy.
- Negative available balance is forbidden. Corrections are compensating entries; original entries are never edited/deleted.

### 3.4 Grant eligibility and buyer consent

Wallet credit may only be granted after:
1. A trusted, immutable original fee/deposit receipt and revenue-recognition reference exists.
2. An authorized order-case/refund decision establishes eligibility under a versioned policy.
3. The amount is derived server-side from the original immutable order/fee snapshot.
4. The buyer is presented with the available remedies and makes an explicit, recorded, non-preselected election where wallet credit is legally available.
5. The wallet service receives a signed/internal trusted command with a unique case/remedy idempotency key.
6. The wallet grant and corresponding accounting entries commit atomically, or via a transactional outbox with deduplicated processing and a visible pending state.

No AI agent, seller, buyer-submitted form, client-side event, delivery timeout, seller declaration or mere complaint can directly grant wallet credit.

### 3.5 Refund and wallet accounting

The wallet is a liability until redeemed. Issuing credit is not a second payment to the buyer and must not be counted as new fee revenue.

At a high level, after an eligible recognized platform fee is reversed into wallet credit:
- Debit: platform fee revenue reversal / contra-revenue (or the approved equivalent account mapping).
- Credit: buyer wallet credit liability.

When the buyer applies credit to a new platform fee:
- Debit: buyer wallet credit liability.
- Credit: platform fee revenue for the new order, limited to the captured wallet amount.
- Any remaining fee due is paid through the independently approved payment method and reconciled as a separate payment component.

The accounting owner must verify the exact account mapping against the current chart of accounts, currency rules, tax treatment and statutory accounting before migration. Never post a wallet grant without the linked original fee reversal and balanced journal. Never recognize the same fee twice.

### 3.6 Redemption protocol

For a new order:
1. Server calculates the exact RINOVYX fee from the immutable order quote and current fee-policy version.
2. Buyer chooses a wallet amount up to the available balance and fee due.
3. Wallet service reserves the amount with a unique idempotency key and order/quote binding.
4. Checkout/payment orchestration obtains the remainder, if any, through the separately approved method.
5. Only after the order reaches the defined paid/verified state does the wallet capture the reservation as `fee_credit_redeemed`.
6. If the order fails, is cancelled before capture or the payment outcome is unresolved, release/hold the reservation according to a deterministic state machine. UNKNOWN_OUTCOME must not cause either a duplicate debit or an automatic release that permits double spending.
7. Order creation, fee payment evidence, wallet capture and journal posting must be atomic or coordinated by a durable idempotent outbox/saga with reconciliation.

Wallet credit can cover up to 100% of the RINOVYX fee if the fee policy and checkout design allow it. It cannot pay the seller's merchandise balance, shipping, packaging or other seller-defined charges.

### 3.7 Concurrency, abuse and security invariants

- Lock the wallet row or use a serializable/version-fenced reservation protocol for concurrent checkouts.
- Unique constraints prevent duplicate refund grants, duplicate reservation captures and duplicate redemption for the same source event.
- A wallet reservation cannot be applied to another buyer, another order or another fee quote.
- Enforce wallet ownership on every read/write; no buyer can enumerate another buyer's wallet or ledger.
- RLS and application authorization are both required; a public order reference is not wallet authorization.
- Wallet credit is non-transferable, non-expiring and non-cash by default, subject to mandatory legal cash-refund rights.
- Freeze suspicious wallets without deleting entries; freeze decisions require reason and audit.
- Do not expose private bank evidence, internal fraud signals or another buyer's data in wallet history.
- Logs contain opaque IDs and safe metadata only; no bank credentials or sensitive payment data.
- Reconciliation compares wallet liability subledger to the general ledger and flags any imbalance; manual correction is never a direct balance overwrite.

## 4. Buyer experience and lifecycle

Wallet should be visible in the buyer account after registration, including a zero balance. It must not imply that the account has stored cash.

Required UI states:
- Available credit and currency/display denomination.
- Pending credit (case approved but posting/reconciliation not complete).
- Reserved credit (tied to an in-progress order).
- Available transaction history with date, amount, status and plain-language reason.
- Fee checkout selector: use all, use part, or do not use wallet.
- Clear explanation that credit applies only to RINOVYX platform fees, not seller product price or delivery charges.
- Link to the original order/case for every grant and redemption.
- Remedy explanation that cash refund rights are not waived by choosing wallet credit.

Suggested Persian labels:
- `کیف پول خریدار`
- `اعتبار قابل استفاده`
- `اعتبار در انتظار ثبت`
- `اعتبار رزروشده برای خرید`
- `سوابق اعتبار`

Do not label it simply as a bank balance or promise cash withdrawal unless the legally approved product actually supports it.

## 5. Seller plans and subscriptions

### 5.1 Product model

Seller monetization uses a store-scoped subscription, not a seller wallet. The existing six-tier plan identity in `src/subscriptions/plan-catalog.ts` and the current entitlement matrix are the baseline source of plan identities. The current catalog code deliberately leaves every plan unpublished and non-purchasable; this architecture does not activate or alter that state.

V1 remains on the existing free seller baseline. Paid plans are a future release and must not block current seller onboarding, basic store presence or the ten-store pilot. Do not activate mandatory subscription billing for V1.

### 5.2 Plan packaging

Use the existing catalog identities:
- Free
- Base
- Professional
- Commercial
- Enterprise
- Special

Do not revive superseded Basic/Pro/Business price tables or discount proposals from older FIN-002 drafts. Existing product-capacity bands in the canonical entitlement matrix are design baselines only; they are not permission to publish prices or promise unimplemented features.

Future plan differentiation should use three independent dimensions:
1. **Capacity:** active products, team seats, stores/workspaces, media/storage and other measurable quotas, each with a precise unit and enforcement rule.
2. **Capabilities:** advanced analytics, export/import, team roles, saved views, CRM extensions, automation limits and approved Rina tools — only after each capability is implemented and security-reviewed.
3. **Service level:** support and onboarding commitments only where RINOVYX can operationally deliver them.

No plan should promise a feature solely because it appears in a marketing matrix. The server must enforce immutable, versioned entitlement snapshots at every protected API operation.

### 5.3 Commercial and billing boundaries

- Plan price, currency, billing interval, tax display, entitlement-set version and effective window are immutable invoice snapshots.
- No plan price, discount, trial, quota or feature assignment is invented by this architecture.
- Do not enable free trials, auto-renewal, proration or recurring collection without explicit policy and legal review.
- Unknown payment outcome cannot activate a paid entitlement or trigger a duplicate charge.
- Downgrade takes effect according to an approved prospective policy; existing seller data is retained.
- Expiry restricts only paid capabilities according to a published recovery/export policy; it must not delete seller data or block access to legally necessary records.
- Subscription billing, buyer wallet and commission revenue are separate ledgers/contexts.
- Subscription refund/credit must not be posted to the buyer wallet unless the customer is the same buyer principal and a separately approved product rule explicitly permits it; default is no cross-domain posting.

### 5.4 Seller plan recommendations (not yet approved entitlements)

The following is a product research proposal, not a committed feature matrix:

| Tier | Intended customer | Potential differentiation |
|---|---|---|
| Free | New/small seller | Basic store, product and order operations |
| Base | Growing seller | Higher product capacity and essential reporting |
| Professional | Active seller | Advanced reporting, CSV operations and richer CRM workflows |
| Commercial | High-volume seller | Team roles, multi-workspace controls and operational analytics |
| Enterprise | Large operation | Custom capacity, onboarding and negotiated support |
| Special | Exceptional scale | Individually scoped contract and capabilities |

The actual quotas, feature inclusion, price and support SLA require usage evidence, unit-cost analysis and separate Founder approval. The 7% platform fee remains independent of tier.

## 6. API and application-service boundaries

Proposed buyer routes (names illustrative; final route conventions must match the existing API):
- `GET /api/buyer/wallet`: summary for authenticated buyer.
- `GET /api/buyer/wallet/entries`: paginated transaction history.
- `POST /api/buyer/wallet/reservations`: reserve credit for a server-issued fee quote.
- Internal trusted command: grant credit from an approved refund-remedy decision.
- Internal trusted command: capture/release reservation from verified order/payment state.

Proposed application services:
- `BuyerWalletQueryService`
- `BuyerWalletGrantService`
- `BuyerWalletReservationService`
- `BuyerWalletReconciliationService`

Do not expose a public endpoint that accepts arbitrary wallet amount, credit grant, balance adjustment, source order ID without server authorization, or arbitrary ledger entry type.

Seller subscription routes/services must reuse the existing subscription domain and server-side entitlement services. They must not call wallet services.

## 7. Implementation sequence

1. **Policy and accounting closure:** define buyer remedy election, refund eligibility for non-delivery and post-settlement cases, cash-refund fallback, ledger account mapping, legal terms and payment-provider constraints.
2. **Schema and RLS:** add wallet aggregate, immutable entries, reservations, remedy election and audit schema; define buyer-principal mapping and least-privilege database functions.
3. **Core domain:** implement pure state transitions, amount/currency rules, idempotency, reservation concurrency and error handling.
4. **Accounting integration:** link original fee reversal to wallet liability creation and wallet redemption to new fee revenue; reconcile subledger to general ledger.
5. **API composition:** authenticated buyer reads and controlled commands; no direct client write access to ledger.
6. **Buyer UI:** zero-balance wallet, history, pending/reserved states and partial/full fee application.
7. **Seller plan alignment:** reconcile current six-tier catalog and entitlement matrix; do not activate paid billing during V1.
8. **Testing and assurance:** PostgreSQL/RLS, property-based ledger tests, concurrent double-spend tests, idempotent retries, crash/recovery, order/payment saga, accessibility/RTL browser E2E, accounting reconciliation and independent security review.
9. **Release gates:** legal/accounting sign-off, payment provider constraints, exact-head CI, controlled staging evidence and separate Founder release authorization.

## 8. Required acceptance tests

### Buyer wallet
- One wallet per buyer principal; no seller tenant can own or read it.
- A buyer cannot read or mutate another buyer wallet by changing IDs.
- Duplicate refund decision/event grants credit exactly once.
- Grant amount and currency always match the original eligible platform-fee snapshot.
- Ineligible delivery timeout, seller assertion, buyer complaint or AI output cannot grant credit.
- Wallet credit election is explicit and does not waive cash-refund rights.
- Two concurrent checkouts cannot reserve/spend the same credit twice.
- Partial redemption, full redemption, reservation expiry, cancellation and UNKNOWN_OUTCOME reconcile deterministically.
- A wallet cannot pay merchandise, shipping or seller-defined charges.
- Ledger entries are immutable; corrections append compensating entries.
- Wallet liability subledger equals the corresponding general-ledger control balance.
- Freeze/unfreeze and privileged correction require authorized, audited operations.
- Zero balance and no-credit states are rendered clearly in Persian RTL.

### Seller plans
- All current plan entries remain non-purchasable until explicit publication prerequisites are met.
- Free V1 seller workflows remain available regardless of future paid-plan state.
- Client-supplied plan code/features never grant entitlements.
- Entitlement checks are store-scoped and server-side.
- Subscription payment failure/unknown outcome cannot grant paid access.
- Plan changes cannot alter the 7% commission agreement.
- Expiry/downgrade retains seller data and legal records.
- Subscription invoice/refund events never mutate buyer wallet or commission journals.

## 9. Open decisions before implementation

1. Confirm the exact legal and payment-provider classification of non-expiring platform-fee credit in Iran.
2. Define when non-delivery is sufficiently evidenced and who may approve the remedy.
3. Confirm whether the buyer may choose wallet credit instead of cash refund in each case and how that choice is captured.
4. Approve accounting account codes and tax treatment for wallet liability, redemption and revenue reversal.
5. Confirm canonical buyer principal identity across guest-to-registered conversion, account merges and account closure.
6. Determine retention, privacy, dormant-account and deceased/closed-account handling without silently expiring credit.
7. Approve the future seller feature/price matrix from real pilot usage and cost data.
8. Decide whether future seller add-ons are subscription-bundled or separately invoiced; do not create a seller stored-value balance.

## 10. Explicit non-authorization

This architecture does not authorize or claim:
- Any wallet migration, table, API, UI or live credit balance has been implemented.
- Any wallet credit has been issued or redeemed.
- Any cash refund has been replaced by platform credit.
- Any seller subscription has been activated, priced, published or charged.
- Any PSP, bank API, recurring billing or automatic transfer is connected.
- Any change to the 7% fee, seller-direct 93%, order deadlines or seller commercial autonomy.
- Any merge, production migration, payment collection or deployment.

**Decision summary:** Build one buyer-owned, marketplace-wide, append-only fee-credit wallet with explicit remedy choice and cash-refund safeguards. Do not build a seller wallet. Use the existing store-scoped subscription/entitlement architecture for future seller plans, while keeping the V1 free seller baseline and 7% fee independent.
