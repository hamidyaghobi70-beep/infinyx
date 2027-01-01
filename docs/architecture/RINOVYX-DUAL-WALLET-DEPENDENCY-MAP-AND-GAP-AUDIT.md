# RINOVYX Dual-Wallet — Source Dependency Map and Gap Audit

**Baseline:** `main` at `8daf345e48ca09194e50719efedc57856a30e4d0`  
**Prepared:** 2027-01-01  
**Purpose:** Establish a traceable source map before designing persistent dual-wallet migrations or changing order/commission behavior.  
**Status:** Read-only source audit; not an implementation authorization.

## 1. Executive result

The current repository has substantial tenant-scoped order, financial snapshot, commission, deposit, accounting, authorization and audit infrastructure. It does **not** yet provide the approved global buyer identity and dual-wallet product contract as an implemented, persistent system.

The key risk is not merely missing wallet tables. Existing order/commission paths still encode commercial assumptions that conflict with the approved wallet and commission rules. A new ledger must not be connected until these upstream contracts are reconciled.

## 2. Dependency map

| Domain | Current source of truth / evidence | Existing scope | Required dual-wallet dependency | Current finding |
|---|---|---|---|---|
| Global user identity | `migrations/004_internal_identity_foundation.cjs`, `migrations/005_internal_user_membership_mapping.cjs`, authentication/principal modules | Platform user identity and tenant membership | Canonical global buyer ID and verified contact ownership, separate from seller tenant identity | Existing platform identity is not yet proven to be the buyer wallet ownership contract |
| Seller tenant authorization | `src/core/authenticated-principal.ts`, `src/security/authorized-tenant-operation.ts`, tenant transaction/pool adapters, RLS migrations | Tenant-scoped seller operations | Keep seller actions tenant-scoped; add separately authorized platform-global buyer wallet operations | Existing tenant auth cannot be reused as proof of buyer ownership |
| Orders and customers | `migrations/024_rinovyx_customers_and_leads.cjs`, `migrations/026_rinovyx_orders.cjs`, `src/core/rinovyx-order-draft-capability.ts`, `src/core/rinovyx-order-read-capability.ts` | Order has tenant-local `customer_id`; customer FK is composite with tenant | Add immutable canonical buyer identity reference and secure guest-to-global-account linking | No `buyer_user_id` field was found in main; local customer IDs are not globally unique identity |
| Public checkout and buyer private data | `migrations/052_rinovyx_public_storefront_orders.cjs`, `migrations/066`, `migrations/072`, `migrations/073`, `migrations/100`, `docs/security/RINOVYX-V1-MEDIATED-CHECKOUT-SECURITY-GATE.md` | Storefront creates seller-scoped order/customer data and separately protected buyer contact/evidence | Verify buyer ownership before linking order, reserving/spending credit, or assessing buyer debt | Security gate requires verified buyer channel and order-bound capability; current seller-side phone verification is not buyer proof |
| Order financial components | `migrations/047_rinovyx_order_financial_snapshots.cjs`, `migrations/048_rinovyx_order_financial_evidence.cjs`, `migrations/049_rinovyx_order_financial_consumer_provenance.cjs`, OFG-02 calculation/allocation modules | Immutable snapshot and per-item allocation infrastructure exists | Commission basis and wallet tender must consume the same immutable, versioned order components | Legacy snapshots can be subtotal-only; unknown components must not be treated as zero |
| Commission assessment | `src/api/rinovyx-commission-router.ts`, `src/core/rinovyx-commission-eligibility.ts`, migrations 030, 034, 047–057, 091 | Tenant/order assessment, rate/policy snapshots, assessment items, commission ledger | Commission event must be triggered exactly once at seller acceptance under approved 7% net-merchandise basis | Current route assesses only fulfilled orders with snapshot and seller receipt; it is not the approved acceptance-time trigger |
| Commission policy acceptance | `src/core/rinovyx-commission-terms.ts`, policy migrations 112–114 and later policy migrations, acceptance tables | Immutable seller policy versions and acceptances | A new version must reflect seller-paid 7% on discounted merchandise net; old terms remain historical | Current source contains incompatible pre-discount and buyer-deposit/service-fee terms; exact active acceptance/version path requires cutover |
| Commission ledger and settlement | `migrations/030_rinovyx_daily_settlement_ledger.cjs`, `migrations/033_rinovyx_financial_adjustments.cjs`, commission/dispute routers | Tenant-scoped commission assessments, statements, payment submissions, adjustments and append-only ledger | Keep seller commission debt separate from redemption payable owed by RINOVYX | Existing ledger is commission-oriented and tenant-scoped, not a buyer credit wallet |
| Deposit / delivery-era accounting | `migrations/108–132`, especially 108, 121, 122, 124, 127, 131, 132 | Historical buyer deposit, delivery confirmation, settlement journal and review paths | Preserve records, prevent reactivation, and build wallet ledger separately | Migration 132 retires selected automation, not all old tables or evidence |
| Double-entry journal | `migrations/121_rinovyx_automated_double_entry_accounting.cjs`, 122, 124, 127, 131 | Journal batches/lines tied to tenant/order/deposit-era flows | New global buyer-credit, seller-redemption receivable and commission domains need explicit account ownership and balancing rules | Not safe to repurpose as global cross-tenant wallet |
| Platform finance/admin review | `migrations/039_rinovyx_platform_staff_authorization.cjs`, `migrations/119_rinovyx_platform_customer_case_read_review.cjs`, `migrations/131_rinovyx_manual_deposit_admin_review.cjs` | Privileged staff roles and audited case review | Grant/revoke credit, debt assessment, exception review and settlement evidence need dedicated permissions and immutable audit | Existing case-review patterns may be reusable after review; deposit-specific actions are not wallet operations |
| Runtime and migration order | Migration tree through `201_session_revocation_executor_least_privilege.cjs`, migration runner and CI | Current migration sequence is non-contiguous; 201 is latest in main | New migration number and compatibility plan must be selected from current runner/tree, not guessed | Do not assume 202 until migration runner and branch inventory are checked |
| Tests and CI | `test/security/postgres-rls.integration.test.ts`, `test/security/rinovyx-automated-accounting.integration.test.ts`, order/commission tests, CI workflows | Existing tenant isolation and legacy finance test coverage | Add concurrency, double-entry balance, identity-linking, wallet lifecycle, refund and cross-tenant tests | PR #428 CI run 53155596453 completed successfully across all nine jobs on the checked head; this validates the current partial reducer/test branch only, not persistent wallet readiness |

## 3. Critical source findings

### 3.1 Buyer identity is not yet a global wallet identity

- Migration 026 defines `orders.customer_id` with a composite foreign key to `customers(tenant_id, customer_id)`.
- Public storefront order creation in migration 052 creates/uses a tenant-local customer record.
- The main-branch search did not find a canonical `buyer_user_id` field on orders.
- Migration 108 stores `verified_phone_sha256`, `otp_event_id`, and `identity_verification_ref` as part of seller deposit-terms acceptance. Its trigger checks seller owner/admin membership. This is seller acceptance evidence, not a buyer identity registry.
- The mediated-checkout security gate explicitly requires an approved buyer verification channel bound to the exact tenant and order. Client-supplied user IDs, OTP IDs or arbitrary bearer tokens are not ownership proof.

**Consequence:** do not create a wallet keyed to `customer_id`, do not merge guest identities by matching phone text alone, and do not assess buyer debt until the verified global account binding is authoritative and auditable.

### 3.2 Existing commission trigger and basis conflict with approved direction

The current `src/api/rinovyx-commission-router.ts` path shows:

- `isRinovyxCommissionOrderEligible` requires order status `fulfilled`, a non-null `fulfilled_at`, a financial snapshot and calculation version.
- Assessment separately requires a persisted seller payment receipt. The receipt is seller attestation, not independent bank verification.
- For legacy/non-storefront orders using `legacy-subtotal-only-v1`, the eligible basis is `orders.total_minor_units`.
- For storefront orders, the route consumes per-item immutable allocations. However, policy versions `pilot-2026-12-v2` and `pilot-2026-12-v3` select `gross_minor_units` as commission basis; other versions select `net_merchandise_minor_units`.
- The route checks for a deposit snapshot and returns `deposit_share_already_collected` when one exists.
- Assessment is protected by tenant/order uniqueness and an idempotent insert, but the business trigger is still fulfillment + seller receipt, not seller acceptance.

**Approved target:** 7% of discounted merchandise total, excluding tax and shipping, assessed once at seller acceptance. The current route and old policy versions must be cut over through a reviewed, versioned compatibility change. Historical assessments must not be recalculated or rewritten.

### 3.3 Existing ledgers have different ownership boundaries

- Migration 030 creates tenant-scoped commission assessments, daily settlement statements and an append-only `rinovyx_financial_ledger`.
- Migration 033 adds commission adjustments and allocation records, also tenant-scoped.
- Migration 121 creates a double-entry journal system used by later deposit/settlement-era migrations. Its tenant/order model does not establish global buyer credit.
- Seller commission debt and seller redemption receivable are different obligations. The wallet design must prevent automatic netting and must not mutate the existing commission ledger to represent buyer credit.

### 3.4 Migration 132 is a targeted retirement, not a data purge

Migration 132:
- revokes legacy delivery notice and buyer delivery response functions;
- replaces selected auto-confirm and settlement functions with fail-closed no-ops;
- removes the delivery-settlement trigger and transition function;
- preserves historical workflow rows and immutable events;
- is forward-only.

Therefore migration 132 is evidence that delivery automation was retired, not evidence that all migrations 115–131 or their tables can be dropped.

## 4. Required target architecture boundaries

1. **Global buyer identity domain:** canonical platform user, verified contact challenges, guest-link requests, collision/ambiguity resolution, and immutable order-to-buyer identity snapshots.
2. **Buyer credit domain:** source-attributed grants (RINOVYX-funded vs future seller-funded), reservations, redemption, release, expiry (policy pending), reversals and non-withdrawable balance.
3. **Seller redemption receivable domain:** records the amount RINOVYX owes the seller for redeemed RINOVYX-funded buyer credit; tenant-scoped seller view, platform-owned settlement state.
4. **Seller commission domain:** 7% commission assessment on discounted merchandise net, once at seller acceptance; separate from redemption receivable.
5. **Cash payment evidence domain:** direct buyer-to-seller cash evidence and seller attestation remain distinct from internal credit tender. No payment gateway, custody or automated bank transfer is implied.
6. **Platform operations domain:** least-privilege staff actions for credit grants, debt assessment, exceptions and manual settlement evidence, all audited.
7. **Read models:** buyer global wallet view and seller tenant wallet/receivable view must be projections from immutable postings, not independent mutable balances.

## 5. Minimum persistence invariants

- Use integer minor units and an explicit currency/exponent snapshot; never floating point.
- Journal postings balance per currency and per journal; reject incomplete/unbalanced postings transactionally.
- Append-only posted entries; corrections are linked reversals/adjustments.
- Unique idempotency key scoped to domain and operation, with concurrency-safe replay semantics.
- Buyer account identity is global; seller account and receivable are tenant-scoped.
- Composite foreign keys and RLS protect tenant-owned data; global buyer operations require separate, explicit authorization.
- Buyer credit cannot be withdrawn, transferred to bank, or treated as seller cash.
- A redemption creates a seller receivable from RINOVYX; it does not reduce seller commission debt.
- Credit grant source is immutable. Seller-funded benefits cannot be represented as RINOVYX-funded credit.
- Debt is assessed only by RINOVYX after independent review; seller cannot create buyer debt.
- Insufficient credit, identity ambiguity, currency mismatch or missing financial evidence fails closed.
- No order acceptance, redemption, refund, debt or commission operation can create a second posting under concurrency.

## 6. Decisions still intentionally open

- Seller redemption settlement mechanism and timing (cash/manual evidence, seller credit, commission offset or combination): **not selected**. No automatic payout or netting.
- Credit expiry and expiry treatment: **not selected**.
- Mixed-tender refund routing (cash portion vs RINOVYX credit portion): **not selected**.
- Exact verified buyer mobile registry/provider and recovery process: **not implemented or selected**.
- Whether an existing platform user may link multiple verified buyer contact points and how disputes are resolved: **requires explicit identity policy**.
- Exact migration number: **pending migration-runner and branch-sequence verification**.

## 7. Implementation gate sequence

1. Finish full order/identity/auth/RLS/finance dependency inventory and call-graph review.
2. Approve global buyer identity and guest-link security contract.
3. Reconcile current commission policy/acceptance versions with the approved seller-paid discounted-net 7% rule.
4. Correct order financial snapshots so merchandise discount, tax and shipping are explicit and immutable; legacy unknowns remain unknown.
5. Design a new global buyer-credit and seller-receivable ledger with balanced postings and domain ownership.
6. Add reservation/redemption/release/debt/settlement services with atomic order integration and idempotency.
7. Add buyer and seller read APIs and platform staff review APIs with least privilege.
8. Add refund and expiry only after the unresolved policy decisions are made.
9. Run exact-HEAD migration, integration, security, concurrency and reconstruction tests.
10. Do not merge or activate financial operations until all gates pass and no unresolved critical issue remains.

## 8. Evidence discipline

This map records findings at the stated `main` SHA. Every implementation PR must refresh the map against its exact base/head and attach file-level test evidence. Existing docs, tests, schemas or function names alone do not prove runtime activation or production readiness.


## 9. Identity foundation and BFF follow-up audit

The identity foundation was inspected directly through migrations 004–016 and the current web authentication path.

### 9.1 What exists

- Migration 004 creates global internal `users` and immutable `user_external_identities`. An external identity is uniquely keyed by `(issuer, subject)`; it does not store a verified buyer phone or email ownership record.
- Migration 005 adds nullable `tenant_memberships.internal_user_id` with a consistency check against the legacy membership user key. This maps platform users to tenant memberships; it is not a buyer wallet registry.
- Migrations 006–007 create server-side web sessions and short-lived OIDC login transactions.
- Migrations 008 and 012 add lifecycle states and append-only audit histories for external identities and internal accounts.
- Migrations 009–011 add identity security transaction/step-up grant tables and append-only link/unlink audit structures.
- Migrations 013–015 add durable session-revocation outboxes and database-owned completion functions. Migration 016 adds a durable session refresh reservation.
- The OIDC BFF in `src/web/security-bff.ts` dispatches only `/auth/login`, `/auth/callback`, `/auth/session`, and `/auth/logout`. The callback resolves an already-registered `(issuer, subject)` to an internal `user_id`, checks account and identity lifecycle, and creates a web session.
- `src/web/session-store.ts` rechecks account status, external identity lifecycle/version, session-security generation and pending revocation state on session operations.

### 9.2 What this does not establish

- No buyer-owned verified mobile registry, OTP challenge, contact-point ownership lifecycle, or buyer-specific recovery path was found in the reviewed migrations 004–016 and BFF/session code.
- No guest checkout linking flow was found in the BFF dispatch surface. Public storefront order intents remain a separate flow and do not become a global buyer identity merely because encrypted contact data is collected.
- The presence of identity-link and account-recovery tables does not by itself prove that a complete runtime workflow is wired. The reviewed BFF exposes no identity-link, identity-unlink or account-recovery endpoint; no active consumer was found in the inspected authentication modules.
- Existing OIDC login authenticates an external `issuer/subject` pair already linked to an internal user. It does not prove that a phone number supplied at storefront checkout belongs to that user.
- Seller membership mapping and seller acceptance phone/OTP evidence must not be reused as buyer identity proof.

### 9.3 Wallet implementation consequence

The wallet must not infer buyer ownership from a seller-local `customer_id`, a matching phone string, encrypted contact presence, seller OTP evidence, or an unverified guest claim. Before wallet persistence is connected to orders, the design must specify a buyer-owned verification challenge, secure guest-order claim/link protocol, ambiguity and account-collision handling, recovery and revocation semantics, and an immutable audit trail. Existing `users` and `user_external_identities` may serve as the canonical account anchor only after that buyer verification/linking contract is implemented and tested.

## 10. CI status refresh

Workflow run `53155596453` for PR #428 completed successfully. All nine jobs succeeded, including PostgreSQL historical migration upgrade, PostgreSQL RLS integration, Keycloak OIDC/BFF interoperability, dependency security audit, and Ubuntu/Windows/macOS verification. This is evidence for the exact PR #428 head tested by that run; it does not establish that the reducer is a persistent ledger or that the wallet is production-ready.


## 11. Critical correction: legacy deposit checkout remains reachable

A follow-up call-graph review of the current main-branch public storefront router found a material dependency that must be treated as active legacy runtime, not historical-only:

- `src/api/rinovyx-public-storefront-router.ts` renders buyer-facing copy describing a 7% RINOVYX deposit/fee and 93% direct seller payment.
- The browser quote flow calls `POST /api/public/storefront/deposit-quote`, whose handler calls `public.rinovyx_quote_public_storefront_deposit`.
- The order form submits `termsVersion: "storefront-deposit-v1"`.
- `POST /api/public/storefront/orders` calls `public.rinovyx_submit_encrypted_deposit_order_intent`, returns `depositMinorUnits` and `sellerRemainingMinorUnits`, and issues a legacy delivery-confirmation credential.
- Migration 109 grants `infinyx_app` execution on the encrypted deposit order-intent function; migration 110 grants the application role the deposit quote function.
- The handler's response explicitly says `payment_not_enabled`. Therefore the evidence supports that draft order-intent and deposit snapshots can be created, but does **not** establish that payment is currently collected or that the old 7% is actually paid.
- Migration 132 retires selected delivery deadline and delivery-triggered settlement functions. It does not retire the deposit quote/order-intent functions or change the storefront's buyer-paid deposit copy and terms.

This conflicts with the approved commercial direction: seller-paid 7% commission on discounted merchandise value, excluding tax and shipping, assessed once at seller acceptance. The existing storefront path must be cut over with a reviewed, versioned compatibility migration and route/UI change before any wallet integration or payment activation. Preserve historical deposit snapshots and records; do not reinterpret them as buyer credit or seller receivables.

**Release gate:** public order creation currently remains a reachable legacy deposit-intent workflow. Treat it as a critical product/financial compatibility blocker, not as a retired path. Do not merge or activate a wallet implementation until this route is replaced or explicitly gated and tests prove the old buyer-paid deposit path is unreachable for new orders.


## 12. Unmerged branch inventory: prior wallet implementation and migration collisions

The open-PR inventory found an older wallet implementation on PR #365 and several unmerged branches with overlapping migration prefixes. These are not part of current `main`.

### 12.1 PR #365 contains an older buyer-fee wallet model

- PR #365 is open, Draft and unmerged. Its head is `211f4c0b2891f70bec7773ce818c9a802f7a4098`; its base is an older `main` SHA `3f22c5d04c765bb25bc2022ca0d6a71af4d10971`. In addition to adding later migration files, it changes the contents (different blob SHAs) of migration filenames already present in current main: 039, 074, 078, 119, 121, 123 and 131. These are historical migration-source rewrites, not safe additive changes; a merged branch could leave fresh installs and already-migrated databases with different outcomes.
- Its branch contains wallet migrations 172–175 and buyer-fee checkout migrations 181–185, plus `src/wallet/buyer-wallet-ledger.ts` and `src/api/rinovyx-buyer-wallet-router.ts`.
- The accompanying wallet architecture explicitly defines the wallet as a **platform-fee credit** wallet: credits can pay only the RINOVYX platform fee, not product price, shipping, taxes or seller charges. The seller receives the remaining product price directly; no seller balance or seller payout ledger is created.
- Migration 172 restricts the ordinary grant source to `platform_fee_refund` (with `approved_correction` for administrative correction). This is not a general RINOVYX-funded purchase credit that can be applied to merchandise. It also creates a dedicated wallet executor role with `BYPASSRLS`; that privilege must be independently justified and redesigned/restricted before any primitive is reused.
- Migration 173 adds platform-global double-entry journal accounts and a secure guest-order claim link. The claim function requires an authenticated internal user and the order-specific delivery-confirmation token, but the reviewed implementation does not establish a buyer-owned verified-mobile challenge before attaching that order to the account.
- The buyer wallet API in that branch exposes private wallet reads and an order-claim endpoint. The reservation, cash declaration and capture feature flags are explicitly false; the branch's own architecture keeps grants/redemptions disabled pending legal, refund, accounting and seller-confirmation gates.
- The branch's SMS OTP router is explicitly mounted behind authenticated seller API controls, requires tenant authorization, and binds challenges to the `seller_deposit_terms` purpose. Its contract says buyer SMS is not required for ordinary purchases. It is seller phone ownership evidence, not a buyer-owned verified mobile registry or guest-order identity proof.
- Migrations 181–185 implement a buyer **platform-fee** split-checkout path (wallet credit plus remaining platform-fee cash declaration/review), not the current approved model in which RINOVYX-funded buyer credit contributes to the merchandise purchase and creates a separate seller receivable owed by RINOVYX.

**Disposition:** PR #365 is valuable historical design/code evidence and may contain reusable security/accounting primitives, but it is not compatible as-is with the current buyer-credit and seller-receivable contract. It also rewrites several migration files already present in main, so it must not be merged as a stacked branch. Do not reuse its fee-checkout semantics as the new wallet. Extract any approved behavior into new forward-only migrations or code changes after checking the applied migration ledger and re-evaluating each primitive against current product rules.

### 12.2 Unmerged branches contain conflicting migration sequences

- PR #220 includes `082_rinovyx_buyer_order_case_runtime_grants.cjs`, which conflicts by prefix and is weaker than current main's migration 082. PR #221 contains the exact same migration 082 content as current main; PR #220's older 082 should be treated as superseded.
- PR #369 includes `201_rinovyx_runtime_oidc_session_acl.cjs`, which conflicts by prefix with current main's `201_session_revocation_executor_least_privilege.cjs`. The PR #365 integration branch inherits the current-main-style session revocation migration 201, but its base is stale.
- PR #365 includes migration 132 for unknown-attribution order intents, while current main uses prefix 132 for delivery-workflow retirement. PR #365 also includes migrations 133–134 for unknown-attribution order intents and buyer deposit instructions. PR #420/#421 use the same prefixes 133–134 for different platform-fee accounting/ledger-transition migrations. These are direct filename-prefix collisions across branches.
- PR #381 is based on `fix/rinovyx-runtime-auth-acl-201b-20261226`, not current main; its head includes migrations 202–204.
- Migration prefix 202 has at least four different contents: PR #370's fee-wording v6 file; the identical PR #379/#381 fee-wording file (different blob from PR #370); PR #365's RINA-worker executor; and PR #397's RINA-worker executor (same filename as PR #365 but a different blob). PR #397 is based on the PR #365 integration branch and also includes migrations 203–205.
- PR #371 and PR #381 share identical migration 203/204 blobs for deposit refund chronology and buyer contact disclosure. PR #397 uses different 203/204 files for RINA worker target casting and retirement of the two-hour delivery workflow.
- PR #365's changed-file inventory includes migrations 172–200, which are not present in current main's migration tree; current main separately contains migration 201. PR #381 and #397 therefore cannot be treated as a clean continuation of current main without reconciling their bases and contents.
- PR #397's migration 205 and its latest founder override still define a buyer-paid manual 7% platform commission with seller-direct 93%, and explicitly defer wallet credit/split tender. That branch therefore conflicts with the current seller-paid 7% commission and merchandise-purchase credit model, despite containing a seller-acceptance bridge. PR #420 and #421 also contain old-base migrations 133–134 and implement buyer-paid platform-fee accounting; they conflict with the current seller-paid commission direction.

**Migration-number rule:** do not select or create the next migration by incrementing the current main's latest prefix. First reconcile the approved branch lineage and all relevant open PR migrations, identify which changes are superseded or reusable, then choose a unique prefix on the actual implementation branch. Prefixes 082, 132, 133, 134, 201, 202, 203 and 204 already refer to different migration files across open PRs/branches.

### 12.3 Branch reconciliation gate

Before implementation:
1. Compare each candidate branch against current main and identify the common base, behind commits and all changed migrations.
2. Decide explicitly whether PR #365's wallet foundation is rejected, partially reused, or replaced; do not import its buyer-fee checkout model.
3. Reconcile PR #381, #379 and #397 migration 202–205 conflicts; no migration from these branches is assumed active.
4. Re-run migration filename/order validation on the reconciled branch and inspect the actual applied migration ledger in a non-production database.
5. Only then create the new wallet persistence migration and its exact-base tests.


## 13. Commission and seller-acceptance runtime cutover — current main

A further exact-source pass confirms the old buyer-paid policy is still exposed by current main, while the legacy seller-remittance/assessment APIs are fail-closed:

- `src/core/rinovyx-commission-terms.ts` defines policy V6 as buyer-paid 7% based on the registered product price before seller discount; the seller receives 93% directly and pays no second 7%.
- `GET /commission/policy` and `POST /commission/policy/accept` in `src/api/rinovyx-commission-router.ts` still expose and record acceptance of that V6 policy. Its buyer-facing basis text says seller discounts do not reduce the commission base.
- A request guard in the same router returns HTTP 410 for legacy seller commission assessment, remittance, statement and receivable endpoints. The underlying assessment handler remains in source but is not an active API path. Its old logic requires `fulfilled`, `fulfilled_at`, an immutable financial snapshot and a seller payment receipt; it rejects orders with a deposit snapshot and uses gross allocation for policy v2/v3. Do not describe that handler as active seller-paid commission.
- `POST /store/orders/:orderId/payment-receipt` in `src/api/rinovyx-order-router.ts` also returns HTTP 410. Thus the old receipt-dependent assessment handler and the seller receipt writer are both disabled.
- The current seller confirmation route (`POST /store/orders/:orderId/confirm`) still checks a storefront order's deposit snapshot and requires the latest deposit ledger event to be `deposit_verified`. It also requires seller receiving details and an explicit `confirmSubtotalOnly` acknowledgement. In that same transaction it writes a `legacy-subtotal-only-v1` financial snapshot with discount, tax, shipping and other-charge fields set to zero, then performs the order state transition. It does not assess the approved seller-paid commission at acceptance.
- The current storefront public order-intent route still writes the buyer-paid deposit intent described in section 11.

**Result:** current main does not implement the approved seller-paid commission-at-acceptance contract. It still exposes buyer-paid V6 policy acceptance and buyer-deposit checkout, while seller commission assessment is disabled. The future cutover must be a coordinated, versioned change across policy terms/acceptance, public checkout, order acceptance, immutable discounted-merchandise financial snapshots, commission assessment and ledger posting. Do not merely enable the existing 410-gated assessment route.


## 14. Financial snapshot capability versus active order-confirmation consumer

A targeted source check distinguished the available OFG-02 schema from the path currently used by seller confirmation:

- Migration 047 defines immutable order financial snapshots with merchandise subtotal, discount, tax, shipping, other charges and payable total.
- Migration 048 adds per-item gross, discount and net-merchandise allocations, discount evaluation evidence and discount-allocation evidence. Its validation logic can reconcile item-level gross less discount to net merchandise and header-level totals for the OFG-02 calculation version.
- Migration 049 binds payment receipts and commission assessment provenance to immutable snapshot/calculation versions and validates payable amounts against the snapshot.
- Product schema migration 023 exposes a stored price_minor_units; the current order item model snapshots line totals. A separate, complete seller-discount application path was not established by this source check.
- The current seller confirmation handler in src/api/rinovyx-order-router.ts does not invoke the OFG-02 deterministic calculation path. It creates item allocations with gross_minor_units equal to line_total_minor_units, discount_minor_units equal to zero, net_merchandise_minor_units equal to line_total_minor_units, then inserts a legacy-subtotal-only-v1 header with discount, tax, shipping and other charges all zero.

**Consequence:** OFG-02 is useful infrastructure, but its presence does not prove the active order-confirmation path is discount-aware. Before the approved 7% discounted-merchandise commission can be assessed at seller acceptance, the active path must invoke a validated, versioned calculation and persist the exact per-item discount allocations and completeness evidence. Unknown discount/tax/shipping values must not be silently converted to zero. The commission service must consume the trusted immutable net_merchandise_minor_units allocation, not a client-provided amount or a gross-before-discount policy snapshot.


## 15. Identity provisioning and migration-runner confirmation

A follow-up source check closed two previously broad questions:

### 15.1 OIDC login does not provision an unknown user

The active OIDC BFF callback in `src/web/oidc-bff.ts` resolves the verified `(issuer, subject)` pair by querying an already-existing active `user_external_identities` row, active identity lifecycle and active account-security state. If no matching active internal user is found, authentication fails with `401 authentication_failed`. The callback does not create a new `users` row or auto-link a buyer.

This is a safe existing-account authentication boundary, not a buyer onboarding or phone-verification flow. Buyer registration/provisioning and verified mobile linking need a separately governed workflow; do not weaken the OIDC callback into implicit account creation.

### 15.2 Migration runner numbering contract

The current `scripts/check-migrations.mjs`:
- accepts migration filenames matching exactly three numeric prefix digits followed by an underscore and lowercase alphanumeric/underscore name;
- rejects duplicate prefixes;
- verifies strictly increasing prefixes after sorting; and
- runs Node syntax checks against each migration file.

The current main migration inventory contains prefix 201 as the highest numeric migration. However, stale/unmerged PR branches already contain proposed prefixes 202–205 with divergent bases and overlapping numbering. Therefore **202 must not be assigned** to the wallet work until those branches are reconciled and the full current main inventory plus migration history is rechecked. Do not renumber or rewrite applied migrations to resolve a branch collision.

The migration checker validates filename syntax/order and JavaScript syntax; it does not prove database semantic compatibility, data safety, migration idempotency or successful historical upgrade. Those remain separate CI and review gates.


## 16. Exact active order-confirmation and commission source recheck

**Source refs on main at this audit:**  
- `src/api/rinovyx-order-router.ts` blob `7f6252fdf856742ccd95aaf3cd9947363697b4ef`  
- `src/api/rinovyx-public-storefront-router.ts` blob `9810a66d5811b05f45430cafa65b8f85431e63dd`  
- `src/api/rinovyx-commission-router.ts` blob `d71e480993f9d927be6af656f3b59c8ff0ddd41c`  
- `src/core/rinovyx-commission-terms.ts` blob `ee82353fa34216e3121ca719de839b94427f069d`

### 16.1 Seller confirmation is still coupled to legacy deposit and subtotal-only scope

For storefront orders, the active `POST /store/orders/:orderId/confirm` path in `rinovyx-order-router.ts`:
- locks the draft order and checks legacy deposit snapshot/ledger events; if a deposit snapshot exists, confirmation requires the latest relevant deposit event to be `deposit_verified`;
- requires seller receiving details to be snapshotted;
- requires request body `confirmSubtotalOnly: true`;
- creates item allocations with zero discount and `legacy-subtotal-only-v1`;
- creates an order financial snapshot with discount, tax, shipping and other charges all hard-coded to zero and the same legacy calculation version;
- transitions the order to confirmed in the same transaction.

The confirmation path does not call an OFG-02 discount evaluation/calculation service and does not assess the approved seller-paid commission at acceptance. The existing financial snapshot trigger validates this legacy representation against the old order subtotal/total; the presence of OFG-02 evidence tables does not mean this route uses them.

**Required cutover:** replace the legacy deposit gate and `confirmSubtotalOnly` acknowledgement only as part of an explicit checkout/order migration; resolve real discount, tax and shipping components from trusted server-side evidence; insert complete OFG-02 item/discount/charge evidence and immutable snapshot; then assess seller commission exactly once at seller acceptance. Unknown charge components must not be silently set to zero. Do not simply remove the deposit guard or change the version string.

### 16.2 Existing policy V6 conflicts with the current approved commercial contract

The current source text for `RINOVYX_COMMISSION_POLICY_V6_TERMS` is still a buyer-deposit / gross-before-discount policy:
- its stated basis is merchandise price before separately recorded shipping and tax, and it says separate seller discounts are not active;
- its buyer-deposit clause says buyer pays 7% to RINOVYX and the deposit later offsets seller commission;
- it contains a two-hour buyer confirmation window and old delivery-success semantics.

These clauses conflict with the current approved contract: seller-paid 7% commission on final discounted merchandise amount, excluding tax and shipping; RINOVYX credit is a separate payment method and does not reduce the commission base; seller acceptance is the assessment trigger; the old deposit and two-hour delivery workflow are not active product rules.

The commission router's middleware returns 410 for commission policy read/accept and for commission assessment/remittance routes. Thus the V6 text and handlers remain in source but are not an active policy/assessment API. They must be marked superseded and reconciled before a replacement policy is exposed. Do not edit historical accepted policy evidence or rewrite old orders/assessments; introduce a new version with prospective effective date and explicit acceptance where legally/product-wise required.

### 16.3 OFG-02 database evidence is stronger than its current consumer

- Migration 047 defines immutable snapshot header and legacy compatibility validation.
- Migration 048 adds item-level gross/discount/net allocations, discount evaluation and allocation evidence, charge components with known-zero/known-nonzero/not-applicable states, and calculation audit.
- Migration 049 binds new receipts and commission assessments to snapshot ID/calculation version and validates OFG-02 completeness and item-level net reconciliation.
- The current seller confirmation route still writes only `legacy-subtotal-only-v1` evidence with zero discount and charge values. It is therefore not a valid source of a discount-aware commission base.
- The current commission assessment path is fail-closed behind 410 middleware. Its legacy trigger and source code cannot be treated as the active commission trigger.

**Acceptance rule:** the new 7% assessment must consume a complete, immutable OFG-02 snapshot and sum `net_merchandise_minor_units` only; it must exclude tax, shipping and other charges and must not use gross-before-discount values or client-provided amounts. Seller acceptance, assessment, source event and outbox must be atomic and idempotent.

### 16.4 Deprecated register action

The old buyer-paid deposit policy, deposit-gated storefront checkout, subtotal-only confirmation contract and fulfilled/receipt-based commission assessment must be tracked as **superseded / migration-required**, not deleted or described as current behavior. Historical deposits, snapshots, receipt records, policy acceptance evidence and commission assessments remain preserved until a separately reviewed data-retention and compatibility plan authorizes any cleanup.


## 17. Historical wallet candidate and migration-lineage collision map

### 17.1 PR #365 is a different wallet product

PR #365 (`integration/rinovyx-v1-staged-finance-20261222`, head `211f4c0b2891f70bec7773ce818c9a802f7a4098`) is a stale, divergent draft based on main SHA `3f22c5d04c765bb25bc2022ca0d6a71af4d10971`; current-main comparison reports 14 commits behind and a divergent history.

Its branch contains `src/wallet/buyer-wallet-ledger.ts`, `src/api/rinovyx-buyer-wallet-router.ts`, buyer wallet UI and migrations 172–185. Source inspection confirms the old wallet is explicitly for **RINOVYX platform-fee credit only**, with grant source `platform_fee_refund`; its checkout applies credit to the buyer's 7% platform fee, not to merchandise value. Migration 173's journal maps credit redemption to `PLATFORM_FEE_REVENUE`, not to a seller redemption payable. It therefore cannot be reused as the current dual-wallet ledger without a new accounting and data-compatibility design.

The old branch also defines NOLOGIN wallet/order-claim executor roles with `BYPASSRLS` and SECURITY DEFINER functions. These are historical privileged boundaries, not a template to copy. Any replacement must undergo a fresh threat model and least-privilege review; do not inherit BYPASSRLS merely for convenience.

Its order-claim mechanism uses an order-specific public receipt-confirmation credential to bind an order to an authenticated buyer. That is not a buyer-owned verified-mobile registry and does not by itself settle mobile ownership, account recovery, recycled-number or multiple-identity disputes.

### 17.2 Migration prefixes are branch-local and conflict

Current main's migration inventory has 201 as the highest numeric prefix, but the inventory has a large gap after 132; absence of a prefix in main does not make a stale branch's proposal safe to adopt.

| Candidate | Proposed prefixes / relevant content | Lineage and disposition |
|---|---|---|
| PR #365 | 133–202 among its staged financial/runtime set; includes buyer platform-fee wallet migrations 172–185 and `202_rinovyx_rina_worker_least_privilege_executor.cjs` | Stale divergent branch; old buyer platform-fee model. Do not merge wholesale or reuse its 202 prefix. |
| PR #381 | 202–204; includes `202_rinovyx_fee_wording_policy_v6.cjs`, `203_rinovyx_deposit_refund_event_chronology.cjs`, `204_rinovyx_deposit_buyer_contact_disclosure_gate.cjs` | Based on non-main runtime ACL branch; overlaps PR #365's 202 with a different migration and preserves legacy deposit semantics. Do not merge as-is. |
| PR #420 | 133 `rinovyx_platform_service_fee_accounting_v1` | Old buyer-paid platform-fee accounting; base is stale main SHA `63b89f...`; reconcile against current main and other 133 proposals. |
| PR #421 | 133 `rinovyx_platform_service_fee_accounting_v1`, 134 `rinovyx_platform_fee_ledger_transition_guards` | Old buyer-paid platform-fee accounting; divergent/stale base. Prefix 133 conflicts with PR #365's different 133 migration. |
| PR #400 | CI migration-count workflow only | Stale base SHA `a7c57a...`; not a source of wallet schema truth. Revalidate CI logic against current inventory before reuse. |

PR #365 and #381 both propose a different migration numbered 202. PR #365 and #420/#421 also propose different migration contents under prefix 133. These are real branch-lineage collisions, not merely future numbering possibilities.

**Migration decision:** no wallet migration prefix is reserved yet. Before assigning one, reconcile the complete current-main migration inventory, all candidate migrations in PR #365/#381/#420/#421, the migration history in any target database, and the current migration checker. Never renumber already-applied migrations and never merge a stale branch just to inherit its sequence.

### 17.3 Additional architecture document

PR #430 (`docs/rinovyx-dual-wallet-target-architecture-20270101`, head `6db5bc800c79bf5bb60a8290fbdedb6bc64819f2`) adds a concise target architecture ADR and implementation plan. It is draft and based on current main. It is complementary to this source-level dependency map, not evidence of implementation. Its unresolved buyer-credit capture trigger is retained as an explicit product decision; seller acceptance is already the commission assessment trigger, but must not be assumed to settle the separate credit-capture question.


## 18. Order confirmation and OFG-02 active-path recheck

The current `main` source was re-opened after the initial wallet gap audit. The distinction is important: OFG-02 is not wholly absent; its calculation and immutable evidence foundations exist, but the active order-confirmation API does not use the complete calculation path.

### 18.1 Existing OFG-02 foundations

- `src/domain/rinovyx-order-financial-calculation.ts` contains a pure deterministic calculation kernel using integer `bigint` arithmetic, explicit calculation/discount policy versions, largest-remainder discount allocation, and explicit tax/shipping/other component evidence states. Unknown or conflicted components fail closed.
- Migration 047 adds immutable order financial snapshot headers and a pre-confirmation requirement.
- Migration 048 adds item-level net-merchandise allocations, discount evaluations and allocations, charge components, calculation audit evidence and append-only validation.
- Migration 049 binds newly recorded receipts and commission assessments to snapshot/calculation provenance and validates OFG-02 commission basis against item-level net-merchandise allocations.
- The historical OFG-02 implementation progress record reports successful typecheck/build and disposable PostgreSQL migration/integration runs for its bounded persistence work. It explicitly does not establish authenticated order-confirmation E2E integration, trusted production evidence sources, or live commission activation.

### 18.2 Active confirmation route still writes legacy snapshots

The current `src/api/rinovyx-order-router.ts` confirmation transaction:
- locks a draft order and checks the existing state-transition and inventory capabilities;
- retains a storefront-only legacy deposit verification dependency and requires seller receiving details;
- requires the storefront caller to acknowledge `confirmSubtotalOnly: true`;
- inserts `legacy-subtotal-only-v1` snapshot data, with discount/tax/shipping/other charges set to zero;
- for storefront orders, inserts per-item allocations with zero discount but still labels them `legacy-subtotal-only-v1`;
- transitions the order to confirmed in the same transaction.

It does **not** call the OFG-02 deterministic calculation kernel or trusted evidence adapter, does not establish authoritative discount/tax/shipping/other-charge evidence, and does not assess the approved seller-paid 7% commission at seller acceptance.

Therefore, the active API's legacy snapshot must not be described as a complete OFG-02 snapshot. The kernel and migrations are foundations, not evidence that the live order flow uses them.

### 18.3 Commercial comment drift

The route's disabled `/payment-receipt` endpoint returns HTTP 410 with `seller_payment_receipt_not_in_v1`, which is fail-closed. Its adjacent source comment nevertheless says the V1 7% RINOVYX service fee is buyer-paid. That wording conflicts with the current approved seller-paid 7% commission contract and should be corrected in a dedicated source-cleanup change. This is a stale comment, not evidence that the disabled endpoint is active.

### 18.4 Required cutover sequence

1. Remove the storefront deposit verification dependency only as part of an authorized, tested checkout cutover; do not simply bypass the guard.
2. Establish trusted, versioned discount and charge evidence sources and wire the pure calculation kernel through the trusted input adapter.
3. Persist OFG-02 child evidence before the immutable header, preserving tenant/order locks and append-only constraints.
4. Add the immutable canonical buyer identity binding to the order transaction before wallet reservation/redemption is permitted.
5. Assess the seller-paid 7% commission exactly once at seller acceptance from the persisted net-merchandise snapshot, excluding tax and shipping; use a database-enforced idempotency key and a separately approved policy version.
6. Integrate wallet redemption as a separate atomic financial event; never treat RINOVYX-funded credit as seller discount and never net seller redemption payable against commission debt automatically.
7. Preserve legacy snapshots and assessments as historical evidence; do not rewrite them or silently reinterpret zero components as known-zero evidence.

**Release gate:** no buyer wallet credit, seller redemption receivable or seller-paid commission assessment may be activated by simply switching the legacy route to a new version string. The evidence source, transaction ordering, identity, RLS, idempotency, accounting postings and end-to-end tests must all be present.


## 19. Exact-head status and active-path evidence refresh — 2027-01-01

**Repository baseline rechecked:** `main` remains at `8daf345e48ca09194e50719efedc57856a30e4d0` at this refresh. The source statements in Sections 15.1–15.4 were rechecked against this main revision.

**PR #428 reducer branch:** current observed head is `7aaaf7db3313e33b166d0ab60c184fa7ab459578` (branch `feat/rinovyx-dual-wallet-ledger-core-20270101`). The latest workflow run returned for this exact head is `53158458763`. At this refresh, its jobs are:

- Keycloak OIDC and PostgreSQL BFF Interoperability: completed (success)
- Dependency Security Audit: completed (success)
- PostgreSQL RLS Integration: completed (success)
- verify (ubuntu-latest, 24): completed (success)
- verify (macos-latest, 24): queued
- PostgreSQL Historical Migration Upgrade: completed (success)
- verify (windows-latest, 22): completed (success)
- verify (windows-latest, 24): completed (success)
- verify (ubuntu-latest, 22): completed (success)

This is not a green CI result while any required job is queued or in progress. The reducer remains a pure in-memory projection, not a persistent ledger or production wallet.

**PR #429 documentation branch:** current observed head is `390b156edb9b14340200462e7a36c421dc83b8b8` (branch `docs/rinovyx-financial-deprecated-register-20270101`); it remains draft/open and is documentation-only. No runtime code, schema or historical data is changed by this PR.

### 19.1 Confirmed order-route boundary

The current main confirmation handler still:
- locks the tenant/order draft row;
- applies the storefront-only legacy deposit verification check when a deposit snapshot exists;
- requires seller receiving details and the explicit `confirmSubtotalOnly: true` acknowledgement for storefront orders;
- writes item allocations and a header snapshot labelled `legacy-subtotal-only-v1`, with discount, tax, shipping and other-charge amounts set to zero;
- transitions the order to confirmed only after those operations in the transaction.

The public dashboard sends that exact acknowledgement after showing the seller a subtotal-only warning. This is a real active user flow, not just an unused compatibility function. Therefore the legacy snapshot is a deliberate restricted path and must not be silently reinterpreted as a complete discount-aware snapshot.

### 19.2 OFG-02 is a calculation foundation, not yet an active order-confirmation integration

The trusted adapter accepts persisted order/item evidence and separately loaded trusted discount and payable-component evidence. The orchestration service requires an authenticated principal and genuine tenant transaction, locks the draft order, loads evidence and policy versions on the same transaction, then calculates. Its contract explicitly does not persist a snapshot, confirm an order, mutate state or create a ledger entry.

No active call from the current order confirmation route to this orchestrator was established in the inspected source. The missing work is therefore not just a function call: production repository implementations for the evidence ports, policy-version provider, persistence mapping and transactional integration must be identified and tested. Client-supplied discount/tax/shipping values must never become trusted evidence.

### 19.3 Commission cutover is a separate integration

The current commission eligibility helper still requires `fulfilled`, `fulfilledAt`, a financial snapshot and a calculation version. The current commission terms source retains historical policy versions with pre-discount/category-specific bases. Those legacy policy records are historical evidence and must not be rewritten. A new approved seller-paid 7% policy version and acceptance/cutover path are required; the 7% rate must apply to final discounted merchandise net, excluding tax and shipping, and assessment must be idempotent at seller acceptance.

The adjacent comment on the disabled seller payment-receipt endpoint is stale: the endpoint returns HTTP 410, but its comment still describes the former buyer-paid 7% service fee. Correct that comment in a dedicated source-only cleanup after checking all adjacent tests and docs; do not change the disabled endpoint's behavior as part of wording cleanup.

### 19.4 Release and implementation boundary

Do not bypass the deposit guard, seller receiving-details check or subtotal acknowledgement as an isolated patch. The safe cutover must replace the entire old storefront order contract with an approved checkout/order evidence contract, preserve historical deposit evidence, and add exact-head E2E and migration coverage. Until then, keep wallet redemption, seller receivable posting and new commission assessment behind a release hold.


## 20. Commission policy seed versus active runtime — correction

A further targeted inspection of the commission policy code and migration 112 refines the cutover finding in Section 19.3:

- Migration `112_rinovyx_flat_7_percent_commission_policy.cjs` does seed an immutable policy row named `rinovyx-flat-7-percent-v1` and category rates of 700 basis points. This is a persisted policy seed; it is not proof that the current API presents or accepts that policy.
- `src/api/rinovyx-commission-router.ts` imports `RINOVYX_COMMISSION_POLICY_V6_VERSION` and its digest/text for the policy handlers. Before those handlers, router middleware explicitly returns HTTP 410 (`commission_policy_superseded`) for both `GET /commission/policy` and `POST /commission/policy/accept`. Therefore the policy read/acceptance handlers below the middleware are not reachable through those routes.
- The same route file still contains an old top-level comment describing the former buyer-paid 7% deposit and offset against seller commission. That comment is stale and conflicts with the approved current seller-paid 7% model.
- The current V6 terms constant is not the approved current commercial contract; the old V4 constant for `rinovyx-flat-7-percent-v1` also contains the superseded pre-discount base and buyer-deposit model. Do not activate either simply because the policy seed exists.

**Corrected conclusion:** the database contains a flat-7% policy seed, but the current policy API is deliberately fail-closed and the source terms/acceptance route are not aligned with the approved seller-paid 7% of final discounted merchandise net at seller acceptance. A new immutable policy/terms digest and a reviewed active acceptance path are still required. Historical versions and acceptances must remain intact. The commission assessment trigger and calculation integration remain separate unfinished work.

### 20.1 Exact-head reducer CI refresh

PR #428 head at this check: `7aaaf7db3313e33b166d0ab60c184fa7ab459578`. Workflow run `53158458763` status: `queued`, conclusion: `pending`.

- Keycloak OIDC and PostgreSQL BFF Interoperability: completed (success)
- Dependency Security Audit: completed (success)
- PostgreSQL RLS Integration: completed (success)
- verify (ubuntu-latest, 24): completed (success)
- verify (macos-latest, 24): queued
- PostgreSQL Historical Migration Upgrade: completed (success)
- verify (windows-latest, 22): completed (success)
- verify (windows-latest, 24): completed (success)
- verify (ubuntu-latest, 22): completed (success)

PR #429 documentation branch head at this check: `0b2dd7646bcc31c5a1cd6fd0048ca3d7d97ab5b0`. Its dependency-map file was updated by the present documentation commit; this is documentation-only and does not alter runtime behavior.


## 21. Exact-head validation and OFG-02 implementation reality — 2027-01-01 refresh

**Repository baseline:** `main` remains at `8daf345e48ca09194e50719efedc57856a30e4d0`. The following status observations supersede older pending/queued CI notes in Sections 19–20.

### 21.1 Current pull-request validation

- **PR #428**, head `7aaaf7db3313e33b166d0ab60c184fa7ab459578`, exact-head CI run `53158458763`: completed successfully; all nine jobs passed, including macOS Node 24, PostgreSQL RLS, historical migration upgrade, dependency audit, Keycloak/PostgreSQL BFF interoperability, Ubuntu and Windows Node verification. The reducer remains an in-memory projection, not persistent wallet infrastructure.
- **PR #429**, head `27b9eb4bbc9fb6be5d1a94fbe1699b99e04cdebb`, exact-head CI run `53158734288`: completed successfully; all nine jobs passed. The PR remains documentation-only and changes five architecture documents.
- **PR #431**, head `ae8e7a617c784a2e0071adeb6cfa8e3bfb3b6145`, exact-head CI run `53158769811`: completed successfully; all nine jobs passed. A separate Cloudflare preview comment reported a failed, not-deployed preview for this commit; this is distinct from the GitHub CI workflow and does not change the comment-only scope.
- All three PRs remain open, Draft and unmerged. `main` has not advanced as a result of these PRs.

### 21.2 OFG-02 ports exist; production adapters and persistence do not

A fresh source-level search and read of current `main` confirms these existing foundations:
- `src/domain/rinovyx-order-financial-evidence-ports.ts`: interfaces for transaction-scoped evidence reads and policy-version selection.
- `src/domain/rinovyx-order-financial-evidence-orchestrator.ts`: authenticated tenant-transaction orchestration that locks a draft order, loads evidence through injected ports and calculates only.
- `src/domain/rinovyx-order-financial-input-adapter.ts` and `src/domain/rinovyx-order-financial-evidence-mapper.ts`: trusted-input validation and fail-closed mapping into the deterministic calculation kernel.

The orchestrator explicitly does **not** persist a snapshot, confirm an order, mutate status or create a ledger entry. Repository-wide code search found the repository/policy interfaces only at their declarations, the orchestrator and tests; no production implementation of `OrderFinancialEvidenceRepository` or `OrderFinancialPolicyVersionProvider` was found. Searches also found no production consumer of `calculateDraftOrderFromEvidence` outside its definition and tests, and no `persistOrderFinancialSnapshot` implementation. Therefore this is a real calculation foundation, but not an integrated order-financial service.

Required implementation work remains: production transaction-scoped repository adapters, trusted discount and payable-component evidence sources, policy-version provider, persistence mapper/writer, immutable snapshot transaction, and route-level integration/E2E tests. No client-supplied financial values may be promoted to trusted evidence.

### 21.3 Legacy deposit checkout is still an active compatibility path

The current public storefront order route `POST /api/public/storefront/orders` still validates `storefront-deposit-v1` terms and invokes `rinovyx_submit_encrypted_deposit_order_intent`. Its response says `payment_not_enabled` while also returning `depositPaymentRequiredThroughRinovyx: true`; the route can still create the legacy order-intent/deposit-snapshot workflow. The payment declaration endpoint remains present. This is not equivalent to a fully disabled or retired checkout.

The current seller order-confirmation route still checks deposit ledger evidence for storefront orders when a deposit snapshot exists, requires seller receiving details and `confirmSubtotalOnly: true`, and writes `legacy-subtotal-only-v1` header/item evidence with zero discount, tax, shipping and other charges. These are active restricted compatibility behaviors, not dead code.

**Cutover boundary:** do not bypass these checks or relabel legacy snapshots. Replace the full storefront order-intent, deposit, seller-confirmation and financial-evidence contract in one reviewed, tested migration path; preserve all historic deposit declarations, events, snapshots and acceptances. Until then, keep the approved seller-paid 7% commission-at-acceptance and dual-wallet redemption inactive.

### 21.4 Migration and merge boundary

No wallet migration prefix is reserved. The known branch-local migration collisions, applied-database history and migration checker still require reconciliation. Passing CI on these three draft PRs does not authorize merge, migration creation, checkout cutover, payout, netting or financial activation.


## 22. Commission policy source-of-truth conflict — exact source audit (2027-01-01)

### 22.1 V6 is still the runtime source constant, despite fail-closed routes

- `src/core/rinovyx-commission-terms.ts` defines `RINOVYX_COMMISSION_POLICY_V6_TERMS` with version `rinovyx-flat-7-percent-eight-categories-v1`.
- The V6 terms still describe the buyer paying a 7% deposit to RINOVYX, a 2-hour buyer confirmation/objection window after seller delivery declaration, and commission recognition after successful delivery/receipt confirmation. Its stated basis is the recorded product price with no separate discount fields enabled.
- `src/api/rinovyx-commission-router.ts` still imports V6 constants and contains handlers for policy read/acceptance. However, its earlier middleware returns HTTP 410 for both `GET /commission/policy` and `POST /commission/policy/accept`; the handlers are unreachable through those routes at present.
- The same middleware returns HTTP 410 for seller commission assessment/remittance endpoints. This is fail-closed behavior, not a live policy acceptance path. The import and handler code are residual legacy implementation and must not be treated as the approved current policy.

### 22.2 Migration 112 and 114 are immutable historical seeds, not a current policy activation

- Migration 112 seeds `rinovyx-flat-7-percent-v1` and 700-bps category rates across its legacy category set.
- Migration 114 seeds `rinovyx-flat-7-percent-eight-categories-v1`, changes category compatibility rules, normalizes product category values, and publishes the eight-category catalogue allow-list. Its policy title and source comment explicitly describe buyer-deposit / seller-commission terms.
- These migrations do not implement the approved seller-paid 7% commission at seller acceptance on discounted merchandise net. Do not rewrite their immutable history or assume that the presence of a database policy row means a current acceptance route is active.
- A direct lookup for the guessed filename `migrations/113_rinovyx_commission_policy_acceptance.cjs` returned 404. This does **not** establish that no migration with prefix 113 exists under another filename; prefix inventory must use the complete repository tree and migration checker.

### 22.3 Explicit incompatibilities with the current approved product contract

The residual V6 text conflicts with the currently approved decisions on at least four points:
1. **Commission trigger:** V6 waits for successful delivery/receipt; current policy assesses once when the seller accepts the order.
2. **Commission basis:** V6 uses the recorded pre-discount product price and says discounts are not separately enabled; current basis is final merchandise amount after seller discount, excluding separately charged tax and shipping.
3. **Buyer charge:** V6 uses a buyer-paid 7% deposit; current commission is seller-paid. The buyer's RINOVYX-funded wallet credit is a separate tender/liability mechanism, not a commission deposit or seller discount.
4. **Delivery timing:** V6 contains a two-hour buyer response window. That timing must not be reintroduced as an active RINOVYX delivery/return/dispute deadline.

### 22.4 Required source-of-truth cutover

Before implementing the new commission acceptance path:
- author a new immutable policy version and digest from the approved seller terms; do not edit V6/V4/V3 text or old acceptance records;
- define the seller acceptance event as the single idempotent assessment trigger;
- bind the calculation to trusted persisted item-level post-discount merchandise values and exclude tax/shipping from the commission base;
- preserve V6 deposit, delivery, acceptance and financial history as legacy records;
- keep the 410 guards until the replacement policy presentation/acceptance and assessment path has security, tenant, audit, migration-upgrade and integration tests.

No policy API, commission assessment, deposit checkout, wallet posting, refund, payout or netting has been activated by this audit.


### 22.5 Additional immutable legacy policy and delivery-workflow migrations

A complete migration-tree check confirms the actual prefix-113 file is `migrations/113_rinovyx_buyer_paid_service_fee_policy.cjs` (the earlier filename guess was simply incorrect). It seeds `rinovyx-service-fee-7-percent-v1`, whose V5 terms describe a **buyer-paid** 7% service fee. It is distinct from V6's buyer-paid deposit framing, but it is also incompatible with the current seller-paid commission decision. Preserve it as historical policy data.

Migration `124_rinovyx_two_hour_no_objection_commission_settlement.cjs` implements the two-hour no-objection workflow in database logic. Its validation permits platform-share recognition after explicit buyer receipt confirmation **or** an elapsed `auto_confirmed` workflow deadline, while still checking delivery, refund/case/hold conditions. This is not merely dormant explanatory text: it is executable historical database behavior in the migration chain. It must not be carried into the new V1 order/commission contract or recreated in a new migration. Preserve existing event/workflow history and replace behavior only through a reviewed forward migration after inventorying deployed database state.

The current migration chain therefore contains several distinct historical models that must not be conflated:
- V3: seller-paid variable/category commission, pre-discount basis;
- V4/V6: buyer-paid deposit credited against platform commission after successful delivery, with V6 adding the two-hour no-objection rule;
- V5 / migration 113: buyer-paid service fee;
- current approved target: seller-paid flat 7% on discounted merchandise net, assessed once at seller acceptance, with separate RINOVYX-funded buyer-credit accounting.

The presence of migration 113 or 124 in source history is not evidence that their routes are currently available or that their old terms are approved. Confirm deployed migration history before any forward migration or cutover.


## 23. Discount and payable-component evidence: schema exists, authoritative source is still missing

### 23.1 What the database contract already supports

- Migration 047 creates immutable order financial headers with merchandise subtotal, discount, tax, shipping, other charges and payable total. It enforces arithmetic reconciliation and immutable rows.
- The same migration's legacy validator requires the financial header currency and totals to match the legacy draft order columns. For `legacy-subtotal-only-v1`, discount, tax, shipping and other charges must all remain zero and payable must equal merchandise subtotal.
- Migration 048 adds immutable per-item allocations with gross, discount and net merchandise amounts, and requires `gross - discount = net`. It also records completeness, discount allocation algorithm and discount stacking policy version.
- OFG-02 design contracts require explicit trusted discount instructions and explicit tax/shipping/other evidence. Absence is not treated as zero; unavailable or conflicted inputs fail closed. The orchestration contract loads item, discount, component and policy-version evidence inside the same tenant transaction.

### 23.2 What current production order confirmation actually writes

The current `src/api/rinovyx-order-router.ts` confirmation path does not call the OFG-02 orchestrator. It writes per-item allocations as gross = line total, discount = 0, net = line total, and writes a header with discount/tax/shipping/other = 0 under `legacy-subtotal-only-v1`. It requires the seller to acknowledge `confirmSubtotalOnly: true`.

The order confirmation path therefore freezes the legacy subtotal-only view; it does not calculate or persist an approved seller discount. The existing schema's ability to store discounts is not evidence that a trusted discount source is connected.

### 23.3 Required evidence sources and compatibility gates

Before the approved 7% post-discount commission basis can be activated:
- identify the authoritative seller discount mechanisms (per-item price reduction, order-level discount, campaign/promotion, coupon, manual override) and their actor/permission boundaries;
- define stacking, eligibility, rounding and allocation policy versions, including deterministic allocation of order-level discounts across items;
- persist immutable source references, effective policy versions, actor/campaign provenance and exact item allocations;
- load tax/shipping/other components explicitly, with known-zero distinct from missing/unknown;
- reconcile the OFG-02 payable result with order confirmation, payment-receipt, commission, refund and reporting consumers. The current payment-receipt path reads legacy `orders.total_minor_units`; the OFG-02 contract expressly says downstream consumers must not silently switch to the new snapshot values.

No trusted production discount adapter or active OFG-02 persistence writer was found in this audit. Do not treat client-supplied discount/tax/shipping values as evidence and do not activate discounted-net commission until these gates pass.


### 23.4 Migration 132 already retires the two-hour delivery automation on current main

A follow-up inspection of the actual main-tree filename `migrations/132_rinovyx_retire_delivery_deadline_workflow.cjs` materially narrows the previous finding:

- Migration 124 introduced the two-hour no-objection workflow and delivery-triggered commission settlement.
- Migration 132 is present on current `main` and explicitly retires that automation: it revokes application/worker entry points, removes the delivery-settlement trigger, drops the transition trigger function, replaces the old auto-confirm routine with a fail-closed no-op returning zero, and replaces the old settlement routine with a fail-closed no-op returning false.
- Migration 132 preserves historical workflow rows and immutable events. It explicitly states delivery method/timing are agreed directly by buyer and seller and are outside RINOVYX deadline control.
- Therefore, do **not** describe the two-hour automation as currently active on a database that has applied migration 132. The V6 terms source still contains the old two-hour text, but the current migration chain has a later retirement migration. Confirm the deployed database's applied migration level before asserting runtime state in any environment.
- This is a good example of why a deprecation register must distinguish historical migration code, current schema/function state, and deployed environment state. Migration 132 retires the deadline workflow; it does not by itself replace the old buyer-paid deposit/commission financial model with the approved seller-paid-at-acceptance model.


## 24. Discount-source and order-price provenance audit — current main (2027-01-01)

### 24.1 Current order creation is product-list-price × quantity, without a discount operation

Inspection of `src/core/rinovyx-order-draft-capability.ts`, `src/api/rinovyx-order-router.ts` and migration 026 confirms:
- The draft capability loads active tenant products' `price_minor_units` and computes each line as `unit price × quantity` using integer arithmetic.
- It persists `orders.subtotal_minor_units = orders.total_minor_units = sum(order_items.line_total_minor_units)`.
- No request discount field, coupon redemption, seller markdown, order-level promotion, percentage discount, discount eligibility decision, or discount allocation is read or persisted in this order-creation path.
- The API order creation route sets `campaign_id` to null. The separate draft capability can copy a customer's existing `campaign_id` into an order, but that is acquisition attribution metadata, not evidence of a price reduction.
- Migration 026 enforces `total_minor_units = subtotal_minor_units`, and the deferred order-total trigger verifies the exact sum of item lines. This is a hard legacy constraint, not merely a UI convention.

**Finding:** The current order pipeline has no verified active seller-discount mechanism. The approved 7% post-discount commission base is therefore a future capability, not a calculation that can be safely activated against today's order data. Do not infer a discount from campaign attribution or marketing campaign records.

### 24.2 OFG-01/OFG-02 schema can represent discounts, but this is not an operational source

- Migration 047 has an immutable snapshot header with a discount amount column, but its validator compares snapshot merchandise subtotal and payable to the legacy order columns for all versions; its `legacy-subtotal-only-v1` branch explicitly requires discount/tax/shipping/other amounts to be zero.
- Migration 048 adds item gross/discount/net allocations, discount evaluation records, per-discount item allocations, stacking/policy metadata and immutable calculation audit structures. Its OFG-02 validation requires complete, reconciled evidence.
- These structures establish storage and integrity design. They do not provide an authoritative seller discount policy, a coupon service, a promotion decision, an actor permission model or a production evidence repository.
- The OFG-02 source audit and evidence-port contract explicitly state that no approved authoritative discount repository/policy source is wired, and that percentage discounts, coupon stacking, caps, exclusions, campaign precedence and rounding remain unresolved pending Founder approval.

### 24.3 Marketing campaigns and subscription discounts are not order merchandise discounts

- The order's `campaign_id` / customer campaign provenance belongs to acquisition attribution; it must not be repurposed as a monetary discount.
- Marketing campaign entities and campaign IDs do not by themselves establish an approved price reduction or the order items to which it applies.
- The existing pricing/quota policy document is explicitly historical/future-release and says subscription billing-period discounts are not approved. It does not define merchandise discounts for marketplace orders.

### 24.4 Required decision and implementation boundary

Before any seller-discount capability is implemented, the commercial policy must define:
1. Which actor can create/approve a discount (seller, platform, or both) and which authenticated permission is required.
2. Supported forms: fixed amount per item, fixed order-level amount, percentage, coupon, campaign/promotion, or manual override. Do not enable a form by inference.
3. Eligibility, product/category exclusions, caps, validity window, stacking/precedence and rounding.
4. Allocation algorithm for order-level discounts across eligible items, including deterministic remainder tie-breaking.
5. Whether platform-funded buyer credits are explicitly excluded from seller discounts and from the 7% commission base (they are a separate tender/liability, not a price reduction).
6. Immutable evidence: source ID, actor, policy version, evaluation outcome including explicit `evaluated_none`, eligible items, applied amounts, allocation algorithm, timestamps and input/output digests.
7. How discounted customer payable will coexist with migration 026's subtotal=total invariant, payment-receipt validation, refund/return, reporting and commission consumers.

Until these are approved and implemented:
- keep current product-list-price order creation and legacy subtotal-only confirmation behavior intact;
- do not accept client-supplied discount, tax or shipping values;
- do not create synthetic zero-discount evidence from a missing source;
- do not calculate or post the approved 7% commission from an assumed discounted amount;
- do not modify migrations 026/047/048 in place or backfill historic orders.



### 24.5 Seller catalogue price controls are a single current price, not a discount engine

The seller-store capability exposes one `priceMinorUnits` product field. Product creation inserts that single amount into `products.price_minor_units`; product update allows the same field and writes it directly to the current product row. No second list/sale price, discount instruction, campaign eligibility, coupon, stacking order, price-history evidence or discount-evaluation API is present in the audited seller product capability. Order creation reads the current product price and freezes it into `order_items.unit_price_minor_units` and `line_total_minor_units`.

**Implication:** a seller editing the current product price is not, by itself, a separately evidenced discount. The platform cannot reliably distinguish a normal price change from a promotional discount or reconstruct a before/after discount basis from the current product row. The approved 7% commission on final discounted merchandise therefore needs an explicit, versioned discount domain and immutable order-time evidence; do not infer a discount from price edits or client-supplied values.

## 25. Delivery-settlement worker source after migration 132 — residual code classification

A repository-wide code search for `createRinovyxFinancialSettlementWorkerModule` and `rinovyx-financial-settlement-worker` found only the module's own source file and its unit test; no production composition-root import or registration was found on current `main`.

The module source `src/core/rinovyx-financial-settlement-worker.ts` still polls `rinovyx_process_pending_commission_settlements(integer)` and, during initialization, requires the current database identity to have EXECUTE permission and membership in `rinovyx_financial_worker`. Migration 132 revokes EXECUTE from PUBLIC, `infinyx_app` and `rinovyx_financial_worker`, and turns the SQL routine into a no-op. Consequently:
- the historical worker implementation remains in source, but no active app registration was found;
- if a stale external composition root tries to initialize it against a database with migration 132 applied, its authorization readiness check should fail rather than run the retired settlement job;
- no deployment manifest/process inventory was available in this source audit, so absence from the repository composition root is not proof that no external process exists.

**Disposition:** classify the worker source as REVIEW-REQUIRED / RETIRED-BEHAVIOR RESIDUAL, not as an active commission worker. Keep it and its tests until deployment manifests, environment process definitions and operational logs are checked. Then remove or explicitly mark the module deprecated in a separately reviewed code change, preserving historical migration and settlement evidence. Do not reconnect it to the new seller-acceptance commission flow.


## 26. Buyer identity, guest order-intent and legacy deposit route — verified source trace (2027-01-01)

### 26.1 Canonical identity exists, but public guest buyers are tenant-local customers

- Migration 004 creates global `users(id)` and immutable `user_external_identities(user_id, issuer, subject)`, unique by OIDC issuer + subject.
- The OIDC BFF callback resolves an already-existing active external identity and active account. It does not create a buyer user or link a storefront phone number to an account.
- `src/web/bff-server.ts` defines generic identity-link/unlink handler slots, but production `src/web/security-bff.ts` dispatches only login, callback, session and logout routes. Repository search found no production `createBffHttpServer` composition; the generic handler slots and migration 010 audit tables do not establish a live identity-link workflow.
- Migration 010 creates identity-link security audit/outbox structures, but these structures alone do not establish a production identity-link workflow.
- Migration 052's public storefront order creation creates a new tenant-scoped `customers` row and an order associated with `customer_id`. It has no global `users.id` / buyer `user_id` foreign key.
- Migration 066 encrypts/moves website buyer contact data into tenant-scoped private contact storage and masks the public customer record. This is privacy protection, not account verification or identity linking.
- Public order-intent API validates the supplied phone's string shape and encrypts contact details; it does not perform buyer OTP verification, prove phone ownership, or attach a canonical global user ID.
- Migration 108's `verified_phone_sha256`, `otp_event_id` and `identity_verification_ref` are fields on **seller acceptance of store deposit terms** (tenant + seller user), not buyer phone verification. They must not be reused as proof of a buyer's identity.

**Finding:** Guest storefront orders currently have a tenant-local customer identity and encrypted contact data, not a verified global buyer identity. The current OIDC login path requires an existing identity record; no production buyer-phone-to-global-account linking workflow was found. Do not auto-merge customer records or enforce global buyer debt against an unverified phone.

### 26.2 The old buyer-paid deposit flow is still reachable, although payment is not enabled

- The public storefront page still renders legacy buyer-facing copy that says the buyer pays a 7% RINOVYX deposit/fee and pays the remaining 93% directly to the seller.
- The public storefront order-intent UI/API accepts `storefront-deposit-v1` terms, requires a phone and address, encrypts the contact payload, then calls `public.rinovyx_submit_encrypted_deposit_order_intent`. The separate `/deposit-payment-declaration` API route exists, but repository search found no storefront-browser caller for that endpoint; it is callable as an API when an order credential is available.
- That function creates a draft storefront order and immutable deposit snapshots. The API returns `status: payment_not_enabled`, `depositPaymentRequiredThroughRinovyx: true`, the 7% deposit amount and the seller remainder. Therefore it records an order intent; it does not itself receive or verify payment.
- The separate deposit-payment-declaration API accepts a transfer reference and records a buyer `payment_reported` event; the API initially returns `bankVerificationStatus: pending`. Repository search found no storefront-browser caller for this endpoint. Migration 131 and the mounted platform-finance router also implement a manual admin review path: staff with `platform.finance.payment.verify` and fresh finance MFA can verify a submitted declaration, which appends `deposit_verified` with actor type `admin` but intentionally no fabricated bank transaction ID or bank settlement timestamp. Rejection is separately permissioned and audited. This is manual human verification, not automated bank integration or bank-provider evidence.
- Seller order confirmation checks a deposit snapshot and requires the latest relevant deposit ledger event to be `deposit_verified`; it also requires seller receiving details and an explicit `confirmSubtotalOnly: true` acknowledgement.
- The order confirmation path then writes a `legacy-subtotal-only-v1` snapshot with discount, tax, shipping and other charges set to zero. It does not assess the approved seller-paid commission at acceptance.

**Finding:** The buyer-paid 7% deposit model is not merely historical text. A legacy public order-intent/deposit declaration workflow and platform-admin manual verification path remain wired and reachable. The storefront order-intent response labels payment `payment_not_enabled`, and there is no automated bank integration; nevertheless, a submitted declaration can be manually marked verified by authorized finance staff under fresh MFA. The new seller-paid commission model is not wired. This is a migration blocker: do not activate public checkout or commission assessment until a coordinated, versioned cutover replaces the legacy UI, order-intent contract, database function/ledger gates, seller confirmation guard and related acceptance records. Preserve existing orders, deposit declarations, ledger events and policy acceptances.

### 26.3 Required global-buyer identity contract before wallet/debt activation

1. Define a verified buyer phone credential with normalized E.164 value, verification event/provider reference, verified-at timestamp, revocation/change lifecycle and uniqueness policy.
2. Require guest buyer phone verification before linking the guest order to a global `users.id`; do not trust the raw phone supplied in the order form.
3. Link only through a fresh authenticated account session plus proof of control of the phone; collisions and ambiguous historical customer matches require explicit resolution, not automatic merge.
4. Keep tenant-local customer/contact records separate from the global buyer account. Store an explicit, auditable association where legally and operationally approved.
5. Bind buyer wallet events and debt cases to the canonical global user ID and immutable order identity; preserve seller tenant scope independently.
6. Add tests for phone recycling/change, shared household numbers, duplicate guest records across tenants, account takeover, identity collisions, revocation and cross-tenant isolation.

Until this contract exists, buyer credit, global wallet balance and buyer debt enforcement remain blocked for guest orders.


## 27. Commission assessment and receipt call-graph audit — current main (2027-01-01)

### 27.1 Current commission assessment path is legacy and fail-closed

- `src/core/rinovyx-commission-eligibility.ts` only marks an order eligible when status is `fulfilled`, `fulfilled_at` exists, and financial snapshot/calculation provenance exists. This is not the approved seller-acceptance trigger.
- The commission router's middleware returns HTTP 410 for `POST /commission/orders/:orderId/assess` and the related legacy policy/remittance paths. The handler implementation remains below the guard but is unreachable through the guarded API path.
- The active order confirmation transaction creates a `legacy-subtotal-only-v1` snapshot and transitions the order; it does not assess commission or post a commission journal entry.
- The seller `/store/orders/:orderId/payment-receipt` route returns HTTP 410. `src/core/rinovyx-order-payment-receipt-capability.ts` remains as a factory plus unit test, but repository-wide code search found no production import/registration; the order router does not accept or wire that capability port.
- Migration 049's commission-assessment trigger requires immutable financial snapshot provenance and, for the legacy snapshot path, a matching full-payment receipt. For OFG-02 it also requires a receipt for the same snapshot and complete item-level net allocations. This database contract is still tied to the legacy receipt/fulfilled model and does not implement seller acceptance.

### 27.2 Existing ledger is seller-tenant commission accounting, not the new wallet

- Migration 030 creates tenant-scoped commission assessments (unique per tenant/order), daily settlement statements/items, manual settlement payment submissions, suspensions and an append-only commission financial ledger.
- Migration 033 creates tenant-scoped commission adjustments linked to a dispute and assessment, with approval/posting states and statement allocations. These are commission dispute adjustments, not buyer credit or seller redemption receivables.
- Migration 121's journal batches are tenant/order scoped and retain the historical deposit/commission/refund operation vocabulary. It explicitly does not enable live payment or bank-transfer execution.
- No current-main path was found that creates the approved global buyer-credit liability, seller redemption receivable, or the distinct seller commission debt as one integrated financial posting.

### 27.3 Required replacement contract

The replacement must assess the seller-paid flat 7% exactly once in the seller's authenticated order-acceptance transaction, using the approved discounted merchandise net and excluding tax/shipping. It must be idempotent under concurrency and bind the immutable order snapshot, seller tenant, actor, acceptance event and policy version. It must not require a seller-submitted payment receipt, fulfilment, delivery confirmation or buyer receipt. The new dual-wallet ledger and existing tenant commission ledger must remain separate, with no automatic netting.

Until the new assessment service, policy versioning, posting contract, tenant/global identity boundary, persistence and adversarial tests are implemented, do not activate commission collection or wallet posting.


## 28. Manual deposit-review path and payment-state precision correction

Migration 128's buyer declaration function explicitly says a declaration is not bank proof. It derives the expected amount and tenant from the immutable deposit snapshot, records `payment_reported`, and does not itself authorize `deposit_verified`.

Migration 131 adds the separate manual review capability. The production authenticated router mounts `createPlatformFinanceRouter(pool, mfaPolicy)` under `/platform`; `src/server.ts` supplies the configured finance MFA policy. The platform finance API exposes:
- read queue/detail under `platform.finance.payment.read`;
- verify under `platform.finance.payment.verify` plus fresh finance MFA;
- reject under `platform.finance.payment.reject` plus fresh finance MFA.

The verification database function checks active staff/account/role permission, locks the order, checks the exact declared amount against the immutable deposit snapshot, requires a buyer `payment_reported` event and no rejection, then appends `deposit_verified` with actor type `admin`. The migration deliberately permits the admin event to have no bank transaction ID or bank-settled timestamp. All decisions are recorded in security audit events. Thus this is a manual human review/attestation path, not automated bank reconciliation or evidence from a bank provider.

**Correct payment-state wording:** the public order-intent response currently says `payment_not_enabled`, and the storefront copy tells buyers not to transfer funds. Do not interpret that response as proof that the backend has no manual verification route. Conversely, do not interpret a manually verified declaration as an automated bank confirmation.

**Cutover consequence:** when replacing the buyer-paid deposit model, explicitly retire or migrate the public declaration endpoint, platform-finance queue/verify/reject routes, permission keys, migration 131 functions, seller-confirmation `deposit_verified` guard and all historical declaration/ledger data. Preserve historical evidence and staff audit events. Do not reuse this deposit verifier as a mechanism to settle seller redemption receivables or buyer wallet liabilities.


## 29. Persistent dual-wallet presence check — current main (2027-01-01)

A targeted current-main source and migration search for buyer-wallet, buyer-credit-ledger/balance/grant and seller-redemption-receivable/settlement structures found no matching persistent schema or production posting path. The current main contains the historical tenant-scoped commission ledger (migrations 030/033) and deposit-era double-entry journal (migration 121), neither of which is the approved dual-wallet model.

PR #428 contains a pure in-memory event reducer/projection only. It is not merged, has no database persistence, no migration, no balanced double-entry posting, no transaction-bound order acceptance integration, no verified buyer identity binding, no RLS/API/UI and no seller redemption settlement. Its successful CI proves the reducer's checked tests/build matrix, not durable accounting readiness.

No migration prefix is reserved for the new wallet. The current migration chain has existing later prefixes and unmerged branches reuse/conflict over 202–205; the next wallet migration prefix must be selected only after a fresh full migration inventory and deployed-schema version check. Never renumber or rewrite applied migrations.

**Disposition:** there is no persistent dual-wallet implementation on current main. Do not describe the reducer as a wallet, enable credits/debt enforcement, or start a migration until identity, order financial evidence, accounting postings, settlement mechanics and migration lineage are resolved.


## 30. Neon staging migration state and Render preview alignment — read-only environment audit (2027-01-01)

### 30.1 Neon branch inventory

Read-only Neon metadata and SQL inspection identified:
- Project `rinovyx-test` (`still-star-62000138`) contains the application schema on branch `rinovyx-v1-staging-20261225` (`br-winter-queen-bglz74wu`), database `rinovyx_test`.
- Its `public.pgmigrations` table reports latest applied migration name `199_rinovyx_bind_seller_referral_to_authenticated_context` (migration table row id 230; row id is not the migration prefix).
- Current repository `main` contains migration 201 `201_session_revocation_executor_least_privilege.cjs`; the staging DB has not applied 201. No migration 200 file exists in the inspected main tree.
- Migration 201's required functions/tables exist on the staging branch and its dedicated executor role does not yet exist. This is only a preflight observation; do not apply the migration without validating the intended migration login owns both functions or is superuser, then running the exact migration test path.
- The default `main` branch of `rinovyx-test` returned no application tables in `rinovyx_test`. The `rinovyx-keycloak-preview` project's default `keycloak` database likewise returned no application tables. Do not confuse either default branch with the populated application staging branch.

### 30.2 Render preview deployment inventory

Read-only Render inspection identified:
- `rinovyx-backend-preview` is a free-plan web service configured to deploy branch `preview/rinovyx-full-platform-20261219-resume`; its latest live deploy is commit `39c9c6e41f2d255e685d02107a5a72e35342c42b` (2026-12-19). That exact deployed commit contains only 106 migration files and stops at migration 110; the current head of the preview branch contains 107 and stops at 111.
- That preview branch is 42 commits ahead of the deployed commit. It is a preview branch and diverges substantially from current `main`; it must not be treated as the current canonical application deployment.
- `rinovyx-keycloak-preview` uses the same preview branch, but its two recorded deploys both ended `update_failed`; no live Keycloak preview deploy was observed. The live Render inventory therefore contradicts PR #388's older body claim that all five deployed resources are static sites; at least these two web-service resources are currently listed.
- Backend service environment-variable name inventory exposed only `AUDIT_DB_PATH`, `HOST`, `NODE_ENV`, `RINOVYX_AUTHENTICATED_API_ENABLED`, and `RINOVYX_DEPLOYMENT_ENV`; linked environment-group variables are not included by the names-only endpoint. Therefore the actual database URL/Neon branch used by the Render backend remains unverified.
- Render lists only one Postgres instance, `infinyx-meta-token-rotation-dev`, on the free plan; it is not identified as the RINOVYX application database.

**Finding:** The populated Neon application staging branch is at migration 199, while Render's live backend preview code is at migration 110 and the integration candidate DB lineage is at 199. If the preview backend were connected to that staging DB, the code/schema would be severely out of alignment; however, the service's linked environment-group/database target cannot be established from exposed environment names. Do not run migrations, deploy, or switch service branches as part of this docs audit. First reconcile the intended canonical deployment branch, actual linked environment group/database target, and migration runner identity. Preserve the current preview resources until their purpose and dependencies are confirmed.


## 31. Storefront payment/contact-release deadlock and dormant direct-settlement path

### 47.1 What the current public storefront actually tells the buyer

The rendered storefront UI still describes the old buyer-paid split: buyer pays 7% to RINOVYX and the remaining 93% directly to the seller. It also explicitly says payment is disabled and instructs the buyer not to transfer money. The order-intent API returns `status: payment_not_enabled`, `depositPaymentRequiredThroughRinovyx: true`, and the legacy 7% deposit/seller-remainder values.

The storefront UI has a quote request and an order-intent request. It does not call the separate `/api/public/storefront/orders/deposit-payment-declaration` endpoint; repository search found that route only in the router and tests. The endpoint requires an order token, idempotency key and transfer reference, and its backend needs `RINOVYX_DEPOSIT_DESTINATION_ACCOUNT_REF`. Migration 131's manual admin verify/reject queue is mounted and available to platform finance staff, but there is no normal buyer-facing declaration UI in the current storefront.

### 47.2 Order acceptance and seller payment instructions are coupled to the legacy deposit

- Seller order confirmation locks the draft order and, when a legacy deposit snapshot exists, refuses confirmation unless the latest deposit ledger event is `deposit_verified`.
- Only after seller confirmation does migration 130's `rinovyx_get_buyer_seller_receiving_instructions` return the immutable seller card/IBAN/cash-on-handoff snapshot to the buyer's order-bound token. The storefront's "show seller payment method / remaining 93%" control is therefore downstream of seller acceptance.
- With the public UI explicitly saying not to pay and no declaration UI, the normal user path cannot satisfy the deposit gate. A direct API declaration plus manual finance review can theoretically move the legacy order forward, but that is not exposed as the ordinary storefront flow.
- Seller payment instructions are not payment evidence. The seller payment-receipt POST is 410. The buyer receipt-evidence and confirm-receipt route family is intercepted by an earlier `router.use` fail-closed middleware and returns HTTP 404; the later upload/read handlers are unreachable. There is no active buyer receipt-evidence or buyer receipt-confirmation path in current V1. Neither legacy receipt path is the new seller-paid commission assessment.

**Finding:** The public legacy checkout is not an end-to-end live payment journey. It can create draft orders and deposit snapshots, but the user-facing flow says payment is disabled, while backend-only manual deposit review and seller payment-instruction routes remain. Keep it blocked and do not present it as the approved checkout.

### 47.3 Contact disclosure is status/consent-gated, not buyer-payment-evidence-gated

- The current deposit order-intent form collects name, phone and full delivery address before payment, encrypts them, and requires explicit contact-sharing consent.
- Migration 107's buyer shipping read function returns name, phone, address and postal code only for confirmed/fulfilled, non-cancelled storefront orders with `buyer_shipping_details_shared_at` set. It does not check a buyer-to-seller payment receipt or bank evidence.
- For the current deposit flow, seller confirmation is indirectly blocked by `deposit_verified`; therefore shipping disclosure follows seller confirmation after the legacy RINOVYX deposit verification, not proof that the buyer has paid the seller's remaining merchandise amount.
- The dormant direct-settlement path (migrations 079/084/100) sets contact consent and has no deposit snapshot. The order confirmation route does not require payment evidence for an order without a deposit snapshot. If that dormant path were exposed without a new gate, seller contact/address disclosure could occur after seller acceptance but before buyer-to-seller payment.
- The seller receiving-instructions endpoint only checks that the order is confirmed/fulfilled and that an order-bound token is valid; it does not prove that the buyer has paid.

**Required policy decision before replacement:** explicitly decide whether seller acceptance happens before or after buyer payment, and what verifiable event authorizes release of buyer phone/address. If payment remains direct/manual, define the evidence/attestation and dispute boundary; do not silently treat seller acceptance, seller bank details viewed, buyer receipt upload, or an unverified seller assertion as proof of payment.



### 47.4 Dormant direct-settlement database path is not a ready replacement

Migrations 079/084/100 define encrypted `storefront-direct-settlement-v1` order-intent functions, but no public router caller was found on current main. `src/core/rinovyx-business-readiness-modules.ts` only checks their presence through `to_regprocedure`; its own comment explicitly says this is a schema-presence check, not runtime grant/RLS/tenant authorization proof. The current public storefront route calls the deposit-v1 writer instead.

These direct-settlement functions also depend on the older `pilot-2026-12-v3` seller policy acceptance and historical category-rate snapshots. They are not a safe drop-in replacement for the approved seller-paid flat 7% commission at acceptance. Preserve them as REVIEW-REQUIRED dormant compatibility code until their callers, data and replacement contract are fully reconciled.


## 32. Staging migration lineage is a separate draft integration branch, not current main

A full normalized comparison of Neon `public.pgmigrations` against repository migration trees established:
- The populated Neon staging database has 195 applied migration names through `199_rinovyx_bind_seller_referral_to_authenticated_context`.
- All 195 applied migration names match the filenames in both `integration/rinovyx-v1-staged-finance-20261222` (PR #365) and `fix/rinovyx-v1-integration-candidate-20261226` / its draft documentation PR #388 head `docs/rinovyx-neon-staging-audit-20261226`. A full Git tree blob-SHA comparison shows PR #365 and the `fix` candidate have identical source contents for all 195 applied migration files. Against current main, 68 applied filenames are absent, exactly 7 same-name files have different content SHAs, and 120 applied files match both name and content. The live `public.pgmigrations` table has only `id`, `name` and `run_on` columns—no checksum or source hash. Exact applied SQL cannot be proven from the ledger alone.
- That integration candidate branch has 200 migration files; its migrations 200–204 are present in source but not applied to Neon.
- The integration candidate is not current main. PR #388 is Draft/open and is based on `fix/rinovyx-v1-integration-candidate-20261226`, not main.
- Current main at `8daf345e48ca09194e50719efedc57856a30e4d0` has 129 migration files. It contains `132_rinovyx_retire_delivery_deadline_workflow.cjs`, while the staging lineage has the already-applied `132_rinovyx_unknown_attribution_order_intents.cjs`. For pending migration 201 there are multiple candidate variants: PR #365 uses `201_session_revocation_executor_least_privilege.cjs` with content different from current main; the separate `fix` candidate uses `201_rinovyx_runtime_oidc_session_acl.cjs`. Staging has not applied any migration 201.
- Staging has the branch's migration 132 already applied, but it has not applied either branch migration 200 or 201. Current main's migration 201 is a different migration with the same numeric prefix as the integration branch's pending 201.
- The PR #365 integration branch and main are deeply diverged; PR #365's branch is 2,180 commits ahead of their common merge base, while current main is 14 commits ahead. The separate `fix/rinovyx-v1-integration-candidate-20261226` branch is 2,157 commits ahead of the same merge base. These are separate legacy candidate continuations. Main is therefore not a fast-forward of the staging lineage; migration/code histories require explicit file- and policy-level reconciliation.


The following already-applied migration filenames have different source contents in current main versus both candidate branches. The candidate hashes below are identical on PR #365 and the `fix` branch; the Neon migration ledger has no checksum field, so the exact SQL content executed at apply time is not independently attestable.

| Migration file | Current main blob SHA | PR #365 / fix candidate blob SHA |
|---|---|---|
| `039_platform_staff_authorization.cjs` | `56726612a26d20de33313c78f956297e6249b252` | `ae5224f8fd74d07ea3a8f60b8d73b6eb3d687c41` |
| `074_rinovyx_due_commission_review_queue.cjs` | `7927abbed6152cbe6a0df607e0af579542a73bda` | `67ede0ef942e424a4b36def14320029b052b4264` |
| `078_retire_buyer_payment_review_queue_for_direct_settlement.cjs` | `f76f7a2be8bfc7dd23a2192c8c63adec780d17ba` | `6ddc1998c648c3614945b4b6b22e2ac5e3ca432e` |
| `119_rinovyx_platform_customer_case_read_review.cjs` | `102fce8c8d8873bfe415ce810e83871dd2fe0947` | `2e624748ac825c429004006047524785014d38f6` |
| `121_rinovyx_automated_double_entry_accounting.cjs` | `5427a2ea7e42d2152c77c958b0eb828418dbbdd5` | `cfa4ae2547089e25110d499c60b5b90b379b5842` |
| `123_rinovyx_platform_purchase_notifications.cjs` | `d991d302a82ba62a0d897944883d0f0eb32cd170` | `e5886ad07e10dbd65b7cc57cd49211e7d072ce31` |
| `131_rinovyx_manual_deposit_admin_review.cjs` | `4bbc613a5005eab4b5a0a1fee1abf3ffcfc557b4` | `7d823020ba954ffd4b7403c2018f744649b495d0` |

**Finding:** Neon staging is not merely behind current main by a few migrations. It is a database built from a separate, unmerged migration lineage with same-prefix collisions and 68 migration files (132–199) absent from current main. Do not run current-main migrations 132/201 against this database, do not cherry-pick/re-number applied migrations, and do not treat the staging schema as current-main runtime evidence. A dedicated migration-lineage reconciliation is required before any further DB migration or branch switch.

## 33. Actual Neon wallet/fee schema is the older buyer-fee wallet, not the approved dual-wallet model

The populated staging branch has migrations 172–186 applied. Read-only database inspection found:
- Tables exist for `rinovyx_buyer_wallets`, buyer wallet ledger entries, reservations/events, credit approvals, remedy elections, buyer fee checkouts/events, and platform wallet journal batches/lines.
- The four seeded platform wallet accounts are `BUYER_WALLET_CREDIT_LIABILITY` (liability), `PLATFORM_FEE_CASH_CLEARING` (asset), `PLATFORM_FEE_REMEDY_EXPENSE` (expense), and `PLATFORM_FEE_REVENUE` (revenue).
- Exact row counts: buyer wallets 0; buyer wallet ledger 0; reservations 0; fee checkouts 0; fee checkout events 0; platform journal batches 0; platform journal lines 0; buyer credit approvals 0; remedy elections 0.
- No seller wallet, seller receivable, seller redemption payable or seller credit-ledger table was found; no seller receivable account exists in the four seeded platform accounts.
- Seller policy acceptances, seller deposit-term acceptances, deposit snapshots, deposit ledger events, buyer fee checkouts and buyer wallets are all 0. The policy-version table contains ten historical versions. Its latest applied row is `rinovyx-flat-7-percent-universal-categories-v5` (2026-12-25), titled “RINOVYX V1 universal 7 percent platform revenue — seller-controlled delivery”; earlier rows include buyer-paid 7% service-fee/deposit versions and a 72-hour delivery policy. The integration branch's pending migration 202 publishes V7 wording for eight approved categories but retains the same buyer-paid 7% money flow.
- The staging branch's buyer wallet design explicitly limits credit to RINOVYX platform-fee offsets and excludes seller balances/payouts. The fee-checkout split-tender flow collects the buyer's platform fee (wallet credit + manually verified cash remainder), not buyer credit against merchandise with seller receivable recognition.

**Finding:** These are real persisted schema objects but currently empty. They are not the newly approved RINOVYX dual-wallet accounting model. The new target requires RINOVYX-funded buyer credit to reduce buyer merchandise payable while the seller receives full merchandise value and records a separate tenant-scoped receivable from RINOVYX. The old staging schema instead treats credit as a platform-fee-only liability and has no seller receivable. Do not reuse its tables/functions as if they implemented the approved target. Preserve the empty historical schema until migration-lineage and data/ACL reconciliation determines whether to retire or migrate it.

## 34. Delivery deadline state in the staging lineage — partial restriction, not full retirement

The staging lineage's migrations 159 and 198 do not equal current main migration 132:
- Migration 159 revokes application execution of seller delivery-deadline extension and overdue-scan functions; it does not retire the buyer two-hour response function.
- Migration 198 revokes PUBLIC, `infinyx_app` and `rinovyx_runtime` access to the two-hour auto-confirm worker function. In the live staging DB, both `infinyx_app` and `rinovyx_financial_worker` lack EXECUTE on that worker, and the legacy settlement worker function is not executable by those roles.
- The buyer response function remains executable by `infinyx_app`; it still checks `workflow.deadline_at` and converts a late confirmation into `auto_confirmed` or a late objection into `late_objection`.
- The public storefront code in the integration candidate still renders a two-hour buyer response panel and calls `/api/public/storefront/orders/delivery-response`.
- The `rinovyx_delivery_commission_settlement` trigger remains enabled in the staging DB. Its trigger function calls `rinovyx_try_settle_commission`, whose current body only checks whether a commission journal batch already exists; it does not create a new settlement journal.
- The stronger current-main migration 132 (revoke delivery endpoints, remove the trigger and replace auto-confirm/settlement routines with fail-closed no-ops) is absent from the staging lineage and has not been applied.

**Finding:** The staging lineage has partially disabled automatic deadline processing but retains the buyer two-hour response policy and related DB/API/UI objects. This conflicts with the current approved direction that RINOVYX does not manage delivery deadlines or delivery disputes. The worker restriction is not equivalent to retiring the workflow. Preserve historical rows/events, but do not expose or re-enable the old buyer response path. Resolve the migration-prefix collision through a reviewed new migration on the reconciled lineage; never apply current-main migration 132 blindly.


## 35. Neon migration/runtime identity split — verified privilege gap

Read-only inspection of the populated staging database confirms:
- `rinovyx_app` is a LOGIN role with `CREATEDB`, `CREATEROLE`, `REPLICATION` and `BYPASSRLS` attributes, and is a member of `neon_superuser` plus multiple narrowly scoped executor roles. It is a privileged migration identity, not a safe application runtime identity.
- `infinyx_app` is a NOLOGIN group. `rinovyx_runtime` is a restricted LOGIN role, inherits `infinyx_app`, and has no superuser/createdb/createrole/replication/bypassrls attributes.
- No dedicated `rinovyx_migrator` role exists.
- The staging migration operations document identifies the configured `RINOVYX_STAGING_DATABASE_URL` GitHub secret as using `rinovyx_app`; the secret value was not read. The migration workflow documentation itself says a dedicated least-privilege migration identity has not been provisioned and migration execution is blocked.
- `rinovyx_runtime` currently lacks SELECT on `user_account_security`, `user_external_identities`, `user_external_identity_lifecycle`, `user_account_session_revocation_outbox` and `identity_session_revocation_outbox`; it also lacks SELECT/INSERT/UPDATE on `web_sessions` and SELECT/INSERT/UPDATE/DELETE on `web_login_transactions`.
- The session-store source directly inserts, selects and updates `web_sessions` and reads the identity/security/outbox tables. The helper functions `user_session_security_generation_matches` and `lock_active_external_identity_lifecycle` are executable by `rinovyx_runtime`, but that alone does not replace the missing table privileges.

**Migration-201 variants are not interchangeable:** current main and PR #365 use the same filename `201_session_revocation_executor_least_privilege.cjs` but different content SHAs. Both isolate session-revocation completion routines in an executor role; the PR #365 variant additionally creates a dedicated LOGIN worker and failure-recording functions. Neither variant grants the OIDC/session-store table privileges currently missing from `rinovyx_runtime`. The separate `fix`/PR #369 candidate uses `201_rinovyx_runtime_oidc_session_acl.cjs`; this is the variant that grants the required `web_sessions`, `web_login_transactions` and identity/security/outbox SELECT privileges to `infinyx_app` for inheritance by `rinovyx_runtime`. No migration 201 is applied in staging. These are complementary concerns that need distinct, reconciled forward-only migration numbers—not a choice between same-prefix files.

**Finding:** The restricted runtime identity is not yet provisioned with the OIDC/session ACL contract. Conversely, using `rinovyx_app` for application traffic would expose a highly privileged migration identity. Do not run the staging migration workflow or point Render at the privileged identity. Provision and independently verify a dedicated migration login and the exact runtime grants on the reconciled migration lineage first.

### 35.1 Seller panel policy copy and acceptance controls are stale

`public/index.html` still displays the buyer-paid 7% / seller-direct 93% model and states that payment is disabled and no money should be transferred. It also contains a commission-policy acceptance panel. Its script requests `GET /commission/policy` and attempts `POST /commission/policy/accept`; current commission-router middleware returns HTTP 410 for both routes. The failed policy load leaves `commissionPolicy=null`, and the UI deliberately disables acceptance with a message that no matching policy version is published. The same panel still contains old seller receivable/statement/payment-submission UI and old buyer-paid explanations.

**Finding:** this is not merely stale documentation. The seller-facing application still communicates the superseded buyer-paid model, while the corresponding policy read/accept APIs are fail-closed. Do not re-enable those APIs to make the old UI work. Replace the visible policy copy and controls as part of the coordinated seller-paid 7% acceptance-at-order-acceptance cutover, and ensure the UI binds only to the new versioned policy.


## 36. Neon staging migration-lineage divergence and legacy wallet schema — read-only audit (2027-01-01)

### 36.1 Environment identity and applied migration ledger

The connected Neon project `rinovyx-test` is on the free plan. Its non-default branch `rinovyx-v1-staging-20261225` contains a populated lower-case database `rinovyx_test` (147 public tables); the similarly named case-sensitive `Rinovyx_test` database is empty. The project's default `main` branch has no application tables. The populated staging database has 195 `pgmigrations` records and its highest applied filename prefix is 199; migrations 200–202 are not applied.

The `pgmigrations` table stores only `id`, `name` and `run_on`; it has no migration content hash. Therefore the database cannot prove which exact source-file contents were applied when two branches reuse the same migration filename.

### 36.2 The staging schema is from the unmerged integration branch, not current main

The open Draft PR #365 uses branch `integration/rinovyx-v1-staged-finance-20261222` and contains migrations 172–202. Current main at `8daf345e48ca09194e50719efedc57856a30e4d0` contains none of migrations 172–200. The staging database has applied migrations 172–199, matching the PR #365 integration branch's filename range; PR #365 remains unmerged. Its current head differs from the stale head recorded in parts of its PR body, and that body contains multiple historical environment snapshots. Use the live read-only Neon ledger (195 applied names through 199) as the current state; do not rely on earlier body snapshots such as 183 migrations through 187.

This is a real migration-lineage divergence, not merely a stale deployment label. PR #365 also changes existing migrations 039, 074, 078, 119, 121, 123 and 131; each checked file has a different content SHA from current main. The database ledger cannot distinguish those file variants.

### 36.3 Migration-prefix and same-name content collisions

- Staging has applied `132_rinovyx_unknown_attribution_order_intents`; current main has a different file, `132_rinovyx_retire_delivery_deadline_workflow`. A current-main migration run would see the main migration name as absent even though prefix 132 is already recorded in staging.
- Current main's `201_session_revocation_executor_least_privilege.cjs` and PR #365's file with the same name have different content SHAs. The `fix` candidate instead has a different migration 201 filename (`201_rinovyx_runtime_oidc_session_acl.cjs`). None is applied in staging.
- PR #365 adds migrations 200 and 202; current main has no migration 200 or 202. A prior disposable migration-202 rehearsal is recorded as failing because `rinovyx_migrator` remained a member of `rinovyx_rina_worker` with `admin_option=true`; this failure was not reproduced in the current read-only audit, and the live Neon staging database has no `rinovyx_migrator` role.

**Hard stop:** do not run current-main migrations, PR #365 migrations, migration 201, or any rollback/cleanup against this Neon staging branch until a migration-by-migration lineage reconciliation is approved and tested on a disposable clone. Do not renumber, edit, or delete applied migration records/files.

### 36.4 What the old staging wallet actually represents

Migrations 172–185 from PR #365 create a buyer-fee credit/remedy model:
- `rinovyx_buyer_wallet_credit_approvals` uses policy `buyer-fee-credit-v1` and ties approval to a source deposit event and a customer case.
- Ledger source types include `platform_fee_refund`, `wallet_redemption` and `approved_correction`; this is a credit remedy for the old buyer-paid platform fee, not RINOVYX-funded purchase credit.
- `rinovyx_buyer_order_account_links` claims a guest order through a receipt-confirmation token; it is not verified-mobile-to-global-user identity linking.
- Four platform wallet account rows are seeded for buyer wallet credit liability, fee cash clearing, fee remedy expense and platform fee revenue.

Read-only counts show zero rows in buyer wallets, buyer wallet ledger entries, credit approvals, reservations, guest account links, fee checkouts, fee checkout events, cash declarations and platform wallet journal batches/lines. The four platform account seeds are the only rows found in the queried old wallet/accounting tables. Buyer-wallet tables have RLS enabled; executor roles are NOLOGIN/BYPASSRLS and the runtime role is NOBYPASSRLS. This is schema presence, not evidence of live buyer balances or transactions.

### 36.5 Staging delivery/commission behavior is not identical to current main

The staging branch contains migration 124's historical two-hour workflow, then its own later controls:
- Migration 156/157 recognizes the old buyer-paid platform share immediately on verified deposit under the legacy deposit model.
- Migration 159 revokes selected seller delivery-deadline management entry points.
- Migration 198 removes application/runtime EXECUTE access to the deferred auto-confirm worker.
- In the live staging catalog, the auto-confirm and pending-settlement functions remain present but are not executable by `infinyx_app`, `rinovyx_runtime` or the NOLOGIN `rinovyx_financial_worker`. A delivery-settlement trigger remains enabled, but its called helper only checks for an existing commission-settlement journal; it does not create a new posting.
- Current main's migration 132 is not applied there; staging has the different migration-132 name above.

Do not describe the staging schema as if current-main migration 132 had run. Preserve its historical rows and function definitions until a separate, verified staging reconciliation.

### 36.6 Render preview connection remains unproven

The Render backend preview service is deployed from `preview/rinovyx-full-platform-20261219-resume`, not current main or PR #365's integration branch; its latest live deploy is commit `39c9c6e4...` from 2026-12-19. The service-level environment-variable listing does not expose a database URL; linked environment-group resolution was not available in this audit. Therefore no claim is made that this Render service connects to the populated Neon staging branch. The separate Keycloak preview service's latest deploys failed; no healthy Keycloak preview was established.

**Operational disposition:** keep the Neon staging branch untouched. First export and hash the migration ledger/schema, compare every applied migration name and source variant against current main and the integration branch, inventory dependent functions/triggers/roles/policies, and clone the branch for rehearsals. Only after a signed-off reconciliation plan should the team choose whether to preserve, isolate or reset this staging branch.


## 37. Legacy buyer receipt evidence/token API — intentionally fail-closed in current main

The current-main public storefront router mounts `rejectLegacyBuyerReceiptFlow` before the legacy receipt evidence and confirmation handlers, and `rejectLegacyBuyerTokenFlow` before the legacy buyer order-status handler. These middleware return HTTP 404 before storage or database access. Migration 080 separately revokes runtime/public EXECUTE on the legacy buyer receipt evidence/confirmation functions; the security integration test verifies the intended runtime roles cannot execute them.

The handlers remain in source below the middleware for compatibility/history, but they are not active V1 endpoints. This is consistent with the current product boundary: buyer-to-seller payment is direct, and RINOVYX does not custody or verify buyer payment receipts. Preserve historical evidence rows, immutable events and private-object retention provenance. Do not re-enable these routes or grant their database functions to runtime roles; any eventual removal must follow retention and migration-lineage review.


## 38. Live staging function ACLs confirm buyer-deposit model is the callable path

A read-only privilege query against the populated Neon staging database found that both `infinyx_app` and `rinovyx_runtime` can EXECUTE:
- `rinovyx_submit_encrypted_deposit_order_intent(...)`
- `rinovyx_submit_buyer_deposit_payment_declaration(...)`
- `rinovyx_get_buyer_seller_receiving_instructions(bytea)`
- `rinovyx_get_storefront_buyer_contact_ciphertext(text,uuid)`
- `rinovyx_get_storefront_buyer_shipping_details_ciphertext(text,uuid)`

Both roles lack EXECUTE on every inspected overload of `rinovyx_submit_encrypted_direct_settlement_order_intent(...)`.

**Finding:** The staging database's callable order-intent path is the old buyer-deposit model; the direct-settlement database functions are privilege-retired. This is stronger evidence than schema presence alone. It does not prove a live buyer payment journey: the public UI says payment is disabled and tells buyers not to transfer funds, the declaration endpoint has no in-repo browser caller, and manual finance review is required. It does prove that the old deposit writer/declaration/contact-read functions remain executable by the intended runtime roles.

Do not wire the dormant direct-settlement functions back into runtime by copying grants. Do not treat the current deposit functions as implementation of the approved seller-paid 7% commission model. A coordinated forward-only migration and API cutover must replace these ACLs and routes only after migration lineage and contact-release policy are resolved.


## 39. Canonical-document conflict: December buyer-fee wallet vs January dual-wallet contract

The older December documents in the unmerged integration candidate are not a safe source of current product requirements:

- `RINOVYX-FOUNDER-FINANCIAL-DECISIONS-001.md` (Dec 20 amendment) and `RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md` specify buyer-paid 7% deposit/fee, seller-direct 93%, immediate fee revenue after deposit verification, and the older pre-discount/gross commission basis.
- `RINOVYX-BUYER-CREDIT-WALLET-ARCHITECTURE.md` limits buyer credit to RINOVYX platform-fee offsets and expressly excludes seller balances/receivables.
- `RINOVYX-BUYER-FEE-CHECKOUT-SPLIT-TENDER-DESIGN.md` defines wallet credit plus manually verified buyer cash remainder as a platform-fee checkout and relies on legacy `deposit_verified` compatibility.
- Staging migrations 172–186 implement that older buyer-fee credit and split-tender aggregate; they do not implement merchandise credit or seller redemption receivable.

These are superseded by the January 1 approved dual-wallet contract: seller-paid flat 7% commission on final discounted merchandise value (excluding tax/shipping), assessed once at seller acceptance; RINOVYX-funded buyer credit can offset eligible merchandise value while the seller remains entitled to the full merchandise amount and receives a separately tracked receivable from RINOVYX. Buyer global wallet liability and seller tenant receivable must remain distinct. Seller-funded credit is a separate, unresolved product/accounting source.

**Required document hygiene:** mark the December documents as historical/superseded and add an explicit link to the January 1 dual-wallet contract; do not silently edit historical approval records or make old migrations appear to implement the new model. Update the integration candidate's scope/readiness status so it cannot be mistaken for the current V1 launch candidate. Preserve migration 172–186 and their empty staging records until lineage and retention review; no in-place reinterpretation or deletion.

**Open implementation dependencies:** global verified buyer identity/order binding; RINOVYX-funded credit issuance and approval; immutable buyer wallet ledger; seller tenant receivable ledger; balanced platform journal and atomic cross-scope posting; redemption/reversal/refund handling; discount source-of-truth and deterministic allocation; acceptance-time 7% commission assessment; and read/API/RLS/staff review. Seller redemption settlement timing/method, seller-funded credit policy, and any netting/payout mechanism remain unapproved and must not be inferred.


## 40. OFG-02 deterministic kernel is implemented, but no production evidence adapters or active consumer are wired

Current-main exact-source inspection confirms:
- `src/domain/rinovyx-order-financial-calculation.ts` contains a pure integer-only deterministic calculation kernel. It can apply ordered fixed discounts and explicit tax/shipping/other component evidence, allocate discounts with largest-remainder item-ID tie-breaking, and fail closed on unknown/conflicted evidence.
- `src/domain/rinovyx-order-financial-input-adapter.ts` and `src/domain/rinovyx-order-financial-evidence-mapper.ts` validate tenant/order identity and map trusted evidence envelopes. They do not load data or prove that a discount/promotion was actually authorized.
- `src/domain/rinovyx-order-financial-evidence-ports.ts` defines repository and policy-version interfaces only.
- `src/domain/rinovyx-order-financial-evidence-orchestrator.ts` locks/reads/calculates through injected ports, but its contract explicitly performs no snapshot persistence, order confirmation, status mutation or ledger posting.
- Repository-wide code search found no production implementation of `OrderFinancialEvidenceRepository` or `OrderFinancialPolicyVersionProvider`, and no production call to `calculateDraftOrderFromEvidence` outside its definition and tests.
- The active seller confirmation route still reads persisted `order_items.line_total_minor_units`, inserts each item allocation with `discount_minor_units = 0`, and writes header discount/tax/shipping/other as zero under `legacy-subtotal-only-v1`. It requires the seller's `confirmSubtotalOnly: true` acknowledgement. It does not call the OFG-02 orchestrator.
- Draft-order create/update still calculates subtotal directly from active product `price_minor_units` × quantity. No production discount/coupon/promotion evaluator is connected to this path.

**Classification:** deterministic calculation and trusted-evidence contracts are PRESENT; evidence repositories, policy providers, persistence mapping and confirmation integration are NOT WIRED. Do not infer that discount calculation is live merely because the pure kernel supports discounts. Missing discount evidence is not proof of evaluated-none, and client-provided discount/tax/shipping values must remain untrusted.

**Required closure before the approved discounted-net commission basis can be activated:** implement authoritative seller discount and promotion evidence, supported discount types and stacking/eligibility/rounding policies, immutable item-level allocation provenance, explicit tax/shipping/other evidence, same-transaction repository/provider adapters, snapshot persistence and active seller-acceptance integration. Reconcile downstream order display, seller/buyer terms, payment/receipt compatibility, commission, refund, reporting and historical snapshots. Keep the legacy zero-discount calculation version explicitly historical; do not silently rewrite prior orders.


## 41. Existing commission arrears, disputes and merchant suspension are seller-only legacy domains

A targeted search of current-main API and domain source distinguishes the existing seller commission arrears workflow from the newly approved buyer-debt policy:

- `src/api/rinovyx-dispute-router.ts` accepts disputes only against tenant-scoped `rinovyx_commission_assessments` and their daily settlement statements. It freezes/reviews seller commission assessment and statement amounts; its response explicitly reports `financialAdjustmentPosted: false`. It is not a buyer debt case or buyer wallet dispute.
- `src/api/rinovyx-suspension-router.ts` is a merchant/seller commission service route. The suspension-start endpoint returns 404 `commission_suspension_not_enabled_in_v01`; the reactivation endpoint checks seller-tenant daily settlement statements and requires the minimum suspension period plus verified payment. No scheduler/worker is started by this router.
- Repository code search found no current-main buyer debt, buyer wallet balance, buyer credit grant or buyer order-blocking persistence/API implementation. PR #428's `debt_assessed` reducer event is only an in-memory projection event, not a production buyer-debt service.

**Finding:** Do not reuse seller commission dispute, daily settlement, arrears or merchant suspension objects for buyer debt. The approved buyer-debt process needs its own platform-global buyer identity, independently reviewed case/evidence, immutable debt event, appeal/settlement history and order-creation gate. When a confirmed buyer debt exceeds usable credit, only new order creation should be blocked; account login, wallet, order history and existing case/appeal access remain available. No buyer-debt enforcement is implemented in current main.


## 42. Buyer-debt enforcement has no safe current order-entry hook

Current order-entry routes have different actors and identities:

- `POST /store/orders` in `src/api/rinovyx-order-router.ts` is an authenticated seller-tenant operation with `order.create` permission. It creates a merchant-panel order for an optional tenant-local `customers.customer_id`. That customer ID is not a verified global buyer identity; blocking this route based on a tenant-local customer record would violate the approved buyer-global debt ownership boundary and could let a seller affect a buyer's access.
- `POST /api/public/storefront/orders` in `src/api/rinovyx-public-storefront-router.ts` is a public guest order-intent flow. It currently collects buyer contact details and writes a tenant-local customer/order through the encrypted deposit-v1 database function. It has no authenticated global buyer principal or verified-mobile claim binding to query a platform-global buyer debt account.
- The public order-status and legacy receipt-token routes are separate historical capabilities and are not substitutes for a buyer identity claim. Current main deliberately fail-closes the legacy receipt/token read family.

**Finding:** There is no current-main route where a verified global buyer identity is established and then atomically checked against an independently reviewed buyer-debt position before a new order is created. Do not insert buyer-debt checks into seller-authorized `/store/orders` using `customerId`, phone text or seller-provided identity. The future buyer order path must first bind the buyer to a canonical global user through verified mobile and order-specific proof, then check available credit/debt in the same transaction as the new buyer-owned order intent. If identity is ambiguous or not verified, fail closed for debt enforcement without auto-merging accounts; keep login and existing order/case access available.


## 43. Buyer-debt reducer no longer applies purchase credit during assessment

An earlier PR #428 reducer revision accepted `buyer_debt_assessed.creditAppliedMinorUnits` and could reduce buyer available credit during debt assessment without authorization evidence. The latest PR #428 head `281284806cc0ad2ef2028c0d15c1a4f5be5909df` removes that field entirely and also removes the now-unused credit-application error code.

The latest source/test pair now records the full assessed debt amount, leaves buyer available credit unchanged, derives the new-order block separately from assessed debt versus usable credit, and tests that a buyer with 100,000 units of credit retains that credit after a 250,000-unit debt assessment while new orders are blocked.

**Disposition:** the latest pure reducer behavior aligns with the current approved product boundary and must not regress to automatic credit-to-debt application without a separate founder decision. This still does not implement the production debt-review service: `caseId` is only a linkage key and does not prove independent evidence review, buyer responsibility, reviewer authority, notification or appeal. The exact-head CI for this reducer correction remains a separate validation gate.


## 44. Existing commission primitive uses half-up rounding; current target still needs explicit policy confirmation

Current-main `src/core/rinovyx-commission-policy.ts` calculates integer minor-unit commission using `(basis × rateBps + 5,000) / 10,000`, i.e. half-up rounding, once per order. Its mixed-category allocator then distributes the rounded total across item IDs by largest remainder. This is a generic existing primitive and historical commission path, not proof that the January 1 seller-paid target has formally adopted that rounding contract.

The January 1 product decision fixes the rate at 700 basis points and the basis at final discounted merchandise value, excluding tax/shipping, but the founder-approved decision record does not yet specify minor-unit rounding. The accounting posting matrix correctly keeps this as an open accounting/policy input.

**Disposition:** treat half-up once per order as the existing code behavior and a candidate for reuse, not as an approved target rule. Before implementing the new acceptance-time assessment, record an explicit versioned rounding rule and edge-case test vectors, including sub-minor fractions and item allocation. Do not accidentally inherit legacy category-allocation semantics where they do not apply to the flat-rate V1 model.


## 45. December 26 staged integration candidate is a historical, incompatible buyer-paid fee model

A source-level comparison of `fix/rinovyx-v1-integration-candidate-20261226` (the base of PR #388) against the January 1 approved product decisions found that the candidate is not a safe implementation base for the current V1 money flow.

### 45.1 Its fee and recognition model is different

- Migration 161 publishes `rinovyx-flat-7-percent-universal-categories-v5` with eight enumerated category rates.
- Migration 202 publishes the historical V6/V7 family for the same eight categories.
- The candidate's wallet and split-tender architecture describes a 7% **buyer-paid RINOVYX fee**, with the seller receiving the remaining 93% directly from the buyer.
- Migrations 181–186 create a buyer fee-checkout aggregate, reserve buyer fee credits, verify a manual buyer cash remainder and bridge a completed buyer fee checkout into seller acceptance.
- Migration 156 recognizes platform revenue after a manually verified buyer deposit. It explicitly states delivery/two-hour confirmation remains operational and not a revenue-recognition gate.
- Migration 185's seller-acceptance bridge is therefore downstream of the old buyer-paid fee checkout; it does not implement the approved seller-paid commission assessment at seller acceptance.

The current approved model is materially different: the seller owes a flat 7% commission on final discounted merchandise value, excluding tax and shipping, assessed once at seller acceptance. The buyer pays the seller directly under their agreement; there is no buyer-paid 7% platform fee checkout. Buyer RINOVYX-funded credit is a separate platform liability/payment method, not a buyer payment of the platform fee.

### 45.2 Its wallet cannot be repurposed as the new seller-commission ledger

The December candidate wallet is specifically a buyer-owned, non-cash credit against the buyer-paid RINOVYX platform fee. Its credit grant is linked to reversal/remedy of an already recognized buyer-paid fee. That does not implement:
- seller commission payable/receivable;
- a seller tenant-scoped obligation created at seller acceptance;
- buyer RINOVYX-funded purchase credit with corresponding seller receivable;
- separation of seller commission debt from redemption payable; or
- the current discounted-merchandise commission basis.

Do not relabel or reuse the old buyer-fee wallet tables, checkout aggregate, accounting journals or API as the current dual-wallet design. Preserve their historical evidence and treat the candidate as a separate legacy architecture.

### 45.3 Candidate migration chain is not mainline current truth

The December candidate contains migrations 201–204 and 172–198 that are absent from the current mainline migration history. Its migration 198 only revokes the automatic two-hour worker from application roles; it does not retire every delivery-response function or remove the existing delivery settlement trigger. The candidate's migration 204 makes buyer contact disclosure depend on the verified legacy deposit path, not the current proposed buyer-to-seller direct-payment proof.

PR #388 is a Draft documentation/audit PR whose base is this candidate branch; it is not a mainline integration approval. Do not merge PR #388 or its base branch into main as a shortcut. Any selected security, infrastructure or product behavior must be independently reconciled, reimplemented against current approved architecture, and rehearsed against the actual deployed migration history.

**Disposition:** HISTORICAL / INCOMPATIBLE INTEGRATION CANDIDATE — PRESERVE FOR AUDIT; DO NOT PROMOTE TO MAINLINE. No migration renumbering, cherry-pick, schema activation or live database change is authorized by this finding.


### 45.4 Migration prefix 201 is already occupied differently on current main

A direct migration-tree comparison confirms a hard integration collision:
- Current main has `201_session_revocation_executor_least_privilege.cjs`.
- The December candidate has `201_rinovyx_runtime_oidc_session_acl.cjs`.
- These are different migration files with the same numeric prefix. The candidate's subsequent 202–204 files are not current-main migrations and cannot simply be copied over using their existing numbers.
- The staging database's recorded history currently ends at 199; its pending migration state must be reconciled against the exact target branch, not inferred from candidate numbering.

**Disposition:** do not merge, cherry-pick, rename or renumber the candidate migrations. First reconcile the deployed database history, current-main migration tree, and each candidate migration's schema effects. Any genuinely required behavior must be re-authored as a new forward-only migration using the next valid current-main prefix after a full inventory and preflight.


### 45.5 The code integration PR is separate from the audit PR, and its checks are not a clean release signal

- Draft PR #381 is the code integration PR on this candidate lineage. It adds migrations 202–204 and related API/core/UI/tests on top of the candidate's migration 201.
- Draft PR #388 is a documentation/staging audit PR on the candidate branch. It is not the code integration PR and does not make the candidate safe to promote.
- At candidate HEAD `91eb24cd6ccd1f1e709e3a20aa5ec7b1ad0d2721`, the workflow history includes successful earlier runs for CI/Core Engine/Browser E2E, but later runs for the same SHA were cancelled (including the later CI/Core Engine/Browser runs). The migration-upgrade, RLS and interoperability jobs in the earlier full CI run did pass; this is still not current-main compatibility evidence and does not override the migration-prefix collision or policy incompatibility.
- PR #381 remains Draft/open/unmerged. Do not interpret a successful isolated candidate run as a passing integration against current main or the deployed staging branch.

**Disposition:** retain PR #381 and PR #388 as historical review artifacts. No merge, cherry-pick or migration application from this candidate lineage.


## 46. Current seller product pricing has no transactional discount source of truth

A focused current-main search of product schema, seller product APIs, order-draft capability and code symbols found:

- Migration 023's `products` table stores one `price_minor_units` value per active product, with currency/exponent validation. It has no `sale_price_minor_units`, `compare_at_price`, discount percentage, coupon, promotion or price-override fields.
- `src/api/rinovyx-store-router.ts` product create/update writes `price_minor_units` from the seller's submitted product price. The product read projection returns that single price. No separate approved discount mutation or discount-policy evaluator is called by these routes.
- `src/core/rinovyx-order-draft-capability.ts` reads the active product's `price_minor_units`, multiplies by quantity, and snapshots that as `unit_price_minor_units` and `line_total_minor_units`. Draft updates repeat the same current-price lookup. No discount/coupon/promotion evidence is loaded or persisted.
- Repository code search for `discount_minor_units` finds only the OFG-02 financial snapshot/allocator path and its tests/contracts; searches for product `sale_price_minor_units`, `discount_percent`, `coupon_code`, `promotion_id`, `compare_at_price`, `original_price_minor_units` and `price_override` found no current-main implementation.
- The OFG-02 pure kernel and evidence ports can represent fixed discounts, but they are not connected to the seller product/order path. Marketing campaigns/promotions must not be treated as transactional price discounts unless a trusted, versioned pricing-evidence adapter proves the actual order amount and eligibility.

**Finding:** the currently active seller product/order path has a single list-price source and no verified transactional discount source of truth. The approved 7% commission basis is the final discounted merchandise amount, but that amount cannot yet be calculated from production order evidence. Do not accept a client-supplied “discounted total”, infer no discount from a missing record, or implement commission against an unverified price.

**Required decision and implementation sequence:** define seller discount authoring (whether price replacement, item discount, order discount, campaign, coupon or manual override), who may authorize each type, eligibility and stacking, effective period, currency/rounding, allocation to items, immutable provenance and buyer-visible price display. Then persist the trusted discount evaluation in the same tenant transaction as the draft order/confirmation and integrate OFG-02 snapshot persistence. Keep historical product price and order snapshots immutable; do not retroactively reinterpret existing line totals.

### 46.1 Seller catalogue price mutation is not a discount engine — source-level route proof

The current-main seller catalogue and order routes were re-read directly:

- `POST /store/products` in `src/api/rinovyx-store-router.ts` accepts only `name`, `description`, `sku`, `price`, `categoryCode` and `stockQuantity`. It stores one `products.price_minor_units` value.
- `PATCH /store/products/:productId` accepts only `name`, `description`, `sku`, `price` and `categoryCode`. Updating `price` replaces the catalogue unit price; there is no old-price/list-price pair, sale-price field, discount amount/percentage, coupon, promotion, campaign discount or discount provenance.
- Seller-panel order creation and draft item replacement in `src/api/rinovyx-order-router.ts` read the current product `price_minor_units`, multiply by quantity and write that amount as the order-item line total. The order update contract accepts only customer, notes and item list; it has no discount input.
- The deterministic OFG-02 calculation kernel accepts explicit fixed-discount inputs, stacking order, eligible item IDs and policy versions, but it is pure and performs no promotion discovery or I/O. Its interface is not evidence that any trusted discount source is connected.
- The active seller-confirmation path still writes `legacy-subtotal-only-v1` with zero discount/tax/shipping after seller acknowledgement; no OFG-02 evidence repository, policy-version provider or production route consumer has been found.

**Conclusion:** the currently implemented seller action is a catalogue-price change, not an evidenced discount. The approved 7% commission basis after seller discounts cannot yet be computed from the current production order flow. Do not infer a discount from a price edit, compare an undocumented former price, accept client-supplied discount totals, or silently treat missing discount evidence as zero. Before activation, design explicit seller discount mechanisms (item price reduction vs order-level discount vs promotion/coupon), actor permissions, stacking/eligibility, allocation/rounding, immutable provenance, and reconciliation into receipts/refunds/commission.

## 47. Persistent Neon staging lineage and legacy financial schema — read-only verification

### 47.1 Exact database lineage

The connected Neon staging target was re-read without writes:
- Project `still-star-62000138`, branch `br-winter-queen-bglz74wu`, database `rinovyx_test`.
- `public.pgmigrations` contains **195 applied migration rows**. Its latest applied migration is `199_rinovyx_bind_seller_referral_to_authenticated_context` (2026-12-25). The table's internal maximum `id` is 230; this is a row identifier, not the migration count or migration prefix.
- The staging database's applied migration names through 199 exactly match the historical branch `docs/rinovyx-neon-staging-audit-20261226`. That branch contains migrations 200–204, none of which is applied in this database.
- Main currently has a different file at prefix 132: `132_rinovyx_retire_delivery_deadline_workflow.cjs`. The staging database instead has the historical `132_rinovyx_unknown_attribution_order_intents`. Therefore the database and current main do not share one identical migration-file lineage at prefix 132. Do not infer that main's migration 132 retirement has run in staging.
- The old staging branch's migration 201 is `201_rinovyx_runtime_oidc_session_acl.cjs`; the staging DB has not applied it. This remains the previously recorded runtime OIDC/session privilege blocker.

This is a branch-lineage reconciliation requirement, not permission to renumber or rewrite any applied migration. Before applying main's migration 132 or any later migration to this persistent database, rehearse the exact ordered candidate set against a disposable clone of this exact schema/ledger and review the resulting diff. Do not assume a numeric prefix alone establishes equivalence.

### 47.2 Delivery workflow: partially restricted, not fully retired in staging

The staging DB confirms:
- Migration 159 revoked application execution of the seller deadline-extension and overdue-delivery operations.
- Migration 198 revoked PUBLIC, `infinyx_app`, and `rinovyx_runtime` execution of `rinovyx_auto_confirm_expired_delivery_windows(integer)`; both app and runtime checks currently return false.
- The buyer response function `rinovyx_submit_buyer_delivery_response(bytea,text,text)` remains executable by the app/runtime group and still contains the two-hour deadline transition logic.
- The delivery-settlement trigger `rinovyx_delivery_commission_settlement` still exists and is enabled. Its trigger function remains present. However, its called `rinovyx_try_settle_commission(text,uuid)` function currently only locks the order and checks whether a `commission_settlement` journal batch already exists; it does not create a settlement. The auto-confirm and settlement worker functions are not executable by app/runtime.
- The staging DB currently has zero delivery-confirmation workflow rows.

**Disposition:** the automatic deadline worker and delivery-settlement worker are restricted, and the trigger's current callee is a journal-existence check, but the two-hour buyer response endpoint and enabled legacy trigger remain in schema. This is not equivalent to main migration 132's full retirement (revokes buyer-response execution, drops the trigger/function, and replaces old routines with fail-closed no-ops). The main migration 132 has not been applied to this database. Preserve historical evidence; do not re-enable any legacy worker.

### 47.3 Direct-settlement writers are schema-retained but runtime-revoked

The staging DB has applied migration 188. Catalog ACL inspection confirms:
- All inspected direct-settlement writer overloads have no EXECUTE permission for `infinyx_app` or `rinovyx_runtime`.
- The deposit-based `rinovyx_submit_storefront_order_intent_with_attribution` wrapper remains executable by the application group.
- Direct-settlement functions remain in schema for historical compatibility, but they are not an available runtime replacement path.

This supersedes any interpretation that the older direct-settlement functions are merely dormant but callable. They are retained and explicitly revoked from runtime roles.

### 47.4 Buyer contact disclosure migration 204 is pending

The staging DB has not applied `204_rinovyx_deposit_buyer_contact_disclosure_gate`. Current deployed function definitions therefore must not be described as if migration 204's new gate is active. Migration 204, when separately rehearsed and approved, changes the contact read boundary:
- buyer name/phone disclosure for deposit-v1 orders requires explicit deposit verification and accepted deposit terms;
- shipping disclosure for deposit-v1 orders requires a verified deposit, accepted terms, consent timestamp and non-cancelled eligible order;
- the legacy direct-settlement shipping branch remains in the function definition but its order-intent writers are revoked from runtime by migration 188.

Until 204 is applied through a reviewed lineage-compatible sequence, the currently deployed staging disclosure behavior is the earlier function version. The source branch's intended future rule and the staging database's actual rule must remain separately labelled.

### 47.5 Existing wallet and fee-checkout tables are legacy buyer-paid infrastructure

The staging schema contains buyer wallet, reservation, platform-wallet journal, buyer-fee checkout, and seller commission tables. Catalog counts currently show zero rows in:
- buyer wallets and buyer wallet ledger;
- buyer wallet reservations;
- buyer fee checkouts and checkout events;
- platform wallet journal batches and lines.

The historical buyer-wallet design (migration 172) is buyer-owned/global and supports buyer fee-credit entries, but it is not the newly designed dual-wallet ledger. The related buyer fee-checkout sequence (migrations 181–186) implements the former buyer-paid fee plus cash-remainder declaration/reconciliation workflow and bridges into legacy seller acceptance/delivery flow. It is not the approved seller-paid flat 7% commission-at-acceptance policy. Existing tables and historical policy records must not be silently repurposed as the new seller receivable or dual-wallet ledger.

No seller-receivable-specific wallet table was found in the inspected schema. The new dual-wallet projection in PR #428 remains in-memory only; it is not backed by these legacy tables. A future persistence design must explicitly map or supersede old buyer-paid infrastructure, preserve immutable historical records, and keep buyer-credit liability, seller redemption payable, and seller commission receivable as distinct accounts.

### 47.6 Staging policy records are historical and immutable

The staging commission policy table contains V1 and earlier policy versions through `rinovyx-flat-7-percent-universal-categories-v5`; migration 202 (which adds the next historical wording/policy version) is pending. These records document historical buyer-paid/deposit and legacy seller terms. Their presence is not evidence that the approved seller-paid 7% net-of-seller-discount basis or seller-acceptance assessment trigger is implemented. Do not update historical policy rows or reinterpret their acceptance records in place.


## 48. Current seller-confirmation route does not assess the approved seller-paid commission

Current-main source inspection of `src/api/rinovyx-order-router.ts` and `src/api/rinovyx-commission-router.ts` confirms another release blocker:

- The active seller `confirm` transition locks the draft order and validates the seller tenant/order. If a legacy deposit snapshot exists, it requires the latest relevant deposit ledger event to be `deposit_verified`.
- It then validates seller receiving details and the `confirmSubtotalOnly: true` acknowledgement, reserves inventory and writes the legacy subtotal-only financial snapshot.
- The confirmation path does not call a commission assessment service, does not create a seller commission payable, and does not post a seller-side 7% obligation at acceptance.
- The commission router still imports historical V6 terms and legacy commission eligibility based on fulfilled status/receipt evidence. Middleware returns 410 for policy routes and blocks the assessment, remittance, settlement and receivable routes. The runtime assessment handler is therefore not an available V1 acceptance-time service.
- The active order router's seller payment-receipt endpoint also returns 410; its source comments still describe the superseded buyer-paid 7% fee model. PR #431 contains comment-only corrections, but that PR is unmerged and does not alter behavior.

**Finding:** there is currently no active seller-acceptance commission assessment, no seller payable/receivable posting, and no trusted discounted-net snapshot to supply the approved basis. The current seller confirmation route is a legacy deposit-gated order acceptance path, not the new commission-at-acceptance flow.

**Required vertical slice:** replace the legacy deposit gate only through a reviewed, versioned cutover; connect authoritative order financial evidence and immutable discounted-merchandise snapshot; calculate the approved 700 bps seller commission using a separately approved rounding policy; assess exactly once inside the same seller-acceptance transaction; persist idempotent seller obligation and balanced platform/tenant accounting entries; and test rollback, duplicate acceptance, retries, RLS, tenant isolation and historical order compatibility. Do not activate a partial route that confirms an order without a complete financial assessment or double-recognizes old deposit revenue.


## 49. Buyer-debt assessment has no current adjudication/evidence source

### 49.1 Current order-case capability is intake, seller response and read-only platform review

Current main's `migrations/075_rinovyx_buyer_order_cases.cjs` defines structured buyer case types (cancellation, return, complaint), reason codes, buyer/seller response codes and append-only events whose actors are only buyer or seller. The buyer API accepts a bearer-token-scoped structured case request and buyer action; it does not adjudicate responsibility or create a financial debt.

The seller-side order-case router records seller responses such as received, reviewing, need-buyer-action, cannot-process and closed-no-order-change. It does not perform refunds, order cancellation or financial adjudication. Migration 119 explicitly creates a **read-only** platform case-review capability. Its dedicated reviewer permission can inspect structured case data/event history; it cannot change case state, resolve a delivery objection, change a ledger, create refunds or make legal/financial decisions.

### 49.2 Reducer event shape is insufficient as a durable debt authorization record

The current PR #428 pure reducer's `buyer_debt_assessed` event carries buyer ID, amount, `caseId`, timestamp, currency and event/idempotency IDs. It does not carry a platform adjudication/decision ID, authorized reviewer/actor, evidence-set digest/reference, policy version, responsibility finding or an immutable decision outcome. A case ID proves that a case exists; it does not prove that RINOVYX independently investigated and found the buyer responsible.

The reducer is a projection and may legitimately trust a pre-authorized event from a future service. But until such a service and trusted event contract exist, this event must not be treated as sufficient authorization to create a real buyer debt. Do not wire it to case intake, seller responses, or the read-only reviewer.

### 49.3 Required prerequisite before any persistent debt posting

Create and separately review a platform-finance/customer-case adjudication contract that:
- requires an active, explicitly authorized platform reviewer distinct from the buyer and seller;
- binds the decision to a closed evidence set and immutable case/order identity;
- records the responsibility finding, exact amount/currency, reason, policy version and decision timestamp;
- records reviewer identity, permission, MFA/step-up evidence where policy requires it, and an audit/correlation reference;
- prevents seller-submitted assertions alone from creating debt and prevents duplicate or superseded decisions;
- supports buyer notification, response/appeal and later correction without deleting historical evidence; and
- emits a signed/trusted internal decision reference consumed by the wallet/ledger layer, with no client-supplied reviewer or decision fields.

Until that prerequisite exists, PR #428's debt projection remains a pure arithmetic model only. No buyer-debt event may be persisted or used to block new orders based solely on a case ID.


## 50. OFG-02 contract quality versus production integration — verified source boundary

The OFG-02 foundation is materially stronger than the current order path:
- Migration 047 creates a tenant/order-bound immutable financial header with separate merchandise subtotal, discount, tax, shipping, other charges, payable total and calculation version. It enforces arithmetic reconciliation and requires a snapshot before order confirmation.
- Migration 048 adds immutable per-item gross/discount/net allocations, explicit discount evaluation records (including a positively evidenced `evaluated_none` state), discount stacking/allocation provenance, explicit tax/shipping/other component states and calculation audit records. Missing evidence is not equivalent to zero.
- The deterministic calculation kernel has tests for fixed discount allocation, eligibility, ordered stacking, exact minor-unit arithmetic, stable largest-remainder allocation, overflow, currency mismatch and missing/conflicted charge evidence.
- The mapper rejects unavailable/conflicted discount evidence and incomplete/conflicted tax/shipping/other evidence. The orchestrator locks a tenant-scoped draft and passes one genuine tenant transaction through the evidence/version ports.

However, these are not yet a production calculation-and-persistence path:
- Repository code search finds `OrderFinancialEvidenceRepository`, `OrderFinancialPolicyVersionProvider` and `calculateDraftOrderFromEvidence` only in their interface/orchestrator definitions and tests; no production adapter or order-route caller exists.
- The orchestrator explicitly calculates only. It does not persist evidence/header, confirm the order, mutate status or create a ledger.
- The active seller confirmation route still writes item allocations with gross=line total, discount=0, net=line total, and an immutable `legacy-subtotal-only-v1` header with discount/tax/shipping/other all zero. The seller must acknowledge `confirmSubtotalOnly: true`. This is a compatibility snapshot, not proof that the order has been evaluated under the approved financial model.
- The payment-receipt and commission consumer schemas can bind a record to a snapshot/version, but the legacy receipt consumer still reconciles the order payable and the legacy commission path requires a full-payment receipt. The current commission assessment routes remain fail-closed; no seller-acceptance assessment is wired. Migration 049's `validate_rinovyx_commission_assessment_snapshot()` validator specifically requires a matching full-payable buyer-to-seller receipt even for an OFG-02 snapshot. That is a legacy consumer prerequisite, not a valid trigger for the approved seller-paid commission at seller acceptance; it must be replaced through a versioned forward-only cutover rather than bypassed or satisfied with a fabricated receipt.

**Disposition:** retain OFG-02 as a valid deterministic contract and persistence schema foundation, but do not mark it operational. The remaining blockers are trusted discount/component source adapters, version provider, same-transaction evidence persistence, a deliberate compatibility/cutover plan for existing order snapshots, and downstream receipt/commission/refund/report consumers. No client-provided total or missing evidence may be silently converted to an approved zero-discount result.


## 51. Legacy finance account and transaction inventory

A further read-only catalog/data count confirmed the old platform-wallet account chart contains exactly four accounts:
- `BUYER_WALLET_CREDIT_LIABILITY` — buyer fee-credit liability;
- `PLATFORM_FEE_CASH_CLEARING` — manually verified platform-fee cash clearing;
- `PLATFORM_FEE_REMEDY_EXPENSE` — platform fee remedy expense;
- `PLATFORM_FEE_REVENUE` — platform fee revenue.

This is a fee-only chart, not the approved dual-wallet chart. It contains no dedicated seller redemption payable or seller commission receivable account. The inspected staging database also has zero rows in commission assessments/items, commission adjustments/disputes, seller policy acceptances, deposit snapshots/events, OFG-01 financial snapshots and OFG-02 item allocations. Thus the legacy financial schema is present, but no pilot financial activity was found in these inspected tables. This does not prove absence of records in every unrelated table or external system.


## 52. Commission rounding primitive is technical precedent, not a newly approved policy

Current `src/core/rinovyx-commission-policy.ts` rounds the supplied commission basis once per order using half-up to the nearest currency minor unit. Its mixed-category helper uses order-level half-up followed by deterministic largest-remainder item allocation with immutable item-ID tie-breaks. Tests cover half-up boundary behavior and deterministic allocation.

This establishes the existing code's technical behavior, but it does not by itself establish Founder/accounting approval that the new flat 7% seller commission must use this exact rounding/allocation contract. Preserve the distinction. Before activating the new seller-acceptance assessment, explicitly bind the chosen rounding version to the seller policy and immutable assessment snapshot; do not silently inherit historical category-rate or commission-ledger semantics.


## 53. PR #428 projection event provenance and seller-commission balance boundary

A direct review of the current PR #428 reducer event union confirms the following additional boundaries:

- `buyer_credit_granted` is restricted to source `rinovyx` and a source reference, but it does not carry grant authorization/approval ID, authorized actor, grant reason, policy version or supporting evidence. The reducer prevents duplicate source references and validates shape; it cannot establish that the platform grant was approved. A production grant service must authorize and evidence each grant before appending the trusted event.
- `seller_commission_assessed` carries seller tenant, order, currency and amount only. It does not carry the immutable financial snapshot ID, calculation version, commission policy version, rate basis points, net-merchandise commission basis, assessment trigger evidence or source journal reference. The reducer therefore cannot independently prove that an assessment equals 7% of final discounted merchandise value; it can only project a previously trusted amount.
- `seller_commission_reversed` links to the original assessment event and checks seller/order identity and cumulative reversal amount, but it does not carry a verified return/non-delivery adjudication reference or the approved exception-policy version. It must not be treated as an authorization to reverse.
- There is no seller commission payment/remittance/settlement event in the reducer union. Consequently `sellerCommissionDebtMinorUnits` is assessment minus accepted reversals within the reducer's event vocabulary; it is not proven net outstanding debt after seller payments. Do not expose or use it as an authoritative seller balance until a verified settlement event contract or a separate source-ledger projection is integrated.
- Buyer-debt assessment still carries a `caseId` only. A case identifier is not an independent RINOVYX responsibility decision, reviewer identity, evidence set, policy version or appeal outcome. No persistent debt or new-order block may be driven from this projection alone.
- `buyer_debt_settled` and `seller_redemption_settled` carry a settlement reference and amount, but the reducer cannot verify bank/cash evidence, settlement method, authorized reviewer, receiving party, or allocation to an approved payable. A caller-supplied reference is a deduplication key, not proof that money moved or an obligation was lawfully settled.
- The latest PR #428 change correctly removed automatic credit application from debt assessment. Debt assessment now leaves buyer credit unchanged; the order-blocking projection remains a separate calculation and does not authorize using credit to settle debt.

**Required before production use:** enrich the trusted assessment/reversal event envelope with immutable source references and policy/calculation provenance; define how seller commission payments reduce outstanding commission debt (or explicitly source that balance from the existing commission ledger); add an independently authorized reversal/adjudication reference; and persist these relationships with database uniqueness, balanced journal postings, authoritative event ordering and RLS. Until then, PR #428 remains a projection prototype, not a financial source of truth.


## 54. Neon runtime and migration role ACL recheck — read-only

A fresh catalog query on the same populated staging database reconfirmed the role split:
- `rinovyx_app` is a LOGIN role with `CREATEDB`, `CREATEROLE`, `REPLICATION` and `BYPASSRLS`; it is a member of `neon_superuser` and has 34 role-membership rows, including multiple platform executor/worker roles and administrative membership options. It is not a safe application runtime identity.
- `infinyx_app` is a NOLOGIN, non-superuser privilege group.
- `rinovyx_runtime` is a restricted LOGIN role with no superuser/createdb/createrole/replication/BYPASSRLS attributes and inherits `infinyx_app`.
- `rinovyx_runtime` has no SELECT/INSERT/UPDATE/DELETE privilege on `public.web_sessions`; the `infinyx_app` group also has none. The required OIDC/session ACL migration remains unapplied.
- No `rinovyx_migrator` role exists.

**Disposition:** keep `rinovyx_app` migration-only and never place it in the deployed app's runtime database URL. Do not apply migrations with it as a workaround. Provisioning a dedicated migration identity, granting only reviewed migration privileges, aligning the workflow secret and independently verifying the actual runtime connection are separate operator tasks. No roles, grants, secrets or database objects were changed by this inspection.


## 55. Migration 049 commission validator has a buyer-payment-receipt prerequisite incompatible with acceptance-time seller commission

A direct source review of `migrations/049_rinovyx_order_financial_consumer_provenance.cjs` found that `validate_rinovyx_commission_assessment_snapshot()` requires a matching `rinovyx_order_payment_receipts` row for **both**:
- `legacy-subtotal-only-v1` snapshots (matching full order payable, currency and exponent); and
- non-legacy/OFG-02 snapshots (matching snapshot ID, calculation version, full payable and currency).

For OFG-02 it additionally requires `completeness = COMPLETE` and reconciles `eligible_net_minor_units` to the sum of item-level net merchandise allocations. Those financial-provenance checks are useful, but the matching receipt prerequisite is a legacy buyer-to-seller payment assertion/receipt dependency.

**Policy conflict:** current approved commission is assessed once at seller acceptance. Buyer pays the seller directly, and that direct payment can occur after acceptance under the parties' arrangement. Commission assessment must therefore not wait for a buyer-to-seller payment receipt, and a receipt must not be fabricated to satisfy migration 049. Seller commission collection/payment to RINOVYX is a separate obligation and is not represented by this buyer order-payment receipt table.

**Current runtime:** seller payment receipt POST is 410-gated, and legacy commission assessment is also fail-closed. The current order-confirmation route does not call commission assessment. Thus this is not a live commission posting path today, but it is a hard compatibility blocker for any attempt to reuse the existing commission-assessment table/trigger unchanged.

**Required cutover:** design a versioned seller-acceptance assessment contract/validator that requires the immutable complete discounted-merchandise snapshot, item-level net reconciliation, seller tenant/order identity, approved policy version, unique once-only assessment and atomic balanced journal—but does not require a buyer-to-seller payment receipt. Keep buyer payment evidence, if retained for another operational purpose, separate and never use it as the seller commission trigger. Preserve historical receipt and assessment records unchanged.


## 56. Legacy deposit refund/reversal is not the new dual-wallet refund contract

Current-main refund-related source is confined to the historical buyer-paid deposit model:

- `src/core/rinovyx-deposit-ledger.ts` projects `refund_initiated` and `refund_completed` against a previously verified deposit. It refuses a refund after platform-share recognition unless the settlement reversal path is used.
- Migration 122 permits a post-settlement refund only as a full-deposit reversal; partial post-settlement refunds remain blocked. Migration 121's accounting trigger creates the linked legacy commission-settlement reversal journal. This is a reversal of the old buyer deposit / platform-share flow, not a seller-paid 7% commission reversal under the January model.
- `src/api/rinovyx-order-case-router.ts` explicitly states that seller case review does not perform refunds or order cancellation. `src/api/rinovyx-dispute-router.ts` handles tenant-scoped seller commission assessment disputes and does not post a financial adjustment. Current order route registration has no active order-refund endpoint; the existing seller payment receipt endpoint is 410.
- The PR #428 dual-wallet event union has no buyer-credit refund/reversal event, no mixed-tender refund allocation and no verified seller-redemption reversal. A settlement reference in the projection is not a refund or payment proof.

**Finding:** the repository contains legacy deposit refund and accounting-reversal logic, but no production refund contract for the approved dual-wallet model. Do not reuse migration 122's full-deposit reversal as the new seller commission reversal rule, and do not infer that a buyer merchandise refund, RINOVYX-funded credit restoration, seller redemption receivable reversal and seller commission reversal are one event.

**Required replacement:** define separately, with versioned evidence and exact actor/authority boundaries, (1) buyer-to-seller merchandise refund responsibility and evidence, (2) restoration/reversal of RINOVYX-funded buyer credit when it was redeemed, (3) reversal of the seller's RINOVYX redemption receivable, and (4) seller commission reversal only under the approved narrow exception/adjudication rule. Preserve original order, wallet and journal events; use idempotent, immutable linked reversal entries and balanced postings. No automatic refund, credit restoration, payout or netting is activated by this audit.


## 57. Legacy deposit/delivery pure-core modules are test-only, not current production services

A current-main call-site audit found these historical modules have no production caller; only their matching unit tests import them:
- `src/core/rinovyx-deposit-calculation.ts` — buyer-paid 7% deposit helper with historical half-up rounding.
- `src/core/rinovyx-delivery-confirmation-policy.ts` — two-hour seller notice/buyer response policy.
- `src/core/rinovyx-deposit-order-state.ts` — buyer deposit verification, seller acceptance, delivery and refund state machine.
- `src/core/rinovyx-deposit-ledger.ts` — old deposit/refund/platform-share event projection.

Migration 132 retires the current-main database delivery-deadline workflow; these pure modules do not keep that workflow active. The public storefront still has a separate legacy deposit-v1 order-intent compatibility path, but it does not import these pure modules and returns `payment_not_enabled`.

**Disposition:** classify the four modules as HISTORICAL TEST-ONLY / RETAIN, not as active current V1 services and not as safe deletion candidates. Their tests preserve historical semantics; do not wire them into the new order, commission, wallet, delivery or refund paths. The new seller-paid commission-at-acceptance and dual-wallet services are not implemented yet. Preserve all migration files and historical DB evidence.


## 58. Approved buyer-credit capture and seller-commission trigger; settlement-cap scope remains open

The founder has now confirmed the following product decisions:

- **Approved:** seller commission debt is assessed once at seller acceptance, using 7% of final merchandise value after seller discounts and excluding tax/shipping.
- **Approved:** buyer RINOVYX credit is consumed exactly at seller acceptance, provided the buyer has first confirmed the final server-generated order quote and explicitly authorized the exact credit amount. Before seller acceptance, the amount is reserved, not consumed.
- **Atomicity:** seller acceptance, buyer-credit capture, equal seller-redemption payable creation, 7% commission assessment and the order-state transition must commit atomically and idempotently. They remain separate ledger events/accounts and must never be automatically netted.
- **Approved amount; scope unresolved:** seller settlement cap is 2,000,000 toman (20,000,000 IRR). It is not yet confirmed whether this applies per settlement or to total outstanding/eligible receivable. Do not enforce either interpretation until clarified.

If the seller rejects or the offer expires before acceptance, the reservation is released without consumption. Post-acceptance cancellation, seller non-performance, returns, disputes, captured-credit compensating entries and mixed-tender refund routing remain unresolved; do not invent refund/reversal semantics.

Historical branch evidence remains distinct: migration 184's old buyer-paid platform-fee checkout capture and migration 185's seller-acceptance bridge concern the former buyer-paid platform-fee product, not the new RINOVYX-funded merchandise credit. They are not implementation evidence for the new lifecycle and must not be reused as its financial contract.

**Correction recorded:** the earlier intermediate ADR's trigger/cap wording was not yet validated as a founder decision at that time. The founder has since explicitly confirmed seller-acceptance capture and the 2,000,000-toman cap, with only the cap's scope still unresolved. PR #430's updated head must be used as the current target document.


## Founder scope supersession — 2027-01-02: seller commission wallet only

The founder has removed the buyer wallet from current RM10 scope. Earlier audit findings about buyer-global identity, buyer credit grant/reservation/capture, buyer debt, and seller credit-redemption payable remain historical findings only; they are not current-release implementation requirements. The only current wallet target is a tenant-scoped seller commission wallet recording the seller's 7% obligation to RINOVYX.

Current target invariants:
- Assess once at seller acceptance on final discounted merchandise value; exclude separately stated tax and shipping.
- Use immutable quote/snapshot and policy-version evidence.
- Keep seller accounts tenant-isolated; append-only and idempotent financial events.
- Distinguish commission assessed/outstanding from commission payment confirmed. No payment is marked settled without an approved evidence and verification workflow.
- Buyer payment stays direct between buyer and seller; RINOVYX does not verify bank transfers or custody merchandise funds.
- Buyer wallet, buyer credit, buyer debt, seller redemption payable, bank integration, automatic debit/payout and netting are excluded from RM10.
- The 2,000,000-toman cap scope is unresolved and must not be assumed to limit commission balance.

Do not delete the historical buyer-wallet/deposit source or migrations. Mark the relevant product paths superseded/retired only after exact caller/dependency and data-retention mapping. The seller commission wallet must not depend on legacy deposit verification or buyer-credit code.
