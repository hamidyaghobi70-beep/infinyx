# RINOVYX Buyer Receipt to Seller Receipt — Timestamp Bridge 001

**Status:** Integration design only — not implemented  
**Scope:** PR #174/#175 buyer checkout and receipt review, existing order-payment receipt migration 041, 24-hour commission settlement policy  
**Release gate:** Do not derive a seller settlement deadline from buyer upload or finance-review timestamps.

## 1. Verified timestamp sources

### Existing seller full-payment receipt — migration 041

The hybrid-revenue lineage's migration `041_rinovyx_order_payment_receipts.cjs` creates `rinovyx_order_payment_receipts` with:

- `assertion_type = 'seller_full_payment'`;
- database-owned `received_at timestamptz NOT NULL DEFAULT clock_timestamp()`;
- `recorded_by_user_id` referencing the seller/platform user;
- one immutable receipt per tenant/order;
- amount and currency/exponent must equal the complete confirmed/fulfilled order total;
- UPDATE and DELETE are denied by an immutable trigger and runtime-role grants.

This is a seller full-payment assertion timestamp. It is not the buyer's upload timestamp and it is not the finance review timestamp.

### Buyer receipt upload and finance review — migrations 049/050

The buyer receipt flow uses a separate table, `rinovyx_buyer_payment_receipts`:
- Migration 049 records upload evidence and `submitted_at`.
- The clean-upload path creates a `scan_clean` event; this proves only the file scan result, not that money reached the seller.
- Migration 050 records finance review decisions and review-event `occurred_at`; it changes the buyer checkout's payment state to `verified` or `rejected`.
- The buyer receipt review path does not insert a row into `rinovyx_order_payment_receipts`, and the buyer receipt table has no seller `received_at` field.

Therefore these events are distinct:
1. buyer submitted a receipt image/document;
2. the upload passed malware scanning;
3. platform finance reviewed the buyer's evidence;
4. seller asserted that the full payment was received;
5. seller's 24-hour commission settlement deadline began from the seller receipt's database-owned `received_at`.

No one timestamp may be substituted for another.

## 2. Confirmed integration gap

The current buyer receipt review flow can reach buyer checkout state `verified`, but the reviewed migrations/routes do not create or link the immutable seller full-payment receipt required by the 24-hour settlement clock. Conversely, migration 041's seller receipt has no buyer receipt ID, finance-review event ID or buyer-checkout provenance field in its current definition.

Until this bridge exists, the platform must not:
- start the 24-hour seller commission deadline from buyer `submitted_at`;
- start it from file scan completion;
- start it from platform finance review `occurred_at`;
- infer seller receipt from buyer checkout `verified`;
- mark a commission settlement as due or overdue without the required seller receipt evidence.

## 3. Required bridge contract

Before the buyer payment flow is activated, define one explicit, tenant-scoped, idempotent transaction that links the verified buyer-payment evidence to the seller's full-payment receipt assertion.

At minimum it must:
- require a buyer checkout and buyer receipt in the same tenant/order;
- require a finance review state that is eligible for the next step;
- bind the exact order, amount, currency and exponent to the immutable order/payment snapshot;
- require a distinct seller-authenticated assertion that full payment was received, unless an independently authoritative bank evidence source is explicitly adopted;
- create the immutable `rinovyx_order_payment_receipts` row exactly once, with database-owned `received_at`;
- link the seller receipt to the buyer receipt and finance-review event through immutable provenance fields or an append-only bridge event;
- record seller actor, platform reviewer, correlation ID and evidence references without exposing buyer PII to the seller;
- reject mismatched amount/currency, cross-tenant/order links, duplicate assertions and conflicting receipt evidence;
- preserve correction, reversal and dispute as append-only events; never rewrite `received_at` or the original receipt;
- make the settlement due time a deterministic derived value: `settlement_due_at = received_at + 24 hours`;
- keep the existing DEC-FIN-09 behavior: notice and independent manual review after the deadline; no automatic suspension in V0.1.

If seller acknowledgement is not the intended business event, the Founder must select the authoritative evidence source and define its event time before implementation. The platform must not silently choose buyer upload time or finance review time.

## 4. Required tests

On a disposable synthetic PostgreSQL database after migration lineage reconciliation:

- Buyer upload alone does not create seller receipt or settlement deadline.
- Malware scan clean alone does not create seller receipt or settlement deadline.
- Finance review verification alone does not create seller receipt or settlement deadline unless the approved bridge explicitly records the authoritative receipt event.
- A valid seller assertion creates exactly one immutable receipt with database-owned `received_at`.
- Duplicate/replayed seller assertion returns the original receipt and does not reset `received_at`.
- Cross-tenant/order buyer receipt, review event or order references are rejected.
- Amount, currency or exponent mismatch is rejected.
- Buyer PII is not exposed in seller-facing receipt/settlement read models.
- `settlement_due_at` is always derived from the immutable `received_at`, never client input or review timestamp.
- Dispute/reversal does not erase or backdate the original receipt.
- At/after the 24-hour deadline, only the approved notice/manual-review workflow is available; no automatic suspension.
- Runtime-role grants and RLS are tested using actual `infinyx_app` and platform-finance identities.

## 5. Migration and activation controls

- Migration 041 belongs to the hybrid-revenue lineage; buyer migrations 046/047/048–050 are from diverged branches. Resolve the complete migration graph before adding any bridge migration.
- Do not alter or rename migration 041 or rewrite existing financial history.
- Any bridge migration must be forward-only, uniquely numbered after the final chain is approved, and tested on disposable PostgreSQL.
- No production/private-demo DB migration, buyer checkout activation, seller settlement automation, payment collection, commission posting, merge or deployment is authorized by this design.

**Disposition:** Critical financial-timestamp integration gate. The buyer receipt's `submitted_at` and finance review's `occurred_at` are not interchangeable with seller receipt `received_at`.
