# RINOVYX Buyer Growth & Loyalty — Product and Engineering Blueprint

**Status:** Approved product direction; staged design, not enabled for live rewards.
**Owner scope:** RINOVYX platform-level buyer experience. This is not a seller wallet, seller-funded discount engine, payment product, or external loyalty provider.
**Primary outcome:** Increase meaningful repeat purchases, buyer retention, and cross-seller marketplace discovery without compromising buyer choice, legal refund rights, or platform accounting integrity.

## 1. Product thesis

RINOVYX should become a marketplace buyers have a reason to return to, not merely a collection of independent seller storefronts. The buyer relationship belongs to the marketplace account and follows the buyer across participating sellers.

The buyer growth system is composed of five coordinated capabilities:

1. **Buyer credit wallet:** non-cash, non-transferable, non-expiring RINOVYX fee credit, usable against eligible RINOVYX platform fees across sellers.
2. **Marketplace discovery:** personalized, explainable discovery of products and sellers beyond the storefront that first acquired the buyer.
3. **Loyalty status:** transparent status tiers derived from verified marketplace activity, initially offering non-cash recognition and product-experience benefits rather than a second points currency.
4. **Referral program:** invite-based acquisition with rewards only after a genuine qualifying purchase, subject to fraud controls and published terms.
5. **Post-purchase lifecycle:** order follow-up, buyer-controlled reviews, saved items, restock/price alerts, relevant recommendations, and preference controls.

These capabilities must share one buyer identity, consent model, event vocabulary, and measurement framework. They must not create parallel or inconsistent balances.

## 2. Wallet and rewards boundaries

The existing buyer wallet remains the only monetary-value-like internal credit ledger. It is platform-wide and may offset only RINOVYX platform fees. It cannot pay product price, seller proceeds, shipping, taxes, or seller-defined charges.

The current wallet schema and journal support approved fee-remedy credit and controlled corrections. They do **not** yet provide a fully governed promotional-reward accounting source. Do not label referral, campaign, birthday, engagement, or loyalty incentives as \`platform_fee_refund\`; those are not refunds.

Before any promotional credit is issued, a forward-only migration and independently tested posting workflow must add:
- Explicit reward source types (for example \`referral_reward\`, \`campaign_reward\`, \`loyalty_reward\`) and immutable source references.
- Dedicated platform promotion expense accounts, separate from fee-remedy expense.
- Campaign authorization, budget reservation, per-buyer and global caps, policy version, approval provenance, and idempotency.
- Atomic creation of the wallet ledger entry and balanced platform journal in one transaction.
- Reversal by compensating entries only; never edit or delete historical ledger or journal rows.
- Fraud/risk holds and a manual review path that cannot silently confiscate a buyer's lawful refund rights.

A promotional reward is a platform-funded fee credit, not a cash refund. It is non-cash, non-transferable, non-expiring, and usable only for eligible RINOVYX platform fees. No top-up, cash-out, peer transfer, external wallet, bank connection, or seller payout is introduced.

Do not force a buyer to accept wallet credit instead of a legally required refund to the original payment method. An existing or pending cash refund must remain mutually exclusive with a credit grant for the same underlying fee amount. Partial remedies require explicit policy and accounting treatment; do not silently mix remedies.

## 3. Buyer identity and checkout eligibility

The public storefront currently supports guest order intent. A guest order must not spend wallet credit and must not earn an account-level reward until secure ownership is established.

For wallet redemption:
- Require an authenticated buyer principal.
- Require the order to be immutably linked to that same buyer using the existing secure order-claim mechanism where applicable.
- Derive buyer identity only from the authenticated server-side principal, never from request JSON, phone, email, cookies, or seller customer records.
- Compute the fee quote on the server and bind the reservation to buyer, order, exact quote digest, currency and amount.
- Reserve atomically; capture only for that same order and quote; release idempotently on failure/cancellation.
- Prevent double spending under concurrent checkout attempts.
- If the wallet covers only part of the platform fee, the remaining fee follows the existing approved payment process.
- If it covers the full fee, record fee satisfaction by wallet credit without fabricating a bank transfer, deposit verification, or external payment event.
- Keep guest checkout available without wallet benefits until the order is securely claimed; do not degrade the guest path or silently create a wallet for an unverified person.

The current storefront fee is a 7% RINOVYX platform fee. The remaining 93% of product price is paid directly by buyer to seller. Wallet credit can offset only the 7% platform fee and never the seller's 93%.

## 4. Marketplace discovery and personalization

The buyer should be able to move from one seller's storefront into a wider marketplace experience and discover alternatives from other sellers.

Initial ranking signals may include:
- Explicit saved categories, product interests, and followed sellers.
- Recent product views and searches, with clear preference controls.
- Availability and freshness of product information.
- Verified quality signals, with safeguards against review manipulation.
- Relevance to the current query and the buyer's stated needs.

Requirements:
- Show why an item or seller is recommended (for example, matching category, saved interest, or similar product).
- Provide controls to hide, dismiss, mute, or reset personalization signals.
- Do not infer sensitive traits or use sensitive personal data for targeting.
- Do not expose one seller's private customer data to another seller.
- Clearly label paid placements if introduced later; payment must not masquerade as organic relevance.
- Keep seller-set prices, discounts, shipping, packaging, delivery, and commercial terms under seller control.
- Do not promise stock, discounts, or delivery conditions that the seller has not confirmed.

## 5. Loyalty status without a confusing second currency

For the first release, use transparent status tiers computed from verified events rather than introducing a second points balance.

Illustrative tiers (names and thresholds are configurable and must be validated before launch):
- **آشنا:** account created and basic marketplace onboarding completed.
- **فعال:** qualifying completed marketplace activity.
- **همراه:** repeated qualifying purchases across time.
- **ویژه:** sustained, verified engagement and repeat purchases.

Status qualification must not depend solely on spend volume. It can consider verified completed orders, distinct purchase periods, and genuine cross-seller discovery, while excluding cancelled, refunded, fraudulent, test, or disputed-unresolved transactions.

Possible benefits are non-cash and must be funded/approved:
- More useful discovery and saved-search conveniences.
- Priority access to optional product information or platform support where operationally available.
- Transparent platform-funded fee-credit campaigns, only after promotional accounting is implemented.
- Buyer education, order organization, and personalization controls.

Do not invent guaranteed seller discounts or shipping benefits. Do not expire wallet credit or create artificial countdown pressure.

## 6. Referral program

A referral code/proof may attribute an acquisition, but attribution alone is not a reward.

A reward can become eligible only after a referred buyer completes a qualifying transaction under published terms and fraud review. Signup-only rewards are discouraged because they are easy to abuse.

Minimum safeguards:
- One qualifying reward per referral relationship and policy version.
- Idempotent attribution and reward issuance.
- Self-referral and circular-referral detection.
- Rate limits and global/per-account campaign caps.
- Risk signals such as repeated device/network/payment patterns may trigger review but must not be sole proof of fraud.
- No reward for cancelled, refunded, test, duplicate, or fraudulent orders.
- Clear explanation to both inviter and invitee of eligibility and reward timing.
- A manual appeal/review path for false positives.
- Rewards must be platform-budgeted promotional fee credits, not seller money or cash.

The existing referral attribution mechanism is attribution evidence only; it must not be treated as proof that a reward is authorized or payable.

## 7. Post-purchase lifecycle

Provide buyer-controlled tools that make the marketplace useful between purchases:
- Saved products and sellers.
- Saved searches and optional restock/price notifications.
- Order history and clear order-status explanations.
- Buyer confirmation, objection and case follow-up.
- Reviews only when eligible under the existing verified-order rules.
- Relevant alternative sellers and similar products after an unsatisfactory discovery or purchase.
- Notification preferences, quiet controls, and opt-out.

Do not send unsolicited marketing messages through channels without valid consent and an approved provider. No automatic Instagram direct messages or unauthorized scraping is part of this design.

## 8. Event and data architecture

Use a versioned, append-only platform event vocabulary for growth measurement. Suggested events:
- \`buyer_account_verified\`
- \`buyer_order_claimed\`
- \`product_viewed\` (only where permitted by consent and retention policy)
- \`product_saved\` / \`product_unsaved\`
- \`seller_followed\` / \`seller_unfollowed\`
- \`search_saved\`
- \`order_created\`
- \`platform_fee_verified\`
- \`order_completed\`
- \`order_cancelled\`
- \`refund_initiated\` / \`refund_completed\`
- \`buyer_review_submitted\`
- \`referral_attributed\`
- \`referral_reward_approved\`
- \`wallet_credit_granted\`
- \`wallet_credit_reserved\`
- \`wallet_credit_redeemed\`
- \`wallet_credit_released\`

Separate operational facts from inferred analytics. Financial events must come from authoritative database transactions, not browser analytics. Avoid storing raw contact data or sensitive values in analytics events. Apply retention, access control, consent, and deletion policies.

## 9. Metrics and experiment guardrails

Primary metrics:
- 30/60/90-day repeat-purchase rate.
- Buyer retention by first-purchase cohort.
- Cross-seller discovery-to-purchase conversion.
- Share of buyers purchasing from more than one seller.
- Incremental platform fee revenue net of promotional-credit expense.
- Wallet credit redemption and outstanding liability.
- Referral conversion and incremental acquisition cost.

Guardrail metrics:
- Refund and valid-objection rates.
- Fraud/abuse and false-positive rates.
- Buyer complaints and notification opt-outs.
- Seller concentration and fairness of organic discovery.
- Checkout abandonment and page performance.
- Accounting reconciliation exceptions.

Run controlled experiments with holdout groups. Do not treat raw clicks, app opens, or wallet-credit issuance as success if incremental completed purchases and contribution economics do not improve.

## 10. Phased implementation plan

### Phase A — Financial correctness (current priority)
1. Finish platform wallet accounting review and tests.
2. Preserve cash-refund legal path; keep credit election disabled until the remedy exception is audited.
3. Integrate buyer identity with the real order lifecycle.
4. Implement database-backed reservation/capture/release with quote binding and concurrency tests.
5. Ensure wallet redemption is a fee-offset event and cannot double-recognize the same 7% fee as a cash deposit.
6. Reconcile wallet ledger, platform journal, and order fee state.

### Phase B — Buyer experience foundation
1. Authenticated buyer profile and preference controls.
2. Saved products/sellers and cross-seller discovery.
3. Wallet explanation, history, offer display, and checkout disclosure.
4. Post-purchase status and review experience.

### Phase C — Loyalty and acquisition
1. Read-only computed loyalty status.
2. Referral attribution quality and anti-abuse review.
3. Promotional reward campaign schema, budgets, expense accounts, approvals, and posting.
4. Limited, capped pilot only after legal/accounting/security sign-off.

### Phase D — Intelligent growth
1. Explainable recommendations and saved-search alerts.
2. Cohort analytics and controlled experiments.
3. Personalized lifecycle journeys with explicit consent and opt-out.
4. Continuous abuse, privacy, fairness, and unit-economics review.

## 11. Non-negotiable release gates

- No migration to production, merge, or deployment is implied by this blueprint.
- No real-money payment or external bank/payment integration is added for the wallet.
- No live promotional credit is issued before campaign authorization, budget controls, and accounting posting are implemented and independently tested.
- No guest order can spend account credit before secure account ownership is proven.
- No reward or tier may override refund rights or create misleading cash-equivalent claims.
- No seller wallet or seller payout/settlement system is introduced.
- No live marketing message is sent without valid consent and an approved channel.
- All financial changes require append-only evidence, idempotency, balanced journals, and reconciliation tests.


## 12. Absolute wallet isolation boundary (binding)

The buyer credit wallet is a closed internal RINOVYX subledger. It has no banking or external payment connectivity, now or in any future loyalty phase. Wallet code, database functions, API routes, background jobs and UI must never connect to, call, authenticate with, or exchange credentials/tokens with a bank, payment gateway, PSP, external wallet, or payment aggregator. They must not initiate or receive payment-provider webhooks, transfers, deposits, withdrawals, settlements, or cash-outs, and must not store card, bank-account, IBAN, gateway-token, payment-instrument, or external-wallet identifiers.

The wallet's sole spending action is to apply existing internal RINOVYX credit against an eligible RINOVYX platform fee. Its only financial records are its internal immutable ledger and the corresponding internal RINOVYX accounting journal. Any independently governed process for collecting a remaining fee amount is outside the wallet boundary; the wallet does not connect to or control that process. No bank or payment integration is a dependency or release requirement for the wallet or buyer loyalty program.


## 13. Buyer saved-item foundation — implemented in the integration branch

The buyer experience foundation now includes authenticated, buyer-owned saved products and saved storefront references across the public marketplace. The implementation uses a dedicated platform-level schema with RLS, a non-login BYPASSRLS executor role with column-level SELECT grants limited to the public catalogue fields it needs, fixed-search-path SECURITY DEFINER functions, and bounded read projections. The API derives buyer identity only from the verified session principal; clients cannot choose a buyer account. Save operations accept only currently published storefronts and currently active, in-stock public products. The read projection rechecks publication, archive, availability and stock state so unavailable or unpublished entries are not exposed. The feature stores only buyer-to-public-catalogue references and timestamps; it does not copy seller-private customer data or change seller commercial terms. The buyer-facing Persian RTL saved-items page is now implemented at `/buyer/saved-items`; the marketplace exposes save-product and follow-storefront controls, and the page supports safe rendering, cross-seller links, and buyer-initiated removal with same-origin CSRF protection. Browser E2E coverage has been added for product saving, storefront following, saved-item rendering, and removal. Exact-head CI and PostgreSQL migration/RLS integration remain the acceptance gates; do not describe the feature as production-validated until those runs pass.
