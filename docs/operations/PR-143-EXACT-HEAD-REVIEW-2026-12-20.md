# PR #143 — Exact-Head Engineering Review Snapshot

- Review date: 2026-12-20
- Repository: `hamidyaghobi70-beep/infinyx`
- PR: #143 — Draft / Open / Unmerged
- Source branch: `feature/security-foundation-v1-integrated`
- Base branch: `release/core-engine-b01-baseline`
- Reviewed source head: `30b9e6cce1a8fff2af6c1bd4ae76d0c7b3fd0e14`
- PR diff at review time: 193 files
- Scope: read-only cross-cutting review snapshot. No production action, live migration, merge, release, or deployment authorized.

## 1. Exact-head verification snapshot

At review time:
- GitHub Actions CI run `50609952032` was queued/in progress. Its 9 jobs had not all completed; PostgreSQL RLS and Node 22 Ubuntu were queued, while the other jobs were in progress.
- RINOVYX Browser E2E run `50609952006` completed successfully.
- Cloudflare Workers bot reported the `infinyx` Worker under the `production` namespace as `Failed / Not deployed` for this head. This is not evidence of a successful deployment or live traffic.
- Do not claim exact-head CI success until every required job has completed successfully on the same SHA.

## 2. Confirmed commercial-policy incompatibilities

### 2.1 Commission eligibility and rate model

Observed in `src/api/rinovyx-commission-router.ts` and `src/core/rinovyx-commission-policy.ts`:
- Assessment currently rejects an order unless it is fulfilled and has a non-null `campaign_id`.
- When no tenant commission rule exists, the calculation silently falls back to `DEFAULT_RINOVYX_COMMISSION_RATE_BPS = 500` (5%).
- Migration `034_rinovyx_store_commission_rate_rules.cjs` stores one rate per tenant/version, not a category-specific rate schedule.
- Assessment stores a campaign reference and uses the order total as the eligible basis.

This is not aligned with the current RINOVYX V1 direction: storefront-origin eligibility must not require a marketing campaign, and commission must use the approved immutable category-rate snapshot. Do not connect this route to V1 orders or financial statements until the source/attribution contract, category mapping, immutable order-rate snapshot, and exact commission basis are reconciled and tested. A silent 5% fallback must not become a live commercial default.

### 2.2 Settlement and suspension

The current `docs/product/RINOVYX-DAILY-SETTLEMENT-AND-SUSPENSION-POLICY-R0.2.md` still describes automatic suspension after a daily cutoff and a mandatory 24-hour minimum suspension. That conflicts with the later Founder-directed V1 decision recorded in the PR discussion: the 24-hour interval is a manual finance-review trigger; no automatic merchant suspension is authorized for V1/V0.1. If the legal invoice due date has not arrived, the outbox item remains pending and the merchant is not suspended.

The policy document and any runtime routes/state transitions must be reconciled before use. The presence of manual suspension code does not authorize an automatic scheduler or production enforcement.

### 2.3 Bank reconciliation

The bank design is provider-neutral only. No Bank Melli transaction-feed adapter, bank-issued API access, provider credentials, webhook secret, dedicated service login, or polling scheduler is configured. Runtime is explicitly disabled. A digital-signature certificate alone is not transaction-feed access. Do not enable reconciliation or financial execution until documented bank/provider access and the required security review exist.

### 2.4 Product roadmap drift

The older `docs/product/RINOVYX-MVP-PRODUCT-ROADMAP.md` still lists commission calculation as out of MVP and says the commercial model is open. Later roadmap reconciliation notes commission-first direction. Maintain one authoritative, Founder-approved V1 policy and mark superseded roadmap statements explicitly; do not infer that this PR is itself the V1 commercial specification.

## 3. Security and release boundary

The production-readiness document correctly records that the repository is not production-ready. Outstanding gates include resource-level authorization coverage for every intended domain operation, external key management and rotation, staging database roles/TLS, backup/restore evidence, privacy/retention, operations/monitoring, and independent security review.

The PR is based on `release/core-engine-b01-baseline`, not the repository default branch, and contains 193 changed files. Review it as a substantial integration candidate, not as a routine security patch.

The Cloudflare Workers and Pages GitHub App has reported a production-namespace Worker named `infinyx`. Its current check failed and said `Not deployed`, but repository discussion states that merging may trigger a production deployment through the installed integration. Do not merge until the Founder verifies the Cloudflare account/script and explicitly decides whether the integration should be disabled/disconnected or whether a Cloudflare deployment is intended.

## 4. Required remediation sequence

1. Finish and record all exact-head CI results for the same immutable SHA; retain the successful Browser E2E result separately.
2. Reconcile V1 commission eligibility, attribution evidence, category rates, immutable snapshots, and payment evidence before changing the commission runtime.
3. Replace the conflicting suspension policy with the Founder-directed manual-review/no-auto-suspension rule; ensure runtime behavior cannot automatically suspend V1 sellers.
4. Keep Bank Melli reconciliation disabled until bank-issued read-only feed access is documented and a provider adapter is implemented and tested.
5. Complete a file-by-file security review of the 193-file PR, including migration ordering/rollback, RLS/grants, route/resource authorization, audit atomicity, idempotency, and default-runtime containment.
6. Verify Cloudflare GitHub App deployment behavior and ownership before any merge decision.
7. Keep PR #143 Draft/Open/Unmerged until all applicable gates and a separate Founder approval are satisfied.

## 5. Explicit non-actions

This review did not merge the PR, run a live migration, change production secrets, configure a bank provider, activate a public endpoint, change Cloudflare settings, perform a financial action, or deploy any service.
