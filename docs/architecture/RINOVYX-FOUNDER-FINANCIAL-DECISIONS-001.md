# RINOVYX Founder Financial Decision Brief
**ID:** RINOVYX-FOUNDER-FIN-DECISIONS-001 | **Revision:** R0.1.0
**Status:** AMENDED — FOUNDER-APPROVED V1 FINANCIAL MODEL RECORDED 2026-12-20
**Parent:** RINOVYX-FINANCIAL-IMPLEMENTATION-BACKLOG-001.md

> This document proposes defaults for Founder review. No recommendation below is an approved commercial policy unless the Founder explicitly approves the exact decision. It does not authorize implementation, provider connection, paid testing, worker activation, billing, suspension, merge, release or deployment.


## 0. Founder-approved V1 amendment — 2026-12-20

This amendment records the Founder-approved model and supersedes conflicting recommendations below for RINOVYX V1.

1. **One flat commission rate:** exactly 7% for every seller and every product category. No category-based, per-store or individually negotiated V1 rate.
1.1 **Attribution window:** an eligible sale must have a valid, auditable RINOVYX attribution event within 30 days. A view or impression alone is not proof of purchase and cannot independently trigger commission attribution. This replaces the old campaign-only DEC-FIN-01 restriction without changing the flat 7% rate.
2. **Buyer deposit collection:** the buyer pays a deposit equal to 7% of the merchandise subtotal to the designated RINOVYX operating account. The buyer-facing label is «بیعانه ثبت سفارش»; it is not presented as a separate buyer service fee.
3. **Seller settlement:** the buyer pays the remaining merchandise amount directly to the seller. RINOVYX does not receive or transfer that remaining amount.
4. **Commission settlement:** under the versioned seller–RINOVYX agreement, the buyer deposit is applied to settle the seller's flat 7% commission only after the seller's valid delivery notice and either buyer confirmation or expiry of the founder-approved 2-hour objection window without a timely objection, subject to applicable law. A timely objection places a dispute hold. No second commission payment is collected from the seller.
5. **Unsuccessful order:** if the order is rejected, cancelled, not fulfilled, not delivered, or otherwise not completed, the entire deposit is refundable to the buyer and no final commission is earned.
6. **Calculation basis:** merchandise subtotal before seller discounts; separately identified shipping and tax are excluded. Calculate 7% once on the complete order subtotal using half-up minor-unit rounding; allocate line amounts cumulatively so they sum exactly to the order deposit.
7. **No mandatory V1 subscription:** the pilot is commission-only. No automatic subscription conversion or seller-paid remittance workflow.
8. **Recognition gate:** deposit remains a refundable liability until buyer confirmation or expiry of the 2-hour operational objection window without a timely objection, under accepted terms and applicable law, and with no open cancellation, return, complaint or dispute case. Explicit confirmation must be bound to the buyer through a verified order-specific channel. Statutory withdrawal, return, warranty and consumer-protection rights remain independent of this 2-hour window.
9. **No real-money activation yet:** legal review, buyer verification, independent bank verification, refund execution, seller contract acceptance and operational tests remain mandatory gates. The Founder-approved model does not itself authorize live payment, production migration, merge, release or deployment.

Accordingly, DEC-FIN-01 (campaign-attributed eligibility), DEC-FIN-02 (net collected amount after discount), DEC-FIN-04 (per-store rate), and DEC-FIN-05 (subscription trial lifecycle) are superseded for V1. DEC-FIN-03 is retained only insofar as it is consistent with full deposit refund on unsuccessful orders and append-only financial adjustments. Technical AI quota and idempotency controls remain separate engineering controls, not subscription policy.

## 1. Historical decisions and recommendations (superseded where conflicting)

| ID | Recommended default | Why | Decision state |
|---|---|---|---|
| DEC-FIN-01 — Commission eligibility | V0.1 commission applies only to fulfilled orders with auditable INFINYX/RINOVYX campaign attribution. Unattributed/organic sales are excluded. | Aligns the fee with demonstrable incremental contribution, limits seller disputes and matches current runtime behavior. Broader all-sales commission requires a separate opt-in contract and reliable measurement. | **FOUNDER APPROVED** |
| DEC-FIN-02 — Commission basis | Net merchandise amount actually collected: exclude separately identified tax and shipping; subtract discounts; apply refund/chargeback adjustments. Do not calculate from a single opaque order total. | Easier to explain and reconcile; avoids charging commission on pass-through tax/shipping or amounts the seller did not retain. | **FOUNDER APPROVED** |
| DEC-FIN-03 — Refunds/cancellations | Cancelled or unfulfilled orders produce no final commission. Full refunds reverse the full related commission; partial refunds create proportional linked adjustments. Chargebacks remain disputed/held until outcome. Never edit posted entries. | Preserves append-only ledger and prevents commission on revenue ultimately returned. | **FOUNDER APPROVED** |
| DEC-FIN-04 — Commission rate governance | Per-store, agreement-versioned rate; Founder approval for rate schedule and authorized platform finance provisioning; effective-dated, immutable snapshots; no retroactive rate change. | Prevents silent rate changes and supports auditable seller contracts. | **FOUNDER APPROVED** |
| DEC-FIN-05 — Subscription lifecycle | 7-day trial; renewal only with store consent; failed-payment handling with 7-day grace; cancellation, plan changes and expiry; preserve store data; no automatic trial-to-paid conversion; UNKNOWN_OUTCOME held pending reconciliation; paid-through access retained after cancellation. | Founder approved the stated policy/design scope. Fine-grained retry cadence, trial eligibility/card requirement, proration and refund details remain unresolved. | **FOUNDER APPROVED — POLICY SCOPE** |
| DEC-FIN-06 — Plan pricing/discounts | Retain approved design anchors: Basic 299,000; Professional 699,000; Pro 1,490,000; Business from 3,900,000 toman/month contract-based. Proposed prepay discounts: quarterly 5%, semiannual 10%, annual 15%. Do not publish yet. | Keeps the current design baseline stable while economics, taxes and terms are validated. | DESIGN BASELINE APPROVED; PUBLICATION PENDING |
| DEC-FIN-07 — AI quota | Use plan-included monthly credits with explicit usage units, hard tenant-level reservation limits and separately disclosed top-up/overage only after provider cost benchmarking. No unlimited AI usage. | Protects margin and prevents concurrent requests exceeding quota. Quota numbers remain unapproved until measured. | **FOUNDER APPROVED — POLICY ONLY** |
| DEC-FIN-08 — AI unknown outcome | If provider handoff outcome or billable usage is ambiguous, mark UNKNOWN_OUTCOME, reserve the disputed amount/credit, reconcile against provider evidence, and do not auto-retry or double-charge. | Prevents duplicate model execution and disputed usage charges. | **FOUNDER APPROVED — POLICY ONLY** |
| DEC-FIN-09 — 24-hour commission payment enforcement | Keep due timestamp at seller-confirmed customer payment + 24 hours, but use notice + manual finance review initially. No automatic store suspension in V0.1 until worker, appeal, recovery and explicit activation approval pass. | Avoids wrongful suspension from timing, dispute or worker failures while retaining the contractual due-time concept. | **FOUNDER APPROVED — POLICY ONLY** |
| DEC-FIN-10 — Legal/tax/currency | Use IRR as canonical currency code, toman as display denomination with exact 10:1 conversion; obtain Iran-specific legal/accounting review of invoices, tax, merchant agreement, commission and refund language before publication. | Avoids nonstandard currency codes and unreviewed legal commitments. | **FOUNDER APPROVED — POLICY ONLY; LEGAL REVIEW OPEN** |

## 2. Recorded Founder decision — 2026-12-10

Founder explicitly approved the recommended defaults for DEC-FIN-01 and DEC-FIN-02:

- **DEC-FIN-01 — APPROVED:** V0.1 commission eligibility is limited to fulfilled orders with auditable INFINYX/RINOVYX campaign attribution. Unattributed/organic sales are excluded from this commission policy.
- **DEC-FIN-02 — APPROVED:** Commission basis is net merchandise amount actually collected: separately identified tax and shipping are excluded; discounts reduce the basis; refunds/chargebacks are handled through linked adjustments under the approved policy. The current opaque `total_minor_units` field alone is insufficient to implement this basis correctly.
- **Founder note:** No implementation authorization is granted. These approvals settle policy/design only; code, schema, migrations, provider connections, paid tests, worker activation, automatic suspension, billing activation, merge, release and deployment remain separately gated.

## 2.2 Recorded Founder decision — 2026-12-10

Founder explicitly approved DEC-FIN-03 and DEC-FIN-04 as policy/design decisions:

- **DEC-FIN-03 — APPROVED:** Refund, cancellation, full/partial refund and chargeback policy is approved. All corrections must be independent financial records linked to the original transaction; posted historical records must never be deleted or edited.
- **DEC-FIN-04 — APPROVED:** Each store must have an independent, versioned commission agreement. Rate changes require authorized approval, a new recorded version and store acceptance. Retroactive rate changes are prohibited. If no valid effective rate exists, commission assessment must fail closed.
- **Founder authorization boundary:** These approvals cover policy and architecture only. They do not authorize implementation, code changes, database migrations, provider/payment-gateway connections, financial activation, publication, merge or release.

## 3. Technical consequences of the approved decisions

### Commission — current V1 rule
- The older campaign-attribution-only rule in DEC-FIN-01 is superseded for V1. Eligible sales must have a valid, auditable RINOVYX attribution event within the 30-day window; views/impressions alone are insufficient. The operative rate remains flat 7% across all eight approved categories; do not revive the old campaign-only restriction.
- The V1 commission basis is the immutable product/merchandise amount snapshot. Separately stated shipping and tax are excluded. The initial V1 product form has no separate list-price/discount field; any later discount feature must preserve the gross commission basis approved by the founder and introduce a versioned policy/test.
- The rate is exactly 7% (700 basis points) for every seller and category. Store-specific negotiated rates are not permitted in V1. Seller agreement text/version and acceptance evidence remain versioned; this does not create per-store rate variation.
- Settlement is funded by the buyer-paid refundable 7% deposit after successful delivery under the seller notice + 2-hour buyer confirmation/objection rule. No second 7% seller payment is collected.
- Seller payment receipt remains seller attestation of customer payment, with database-owned timestamp; it is not proof that the seller paid RINOVYX.
- The 24-hour outbox remains dormant until independent operational approval.

### Subscription
- Four plans remain draft catalog entries until price and entitlement versions are explicitly published.
- Trial, grace, renewal, dunning, proration, cancellation and refund behavior must be specified as state transitions before API/provider implementation.
- Subscription expiry must not delete store/customer/order data.

### AI usage and cost
- Plan quotas cannot be responsibly finalized without provider/model benchmarks and measured infrastructure cost.
- Reservation must precede billable execution; usage commits exactly once.
- Provider price schedules and usage records must be versioned and reconcilable.
- AI usage, AI cost and subscription payments remain distinct from commission obligations.

## 3.1 Decision preparation — DEC-FIN-03 and DEC-FIN-04 (not approved)

This section prepares the next Founder decisions from the current design and repository evidence. It is not a decision record and does not authorize implementation.

### DEC-FIN-03 — Refunds, cancellations, partial refunds and chargebacks

**Repository evidence:** The commission domain already has dispute and adjustment concepts/routes, and the financial ledger is intended to preserve posted history. The source-review baseline does not prove a complete end-to-end refund-to-order-to-commission workflow or a payment-provider refund integration. The approved DEC-FIN-02 basis requires the order to expose merchandise, discount, tax and shipping components independently; without these components, proportional net-merchandise adjustments cannot be calculated reliably.

**Recommended policy for Founder review:**
1. Cancelled or unfulfilled orders: no final commission assessment. If a provisional assessment exists, reverse it with a linked, auditable event; never delete or edit the original entry.
2. Full customer refund: reverse the full commission attributable to the refunded merchandise amount, using a linked adjustment against the original assessment.
3. Partial customer refund: adjust commission proportionally to the refunded eligible merchandise amount, bounded by the original eligible basis and the applicable agreement snapshot. Tax/shipping refunds do not independently alter commission because those components were excluded from the basis.
4. Chargeback or payment reversal: mark the affected amount disputed/held; do not treat the claim itself as a final refund. When evidence establishes the outcome, post a linked reversal or release the hold through an auditable resolution.
5. Duplicate, out-of-order or ambiguous refund events: enforce idempotency by source event and original assessment; preserve UNKNOWN_OUTCOME/dispute state until reconciled. Never retry a financial side effect blindly.
6. If the seller has already paid the commission: record a seller credit/receivable offset or separately approved repayment workflow; do not silently debit a future payout or mutate a settled ledger entry.

**Important boundary:** Approval of this policy would settle the accounting rules only. Provider refund execution, collection, automatic netting, suspension and worker activation remain separate authorization gates.

### DEC-FIN-04 — Commission rate governance

**Repository evidence:** Assessment requires an effective tenant-specific rate rule and fails closed when none exists. Merchant self-service rate mutation is disabled. The reviewed platform finance router did not establish a complete Founder-approved rate-provisioning workflow. No numeric default rate is approved by this brief.

**Recommended policy for Founder review:**
1. Each store has a written, accepted Commission Agreement with an explicit rate, eligible attribution scope, basis, effective-from timestamp, currency, version and acceptance evidence.
2. Rate changes create a new immutable agreement version. No retroactive rate changes.
3. The assessment snapshots the exact agreement version and rate used; later agreement changes never rewrite an existing assessment.
4. A rate becomes effective only after authorized platform finance provisioning and required Founder approval under a documented approval matrix. Store users cannot change their own rate.
5. A change requires advance notice and explicit store acceptance before the effective date. If acceptance is absent, the previous agreement remains effective or new commission assessments are blocked according to the contract; no silent rate substitution.
6. Missing, expired, conflicting or not-yet-effective rate agreement: fail closed; do not infer a default rate.
7. Numeric rate schedules, negotiation bands, grandfathering, and any plan-based commission discounts remain unresolved and require separate commercial approval.

**Decision dependency:** DEC-FIN-01 and DEC-FIN-02 are approved. DEC-FIN-04 must not weaken the approved campaign-attribution boundary or net-merchandise basis.

### Cross-decision acceptance conditions

- One source of truth for order merchandise subtotal, discounts, tax, shipping, refund and chargeback amounts, with currency and immutable event references.
- Exact deterministic commission recomputation against the original agreement version and original eligible basis.
- Append-only linked reversal/adjustment records, idempotent event processing and full audit actor/reason/evidence.
- Explicit distinction between disputed, refunded, reversed, credited, paid and outstanding states.
- No seller self-approval of rate changes or verification of their own commission settlement.
- Contract language and operational notices reviewed for the applicable jurisdiction before customer publication.

## 4. Founder response protocol

For each decision, Founder may record:
- **APPROVE** — approve the exact recommended default as policy/design.
- **REVISE** — provide replacement wording/value.
- **HOLD** — keep unresolved and block dependent work.

Approval of a policy/design is not implementation permission. Any code, migration, provider, paid test, worker, automatic enforcement, financial activation, merge, release or deployment requires its own explicit authorization.

## 5. Current gate

**Historical approval record only:** DEC-FIN-01 through DEC-FIN-10 and DEC-SEC-01 were approved within their recorded 2026-12-10 policy/design scopes. Several of those scopes (including campaign-only attribution, net-after-discount basis, per-store rates, subscription trial lifecycle and 24-hour seller remittance) are superseded for the current RINOVYX V1 by the Founder-approved 2026-12-20 contract. They must not be reactivated by reading this historical brief in isolation. DEC-FIN-06 plan price anchors are not V1 launch prices and must not be published. Current V1 commercial policy is the single flat 7% deposit/commission model; AI quotas remain open engineering/benchmark inputs.

**Current non-Founder gates:** written Iranian legal/accounting sign-off; technical implementation and acceptance evidence; versioned seller acceptance of the single flat 7% agreement (not a per-store negotiated rate); measured AI/provider cost benchmarks; and separate operational authorization for any billing, provider, worker or enforcement activation.


## 3.2 Decision preparation — DEC-FIN-05 Subscription lifecycle (APPROVED POLICY SCOPE; DETAILS OPEN)

**Status:** Founder approved the policy scope recorded in section 2.3. The detailed recommendations below are not all independently approved; see the scope-precision note. The existing FIN-002 domain design and code audit do not prove operational billing. No implementation or activation is authorized.

### Repository evidence and constraints
- Subscription lifecycle transition logic, tenant-scoped application-service contracts, plan publication guards, payment reconciliation contracts and refund workflow source exist.
- All four plan catalog entries remain draft with null price/entitlement version references.
- Subscription persistence adapters are not wired to authenticated API routes; the reviewed branch has no subscription-specific migrations.
- No completed invoice-issuance/renewal scheduler, trusted provider webhook adapter, refund provider handoff or active expiry/grace worker was established.
- Consequently trial, renewal, dunning, grace, expiry and refund rules must remain policy/design until the complete operational chain is independently verified.

### Recommended policy for Founder review

1. **Trial duration and eligibility:** retain a 7-calendar-day trial, once per verified store/business identity. Do not require a payment card for trial entry in V0.1. Apply identity, phone/email verification, device/risk signals and abuse controls; do not let deletion/recreation trivially reset eligibility. Trial access is limited to the selected plan's expressly stated trial entitlements and a capped AI allowance.
2. **No silent paid conversion:** trial does not automatically become a paid subscription. Before paid activation, the store must select a plan, see the amount and billing period, accept terms and complete a separately verified payment. Send reminders before trial expiry; after expiry, move to an expired/restricted state without charging.
3. **Renewal and consent:** subscription renews only where the store has explicitly accepted recurring renewal terms and the applicable payment method/collection mandate. Show next renewal date, amount, period and cancellation route before purchase; send advance renewal notice and a payment receipt/renewal result.
4. **Failed payment:** on a verified failed renewal, move ACTIVE to PAST_DUE; notify the store and preserve recovery access. Recommended retry schedule: initial failure, then retries after 1, 3 and 5 days, subject to provider retry guidance and idempotency. Do not retry an UNKNOWN_OUTCOME until provider reconciliation resolves it.
5. **Grace period:** recommend 7 calendar days from the first confirmed failed renewal. During grace, preserve paid features where technically safe, show persistent payment warnings and block new plan upgrades/paid add-ons. At grace end, restrict paid-only features; preserve login, billing recovery, data export and read access to store records. No data deletion or commission-ledger alteration.
6. **Cancellation:** store may cancel renewal at any time. Cancellation stops the next renewal but retains paid entitlements until the already-paid period ends, unless a separately disclosed legal/safety exception applies. Cancellation confirmation must state the effective date. No retroactive plan/rate mutation.
7. **Expiry and reinstatement:** at paid-through expiry without successful renewal, change entitlement state deterministically to EXPIRED/restricted. Preserve store, customer, product, order and financial history. Successful later payment creates a new/renewed paid period and restores eligible features; it must not rewrite prior periods.
8. **Upgrade/downgrade:** downgrade takes effect at the next period boundary. Upgrade takes effect only after explicit confirmation and verified payment. Proration is not yet settled: recommend no automatic prorated credit/debit in V0.1; use a clearly disclosed next-period change unless Founder approves a precise proration formula.
9. **Subscription refunds:** keep subscription refunds separate from commission reversals and AI usage credits. Recommend case-based, auditable refunds for duplicate payment, material service non-delivery or legal requirement; voluntary cancellation alone stops renewal and does not silently trigger a refund of the already-started period. Any refund must be linked to the original invoice/payment and reconciled; never edit posted financial history.
10. **Customer notices and audit:** record immutable plan/price/period/terms snapshots, consent evidence, actor, timestamps, invoice/payment identities, retry attempts, state transitions and notification delivery outcomes. Notices must state amounts in toman display while preserving canonical IRR accounting representation.

### Remaining policy details requiring separate resolution
- Approve cardless 7-day trial and one-trial-per-verified-store rule.
- Approve no automatic trial-to-paid conversion; explicit plan selection, terms acceptance and payment required.
- Approve 7-day grace and retry schedule at days 0/1/3/5, with UNKNOWN_OUTCOME held for reconciliation.
- Approve cancellation at any time with access through paid-through date; renewal stops.
- Approve no automatic proration in V0.1; downgrade next period and upgrade after payment.
- Approve the subscription refund direction above, subject to mandatory consumer-law rights and legal/accounting review.

**No numerical or legal promise should be published before the relevant legal/accounting review.** Founder approval of the stated policy scope is policy/design only; implementation, schema migration, provider connection, collection, scheduler/worker activation, customer billing, publication, merge and release require separate authorization.


## 2.3 Recorded Founder decision — DEC-FIN-05 (2026-12-10)

Founder explicitly approved DEC-FIN-05 as a policy/design decision:

- **DEC-FIN-05 — APPROVED:** Subscription lifecycle policy covers a 7-day trial; renewal only with the store's explicit consent; failed-payment handling with a 7-day grace period; cancellation, upgrade/downgrade and expiry; preservation of store data after expiry with paid-feature restriction only; no automatic conversion of trial to paid subscription; UNKNOWN_OUTCOME payments remain on hold until resolved; cancellation does not cut off access during an already-paid period.
- **Scope precision:** The approval does not independently settle details not stated in the Founder decision text, including exact retry timestamps, trial card requirement and eligibility/anti-abuse criteria, proration formula, and detailed subscription refund eligibility. These remain subject to separate policy clarification and applicable legal/accounting review.
- **Founder authorization boundary:** Policy/architecture approval only. No implementation, code changes, database migrations, provider/payment-gateway connection, payment collection, refund execution, worker/scheduler activation, financial activation, publication, merge, release or deployment is authorized.



## 2.4 Recorded Founder decision — DEC-FIN-07 (2026-12-10)

Founder explicitly approved the V0.1 AI quota policy as policy/architecture only:

- Each plan has a finite, separate monthly AI Credit allowance; numeric allowances and per-request/concurrency limits remain pending provider/model cost benchmarking.
- Usage is model-aware and based on measured processing cost with versioned conversion rules; do not equate one credit to one token across models.
- Reserve the maximum authorized allowance atomically before provider handoff; settle measured usage exactly once and release only proven unused reservation.
- Keep reservation in UNKNOWN_OUTCOME until provider evidence resolves the outcome; no blind automatic retry or duplicate charge.
- On exhaustion, stop new billable AI requests while preserving store data and non-AI features.
- Included credits do not carry over. Automatic overage and automatic top-ups are disabled in V0.1.
- Subscription, AI usage and provider-cost records remain separate.
- Founder explicitly withheld numeric quota values, request/concurrency limits and any additional-credit price pending benchmarks.

**Authorization boundary:** This is policy/design approval only. It does not authorize provider connection, paid benchmarking, code changes, database migrations, quota enforcement/activation, customer billing, publication, merge, release or deployment.


## 2.5 Recorded Founder decision — DEC-FIN-08 (2026-12-10)

Founder approved the V0.1 policy for AI request failures, duplicate requests, ambiguous usage and recovery:

- Every logical request has an independent, traceable identity; reserve credits before provider handoff.
- Preserve UNKNOWN_OUTCOME while the result is ambiguous. Keep the reservation until reliable evidence resolves it; do not automatically release it or re-execute the request.
- Settle usage at most once.
- Retry only when non-execution of the previous attempt is proven or the provider supplies a valid idempotency guarantee.
- Keep all attempts, errors, corrections and financial events auditable and linked to the original logical request.

**Authorization boundary:** Policy/architecture approval only. No provider connection, paid tests, code changes, database migrations, worker/scheduler activation, quota enforcement, customer billing, financial activation, publication, merge, release or deployment is authorized. Provider-specific thresholds and operational parameters remain subject to evidence and separate review.


## 2.6 Recorded Founder decision — DEC-SEC-01 (2026-12-10)

Founder approved the V0.1 financial security and tenant-isolation policy:

- Access is based on authenticated identity, active membership and least privilege.
- Tenant isolation is enforced at application, repository and database layers and proven by negative tests.
- Subscription, AI Usage and Commission maintain separate access and financial-operation boundaries.
- Privileged administrative operations and financial corrections are traceable and auditable.

**Authorization boundary:** Policy/architecture approval only. No code changes, migrations, RLS/grant changes, provider connections, access to live customer data, publication or operational activation is authorized. All production security acceptance gates remain mandatory and unverified until evidenced.


## Recorded Founder decision brief — DEC-FIN-09 (2026-12-10)

**Status: FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approved the V0.1 policy: 24-hour due clock from the database-owned seller customer-payment receipt timestamp; overdue manual finance review only; no automatic store suspension; disputes pause enforcement for the disputed amount; ambiguous payment outcomes remain unresolved; only trusted finance verification settles payment; any future restriction requires a separate Founder decision and operational authorization with notice, appeal and reinstatement safeguards.

No automatic suspension, worker activation, payment-provider connection, money movement, code change, migration, publication or deployment is authorized by this proposal.


## DEC-FIN-09 Founder approval — 2026-12-10

**APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approves the 24-hour commission due clock from the immutable, database-owned seller customer-payment receipt timestamp; notice and manual finance review after expiry; no automatic suspension in V0.1; dispute protection for the disputed amount; partial settlement only to the verified amount; and preservation of UNKNOWN_OUTCOME until reliable evidence resolves it. Future restriction requires a separate Founder decision and operational authorization, valid notice, appeal, human review and reinstatement safeguards. Store data and records must never be deleted due to debt.

**Authorization boundary:** No worker activation, automatic suspension, provider connection, money movement, code changes, migrations, publication, merge, release or deployment is authorized.


## 2.9 DEC-FIN-10 proposal — legal, tax, invoices and merchant contracts (2026-12-10)

**Status: FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY; WRITTEN LEGAL/ACCOUNTING REVIEW REQUIRED.** Policy: `docs/architecture/RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-POLICY-001.md`.

Recommended defaults: RINOVYX is a software/service provider; each store remains seller of record for its own goods/services unless a separately reviewed lawful model establishes otherwise; subscription invoices, RINOVYX commission invoices and store-to-customer sales invoices remain separate and are issued by the legally responsible supplier; no statutory tax invoice is issued on behalf of a store without a legally reviewed and separately authorized delegated-invoicing model; no custody, escrow, split settlement or payout of store sale proceeds in V0.1; legal/tax sign-off is mandatory before commercial publication or financial activation. Invoice/tax records and corrections must be immutable, versioned and auditable. Retention periods and statutory obligations must be set by qualified Iranian counsel/tax adviser, not assumed.

Iran-specific legal/tax applicability remains NOT VERIFIED pending written review for the actual operating entity, taxpayer status and transaction flows. DEC-FIN-10 is approved as policy/design only; that approval does not certify compliance or authorize code, migration, tax-system/provider connection, payment collection, money movement, invoice issuance, publication, merge, release or deployment.


## 2.10 Founder decision record — DEC-FIN-10 (2026-12-10)

**Status: APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approved all six defaults in `RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-POLICY-001.md`: RINOVYX acts as software/service provider and each store remains seller of record absent a separately reviewed lawful model; platform subscription invoices, platform commission invoices and store-to-customer sales invoices are separate and issued by the legally responsible supplier; no statutory tax invoice is issued on behalf of a store without legal review and separately authorized delegated-invoicing model; no custody, escrow, split settlement or payout of store sale proceeds in V0.1; written legal/accounting sign-off is mandatory before commercial publication, subscription/commission billing activation or tax integration; and contracts, invoice/tax snapshots and corrections are versioned, immutable and auditable with retention periods set by qualified counsel.

Iran-specific legal/tax applicability remains **NOT VERIFIED** pending written review for the actual operating entity, taxpayer status and transaction flows. This approval is policy/design only and does not authorize code, migration, tax-system/provider connection, payment collection, money movement, invoice issuance, publication, merge, release or deployment.

## 2.11 Founder decision amendment — commission basis for store discounts (2026-12-12)

**Historical decision, still relevant only to commission basis:** a discount funded or granted by the store must not reduce the commission basis payable to RINOVYX. For current V1, the product form has no separate list-price/discount field, so the immutable product price is the basis; if discounts are introduced later, they must not silently reduce the gross basis and require a versioned contract/policy and tests. Separately identified tax and shipping remain excluded. Cancellation, merchandise returns and refunds remain subject to linked, auditable commission reversals or adjustments; historical financial evidence is never rewritten.

This amendment does not change the immutable v1 commission policy or historical v1 assessments. The v2 implementation uses a clearly named commission_basis_minor_units field and verifies that each category assessment item matches the immutable gross merchandise allocation. The original discounted/net merchandise amount remains preserved in the order financial snapshot.

The v2 seller terms are now a canonical, versioned text artifact. The SHA-256 digest is computed from the exact UTF-8 text shown in the seller panel; the API refuses acceptance if the database fingerprint differs. A forward-only migration refuses to correct the v2 fingerprint if any seller acceptance already exists. The seller must read the full terms and explicitly tick the acceptance control before the UI enables acceptance.

This is a policy and implementation correction only. Public commercial activation remains gated on successful CI, full migration-upgrade validation, refund/adjustment coverage and written legal/accounting review. No production migration, release or deployment is authorized by this amendment.


## 0.1. Founder-approved V1 financial override — 2026-12-26

**This later decision supersedes every conflicting buyer-deposit label, deferred-recognition rule and unsuccessful-order automatic-refund statement in section 0 and the historical decision table below.** Preserve those earlier statements as history only.

1. The exact customer-facing and seller-facing label for the fixed 7% amount is **«کارمزد رینوویکس»**. Do not call it «کمیسیون فروشنده» or «بیعانه ثبت سفارش» in current checkout, receipt, seller UI or current terms. Internal schema/event names containing `deposit` remain technical identifiers for compatibility only.
2. The buyer pays exactly 7% of eligible merchandise value to the designated RINOVYX collection route. After an authorized manual review confirms actual receipt and commits the immutable `deposit_verified` event, the full 7% is immediately recognized as RINOVYX revenue. It is not held pending delivery or the two-hour window.
3. The seller receives the remaining 93% directly from the buyer. That amount is outside RINOVYX custody, revenue, accounting, settlement and refund operations. The seller is not charged a second 7%.
4. The two-hour period after a valid seller delivery notice controls operational confirmation/objection and case handling only. It does not create, release, suspend or defer the already-recognized RINOVYX fee.
5. Any refund of the RINOVYX fee requires a valid legal/contractual basis and a separately authorized, auditable revenue reversal linked to the original journal. The 7% is not automatically refundable merely because an order is cancelled, rejected or not delivered; applicable consumer rights and valid refund obligations remain fully preserved.
6. Delivery timing, method, place and cost are agreed directly between seller and buyer; RINOVYX does not set or manage those commercial terms.
7. The buyer-facing label does not change the 7% rate, merchandise calculation basis, manual-only V1 payment method or the release gates. This amendment does not authorize live payments, migration execution, merge, release or deployment.
8. The active wording version is `rinovyx-flat-7-percent-universal-categories-v6`; earlier terms, acceptance records and financial journals remain immutable. Sellers must accept the new wording version before the seller policy gate opens.
