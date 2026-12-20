# RINOVYX V1 — Seller Deposit Collection and Commission Assignment Agreement (Draft)

- Document ID: RINOVYX-SELLER-DEPOSIT-ASSIGNMENT
- Revision: R0.1
- Status: DRAFT — LEGAL / TAX / ACCOUNTING REVIEW REQUIRED; NOT FOR SIGNATURE
- Related commercial policy: `docs/product/RINOVYX-BUYER-DEPOSIT-AND-SELLER-DIRECT-BALANCE-POLICY-R0.6.md`

## 1. Parties and store

This draft is intended to be completed between:
- RINOVYX platform operator: [full legal name, registration/tax identity, address and contact];
- Seller: [full legal name, national/business identity, address and verified contact];
- Store identifier: [tenant/store ID].

The final document must identify the legal person operating RINOVYX and the seller. A product brand name alone is not sufficient identification.

## 2. Buyer-facing deposit

For an order accepted through the seller's RINOVYX storefront:
- the buyer is shown the total order price;
- a separate amount is shown to the buyer as «بیعانه»;
- the buyer pays the deposit through the payment recipient/channel explicitly stated at checkout;
- the remaining balance is payable directly by the buyer to the seller at delivery/collection.

As between buyer and seller, the deposit is treated as the seller's order deposit, subject to the final buyer terms, fulfilment conditions, cancellation, refund and consumer-rights requirements.

## 3. Seller authorization to collect

Subject to legal approval, the seller authorizes RINOVYX to receive the deposit through the designated collection account/channel on the seller's behalf. This authority is limited to the deposit amount for the relevant order. It does not authorize RINOVYX to receive, hold or forward the remaining seller-direct balance.

The final agreement must identify the legal recipient, the nature and limits of the collection authority, the account ownership/agency relationship, receipts, reconciliation and treatment of funds pending manual bank verification.

## 4. Commission assignment and setoff

Separately from the buyer-seller order, the seller agrees that the deposit amount for an eligible order is assigned or directed to satisfy the seller's commission obligation to RINOVYX. Once the deposit has been manually verified against actual bank activity, RINOVYX records:
1. the verified receipt of the seller's order deposit; and
2. the seller's commission assignment/setoff event under this agreement.

The buyer is not a party to this private commercial arrangement. No buyer-facing interface or notification may disclose the commission percentage, calculation, assignment/setoff reference or private negotiations, unless disclosure is legally required.

This clause is not operative until counsel confirms the validity and enforceability of the collection authority, assignment/setoff and resulting revenue/tax treatment. If the structure is not legally valid, real-money use must remain disabled and the payment model must be revised.

## 5. Commission schedule and calculation — separate signed annex

The signed annex must specify:
- category identifiers and rates in basis points;
- policy version and effective date;
- commission basis and exclusions/inclusions;
- rounding rule;
- treatment of discounts, shipping, tax and partial fulfilment;
- attribution eligibility and window;
- invoice/tax treatment;
- change notice and historical order snapshot rules.

No flat 5% fallback or unapproved category rate is authorized. Historical orders retain the rate and policy version captured at confirmation.

## 6. Remaining balance

The buyer pays the remaining balance directly to the seller at delivery/collection. The seller is responsible for collecting that amount and providing any legally required receipt. RINOVYX does not receive, hold, settle or transfer that remaining balance. A seller confirmation in RINOVYX is recorded as seller-reported, not bank-verified by RINOVYX.

## 7. Seller obligations

The seller remains responsible for:
- product authenticity, description, quality, availability and pricing;
- packaging, delivery/collection, timing and handover;
- warranties, returns, replacement, refunds and other legal remedies;
- accurate seller identity and contact information;
- buyer communications required to fulfil the order;
- reporting any change in ability to fulfil;
- complying with consumer, tax, product-safety and sector-specific rules.

## 8. Cancellation, refund and chargeback

The signed agreement must define the allocation of responsibility and funds for:
- buyer cancellation before fulfilment;
- seller cancellation or failure to fulfil;
- partial fulfilment;
- defective, incorrect or late products;
- statutory return/refund rights;
- deposit refunds and commission reversals;
- bank reversal, chargeback, duplicate payment and payment error;
- disputes and evidence retention.

The platform must record linked adjustment events; original financial events must not be overwritten. No automatic refund promise is made by this draft.

## 9. Records, privacy and audit

RINOVYX records the order total, deposit, seller-direct remainder, currency, commission policy version, seller authorization reference, deposit evidence, manual bank-verification actor/reference, commission setoff event and any linked adjustments. Sensitive bank credentials, OTPs, private keys and full account statements must not be stored in Git or application logs.

## 10. Execution and legal approval

Before signature and activation, complete:
- legal names and identities of both parties;
- jurisdiction and governing law;
- collection account ownership/agency wording;
- commission schedule annex;
- buyer deposit/refund terms;
- tax and invoice responsibilities;
- data protection and retention provisions;
- dispute resolution and termination;
- signatures and evidence of authority.

This draft does not create an enforceable agreement and does not authorize real-money operation.
