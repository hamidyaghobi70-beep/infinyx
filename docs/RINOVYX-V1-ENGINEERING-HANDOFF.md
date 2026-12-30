# RINOVYX V1 — Engineering Handoff

**Last reviewed:** 2026-12-29  
**Repository:** `hamidyaghobi70-beep/infinyx`  
**Working branch:** `work/rinovyx-repair-gates-20261229`  
**Tracking PR:** [#397 — RINA PostgreSQL repair and latest V1 reconciliation](https://github.com/hamidyaghobi70-beep/infinyx/pull/397)  
**PR state at review:** Open, Draft, not merged  
**Purpose:** Give the incoming engineer one unambiguous entry point. This is a handoff guide, not a declaration of production or pilot readiness.

> **Important current-state warning:** PR #397 is an isolated Draft repair candidate, not a production baseline. PostgreSQL/CI/browser repair gates passed on SHA `74bdd4019a6e0719ef27bfb17400eb6b61f41f77`; subsequent documentation-only commits are being revalidated. The latest founder override is recorded, but legacy deposit/two-hour runtime behavior, fee-checkout/wallet remnants and refund semantics still require code/schema/API/UI/test reconciliation. Do not tell an incoming engineer that all defects are fixed or that V1 is launch-ready.

## 1. Start here — do not branch-hop

1. Work only in this repository: `hamidyaghobi70-beep/infinyx`.
2. Check out `integration/rinovyx-v1-staged-finance-20261222`.
3. Treat PR #365 as the active integration candidate and review surface.
4. Do not start from old experimental branches, old PRs, or `main` unless the project owner explicitly redirects you.
5. Do not create a parallel RINOVYX repository or a competing integration PR.
6. Do not merge, release, deploy, run production migrations, enable live checkout, or move real money without explicit founder approval.

The integration branch is the current working candidate, not an approved production baseline.

## 2. Source-of-truth order

When documents conflict, use this order:

1. [Latest founder override — 2026-12-29](product/RINOVYX-V1-LATEST-FOUNDER-OVERRIDE-2026-12-29.md) — controlling current V1 payment, refund, delivery and scope decisions.
2. [Canonical decision register and engineering audit](audits/RINOVYX-V1-CANONICAL-DECISION-REGISTER-AND-ENGINEERING-AUDIT-2026-12-20.md) — historical decisions and dated overrides; latest override takes precedence.
3. [Buyer deposit and commission reconciliation contract](architecture/RINOVYX-V1-COMMISSION-REVENUE-RECONCILIATION-CONTRACT.md) — legacy implementation contract; conflicting deposit/two-hour semantics are superseded and require reconciliation.
4. [Founder-approved current V1 model](product/RINOVYX-V1-FOUNDER-APPROVED-CURRENT-MODEL-2026-12-20.md) — earlier consolidated model; use only where it does not conflict with the latest override.
5. [Master requirements and decisions](rinovyx/RINOVYX-MASTER-REQUIREMENTS-AND-DECISIONS.md) — consolidated requirements register; check its status labels and dated overrides.
5. Domain-specific contracts under `docs/finance`, `docs/legal`, `docs/integration`, `docs/security`, and `docs/architecture`.
6. This handoff and README are navigation aids; they do not override the decision records above.

**Controlling delivery boundary (founder clarification, 2026-12-23):** Rina alone is active in V1. Delivery time, method, place and cost are agreed directly between seller and buyer; RINOVYX does not impose a default 72-hour delivery obligation, extensions or automatic seller-breach penalties. The two-hour buyer confirmation/objection window starts only after a valid seller delivery notice and remains an operational case workflow. Earlier 72-hour deadline language and code are superseded and must not be reactivated. The 2026-12-23 payment override controls manual payment: no bank API/feed, PSP, automatic verification, payout or refund transfer.

Documents explicitly marked historical, draft, superseded, or deferred are not current implementation instructions. Preserve them for audit history; do not silently revive them.

## 3. V1 product baseline

- Launch objective: the ten-store pilot (`مسیر ۱۰ فروشگاه`) for small, home-based, online and Instagram sellers.
- Persian-only, RTL user experience.
- Seller panel, store creation and basic storefront are free; no mandatory seller subscription.
- Exactly eight top-level product categories are enabled.
- One V1 assistant is active: Rina, for product-marketing copy assistance. Buyer/seller assistants and Companion are deferred.
- Initial catalogue capacity: 50 products per seller; expansion to 100 requires review.
- No paid ads, automatic social publishing, automated promotional messaging, or autonomous campaign execution in V1.

## 4. Financial and order rules that must not be reinterpreted

- Flat commission: exactly 7% (700 basis points) across all categories; no category-specific rate.
- Buyer deposit: 7% of eligible merchandise subtotal, paid manually to the designated RINOVYX collection account.
- A transfer declaration or buyer-uploaded receipt is not proof of receipt. V1 uses manual review and an audited approval/rejection decision by an authorized admin; do not add a bank API, bank feed, PSP or automatic payment verification.
- Immediately after actual receipt is confirmed by authorized manual review and `deposit_verified` is committed, the full 7% is recognized as RINOVYX platform revenue.
- A valid refund of the platform 7% is a separate authorized and auditable revenue reversal linked to the original journal; delivery and the two-hour buyer response window do not defer recognition.
- The remaining 93% is paid directly by buyer to seller and does not pass through RINOVYX.
- Delivery timing and method are solely a direct seller-buyer agreement; RINOVYX does not impose a default delivery deadline or manage extensions/penalties. The historical 72-hour deadline/extension implementation is retired; its migration history is preserved.
- Seller delivery notice alone is not proof of successful delivery. The separate two-hour buyer confirmation/objection window starts after a valid seller delivery notice and remains an operational order/case workflow, without changing the parties' delivery agreement or applicable consumer rights.
- Contact details are order-scoped and become available only after the deposit is manually verified and the order is confirmed, subject to the approved access rules.
- Live bank API/feed, PSP checkout, automatic transfer, and production money movement are not part of this V1 candidate.

## 5. Technical baseline and local start

- Node.js >=22.12; TypeScript strict mode; Express 5; Zod; Pino.
- PostgreSQL migrations are forward-only; test from the supported historical baseline.
- Vitest/Supertest, PostgreSQL/RLS integration tests and browser E2E are part of the validation surface.
- Use the repository lockfile and Node version file.

From the repository root:

```sh
nvm use
npm ci
npm run typecheck
npm run build
npm test
npm run test:process
npm run db:migrate:check
```

For PostgreSQL-backed checks, configure a dedicated disposable test database using the documented environment variables; never point tests at production. Run `npm run test:postgres` only when the required PostgreSQL test environment is available. Browser E2E prerequisites are defined in the workflow and browser test script.

Never commit credentials, private keys, bank secrets, OTPs, personal identity data, or production connection strings.

## 6. Validation status and exact-head rule

- PR #365 is the active integration candidate. Its current head changes whenever a commit is added to this branch; therefore, do not treat a SHA written in an older handoff snapshot as current.
- Before coding or accepting a validation result, fetch the live PR #365 metadata and record its current `head_sha`.
- Check GitHub Actions for that exact SHA and the `pull_request` event. Record each workflow separately as queued, in progress, success, failure, or cancelled.
- A workflow result is valid only for the exact commit SHA it tested. A green run on a prior SHA does not validate a newer commit.
- Pre-pilot gates remaining: legal/accounting approval and immutable publication of the seller contract; selection and live rehearsal of the SMS provider; approval of the manual identity-evidence/reviewer/retention procedure; exact-head CI and PostgreSQL/RLS/browser acceptance; independent security/privacy review; and private-staging rehearsal. The versioned seller contract/OTP/identity acceptance API and panel are implemented but remain fail-closed until the approved contract and real provider/evidence procedures are available. Delivery-notice consistency across UI/API/contracts is implemented and covered: the API returns persisted notice/deadline timestamps on first submission and already-recorded replay, the API test asserts the replay payload, and the seller panel refreshes the order and displays the persisted deadline. Shipping cost and method remain exclusively a seller-buyer agreement and are not a RINOVYX gate. The former 72-hour extension and seller-breach workflows are superseded by the seller-buyer delivery agreement boundary. Runtime route/UI/worker access is retired by migration 159; migrations and historical evidence remain immutable. The two-hour buyer-response workflow remains active.
- Refund-evidence review disposition (2026-12-23): both previously flagged issues are addressed in this branch. Migration 138 separates metadata lookup from view auditing; `test/security/rinovyx-refund-evidence-read-migration.test.ts` asserts that the route completes private-object readback and verification, and rejects failed reads, before recording the view event. Migration 149 and `src/api/platform-finance-router.ts` enqueue failed compensating deletions; the isolated worker retries with leases, claim tokens and bounded backoff. Coverage includes `test/security/rinovyx-refund-evidence-cleanup.test.ts`, `test/security/rinovyx-refund-evidence-cleanup.integration.test.ts`, and `test/storage/rinovyx-refund-evidence-storage.test.ts`. Exact-head CI has passed PostgreSQL RLS and historical migration upgrade checks. The PostgreSQL worker-concurrency integration tests still depend on `INFINYX_POSTGRES_INTEGRATION_URL` and must be exercised in private staging; static contract tests do not prove provider-backed deletion or staging readiness.
- Seller-terms acceptance audit (2026-12-24): the prior 2026-12-23 gap statement is historical and superseded by the implementation recorded in `docs/audits/RINOVYX-V1-SELLER-ONBOARDING-ACCEPTANCE-GAP-2026-12-23.md`. Migration 167 adds append-only tenant-scoped identity-verification evidence and separate non-login executor roles; authenticated platform review requires fresh MFA, explicit permission, active seller owner/admin membership and reviewer/seller separation. `POST /api/platform/seller-identity-verifications` records the attestation and opaque evidence-reference digest. `GET /api/seller/deposit-terms` and `POST /api/seller/deposit-terms/accept` implement exact immutable contract display and acceptance, gated by the current commission-policy digest, same-tenant identity evidence and a fresh consumed OTP event bound to the same seller, tenant and phone fingerprint. The seller panel includes the contract/OTP workflow and fails closed until an approved immutable contract is published. Dedicated challenge and phone-fingerprint HMAC keys are independently configured and passed into the server composition. The manual identity review is an auditable application attestation, not automated national-ID/KYC validation. The SMS adapter/account and credentials remain deliberately deferred; no live SMS has been sent. Legal/accounting approval and contract publication remain outstanding, and no production acceptance row is seeded. PostgreSQL integration tests now exercise the database acceptance boundary and executor privilege separation. Do not fabricate identity evidence, activate a draft contract, or bypass the fail-closed provider/legal gates.
- External staging inventory (read-only verification, 2026-12-23): Neon project rinovyx-test contains branch rinovyx-staging-free-20261216, database rinovyx_test, and private bucket rinovyx-private-assets. A fresh information_schema.tables query returned only nine neon_auth tables; public.pgmigrations and the RINOVYX application schema are absent. The connected Render workspace returned zero services. These resources do not establish a provisioned RINOVYX application runtime or working OIDC provider. The private bucket's existence does not prove application upload/download integration. No schema migration, service creation, or deployment was performed during this inspection.

- PR #365 currently contains a broad integration change. Review its diff and identify the owning module/test area before making narrow, independently validated changes; do not assume the high commit/file count means the work is fully integrated or production-ready.

This section is an operational rule, not a cached CI snapshot. Refresh live PR metadata and workflow runs whenever validation is discussed.

## 7. First tasks for the incoming engineer

1. Read sections 1–6 of this document, then the four source-of-truth documents in section 2.
2. Review PR #365 diff and the current exact head; do not assume older CI results apply.
3. Re-run the exact-head CI and record each workflow/check result separately.
4. Preserve the resolved refund-evidence controls; complete provider-backed deletion and worker-concurrency validation in private staging when it is provisioned, without weakening authorization, audit integrity, idempotency, or storage privacy.
5. Reconcile open blockers with the canonical decision register and PR #365; report discrepancies before expanding scope.
6. Keep changes in the existing integration path. Do not delete historical branches or close/archive PRs as part of this handoff without owner approval.

## 8. Completion criteria for this handoff

The engineer should be able to answer, from this repository alone:

- Which branch and PR are active? **The integration branch and PR #365.**
- Which documents govern product and financial decisions? **The canonical register and its dated overrides first; the founder-approved V1 model, reconciliation contract, and master requirements only where consistent with those overrides.**
- What is in V1? **The limited scope in section 3.**
- Who sets delivery time and method? **The seller and buyer agree directly. RINOVYX imposes no default delivery deadline or seller-breach penalty. The two-hour buyer response window begins after a valid seller delivery notice.**
- What financial flow is approved? **After authorized manual review confirms actual receipt and commits `deposit_verified`, the full 7% is immediately RINOVYX platform revenue. The seller receives the remaining 93% directly from the buyer; delivery and the two-hour response window are operational only.**
- Is the candidate approved for production or pilot money movement? **No. Explicit release gates and founder approval remain required.**


### Current financial policy — 2026-12-23

The controlling financial policy is the immediate-recognition override in the canonical decision register and reconciliation contract. Upon actual receipt confirmed by authorized manual review and immutable `deposit_verified`, the entire 7% is immediately RINOVYX platform revenue. It is not a seller liability and is not held until delivery or timeout. The seller receives the remaining 93% directly from the buyer, outside RINOVYX custody and accounting. Delivery timing and the two-hour buyer response/objection window govern operational order status and case handling only. Any valid platform-share refund is a separately authorized, auditable revenue reversal linked to the original journal; the seller-direct 93% is never included. Older deferred-recognition language is obsolete and must not guide implementation.

Migration 149's orphan-evidence queue is a storage lifecycle control only; it does not initiate, approve or execute any financial refund.


## Historical 72-hour delivery deadline workflow — retired (2026-12-23)

- Migrations 150–151 introduced an immutable dual-consent extension record for the former platform-imposed 72-hour deadline. That model is superseded: the runtime endpoint and seller UI are retired, and migration 159 revokes application execution of both extension functions and the seller-breach scoring function.
- Historical tables and migrations remain intact; no historical rows or financial evidence are deleted.
- Delivery notice and the two-hour buyer response flow remain separate and active. No platform default delivery time, extension approval, late-delivery score or penalty is part of the current seller agreement.

## SMS OTP implementation status — 2026-12-23

- Provider-neutral OTP core and service are implemented in src/core/rinovyx-phone-otp.ts and src/core/rinovyx-phone-otp-service.ts; the authenticated tenant-scoped API is in src/api/rinovyx-phone-otp-router.ts; the seller panel includes phone-verification UI.
- Migrations 152–155 establish the challenge/event schema, immutable audit trail, column-scoped application privileges, constant-time digest verification, membership-aware RLS, and safe verification when delivery persistence is uncertain. The application role cannot read stored OTP digests or directly update/delete challenges.
- Durable limits cover account, user, tenant, phone and IP; provider calls are bounded and do not retry an uncertain send. Provider acceptance is not represented as carrier delivery.
- On code head `6ea183c69126f285df98eaf67ae7559549640d3b` (2026-12-24), PostgreSQL/RLS integration, historical migration upgrade, Keycloak/PostgreSQL BFF interoperability, dependency audit, authenticated-principal security, browser RTL and WebKit, Ubuntu 22/24 and Windows 24 checks passed. Windows 22 and macOS 24 were still pending at the time of this note; refresh checks after every subsequent commit.
- No provider adapter/account/credentials or live SMS is configured. This is intentional under the founder's deferral decision. Phone OTP alone does not replace separate identity verification or the missing seller deposit-contract acceptance writer.
- Platform-imposed seller deadline scanning and breach scoring are retired; migration 159 revokes the app role's execution privilege. The two-hour buyer response window remains operational only and must never auto-release, recognize or reverse the 7% platform revenue. Delivery evidence remains a separate order/case gate and is persisted consistently by the delivery-notice API/UI.

## SMS provider deferral — founder decision (2026-12-23)

- Founder decision: defer provider selection, account provisioning, API credentials, sender/template registration, provider adapter activation and live delivery smoke testing to a later stage. Do not spend money, create a paid SMS account, or send real messages in this phase.
- Continue provider-neutral OTP core, durable challenge storage, keyed fingerprints/digests, tenant/user binding, abuse limits, audit evidence and mock-provider tests where they do not depend on a live provider.
- The API must remain fail-closed when no provider is configured. Do not add a bypass, synthetic OTP, manually fabricated verification reference, or weaken migration 152's immutable seller-acceptance evidence.
- This deferral is an implementation sequencing decision, not a cancellation of the approved product requirement: seller phone ownership verification remains mandatory before the gated seller deposit-terms acceptance/activation flow. Therefore the SMS-provider gate remains an explicit pre-activation blocker until the later provider stage is completed and tested.
- Continue all other independent pilot-readiness work; do not let provider selection block finance, order, delivery, refund, seller-panel, PostgreSQL/RLS, browser or general CI remediation.

## Latest founder override — controlling platform and finance boundary (2026-12-23)

This override is newer than the earlier V1 baseline and supersedes any conflicting text above or in linked older documents:

- RINOVYX supplies the sales infrastructure only. It does not run or manage seller operations and does not set seller prices, discounts, shipping, packaging, delivery method, fees or other commercial terms. These remain between seller and buyer.
- RINOVYX does not enter the seller's income/expenses and never receives or accounts for the seller-direct remaining 93%. The seller collects that remainder directly from the buyer.
- The buyer pays the fixed 7% platform commission as the order deposit. After actual receipt is confirmed and `deposit_verified` is committed through V1's authorized manual review, the full 7% is RINOVYX revenue immediately. It is not held as seller funds and is not made contingent on delivery confirmation or the two-hour window. No second 7% is charged.
- Delivery timing and method are agreed directly between seller and buyer; only the two-hour buyer response/objection window after a seller delivery notice remains an operational order workflow. Neither determines when the 7% revenue is recognized. A legally/contractually valid platform-deposit refund is a separate governed reversal of the 7% revenue. Seller-direct funds remain outside RINOVYX.
- Shipping-cost allocation is not a RINOVYX decision or pilot gate. Delivery evidence remains relevant only to order-status and buyer-case handling.

**Separate seller deposit-contract acceptance gate:** V4 commission-policy acceptance is not the same record as acceptance of the seller deposit contract. Public order-intent SQL still requires a current immutable row in `rinovyx_store_deposit_terms_acceptances`, including the exact published contract snapshot/digest, accepted V4 rate-policy digest, verified phone hash, real OTP event, identity-verification reference and timestamps. There is intentionally no writer that fabricates these proofs. Keep order-intent creation fail-closed until the final legal contract is approved and genuine identity/phone verification plus an audited acceptance writer are implemented. The SMS provider remains deferred, so this is a real pre-pilot activation gate—not a reason to bypass the evidence requirements.

**Implementation status (2026-12-23):** the pure TypeScript ledger reducer and unit tests recognize the 7% at verified receipt; migration 156 creates the immutable platform-share event and balanced journal immediately after `deposit_verified`, neutralizes the historical delivery-time settlement worker, and uses dedicated account code `4110` for RINOVYX platform commission revenue. Migration 157 publishes seller policy V4 (`rinovyx-flat-7-percent-universal-categories-v4`) with the current immediate-recognition terms and all eight categories at 700 bps. The active API and seller publication gate require V4 acceptance; V3 remains immutable historical policy only. Migration 158 revokes application execution of the retired seller-paid commission review, settlement and payment-submission database functions. The active seller commission suspension, dispute, adjustment and daily-settlement worker/router modules have also been deleted or unmounted; migration 158 revokes application and legacy finance-executor table privileges, and the schema-readiness gate no longer requires the retired seller-remittance tables. The two-hour delivery workflow is operational only. On code head `6ea183c69126f285df98eaf67ae7559549640d3b`, PostgreSQL/RLS integration (including the configured financial/ledger integration suite) and historical migration upgrade passed. Remaining cross-platform and final acceptance checks must complete before this implementation is accepted. Historical financial journals remain immutable. The no-live-money, no-production-migration, no-merge and no-deploy boundary remains unchanged.

## Order-backed reviews — migrations 170–171 implementation update

- Migration 170 adds one review per storefront order, four independent 1–5 ratings, bounded plain-text feedback, append-only review/event/report/response records, tenant-forced RLS, and a non-login least-privilege review executor.
- Review submission requires the buyer's valid receipt token, the current storefront order, the persisted buyer receipt timestamp, and the explicit `buyer_confirmed` delivery workflow state. `auto_confirmed`, seller notice alone, open/responded buyer cases, and pending refund events do not qualify.
- Migration 171 adds the read-only, token-scoped `rinovyx_get_public_order_review_eligibility(bytea)` function. It mirrors the submit predicate, is owned by the isolated review executor, and is callable only through the application boundary. The buyer's recoverable order-status endpoint returns `reviewEligible`; the UI re-reads this authoritative value after buyer confirmation and on page recovery instead of trusting a stale local success state. It suppresses the form for expired/unconfirmed tokens, auto-confirmation, open cases, pending refunds, or an already-submitted review.
- The seller review inbox and one-time response UI already live in `public/rinovyx-seller-navigation.js`. A wiring gap meant the dashboard workspace options did not expose `canReadOrders` / `canUpdateOrders` to that script; both capability flags are now passed through, the inbox is hidden without read permission, and response controls render only with order-update permission. The panel remains textContent-based and does not expose buyer identity.
- Public review aggregates are withheld until at least five visible reviews exist. Public reviewer identity is anonymized. The marketplace now displays the store-level aggregate or the minimum-count notice.
- The seller review inbox and one-time response UI are wired through the authenticated seller navigation. Public buyer submission/report, seller list/response, and platform moderation routes are mounted through the current API composition and use persistent PostgreSQL rate limits for public routes.
- Existing PostgreSQL behavior coverage in `test/security/rinovyx-delivery-confirmation-race.integration.test.ts` (already included in `npm run test:postgres`) exercises explicit `buyer_confirmed` submission, token-scoped eligibility before and after submission, same-key idempotent replay, one-review-per-order enforcement, public aggregate suppression below five reviews, unresolved-case blocking, rejection of `auto_confirmed` after valid receipt prerequisites, forced RLS, and direct application-role denial. A new `test/security/rinovyx-order-reviews-privileges.integration.test.ts` is also wired into `npm run test:postgres`; it checks all four review tables, isolated executor role/ownership, function EXECUTE ACLs, and immutable evidence triggers. The integration suite now also covers seller-scoped inbox reads, one-time seller responses and replay/conflict behavior, buyer reports and report idempotency, platform moderation hide/restore and idempotent replay, denial-audit recording, aggregate publication at five visible reviews and suppression when moderation drops the count below five, plus concurrent submissions proving one review per order. The auto-confirm rejection fixture sets valid receipt confirmation and buyer-received evidence first, so it reaches and exercises the explicit `auto_confirmed` workflow-state guard. Cross-tenant negative coverage now verifies that a foreign tenant context cannot read/respond to a seller review and that a buyer token from another tenant cannot report the review. Public projection tests assert the anonymized reviewer label and absence of buyer/reviewer identity fields. No additional known Migration 170–171 behavior-test gap remains in this pass; exact-head CI and independent security/privacy review are still mandatory acceptance gates.
- The migration is forward-only. No migration has been applied to Neon or production. Exact-head CI is required before accepting this work; the independent security review remains outstanding. This implementation does not authorize merge, release, deployment, or live-money activity.

 
## وضعیت عملیاتی اصلاح‌شده — 2026-12-25

این بخش بر snapshotهای قدیمی‌تر همین handoff درباره خالی‌بودن Neon staging یا اجرا نشدن migration مقدم است.

- PR فعال #365 روی branch `integration/rinovyx-v1-staged-finance-20261222`، head زمان ثبت این یادداشت: `a3a83c83ac107bf5147f0d8d4101acfcf4fef327`؛ PR باز، Draft و ادغام‌نشده است.
- Neon staging branch `rinovyx-v1-staging-20261225` با شناسه `br-winter-queen-bglz74wu` و database `rinovyx_test` واقعاً migration شده است. GitHub Actions run `51714955686` موفق؛ 183 migration یکتا ثبت و اجرای مجدد بدون تغییر ledger تأیید شده است.
- PostgreSQL 17 disposable migration rehearsal run `51714955702` موفق است. روی exact head فوق، push CI run `51714955680`، Browser E2E run `51714955669`، Core Engine v1 run `51714960148`، Authenticated principal security run `51714960152` و pull_request CI run `51714960156` همگی موفق شده‌اند.
- Neon schema read-only audit: 146 جدول عمومی؛ 119 جدول دارای RLS و FORCE RLS؛ 27 جدول بدون RLS که `infinyx_app` هیچ مجوز مستقیم CRUD روی آن‌ها ندارد. 194 تابع SECURITY DEFINER دارای search_path ثابت هستند؛ 104 تابع برای نقش runtime قابل اجرا هستند و بازبینی مستقل تابع‌به‌تابع آن‌ها همچنان لازم است.
- `infinyx_app` گروه‌نقش NOLOGIN و بدون BYPASSRLS است. `rinovyx_app` حساب مهاجرت بسیار privileged و دارای عضویت Neon admin است؛ نباید به runtime یا Render متصل شود. login جداگانه runtime هنوز provision نشده است.
- Neon private bucket `rinovyx-private-assets` موجود و خصوصی اما خالی است؛ آزمون provider-backed و cleanup هنوز باز است.
- Render دارای یک static preview live است؛ backend web service و worker هنوز provision نشده‌اند. auto-deploy خاموش است.
- بنابراین staging database آماده و migration‌شده است، اما runtime کامل برنامه و آمادگی پایلوت/production هنوز تأیید نشده‌اند. هیچ merge/deploy/production migration/پرداخت واقعی انجام نشده است.

