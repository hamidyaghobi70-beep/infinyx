# DEC-IR-001 — Iran-only and Rial monetary boundary for V1

- Date: 2026-12-13
- Status: Founder-approved
- Applies to: RINOVYX V1 private pilot
- Deferred scope: multi-currency, no earlier than V3 unless separately approved

## Decision

V1 serves the Iranian market only. All operational financial amounts are denominated in Iranian rial (IRR). Seller bank settlement identifiers use Iranian IBAN (Sheba). V1 does not accept, settle, convert, or display foreign-currency balances.

## Amount representation

1. Persist canonical money amounts as integer rial values; prohibit JavaScript/SQL floating-point arithmetic for money.
2. Persist `currency_code = 'IRR'` on every order, payment evidence association, commission/statement snapshot and settlement simulation record where an amount is stored.
3. A toman input/display is a presentation-layer convenience only. Convert exactly using 1 toman = 10 rial at a single validated boundary; label units in the UI and API contracts. No implicit mixed-unit comparisons.
4. Validate non-negative/positive bounds, integer precision, overflow and exact commission rounding rules using the separately approved commission policy.
5. Reject currency codes other than IRR in V1. Do not introduce FX rates, currency conversion, foreign bank identifiers or cross-currency settlement.

## Banking and payment verification

- Validate Iranian Sheba structure locally as an input-quality check only.
- Verify account ownership using an authorized Iranian banking/provider source and seller consent. A valid checksum, bank-name lookup, or seller-uploaded document is not sufficient proof of ownership.
- Verify customer payment only from a trusted authoritative transaction source with integrity-protected event delivery and matching amount, currency, recipient account/version and order reference where supported.
- Receipt upload remains `submitted_unverified` until independent verification succeeds.
- Provider selection requires technical coverage, legal/contract eligibility, data handling, service availability, pricing and sandbox evidence review. This ADR does not select or authorize a provider.

## Future multi-currency design

The domain must keep currency explicit and isolate formatting/precision rules so later versions can support currency-specific exponents, FX quote provenance/expiry, source and target amounts, rounding, and currency-specific settlement. Such work requires a separate Founder-approved decision and acceptance contract. No speculative FX abstraction may weaken V1's IRR-only validation.

## Acceptance tests

- V1 rejects non-IRR currency codes at every write boundary.
- Rial amounts round-trip exactly through API, database, order snapshot, commission calculation and simulated settlement.
- Toman input/display converts exactly to/from rial with explicit unit labels.
- Fractional rial, unsafe integers, overflow, mixed-unit arithmetic and floating-point money paths are rejected or eliminated.
- Every financial snapshot is immutable and includes IRR.
- Invalid Sheba checksum is rejected; valid checksum alone never changes ownership status to verified.
- Payment receipt upload alone never changes payment status to verified.
- No live provider calls, real transfers, paid services or production changes occur in automated tests.
