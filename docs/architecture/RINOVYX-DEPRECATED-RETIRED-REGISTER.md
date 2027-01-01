# RINOVYX Deprecated / Retired Register

**Status:** Initial evidence-backed register  
**Baseline:** `main` at `8daf345e48ca09194e50719efedc57856a30e4d0`  
**Prepared:** 2027-01-01  
**Scope:** Product, order, commission, payment, delivery and financial-ledger paths relevant to the current V1 direction.

This register separates the current product contract from historical implementation. A migration being present in the repository does not mean its product behavior is still active. Conversely, a retired entry point does not imply that historical rows, evidence, or accounting records may be deleted.

## Status vocabulary

- **ACTIVE:** Current supported behavior or dependency.
- **RETIRED:** Runtime entry point or workflow explicitly disabled by a migration or code-level guard.
- **SUPERSEDED:** Historical product/design contract replaced by a newer approved decision; retain as history, do not implement as current behavior.
- **HISTORICAL-DEPENDENCY:** Old schema/data still referenced for audit, reconciliation, or compatibility; do not remove without a dedicated data/dependency plan.
- **REVIEW-REQUIRED:** Evidence suggests conflict or staleness, but retirement is not proven. Do not delete or disable based on this register alone.

## Current authoritative direction — founder update 2027-01-02

1. RM10 contains exactly one wallet: a seller-tenant commission wallet. The buyer wallet, buyer credit, buyer reservations/capture, buyer debt and seller credit-redemption payable are excluded from current design and implementation.
2. The seller wallet is an auditable commission account, not a cash wallet. It displays commission assessed, verified payments/adjustments and outstanding commission; it does not hold funds or provide withdrawal, transfer or redemption.
3. Commission is 7% of final discounted merchandise value, excluding separately stated tax and shipping, assessed once when the seller accepts the order.
4. The maximum cumulative outstanding commission balance is 2,000,000 toman (20,000,000 IRR) per seller tenant and currency. Acceptance must be blocked if the projected balance would exceed the cap; reaching exactly the cap suspends further new-order acceptance.
5. Suspension blocks new order acceptance only. Login, seller panel, wallet/history, existing orders and order follow-up remain accessible. Reinstatement follows an authorized, evidenced payment confirmation and a balance below the cap.
6. Buyer merchandise payments remain direct between buyer and seller. RINOVYX does not verify bank transfers, custody buyer merchandise funds, automate seller commission debit or automate payouts.
7. Payment confirmation workflow, currency rounding, adjustment/waiver authority and post-acceptance cancellation/reversal rules remain release blockers; no payment may be marked settled without authorized evidence.

The seller-only target ADR is PR #430 (Draft, open, unmerged). The detailed source audit and RM10 release boundary are in PR #429. These documents do not authorize runtime financial activation. Earlier dual-wallet statements below are historical/superseded for RM10.

## Historical direction snapshot — superseded for RM10

1. Seller store/panel remains free; RINOVYX revenue is seller commission, not a buyer-paid platform service fee.
2. Commission is 7% of discounted merchandise value, excluding tax and shipping, assessed once at seller acceptance. The authoritative source must be reconciled with the current commission implementation before activation.
3. Buyer cash is paid directly to the seller under the current no-gateway V1 model. No automatic bank transfer, payout, or custody is authorized.
4. RINOVYX-funded buyer credit is a separate non-cash tender: it cannot be withdrawn or transferred to a bank. When redeemed, the seller's full sale value remains due; the credit-funded portion creates a separate seller receivable from RINOVYX.
5. Buyer credit, seller redemption receivable, and seller commission debt are separate balances and must not be automatically netted.
6. Buyer identity is global to RINOVYX; seller wallet and seller accounting are tenant-scoped. Current order-local customer IDs are not a substitute for verified global buyer identity.
7. RINOVYX does not impose delivery deadlines or manage the buyer/seller delivery arrangement in V1.

The current dual-wallet target ADR is PR #430 (Draft, open, unmerged, documentation-only), not an implementation contract. PR #423 is an earlier Draft ADR on a stale base and is not the current architecture reference. The dual-wallet reducer on PR #428 is partial and not a persistent financial ledger. None of these PRs is approved for production use.

## Register

| Item / evidence | Status | Current replacement or rule | Why | Dependencies / historical data | Removal decision |
|---|---|---|---|---|---|
| Migration 078: `rinovyx_retire_buyer_payment_review_queue_for_direct_settlement` | RETIRED (specific queue behavior) | Direct seller settlement flow and current buyer/seller order contract | Buyer payment review queue was retired for direct settlement | Migration history and any legacy rows may remain; inspect references before cleanup | Keep migration immutable; do not re-enable old queue |
| Migration 080: `rinovyx_retire_legacy_buyer_receipt_functions` | RETIRED (legacy functions) | Direct seller payment model | Legacy buyer receipt functions were explicitly retired | Historical receipt evidence and schema may still be referenced | Keep history; remove objects only after dependency and data audit |
| Migrations 108–111: deposit-ledger and deposit-before-seller-confirmation path | REVIEW-REQUIRED / ACTIVE LEGACY CHECKOUT DEPENDENCY | Approved seller-paid 7% commission and direct buyer-to-seller payment model; replace the current public checkout path before activation | The current public storefront router still calls the encrypted deposit order-intent function and displays a buyer-paid 7% deposit/93% seller remainder, even though actual payment is disabled | Deposit snapshots, order intents, acceptance gates and runtime route references remain live dependencies; migration 132 retires delivery automation only | Do not classify as retired or remove until a versioned checkout cutover and call-graph verification prove the old path is unreachable |\n| Migrations 004/005, 052, 066 and 109: buyer identity/contact records | REVIEW-REQUIRED / NO VERIFIED GLOBAL BUYER LINK | Global RINOVYX buyer identity bound through verified mobile; tenant-local customer records remain seller CRM/contact records | Current guest order paths create tenant-local customer IDs without linking a global user; seller membership mapping is not buyer identity | OIDC global users/external identities and encrypted tenant buyer-contact records remain valid, distinct domains; migration 108 phone OTP evidence is seller contract acceptance only | Do not use raw phone/customer IDs for debt enforcement; implement verified buyer linking and staged contact flow with RLS/tests before wallet enforcement |
| Migration 131 + `src/api/platform-finance-router.ts`: manual buyer-deposit declaration review | ACTIVE LEGACY ADMIN DEPENDENCY / CUTOVER BLOCKER | No buyer-paid deposit review; new seller-paid commission-at-acceptance model | Public declaration records `payment_reported`; mounted `/platform/finance/deposit-declarations` queue supports manually verifying/rejecting under separate permissions and fresh finance MFA; admin verification appends `deposit_verified` without bank-provider evidence | Migrations 128/131, deposit declarations/events, platform finance permissions/MFA, seller-confirmation guard and historical audit records | Retire the routes, permissions, functions and guard only through coordinated checkout cutover; preserve all declarations, reviews, ledger events and audit history; never reuse for seller redemption settlement |
| Migrations 112–114 and current policy V5/V6 constants | SUPERSEDED TERMS / HISTORICAL POLICY DATA; API ACCEPTANCE ROUTES FAIL-CLOSED | New immutable seller-paid 7% commission policy on discounted merchandise net, excluding tax/shipping, assessed once at seller acceptance | V5/V6 constants and migration seeds encode buyer-paid service-fee/deposit models. Current `/commission/policy` GET and `/commission/policy/accept` POST are blocked by HTTP 410 middleware; their imported handlers/constants are residual unreachable legacy code, not an active acceptance path. Public storefront deposit order-intent remains a separate active legacy checkout dependency (see migrations 108–111 row). | Preserve V5/V6 text, migration seeds, category rates and all historical acceptance records. Verify deployed schema/data and external/UI references before cleanup; do not confuse route 410 with removal of legacy DB data. | Do not re-enable. Retire residual code only after complete reference/data audit and coordinated replacement policy/checkout/order/commission cutover. |
| Migrations 115–130: delivery confirmation, two-hour window and legacy settlement | SUPERSEDED / HISTORICAL-DEPENDENCY | Direct buyer/seller delivery arrangement; commission assessment is not delivery-triggered | Current product direction has no RINOVYX delivery deadline or delivery-managed settlement | Workflow tables, immutable events, financial journal batches, refund/reversal history and order references may remain | Retain historical data; no broad table deletion |
| Migration 132: `rinovyx_retire_delivery_deadline_workflow` | ACTIVE RETIREMENT MIGRATION; targeted runtime paths RETIRED | No platform-managed two-hour delivery response, auto-confirmation, or delivery-triggered commission settlement | Explicit forward-only retirement | Migration intentionally preserves workflow rows and immutable events; selected functions are revoked, replaced with fail-closed no-ops, or dropped | Keep migration; do not reverse. Do not label every object from 115–131 deleted |
| `src/core/rinovyx-financial-settlement-worker.ts` | REVIEW-REQUIRED / RETIRED-BEHAVIOR RESIDUAL | No delivery-triggered settlement worker; any future commission worker requires a new approved seller-acceptance contract | Migration 132 revokes worker-role execution of the legacy settlement function and replaces it with a fail-closed no-op; source module still polls that function and requires EXECUTE privilege at initialization | Repository-wide search found only module and unit test, no production composition-root registration; external deployment/process manifests were not audited | Keep until deployment inventory is checked; then retire/remove through a reviewed code change. Never reconnect to new commission flow |
| Migration 121: `rinovyx_automated_double_entry_accounting` | HISTORICAL-DEPENDENCY / NOT A GLOBAL WALLET | New independently designed global buyer-credit and seller-receivable ledger | Existing journal is tenant/order/deposit-era and does not model global buyer ownership or cross-tenant buyer credit | Journal batches, lines, account rows, constraints, RLS and migrations 122/124/127/131 reference it | Do not repurpose or drop. New wallet ledger must have explicit migration and compatibility plan |
| `rinovyx_financial_ledger` from migration 030 and adjustments from 033 | ACTIVE/HISTORICAL COMMISSION DOMAIN; NOT A DUAL WALLET | Keep commission accounting distinct; design buyer-credit accounting separately | Existing ledger is commission/tenant oriented | Append-only records, adjustments, tenant RLS and reconciliation dependencies | Preserve; extend only after call-graph and accounting review |
| `src/core/rinovyx-order-payment-receipt-capability.ts` and migration 041 receipt table | REVIEW-REQUIRED / LEGACY RECEIPT RESIDUAL | No buyer-to-seller receipt required for new seller-acceptance commission model | Current order receipt API returns HTTP 410; capability factory has no production registration found; legacy assessment trigger requires a full-payment receipt | Immutable historical receipt rows, RLS and migration 049 commission provenance trigger remain dependencies | Keep schema/history; retire unused source only after deployment/reference audit and a forward commission cutover |
| `docs/architecture/FIN-007-RINOVYX-FINANCIAL-LEDGER-AUDIT.md` and `FIN-010-RINOVYX-FINANCIAL-ACCEPTANCE-VERIFICATION.md` | REVIEW-REQUIRED / RELEASE-HOLD evidence | Current verified source audit plus approved wallet ADR and implementation gates | These documents describe unresolved financial activation and ledger gaps; they are not proof of a live wallet | Their findings remain valuable until re-audited against current main | Retain as audit history; add dated superseding findings rather than silently rewriting history |
| PR #420 and #421 buyer-paid 7% fee drafts | SUPERSEDED / DO NOT MERGE AS-IS | Seller-paid commission model | Conflict with approved commission payer and checkout economics | Open draft PR artifacts only | Keep unmerged; close or annotate after final review |
| PR #423 global identity / dual-wallet ADR | HISTORICAL DRAFT / SUPERSEDED BY PR #430 | PR #430 current-main dual-wallet target ADR | Older draft is based on stale main and is not the current architecture reference | Docs-only; preserve history | Do not merge as the current ADR; reconcile or close after review |
| PR #430 dual-wallet target architecture ADR | DRAFT DESIGN ONLY / CURRENT ADR | Becomes an implementation contract only after founder approval and reconciliation with PR #429 evidence | Current-main documentation ADR; not merged and does not authorize runtime or migration changes | One docs-only file; open decisions and integration gates remain | Keep draft; do not treat as implementation approval or merge before evidence/financial review |
| PR #428 pure dual-wallet reducer | PARTIAL / NOT PRODUCTION READY | Persistent balanced ledger, verified identity, atomic order integration, APIs and RLS still required | Pure reducer is not durable accounting or secure multi-tenant persistence | Exact-head CI run 53158458763 completed successfully on current PR #428 head `7aaaf7db3313e33b166d0ab60c184fa7ab459578` (all nine jobs); business edge cases and persistent ledger remain unimplemented | Keep draft; do not merge until full acceptance gates pass |
| PR #365 wallet foundation and buyer-fee checkout | HISTORICAL BRANCH / INCOMPATIBLE AS-IS | Current RINOVYX-funded buyer purchase credit and separate seller redemption receivable | Old branch wallet credits only offset RINOVYX platform fees; it excludes product/seller charges and does not implement the current seller receivable obligation | Unmerged Draft; migrations 172–175 and 181–185 plus wallet API/reducer live only on its old integration branch; it also changes existing migration files 039, 074, 078, 119, 121, 123 and 131; mutation feature flags are disabled | Do not merge as-is or rewrite historical migration sources; assess individual primitives only after current-main and applied-ledger reconciliation |
| PRs #365, #369, #370, #371, #379, #381, #397, #420 and #421 migration sequences | REVIEW-REQUIRED / BRANCH CONFLICT | One reconciled migration lineage based on current main | Different unmerged branches reuse prefixes 133, 134, 201, 202, 203 and 204 for different changes and are based on stale/non-main refs | PR #220 has an older/weaker alternate 082; PR #365 has alternate 132/133/134 and 202 files; PR #420/#421 have different 133/134; PR #369 has alternate 201; prefix 202 has four different contents across PR #370, #379/#381, #365 and #397; PR #371/#381 share 203/204 blobs while PR #397 has different 203/204 contents | No migration number or file is active until branch lineage is reconciled and revalidated |

## Mandatory checks before changing or removing a registered item

- Search all source, migration, test, worker, API, documentation and deployment references.
- Identify whether the object is called by active runtime, a database trigger, scheduled job, worker, policy, or external integration.
- Classify associated rows as live, historical, financial, security/audit, or orphaned. Never infer that no data exists from a missing code reference.
- Preserve append-only financial and security evidence. Any archival or deletion needs a separately reviewed retention and legal policy.
- Verify tenant isolation, RLS, grants, function ownership, SECURITY DEFINER search paths, and rollback behavior.
- Add regression tests proving retired entry points fail closed and active replacements still work.
- Update this register and the canonical architecture index in the same change as any future retirement.

## Open verification items

1. Build a complete call graph for migrations 030, 033, 108–132 and all current consumers of their tables/functions.
2. Verify the exact current commission assessment trigger and its amount basis; the approved basis is discounted merchandise total, excluding tax and shipping, assessed once at seller acceptance.
3. Inspect migration 201 and the current migration runner's ordering/compatibility rules before choosing the next migration number.
4. Complete buyer global identity/verified-mobile/guest-link implementation, immutable order ownership snapshots, staged contact disclosure, authentication and RLS; current-main audit found no buyer link flow.
5. Specify the seller redemption receivable's settlement mechanism and timing only after founder decision; do not infer cash payout, credit conversion, or commission netting.
6. Specify credit expiry and mixed-tender refund routing before implementing those paths.

## Change control

This register is evidence-based and conservative. A status may be promoted from REVIEW-REQUIRED only with code, schema, dependency and test evidence. A historical migration is never rewritten to make old behavior appear not to have existed. New retirement work must be forward-only and must preserve required financial and security history.


## 9. 2027-01-01 checkout dependency correction

A direct review of `src/api/rinovyx-public-storefront-router.ts` and migrations 109–111 found that the old deposit checkout is not merely historical:

- The storefront UI still labels the 7% amount as a buyer-paid RINOVYX deposit/fee and the remaining 93% as a direct seller payment.
- The public quote endpoint calls `rinovyx_quote_public_storefront_deposit`.
- The public order endpoint calls `rinovyx_submit_encrypted_deposit_order_intent`, returns deposit amounts and issues a legacy delivery-confirmation credential.
- Migration 109 grants execution of the encrypted deposit order-intent function to `infinyx_app`; migration 110 grants the app the read-only deposit quote function.
- The response says payment is not enabled, so this is not evidence that money is currently collected. It is evidence that the legacy deposit-based order-intent workflow remains reachable and can create draft orders/snapshots.
- Migration 132 retires selected delivery-deadline and delivery-triggered settlement routines. It does not retire the deposit quote/order-intent functions or replace the buyer-paid deposit semantics.

**Correction:** migrations 108–111 and their public-router consumers must remain **REVIEW-REQUIRED / ACTIVE LEGACY CHECKOUT DEPENDENCY** until the current route is replaced by the approved seller-paid commission and dual-wallet contract. Do not call this path retired, do not merge a wallet implementation that silently assumes it has already been removed, and do not enable payment.


## 10. Unmerged wallet and migration branch warning

PR #365 contains a buyer-fee credit wallet, not the current purchase-credit/seller-receivable model. Its wallet credits offset only RINOVYX platform fees, and its checkout flow is intentionally feature-gated. PRs #379, #381 and #397 also contain overlapping migration prefixes 202–205 on divergent/stale branches. None is part of current main. Treat these as historical/unmerged evidence, not active implementation; do not merge or cherry-pick without a full exact-base review.


## 11. Commission runtime correction

Current main imports the buyer-paid V6 policy constant into `src/api/rinovyx-commission-router.ts`, but middleware returns HTTP 410 for both `GET /commission/policy` and `POST /commission/policy/accept`; the route handlers are unreachable. Legacy seller commission assessment/remittance APIs are also fail-closed with HTTP 410, and the seller payment-receipt writer is disabled. Thus V5/V6 are superseded historical policy terms and DB seeds, not a live policy acceptance API. The separate public storefront deposit quote/order-intent path remains reachable and is tracked as an active legacy checkout dependency in Section 9. The approved seller-paid 7% commission-at-acceptance model is not yet implemented. Preserve migration seeds and acceptance history; do not re-enable legacy routes or label all associated checkout behavior retired.


## 12. 2027-01-01 order-discount source correction

The current order creation path in `src/core/rinovyx-order-draft-capability.ts` and `src/api/rinovyx-order-router.ts` resolves active product `price_minor_units`, multiplies by quantity, and persists subtotal = total = exact sum of item lines. No active discount/coupon/promotion/markdown operation or trusted discount evaluation is connected to this path. The seller-store capability exposes only one current `priceMinorUnits` field: product create inserts it and product update overwrites `products.price_minor_units`; no separate sale/list-price pair, discount instruction, stacking/evaluation API or price-history evidence was found. Order creation freezes the then-current product price into item snapshots, but that alone cannot distinguish a normal seller price edit from a discount. The API route sets order `campaign_id` to null; the draft capability's customer campaign provenance is acquisition metadata, not a price reduction.

Migration 026 enforces `orders.total_minor_units = orders.subtotal_minor_units` and exact item-line reconciliation. Migrations 047/048 provide immutable financial snapshot and discount-evidence structures, but current confirmation still writes zero-discount `legacy-subtotal-only-v1`; OFG-02 source/evidence contracts state no authoritative discount repository/policy is wired. Marketing campaign IDs and subscription-discount planning must not be repurposed as merchandise discount evidence.

**Disposition:** no verified live seller-discount mechanism exists in the audited order path. The approved post-discount commission base cannot be activated until seller/platform discount authority, supported discount forms, eligibility/stacking/rounding, deterministic allocation, evidence provenance and compatibility with payment/refund/commission consumers are explicitly approved and implemented. Do not accept client-supplied discount values or infer evaluated-none from missing data. Preserve migrations 026/047/048 and historical orders.


## 13. 2027-01-01 buyer identity and contact-flow correction

Current-main source audit confirms that migrations 052/109 create tenant-local `customers.customer_id` rows for guest storefront orders and do not bind them to global `users.id`. The OIDC BFF callback only resolves an existing active external identity; it does not provision or link a guest buyer. Migration 108's OTP/verified-phone columns are seller owner/admin contract-acceptance evidence, not buyer phone verification.

The current storefront form requires phone and full delivery address at order-intent submission, before payment. Those fields are encrypted. Seller read functions are gated to confirmed/fulfilled orders and consent markers; the current confirmation route indirectly requires legacy `deposit_verified` when a deposit snapshot exists. The read function itself does not verify a payment event, and it returns phone with shipping details. This is a legacy gate, not proof that the approved future payment condition is enforced.

**Disposition:** global buyer identity and verified mobile linking remain implementation blockers for buyer debt/credit enforcement. Never enforce debt using tenant-local customer IDs or raw phone; no auto-merge. The public checkout remains on buyer-paid deposit-v1 and must be replaced before the seller-paid 7% commission model is activated.


## 14. Active legacy checkout path — explicit cutover register

**Component:** Public storefront `storefront-deposit-v1` order-intent and deposit-declaration routes, backed by migrations 108/109.

**Status:** ACTIVE LEGACY COMPATIBILITY PATH / CUTOVER BLOCKER. The storefront order-intent response says `payment_not_enabled` and no automated bank integration exists, but the declaration endpoint and platform-admin manual verification/rejection routes remain reachable.

**Approved replacement:** Seller-paid flat 7% on discounted merchandise net at seller acceptance; buyer pays seller directly under separately approved order terms.

**Current behavior:** The storefront still accepts legacy deposit terms and returns a 7% deposit quote/order intent. The buyer declaration endpoint records `payment_reported` and returns a pending state; migration 131 plus the mounted platform-finance router let authorized staff manually verify/reject under permission checks and fresh MFA. Manual admin verification appends `deposit_verified` without fabricated bank transaction evidence. Seller confirmation still gates on `deposit_verified` when a legacy deposit snapshot exists.

**Data preservation:** Preserve existing order intents, deposit snapshots, declarations, ledger events and seller acceptances. Do not re-enable real buyer deposits. Retire/replace only through coordinated versioned UI/API/DB/order-confirmation cutover with migration and historical-data reconciliation.

Guest storefront customer records are tenant-local `customer_id` records, not verified global buyer identities. OIDC login resolves pre-existing external identities; production security BFF does not expose identity-link routes. Seller phone verification stored by migration 108 proves seller acceptance context only, not buyer phone ownership. Preserve these distinctions until the global buyer identity workflow is implemented and reviewed.


## 15. 2027-01-01 commission assessment call-graph correction

Current-main commission eligibility still requires `fulfilled`, `fulfilled_at` and financial snapshot provenance. The commission assessment API is blocked by HTTP 410 middleware; seller payment receipt submission is also 410. The payment-receipt capability factory has no production registration found. Migration 049's trigger still requires a matching receipt for commission assessment. The active order-confirmation route creates only the legacy financial snapshot and does not assess commission at seller acceptance.

Migrations 030/033 remain tenant-scoped commission assessment, settlement, dispute-adjustment and ledger structures. They are not a global buyer wallet or seller redemption-receivable ledger. Migration 121 is historical deposit/commission/refund journal infrastructure and does not enable live payments.

**Disposition:** no active seller-acceptance commission assessment/posting path exists in current main. Do not activate the approved 7% until the new idempotent acceptance transaction, discounted-net source, immutable provenance and dual-wallet accounting integration are implemented and tested. Keep old receipt/commission history intact.


## 16. Manual legacy deposit review — active administrative dependency

Migration 131 and `src/api/platform-finance-router.ts` implement an active manual review queue for buyer deposit declarations. The authenticated router mounts this under `/platform`, and server configuration supplies the finance MFA policy. Read, verify and reject are distinct permissions; verify/reject require fresh finance MFA. Manual verification checks the declared amount against the immutable deposit snapshot and requires a buyer payment-report event, then appends an admin-actor `deposit_verified` event and security audit record without claiming bank-provider evidence.

This is not an automated bank integration, but it is more than a historical schema artifact. Include these routes, permission keys, database functions, seller-confirmation guards and historical events in the coordinated cutover. Do not reuse the legacy deposit review path for the new seller redemption receivable or buyer credit ledger.


## 17. 2027-01-01 persistent dual-wallet absence

Current-main source/migration search found no persistent buyer-credit wallet schema or seller-redemption-receivable posting path. Migrations 030/033 remain tenant-scoped commission accounting; migration 121 remains deposit-era tenant/order journal infrastructure. PR #428 is a pure in-memory reducer and is not a persistent wallet implementation.

No wallet migration prefix is reserved. Existing main history and unmerged branches conflict across 202–205; select a new prefix only after full migration-lineage and deployed-schema checks. Do not renumber applied migrations.


## 18. Deployment and migration state — verified read-only snapshot (2027-01-01)

The populated Neon application schema is on project `rinovyx-test`, branch `rinovyx-v1-staging-20261225`, database `rinovyx_test`, with latest applied migration name `199_rinovyx_bind_seller_referral_to_authenticated_context`. Current repository main contains migration 201, which is not applied there. The default Neon main branch returned no application tables. Render's live `rinovyx-backend-preview` service is configured to deploy the divergent preview branch `preview/rinovyx-full-platform-20261219-resume` and its latest live deploy is commit `39c9c6e41f2d255e685d02107a5a72e35342c42b`, whose tree contains migrations only through 110; the branch head contains through 111. The Neon staging database is at 199. The service's linked environment-group/database mapping remains unknown, so do not assume these resources are connected. The separate Keycloak preview service has no successful live deploy in the inspected history.

**Disposition:** environment drift / REVIEW-REQUIRED. Do not apply migration 201, switch branches, deploy, or delete any preview resource until the canonical service-to-database mapping and migration runner role are confirmed. This register entry records observed state, not authorization to mutate infrastructure.


## 19. Storefront deposit checkout and dormant direct-settlement functions — current-main disposition

**Legacy deposit-v1 UI/API:** ACTIVE ORDER-INTENT COMPATIBILITY PATH / PAYMENT BLOCKED IN NORMAL UI. The storefront still renders buyer-paid 7% RINOVYX / 93% seller copy, returns `payment_not_enabled`, and tells the buyer not to transfer funds. It can create a draft order and immutable deposit snapshot. The buyer deposit-declaration API and platform-finance manual review backend exist, but no storefront-browser caller for the declaration endpoint was found. Seller confirmation requires `deposit_verified` when a deposit snapshot exists; seller payment instructions are returned only after confirmation. Preserve all historical intent, snapshot, declaration and ledger evidence; replace only through a coordinated versioned cutover.

**Direct-settlement database functions (migrations 079/084/100):** REVIEW-REQUIRED / DORMANT. They are not called by the current public storefront router; the public router calls the deposit-v1 writer. The Core business-readiness module checks the direct-settlement function signatures only for schema presence, not execution or authorization. The functions use historical `pilot-2026-12-v3` seller policy acceptance and are not the approved seller-paid flat 7% commission-at-acceptance flow. Do not wire them directly into public checkout or delete them until their data, dependencies and migration history are reconciled.

**Contact-release boundary:** current buyer phone/address reads require consent and confirmed/fulfilled order status, but the shipping read function itself does not require buyer-to-seller payment evidence. The current deposit flow indirectly blocks confirmation on legacy `deposit_verified`; the dormant direct-settlement path has no such deposit snapshot and no buyer-payment gate. Before replacement, explicitly approve the event that releases phone/address and the manual evidence boundary for direct buyer-to-seller payment.


## 20. Separate Neon staging migration lineage — migration-prefix collision / BLOCKER

The populated Neon database's 195 applied migration filenames through 199 match the unmerged integration candidates `integration/rinovyx-v1-staged-finance-20261222` (PR #365) and `fix/rinovyx-v1-integration-candidate-20261226` (PR #388's base), not current main. PR #365 and PR #388 are Draft/open and neither is merged to main. Current main contains a different migration 132 (delivery-workflow retirement) from the database's already-applied `132_rinovyx_unknown_attribution_order_intents`. Pending migration 201 also has competing variants: PR #365 uses the same filename as current main but a different content SHA, while the separate `fix` candidate uses `201_rinovyx_runtime_oidc_session_acl.cjs`. The integration branch contains pending migrations 200–204; PR #365 contains pending 200–202. The applied ledger has no content hashes. Full Git tree comparison shows 68 applied migration filenames are absent from main; exactly seven same-name applied files (039, 074, 078, 119, 121, 123 and 131) have different blob SHAs; 120 applied files match main by both name and content. PR #365 and the `fix` candidate have identical content for all 195 applied migration files. Do not run, renumber, cherry-pick or merge these migrations without a full lineage reconciliation and a dedicated reviewed forward-only migration plan.

## 21. Legacy buyer-fee wallet/checkout schema — present but empty

The staging database contains migrations 172–186 and tables for a buyer platform-fee-credit wallet, platform wallet journal and buyer fee-checkout split tender. The four platform accounts are buyer wallet-credit liability, platform-fee cash clearing, platform-fee remedy expense and platform-fee revenue. Read-only counts show zero buyer wallets, ledger entries, reservations, fee checkouts/events, journal batches/lines, credit approvals, remedy elections, deposit snapshots, deposit ledger events, seller policy acceptances and seller deposit-term acceptances. The latest applied commission policy version is `rinovyx-flat-7-percent-universal-categories-v5` (2026-12-25), described as immediate 7% platform revenue with seller-controlled delivery; it is not the approved seller-paid 7% at seller acceptance. The integration branch's pending migration 202 only changes wording/category scope and retains the buyer-paid 7% flow. No seller receivable/payable wallet or ledger table/account was found.

This schema is a buyer credit against the RINOVYX platform fee and a buyer-paid fee-checkout flow. It is not the approved dual-wallet target in which RINOVYX-funded credit can pay merchandise and creates a seller receivable payable by RINOVYX. Preserve the empty historical schema until lineage reconciliation; do not reuse it as the new dual-wallet persistence layer without a reviewed migration/data/ACL design.

## 22. Buyer two-hour delivery-response workflow — partially restricted residual

Staging migrations 159 and 198 revoke seller deadline-extension/overdue-scan access and auto-confirm worker execution, respectively. However, the buyer response function remains executable by `infinyx_app`, its SQL still applies deadline-based `auto_confirmed`/`late_objection` outcomes, the integration-candidate storefront still exposes the two-hour response UI/API, and the delivery-settlement trigger remains enabled. The trigger's current settlement lookup does not post a journal, and the auto-confirm worker is not executable by the application/financial-worker roles. This is a partially restricted legacy workflow, not a fully retired one. Do not reconnect it to the approved product; resolve the migration lineage and preserve historical evidence.


## 23. Seller-facing checkout and commission-policy UI mismatch — 2027-01-01

Current `public/index.html` still presents the buyer-paid 7% / seller-direct 93% model and says payment is disabled/no transfer should be made. Its policy panel calls `GET /commission/policy` and `POST /commission/policy/accept`, both of which are HTTP 410-gated on current main; the UI consequently disables acceptance because no matching policy is returned. The dynamic public storefront checkout also uses `storefront-deposit-v1`, displays the buyer-paid 7% split, and creates a legacy deposit order intent. Its payment-declaration API has no frontend caller.

The buyer receipt-evidence/confirm-receipt route family is blocked by an earlier HTTP 404 middleware; later source handlers are unreachable. Seller payment-receipt submission is HTTP 410. The visible old policy copy and dormant controls must be replaced in the coordinated cutover; do not re-enable legacy APIs to make them function.


## 24. Neon migration/runtime role split — security blocker

On the populated staging database, `rinovyx_app` is a LOGIN role with CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS attributes and membership in `neon_superuser` plus scoped executor roles. It is privileged migration-only. `infinyx_app` is NOLOGIN; `rinovyx_runtime` is restricted LOGIN and inherits the app group. No dedicated `rinovyx_migrator` role exists. The staging operations document identifies the configured `RINOVYX_STAGING_DATABASE_URL` secret as using `rinovyx_app`; the secret value was not accessed.

The restricted runtime role currently lacks the table privileges required by `src/web/session-store.ts` for web session and OIDC identity/security reads/writes. Integration-lineage migration 201 is intended to grant these exact ACLs but is pending; current-main migration 201 is a different migration. Do not run migrations or use `rinovyx_app` as runtime until migration lineage, a dedicated migration login, secret configuration and runtime ACLs are reconciled and independently verified.


## 25. Legacy buyer receipt evidence/token HTTP and database functions — fail-closed V1 retirement

**Status:** RETIRED FROM V1 PUBLIC FLOW / SOURCE AND HISTORICAL DATA PRESERVED.

Current main keeps the legacy routes in `src/api/rinovyx-public-storefront-router.ts` for source compatibility, but middleware `rejectLegacyBuyerReceiptFlow` and `rejectLegacyBuyerTokenFlow` returns HTTP 404 before storage or database access for:
- `POST /api/public/storefront/orders/receipt-evidence`
- `GET /api/public/storefront/orders/receipt-evidence/:evidenceId`
- `POST /api/public/storefront/orders/confirm-receipt`
- `GET /api/public/storefront/orders/status`

Migration 080 revokes application/public EXECUTE access to the legacy buyer receipt evidence/confirmation database functions; the integration security test verifies the runtime roles cannot execute the retired evidence functions. The current code comments explicitly state that buyer-to-seller payment receipts are not submitted to or verified by RINOVYX in V1.

**Replacement:** buyer pays the seller directly; RINOVYX does not custody, verify or adjudicate buyer-to-seller payment receipts in this V1 model. This does not authorize a new payment gateway, bank integration or automated settlement.

**Preserve:** historical receipt evidence rows, immutable event history, private object retention/cleanup evidence, migration 049 provenance and the database functions/tables until a separate retention/deletion and migration-lineage review proves safe removal. Do not re-enable the routes or grant the legacy functions to runtime roles.


## 26. Staging buyer-deposit SQL functions — callable legacy path, not approved replacement

Read-only ACL inspection confirms `infinyx_app` and `rinovyx_runtime` can execute the staging database's encrypted buyer-deposit order-intent writer, buyer deposit-payment declaration function, seller receiving-instructions reader and buyer contact/shipping readers. The same roles cannot execute any inspected overload of the old direct-settlement order-intent function.

**Disposition:** buyer-deposit functions remain callable compatibility behavior in the staging lineage, but the public UI says payment is disabled and does not call the deposit-declaration endpoint. Manual finance review is still required. This path encodes the superseded buyer-paid 7% fee/deposit model and must not be treated as the approved seller-paid commission-at-acceptance architecture. Replace it only through a coordinated reviewed migration/API cutover; preserve all historical deposit/order/contact evidence.


## 27. December 2026 buyer-paid financial contract documents — superseded by January 2027 founder decisions

**Documents affected:**
- `docs/architecture/RINOVYX-FOUNDER-FINANCIAL-DECISIONS-001.md`
- `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`
- `docs/finance/RINOVYX-V1-SELLER-DIRECT-PAYMENT-DETAILS.md`
- `docs/product/RINOVYX-ADMIN-NOTIFICATION-V1.md`
- `docs/integration/RINOVYX-V1-EXTERNAL-CONNECTION-MATRIX.md`
- `docs/strategy/RINOVYX-STRATEGIC-COMPASS-AND-DECISION-GATES.md`
- `docs/finance/RINOVYX-AUTOMATED-ACCOUNTING-AND-SETTLEMENT-DESIGN-001.md`
- `docs/architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md`
- `docs/release/RINOVYX-V1-TEN-STORE-PILOT-PRODUCT-AND-GROWTH-MODEL.md`
- `docs/engineering/RINOVYX-BUYER-CREDIT-WALLET-ARCHITECTURE.md`
- `docs/engineering/RINOVYX-BUYER-FEE-CHECKOUT-SPLIT-TENDER-DESIGN.md`
- the related integration candidate, branch-only buyer-fee wallet UI/API/ledger, tests and migrations 172–186 on the unmerged December staging lineage.

**Additional root-entry conflict:** Current-main `README.md` still presents the December buyer-deposit/93% remainder, eight-category, three-assistant and two-hour workflow as the current V1 baseline. This is inconsistent with the January 2027 approved direction. Draft PR #432 proposes a docs-only README correction; it remains open/unmerged, but exact-head CI run 53213206787 passed all nine jobs. Until it is reviewed and merged, treat those README financial/assistant/fulfilment bullets on current main as stale, not operative policy.

**Status:** SUPERSEDED POLICY/DESIGN DOCUMENTS; HISTORICAL EVIDENCE TO PRESERVE. These documents describe a buyer-paid 7% platform fee/deposit, seller-direct 93%, immediate platform revenue after manual deposit verification, and a buyer wallet that can only offset the platform fee. They also contain an older gross/pre-discount commission basis. Those terms are not the current approved commercial model.

**Current approved replacement (2027-01-01):**
1. Seller pays RINOVYX a flat 7% commission.
2. Commission basis is the final merchandise amount after seller discounts; tax and shipping are excluded.
3. Commission is assessed once at seller acceptance, subject to the approved order/attribution and financial-evidence gates.
4. Buyer pays the seller directly. RINOVYX does not collect the buyer's merchandise payment or operate a payment gateway.
5. RINOVYX-funded buyer credit can be used toward eligible merchandise purchase value. It is not a seller-funded discount and does not reduce the commission basis.
6. The seller remains entitled to the full merchandise value. When RINOVYX-funded credit is redeemed, the seller records a separate receivable from RINOVYX for the credit amount. Buyer wallet liability and seller redemption receivable are separate accounting scopes.
7. Seller-funded discounts/credits remain a separate source and must not be conflated with RINOVYX-funded credit. Their full product/accounting lifecycle is not yet approved.

**Engineering disposition:** Do not reactivate the old buyer-paid fee/deposit checkout, fee-only wallet redemption, old V5/V6 terms, old pre-discount commission logic, or fee-checkout split-tender flow. Do not repurpose migrations 172–186 as the new dual-wallet persistence layer. Preserve old schemas, policy versions, accepted terms, journal history and migration files until a complete migration-lineage, data, ACL and retention review supports a forward-only transition. The replacement needs its own buyer global-wallet ledger, tenant-scoped seller receivable ledger, balanced platform accounting, immutable source references and tested atomic posting. No payout automation, automatic netting, bank transfer or custody is authorized.


## 28. Existing seller commission arrears/dispute routes are not buyer-debt infrastructure

Current-main `src/api/rinovyx-dispute-router.ts` handles disputes against seller-tenant commission assessments and daily settlement statements. `src/api/rinovyx-suspension-router.ts` is also seller/merchant-scoped: suspension start is disabled with HTTP 404 in V0.1, while reactivation checks seller daily settlement statements and minimum suspension time. These objects do not represent global buyer debt or buyer-credit cases.

No current-main buyer debt ledger, buyer wallet, buyer-debt review API or buyer order-creation restriction was found. PR #428's in-memory `debt_assessed` reducer event does not implement a persistent or callable buyer-debt service. The earlier PR #428 reducer revision accepted `creditAppliedMinorUnits` and could reduce available buyer credit during debt assessment without an authorization/evidence field. This was corrected on PR #428 head `ca34d032aee400f54884f5ce4aaa2ba17e788d15`: the field and debit behavior were removed, and the test now asserts that debt assessment leaves buyer credit untouched. Exact-head CI for this correction is not yet visible; keep PR #428 Draft until it passes. The current approved rule remains a comparison of confirmed debt with usable credit for the new-order gate, not automatic credit application to settle debt. The authenticated `POST /store/orders` route is seller-tenant initiated and accepts an optional tenant-local customer ID; the public `POST /api/public/storefront/orders` route is a guest order-intent path without a verified global buyer principal. Neither is a safe place to enforce buyer-global debt using local customer IDs or raw phone text.

**Disposition:** do not reuse seller commission arrears, disputes, statements or merchant suspension for buyer debt. Implement buyer debt as a separate platform-global, independently reviewed and auditable domain bound to verified global buyer identity. The approved access rule is narrow: when confirmed buyer debt exceeds usable credit, block only new order creation; preserve login, wallet/history access and existing case/appeal follow-up.


## 29. December 26 staged integration candidate — historical buyer-paid fee architecture

**Status:** HISTORICAL / INCOMPATIBLE INTEGRATION CANDIDATE — PRESERVE FOR AUDIT; DO NOT PROMOTE TO MAINLINE.

**Scope:** Branch `fix/rinovyx-v1-integration-candidate-20261226`, the base of Draft PR #388, including its migration family 156, 159, 161, 172–186, 198 and 201–204 and associated buyer-wallet / buyer-fee-checkout architecture documents.

**Reason:** This candidate models a buyer-paid 7% RINOVYX fee, manual verification of that buyer payment, and seller receipt of the remaining 93%. Its buyer wallet offsets the buyer-paid platform fee. Current approved V1 instead uses seller-paid 7% commission on final discounted merchandise value at seller acceptance, excludes tax/shipping, and treats RINOVYX-funded buyer purchase credit as a separate platform liability with a seller receivable. The candidate's wallet and fee-checkout tables cannot be relabelled into the current dual-wallet ledger.

**Specific residual behavior:** Migration 198 revokes the automatic two-hour worker from application roles but does not retire all buyer-response functions or remove the delivery settlement trigger. Migration 204 gates contact disclosure on the legacy verified-deposit path. These are historical candidate behaviors, not proof of current-main deployment state.

**Replacement:** Current-main target is the seller-acceptance commission assessment plus the separate buyer RINOVYX-funded credit and seller redemption receivable model. Current implementation remains staged: PR #428 is a pure in-memory reducer; no persistent wallet schema or production assessment integration is approved.

**Data/dependency preservation:** Keep all historical migrations, immutable wallet/fee-checkout events, journal evidence, policy acceptance records, order snapshots and buyer contact consent records intact. Do not renumber, delete, replay into main, or cherry-pick the candidate migration chain. Reconcile actual deployed DB history before any new forward-only migration.


**Migration-number collision:** Current main already uses `201_session_revocation_executor_least_privilege.cjs`, while this candidate uses `201_rinovyx_runtime_oidc_session_acl.cjs`. Candidate migrations 201–204 must not be cherry-picked, copied, renamed or renumbered into main. Reconcile deployed migration history and re-author any still-required behavior under a newly inventoried forward-only mainline migration prefix.


**Additional branch-only artifacts:** The same unmerged candidate tree also contains `public/buyer-wallet.html`, `public/buyer-wallet.js`, `src/api/rinovyx-buyer-wallet-router.ts`, `src/wallet/buyer-wallet-ledger.ts`, and their API/security/unit tests. These files are not present on current main as an approved current-model wallet surface. They implement the older buyer-fee-credit experience and must remain classified with this candidate lineage, not copied or relabelled as the new RINOVYX-funded merchandise credit / seller receivable implementation. If any reusable pure logic or UI pattern is selected later, extract it only after an independent source review and rewrite its contract/tests against the current model.


**Related integration/review records:** Draft PR #381 is the code-bearing integration stack for migrations 202–204 on this candidate lineage; Draft PR #388 is the separate staging/audit documentation PR. Both remain open and unmerged. PR #381's candidate SHA `91eb24cd6ccd1f1e709e3a20aa5ec7b1ad0d2721` has earlier successful isolated checks but later same-SHA workflow runs were cancelled. Neither PR provides current-main or deployed-database compatibility evidence. Preserve both as historical review artifacts; do not merge or cherry-pick either branch as a shortcut.


## 30. Neon staging migration lineage and legacy financial workflows — verified disposition

**Staging migration lineage:** BLOCKED / RECONCILIATION REQUIRED. The inspected Neon staging database has 195 applied migration rows through `199_rinovyx_bind_seller_referral_to_authenticated_context`, matching the historical staging-audit branch through 199. Current main uses a different migration file at prefix 132 (`132_rinovyx_retire_delivery_deadline_workflow`) from the staging database's applied `132_rinovyx_unknown_attribution_order_intents`. Main's delivery retirement must not be reported as applied in staging. Do not renumber or rewrite applied migrations; rehearse a lineage-compatible candidate against a disposable clone before any persistent migration.

**Two-hour delivery workflow:** PARTIALLY RESTRICTED IN STAGING; FULL RETIREMENT NOT APPLIED. Migration 159 revokes seller deadline-extension/overdue operations; migration 198 removes app/runtime access to the automatic confirmation worker. The buyer-response function remains executable and still contains two-hour response logic. The delivery settlement trigger remains enabled, although its callee only checks for an existing commission-settlement journal and does not create one; the settlement worker is not app/runtime-executable. No workflow rows were present in the inspected staging DB. Main migration 132 is the full retirement path (including buyer-response revocation and trigger removal), but its distinct migration file has not been applied to staging.

**Direct-settlement order-intent writers:** SCHEMA-RETAINED / RUNTIME-REVOKED. Staging migration 188 revoked PUBLIC and application-group execution on the legacy direct-settlement writer overloads. Keep schema objects and historical data for compatibility; do not describe them as callable runtime alternatives. The deposit-based wrapper remains the approved legacy compatibility writer in that historical schema.

**Buyer contact disclosure migration 204:** PENDING ON STAGING. Do not claim its verified-deposit disclosure gate is active until it is applied via an approved, rehearsed sequence. Its future gate requires verified deposit for deposit-v1 contact/shipping disclosure; current staging behavior remains the earlier migration version.

**Legacy buyer wallet / buyer fee checkout schema:** HISTORICAL / NOT THE NEW DUAL-WALLET IMPLEMENTATION. Buyer wallet, buyer-fee checkout and platform-wallet journal tables exist in staging but inspected financial row counts are zero. The old buyer-paid fee/cash-remainder checkout sequence is not the approved seller-paid 7% commission-at-acceptance model. No seller-receivable-specific wallet table was found. PR #428's projection remains in-memory; do not repurpose legacy buyer tables as seller receivables or new dual-wallet persistence without a reviewed migration and accounting mapping.

**Historical commission policies:** IMMUTABLE. Staging contains policy versions through `rinovyx-flat-7-percent-universal-categories-v5`; migration 202 is pending. These records must remain historical and must not be reinterpreted as the approved seller-paid net-of-discount basis or seller-acceptance assessment trigger.


## 31. Catalogue price editing and order discount basis — current-main capability gap

Current seller product create/update routes accept one catalogue `price` value and no discount fields, sale-price pair, coupon or promotion object. Current seller-panel order create/draft-update routes snapshot current product price × quantity; they do not accept a discount instruction. The OFG-02 pure calculation kernel can calculate explicit fixed discounts only when supplied trusted, versioned inputs; no production discount evidence provider or order-route consumer is connected.

**Status:** CURRENT IMPLEMENTATION GAP — NOT A RETIRED FEATURE. A seller changing a catalogue price is a price edit, not evidence of a discount. Do not claim the approved post-discount commission basis is implemented, and do not silently treat absent discount evidence as zero. A future discount mechanism must define source, actor permissions, eligibility/stacking, allocation/rounding, immutable provenance and downstream receipt/refund/commission consumers.


## 32. Buyer-debt adjudication source — NOT IMPLEMENTED / FINANCIAL BLOCKER

**Status:** NOT IMPLEMENTED. Current buyer order cases support structured intake and buyer responses; seller case routes support limited seller responses; migration 119 supplies read-only platform case review only. None is an independent RINOVYX adjudication/decision workflow.

**Why it matters:** PR #428's `buyer_debt_assessed` projection event currently binds only a `caseId` and amount plus ordinary event metadata. A case ID is not evidence that RINOVYX independently reviewed the facts and established buyer responsibility. No current case API or migration produces an authorized financial adjudication reference that can safely authorize a persistent buyer-debt entry.

**Replacement:** A separately authorized platform adjudication service and immutable decision/evidence contract, with reviewer identity/permission, evidence-set reference, responsibility finding, policy version, exact amount, audit/correlation reference and buyer response/appeal handling. Only a trusted server-side decision reference may feed a persistent debt posting.

**Safety boundary:** Keep buyer-debt calculation in PR #428 as a pure projection only. Do not persist debt, block new orders, or wire case intake/seller response/read-only review directly to debt assessment until this adjudication gate is implemented and independently tested. Preserve existing case/event records unchanged.


**Related documents with mixed/partial supersession (preserve non-conflicting content):**
- `docs/audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md` — explicitly presents the December buyer-deposit / two-hour model as current authority; its finance and fulfilment decisions are superseded by January 2027 decisions.
- `docs/product/rinovyx-v1-three-assistants-contract.md` — three-assistant V1 scope is superseded; RINA marketing assistant is the only active V1 assistant. Keep non-conflicting persona/security implementation notes only after review.
- `docs/product/rinovyx-v1-marketplace-policy.md` — its own header marks financial/checkout/refund/attribution sections partially superseded by the December deposit model; those same sections are now superseded again by the January seller-paid commission model. Non-financial marketplace acquisition/privacy ideas may remain reference-only.
- `docs/architecture/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md` — contains December financial references and must not override January 2027 commission/wallet decisions.
- `docs/release/RINOVYX-V1-STOREFRONT-SUBDOMAIN-AND-ORDER-FLOW.md` — retains useful order-intent/security descriptions, but its V3 seller terms, commission-policy acceptance and legacy payment-receipt sections do not implement the January seller-acceptance commission contract.
- `docs/release/RINOVYX-V1-COMPLETE-ESSENTIAL-SCOPE.md` — already marked superseded; preserve as historical scope only.
- `docs/legal/RINOVYX-V1-BUYER-DEPOSIT-TERMS-DRAFT.md` and `docs/legal/RINOVYX-V1-SELLER-DEPOSIT-TERMS-DRAFT.md` — withdrawn December buyer-deposit legal drafts; not current agreements and must not be published or presented for acceptance.
- `docs/finance/RINOVYX-V1-BUYER-PAID-ORDER-SERVICE-FEE-DECISION-2026-12-20.md` — already marked superseded at its header; preserve as decision chronology only.

Do not bulk-rewrite these documents as though all their non-financial content is invalid. Add explicit cross-references or scoped supersession notices in a separately reviewed documentation pass, preserving original dates and historical decision evidence.

## 33. Neon migration/runtime identity split — fresh catalog confirmation

**Status:** SECURITY BLOCKER / NO MUTATION PERFORMED. A fresh catalog read reconfirmed that `rinovyx_app` is a privileged LOGIN role with CREATEDB, CREATEROLE, REPLICATION and BYPASSRLS, is a `neon_superuser` member, and has 34 role-membership rows including platform executor/worker memberships. It must remain migration-only and must not be used as application runtime. `rinovyx_runtime` is restricted and inherits `infinyx_app`, but both roles currently lack the required `web_sessions` table privileges. The dedicated `rinovyx_migrator` role does not exist.

**Replacement:** provision and verify a dedicated least-privilege migration login, reconcile migration workflow secret/preflight, and separately apply reviewed OIDC/session ACLs to the runtime group through a lineage-compatible, rehearsed migration.

**Preservation/safety:** no credentials, role memberships, grants, workflow secrets or database objects were changed. Do not run the migration workflow using the privileged `rinovyx_app` identity as a shortcut.


## 34. Migration 049 commission assessment receipt prerequisite — incompatible legacy dependency

**Status:** LEGACY CONSUMER CONTRACT / CUTOVER BLOCKER, NOT ACTIVE V1 COMMISSION COLLECTION. The current database validator for new commission assessments requires a matching full buyer-to-seller order-payment receipt, including for complete OFG-02 snapshots. The approved seller-paid 7% commission is assessed once at seller acceptance; it must not wait for buyer payment or fabricate a buyer receipt. Current seller receipt and commission assessment routes are fail-closed, so this is a future compatibility blocker rather than an active posting path.

**Replacement:** a versioned seller-acceptance commission assessment validator requiring complete immutable discounted-merchandise snapshot, per-item net reconciliation, seller tenant/order identity, approved commission policy version, once-only assessment and atomic balanced journal, without buyer-to-seller payment receipt as a prerequisite.

**Preservation:** retain historical receipts and assessment evidence unchanged. Buyer-to-seller payment evidence, if retained, remains a separate operational record and must not be reused as the commission trigger.

- `docs/architecture/RINOVYX-ORDER-FIN-OFG-02-DETERMINISTIC-CALCULATION-DESIGN-001.md`, `RINOVYX-ORDER-FIN-OFG-02-WORK-PACKAGE-001.md`, `RINOVYX-ORDER-FIN-OFG-02-COMPATIBILITY-PLAN-001.md` and `RINOVYX-ORDER-FIN-OFG-02-PERSISTENCE-CONTRACT-001.md` — draft OFG-02 calculation/snapshot designs contain useful technical concepts, but their old “do not change commission/receipt consumers” and fulfillment/receipt-gated commission assumptions are not the January seller-acceptance contract. Draft PR #433 adds scoped notices; do not discard the technical snapshot evidence design or reuse its old downstream commission boundary without review.


## 35. Legacy buyer-deposit refund ledger — HISTORICAL / NOT THE DUAL-WALLET REFUND CONTRACT

**Status:** LEGACY BUYER-DEPOSIT REFUND/REVERSAL ONLY. Migrations 108/121/122 model refunds of the old verified buyer-paid 7% deposit. The pure reducer in `src/core/rinovyx-deposit-ledger.ts` has no production caller on current main (only its unit test imports it); it is a test-only historical projection, not an active runtime service. The pure modules `src/core/rinovyx-deposit-calculation.ts`, `src/core/rinovyx-delivery-confirmation-policy.ts` and `src/core/rinovyx-deposit-order-state.ts` likewise have only unit-test callers on current main; they are not production runtime services. Migration 122 permits post-settlement reversal only as a full-deposit refund; partial post-settlement refunds remain blocked. The linked journal reversal is for the old platform-share/commission-settlement accounting.

**Why it is not the replacement:** the approved January dual-wallet model separates buyer-to-seller merchandise payment, RINOVYX-funded buyer-credit liability, seller redemption receivable and seller-paid commission receivable. The legacy deposit refund stream does not define mixed-tender credit restoration, seller redemption receivable reversal, or the approved narrow seller commission reversal exception. The current seller order-case router does not perform refunds/order cancellation, and the PR #428 reducer has no buyer-credit refund or verified seller-redemption reversal event.

**Replacement:** separately versioned refund contracts and evidence for buyer-to-seller merchandise refunds, RINOVYX-funded credit restoration, seller redemption receivable reversal and seller commission reversal. Use linked immutable/idempotent reversal events and balanced postings. Do not repurpose migration 122 or infer that one refund event settles all four scopes.

**Preservation:** retain deposit snapshots, refund events and historical reversal journals unchanged. No refund execution, payout, credit restoration or netting is authorized by this register entry.

- `docs/product/RINOVYX-SETTLEMENT-RUNTIME-API-R0.1.md`, `RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md`, `RINOVYX-SUSPENSION-RUNTIME-R0.1.md`, `RINOVYX-COMMISSION-DISPUTE-R0.1.md` and `RINOVYX-FINANCIAL-ADJUSTMENT-R0.1.md` — legacy seller-remittance, fulfilled/receipt-gated commission, daily statement, suspension and deposit refund/adjustment designs. Their old buyer-deposit and 24-hour/2-hour rules are superseded; they do not define the current seller-acceptance commission, buyer-debt adjudication or dual-wallet refund flow.
- `docs/security/RINOVYX-V1-MEDIATED-CHECKOUT-SECURITY-GATE.md`, `docs/architecture/FIN-005-RINOVYX-COMMISSION-BILLING-INTEGRATION.md` and `docs/finance/RINOVYX-V1-BANK-FEED-PROVIDER-DUE-DILIGENCE.md` — preserve as historical security/provider/commission research, but revalidate all current routes and permissions; their old mediated-deposit, receipt, commission trigger and settlement assumptions are not current policy. Draft PR #433 adds scoped notices to these documents.

- `docs/architecture/RINOVYX-FOUNDER-FINANCIAL-DECISIONS-001.md`, `docs/audits/RINOVYX-V1-INTEGRATED-EXECUTION-TRACKER.md` and `docs/audits/RINOVYX-V1-SCOPE-INVENTORY-AND-VERSION-BOUNDARY-20261219.md` — their December 20 “current” financial amendments and links still describe the buyer-paid deposit / 93% remainder / two-hour model. They are now historical snapshots; retain chronology and technical evidence, but do not use those older current-authority references. Draft PR #433 adds January 2027 supersession notices.

- `docs/product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md`, `docs/finance/RINOVYX-V1-BUYER-PAID-ORDER-SERVICE-FEE-DECISION-2026-12-20.md`, `docs/legal/RINOVYX-V1-BUYER-DEPOSIT-TERMS-DRAFT.md` and `docs/legal/RINOVYX-V1-SELLER-DEPOSIT-TERMS-DRAFT.md` — the December 20 “current model” and its buyer/seller deposit legal drafts are superseded by January 2027 decisions. Preserve their historical approval/withdrawal chronology; do not present deposit terms for acceptance or use the buyer-paid fee/deposit model as current. Draft PR #433 adds explicit supersession notices.

- `docs/product/RINOVYX-PRICING-AND-QUOTA-POLICY-001.md`, `docs/architecture/FIN-002-RINOVYX-SUBSCRIPTION-BILLING-ARCHITECTURE.md`, `docs/architecture/RINOVYX-HYBRID-REVENUE-ARCH-001.md` and `docs/architecture/FIN-001-RINOVYX-FINANCIAL-DOMAIN-ARCHITECTURE.md` — preserve future subscription/AI billing and general financial-domain concepts, but their December 20 commission funding/trigger and three-assistant policy statements are superseded. Seller panel remains free; paid seller plan catalog is not approved; any RINA Marketing Plus/B2B billing requires separate product and financial review. Draft PR #433 adds scoped notices.


## 36. Legacy deposit/delivery pure-core modules — HISTORICAL TEST-ONLY / RETAIN

**Modules:**
- `src/core/rinovyx-deposit-calculation.ts` — calculates the superseded buyer-paid 7% deposit using its historical half-up rule.
- `src/core/rinovyx-delivery-confirmation-policy.ts` — models the retired two-hour seller-notice/buyer-response state machine.
- `src/core/rinovyx-deposit-order-state.ts` — models the old deposit verification, seller acceptance, delivery and refund state machine.
- `src/core/rinovyx-deposit-ledger.ts` — projects the historical buyer-paid deposit and platform-share/refund events.

**Status:** HISTORICAL TEST-ONLY / NO CURRENT-MAIN PRODUCTION CALLER FOUND. Repository call-site search found only the corresponding unit tests importing these modules; no current production command, router or worker imports them. Migration 132 retires the current-main two-hour database workflow. The deposit calculator's half-up rounding is technical history, not an approved rule for the new seller-paid commission.

**Replacement:** the January 2027 target is seller-paid flat 7% commission at seller acceptance on final discounted merchandise value, plus separate RINOVYX-funded buyer credit / seller-redemption receivable accounting. Buyer and seller arrange delivery directly; no RINOVYX-managed two-hour deadline. The replacement production domains are not yet implemented.

**Preservation:** keep these pure modules and their tests as historical evidence until a separately reviewed removal decision confirms no required test/compatibility value. Do not wire them into active order, commission, wallet, delivery, refund or settlement paths. Preserve database migrations, historical event rows and immutable financial records regardless of any future source-file retirement.

- `docs/architecture/RINOVYX-ORDER-FIN-GAP-CLOSURE-001.md`, `RINOVYX-FINANCIAL-CONTRACT-CLOSURE-001.md`, `RINOVYX-ORDER-FINANCIAL-SCHEMA-DESIGN-001.md`, `RINOVYX-ORDER-FINANCIAL-DATA-CONTRACT-001.md`, `RINOVYX-FINANCIAL-LEDGER-DOMAIN-CONTRACT-001.md`, `RINOVYX-FINANCIAL-IMPLEMENTATION-BLUEPRINT-001.md`, `RINOVYX-FINANCIAL-IMPLEMENTATION-WORK-PACKAGE-001.md`, `RINOVYX-FINANCIAL-IMPLEMENTATION-EXECUTION-SEQUENCE-001.md` and `RINOVYX-FINANCIAL-READINESS-REPORT-001.md` — historical PR #177 / hybrid-revenue technical lineage. Preserve useful snapshot, evidence, tenant-isolation and audit patterns, but their December buyer-deposit replacement references and fulfillment/campaign/receipt-gated commission assumptions are superseded. Draft PR #433 adds current-policy notices.
