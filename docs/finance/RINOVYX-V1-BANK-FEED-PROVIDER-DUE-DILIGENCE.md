# RINOVYX V1 — Bank Feed Provider Due Diligence
**Revision:** 0.1.0  
**Status:** NO PROVIDER APPROVED — AUTOMATED SETTLEMENT BLOCKED  
**Research date:** 2026-12-13

## 1. Current implementation

- Seller commission submissions are recorded separately from buyer-to-seller payments.
- The commission assessment engine records the platform's receivable in the commission ledger.
- A pure reconciliation matcher compares a seller submission with a normalized bank transaction using platform-account identity, exact amount, IRR currency, reference/trace data, transaction identity and authenticity status.
- Ambiguous, duplicate, partial, mismatched or unverified events fail closed.
- The matcher is not a bank connection. No live bank account, statement feed, webhook, bank credential or automatic settlement verification is connected.

## 2. Candidate provider: BPay (بانکی‌پی) — unverified

Public documentation inspected:

- API documentation: https://bpey.ir/docs
- Banking services: https://bpey.ir/services/web-services

The provider's documentation lists a `GET /v1/transactions` transaction-report endpoint and describes API-key authentication, registration/verification, Sandbox access and a separate Production credential. Its service page claims broad bank coverage, but the public material inspected does not identify Bank Melli by name or establish coverage for a personal Bank Melli account.

The provider also states that the service is limited to businesses holding permits from competent authorities. RINOVYX is not currently a registered legal entity, and the user's eligibility as a natural-person business/account holder has not been confirmed. Public pricing, Bank Melli account eligibility, transaction-feed completeness, settlement identifiers, reversal handling and production service terms were not verified.

**Decision:** BPay is only a vendor-due-diligence candidate. Do not create an account, transmit bank credentials, connect a live account or rely on its self-described regulatory status until the provider supplies written answers and its authorization is independently verified.

## 3. Bank Melli account data

A search of public Bank Melli developer material did not locate an official public API specification for continuous account-statement or transaction-feed access. This is not proof that no private/contractual API exists; the bank must confirm availability directly.

An unofficial GitHub project documents private BAAM application endpoints and explicitly disclaims official affiliation. Those reverse-engineered endpoints are not acceptable for RINOVYX: they may change without notice, may violate service terms, and would require handling personal banking credentials or session tokens. Do not scrape BAAM, automate its private APIs, reuse app tokens, or store online-banking credentials.

## 4. Mandatory vendor/bank questions

Before choosing any provider, obtain written answers for:

1. Does the provider support Bank Melli specifically, and which account products: personal, business, or both?
2. Is the service legally available to a natural-person business, or does it require a registered company and specific business permits?
3. Does the API provide complete incoming transaction records with immutable unique transaction IDs, exact IRR amounts, timestamps, trace/reference identifiers, reversals and pagination?
4. What is the data freshness/latency and how are delayed, reversed, corrected or duplicated transactions represented?
5. Can the provider prove account ownership/authorization without collecting the account holder's online-banking password?
6. What webhook signature, replay protection, IP controls, audit records and sandbox test data are available?
7. What are all onboarding, monthly, per-request and settlement fees, minimums and termination terms?
8. What regulatory authorization, data-processing agreement, security certifications and incident-notification obligations apply?
9. Can the bank/provider confirm that automated read access is permitted for this specific platform commission-reconciliation purpose?

## 5. V1 automation safety requirements

- Only an authenticated provider feed or independently verified statement source may enter the reconciliation pipeline.
- Match exact platform account, exact amount, IRR, unique transaction ID and seller-submitted reference; never match by amount alone.
- Persist provider transaction IDs with a uniqueness constraint and immutable payload hash to prevent replay/double posting.
- A single exact match may transition a commission payment submission to verified and append one corresponding ledger entry in the same database transaction.
- Duplicate, ambiguous, reversed, partial, stale or mismatched transactions remain unverified and create an exception event. They must not create revenue or trigger automatic suspension.
- No buyer-to-seller payment is ever reconciled through RINOVYX. Only seller-to-RINOVYX commission receipts are in scope.
- Do not activate any provider adapter until the provider is selected, contracted, tested in Sandbox, security-reviewed and explicitly approved by the Founder.

## 6. Current blocker

**NO-GO for automated real-money commission verification.** The code can safely compare normalized transactions, but no verified source of Bank Melli transaction data has been selected or connected. Provider onboarding and legal eligibility are unresolved. No real transaction was queried or verified during this work.
