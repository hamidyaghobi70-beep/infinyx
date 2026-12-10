# RINOVYX V0.1 — Cross-Workstream Source-to-Target Integration Map

**ID:** RINOVYX-V0.1-SOURCE-TARGET-INTEGRATION-MAP-001  
**Date:** 2026-12-10  
**Status:** DESIGN/AUDIT ONLY — NO INTEGRATION TREE CREATED  
**Branch:** `docs/rinovyx-ofg02-evidence-integrity-audit`

## 1. Scope and evidence

This map classifies the overlapping migration workstreams using exact source files and Git blob IDs. It supplements:
- `RINOVYX-V0.1-INTEGRATION-MIGRATION-MANIFEST-001.md`
- `RINOVYX-V0.1-MIGRATION-BLOB-INVENTORY-001.md`
- `RINOVYX-V0.1-MIGRATION-LINEAGE-SELECTION-DR-001.md`

Inspected source commits:
- Hybrid revenue/outbox: `c7f6ab093f926425d10f1df61841e370bb15dc75`
- Buyer checkout: `4b42cd613c59662be856e33e2552d3b369a2d567`
- Product/media: `5e43574f687e6316b242ee1476aa6a8e8df19432`
- Subscription: `f2ba7e3360e1b822ac6e84df674579c3eabe4926`
- OFG-02: `69a69fc1159db6124017a46d76ac8e0943589101`

This is a source map, not a selected release plan. A migration's presence in a branch does not mean it is safe to include.

## 2. Migration ownership and classification

| Source migration | Source owner | Semantic responsibility | Classification | Integration disposition |
|---|---|---|---|---|
| `042_rinovyx_commission_suspension_outbox.cjs` (blob `8574ad2acf69...`) | Hybrid | Durable 24-hour receipt-linked suspension job; RLS; insert-only app grant | Required candidate | Preserve semantics; depends on authoritative seller receipt table and 24-hour policy |
| `043_rinovyx_commission_suspension_outbox_guards.cjs` (blob `4386e1193817...`) | Hybrid | Immutable job identity, legal transitions and attempt monotonicity | Required candidate | Keep paired with outbox table |
| `044_rinovyx_commission_suspension_outbox_claim_guards.cjs` (blob `de8e416a7e88...`) | Hybrid | Due-time claim and attempt ceiling | Required candidate | Keep after 043 |
| `045_rinovyx_commission_suspension_outbox_lease_tokens.cjs` (blob `3f53ea3dfe52...`) | Hybrid | Fenced lease token, bounded renewal, retry/complete transitions | Required candidate | Keep after 044; review worker authorization and invoker grants |
| `046_rinovyx_commission_suspension_outbox_claim_recovery.cjs` (blob `3ba175368ce7...`) | Hybrid | Expired lease recovery | Required candidate | Keep after 045; verify all transitions and worker concurrency |
| `042_rinovyx_free_active_product_capacity.cjs` (blob `86c89486ba68...`) | Buyer/media | Free active-product capacity | Required product policy candidate | Preserve approved Free limit of 3, not any stale alternate limit |
| `043_rinovyx_product_taxonomy.cjs` (blob `ebe8d04b8db9...`) | Buyer/media | Product categories and taxonomy | Required product candidate | Reconcile with approved category names and commission mapping |
| `044_rinovyx_category_commission_policy.cjs` (blob `3a9adff6c2cf...`) | Buyer/media | Category-based commission policy | Required financial-policy candidate | Compare rates to latest Founder-approved rates; do not activate from stale constants |
| `045_rinovyx_net_merchandise_commission_basis.cjs` (blob `cbd8e738f22e...`) | Buyer/media | Net merchandise commission basis | Required financial candidate, blocked | Cannot activate until discount/charge evidence and DEC-OFG-03-01 are fully reconciled |
| `046_rinovyx_buyer_checkout_payment_evidence.cjs` (blob `8682454ba364...`) | Buyer | Checkout snapshot, payment instructions and buyer acknowledgement evidence | Required candidate, security review | Keep buyer-facing checkout evidence distinct from bank-confirmed payment and seller commission settlement |
| `047_rinovyx_buyer_capability_status.cjs` (blob `5bbab877e40f...`) | Buyer | Token-scoped buyer checkout status | Required candidate, security review | Preserve token hashing, expiry/revocation and immutable payment-instruction version |
| `048_rinovyx_product_images.cjs` (blob `e2cc34564968...`) | Media | Product image records and scan lifecycle | Deferred until independent scanner | Use fail-closed security branch; no app-role clean attestation |
| `049_rinovyx_buyer_receipt_upload.cjs` (blob `d98dd9596a9b...`) | Media | Buyer receipt upload and file metadata | Deferred until independent verifier | File upload is not bank settlement proof; app-role clean-recording remains prohibited |
| `050_rinovyx_buyer_receipt_finance_review.cjs` (blob `d51bf9fea4e3...`) | Media | Platform finance review of uploaded buyer receipt | Required only after trust redesign | File review must not set a bank-confirmed paid state without bank evidence |
| `041_rinovyx_order_payment_receipts.cjs` (blob `e453b09f14a4...`) | Hybrid | Seller payment receipt / commission settlement evidence | Required candidate, security blocker | Do not conflate seller-to-platform settlement with buyer-to-seller order payment |
| `047_rinovyx_subscription_billing_foundation.cjs` (blob `49bb25e6c205...`) | Subscription | Subscription, invoice, payment attempt/event and audit tables | Deferred from first integration | Original grants allow app updates to verification/entitlement-bearing state; only reconsider after hardened branch and tests |
| `047_rinovyx_order_financial_snapshots.cjs` (blob `b7e51639ea0c...`) | OFG-01 | Immutable order financial snapshot header | Required financial foundation, blocked | Requires canonical migration placement and item freeze invariant |
| `048_rinovyx_order_financial_evidence.cjs` (blob `bffdf9bf32f8...`) | OFG-02 | Item allocations, discount/charge evidence and calculation audit | Required financial foundation, blocked | Revoke app direct evidence inserts; independent attestation required |
| `049_rinovyx_order_financial_consumer_provenance.cjs` (blob `aa670f31d33e...`) | OFG-02 | Snapshot/calculation provenance on receipts and assessments | Required after receipt model reconciliation | Reconcile against buyer receipt and seller settlement lineage before integration |

**Important:** prefix values in this table are source names only. They are not a proposed final sequence. Do not renumber by sorting this table.

## 3. Semantic dependency graph

The following dependency order is based on referenced tables and responsibilities, not numeric prefix:

1. Tenant, identity, platform staff authorization, store, product, customer and order foundations.
2. Order items and order lifecycle guards.
3. Product taxonomy and approved category-to-commission policy mapping.
4. Seller payment instruction versioning and buyer checkout snapshot/acknowledgement.
5. Buyer receipt file storage and independent file integrity/scanning (only after scanner trust boundary exists).
6. Independent bank transaction ingestion/authentication and transaction-to-checkout/order match.
7. Immutable OFG financial snapshot and complete evidence rows, written atomically by a trusted writer after independent evidence verification.
8. Buyer order payment receipt with exact snapshot/calculation provenance.
9. Commission assessment against approved net merchandise basis and policy version.
10. Seller-to-RINOVYX commission settlement receipt, separately verified by platform finance.
11. Commission suspension outbox, triggered from the seller settlement receipt and 24-hour policy.
12. Subscription billing in a separate release boundary after provider callback verification and entitlement controls are hardened.

The product-image scanner and buyer bank verifier are different trust domains. The buyer file upload must never be treated as an authoritative bank event. Seller commission settlement is also a separate money flow and must not be reused as buyer order-payment evidence.

## 4. Conflicts and required resolutions

### C1 — Migration namespace collision

The buyer/media chain uses 042–050 for capacity, taxonomy, commission policy, net basis, checkout, buyer capability, product images and buyer receipt. The hybrid chain uses 042–046 for the commission suspension outbox. OFG uses 047–049 for financial snapshots/evidence/provenance. Subscription uses 047 for subscription billing.

**Resolution:** a migration ownership registry and semantic dependency DAG must be approved before a single integration tree is generated. No prefix rewrite is proposed in this document.

### C2 — Commission policy and basis must be versioned

The buyer branch adds category commission policy and net merchandise basis. The hybrid chain has settlement and commission consumers. The OFG financial snapshot must preserve exact policy/calculation versions.

**Resolution:** define one canonical policy version source and immutable per-order policy capture. Confirm the current Founder-approved rates and the 3-active-product Free limit against runtime constants and tests before activation. Unknown discount/tax/shipping/charge values must remain unknown; never assume zero.

### C3 — Buyer receipt review is not bank verification

The media finance-review function records a review decision on an uploaded receipt and advances buyer checkout review status. That does not independently authenticate a bank credit or prove beneficiary, amount, currency, finality or uniqueness.

**Resolution:** split file review state from bank-match state. Only an independent bank verifier or explicitly approved independent manual bank reconciliation may authorize the trusted OFG receipt writer.

### C4 — Seller settlement outbox depends on the correct receipt

The outbox foreign key points to `rinovyx_order_payment_receipts` and sets due time to receipt time plus 24 hours. This is the seller's commission-settlement flow in the hybrid architecture, not the buyer's initial order payment.

**Resolution:** preserve the outbox dependency on seller settlement evidence, but do not trigger it from buyer receipt upload or bank match. Confirm the business event semantics and receipt naming in the final domain model.

### C5 — Subscription tables must remain a separate gate

The subscription foundation creates invoices, attempts, provider events and subscription audit history. Its original migration grants `infinyx_app` update access to payment verification fields and subscription/invoice status fields. The isolated security branch intentionally revokes direct writes pending constrained functions.

**Resolution:** do not include subscription billing in the first integration candidate. Reconsider only after the hardened migration is reconciled and provider-verification negative tests pass.

### C6 — Product/media upload requires independent scanner

The original media path includes a scan transition. The security branch removes ordinary application ability to assert clean scan state and makes the operation fail closed until an independent scanner identity and attestation exist.

**Resolution:** include image metadata schema only if it is harmless and required; keep upload acceptance/clean transition disabled until independent scanning is provisioned and tested. No AI image enhancement or paid provider activation is implied.

## 5. Preserve / defer / replace decisions

### Preserve as candidate semantics
- Hybrid 24-hour commission-suspension outbox and its progressive claim/lease/recovery guards.
- Free capacity policy at 3 active products.
- Buyer checkout's immutable captured payment-instruction version and buyer acknowledgement.
- Category taxonomy and versioned commission policy, after rate reconciliation.
- OFG immutable financial snapshot and explicit unknown-value semantics.

### Defer
- Product image clean/accepted transitions until independent scanner and object-store evidence exist.
- Buyer payment verified/paid transitions until bank evidence is independently authenticated.
- OFG receipt/commission assessment writes until trusted writer and atomic provenance chain exist.
- Subscription billing and entitlement activation until provider verification and app-role privilege controls pass.
- Any live commission suspension worker until its lease/claim/recovery tests pass on the integrated schema.

### Replace or redesign before integration
- Direct `infinyx_app` insertion into OFG evidence and financial receipt tables.
- Buyer receipt file-review state as a proxy for payment settlement.
- Any use of buyer payment evidence as seller commission settlement evidence.
- Any stale capacity/rate constants that conflict with current Founder decisions.
- Any app-role direct write that can set subscription payment verification or entitlement state.

## 6. Minimum integration candidate contents

A first integration candidate should be limited to:
- shared pre-existing tenant/store/order foundations;
- product capacity, taxonomy and commission policy after explicit value reconciliation;
- buyer checkout/payment-instruction snapshot and acknowledgement after privilege review;
- hybrid commission suspension outbox chain, but only after its seller receipt dependency is canonicalized;
- OFG snapshot/evidence design only when trusted evidence writer and order-item freeze invariants are implemented and tested.

Buyer receipt acceptance, bank matching, seller commission collection, image scan acceptance and subscription entitlement activation remain disabled until their independent trust gates are met.

## 7. Required next artifact

Before any integration branch is created, produce a **canonical object ownership matrix** for every overlapping table, function, trigger, sequence, role, grant and RLS policy. Each object must have:
- one canonical source definition;
- all source branch/blob references;
- consuming application modules and jobs;
- migration prerequisites;
- privilege owner and allowed roles;
- tenant-isolation policy;
- immutable/audit requirements;
- positive and negative tests;
- explicit preserve/replace/defer disposition.

The matrix must be generated from full migration source and runtime call-site inspection, not inferred only from migration filenames.

## 8. Non-authorization

No feature branch was merged, rebased, reset or rewritten. No migration file was renamed, copied, edited or executed. No database was queried. No test was executed. No payment/bank provider, subscription entitlement, commission collection, image scanner, AI provider, or deployment was activated. This is an audit/design artifact only.
