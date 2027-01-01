# RINOVYX Dual Wallet — Persistence and Integration Plan
**Status:** DESIGN ONLY — NOT APPROVED FOR MIGRATION OR FINANCIAL ACTIVATION  
**Date:** 2027-01-01  
**Related:** ADR-2027-01-01, dependency map and gap audit, reducer core PR #428

## 1. Purpose and release boundary

This document translates the approved product contract and source audit into an implementation sequence. It is not a schema migration, does not authorize money movement, and must not be read as proof that wallet functionality is live.

The target must keep the buyer's RINOVYX credit and each seller's financial position distinct while allowing one redemption to affect both sides atomically. The current reducer in PR #428 is a deterministic in-memory projection only. It is not a persistent ledger and is not a financial posting engine.

Release remains blocked until identity binding, persistence, accounting, authorization/RLS, order integration, and exact-head CI all pass.

## 2. Verified current foundations and boundaries

### 2.1 Identity

- Migration 004 creates global `users` and immutable `user_external_identities`, uniquely keyed by OIDC issuer + subject.
- Migration 005 maps tenant memberships to `users.id`; membership is tenant-scoped and is not itself the buyer's global wallet identity.
- `AuthenticatedPrincipal.userId` is a UUID resolved from a verified external identity or trusted web session.
- This provides a suitable canonical internal account identifier after authentication. It does **not** prove ownership of a buyer mobile number.
- No buyer-owned verified-mobile registry and no guest-checkout-to-global-user linking workflow has been established in this audit.
- Seller OTP/terms acceptance fields are not buyer identity proof and must not be reused for buyer linking.

### 2.2 Tenant and order security

- Seller operations use authenticated principal, verified membership, tenant transaction context, permissions and RLS through the existing tenant authorization boundary.
- Orders currently carry tenant-local customer identity; no canonical immutable `buyer_user_id` binding has been proven on the active order model.
- Seller-facing order projections must not expose buyer private contact data. The existing mediated-checkout security gate remains a relevant privacy boundary.
- Global buyer wallet reads cannot be implemented by simply reusing tenant-scoped transaction context.

### 2.3 Financial foundations

- Migration 030 is a tenant-scoped commission and settlement ledger; it is not a cross-domain buyer/seller wallet.
- Migration 033 provides commission adjustments and allocations, not buyer credit.
- Current-main migration 121 defines append-only double-entry journal batches and lines with tenant/order foreign keys. It is tied to the legacy order/deposit/settlement model and does not represent a global buyer account; the staging lineage applied a different content variant under the same filename.
- Current-main migration 132 retires selected delivery-deadline settlement behavior while preserving historical evidence. The populated Neon staging DB applied a different migration 132 (`unknown_attribution_order_intents`) and still retains a partially restricted buyer two-hour response workflow; do not assume main's retirement is present in staging.
- Migrations 047–049 provide immutable order financial snapshots and per-item gross/discount/net allocations, but the active seller-confirmation path still creates `legacy-subtotal-only-v1` snapshots with zero discount/tax/shipping fields. The existence of OFG-02 tables does not establish an active discount-aware consumer.
- Current main contains migration 201, but the staging lineage has multiple pending migration-201 candidates with conflicting names/content. The next migration number must not be selected until the complete migration lineage, file-content variants, database role grants and runner behavior are reconciled.

## 3. Target domain model

### 3.1 Canonical identity and immutable order binding

1. Authenticated buyer identity is the internal `users.id` UUID obtained from a verified principal, never a client-supplied user ID.
2. Guest checkout must verify a buyer-controlled mobile/contact channel before it can be linked to a global buyer identity. Verification provider, recovery, multiple contact points and disputes remain design decisions.
3. Linking must be explicit and auditable. Do not auto-merge identities based on matching names, unverified phone values, seller CRM records, or ambiguous contact data.
4. Once a guest order is linked, persist an immutable identity-binding record containing the canonical buyer ID, verification evidence reference, method/version, timestamp, and the actor/process that performed the link. Do not rewrite historical seller CRM customer IDs.
5. The order must retain a stable buyer identity snapshot for wallet enforcement even if contact details later change. Seller tenant/customer identifiers remain separate from global buyer identity.

### 3.2 Account ownership and isolation

Use explicit account ownership dimensions; do not overload `tenant_id` to represent global buyers.

- **Global buyer owner:** one account namespace per internal buyer UUID and currency.
- **Seller tenant owner:** seller-specific accounts keyed by tenant and currency.
- **Platform owner:** RINOVYX-controlled liability/revenue/receivable accounts, segregated by currency and purpose.
- Buyer credit funded by RINOVYX, seller-funded promotions, seller discounts, cash, commission receivables and seller redemption payables must use separate account codes and source references.
- A seller must never read another seller's accounts or a buyer's global wallet. A buyer may read only their own global wallet. Privileged finance access must be narrowly scoped, audited and independent from tenant membership.

### 3.3 Journal and projection

The persistent design should provide:

- Append-only journal batches with globally unique batch ID, event/source ID, idempotency key, event type, currency and policy version.
- Append-only journal lines with account ID, currency, debit/credit side and positive integer minor-unit amount.
- A deferred database constraint/trigger that requires at least two lines and equal debit and credit totals per batch and currency.
- Unique constraints for source operation and business identity (e.g. one commission assessment per seller tenant/order).
- Immutable event evidence, reversal links and explicit operator/audit provenance.
- A deterministic projection/read model for buyer available/reserved credit, assessed buyer debt, seller commission debt and seller redemption receivable.
- No mutable balance as the sole source of truth. Any cached balance must be rebuildable from the journal/event stream and reconciled.

A cross-party redemption must post all required lines in one database transaction. It must not be split into a buyer debit followed by an independently retryable seller credit.

### 3.4 Accounting intent — not yet a posting specification

The accounting design must preserve these separations:

- RINOVYX grant: platform-funded buyer credit liability, not cash and not seller discount.
- Reservation: encumbrance of available credit; release returns the unredeemed amount. Reservation is not a seller receivable.
- Redemption: extinguish the buyer-credit liability for the redeemed amount and create an equal seller redemption payable/receivable claim against RINOVYX.
- Commission: assess a separate seller commission receivable at the approved trigger and basis. It must not be netted against redemption payable automatically.
- Seller redemption settlement: clear the payable only after a separately authorized, evidenced settlement event. No bank-transfer automation is authorized.
- Seller-funded promotions must use a separate source/account path and must not be recorded as RINOVYX-funded grants.

The debit/credit counterpart for buyer-debt assessment, credit expiry, mixed-tender refunds, and any write-off must not be guessed. Those accounting policies require a separate approved decision and worked examples before a posting function is written.

## 4. Currency and amount invariants

- Store integer minor units; reject floating-point money inputs.
- Every account, journal batch, line and source event must carry the same currency code and minor-unit exponent.
- A redemption is allowed only when buyer credit currency matches the order/seller settlement currency. Do not silently convert currencies or infer an FX rate.
- Currency exponent must come from the canonical currency configuration and be snapshotted with the financial event. Existing tenant currency configuration must be inspected for exact compatibility before migration design.
- Toman/IRR display and conversion semantics remain a release gate. No implicit 10x conversion is permitted.
- Amounts must be positive for postings; zero credit application is allowed only where the event contract explicitly defines it.

## 5. Transaction and authorization boundaries

### Buyer operations
- Derive buyer ID from a trusted authenticated principal.
- Read and mutate global buyer wallet only through a narrowly scoped persistence boundary.
- Never accept a buyer ID in request JSON as authority.
- Guest identity linking must complete before debt enforcement and wallet use; ambiguous identities fail closed.

### Seller operations
- Use the existing authorized tenant operation boundary for seller-owned resources.
- Verify tenant membership, permission, suspension state and RLS inside the transaction.
- Seller may see only its own commission debt and redemption receivable, never the buyer's global wallet balance or unrelated buyer private data.

### Cross-party redemption
- A dedicated service/function must verify the buyer principal, tenant/order relationship, immutable order buyer binding, order status, amount, currency, reservation state and seller account.
- It must lock the relevant buyer account/reservation and seller/order records in a deterministic order to prevent double-spend and deadlocks.
- It must write journal batch, all journal lines, source event and outbox event atomically.
- Idempotency must be enforced by database uniqueness, not only reducer memory.
- SECURITY DEFINER functions, if required for controlled cross-scope posting, must pin `search_path`, disable unsafe row-security bypass except where explicitly justified, validate every input against persisted relationships, have least-privilege ownership and EXECUTE grants, and be covered by adversarial RLS tests.
- Do not weaken or bypass existing RLS policies to make the global wallet work.

## 6. Order and commission integration

The approved commission rule is 7% of final discounted merchandise amount, excluding tax and shipping, assessed once at seller acceptance.

Required order flow:
1. Resolve/verify buyer identity and persist the immutable buyer binding.
2. Create a complete, versioned financial snapshot through the OFG-02 calculation path. Persist gross, discount, net merchandise, tax, shipping, other charges and provenance; unknown values must not silently become zero.
3. Seller acceptance transaction atomically changes the order state, records acceptance evidence, assesses commission exactly once from trusted net-merchandise allocations, and emits a durable outbox event.
4. Commission assessment must use the same currency/exponent as the order snapshot and retain the exact policy/calculation version.
5. Existing fulfilled + seller-receipt commission assessment must be retired from the active path only after a compatibility plan and historical-data preservation review. Historical assessments must not be recalculated or rewritten.
6. Current main still exposes buyer-paid V6 policy acceptance and a reachable buyer-paid deposit order-intent route. Payment is disabled, but draft order intents and deposit snapshots can be created. These paths are not yet blocked or retired; they must be replaced by a versioned seller-paid checkout cutover and proven unreachable for new orders before wallet integration or any payment activation.

## 7. Required persistence components (conceptual, names provisional)

| Component | Ownership / purpose | Mandatory safeguards |
|---|---|---|
| Buyer identity binding | Global buyer UUID ↔ verified contact evidence | unique active binding, immutable audit, explicit recovery |
| Wallet accounts | Global buyer, seller tenant, platform, per currency | owner-scope checks, unique account codes, no cross-owner reads |
| Journal batches | Durable financial source events | append-only, idempotent source keys, policy version |
| Journal lines | Double-entry postings | same-currency balance, positive minor units, immutable |
| Reservations | Buyer credit held for one buyer + tenant + order | globally unique reservation ID, amount conservation, expiry/release state |
| Wallet event/outbox | Reliable cross-domain integration | transactional outbox, idempotent consumer, retry-safe |
| Projection/read model | Buyer and seller balances | rebuildable, scoped reads, reconciliation checks |
| Admin review evidence | Debt, reversal, manual settlement approvals | independent reviewer, immutable case evidence, audit trail |

These are logical components, not approved SQL table names or migration instructions. Avoid creating duplicate accounting engines if a safe extension of existing ledger primitives is demonstrated; however, do not force global buyer data into the tenant-only schema of migration 030 or the legacy order/deposit model of migration 121.

## 8. API and UI boundaries

Planned API capabilities (not currently implemented):
- Buyer: read wallet balance/history; view credit grant source and expiry if expiry is later approved; view debt cases and dispute status.
- Buyer: reserve/redeem/release credit only through order-authorized flows, not arbitrary balance mutation.
- Seller: read commission debt and RINOVYX redemption receivable separately; submit/inspect settlement evidence only after the settlement mechanism is approved.
- Finance/admin: approve grant, buyer-debt case, commission reversal and seller redemption settlement under separate permissions and two-person review where risk warrants.
- No API may allow a seller to create buyer debt or directly debit a buyer wallet.
- No buyer credit withdrawal, transfer to bank, or cash-out.
- No payout automation, payment gateway, custody or bank API is introduced by this plan.

## 9. Unresolved product/accounting decisions — hard blockers

1. **Seller redemption settlement:** mechanism and timing (manual cash transfer, seller credit, another method, or later combination). No automatic netting with commission.
2. **Credit expiry:** whether credit expires, when, notice and treatment of expired balances.
3. **Mixed-tender refund:** routing and timing when an order paid partly by buyer cash directly to seller and partly by RINOVYX credit is cancelled/returned; who returns cash and how RINOVYX reverses its share.
4. **Buyer identity:** mobile verification provider, ownership challenge, recovery, number changes, multiple numbers, recycled numbers, duplicate accounts and disputes.
5. **Guest checkout:** exact pre-order versus post-order verification point and what seller can see before linking.
6. **Buyer debt accounting:** recognition, evidence, appeal window, credit application consent/policy, write-off and settlement treatment.
7. **Currency:** exact IRR/toman minor-unit and display contract; cross-currency wallet use is not assumed.
8. **Seller-funded benefit:** full product semantics, funding and refund behavior; only source segregation is required now.
9. **Manual settlement evidence:** accepted evidence types, reviewer roles, dual approval thresholds and reconciliation process.

No persistence migration or customer-facing API should ship while any decision needed for its operation remains unresolved.

## 10. Implementation sequence and acceptance gates

### Gate A — source and contract closure
- Complete the current-main call-graph review for identity resolution, order acceptance, OFG-02 calculation, commission assessment, journal helpers, RLS, migration runner and all consumers of retired paths.
- Resolve the product/accounting blockers that affect the proposed operation.
- Freeze event schemas, source references, idempotency scopes and state transitions.

### Gate B — persistence and security design
- Choose global-versus-tenant account ownership and RLS model.
- Specify exact journal postings with worked examples and balanced debit/credit tables.
- Specify transaction locks, concurrency and idempotency keys.
- Review all SECURITY DEFINER functions and grants.
- Recheck migration inventory/runner; only then assign the next migration number.

### Gate C — migration and persistence tests
- Forward-only migration; no rewrite or deletion of historical rows.
- Append-only journal and reservation evidence.
- Database-enforced balanced batches and unique source/idempotency constraints.
- RLS tests for buyer A vs buyer B, seller A vs seller B, seller vs buyer-private data, and finance/admin scopes.
- Concurrency tests for simultaneous reserve/redeem/release and duplicate retry.
- Upgrade tests against representative historical schemas/data.

### Gate D — application integration
- Buyer identity linking and immutable order binding.
- Buyer wallet APIs and seller financial read models.
- Atomic cross-party redemption and outbox consumer.
- Order acceptance commission trigger and versioned net-merchandise basis.
- Manual review and evidence flows; no automatic bank transfer.

### Gate E — financial acceptance
- Reconcile every journal batch and account balance.
- Verify no commission/redemption netting.
- Verify 7% calculation with discounts and excluded tax/shipping examples.
- Verify reversals and mixed-tender refund cases.
- Run full CI and PostgreSQL/RLS integration against exact final head SHA.
- Release only after all blockers and critical findings are closed.

## 11. Current implementation status

| Area | Status |
|---|---|
| Global internal user identity | Existing OIDC/session identity; buyer mobile ownership not established |
| Buyer wallet persistent ledger | An older platform-fee-only buyer wallet schema exists in Neon staging but is empty and is not the approved merchandise-credit dual wallet |
| Seller wallet persistent receivable | No seller receivable/payable table or account exists in staging; not implemented as dual wallet |
| Reducer core | Partial pure projection in PR #428; not a ledger |
| Buyer-to-order canonical binding | Not established in active order model |
| RINOVYX grant source/idempotency | Reducer-level only; DB constraints absent |
| Reservation identity | Explicit ID in reducer; no persistence or concurrency control |
| Commission at seller acceptance | Not implemented; current path differs |
| Discount-aware active order snapshot | Not implemented in active seller-confirmation path |
| Cross-party atomic redemption | Not implemented |
| RLS and global buyer wallet API | Not implemented |
| Seller redemption settlement | Product mechanism unresolved; no payout automation |
| Production readiness | **NOT READY — RELEASE HOLD** |

## 12. Non-regression rules

- Keep buyer credit separate from cash and from seller-funded benefits.
- Keep seller commission debt separate from seller redemption payable; no automatic offset.
- Preserve seller direct payment model; RINOVYX is not a payment custodian.
- Keep seller CRM identity separate from global buyer identity.
- Never expose buyer private contact details through seller wallet APIs.
- Do not activate old deposit, two-hour deadline, buyer-paid fee or delivery-settlement flows.
- Preserve historical ledger rows, commission assessments, payment evidence and audit records.
- Keep legacy buyer receipt-evidence, receipt-confirmation and buyer-token status endpoints fail-closed; do not re-enable buyer-to-seller payment receipt verification inside RINOVYX.
- Any truly retired code/API/migration must be recorded in the central Deprecated/Retired register with replacement, reason, dependencies, historical data and safe-removal status.


## 13. Approved buyer-credit capture boundary and remaining dependencies

The founder has approved seller acceptance as the exact buyer-credit capture trigger. The buyer must first confirm the final server-generated quote and explicitly authorize the exact credit amount. Until the seller accepts, the credit remains reserved and is not consumed.

At the seller-acceptance transition, one atomic, idempotent database transaction must:
- validate the buyer, seller tenant, order, immutable quote/snapshot, reservation, currency and exact amount;
- consume the reserved buyer credit exactly once;
- create an equal seller-redemption payable/receivable position;
- assess the seller's 7% commission once from trusted final discounted-merchandise allocations, excluding tax and shipping;
- transition the order to accepted and write durable source/outbox evidence.

If any posting or validation fails, the order acceptance and all financial postings must roll back together. If the seller rejects or the offer expires before acceptance, release the reservation without consuming it. Buyer-credit capture and seller commission assessment remain separate ledger events and accounts; do not net them.

Remaining hard blockers include seller redemption settlement method/timing, the scope of the approved 2,000,000-toman seller settlement cap (per settlement vs total outstanding/eligible receivable), credit expiry, mixed-tender refunds, post-acceptance cancellation, seller non-performance, returns, disputes and authorized compensating-entry evidence. Do not enable these operations until their policies are specified and tested.


## 14. Worked financial example and journal separation

This example illustrates the approved product economics; it is not a final statutory chart of accounts or a live posting instruction.

**Order assumptions**
- Final merchandise value after seller discount: 2,000,000 IRR.
- Tax and shipping: excluded from commission basis.
- RINOVYX buyer credit captured: 200,000 IRR.
- Buyer pays seller directly: 1,800,000 IRR.
- Seller commission rate: 7%.
- Seller commission: 140,000 IRR.

**Economic result**
- Seller sale consideration remains 2,000,000 IRR.
- RINOVYX owes seller 200,000 IRR for the RINOVYX-funded credit captured.
- Seller separately owes RINOVYX 140,000 IRR commission.
- The two obligations remain separately visible and legally/accountingly distinct; no automatic 60,000 IRR net settlement is inferred.

**Conceptual journal events**

| Event | Debit | Credit | Amount |
|---|---|---|---:|
| RINOVYX grant (accounting counterpart requires approval) | Approved grant expense / contra-revenue account — TBD | Buyer credit liability | 200,000 IRR |
| Credit reservation | No general-ledger posting; reserve subledger encumbrance only | — | 200,000 IRR |
| Credit capture/redemption | Buyer credit liability | Seller redemption payable | 200,000 IRR |
| Seller commission assessment | Seller commission receivable | Commission revenue | 140,000 IRR |
| Verified manual seller redemption settlement | Seller redemption payable | Approved cash-clearing account | 200,000 IRR |

The grant's debit account and recognition timing require accounting approval. The manual settlement credit account must be selected only after the actual settlement method and evidence process are approved. The table does not authorize bank transfer automation, custody, or cash clearing without evidence.

**Reconciliation invariants**
1. Buyer credit liability decreases by exactly the captured credit amount.
2. Seller redemption payable increases by exactly the same captured amount.
3. Seller commission receivable is calculated from net merchandise, not reduced by RINOVYX credit tender.
4. Tax, shipping and other charges are excluded from the commission base.
5. Buyer direct cash payment is outside RINOVYX custody and must not be booked as RINOVYX cash received.
6. Commission receivable and seller redemption payable remain separate accounts, statements and settlement processes.
7. Every batch balances per currency; no cross-currency or implicit IRR/toman conversion is permitted.


## 15. Live staging schema and migration-lineage blocker — verified read-only

The populated Neon staging database is not on current main's migration lineage. It has 195 applied migration names through 199 and matches the filename sets in two unmerged candidate branches: PR #365's `integration/rinovyx-v1-staged-finance-20261222` and the separate `fix/rinovyx-v1-integration-candidate-20261226` branch. PR #365, PR #381, PR #382 and PR #388 remain Draft/open; none is merged to main.

A full Git tree comparison shows:
- Current main has 129 migration files; the staging ledger has 195 applied names.
- 68 applied migration filenames are absent from current main.
- Of the applied filenames that also exist in main, exactly seven files (039, 074, 078, 119, 121, 123 and 131) have different source blob SHAs; 120 applied files match main by both name and content.
- The staging migration ledger stores filenames, not source checksums, so it cannot independently attest which SQL content variant was executed for those seven files.
- Staging already applied `132_rinovyx_unknown_attribution_order_intents`; current main instead has `132_rinovyx_retire_delivery_deadline_workflow`. Pending migration 201 has three non-interchangeable variants: current main and PR #365 share `201_session_revocation_executor_least_privilege.cjs` but differ in content (the PR #365 version additionally provisions a LOGIN worker); neither grants the OIDC session-store table ACLs missing in staging. The separate `fix`/PR #369 candidate uses `201_rinovyx_runtime_oidc_session_acl.cjs`, which grants the required session and identity reads/writes. No migration 201 is applied. These distinct concerns need unique forward-only migrations on the reconciled lineage; do not apply a candidate by prefix assumption.

The staging database contains an older buyer platform-fee-credit wallet and split fee-checkout schema (migrations 172–186), but all buyer wallet, ledger, reservation, checkout, journal, approval, remedy, deposit and seller-policy-acceptance counts are zero. Its four platform accounts are buyer credit liability, platform-fee cash clearing, platform-fee remedy expense and platform-fee revenue. No seller redemption receivable/payable account or seller wallet table exists. This schema is not a reusable implementation of the approved RINOVYX-funded merchandise credit + seller receivable model.

A live ACL query further confirms that both `infinyx_app` and `rinovyx_runtime` can execute the encrypted deposit order-intent writer, deposit-payment declaration function, seller receiving-instructions reader and buyer contact/shipping readers. They cannot execute any inspected overload of the old direct-settlement order-intent function. The staging database therefore retains a callable buyer-deposit path, not a callable direct-settlement replacement; the UI still blocks payment and has no buyer-facing declaration caller.

The staging database also retains the buyer two-hour delivery-response function and an enabled delivery-settlement trigger; the automatic expiry worker is not executable by app/worker roles, but the buyer response function remains callable and still applies late-response outcomes. Current-main migration 132 has not been applied to this database.

The intended restricted runtime role `rinovyx_runtime` lacks the web-session and OIDC identity/security table privileges required by `src/web/session-store.ts`. The `rinovyx_app` role is highly privileged (CREATEDB, CREATEROLE, REPLICATION, BYPASSRLS and `neon_superuser` membership); no dedicated `rinovyx_migrator` role exists. Do not use the privileged identity for application traffic or run the migration workflow until a dedicated migration login and exact runtime ACLs are provisioned and verified.

Render's live backend preview deploy is on a branch whose deployed commit contains migrations only through 110; the Neon staging DB is at 199. The service's environment-group/database mapping is not visible, so the two must not be assumed connected.

**Implementation consequence:** Do not design a new migration number, reuse the legacy buyer-fee wallet tables, apply current-main migration 132/201, or switch the Render service to the staging database yet. First reconcile the applied migration lineage and source hashes, verify deployment/database mapping, provision least-privilege migration/runtime identities, and approve the forward-only migration plan. This section records read-only environment findings; no database, deployment or secret was changed. Only the documentation on the Draft PR #429 branch was updated.


## 14. Founder scope update — seller commission wallet only (2027-01-02)

The current RM10 release excludes the buyer wallet entirely. Do not create buyer-global credit accounts, buyer balance/reservation/capture flows, buyer debt, or seller redemption payable for buyer credit. The only wallet in scope is the seller-tenant commission wallet.

- Assess the seller's fixed 7% commission exactly once at seller acceptance using an immutable final discounted-merchandise snapshot; exclude separately stated tax and shipping.
- Record seller commission obligation independently from any later payment confirmation. A balance marked outstanding is not cash held by RINOVYX.
- Do not mark commission paid without an approved and evidenced payment-confirmation workflow. Payment method, verification authority, evidence, reconciliation, partial/duplicate/overpayment handling and reversal policy remain open decisions.
- Seller account reads/writes remain tenant-isolated. Use append-only postings, unique source-event idempotency and atomic order-acceptance/commission assessment.
- Buyer credit, buyer debt, seller credit-redemption payable, automated payout, bank integration and netting are excluded from RM10.
- The previously approved 2,000,000-toman cap is not automatically a commission-wallet limit; its scope remains unresolved.

This section supersedes the buyer-credit and seller-redemption portions of the earlier persistence plan for RM10. Preserve earlier material as historical evidence; do not delete old migrations or data. Documentation only; no runtime/schema/database change is authorized by this update.
