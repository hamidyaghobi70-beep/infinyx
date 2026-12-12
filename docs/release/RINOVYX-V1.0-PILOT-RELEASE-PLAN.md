# RINOVYX V1.0 — Zero-Subscription 10-Store Pilot Release Plan

Status: Draft implementation plan; not a release approval.
Baseline: `feature/rinovyx-demo-improvements-v1` at `3a15d3ac4b12cb7e4a470aace5f282adf259d012`.
Commercial decision: V1.0 pilot stores pay no monthly subscription. RINOVYX earns commission only on eligible, independently verified sales. Existing subscription catalog/prices are retained as future-version material and must not be offered or charged in V1.0.

## 1. V1.0 commercial rules

- Pilot cohort: up to 10 stores; no setup fee and no monthly subscription during the defined pilot.
- **Pilot product allowance: up to 20 active products per store for each of the first 10 pilot stores.** This is a temporary, cohort-specific V1.0 pilot entitlement, not a change to the general Free plan and not an unlimited allowance. It applies only to the first 10 stores accepted into the pilot. Any expansion beyond 10 stores or continuation after the pilot requires a separate Founder decision.
- The ordinary Free plan limit remains 3 active products unless separately changed in a later approved release. Do not silently change Base/Professional/Commercial/Enterprise capacities or prices.
- Revenue: commission on eligible merchandise sales only, using the approved category rate and an immutable order snapshot.
- Commission is not based on seller profit. Store discounts do not change the approved commission rate.
- Commission rates retained from the current approved policy:
  - Apparel, bags and shoes: 7%.
  - Jewellery, accessories, decorative goods, handicrafts, artistic and handmade goods: 7%.
  - Cosmetics/personal care, home/kitchen/decor, toys/children, books/stationery/cultural goods: 6%.
  - Food and homemade food: 5%.
  - Tools/equipment/parts: unresolved; do not activate this category until the Founder approves a rate.
- No commission is assessed on an order with missing, disputed or unverified financial evidence.
- Discounts, tax, shipping and other charges must come from authoritative evidence. Unknown values must not be assumed to be zero.
- The previous Base/Professional/Commercial/Enterprise prices remain archived for a later release. V1.0 must not show a purchase flow, request subscription payment, or grant paid entitlements.

## 2. Scope

### Must ship for a controlled pilot

1. Store access: authenticated, tenant-isolated store account; store can manage only its own records.
2. Product catalogue: create, edit, archive/restore and display products; enforce the 20-active-product pilot cap for the first 10 pilot stores only; validate price/category/availability.
3. Buyer discovery: a shareable product/store page with clear seller identity, product facts, availability, total-price disclosure and contact/privacy boundaries.
4. Order lifecycle: durable server-side order creation, idempotency, immutable item and financial snapshots, status history and cancellation/dispute states.
5. Payment evidence: versioned seller payment instructions and buyer disclosure acknowledgement; secure private receipt intake, quarantine, malware scanning and restricted evidence retrieval.
6. Independent finance review: separate finance identity, MFA, separation of duties, audit trail, verify/reject/dispute workflow. A buyer-uploaded receipt is not itself proof that funds arrived.
7. Commission: category/rate snapshot at order creation; calculate only after authoritative payment verification; prevent duplicate assessment and preserve reversals/refunds.
8. Settlement: auditable seller payment evidence and immutable `received_at`; due time is `received_at + 24 hours`. V1.0 follows DEC-FIN-09: after expiry, notice and manual independent-finance review; no automatic suspension worker or automatic restriction.
9. Support and disclosures: buyer/seller rules, order/payment/delivery/cancellation/return/complaint/privacy disclosures, accessible before buyer commitment.
10. Operations: health checks, logs without secrets/receipt contents, backup/restore proof, incident and support procedure, and a tested rollback path.

### Should ship if it does not delay the safe sales cycle

- Three-language Persian/English/Arabic interface for core store and buyer journeys.
- Local deterministic marketing drafts and suggested sales replies.
- Basic operational dashboard for stores and RINOVYX finance/admin staff.

### Explicitly later than V1.0

- Subscription checkout and paid-plan entitlements.
- Paid AI integrations, AI image enhancement and credit sales.
- Automatic social publishing, messaging, ad spend or autonomous outreach.
- Affiliate network, customer intelligence, fraud automation and autonomous business manager.
- Advanced analytics, complex campaign automation, native Android APK and broad international rollout.

Existing work in these areas is retained in its branches/PRs; it is not deleted. It is not a dependency for the first safe sales cycle.

## 3. Release blockers established from current repository evidence

1. **Buyer checkout is incomplete.** PR #174 explicitly says buyer preview and order placement are not implemented; capability status alone does not create an order.
2. **Payment receipt handling is not launchable.** PR #174 upload intentionally returns 503 pending private storage/scanner/reviewer retrieval. PR #175 describes private media work but retains critical security and provisioning blockers.
3. **Scanner trust boundary is unsafe.** PR #175 records that ordinary `infinyx_app` can execute SECURITY DEFINER functions that mark product media/receipts clean without database-verifiable scanner attestation. Uploads must remain disabled until isolated verifier authority or cryptographic attestation and negative PostgreSQL tests are complete.
4. **Migration history is conflicted.** PRs #174/#175 and OFG-02 have colliding migration numbers (046–050 / 047–049); PR #183 documents the reconciliation work. No migration execution or merge until one authoritative, ordered chain and applied-ledger evidence are established.
5. **Settlement evidence bridge is incomplete.** Buyer submission/scan/review timestamps do not prove seller funds were received. The verified bank event must populate immutable `received_at`, then derive `settlement_due_at = received_at + 24 hours`.
6. **Financial snapshot is incomplete.** No checkout until price formula and authoritative evidence for discounts, tax, shipping and other fees are complete. Unknown values fail closed.
7. **Privacy and payment-rail disclosure is unresolved.** Direct bank transfer may reveal payer identity in seller bank records. Do not promise anonymity. Do not enable physical fulfilment without a privacy-preserving address handoff and approved buyer disclosure.
8. **Store and order persistence must be proven.** The currently deployed demo is a PWA/demo panel; demo product data is not evidence of durable production order persistence.
9. **Demo exposure is not private.** Render service `rinovyx-private-demo-v03` currently has IP allow-list `0.0.0.0/0`; treat it as internet-accessible test software, not a private or production-safe service. Restrict access before using it with real customer/store data.
10. **Exact-head verification is incomplete.** PR #187 is Draft/Open/Unmerged. Its recorded CI evidence is not complete for the latest verified head. Require fresh exact-head CI and browser E2E before release.

## 4. Integration order

1. Freeze V1.0 commercial scope: commission-only, no subscription checkout; 20 active products per each of the first 10 pilot stores; unresolved category rate remains blocked.
2. Select one canonical integration base and reconcile ancestry; do not merge parallel divergent PR stacks wholesale.
3. Reconcile migration inventory and applied-ledger evidence before any schema execution.
4. Close scanner attestation, private storage, file validation, retention, orphan cleanup and backup/restore controls.
5. Complete buyer disclosure, seller payment instructions, checkout issuance, order placement and immutable financial snapshots.
6. Complete independent receipt verification and bridge authoritative bank evidence to immutable seller `received_at`.
7. Complete commission idempotency, refund/reversal handling, settlement statements and manual overdue review.
8. Complete store/buyer/finance UI and role/tenant isolation, including pilot-only product quota enforcement.
9. Run unit, API, security, PostgreSQL/RLS, migration, browser RTL and end-to-end sales-cycle tests on the exact candidate commit.
10. Run a closed internal rehearsal with synthetic data; then a controlled pilot only after legal/payment/privacy review and separate Founder release approval.

## 5. Acceptance criteria

A V1.0 candidate is not release-ready until all are true:

- Each of the first 10 pilot stores can securely manage no more than 20 active products; the ordinary Free plan remains at 3 unless separately changed.
- A buyer can see complete, accurate disclosures and place an order once, without duplicate creation.
- The order stores immutable item, price, category, commission-rate and financial evidence snapshots.
- Receipt files are private, validated, malware-scanned and cannot be marked clean by the ordinary application role.
- Independent finance can verify/reject evidence with MFA and separation of duties.
- Only verified collected funds can qualify an order for commission.
- The commission amount is reproducible from the order snapshot; refunds/reversals are handled.
- The 24-hour settlement deadline is derived from immutable verified receipt time; overdue handling is manual per DEC-FIN-09.
- Buyer privacy, bank-transfer identity disclosure and delivery-address handling are explicit and approved.
- Migration chain, backup/restore, monitoring, rollback and exact-head automated tests pass.
- Subscription payment and paid-plan entitlement paths are absent/disabled in the V1.0 buyer/store experience.
- Founder has approved the final candidate and the specific pilot activation.

## 6. Non-goals and authorization boundaries

This plan does not authorize merging PRs, deploying, changing Render access controls, running database migrations, provisioning paid infrastructure, connecting payment providers, accepting real payments, sending outreach, enabling social publishing, or activating the 10-store pilot. Those actions require their respective review and Founder approval. Documentation and isolated development work may proceed without changing production or live financial state.
