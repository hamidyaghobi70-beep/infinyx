> **SUPERSEDED — DO NOT IMPLEMENT AS THE CURRENT V1 CONTRACT (2026-12-20).** This document contains earlier product limits, payment/receipt workflows, commission rules and settlement deadlines. The operative V1 scope is the founder-approved current-model contract and canonical decision register. Use `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`, `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md`, and `docs/rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md`. Preserve this document for historical context only; do not revive its 3/20-product limits, old checkout/receipt semantics, category rates or 24-hour seller commission workflow.

# RINOVYX V1 — Complete Essential Scope

Status: implementation contract for the private pilot. This document does not authorize production deployment, production database migrations, real payments, or outbound marketing.

## Founder decision

## Founder decision — V1 market and currency boundary (2026-12-13)

**Approved:** RINOVYX V1 is Iran-only and Rial-denominated. Multi-currency is explicitly deferred to a later major version (V3 or later); it is not part of V1 acceptance.

- The only operational currency in V1 is Iranian rial (ISO 4217: IRR).
- Bank account identifiers for Iranian seller settlement are Iranian IBANs (Sheba, `IR...`), not card numbers or foreign account formats.
- Bank/payment verification integrations must support Iranian institutions and rial-denominated transactions. A syntactically valid Sheba is not proof of account ownership; an account-owner inquiry is not proof that a buyer payment was received.
- Financial calculations, commission bases, order totals, payment evidence and settlement records must use exact integer rial amounts. Do not use binary floating-point for money.
- The customer-facing UI may accept/display toman for familiarity, but must convert exactly at the boundary (1 toman = 10 rial) and clearly label the unit. Persist and exchange canonical amounts in rial; never mix rial and toman silently.
- Every order and financial snapshot must persist an explicit `currency_code = IRR`; reject unsupported currencies in V1 rather than silently converting them.
- Keep currency handling versionable and avoid hard-coding assumptions into shared domain logic, so a future multi-currency release can introduce currency-specific precision, FX quotes, and settlement rules under a separately approved contract. This forward-compatibility does not authorize FX or foreign-currency transactions in V1.
- No provider contract, paid account, live bank credential, real transfer, production activation or external campaign is authorized by this scope decision.


Every capability in this document is mandatory for V1 acceptance. The scope is not limited to the five product pillars previously listed. Implementation may be delivered in safe, reviewable increments, but no item below may be silently deferred or described as complete without passing its acceptance tests.

## Mandatory V1 capabilities

1. **Seller registration and store setup**
   - Secure sign-up/sign-in through the existing identity boundary.
   - Create and configure a store profile, slug, description, and essential settings.
   - Guided first-run setup and clear validation errors.
   - Enforce tenant membership and store ownership on every operation.

2. **Storefront and product management**
   - Public, shareable store and product URLs.
   - Create, edit, publish, unpublish, archive and list products.
   - Validate name, description, price, currency, category and images.
   - Enforce the standard Free plan limit of 3 simultaneously active products. The 20-active-product allowance is restricted to explicitly allowlisted private-pilot stores and must never be inferred from a public request.
   - Do not add paid AI image enhancement or unlimited free image processing.

3. **Inventory and availability**
   - Track stock quantity where the seller enables inventory.
   - Support available, unavailable and out-of-stock states.
   - Prevent checkout for inactive or unavailable products.
   - Make inventory changes safe under concurrent orders.

4. **Zero-external-AI Smart Marketing Agent**
   - Local deterministic generation of promotional copy and content ideas from verified store/product data.
   - Suggest product, channel and timing; provide copy-ready drafts and shareable links/QR.
   - Never invent claims, price, stock, discounts or guarantees.
   - No automatic publishing, outbound promotional messages or paid AI API in V1.

5. **Growth links, QR and consent-based analytics**
   - Existing tenant-owned growth links and locally generated QR.
   - Count views and unique visitors by channel only after explicit analytics consent.
   - Never equate a view with a registration, order, sale or payment.
   - Provide consent withdrawal and privacy settings.

6. **Customer checkout and order lifecycle**
   - Customer can select available products, quantities and submit an order through the public storefront.
   - Show item totals, shipping/tax treatment, policies and final payable amount before submission.
   - Keep buyer identity/contact details private from the seller; use mediated order references and approved communication paths.
   - Provide buyer order reference and status tracking without exposing another customer's data.
   - No checkout for unavailable products; use idempotency and concurrency-safe stock reservation.

7. **Payment evidence and receipt handling**
   - Accept receipt evidence through a private, size/type-validated upload path; never expose raw storage paths publicly.
   - Bind evidence to the correct order and buyer authorization.
   - Record evidence submission and status changes in an auditable history.
   - Distinguish buyer-submitted receipt from independently verified payment.
   - Do not claim automatic bank verification unless a trusted bank/provider integration actually verifies it. No real payment or payout is performed in tests.

8. **Order fulfilment and customer tracking**
   - Explicit order states and validated transitions: awaiting payment/evidence, under review, payment verified, preparing, dispatched, completed, cancelled/refund review as applicable.
   - Seller can update fulfilment without receiving buyer private contact information.
   - Buyer can see current status and permitted history.
   - Cancellation, complaint and return requests must be recorded and traceable.

9. **Seller finance and commission**
   - Show gross commission basis, applicable category rate, commission, seller payable balance and settlement history.
   - Preserve approved category rates and gross-before-store-discount basis; taxes and shipping remain separate.
   - Calculate the 24-hour review deadline from the immutable database-recorded seller customer-payment receipt timestamp. Expiry routes the obligation to a read-only manual finance review queue only; automatic store suspension and growth-service restriction are prohibited in V0.1.
   - Never initiate real transfers or mark a settlement paid without verified evidence and authorized workflow.

10. **Policies, consent and privacy**
    - Present buyer-facing terms before checkout and seller terms during onboarding.
    - Record policy version and consent evidence.
    - Explain seller responsibility for product promises, quality and fulfilment.
    - Minimize personal data and prevent seller access to buyer identity/contact data.
    - Support analytics consent withdrawal.

11. **Support and issue reporting**
    - Buyer and seller can submit an order/product/account issue.
    - Provide case reference, status, timestamps and append-only history.
    - V1 uses a low-cost ticket workflow; no live chat staffing or human support team is assumed.

12. **Security, reliability and recovery**
    - Enforce authentication, authorization and tenant isolation on all private endpoints.
    - Apply request limits, input validation, secure upload controls and safe error responses.
    - Audit security-sensitive, order and financial changes.
    - Define backup/restore procedure and verify it in a non-production environment.
    - Include health/readiness checks and safe failure behaviour.

## Explicit V1 exclusions

- Automatic social publishing or outbound promotional messaging.
- Paid external AI generation or AI image enhancement.
- Public store directory, advanced search ranking and full SEO engine.
- Referral rewards, reward ledger and reward payouts.
- Automated fraud adjudication beyond foundational abuse controls.
- Unverified attribution of a view to a sale.
- Real bank transfers or automatic payment confirmation without a trusted provider.
- Production deployment, production database migration, release or external customer campaign as part of this implementation task.

## Acceptance requirements

- Each mandatory capability has automated unit/API tests; database-backed behaviour has integration tests against an isolated test database.
- Tests cover authorization failures, cross-tenant access, invalid state transitions, idempotency, concurrency, privacy leakage and failure recovery.
- A complete test journey must cover seller setup → product publication → public storefront → consent-controlled visit → checkout → receipt evidence → order tracking → commission calculation → simulated settlement.
- Tests must clearly label simulated payment/settlement. Passing tests do not authorize production use.
- CI must pass before the implementation PR is considered ready. Any blocked integration or external service dependency must be reported as a blocker, not bypassed.


## Founder decision — V1 direct buyer-to-seller payments and platform revenue (2026-12-13)

**Approved operating model:** RINOVYX is not a payment intermediary, payment collector, escrow, wallet, or custodian of buyer or seller funds in V1.

- The buyer and seller settle the product purchase directly with each other, outside RINOVYX. The seller is solely responsible for collecting the purchase price and fulfilling the sale.
- RINOVYX does not receive, route, hold, pool, transfer, refund, or disburse any buyer purchase funds or seller proceeds.
- RINOVYX records sale and order evidence for operational visibility, calculates the seller's contractual commission obligation, and maintains auditable finance records. Recording a sale is not custody or processing of its purchase funds.
- The seller pays only the commission owed to RINOVYX, separately, to the platform's designated revenue account. RINOVYX may also receive its own subscription fees directly from subscribers.
- Platform revenue consists of RINOVYX's own commission and subscription income. These are not buyer purchase funds and must be represented as separate revenue/receivable/payment records.
- The seller remains responsible for buyer payment collection, refunds, delivery, product promises, and direct buyer-seller accounting. RINOVYX's case and evidence tools do not imply that RINOVYX executes refunds or transfers.
- Payment evidence for a buyer-to-seller transaction may be recorded for audit/status purposes, but a receipt image or either party's assertion is not independent proof of payment. Do not label it verified without an authoritative verification source. Such evidence handling does not authorize RINOVYX to receive or control the funds.
- Seller commission payments and subscription payments are payments to RINOVYX itself. Record them separately, in integer IRR, with auditable evidence and reconciliation. Do not hard-code personal bank account identifiers, IBANs, national IDs, card numbers, credentials, or other sensitive banking data in source code, migrations, fixtures, logs, or public documentation; configure any eventual destination only through an approved secure operational process.
- This decision supersedes any ambiguous V1 wording that could imply RINOVYX receives customer purchase funds, holds seller proceeds, or pays sellers. It does not authorize live banking integrations, transfers, paid providers, production activation, or deployment.


## V1 payment-boundary clarification — storefront and order workflow

For avoidance of doubt, the older references in this document to customer checkout, customer payment receipt upload, payment verification, seller payable balances, and simulated seller settlement must be interpreted within the direct-settlement model above:

- RINOVYX V1 does not provide a payment checkout, payment collection, escrow, wallet, or payment-routing flow.
- A storefront may capture an order request or purchase intent and communicate the details needed for the buyer and seller to complete their transaction directly. It must not represent that RINOVYX accepts or processes the purchase payment.
- The buyer pays the seller directly using a method agreed between them. The seller records the sale and its relevant evidence in RINOVYX; RINOVYX records the sale and calculates the commission obligation.
- Any buyer-to-seller payment evidence is informational/audit evidence only. RINOVYX does not adjudicate disputes as a bank, initiate refunds, or guarantee settlement.
- The finance workflow for RINOVYX is limited to the seller's payment of RINOVYX's commission and the customer's payment of RINOVYX subscription fees. These platform-revenue receipts must be kept distinct from the buyer's product payment.
- Replace the previous end-to-end acceptance wording that implied RINOVYX checkout, buyer receipt handling, or seller payout with: seller onboarding → product/storefront → buyer-seller direct transaction record → commission calculation → seller commission payment to RINOVYX (simulated in tests) → subscription payment record (simulated in tests).


## Founder-approved V1 commercial and money-flow contract — authoritative supersession (2026-12-13)

This section is authoritative over any older wording elsewhere in this document that implies mediated checkout, buyer-to-platform payment, platform custody, seller payouts, buyer receipt upload as a launch requirement, or platform-operated refunds.

1. **Buyer purchase money:** the buyer pays the seller directly, using payment arrangements agreed directly between them. RINOVYX never receives, routes, holds, pools, escrows, refunds, or disburses buyer purchase funds or seller proceeds.
2. **Seller responsibilities:** the seller owns buyer payment collection, payment confirmation, pricing agreement, delivery, cancellation, returns, refunds, product promises and after-sales obligations. Buyer and seller settle their product transaction directly.
3. **RINOVYX responsibilities:** RINOVYX records seller-reported sale facts and permitted evidence, calculates the contractual commission, records the seller's commission payment to RINOVYX, and records subscription payments made to RINOVYX. RINOVYX is an operational record and commission/subscription service, not the payment intermediary for product sales.
4. **Platform revenue only:** money payable to RINOVYX consists of its own commission and subscription fees. These receipts are separate from buyer purchase payments and must have distinct ledger types, references, reconciliation and audit history.
5. **No buyer payment verification dependency:** V1 must not require RINOVYX to verify the buyer's bank transfer to the seller as a prerequisite for RINOVYX payment collection. A seller's sale record and any attached evidence are seller-supplied records, not bank-verified facts; label provenance and verification state honestly.
6. **No seller payout workflow:** RINOVYX has no seller balance custody, seller payout, refund execution, or payment routing capability in V1.
7. **Platform payment records:** commission and subscription payments to RINOVYX may be recorded/reconciled using approved evidence and controls. No bank credentials, IBAN, national ID, card data, or personal account identifiers may be committed to source, migrations, fixtures, logs, or public documentation.
8. **Order model:** any V1 order/storefront functionality is limited to catalog display, buyer enquiry/order-intent capture where approved, and seller-owned transaction recording. It must not imply RINOVYX accepted the order payment or controls fulfilment funds.
9. **Acceptance journey:** seller onboarding → product/storefront → seller records a directly settled sale → commission calculation → seller pays RINOVYX commission (simulated in tests) → subscription payment record (simulated in tests). Buyer-to-seller funds never enter the RINOVYX system.
10. This decision does not authorize a live payment provider, bank integration, real transfer, production activation, deployment, merge, or public launch.

Implementation consequence: legacy mediated-checkout, buyer-receipt, payment-verification and seller-payout components must be isolated, disabled, removed from V1 acceptance criteria, or explicitly documented as dormant legacy/future work. They must not be presented as active V1 requirements.
