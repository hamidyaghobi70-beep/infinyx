# RINOVYX V1 — Iran Legal and Tax Readiness Memo

> **بازبینی لازم پس از تصمیم بنیان‌گذار در ۲۰۲۶-۱۲-۲۳:** مفروضات مالی این یادداشت دیگر جاری نیستند. مدل فعلی V1 دریافت بیعانه ۷٪ از خریدار توسط RINOVYX است؛ پس از تأیید پرداخت، بیعانه فوراً درآمد RINOVYX محسوب می‌شود و در صورت مرجوعی واقعی کالا و تأیید دریافت آن توسط فروشنده، بازپرداخت می‌شود. ۹۳٪ باقی‌مانده مستقیم بین خریدار و فروشنده پرداخت می‌شود و شرایط تحویل/مرجوعی را خودشان توافق می‌کنند. این تغییر، بررسی حقوقی و مالیاتی تازه می‌خواهد؛ تا آن زمان پرداخت واقعی غیرفعال بماند. متن زیر صرفاً یادداشت اولیه ۲۰۲۶-۱۲-۱۳ و نه نظر حقوقی یا مالیاتی است.

**Revision:** 0.1.0  
**Date researched:** 2026-12-13  
**Status:** PRELIMINARY ISSUE-SPOTTING — NOT LEGAL OR TAX OPINION  
**Scope:** RINOVYX platform commission/subscription revenue and seller-direct merchandise sales in Iran

## 1. Operating model assessed

- The buyer pays a 7% deposit to RINOVYX; after manual payment approval it is immediately treated as RINOVYX revenue under the current product decision. If goods are actually returned and the seller confirms receipt, RINOVYX refunds that deposit.
- The buyer pays the remaining 93% directly to the seller. Buyer and seller agree directly on price, delivery, inspection and return terms; RINOVYX does not set a universal deadline or mediate ordinary disagreements.
- The seller remains responsible for product claims, quality, fulfilment and the commitments made directly to the buyer. RINOVYX provides the storefront/order platform and the limited deposit-refund commitment described above.
- RINOVYX commission and subscription receipts are the platform's own revenue and must be accounted for separately.
- A seller's report that a buyer paid directly is a seller attestation, not bank verification by RINOVYX.

This is the product design assumption only. The actual contracts, conduct, marketing claims and payment flows must match it. Legal characterization cannot be fixed by a disclaimer if the real operation differs.

## 2. Preliminary legal findings

### 2.1 E-commerce consumer disclosures

Articles 33–35 of the Electronic Commerce Law require the supplier to provide material pre-contract information, including supplier identity and address, contact method, all buyer-borne costs (including tax and delivery), offer validity, payment arrangements, delivery, cancellation, return and after-sales conditions. Information must be clear and provided on a durable medium. Article 37 provides a seven-working-day withdrawal right for distance transactions, subject to statutory exceptions and the detailed legal conditions.

**Product consequence:** before a customer submits a purchase request, the storefront must identify the actual seller, provide a working seller contact route, disclose the full price and any tax/delivery costs, and present seller-specific payment, delivery, cancellation, return, warranty and support terms. RINOVYX's own service and commission terms must not be presented as the seller's customer-sale invoice or guarantee.

### 2.2 Personal data and privacy

Articles 58–59 of the Electronic Commerce Law and the privacy directive approved 1402/10/11 (amended 1402/12/21) are relevant. The directive requires a transparent policy and explicit consent; collection limited to necessary data and disclosed purposes; prompt online deletion after a valid request unless legal duties require preservation; legally required preservation in offline/disconnected backup, followed by destruction after the legal/judicial period; and encryption of identifying personal data.

**Product consequence:** the separate buyer consent to share contact details with the selected seller is appropriate but not sufficient by itself. The current branch now encrypts buyer name/email/phone/notes with AES-256-GCM before database persistence, binds ciphertext to field purpose, keeps plaintext columns redacted, and decrypts only through an authenticated tenant-authorized seller endpoint after consent. This is code-level implementation, not proof of legal compliance: production key provisioning/recovery, rotation, seller-panel UI, other PII/log audit, access/correction/deletion workflows, retention execution and legal-hold controls remain open. The role of RINOVYX versus each seller (independent controller, processor, or another legal allocation) requires counsel review and matching contracts.

### 2.3 Tax registration and business activity of a natural person

The implementing regulation under Article 169 of the Direct Taxes Act defines business owners to include natural persons, requires covered business owners to register in the tax system, and contemplates a taxpayer/economic number for natural-person business owners. It also states that business owners register by business unit or location, subject to the detailed rules.

**Product consequence:** incorporation of a company and tax registration of a natural-person business are separate questions. The absence of a registered company does not establish that commercial platform revenue can be received or reported without tax registration. The founder's actual status, business classification, place of activity, registration and authorized bank/payment account must be confirmed with the tax authority/adviser before receiving commercial commission or subscription revenue.

### 2.4 Invoicing and transaction reporting

The Article 169 regulation describes invoice obligations for covered legal entities and business owners, including seller and buyer economic identifiers where required, invoice forms, electronic invoice types and transaction reporting for specified groups. The exact obligation depends on the taxpayer's registration, business group, transaction, buyer type and current Taxpayer System rules.

A reproduced copy of the Tax Administration's eleventh VAT call, circular 200/1405/67 dated 1405/08/30, states that economic operators not already covered by stages one through ten may apply voluntarily; with Tax Administration approval, VAT obligations commence from 1405/10/01, and lack of a response within ten days is stated to count as approval. Persons already covered by earlier calls remain subject to those calls. The authoritative original publication on the Tax Administration's own portal was not independently located during this review; the circular number, current validity, full text and effective operation must be verified directly with the Tax Administration or a qualified tax adviser before relying on it. It does not mean every small seller is automatically exempt or automatically included.

**Product consequence:** RINOVYX must distinguish three suppliers and revenue streams:
1. Seller-to-buyer goods/services sale — seller's invoice and seller's tax obligations.
2. RINOVYX commission charged to seller — RINOVYX's own service/commission revenue and invoice treatment.
3. RINOVYX subscription/service fee — a separate RINOVYX revenue and invoice treatment.

Do not generate a statutory tax invoice on behalf of a seller unless the legal agency, authority, system integration and invoice issuer rules expressly permit it. An internal platform statement must be labelled as an operational statement, not an official tax invoice.

### 2.5 Commercial characterization of commission activity

Commercial Code Article 2(3) expressly lists brokerage, commission/agency and intermediary operations among commercial transactions; Article 1 defines a merchant by the habitual conduct of commercial transactions. RINOVYX's recurring seller commission model therefore needs a written classification analysis: the actual product, seller contracts, marketing conduct, degree of authority, customer journey and money flow may make the activity look like brokerage/agency, a marketing/software service, or a combination. Calling the charge a "software fee" or "commission" in the UI does not by itself settle the legal classification.

**Product consequence:** the seller agreement, buyer disclosures, accounting ledger, invoice descriptions and tax registration must use one counsel-approved characterization. This is a key input to deciding whether the founder operates as a natural-person merchant and which licenses, tax file and reporting rules apply.

### 2.6 Record retention

Commercial Code Article 13 requires merchants to retain the commercial books for at least ten years after the end of each year. Direct Taxes Act Article 95 requires business owners to maintain books/documents under the applicable rules for income determination. These provisions do not justify retaining every buyer contact field for ten years. The record classes, legal basis and retention periods must be mapped by counsel/accountant.

## 3. Required written answers before public launch

A qualified Iranian tax adviser and lawyer must issue a written opinion addressing:
- The correct legal supplier/operator of RINOVYX, and whether the individual founder may operate the platform as a natural-person business without incorporating a company.
- Required business activity registration, licenses, tax file, economic number and authorized bank account.
- Whether commission is legally characterized as brokerage, agency, marketing, software/service fee, commission income or another category under the actual agreements and conduct.
- VAT treatment and invoice type for RINOVYX commission and subscription revenue, including the effect of circular 200/1405/67 from 1405/10/01 and any prior VAT calls.
- Whether RINOVYX must issue electronic invoices through the Taxpayer System, which party is the issuer, and whether an approved intermediary is required.
- The seller's own invoice, VAT, consumer-withdrawal, return, warranty and licensing obligations.
- Whether seller commission settlements to a personal account create additional accounting, withholding, VAT or evidentiary obligations.
- Required records, retention periods, tax limitation periods, privacy deletion exceptions and audit-trail fields.
- E-commerce platform, consumer protection, advertising, product category and any sector-specific requirements for sellers.
- The correct contract language and disclosures for RINOVYX's non-custodial, direct-settlement model.

## 4. Pre-launch operational controls

- Keep buyer-to-seller payment outside RINOVYX.
- Keep commission and subscription receipts in separate platform revenue records.
- Do not describe seller attestation as bank-verified.
- Do not issue official tax invoices until supplier identity, taxpayer status, invoice type and system process are confirmed.
- Do not place a personal bank account, national ID, tax identifier or other sensitive banking/identity data in source code, fixtures, logs or public documentation.
- Store all money as integer IRR; toman is display-only at exactly 10 IRR per toman.
- Do not activate live bank connections, payment collection, refunds, payouts, provider billing or tax-system submission without separate Founder authorization and written professional sign-off.

## 5. Research sources

- Iranian Electronic Commerce Law, WIPO Lex: https://www.wipo.int/wipolex/en/legislation/details/7711
- Iranian Electronic Commerce Law, Articles 33–37 and 58–59 (Persian text): https://law-ir.ir/law/cat/1656
- Implementing regulation under Article 169, Tax Administration document: https://intatsp.ir/wp-content/uploads/2024/12/آیین-نامه-169-مرداد-1401-1.pdf
- Direct Taxes Act Article 95: https://hoghogh.ai/laws/قانون-مالیات-های-مستقیم/95
- Commercial Code Articles 1, 2(3) and 13: https://www.services.iranimpex.com/rules.php?law_id=10
- Reproduced VAT eleventh call, circular 200/1405/67 dated 1405/08/30 (primary official publication not independently located): https://hoghogh.ai/circulars/c-56d43306
- Privacy directive approved 1402/10/11 and amended 1402/12/21: https://vakilsoal.com/wp-content/uploads/2024/07/دستورالعمل-اجرایی-بهبود-حفاظت-از-حریم-خصوصی-کاربران.pdf

## 6. Disposition

**Legal/tax readiness: NOT VERIFIED.**  
**Public commercial launch: NO-GO pending written advice and exact operating entity/tax status.**  
**No company registration conclusion is made here.** A natural-person route may be possible, but it is not confirmed by this memo.
