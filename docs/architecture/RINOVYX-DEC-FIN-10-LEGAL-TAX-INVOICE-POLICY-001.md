# RINOVYX DEC-FIN-10 — Legal, Tax, Invoicing and Merchant Contract Readiness
**ID:** RINOVYX-DEC-FIN-10-LEGAL-TAX-INVOICE-001 | **Revision:** R0.1.0
**Status:** FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY — LEGAL/ACCOUNTING REVIEW REQUIRED
**Date:** 2026-12-10
**Parent:** RINOVYX-FOUNDER-FIN-DECISIONS-001.md

## 1. Purpose and decision boundary
Define the minimum legal, tax, invoicing, contractual and recordkeeping controls required before RINOVYX V0.1 is commercially published or accepts customer payments in Iran. This is a product/architecture proposal, not a legal opinion or confirmation of compliance. Applicability must be validated against the actual operating legal entity, taxpayer status, business model, payment flow, customer type and current Iranian law by qualified Iranian legal and tax advisers.

No legal/tax readiness certification, invoice issuance, tax submission, payment collection, provider connection, money movement, code change, migration, worker activation, publication, merge, release or deployment is authorized by this proposal.

## 2. Recommended legal and commercial role
1. RINOVYX should be described accurately as a software/service provider and sales-assistance platform unless the final legal and payment structure establishes a different role.
2. Each store remains the seller of record for its own goods/services unless a separately reviewed agreement and actual operating model expressly establish otherwise.
3. RINOVYX must not represent itself as the seller, merchant of record, payment intermediary, escrow provider or tax agent unless legal review, licensing/contract structure and actual fund flows support that representation.
4. Customer purchase contracts, product warranties, fulfilment, delivery, consumer complaints and product-specific statutory duties should remain with the store where it is the seller. RINOVYX's own service obligations, platform conduct, data handling and commission collection must be separately described.
5. The platform must not receive or hold customer sale proceeds merely because it calculates commission. Any collection, split settlement, wallet, escrow or payout feature is a separate legal/payment design and authorization gate.

## 3. Contract set required before commercial publication
A. **Platform Terms of Service:** identity and contact details of the operating entity; service scope; eligibility; account authority; acceptable use; suspension/termination; support; limitation of liability subject to mandatory law; complaint route; governing law/jurisdiction after counsel review; version and acceptance evidence.

B. **Subscription Order / Plan Terms:** selected plan, included features and limits, displayed price and denomination, billing period, tax treatment, trial terms, renewal consent, cancellation effective date, failed-payment/grace behavior, refund rules, price-change notice and invoice/receipt references. No silent trial-to-paid conversion.

C. **Store Commission Agreement:** approved rate and calculation basis; campaign-attribution scope; fulfilled-order eligibility; exclusions; net merchandise basis and treatment of discounts, tax, shipping, refunds, chargebacks and partial payments; statement cycle; payment due time (24 hours from immutable database-recorded seller customer-payment receipt); evidence and dispute process; version/effective date; authorized acceptance; no retroactive changes.

D. **Privacy Notice and Data Processing Terms:** data categories, purposes, legal basis where applicable, retention, processors/subprocessors, cross-border access/transfers, security controls, data-subject request channel, incident notice, deletion/retention exceptions and store/customer role allocation. Minimize personal data and do not expose one store's customer records to another.

E. **Customer-facing disclosure template:** clearly identify the store as seller where applicable, show store contact/return terms, distinguish store sale from RINOVYX subscription/service charges, and avoid implying RINOVYX guarantees product quality or fulfilment.

All documents must be versioned, timestamped, linked to the accepting legal entity/store and preserved as immutable acceptance evidence. Material changes require a new version and affirmative acceptance where counsel determines it is required.

## 4. Invoice and tax architecture
1. Maintain separate invoice/obligation namespaces and source ownership for (i) RINOVYX subscription/service fees, (ii) commission charged by RINOVYX to the store, and (iii) the store's sale to its end customer. Do not issue one blended invoice that obscures the supplier or taxable transaction.
2. The actual supplier named on each invoice must match the contract, legal entity, taxpayer identity, bank/merchant account and real supply of goods/services.
3. Model invoice lines with immutable supplier/customer identity snapshots, tax identifiers where required, item/service description, quantity/period, gross amount, discounts, taxable base, tax rate/amount, total, currency/denomination, issue time, invoice type/status, unique tax-system identifiers when applicable, and links to source order/contract/payment.
4. Corrections, credit notes, cancellations, refunds and tax adjustments must be separate linked records; never edit or delete an issued/posted financial record.
5. Tax rates, exemptions, invoice types, thresholds, reporting deadlines and mandatory fields must be effective-dated configuration approved by a qualified Iranian tax adviser. Do not hard-code a universal VAT rate or assume every seller/service has identical treatment.
6. Determine separately whether RINOVYX must issue electronic invoices for subscription fees and commission income, and whether each store must issue electronic invoices for its own customer sales. The answer depends on taxpayer status, transaction type and applicable rules; the platform must not assume it can issue invoices on behalf of stores.
7. The architecture should support Iranian Taxpayer System / electronic-invoice integration through an authorized route only after tax counsel confirms obligations and the Founder separately authorizes the integration. Until then, store internal invoice records as non-statutory operational records and label them accurately; do not call them official tax invoices.

## 5. Currency and amount integrity
- Persist canonical currency as ISO 4217 IRR where applicable; display toman only as a clearly labelled denomination.
- Preserve exact 1 toman = 10 rials conversion using integer arithmetic, never floating point.
- Store original displayed toman amount and canonical rial amount in immutable price/invoice snapshots.
- Every amount must carry currency, denomination, precision and conversion-rule version. Do not use IRT as if it were an ISO 4217 currency code.
- A legal/accounting review must confirm the correct invoice denomination and tax reporting representation before publication.

## 6. Records, evidence and reconciliation
Retain, subject to legally approved retention schedules: contract versions and acceptances; invoices and linked corrections; payment provider evidence; commission agreement snapshots; order attribution and fulfilment evidence; seller payment receipts; disputes and resolutions; tax submissions/acknowledgements; refund/chargeback records; notification delivery; privileged finance actions; and audit trails.

Retention periods, lawful deletion, tax record preservation, access requests and litigation holds must be specified by counsel. Avoid inventing a universal retention period. Records must be tenant-isolated and access-controlled under DEC-SEC-01.

## 7. Required pre-publication legal/accounting checklist
- Confirm operating legal entity, registration, business activity scope and authorized signatories.
- Confirm taxpayer registration, economic/tax identifiers and taxpayer-system account status.
- Obtain written tax treatment for subscription/service revenue, commission revenue, discounts, refunds, withholding (if applicable), VAT and invoice obligations.
- Confirm electronic invoice type, issuer, recipient fields, timing, cancellation/correction flow and any approved intermediary/Trusted Tax Service Provider route.
- Confirm whether stores are required to issue electronic invoices for their own sales and make the store responsibility explicit in onboarding and contract.
- Review consumer protection, e-commerce disclosures, advertising claims, refund/return terms and complaint handling.
- Review privacy, cybersecurity, data localization/cross-border processing and processor contracts.
- Review payment acquiring/merchant account terms and ensure actual fund flows match the declared legal role; no custody, split settlement or escrow without separate approval and legal basis.
- Approve Persian-language contract and notice texts with version control and acceptance evidence.
- Obtain written legal/tax sign-off with adviser identity, date, scope, assumptions and unresolved exceptions.

## 8. Repository and runtime consequences
- FIN-006 invoice schema must support supplier identity, tax snapshots, invoice type/status, immutable correction references and separate source domains; this is a design requirement only.
- Subscription and commission must each create their own source obligation and invoice record; store-to-customer sale invoices belong to the store unless a lawful, authorized delegated-invoicing model is separately approved.
- Payment evidence and tax invoice acknowledgement are distinct facts. A successful payment is not proof of tax invoice acceptance; an invoice is not proof of payment.
- Do not activate invoice issuance or tax transmission from a browser redirect or unverified callback.
- Any tax-system adapter requires authenticated credentials, signature/identity validation, idempotency, acknowledgement reconciliation, replay defense, failure quarantine and audited correction.
- Do not store payment-card credentials or tax credentials in application logs or ordinary tenant records.

## 9. Evidence and legal source notes (research baseline; not legal advice)
- The Iranian Law on Taxpayer Terminals and Taxpayer System and its amendments establish the electronic-invoicing framework and taxpayer obligations; the applicability and implementation timetable must be checked against current official notices and the entity's facts.
- A published tax circular dated 1404/09/12 describes, with effect from 1404/10/01, restrictions on accepting non-electronic invoices as VAT input-tax credit evidence, subject to the stated legal conditions. This is a material reason not to rely on informal receipts as statutory invoices; counsel must verify the current text and scope.
- Invoice categories and required fields are governed by the applicable law, executive regulations and current Taxpayer System technical instructions. Do not infer one invoice type for every transaction.
- Reference material reviewed: Law on Taxpayer Terminals and Taxpayer System (as amended); Law Facilitating Taxpayer Duties (as amended); tax circular dated 1404/09/12; current published invoice technical instructions. Official/current versions must be obtained and verified by the appointed Iranian tax adviser before implementation.

## 10. Founder decisions requested
Approve or revise the following policy/design defaults:
1. RINOVYX is a software/service provider and sales-assistance platform; the store remains seller of record for its goods/services unless a separately approved lawful model says otherwise.
2. Subscription invoices, commission invoices and store-to-customer sales invoices remain separate, each issued by the legally responsible supplier.
3. No statutory tax invoice is claimed or issued by RINOVYX on behalf of a store unless the legal/tax review and a separately authorized integration establish the lawful delegated model.
4. No collection, custody, escrow, split settlement or payout of store customer-sale proceeds in V0.1.
5. Legal/accounting sign-off is a mandatory gate before commercial publication, subscription/commission billing activation or tax integration.
6. Contracts, invoice snapshots, tax evidence and corrections are versioned, immutable and auditable; retention periods are set by counsel, not guessed.

**Approval boundary:** Founder approval settles product policy/design only. It does not certify legal compliance or authorize code, migration, tax-system/provider connection, payment collection, money movement, invoice issuance, publication, merge, release or deployment.

## 11. Proposed decision state
**DEC-FIN-10: FOUNDER APPROVED — POLICY/ARCHITECTURE ONLY.**
**Commercial legal/tax readiness: NOT VERIFIED — WRITTEN IRAN-SPECIFIC REVIEW REQUIRED.**
**Financial activation: NOT AUTHORIZED.**


## 12. Founder decision record — DEC-FIN-10 (2026-12-10)

**Status: APPROVED — POLICY/ARCHITECTURE ONLY.** Founder approved all six proposed defaults:
1. RINOVYX is a software/service provider and sales-assistance platform; each store remains seller of record for its own goods/services unless a separately reviewed lawful model is approved.
2. Subscription invoices, RINOVYX commission invoices and store-to-customer sales invoices remain separate and are issued by the legally responsible supplier.
3. RINOVYX must not issue statutory tax invoices on behalf of stores without legal/tax review and a separately authorized lawful delegated-invoicing model.
4. V0.1 does not collect, custody, escrow, split-settle or pay out store customer-sale proceeds.
5. Written legal/accounting sign-off is mandatory before commercial publication, subscription/commission billing activation or tax integration.
6. Contracts, invoice snapshots, tax evidence and corrections must be versioned, immutable and auditable; retention periods and statutory obligations are determined by qualified counsel/adviser.

**Important qualification:** This is Founder policy/design approval, not a legal compliance certificate. Iran-specific legal and tax applicability remains NOT VERIFIED until written review is obtained for the actual operating entity, taxpayer status and transaction flows. No code, migration, tax-system/provider connection, payment collection, money movement, invoice issuance, publication, merge, release or deployment is authorized.
