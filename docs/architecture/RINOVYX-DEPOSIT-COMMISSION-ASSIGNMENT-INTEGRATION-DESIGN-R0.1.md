# RINOVYX V1 Deposit and Private Commission Assignment — Technical Integration Design

- Revision: R0.1
- Governing commercial policy: `docs/product/RINOVYX-BUYER-DEPOSIT-AND-SELLER-DIRECT-BALANCE-POLICY-R0.6.md`
- Status: PRIVATE IMPLEMENTATION FOUNDATION COMMITTED; API / CHECKOUT RUNTIME NOT ENABLED
- Production financial execution: DISABLED
- Merge, live migration, real-money use and deployment: NOT AUTHORIZED

## 1. Product contract

Buyer-visible flow:
- show gross order total;
- show the due-now amount only as «بیعانه»;
- show the remainder due directly to the seller at delivery/collection;
- show truthful payment recipient/instructions and material deposit/refund/fulfilment terms;
- never expose the private seller-to-RINOVYX commission rate, calculation or negotiation unless legally required.

Private seller/RINOVYX flow:
- seller authorizes collection of the seller's order deposit through the designated channel/account;
- seller separately directs/assigns that deposit to satisfy the seller's commission obligation to RINOVYX;
- RINOVYX retains it as commission only under legally approved assignment/setoff and accounting treatment.

The buyer pays the remaining balance directly to the seller at delivery. RINOVYX does not receive or settle that balance.

## 2. Existing implementation audit

The current private order MVP is not a payment checkout:
- migration 026 stores subtotal and total as equal and constrains total to equal subtotal; it has no deposit, commission, seller-direct remainder, payment-recipient or deposit-condition snapshots;
- `src/api/rinovyx-order-router.ts` creates draft orders from store product IDs/prices and confirms item snapshots, but does not calculate or persist a deposit split;
- `docs/architecture/RINOVYX-ORDER-MANAGEMENT-MVP-CONTRACT.md` explicitly excludes payment collection and commission;
- migration 030 and the legacy commission/settlement router use commission assessments and daily seller statements/payment submissions, with campaign-linked assessment assumptions. That model is not the R0.6 deposit assignment model;
- tenant-facing legacy payment verification/rejection routes are disabled. Do not bypass those guards or reuse seller settlement verification as buyer deposit verification.

The R0.6 model is not implemented in the current order/payment runtime. A deterministic multi-category calculation module and an isolated forward-only persistence foundation have now been added:
- `src/domain/rinovyx-deposit-allocation.ts` calculates category commission in integer minor units with deterministic half-up rounding, validates required category/authorization/policy/terms versions, and produces an explicit buyer-safe allow-listed DTO;
- `test/domain/rinovyx-deposit-allocation.test.ts` covers arithmetic, rounding, fail-closed inputs and buyer DTO confidentiality;
- `migrations/041_rinovyx_order_deposit_commission_assignment.cjs` adds immutable order finance snapshots, immutable deposit submission evidence, append-only finance events, exact amount/currency checks, RLS and direct app-role denial;
- `package.json` includes the new migration in the syntax-check script.

These components are not wired into the order router or a public checkout, and migration 041 has not been applied to any database. They do not establish bank verification, legal authority, a signed category schedule or real-money readiness. No production checkout or financial path may be represented as ready.

## 3. Target order snapshot

Migration 041 now provides a forward-only schema extension (historical migration 026 remains unchanged) with immutable confirmed-order snapshot fields:
- `gross_total_minor_units`;
- `deposit_minor_units`;
- `seller_direct_balance_minor_units`;
- `currency_code` and `currency_minor_unit_exponent`;
- `deposit_label = 'buyer_deposit'` (internal enum, not buyer-facing commission);
- `deposit_terms_version` and `buyer_terms_snapshot/reference`;
- `commission_policy_version` on the order snapshot plus immutable per-category rows in `rinovyx_order_finance_category_allocations` containing category, approved rate, commission basis and rounded commission amount;
- seller authorization/assignment agreement ID and version;
- storefront attribution reference and immutable attribution snapshot;
- calculation/rounding version and snapshot timestamp.

Database invariants: `gross_total = deposit + seller_direct_balance`; the sum of per-category commission amounts equals the deposit exactly; each category row references an approved rate for the snapshot policy version. Category commissions are rounded independently in integer minor units. Commission basis is not capped by the buyer-paid total because the approved policy may exclude seller-funded discounts from the commission basis. Tax, shipping and other components must still be explicitly assigned by the approved pricing policy; never silently omit or double-count them. All amounts use integer minor units and one explicit currency.

Do not store a bank account number or IBAN in the order snapshot. Store only an approved payment-instruction version/reference; sensitive account details belong in a private operational secret/configuration channel.

## 4. Separate payment and accounting facts

Represent distinct append-only state machines/events:
1. buyer deposit obligation created;
2. buyer deposit submission received (unverified evidence);
3. deposit manually verified against actual bank activity by an authorized platform finance actor;
4. seller authorization/commission assignment validated for this order;
5. commission obligation satisfied/set off against the deposit under the approved contract;
6. seller-direct remainder reported received by seller at delivery (seller-reported, not bank-verified by RINOVYX);
7. cancellation/refund/dispute/chargeback and linked adjustments.

Do not collapse submission and verification. Do not allow the buyer, seller or tenant membership to self-verify a bank receipt. Platform finance authorization must be a separate platform-level security boundary, not a tenant role. Audit actor, timestamp, amount, currency, order, evidence reference and decision.

Ledger semantics must distinguish deposit legal characterization (seller deposit), deposit receipt/collection authority, seller commission payable/obligation and commission setoff/recognition. Never infer platform revenue solely from money arriving in the designated account. Do not create a seller payout/payable for the seller-direct remainder.

## 5. Buyer and seller surfaces

Buyer-facing DTOs must be allow-listed and must not serialize internal commission fields. Buyer UI gets only order total, «بیعانه», remaining amount, payment instructions/recipient, approved deposit/refund terms and fulfilment details. Never expose seller commission rate, commission basis, assignment reference, internal finance notes or verification actor.

Seller panel may show the seller's own commission terms, deposit allocation/setoff and order-level reconciliation, protected by seller/tenant authorization. Platform finance screens are separately privileged.

## 6. Required policy gates and fail-closed behavior

- No checkout activation until legal/tax/accounting approval validates seller collection authorization, deposit assignment/setoff, recipient disclosure, refundability, invoicing and revenue recognition.
- No real-money operation until category commission schedule and terms versions are approved.
- Missing seller authorization, policy version, attribution, category, currency, deposit terms or arithmetic consistency blocks confirmation/payment.
- No flat commission fallback, no campaign-only requirement unless the approved attribution model requires it, and no default 5% rate.
- No bank API/feed, payment gateway, automatic matching, automated payout, auto-refund, automatic suspension or reactivation in V1.
- Keep production financial execution disabled.

## 7. Required test matrix before implementation can be called complete

- gross total equals deposit plus direct remainder; reject negative, overflow, currency mismatch and rounding drift;
- immutable snapshots survive product price/name/category/policy changes;
- missing/expired seller assignment, category rate, attribution or terms fails closed;
- buyer DTO and notifications never leak private commission fields;
- deposit submission does not mark verified or commission satisfied;
- only platform finance actor can manually verify against recorded bank evidence;
- seller-reported remainder receipt is never represented as bank-verified;
- idempotent duplicate submissions and conflicting idempotency reuse;
- partial, duplicate, excessive, reversed, pending and wrong-currency deposits remain unresolved;
- cancellation, failed fulfilment, return, refund and chargeback create linked adjustments without rewriting source events;
- RLS, tenant isolation, platform finance boundary and append-only audit tests;
- existing legacy campaign-based settlement paths remain disabled for this V1 flow.

## 8. Delivery sequence

1. Obtain legal/tax/accounting sign-off and finalize buyer deposit terms plus seller assignment agreement.
2. Implement a new isolated order-finance domain and forward-only migration; do not mutate migration 026 or repurpose legacy settlement tables.
3. Add allow-listed buyer and seller DTOs and separate platform finance verification operations.
4. Add unit, API, database/RLS, idempotency and end-to-end tests from Section 7.
5. Keep all financial routes disabled behind a default-off feature flag until private staging verification and explicit Founder approval.
6. Only after separate approval consider merge, live migration, deployment or real-money activation.

This design is not evidence that these steps have been implemented.

## 9. Implementation status (2026-12-20)

Committed foundation:
- deterministic integer allocation and strict validation;
- buyer-safe DTO allow-list;
- unit tests;
- forward-only schema migration 041 with immutable snapshots, immutable submission evidence, append-only finance events, amount/currency consistency, RLS and no direct grants to the application role;
- migration syntax-check command updated.

Not complete and deliberately not activated:
- category rates and attribution rules are not approved;
- order router does not create finance snapshots or expose checkout amounts;
- no buyer deposit submission API exists;
- platform-finance queue and manual verify/reject APIs exist; successful verification records commission setoff atomically, but no buyer submission path currently feeds them;\n- seller order API records the seller-direct remainder as seller-reported after fulfilment, with idempotency and tenant authorization;
- no seller agreement registry or legal document-signature verification exists;
- no refund/cancellation/chargeback adjustment workflow exists for this model;
- migration 041 is not applied; no automated tests have yet been executed against this branch in this environment;
- no real-money operation, merge or deployment is authorized.
