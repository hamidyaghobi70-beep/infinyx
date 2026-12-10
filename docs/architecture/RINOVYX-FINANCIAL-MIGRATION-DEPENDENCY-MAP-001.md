# RINOVYX Financial Migration Dependency Map
**ID:** RINOVYX-FIN-MIGRATION-MAP-001  
**Revision:** R0.1.0  
**Status:** DRAFT — READ-ONLY SCHEMA INVENTORY AND DESIGN — NOT APPROVED FOR IMPLEMENTATION  
**Baseline branch:** feature/rinovyx-hybrid-revenue-architecture  
**Baseline commit inspected:** eae0b5c3dc27dfaeec08649f63cdaf269ae73b39  
**Parent:** RINOVYX-FIN-IMPLEMENTATION-BLUEPRINT-001

> Governance: this document records repository evidence and proposes a safe dependency order. It does not authorize migration drafting/execution, schema changes, grants/RLS changes, code changes, provider connections, workers, financial operations, merge, release or deployment. PR #177 must remain Open/Draft/Not Merged.

## 1. Executive result

The current branch contains a substantial commission persistence chain, an order schema, a seller payment receipt, and a dormant commission outbox. It does **not** contain a registered executable subscription migration or AI usage/provider-cost migration in the `migrations/` directory. Subscription SQL exists as a design artifact, and PostgreSQL subscription adapters exist but explicitly require proposed tables and are not wired to an API/provider.

The key financial schema mismatch remains: `orders` stores subtotal and total as equal values; commission assessment reads `total_minor_units`; payment receipt requires full order total. No persisted merchandise-discount/tax/shipping decomposition is present in migration 026. Consequently the approved net-merchandise commission basis is not yet represented by runtime schema.

**Disposition: READ-ONLY INVENTORY COMPLETE FOR THE REVIEWED FILES; MIGRATION DESIGN NOT READY FOR IMPLEMENTATION.** Resolve the migration inventory/validation issue and complete the order financial contract before writing executable migrations.

## 2. Verified migration inventory and dependencies

The recursive Git tree at the baseline commit exposed the following relevant paths. This is repository-tree evidence, not proof that a particular database has applied every migration.

| Migration | Verified responsibility | Dependencies / design notes |
|---|---|---|
| 023 `rinovyx_store_profile_and_products` | Store/product foundation | Predecessor for order items and product snapshots |
| 024 `rinovyx_customers_and_leads` | Customer/lead foundation | Predecessor for order customer references |
| 026 `rinovyx_orders` | `orders`, `order_items`, lifecycle/total guards, tenant RLS | Depends on tenant/store/product/customer schema; currently subtotal = total = sum of item lines |
| 029 `rinovyx_marketing_campaigns` | Campaign attribution domain | Required by commission assessment campaign FK |
| 030 `rinovyx_daily_settlement_ledger` | Commission assessments, daily statements/items, payment submissions, suspension records, reminders, commission-only ledger | Depends on orders and campaigns; ledger is not a Subscription or AI ledger |
| 030 `rinovyx_lead_conversion_tracking` | Adds customer conversion timestamp/index | Shares numeric prefix 030 with the settlement migration; requires migration-runner ordering and applied-history verification |
| 031 `rinovyx_settlement_idempotency_guards` | Payment-submission idempotency and active-suspension uniqueness | Depends on settlement tables from 030 |
| 032 `rinovyx_commission_disputes` | Commission disputes | Depends on assessments/statements from 030 |
| 033 `rinovyx_financial_adjustments` | Commission adjustments and statement allocations; dispute-state expansion | Depends on 030 and 032 |
| 034 `rinovyx_store_commission_rate_rules` | Immutable versioned store commission-rate rules | Exists as storage only; rate provisioning/acceptance remains incomplete |
| 035–040 | Suspension cutoff, disputed statement amounts, submitter separation, identity/session boundary, platform staff authorization, suspension reason audit | Commission and security hardening; inspect each migration at the exact implementation candidate before changes |
| 041 `rinovyx_order_payment_receipts` | Immutable seller full-payment receipt with DB-owned `received_at`, tenant RLS and grants | Depends on 026 and users; receipt must equal the complete order total |
| 042 `rinovyx_commission_suspension_outbox` | Durable 24-hour evaluation intent tied to receipt | Depends on 041; database queue only, not worker activation |
| 043–046 | Outbox state guards, claim guards, lease tokens, expired-lease recovery | Sequentially extend 042; no worker activation is implied |

Other identity/security migrations 001–022 establish tenant, membership, user/session, audit and authorization foundations. Their exact role/grant behavior must be tested under the actual runtime DB role before any new financial schema is approved.

### 2.1 Migration inventory and ordering verification

Two files share numeric prefix `030`: `030_rinovyx_daily_settlement_ledger.cjs` and `030_rinovyx_lead_conversion_tracking.cjs`. The repository pins `node-pg-migrate@7.6.1` in `package.json` and `package-lock.json`. The exact upstream v7.6.1 source was inspected: `getTimestamp` parses the numeric prefix; the runner sorts by timestamp and, when equal, by `name.localeCompare`. Thus these two distinct migration names have a deterministic lexical tie-break in the pinned version: daily-settlement precedes lead-conversion. Current evidence does **not** establish a duplicate migration-name collision or prove that an applied database is broken.

A separate validation omission is confirmed: `package.json` script `db:migrate:check` explicitly syntax-checks `030_rinovyx_daily_settlement_ledger.cjs` but omits `030_rinovyx_lead_conversion_tracking.cjs`. The CI workflow also invokes `npm run db:migrate:up`, which loads the migration directory, so the omission is in the explicit syntax-check list, not evidence that CI deliberately excludes the file from migration execution.

**Required pre-migration gate:** keep existing filenames stable; add the omitted file to the syntax-check inventory only under separate implementation authorization; inspect the applied migration ledger in a controlled non-production database and compare recorded names/order with the pinned runner's deterministic order. Do not rename an already-applied migration or alter migration history casually.
## 3. Order and commission schema findings

### 3.1 Migration 026 — current order model
Verified structures:
- `orders`: tenant, customer, status, currency/exponent, `subtotal_minor_units`, `total_minor_units`, lifecycle timestamps.
- `order_items`: product snapshot, quantity, unit price, line total and currency.
- Constraint requires `total_minor_units = subtotal_minor_units`.
- Deferred consistency trigger requires order subtotal to equal the exact sum of item line totals.
- Confirmed order commercial fields are immutable; item changes are draft-only.
- RLS is enabled and forced on orders and items.

Not present in this migration: separately stored merchandise discount, tax, shipping, other charge, allocated discount per line, net merchandise amount, refund component allocation or a financial snapshot version.

### 3.2 Commission migration 030 and runtime
- Assessment stores `eligible_net_minor_units`, rate basis points and commission amount.
- Assessment is unique per tenant/order and linked to campaign and order.
- The API source currently reads `total_minor_units` and documents it as the merchandise basis because separate tax/shipping fields do not exist.
- This is a legacy compatibility path, not proof of DEC-FIN-02 compliance.
- Rate-rule table 034 is immutable and versioned, but the route explicitly disables merchant self-service rate mutation and notes platform provisioning/Founder-approved rate is absent.
- The existing commission ledger is explicitly commission-only; do not reuse it for Subscription or AI credits/costs.

### 3.3 Migration 041 — receipt boundary
- One immutable full-payment receipt per tenant/order.
- Amount and currency/exponent must equal the complete `orders.total_minor_units` snapshot.
- `received_at` is database-owned via `clock_timestamp()`.
- App role receives SELECT/INSERT and is denied mutation privileges.
- This implements a seller attestation boundary, not a payment gateway or independent proof that customer funds cleared.

**Design consequence:** order decomposition must be introduced before changing commission assessment. Receipt amount remains the full customer payable amount, while commission basis is a separately computed net merchandise amount. These values must not be conflated.

## 4. Target migration waves — proposed, not executable

No numeric migration filenames or SQL are approved by this document. Exact filenames and SQL must be derived only after inventory reconciliation and Founder implementation authorization.

| Proposed wave | Scope | Safe design boundary | Exit evidence |
|---|---|---|---|
| P0 | Migration inventory reconciliation | Resolve duplicate 030 prefix/check-script omission; inspect applied migration history | Deterministic migration manifest and clean syntax check of every file |
| P1 | Order financial decomposition | Additive, versioned order snapshot/component representation; preserve legacy columns and old readers | Arithmetic, currency, immutability and tenant constraints proven |
| P2 | Historical order classification | Backfill only facts recoverable from source evidence; never invent tax/shipping/discount | Dry-run reconciliation, unknown/legacy classification, no unexplained variance |
| P3 | Commission shadow calculation | Compute net merchandise basis from new snapshot without posting or altering payable balances | Old/new comparison, campaign/fulfillment/receipt/agreement eligibility tests |
| P4 | Commission controlled cutover | New assessment input behind an explicitly approved feature boundary | Exact-HEAD acceptance; legacy assessment history preserved |
| P5 | Subscription persistence | Convert reviewed schema draft into a versioned migration set; catalog, subscription, invoice, payment event, audit and refund entities | PostgreSQL constraints, RLS/grants, adapter tests and lifecycle acceptance |
| P6 | AI usage and provider-cost persistence | Separate customer credit ledger/reservation from provider cost evidence/reconciliation | Atomic reservation, exactly-once settlement, UNKNOWN_OUTCOME and reconciliation tests |
| P7 | Cross-domain operational/read models | Read-only reporting, reconciliation, backup/restore and dormant outbox contracts | Independent ledger reconstruction and recovery evidence |

P5 and P6 may be designed in parallel after shared tenant, money, event, idempotency and audit contracts are approved. They must remain separate physical financial domains.

## 5. Order migration design requirements

The future order schema must preserve at least these logical facts:
- Merchandise subtotal before discount.
- Order-level discount and deterministic line allocation, with exact allocation sum.
- Net merchandise amount used for commission.
- Tax, shipping and other charges as distinct typed components.
- Full customer payable amount used by receipt and seller reconciliation.
- Currency code, ISO minor-unit exponent, original display denomination and conversion-rule version.
- Immutable confirmed-order financial snapshot version and calculation-rule version.
- Refund/return/chargeback allocations against original components, with append-only correction references.

Required arithmetic:
- net merchandise = merchandise subtotal − allocated merchandise discount.
- customer payable = net merchandise + tax + shipping + other payable components.
- receipt amount = verified seller-attested full customer payable.
- commission eligible base = net merchandise only, after order is fulfilled, campaign attribution is valid, payment receipt exists and effective accepted agreement applies.

Do not update historical confirmed orders in place to fabricate decomposed components. Rows without trustworthy source evidence must be explicitly classified as legacy/unreconstructable and excluded from new commission calculation unless an approved evidence-based remediation exists.

## 6. Subscription and AI persistence readiness

### Subscription
A SQL schema draft and PostgreSQL adapters exist in the repository. The adapters state that the proposed tables must exist and that the adapter is not wired to an API/provider. The schema draft is not an executable migration and must undergo contract-to-adapter review before migration authoring. Verify:
- composite tenant FKs and catalog ownership boundaries;
- RLS/FORCE RLS and effective grants for every tenant table;
- invoice snapshot immutability;
- payment-event authenticity/replay evidence and fingerprint semantics;
- CAS lifecycle transition + audit atomicity;
- refund workflow, idempotency and UNKNOWN_OUTCOME;
- no entitlement activation from client redirect or unverified callback.

### AI usage and provider cost
No AI usage/customer credit or provider-cost migration appears in the reviewed migration directory. Do not create one until the logical contract is mapped to adapter/repository ownership and provider measurement dimensions. Separate:
- allowance grant and customer credit reservation/settlement/release;
- provider attempt and raw usage evidence;
- provider price schedule and cost observation;
- reconciliation discrepancy and manual resolution.
No shared balance with Subscription or Commission.

## 7. Tenant security and operational migration controls

- Every tenant-owned table requires tenant key strategy, composite tenant FKs, ENABLE + FORCE RLS, explicit tenant predicate and least-privilege grants.
- Test using the actual `infinyx_app` runtime role and platform-finance role; table-presence checks alone are insufficient.
- Test transaction-scoped `app.tenant_id` cleanup on success, thrown error and rollback, including pooled connection reuse.
- Avoid broad PUBLIC grants and SECURITY DEFINER unless separately threat-modeled and reviewed.
- New immutable records need append-only triggers/privileges and evidence that corrections are linked events, not row rewrites.
- Outbox migrations create durable intent only. Worker deployment/activation and each financial effect remain separate approvals.
- Tenant deletion/retention semantics must be reconciled with DEC-FIN-10 and legal retention advice. Financial history must not be silently cascade-deleted.

## 8. Required pre-implementation evidence

1. Exact current branch/HEAD and complete recursive migration manifest.
2. All migration files syntax-checked, including both 030 files.
3. Exact migration runner version/configuration and deterministic ordering semantics.
4. Non-production applied migration ledger and schema snapshot; no production credentials/data required for design.
5. Migration dependency graph and rollback/forward-correction plan.
6. Existing rows counts and quality profile for orders, order_items, receipts, assessments, statements, disputes, adjustments and ledger, using authorized non-production or appropriately minimized evidence.
7. Historical order reconstruction feasibility matrix; no invented missing financial components.
8. RLS/grant matrix under actual roles and cross-tenant negative tests.
9. Backup/restore and independent ledger reconstruction proof.
10. Exact-HEAD test evidence and independent technical review.
11. Written Iran legal/accounting sign-off before commercial billing or financial activation.

## 9. Findings requiring explicit disposition

| Finding | Severity | Required disposition |
|---|---|---|
| Order total is constrained equal to subtotal; no discount/tax/shipping component model | Critical for commission correctness | P1 order contract/schema redesign before commission cutover |
| Assessment currently reads gross `total_minor_units` as merchandise basis | Critical for DEC-FIN-02 | Shadow calculation and controlled cutover after P1 |
| Two migration files use prefix 030; pinned v7.6.1 tie-break is lexical | Ordering is deterministic in pinned runner; still verify applied history | Keep filenames stable; reconcile history in controlled non-production DB |
| `db:migrate:check` omits the second 030 file | Validation gap | Update check inventory only after explicit implementation authorization |
| Subscription schema exists as draft, no executable migration | Billing not operational | P5 after design/adapter/security review |
| No AI usage/provider-cost migrations | Metering not operational | P6 after contract and adapter design |
| Commission rate table exists but acceptance/provisioning path is absent | Commercial blocker | Approved rate and controlled platform workflow |
| Existing commission ledger is commission-only | Boundary risk | Keep Subscription and AI ledgers separate |
| Outbox is persisted but worker dormant | Operational hold | No worker activation in this scope |
| Legal retention and tenant deletion semantics need review | Compliance/data integrity risk | Written counsel/accounting decision |

## 10. Approval record

**Status:** DRAFT — READ-ONLY SCHEMA INVENTORY AND DESIGN — NOT APPROVED FOR IMPLEMENTATION.

This map does not authorize migration drafting, execution, schema changes, RLS/grant/role changes, provider integration, worker activation, customer billing, commission collection, publication, merge, release or deployment. Those actions require separate explicit Founder authorization. PR #177 must remain Open/Draft/Not Merged.
